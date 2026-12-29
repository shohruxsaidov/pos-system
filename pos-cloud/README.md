# pos-cloud

Cloud server for the offline POS system: receives completed transactions, serves reports, and runs Telegram delivery (customers, orders, bot, mini app). One deployment serves one shop.

**Stack:** Node.js · Fastify · PostgreSQL

---

## Environment Variables

Create a `.env` file (never commit it):

```env
DATABASE_URL=postgresql://user:password@host:5432/pos_cloud
PORT=3001
API_KEY=strong-random-secret          # the POS connects with it (transactions, delivery)
JWT_SECRET=strong-random-secret       # used to sign report tokens
REPORTS_PASSWORD=strong-password      # exchanged for a JWT on /api/reports/login

# Product photos (optional, see "Product photos")
S3_ENDPOINT=http://127.0.0.1:9000
S3_ACCESS_KEY=RUSTFS_ACCESS_KEY
S3_SECRET_KEY=RUSTFS_SECRET_KEY
```

---

## Docker

### Build

Run from the repository root, because the image includes `delivery-miniapp` and the Android apps:

```bash
docker build -f pos-cloud/Dockerfile -t pos-cloud .
```

### Run

```bash
docker run -d \
  --name pos-cloud \
  -p 3001:3001 \
  --env-file .env \
  pos-cloud
```

### Check logs

```bash
docker logs -f pos-cloud
```

### Stop / remove

```bash
docker stop pos-cloud && docker rm pos-cloud
```

---

## Product photos (RustFS)

Photos are kept in [RustFS](https://rustfs.com), an S3-compatible storage that runs as a systemd service next to pos-cloud. It listens on localhost only. Copy `rustfs/` to the server (x86_64) and run as root:

```bash
bash rustfs/install.sh
```

It can be run again safely. Keys are in `/etc/rustfs.env`; put them in pos-cloud's `.env` as `S3_ACCESS_KEY` and `S3_SECRET_KEY`, then restart pos-cloud. The bucket is created on the first upload. Photos are in `/var/lib/rustfs`; include it in backups. Logs: `journalctl -u rustfs`.

If pos-cloud runs in Docker, `127.0.0.1` is the container itself: use `--network host`.

---

## Android apps

`build.sh` in `pos-mobile-flutter` and `pos-courier-flutter` puts APKs into `releases/`, named `<app>-v<version>.apk`. pos-cloud serves the newest version of each at `/apps/admin-pos.apk` and `/apps/courier.apk`; these addresses are public and never change. Managers get QR codes for them in pos-desktop → Настройки → Приложения.

Both apps look for a newer version at launch and every hour, and offer to download it. They know their own version only when built with `build.sh`.

To release: raise `version.txt`, run `build.sh`, commit the APK, then rebuild and redeploy the pos-cloud image. The image contains only the newest APK of each app.

---

## API

### Health

```
GET /health
```

Returns server and database status. No auth required.

```json
{ "status": "ok", "db": "ok", "uptime": 3620 }
```

---

### Sync — receive transactions

```
POST /api/sync/receive
X-Api-Key: <API_KEY>
```

Sent by the local POS after a sale. Idempotent — duplicate `ref_no` values are silently skipped.

**Request body:**

```json
{
  "transactions": [
    {
      "ref_no": "TXN-20260512-001",
      "cashier_id": 1,
      "cashier_name": "Shohrux",
      "warehouse_id": 1,
      "customer_id": null,
      "subtotal": 50000,
      "discount": 0,
      "tax": 0,
      "total": 50000,
      "payment_method": "cash",
      "status": "completed",
      "created_at": "2026-05-12T10:30:00Z",
      "items": [
        {
          "product_id": 5,
          "product_name": "Milk 1L",
          "qty": 2,
          "unit_price": 15000,
          "discount": 0,
          "subtotal": 30000,
          "cost_at_sale": 12000
        }
      ],
      "payment": {
        "method": "cash",
        "amount": 60000,
        "change_given": 10000,
        "reference": null
      }
    }
  ]
}
```

**Response:**

```json
{ "received": 1, "skipped": 0 }
```

---

### Reports

#### Login

```
POST /api/reports/login
```

```json
{ "password": "<REPORTS_PASSWORD>" }
```

Returns a JWT valid for 7 days:

```json
{ "token": "eyJ..." }
```

Use this token as `Authorization: Bearer <token>` on all report endpoints.

---

#### Daily summary

```
GET /api/reports/daily?from=2026-05-01&to=2026-05-12
Authorization: Bearer <token>
```

```json
{
  "transaction_count": "142",
  "total_sales": "7150000",
  "avg_per_transaction": "50352.11",
  "subtotal": "7150000",
  "total_discount": "0",
  "total_tax": "0",
  "payment_methods": [
    { "method": "cash", "count": "120", "total": "5900000" },
    { "method": "card", "count": "22",  "total": "1250000" }
  ]
}
```

#### Top products

```
GET /api/reports/products?from=2026-05-01&to=2026-05-12&limit=20
Authorization: Bearer <token>
```

#### Per-cashier breakdown

```
GET /api/reports/cashiers?from=2026-05-01&to=2026-05-12
Authorization: Bearer <token>
```

---

### Delivery

Customers order in the mini app served at `/delivery/`. Telegram requires a public **https** address.

To connect a shop: pos-desktop → Настройки → Доставка → enter this server's address and `API_KEY`, then the bot token.

- `/api/delivery/app/*` — mini app, `Authorization: tma <initData>`
- `/api/delivery/courier/*` — courier app, `Authorization: Bearer <token>`
  - `POST login` — `{ code }` → `{ token, courier, store_name }`; `POST logout`, `GET me`
  - `GET orders` — `{ available, mine }`; `GET today` — deliveries and money by payment method
  - `POST orders/:id/take`, `POST orders/:id/release`, `POST orders/:id/status`
- `/delivery/images/:name` — product photos, public
- `/apps/:id.apk` — newest Android app, public; `/apps/:id/latest` — `{ version, size }`
- `/api/delivery/pos/*` — the shop's POS backend, `X-Api-Key`
  - `POST sync` — `{ ack: [event uid], catalog? }` → `{ events, catalog_hash }`
  - `POST images` — raw JPG, PNG or WebP up to 5 MB → `{ url }`
  - `GET apps` — `[{ id, version, size, url }]`
  - `GET orders`, `GET orders/:id`, `POST orders/:id/status`, `GET|PUT settings`
  - `GET|POST couriers`, `PUT couriers/:id`, `POST couriers/:id/login-code`, `PUT orders/:id/courier`

The POS owns products, stock, sales and staff. It sends a copy of the delivery catalog and applies order events to its own stock. Events are repeated until acknowledged.

Run only one instance: the bot uses long polling, which allows one reader per token.

### Tests

Needs a disposable PostgreSQL database; its delivery tables are wiped.

```bash
TEST_DATABASE_URL=postgresql://localhost/pos_cloud_test pnpm test
```

---

## Database

Migrations run automatically on startup. The PostgreSQL user needs `CREATE TABLE` privileges on first launch.

```sql
CREATE USER pos_cloud_user WITH PASSWORD 'strongpassword';
CREATE DATABASE pos_cloud OWNER pos_cloud_user;
```
