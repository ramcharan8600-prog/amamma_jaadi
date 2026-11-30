import type { D1Database } from '@cloudflare/workers-types';
import { normalizeUsPhone } from '@/lib/contact-validation';

/**
 * Customers the owner no longer accepts orders from (owner, 2026-10-17).
 * Checkout refuses a blocked phone number — or the email saved with it, or a
 * delivery to the address saved with it (owner, 2026-11-30) — when the shopper
 * continues to payment, and again before any charge.
 * Lookups fail open: a database hiccup must not stop real customers.
 */
export const BLOCKED_CUSTOMER_MESSAGE =
  'You have been added to the blocked list due to your unprofessional behaviour with our team.';

/** Shown when only the delivery address or its street is blocked (owner's wording, 2026-11-30). */
export const BLOCKED_STREET_MESSAGE =
  "Sorry, we've paused deliveries to this street. Orders delivered here were received, then later disputed with the bank as unknown charges. Pickup in Dallas is still available. We apologise for the inconvenience.";

export interface BlockedCustomer {
  phone: string;
  email: string | null;
  name: string | null;
  order_number: string | null;
  reason: string | null;
  /** The blocked delivery address as shown in admin ("100 Example Hill Dr, 75001"). */
  address?: string | null;
  /** 1 when every house and apartment on that street (same ZIP) is blocked too. */
  block_street?: number;
  created_at: string;
}

export interface AddressParts { line1?: unknown; line2?: unknown; zip?: unknown }

const STREET_WORDS: Record<string, string> = {
  street: 'st', avenue: 'ave', drive: 'dr', road: 'rd', lane: 'ln', court: 'ct', boulevard: 'blvd',
  circle: 'cir', place: 'pl', parkway: 'pkwy', terrace: 'ter', highway: 'hwy', trail: 'trl', way: 'way',
  cove: 'cv', north: 'n', south: 's', east: 'e', west: 'w', apartment: 'apt', suite: 'ste', unit: 'unit',
};
const words = (value: unknown) => (typeof value === 'string' ? value : '').toLowerCase()
  .replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean).map((w) => STREET_WORDS[w] ?? w);

/**
 * "34651 Bunker Hill Drive" + ZIP 48331-3230 → "34651 bunker hill dr|48331|" — the same
 * key however the street is typed (Drive/Dr, capitals, commas). The unit number (Apt 218)
 * is part of the key, so one apartment is blocked, not the whole building. Null without
 * a street or a 5-digit ZIP.
 */
export function addressKey({ line1, line2, zip }: AddressParts): string | null {
  const street = words(line1).join(' ');
  const zip5 = (typeof zip === 'string' ? zip : '').match(/\d{5}/)?.[0];
  if (!street || !zip5) return null;
  const unit = words(line2).filter((w) => /\d/.test(w)).join(' ');
  return `${street}|${zip5}|${unit}`;
}

/**
 * "100 Example Hill Drive" + ZIP 75001 → "example hill dr|75001": the street without
 * the house number, for blocking a whole street. Null without a street name or ZIP.
 */
export function streetKey({ line1, zip }: AddressParts): string | null {
  const parts = words(line1);
  const name = (parts.length > 1 && /\d/.test(parts[0]) ? parts.slice(1) : parts).join(' ');
  const zip5 = (typeof zip === 'string' ? zip : '').match(/\d{5}/)?.[0];
  return name && zip5 ? `${name}|${zip5}` : null;
}

