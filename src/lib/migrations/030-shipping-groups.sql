-- Shipping rate card by state groups (owner, 2026-11-29). Replaces the Texas /
-- nearby / far rates and the delivery_pauses switches: each group has its own
-- rates, minimum and wording, and an on/off switch. A state in no group is not
-- delivered to. The rows are filled from the private seed in docs/internal
-- (never committed while the repo is public) and edited in Admin → Settings.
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
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS shipping_group_states (
  state TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES shipping_groups(id) ON DELETE CASCADE
);

-- The delivery service each order was sold with (see DELIVERY_SERVICES), for
-- emails and admin. Orders before this migration have NULL.
ALTER TABLE orders ADD COLUMN shipping_service TEXT;
