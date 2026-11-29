import { NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { getDb, isDbConfigured } from '@/lib/db';
import { verifySessionToken, SESSION_COOKIE } from '@/lib/session';
import { ok, fail } from '@/lib/api';
import { loadRateCard, saveRateCard } from '@/lib/rate-card';
import { validateRateCard } from '@/lib/shipping-groups';

async function isAuthenticated(): Promise<boolean> {
  const session = (await cookies()).get(SESSION_COOKIE);
  return Boolean(session?.value && verifySessionToken(session.value));
}

/** GET /api/admin/rate-card — admin: the shipping rate card ({ rateCard: null } when none is saved yet). */
export async function GET() {
  if (!(await isAuthenticated())) return fail('Unauthorized', 401);
  if (!isDbConfigured()) return fail('Database is not configured', 503);
  return ok({ rateCard: await loadRateCard(getDb()) });
}

/**
 * PUT /api/admin/rate-card — admin: { rateCard: { groups: [...] } } replaces the whole
 * card (rates, minimums, wording, states, which carts each group takes, on/off).
 * Checkout and the server use it from the next request on.
 */
export async function PUT(request: NextRequest) {
  if (!(await isAuthenticated())) return fail('Unauthorized', 401);
  try {
    const body = await request.json().catch(() => null) as { rateCard?: unknown } | null;
    const checked = validateRateCard(body?.rateCard);
    if (!checked.ok) return fail(checked.error, 400);
    if (!isDbConfigured()) return fail('Database is not configured', 503);
    const db = getDb();
    await saveRateCard(db, checked.card);
    return ok({ rateCard: await loadRateCard(db) });
  } catch (e) {
    console.error('Rate card update error:', e);
    return fail('Failed to save the shipping rates', 500);
  }
}
