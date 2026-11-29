/**
 * Single source of truth for brand-wide constants.
 * Import from here instead of re-declaring literals across files.
 */

export const BRAND_NAME = 'Amamma Jaadi';
export const BRAND_TAGLINE = 'Flavors of Home';

/**
 * Closes the online shop: every customer-facing page becomes the ShopClosed
 * notice and the checkout API refuses to start a payment. Nothing is deleted
 * and nothing is hidden — it simply says we are not taking orders.
 *
 * The admin portal (/admin) and everything it needs are UNAFFECTED, so orders
 * already paid for can still be prepared, shipped and emailed.
 *
 * CLOSED below is the switch, and one deploy either way: true closes the shop,
 * false opens it.
 *
 * The SHOP_CLOSED environment variable overrides it, and only the test run sets
 * it: 'off' for the suite at large, which checks the open shop, and 'on' in
 * shop-closed.test.ts, which checks the closed one. It is deliberately NOT a
 * NEXT_PUBLIC variable, so it never reaches the browser bundle — don't set it on
 * a deployed Worker, where the pages and the API would then disagree. To open or
 * close the real shop, change CLOSED.
 */
const CLOSED = false;
export const SHOP_CLOSED =
  process.env.SHOP_CLOSED === 'on' ? true
    : process.env.SHOP_CLOSED === 'off' ? false
      : CLOSED;

export const PHONE_NUMBER = '510-574-5578';
export const PHONE_E164 = '+1-510-574-5578';
export const INSTAGRAM_HANDLE = 'AMAMMA_JAADI';

// wa.me requires international format with no '+' or punctuation (e.g. US: 1 + 10 digits).
// Falls back to the business line so the link works even without the env var set.
export const WHATSAPP_NUMBER = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER || '15105745578';
/**
 * Canonical public site origin. Deliberately a CONSTANT, not an env var.
 *
 * This is used for absolute URLs that leave the site — the logo in transactional
 * emails and the SEO/JSON-LD metadata — where the production domain is the only
 * correct value. It used to read `NEXT_PUBLIC_SITE_URL`, which Next.js inlines at
 * BUILD time: a local build picked up `http://localhost:3000` from .env.local and
 * shipped it, so order confirmation emails asked the recipient's own machine for
 * the logo and showed a broken image. Same failure mode as the Square sandbox
 * config leak — a build-time env value must never decide a production URL.
 */
export const SITE_URL = 'https://amammajaadi.com';

/** The shop operates in Dallas, TX (US Central). Used for all business-date math. */
export const BUSINESS_TZ = 'America/Chicago';

// Shipping rates live in the database rate card (Admin → Settings → Shipping rates;
// src/lib/shipping-groups.ts), never in this public repo or in customer copy.

/**
 * Notice on the checkout delivery details step (Step 3; it sat under the Delivery choice until 2026-10-18). Since 2026-10-17 delivery runs as a
 * weekly batch (capped in Admin → Settings, shipped every Monday/Tuesday).
 * Set to null to remove it.
 */
export const DELIVERY_QUEUE_NOTICE: string | null =
  'Delivery orders are freshly prepared and shipped every Monday/Tuesday, so your sweets never sit in a UPS truck over the weekend.';

/** Smallest event (bulk) order, in pieces. The Events form and /api/events both use it. */
export const EVENT_MIN_PIECES = 75;
