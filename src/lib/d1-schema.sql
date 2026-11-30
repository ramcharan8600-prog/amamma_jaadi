-- ============================================================
-- Amamma Jaadi — Cloudflare D1 (SQLite) schema
-- Apply with: wrangler d1 execute amammajaadi --remote --file=src/lib/d1-schema.sql
-- (or via the Cloudflare dashboard D1 console)
-- ============================================================

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  order_number TEXT UNIQUE NOT NULL,
  customer_name TEXT NOT NULL,
  phone_number TEXT NOT NULL,
  email TEXT,
  order_type TEXT NOT NULL,
  pickup_date TEXT,
  pickup_location TEXT,
  delivery_address TEXT,
  delivery_address_normalized TEXT,   -- JSON string
  shipping_method TEXT
    CHECK (shipping_method IN ('standard', 'ground', 'expedited')),
  total_price REAL NOT NULL,
  tax REAL DEFAULT 0,
  maintenance_fee REAL NOT NULL DEFAULT 0 CHECK (maintenance_fee >= 0),
  square_payment_id TEXT UNIQUE,       -- webhook idempotency: one order per payment
  status TEXT NOT NULL DEFAULT 'confirmed',
  payment_status TEXT NOT NULL DEFAULT 'pending',
  refunded_amount REAL NOT NULL DEFAULT 0,
  shipment_status TEXT NOT NULL DEFAULT 'yet_to_ship'
    CHECK (shipment_status IN ('yet_to_ship', 'shipped', 'delivered')),
  tracking_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  coupon_code TEXT,                         -- influencer coupon used (NULL if none)
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  -- Project Shippo (migration 024)
  ship_route TEXT CHECK (ship_route IN ('shippo', 'pirate_ship')),
  ship_box TEXT,
  ship_weight_lb REAL,
  tracking_emailed_at TEXT,
  -- Owner's private note (migration 026): admin pages and the prep email only
  admin_note TEXT,
  -- Delivery shipment week chosen at checkout, its Monday (migration 029)
  ship_week TEXT,
  -- The delivery service the order was sold with (migration 030; DELIVERY_SERVICES)
  shipping_service TEXT
);
CREATE INDEX IF NOT EXISTS idx_orders_ship_week ON orders(ship_week);

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_name TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  product_price REAL NOT NULL,
  selected_tier INTEGER,
  line_total REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_sessions (
  id TEXT PRIMARY KEY,
  square_payment_id TEXT UNIQUE,
  customer_name TEXT NOT NULL,
  email TEXT,
  phone_number TEXT NOT NULL,
  cart_data TEXT NOT NULL,             -- JSON string
  fulfillment_data TEXT,               -- JSON string
  total_amount REAL NOT NULL,          -- tax-inclusive charged total (incl shipping)
  tax REAL DEFAULT 0,
  maintenance_fee REAL NOT NULL DEFAULT 0 CHECK (maintenance_fee >= 0),
  pricing_policy TEXT NOT NULL DEFAULT 'legacy',
  shipping REAL NOT NULL DEFAULT 0,    -- flat delivery fee (0 for pickup / free shipping)
  coupon_code TEXT,                         -- influencer coupon used (NULL if none)
  coupon_snapshot TEXT,                    -- server-validated benefit at checkout
  payment_status TEXT NOT NULL DEFAULT 'pending',
  order_id TEXT,
  idempotency_key TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL DEFAULT (datetime('now', '+30 minutes'))
);

