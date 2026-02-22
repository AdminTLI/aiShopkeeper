-- WhatsApp AI Shopkeeper - Declarative schema
-- Run once in Supabase SQL Editor (Dashboard > SQL Editor > New query)

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS sellers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  whatsapp_number TEXT NOT NULL UNIQUE,
  business_name TEXT,
  mobile_money_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sellers_whatsapp_number ON sellers(whatsapp_number);

CREATE TABLE IF NOT EXISTS inventory (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id UUID NOT NULL REFERENCES sellers(id) ON DELETE CASCADE,
  item_name TEXT NOT NULL,
  quantity_available INTEGER NOT NULL CHECK (quantity_available >= 0),
  proposed_price DECIMAL(12,2) NOT NULL,
  floor_price DECIMAL(12,2) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT inventory_floor_lte_proposed CHECK (floor_price <= proposed_price)
);

CREATE INDEX IF NOT EXISTS idx_inventory_seller_id ON inventory(seller_id);

CREATE TABLE IF NOT EXISTS customers (
  whatsapp_number TEXT PRIMARY KEY,
  buyer_reputation INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS active_sessions (
  session_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id TEXT NOT NULL REFERENCES customers(whatsapp_number),
  seller_id UUID NOT NULL REFERENCES sellers(id),
  last_message_ts TIMESTAMPTZ NOT NULL,
  context_summary TEXT,
  state TEXT NOT NULL,
  pending_checkout_item_id UUID REFERENCES inventory(id),
  pending_checkout_agreed_price DECIMAL(12,2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(customer_id, seller_id)
);

CREATE INDEX IF NOT EXISTS idx_active_sessions_last_message_ts ON active_sessions(last_message_ts);
CREATE INDEX IF NOT EXISTS idx_active_sessions_seller_customer ON active_sessions(seller_id, customer_id);

-- ---------------------------------------------------------------------------
-- RLS (Row Level Security)
-- ---------------------------------------------------------------------------

ALTER TABLE sellers ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE active_sessions ENABLE ROW LEVEL SECURITY;

-- Backend uses Supabase service_role key (bypasses RLS). These policies allow
-- all operations so that RLS is on and future dashboard/auth can add stricter
-- compartmentalization (e.g. by seller_id, whatsapp_number).
CREATE POLICY sellers_allow_service ON sellers FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY inventory_allow_service ON inventory FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY customers_allow_service ON customers FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY active_sessions_allow_service ON active_sessions FOR ALL USING (true) WITH CHECK (true);
