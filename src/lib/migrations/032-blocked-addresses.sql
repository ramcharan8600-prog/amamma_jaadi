-- Blocked customers can also be blocked by delivery address (owner, 2026-11-30):
-- a normalised "street|ZIP|unit" key (see addressKey in src/lib/blocked-customers.ts),
-- taken from the order whose number is given when blocking.
ALTER TABLE blocked_customers ADD COLUMN address TEXT;
ALTER TABLE blocked_customers ADD COLUMN address_key TEXT;
CREATE INDEX IF NOT EXISTS idx_blocked_customers_address_key ON blocked_customers(address_key);
