-- A blocked customer's whole street can be blocked (owner, 2026-11-30): every house
-- and apartment on that street in that ZIP. street_key = "street name|ZIP" without
-- the house number (see streetKey in src/lib/blocked-customers.ts).
ALTER TABLE blocked_customers ADD COLUMN street_key TEXT;
ALTER TABLE blocked_customers ADD COLUMN block_street INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_blocked_customers_street_key ON blocked_customers(street_key);