/** The parts of an order's saved delivery address ("line1\nline2\nCity, ST 12345\nUSA"). */
export function orderAddressParts(saved: string | null | undefined): AddressParts | null {
  const lines = (saved ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  const cityLine = lines.findIndex((l) => /,\s*[A-Z]{2}\s+\d{5}/.test(l));
  if (cityLine < 1) return null;
  return { line1: lines[0], line2: cityLine > 1 ? lines[1] : '', zip: lines[cityLine].match(/\d{5}/)?.[0] };
}

function cleanEmail(value: unknown): string | null {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return email.includes('@') ? email.slice(0, 200) : null;
}

/** True when this phone (any US format), email or delivery address is on the blocked list. */
export async function isBlockedCustomer(db: D1Database, phone: unknown, email?: unknown, address?: AddressParts | null): Promise<boolean> {
  return (await blockedCustomerMatch(db, phone, email, address)) !== null;
}

/**
 * Which part of the blocked list matches: 'customer' (phone or email) or 'street' (only
 * the delivery address or its whole street), or null. Fails open like isBlockedCustomer.
 */
export async function blockedCustomerMatch(db: D1Database, phone: unknown, email?: unknown,
  address?: AddressParts | null): Promise<'customer' | 'street' | null> {
  const digits = normalizeUsPhone(phone);
  const mail = cleanEmail(email);
  const key = address ? addressKey(address) : null;
  const street = address ? streetKey(address) : null;
  if (!digits && !mail && !key && !street) return null;
  try {
    const hit = await db.prepare(`SELECT MAX(phone = ? OR (email IS NOT NULL AND email = ?)) AS by_customer
        FROM blocked_customers WHERE phone = ? OR (email IS NOT NULL AND email = ?)
        OR (address_key IS NOT NULL AND address_key = ?) OR (block_street = 1 AND street_key = ?)`)
      .bind(digits ?? '', mail ?? '', digits ?? '', mail ?? '', key ?? '', street ?? '').first<{ by_customer: number | null }>();
    if (!hit || hit.by_customer === null) return null;
    return hit.by_customer ? 'customer' : 'street';
  } catch (error) {
    console.error(JSON.stringify({ event: 'blocked_customer_lookup_failed', error: error instanceof Error ? error.message : String(error) }));
    return null;
  }
}

export async function listBlockedCustomers(db: D1Database): Promise<BlockedCustomer[]> {
  const rows = await db.prepare('SELECT * FROM blocked_customers ORDER BY created_at DESC').all<BlockedCustomer>();
  return rows.results ?? [];
}

/**
 * Add or update a block. Null when the phone number isn't a valid US number. With an
 * order number, that order's delivery address is blocked too, and with `wholeStreet`
 * every house and apartment on its street (same ZIP).
 */
export async function blockCustomer(db: D1Database, input: {
  phone: unknown; email?: unknown; name?: unknown; orderNumber?: unknown; reason?: unknown; wholeStreet?: unknown;
}): Promise<string | null> {
  const phone = normalizeUsPhone(input.phone);
  if (!phone) return null;
  const text = (value: unknown, max: number) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);
  const orderNumber = text(input.orderNumber, 20)?.toUpperCase() ?? null;
  const order = orderNumber
    ? await db.prepare("SELECT delivery_address FROM orders WHERE order_number = ? AND order_type = 'delivery'")
      .bind(orderNumber).first<{ delivery_address: string | null }>()
    : null;
  const parts = orderAddressParts(order?.delivery_address);
  const key = parts ? addressKey(parts) : null;
  const street = parts ? streetKey(parts) : null;
  const wholeStreet = input.wholeStreet === true && Boolean(street);
  const shown = parts && key ? `${String(parts.line1)}${parts.line2 ? `, ${String(parts.line2)}` : ''}, ${String(parts.zip)}` : null;
  await db.prepare(
    `INSERT INTO blocked_customers (phone, email, name, order_number, reason, address, address_key, street_key, block_street)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(phone) DO UPDATE SET email = excluded.email, name = excluded.name,
       order_number = excluded.order_number, reason = excluded.reason,
       address = COALESCE(excluded.address, blocked_customers.address),
       address_key = COALESCE(excluded.address_key, blocked_customers.address_key),
       street_key = COALESCE(excluded.street_key, blocked_customers.street_key),
       block_street = MAX(excluded.block_street, blocked_customers.block_street)`,
  ).bind(phone, cleanEmail(input.email), text(input.name, 100), orderNumber, text(input.reason, 300), shown, key, street,
    wholeStreet ? 1 : 0).run();
  return phone;
}

export async function unblockCustomer(db: D1Database, phone: unknown): Promise<boolean> {
  const digits = normalizeUsPhone(phone);
  if (!digits) return false;
  const result = await db.prepare('DELETE FROM blocked_customers WHERE phone = ?').bind(digits).run();
  return Boolean(result.meta.changes);
}
