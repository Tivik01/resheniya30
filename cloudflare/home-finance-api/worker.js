const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET,POST,PUT,DELETE,OPTIONS","Access-Control-Allow-Headers":"Content-Type,X-App-Pin,X-App-Session"};

const hashToken=async token=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token)))).map(x=>x.toString(16).padStart(2,"0")).join("");
const authRoutes=async(request,env,url)=>{
 if(url.pathname==="/api/auth/login"&&request.method==="POST"){
  const body=await request.json();
  const expected=env.APP_PIN||env.HOME_FINANCE_PIN;
  if(!expected||body.pin!==expected)return json({error:"Неверный код доступа"},401);
  const token=crypto.randomUUID()+"."+crypto.randomUUID(),hash=await hashToken(token),now=Math.floor(Date.now()/1000);
  await env.DB.prepare("INSERT INTO auth_sessions(token_hash,created_at,last_seen,expires_at) VALUES(?,?,?,?)").bind(hash,now,now,now+900).run();
  return json({ok:true,token,expires_in:900});
 }
 if(url.pathname==="/api/auth/logout"&&request.method==="POST"){
  const token=request.headers.get("X-App-Session")||"";
  if(token)await env.DB.prepare("DELETE FROM auth_sessions WHERE token_hash=?").bind(await hashToken(token)).run();
  return json({ok:true});
 }
 if(url.pathname==="/api/auth/check"&&request.method==="GET"){
  const token=request.headers.get("X-App-Session")||"";if(!token)return json({ok:false},401);
  const hash=await hashToken(token),now=Math.floor(Date.now()/1000),s=await env.DB.prepare("SELECT expires_at FROM auth_sessions WHERE token_hash=?").bind(hash).first();
  if(!s||s.expires_at<now){if(s)await env.DB.prepare("DELETE FROM auth_sessions WHERE token_hash=?").bind(hash).run();return json({ok:false},401);}
  await env.DB.prepare("UPDATE auth_sessions SET last_seen=?,expires_at=? WHERE token_hash=?").bind(now,now+900,hash).run();return json({ok:true,expires_in:900});
 }
 return null;
};

const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
const bad=(message,status=400)=>json({error:message},status);
export default {async fetch(request,env){
 if(request.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 const url=new URL(request.url);
 if(url.pathname==="/api/health")return json({status:"ok",app:"resheniya30-home-finance"});
 const auth=await authRoutes(request,env,url);if(auth)return auth;const token=request.headers.get("X-App-Session")||"";if(!token)return bad("Требуется вход",401);const hash=await hashToken(token),now=Math.floor(Date.now()/1000);const session=await env.DB.prepare("SELECT expires_at FROM auth_sessions WHERE token_hash=?").bind(hash).first();if(!session||session.expires_at<now){if(session)await env.DB.prepare("DELETE FROM auth_sessions WHERE token_hash=?").bind(hash).run();return bad("Сессия истекла",401);}await env.DB.prepare("UPDATE auth_sessions SET last_seen=?,expires_at=? WHERE token_hash=?").bind(now,now+900,hash).run();
 try{
  if(url.pathname==="/api/categories"&&request.method==="GET"){
   const {results=[]}=await env.DB.prepare("SELECT id,name,icon,sort_order FROM categories WHERE active=1 ORDER BY sort_order,name").all();
   return json({categories:results});
  }
  if(url.pathname==="/api/categories"&&request.method==="POST"){
   const b=await request.json(),name=String(b.name||"").trim().slice(0,60);
   if(!name)return bad("Укажите название категории");
   const icon=String(b.icon||"circle").slice(0,40);
   const r=await env.DB.prepare("INSERT INTO categories(name,icon,sort_order) VALUES(?,?,999)").bind(name,icon).run();
   return json({ok:true,id:r.meta?.last_row_id,name});
  }
  // Read-only historical monthly aggregates. Kept separate from individual expenses.
  if(url.pathname==="/api/history/months"&&request.method==="GET"){
   const [months,categories]=await env.DB.batch([
    env.DB.prepare("SELECT year,month,total_expenses FROM historical_months ORDER BY year,month"),
    env.DB.prepare("SELECT year,month,category,amount FROM historical_month_categories ORDER BY year,month,category")
   ]);
   return json({months:months.results||[],categories:categories.results||[]});
  }
  if(url.pathname==="/api/transactions"&&request.method==="GET"){
   const from=url.searchParams.get("from")||"0000-01-01",to=url.searchParams.get("to")||"9999-12-31";
   const {results=[]}=await env.DB.prepare("SELECT id,date,category,amount,description,created_at FROM transactions WHERE date>=? AND date<=? ORDER BY date DESC,created_at DESC").bind(from,to).all();
   return json({transactions:results});
  }
  if(url.pathname==="/api/transactions"&&request.method==="POST"){
   const b=await request.json(),date=String(b.date||""),category=String(b.category||"").trim().slice(0,80),amount=Number(b.amount),description=String(b.description||"").trim().slice(0,500);
   if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!category||!Number.isFinite(amount)||amount<=0||amount>1000000000)return bad("Проверьте дату, категорию и сумму");
   const id=crypto.randomUUID();
   await env.DB.prepare("INSERT INTO transactions(id,date,category,amount,description) VALUES(?,?,?,?,?)").bind(id,date,category,amount,description).run();
   return json({ok:true,id});
  }
  const match=url.pathname.match(/^\/api\/transactions\/([a-f0-9-]+)$/i);
  if(match&&request.method==="PUT"){
   const b=await request.json(),id=match[1],date=String(b.date||""),category=String(b.category||"").trim().slice(0,80),amount=Number(b.amount),description=String(b.description||"").trim().slice(0,500);
   if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!category||!Number.isFinite(amount)||amount<=0)return bad("Проверьте дату, категорию и сумму");
   const r=await env.DB.prepare("UPDATE transactions SET date=?,category=?,amount=?,description=? WHERE id=?").bind(date,category,amount,description,id).run();
   if(!r.meta?.changes)return bad("Операция не найдена",404);
   return json({ok:true});
  }
  if(match&&request.method==="DELETE"){
   const r=await env.DB.prepare("DELETE FROM transactions WHERE id=?").bind(match[1]).run();
   if(!r.meta?.changes)return bad("Операция не найдена",404);
   return json({ok:true});
  }
  if(url.pathname==="/api/backup/import"&&request.method==="POST"){
   const b=await request.json(),items=Array.isArray(b.transactions)?b.transactions:[];
   if(items.length>5000)return bad("За один раз можно импортировать не более 5000 записей");
   let inserted=0,skipped=0;
   for(const x of items){
    const id=String(x.id||crypto.randomUUID()),date=String(x.date||""),category=String(x.category||"").trim(),amount=Number(x.amount),description=String(x.description||"").slice(0,500);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!category||!Number.isFinite(amount)||amount<=0){skipped++;continue;}
    const r=await env.DB.prepare("INSERT OR IGNORE INTO transactions(id,date,category,amount,description) VALUES(?,?,?,?,?)").bind(id,date,category,amount,description).run();
    if(r.meta?.changes)inserted++;else skipped++;
   }
   return json({ok:true,inserted,skipped});
  }
  return bad("Маршрут не найден",404);
 }catch(e){return bad(e?.message||"Внутренняя ошибка",500);}
}};