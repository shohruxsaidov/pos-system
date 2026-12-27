-- Delivery customers, orders and the bot now live in pos-cloud. This database
-- keeps only which order events it has already turned into stock and sales.

DROP TABLE IF EXISTS delivery_order_events;
DROP TABLE IF EXISTS delivery_order_items;
DROP TABLE IF EXISTS delivery_orders;
DROP TABLE IF EXISTS delivery_customers;

-- delivery_warehouse_id stays: warehouses belong to the POS.
DELETE FROM settings WHERE key IN (
  'delivery_enabled', 'delivery_bot_token', 'delivery_staff_chat_id',
  'delivery_app_url', 'delivery_open_time', 'delivery_close_time'
);

CREATE TABLE IF NOT EXISTS delivery_applied_events (
  uid        TEXT PRIMARY KEY,   -- event id from pos-cloud
  applied_at TEXT NOT NULL
);
