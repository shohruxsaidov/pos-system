-- Couriers use their own app over the internet. They are not POS users: they
-- sign in with a one-time code from the manager, never with a POS PIN.

CREATE TABLE delivery_couriers (
  id                 SERIAL PRIMARY KEY,
  name               TEXT NOT NULL,
  phone              TEXT,
  is_active          BOOLEAN NOT NULL DEFAULT TRUE,
  -- SHA-256 of random values; the values themselves are shown or sent once.
  login_code_hash    TEXT UNIQUE,
  login_code_expires TIMESTAMPTZ,
  token_hash         TEXT UNIQUE,        -- one phone per courier
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE delivery_orders ADD COLUMN courier_id INTEGER REFERENCES delivery_couriers(id);
CREATE INDEX idx_delivery_orders_courier ON delivery_orders(courier_id, updated_at) WHERE courier_id IS NOT NULL;

ALTER TABLE delivery_order_events DROP CONSTRAINT delivery_order_events_actor_type_check;
ALTER TABLE delivery_order_events ADD CONSTRAINT delivery_order_events_actor_type_check
  CHECK (actor_type IN ('staff','customer','courier'));
