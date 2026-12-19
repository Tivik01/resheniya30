# Финансы | Решения 30

Отдельный финансовый кабинет: Pages UI находится в `/finance/`, API — Cloudflare Worker `finance-api`, данные — Cloudflare D1 `resheniya30-finance`.

## Важно
- Не удалять и не переименовывать D1 binding `DB`.
- Секрет `APP_PIN` хранится только в Cloudflare Worker Secrets и не должен попадать в Git.
- Для повторного деплоя API использовать Wrangler из этой папки и сохранить D1 binding из `wrangler.toml`.
- Категории интерфейса взяты из активных заполненных разделов рабочих книг; импорт исторических данных пока не выполнялся.