-- Present only after the receipt/items/session/email intent commit together.
-- The transaction attempt token guards stock/coupon changes against replay.
CREATE TABLE IF NOT EXISTS order_finalizations (
  order_id TEXT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  payment_session_id TEXT UNIQUE NOT NULL REFERENCES payment_sessions(id),
  attempt_id TEXT UNIQUE NOT NULL,
  legacy_repair INTEGER NOT NULL DEFAULT 0 CHECK (legacy_repair IN (0, 1)),
  finalized_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Durable, immutable Square request used to reconcile ambiguous charge results.
CREATE TABLE IF NOT EXISTS payment_attempts (
  session_id TEXT PRIMARY KEY REFERENCES payment_sessions(id),
  idempotency_key TEXT NOT NULL UNIQUE,
  request_json TEXT,
  state TEXT NOT NULL CHECK (state IN ('processing', 'unknown', 'completed', 'declined')),
  square_payment_id TEXT,
  lease_token TEXT,
  lease_until TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error_code TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_payment_attempts_recovery
  ON payment_attempts(state, lease_until, updated_at);

CREATE TABLE IF NOT EXISTS event_orders (
  id TEXT PRIMARY KEY,
  customer_name TEXT NOT NULL,
  phone_number TEXT NOT NULL,
  email TEXT,                          -- collected since 2026-07-30; NULL on older rows
  event_type TEXT NOT NULL,
  product_name TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  event_date TEXT NOT NULL,
  delivery_address TEXT,
  payment_status TEXT NOT NULL DEFAULT 'pending',
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Durable transactional-email outbox. Only the UUID is placed on the Queue;
-- customer addresses and rendered email content stay in D1.
CREATE TABLE IF NOT EXISTS email_outbox (
  id TEXT PRIMARY KEY,
  dedupe_key TEXT UNIQUE NOT NULL,
  to_json TEXT NOT NULL,
  cc_json TEXT,
  bcc_json TEXT,
  subject TEXT NOT NULL,
  html TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'retry', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  provider_message_id TEXT,
  last_error TEXT,
  next_attempt_at TEXT,
  lease_until TEXT,
  last_enqueued_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  sent_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Stock counts for tracked products (pickles). IMPORTANT: a product with NO row
-- here is treated as UNTRACKED / always available, so adding this table can
-- never make an existing product silently disappear from the storefront.
CREATE TABLE IF NOT EXISTS inventory (
  product_id TEXT PRIMARY KEY,
  stock_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Seed pickle inventory. `OR IGNORE` keeps existing counts on re-apply.
-- Starting value is a placeholder — set real counts in the admin dashboard.
INSERT OR IGNORE INTO inventory (product_id, stock_count) VALUES
  ('pickle-chicken', 20),
  ('pickle-mutton', 20),
  ('pickle-prawns', 20),
  ('pickle-gongura-chicken', 0);

-- Coupons provide either complimentary pieces or free delivery.
CREATE TABLE IF NOT EXISTS influencer_coupons (
  code TEXT PRIMARY KEY,                   -- uppercase, no spaces
  influencer_name TEXT NOT NULL,
  coupon_type TEXT NOT NULL DEFAULT 'complimentary'
    CHECK (coupon_type IN ('complimentary', 'free_delivery')),
  min_subtotal REAL NOT NULL DEFAULT 0 CHECK (min_subtotal >= 0),
  bonus_item TEXT NOT NULL DEFAULT 'Malai Khaja',  -- item added free
  bonus_qty INTEGER NOT NULL DEFAULT 2,
  times_used INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,       -- 1 = active, 0 = disabled
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Atomic order-number counter (replaces the Postgres sequence).
CREATE TABLE IF NOT EXISTS counters (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
INSERT OR IGNORE INTO counters (name, value) VALUES ('order_number', 1000);

CREATE INDEX IF NOT EXISTS idx_orders_payment ON orders(payment_status);
CREATE INDEX IF NOT EXISTS idx_orders_pickup_date ON orders(pickup_date);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
CREATE INDEX IF NOT EXISTS idx_orders_square_payment ON orders(square_payment_id);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_sessions_square ON payment_sessions(square_payment_id);
CREATE INDEX IF NOT EXISTS idx_events_date ON event_orders(event_date);
CREATE INDEX IF NOT EXISTS idx_email_outbox_delivery
  ON email_outbox(status, next_attempt_at, last_enqueued_at);
CREATE INDEX IF NOT EXISTS idx_email_outbox_created ON email_outbox(created_at);

-- Keep orders.updated_at current on every row change (refunds, status updates).
-- The WHEN guard skips rows where updated_at was already set by the statement;
-- SQLite also runs triggers non-recursively by default, so the inner UPDATE
-- here never re-fires this trigger.
CREATE TRIGGER IF NOT EXISTS trg_orders_updated_at
AFTER UPDATE ON orders
FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE orders SET updated_at = datetime('now') WHERE id = NEW.id;
END;

-- Additive only. Historical receipts are never repriced or guessed.
CREATE TABLE IF NOT EXISTS payment_tax_quotes (
  session_id TEXT PRIMARY KEY REFERENCES payment_sessions(id),
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS payment_receipts (
  session_id TEXT PRIMARY KEY REFERENCES payment_sessions(id),
  square_payment_id TEXT NOT NULL UNIQUE,
  paid_at TEXT NOT NULL,
  date_source TEXT NOT NULL,
  recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS order_tax_records (
  order_id TEXT PRIMARY KEY REFERENCES orders(id),
  session_id TEXT UNIQUE REFERENCES payment_sessions(id),
  paid_at TEXT NOT NULL,
  date_source TEXT NOT NULL,
  environment TEXT NOT NULL,
  destination_state TEXT,
  destination_city TEXT,
  destination_zip TEXT,
  merchandise_cents INTEGER NOT NULL CHECK (merchandise_cents >= 0),
  taxable_merchandise_cents INTEGER NOT NULL CHECK (taxable_merchandise_cents >= 0),
  exempt_merchandise_cents INTEGER NOT NULL CHECK (exempt_merchandise_cents >= 0),
  shipping_cents INTEGER NOT NULL CHECK (shipping_cents >= 0),
  taxable_shipping_cents INTEGER NOT NULL CHECK (taxable_shipping_cents BETWEEN 0 AND shipping_cents),
  tax_cents INTEGER NOT NULL CHECK (tax_cents >= 0),
  total_cents INTEGER NOT NULL,
  rate_basis_points INTEGER NOT NULL,
  shipping_tax_rule TEXT NOT NULL,
  policy_version TEXT NOT NULL,
  review_reason TEXT,
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  recorded_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (taxable_merchandise_cents + exempt_merchandise_cents = merchandise_cents),
  CHECK (merchandise_cents + shipping_cents + tax_cents = total_cents)
);
CREATE INDEX IF NOT EXISTS idx_order_tax_paid_at ON order_tax_records(paid_at);

-- Refund facts are separate events: a Q4 refund must not rewrite a Q3 sale.
CREATE TABLE IF NOT EXISTS order_refunds (
  square_refund_id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  square_payment_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  refunded_at TEXT NOT NULL,
  date_source TEXT NOT NULL,
  recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_order_refunds_date ON order_refunds(refunded_at);
CREATE INDEX IF NOT EXISTS idx_order_refunds_order ON order_refunds(order_id);

-- Corrections append a new allocation; the original refund and audit trail stay.
CREATE TABLE IF NOT EXISTS refund_allocations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  square_refund_id TEXT NOT NULL REFERENCES order_refunds(square_refund_id),
  taxable_merchandise_cents INTEGER NOT NULL CHECK (taxable_merchandise_cents >= 0),
  exempt_merchandise_cents INTEGER NOT NULL CHECK (exempt_merchandise_cents >= 0),
  shipping_cents INTEGER NOT NULL CHECK (shipping_cents >= 0),
  taxable_shipping_cents INTEGER NOT NULL CHECK (taxable_shipping_cents BETWEEN 0 AND shipping_cents),
  tax_cents INTEGER NOT NULL CHECK (tax_cents >= 0),
  note TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_refund_allocations_refund ON refund_allocations(square_refund_id, id);

CREATE TRIGGER IF NOT EXISTS trg_tax_quote_immutable BEFORE UPDATE ON payment_tax_quotes
BEGIN SELECT RAISE(ABORT, 'Tax quotes are immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_tax_record_immutable BEFORE UPDATE ON order_tax_records
BEGIN SELECT RAISE(ABORT, 'Order tax records are immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_refund_allocation_immutable BEFORE UPDATE ON refund_allocations
BEGIN SELECT RAISE(ABORT, 'Append a refund allocation correction instead'); END;

-- Ready-made Bobbatlu is counted in pieces; zero falls back to 1-day preparation.
INSERT OR IGNORE INTO inventory (product_id, stock_count) VALUES ('sweet-bobbatlu', 0);
INSERT OR IGNORE INTO inventory (product_id, stock_count) VALUES ('sweet-kova-bobbatlu', 0);
-- Assorted Box: whole boxes, separate from loose sweets; 0 = Out of Stock.
INSERT OR IGNORE INTO inventory (product_id, stock_count) VALUES ('sweet-assorted-box', 0);
-- Assorted Bobbatlu Box: whole boxes, separate from loose Bobbatlu pieces; 0 = Out of Stock.
INSERT OR IGNORE INTO inventory (product_id, stock_count) VALUES ('sweet-assorted-bobbatlu-box', 0);

-- Owner-confirmed tests stay in order history but are excluded from sales/tax reports.
CREATE TABLE IF NOT EXISTS order_reporting_exclusions (
  order_id TEXT PRIMARY KEY REFERENCES orders(id),
  reason TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Pickup dates marked sold out in admin (migration 022).
CREATE TABLE IF NOT EXISTS sold_out_dates (
  date TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Project Shippo labels and sandbox self-tests (migration 024).
CREATE TABLE IF NOT EXISTS shipping_labels (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  -- buying: purchase sent, not yet confirmed (blocks a second purchase)
  status TEXT NOT NULL CHECK (status IN ('buying', 'purchased', 'voided', 'failed')),
  shippo_shipment_id TEXT,
  shippo_rate_id TEXT,
  shippo_transaction_id TEXT UNIQUE,
  provider TEXT,
  service_token TEXT,
  service_name TEXT,
  amount REAL,
  currency TEXT,
  box TEXT,
  weight_lb REAL,
  ship_date TEXT,
  tracking_number TEXT,
  tracking_url TEXT,
  label_url TEXT,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  purchased_at TEXT,
  voided_at TEXT,
  scanned_at TEXT
);
-- At most one label per order that is being bought or is usable.
CREATE UNIQUE INDEX IF NOT EXISTS idx_shipping_labels_one_active
  ON shipping_labels(order_id) WHERE status IN ('buying', 'purchased');
CREATE INDEX IF NOT EXISTS idx_shipping_labels_order ON shipping_labels(order_id, created_at);

-- Sandbox only: a row here asks the 15-minute job to exercise the Shippo test API
-- (address check, rates, test label, void) and store what came back.
CREATE TABLE IF NOT EXISTS shippo_self_tests (
  id TEXT PRIMARY KEY,
  order_id TEXT,
  -- label: quote + buy the recommended rate · void: void the order's label · track: tracking lookup check
  mode TEXT NOT NULL DEFAULT 'label' CHECK (mode IN ('label', 'void', 'track')),
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'done', 'failed')),
  result_json TEXT,
  requested_at TEXT NOT NULL DEFAULT (datetime('now')),
  ran_at TEXT
);

-- Delivery areas paused in Admin → Production (migration 023). Unused since the
-- state-group rate card (migration 030) gave every group its own on/off switch.
CREATE TABLE IF NOT EXISTS delivery_pauses (
  zone TEXT PRIMARY KEY CHECK (zone IN ('texas', 'nearby', 'far')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Customers the owner no longer accepts orders from (migration 028).
CREATE TABLE IF NOT EXISTS blocked_customers (
  phone TEXT PRIMARY KEY,
  email TEXT,
  name TEXT,
  order_number TEXT,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  -- Delivery address blocked with the customer (migration 032)
  address TEXT,
  address_key TEXT,
  -- Whole street blocked (migration 033): "street name|ZIP" and its switch
  street_key TEXT,
  block_street INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_blocked_customers_address_key ON blocked_customers(address_key);
CREATE INDEX IF NOT EXISTS idx_blocked_customers_street_key ON blocked_customers(street_key);
CREATE INDEX IF NOT EXISTS idx_blocked_customers_email ON blocked_customers(email);

-- Owner-editable shop settings (migration 027), e.g. weekly_delivery_limit.
CREATE TABLE IF NOT EXISTS shop_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Anonymous checkout step counts (migration 025): no customer data.
CREATE TABLE IF NOT EXISTS checkout_funnel (
  visit_id TEXT NOT NULL,
  step TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (visit_id, step)
);
CREATE INDEX IF NOT EXISTS idx_checkout_funnel_created ON checkout_funnel(created_at);

-- Shipping rate card by state groups (migration 030). Rows come from the private
-- seed in docs/internal and Admin → Settings → Shipping rates.
CREATE TABLE IF NOT EXISTS shipping_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  combo_rate REAL NOT NULL,
  mix_rate REAL NOT NULL,
  pickles_rate REAL NOT NULL,
  minimum_subtotal REAL NOT NULL DEFAULT 0,
  discount_from REAL,
  discount_rate REAL,
  combo_service TEXT NOT NULL,
  mix_service TEXT NOT NULL,
  pickles_service TEXT NOT NULL,
  -- Which carts the group takes (G6/G8: the 10:10 box and pickles only).
  allow_combo INTEGER NOT NULL DEFAULT 1 CHECK (allow_combo IN (0, 1)),
  allow_mini_combo INTEGER NOT NULL DEFAULT 1 CHECK (allow_mini_combo IN (0, 1)),
  allow_mix INTEGER NOT NULL DEFAULT 1 CHECK (allow_mix IN (0, 1)),
  allow_pickles INTEGER NOT NULL DEFAULT 1 CHECK (allow_pickles IN (0, 1)),
  -- Extra shipping when the delivery Bobbatlu Taste Pack is in the cart (migration 031).
  taste_pack_extra REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS shipping_group_states (
  state TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES shipping_groups(id) ON DELETE CASCADE
);
