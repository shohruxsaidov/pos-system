-- Telegram delivery. The cloud owns customers and orders; the shop's POS owns
-- products, stock and staff, and sends a copy of what is needed here.

CREATE TABLE delivery_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- ── Copy of POS data, replaced by POST /api/delivery/pos/sync ──
-- Ids are the POS ids.
CREATE TABLE delivery_categories (
  id    INTEGER PRIMARY KEY,
  name  TEXT NOT NULL,
  color TEXT
);
CREATE TABLE delivery_products (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  price       DOUBLE PRECISION NOT NULL,
  unit        TEXT NOT NULL,
  image_url   TEXT,
  category_id INTEGER,
  position    INTEGER NOT NULL,
  stock_qty   DOUBLE PRECISION NOT NULL
);
CREATE TABLE delivery_staff (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  role        TEXT NOT NULL,
  telegram_id TEXT NOT NULL UNIQUE
);

-- ── Customers and orders ──
CREATE TABLE delivery_customers (
  id          SERIAL PRIMARY KEY,
  telegram_id TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL DEFAULT '',
  username    TEXT,
  phone       TEXT,
  lang        TEXT NOT NULL DEFAULT 'uz' CHECK (lang IN ('uz','ru')),
  -- Last used address, prefilled at the next checkout
  lat         DOUBLE PRECISION,
  lng         DOUBLE PRECISION,
  address     TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE delivery_orders (
  id               SERIAL PRIMARY KEY,
  ref_no           TEXT NOT NULL UNIQUE,
  client_ref       TEXT NOT NULL,
  customer_id      INTEGER NOT NULL REFERENCES delivery_customers(id),
  customer_name    TEXT NOT NULL,
  phone            TEXT NOT NULL,
  lat              DOUBLE PRECISION,
  lng              DOUBLE PRECISION,
  address          TEXT NOT NULL,
  comment          TEXT,
  warehouse_id     INTEGER NOT NULL,   -- POS warehouse the goods leave from
  subtotal         DOUBLE PRECISION NOT NULL,
  delivery_fee     DOUBLE PRECISION,   -- NULL until staff confirm the order
  total            DOUBLE PRECISION NOT NULL,
  status           TEXT NOT NULL DEFAULT 'created'
                     CHECK (status IN ('created','confirmed','packed','delivering','delivered','cancelled')),
  payment_method   TEXT,               -- set on delivery
  cancel_reason    TEXT,
  staff_chat_id    TEXT,
  staff_message_id INTEGER,
  created_at       TIMESTAMPTZ NOT NULL,
  updated_at       TIMESTAMPTZ NOT NULL,
  UNIQUE (customer_id, client_ref)
);
CREATE INDEX idx_delivery_orders_status ON delivery_orders(status);

-- Names and prices are copied so later product edits don't change an order.
CREATE TABLE delivery_order_items (
  id           SERIAL PRIMARY KEY,
  order_id     INTEGER NOT NULL REFERENCES delivery_orders(id) ON DELETE CASCADE,
  product_id   INTEGER NOT NULL,
  product_name TEXT NOT NULL,
  unit         TEXT NOT NULL,
  qty          INTEGER NOT NULL CHECK (qty > 0),
  unit_price   DOUBLE PRECISION NOT NULL,
  subtotal     DOUBLE PRECISION NOT NULL
);
CREATE INDEX idx_delivery_items_order ON delivery_order_items(order_id);

-- Order history, and the queue of changes the POS still has to apply.
CREATE TABLE delivery_order_events (
  id          SERIAL PRIMARY KEY,
  -- What the POS remembers as applied. Unlike id, never repeats in a new database.
  uid         UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  order_id    INTEGER NOT NULL REFERENCES delivery_orders(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status   TEXT NOT NULL,
  actor_type  TEXT NOT NULL CHECK (actor_type IN ('staff','customer')),
  actor_id    INTEGER,
  actor_name  TEXT,
  actor_role  TEXT,
  created_at  TIMESTAMPTZ NOT NULL,
  pos_applied BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX idx_delivery_events_order   ON delivery_order_events(order_id);
CREATE INDEX idx_delivery_events_pending ON delivery_order_events(id) WHERE NOT pos_applied;

-- stock_qty is the POS figure. Changes the POS has not applied yet are not in
-- it, so they are added here; otherwise two orders could sell the same goods.
CREATE VIEW delivery_product_stock AS
SELECT p.id, p.stock_qty + COALESCE(d.delta, 0) AS qty
FROM delivery_products p
LEFT JOIN (
  SELECT i.product_id,
         SUM(CASE WHEN e.to_status = 'cancelled' THEN i.qty ELSE -i.qty END) AS delta
  FROM delivery_order_events e
  JOIN delivery_order_items i ON i.order_id = e.order_id
  WHERE NOT e.pos_applied
    -- leaving 'created' takes goods, unless cancelled; cancelling later returns them
    AND (e.from_status = 'created') <> (e.to_status = 'cancelled')
  GROUP BY i.product_id
) d ON d.product_id = p.id;
