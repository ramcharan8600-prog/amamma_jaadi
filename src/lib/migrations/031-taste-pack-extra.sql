-- Extra shipping per rate-card group when the delivery Bobbatlu Taste Pack is in the
-- cart (owner, 2026-11-30: +$2 in G5–G8, folded into the shipping fee, not shown as
-- its own line). 0 = no extra.
ALTER TABLE shipping_groups ADD COLUMN taste_pack_extra REAL NOT NULL DEFAULT 0;
