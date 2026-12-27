-- Telegram delivery module: customer mini app, orders, staff status flow.

ALTER TABLE products ADD COLUMN delivery_enabled INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_products_delivery ON products(delivery_enabled, is_active);

-- Links a POS user to a Telegram account, so staff chat buttons obey POS roles.
ALTER TABLE users ADD COLUMN telegram_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_telegram ON users(telegram_id) WHERE telegram_id IS NOT NULL;

-- For delivery sales: total = subtotal - discount + tax + delivery_fee.
ALTER TABLE transactions ADD COLUMN delivery_fee REAL NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS delivery_customers (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  telegram_id TEXT UNIQUE NOT NULL,
  name        TEXT NOT NULL DEFAULT '',
  username    TEXT,
  phone       TEXT,
  lang        TEXT NOT NULL DEFAULT 'uz' CHECK (lang IN ('uz','ru')),
  -- Last used address, prefilled at the next checkout
  lat         REAL,
  lng         REAL,
  address     TEXT,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS delivery_orders (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  ref_no           TEXT UNIQUE NOT NULL,
  client_ref       TEXT NOT NULL,
  customer_id      INTEGER NOT NULL REFERENCES delivery_customers(id),
  customer_name    TEXT NOT NULL,
  phone            TEXT NOT NULL,
  lat              REAL,
  lng              REAL,
  address          TEXT NOT NULL,
  comment          TEXT,
  warehouse_id     INTEGER NOT NULL REFERENCES warehouses(id),
  subtotal         REAL NOT NULL,
  delivery_fee     REAL,               -- NULL until staff confirm the order
  total            REAL NOT NULL,
  status           TEXT NOT NULL DEFAULT 'created'
                     CHECK (status IN ('created','confirmed','packed','delivering','delivered','cancelled')),
  payment_method   TEXT,               -- set on delivery
  cancel_reason    TEXT,
  transaction_id   INTEGER REFERENCES transactions(id),
  staff_chat_id    TEXT,
  staff_message_id INTEGER,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  UNIQUE (customer_id, client_ref)
);
CREATE INDEX IF NOT EXISTS idx_delivery_orders_status   ON delivery_orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_delivery_orders_created  ON delivery_orders(created_at DESC);

-- Names and prices are copied so later product edits don't change an order.
CREATE TABLE IF NOT EXISTS delivery_order_items (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id     INTEGER NOT NULL REFERENCES delivery_orders(id) ON DELETE CASCADE,
  product_id   INTEGER NOT NULL REFERENCES products(id),
  product_name TEXT NOT NULL,
  unit         TEXT NOT NULL,
  qty          INTEGER NOT NULL CHECK (qty > 0),
  unit_price   REAL NOT NULL,
  subtotal     REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_delivery_items_order ON delivery_order_items(order_id);

CREATE TABLE IF NOT EXISTS delivery_order_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id    INTEGER NOT NULL REFERENCES delivery_orders(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status   TEXT NOT NULL,
  actor_type  TEXT NOT NULL CHECK (actor_type IN ('staff','customer')),
  actor_id    INTEGER,
  actor_name  TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_delivery_events_order ON delivery_order_events(order_id);

INSERT INTO settings (key, value) VALUES
  ('delivery_enabled',       'false'),
  ('delivery_bot_token',     ''),
  ('delivery_staff_chat_id', ''),
  ('delivery_app_url',       ''),
  ('delivery_warehouse_id',  '1'),
  ('delivery_open_time',     '09:00'),
  ('delivery_close_time',    '21:00')
ON CONFLICT (key) DO NOTHING;
