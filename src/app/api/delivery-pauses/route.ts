import { getDb, isDbConfigured } from '@/lib/db';
import { ok } from '@/lib/api';
import { loadRateCard } from '@/lib/rate-card';
import { currentShipWeek, deliveryWeeksStatus, offeredShipWeeks } from '@/lib/delivery-limit';

/**
 * GET /api/delivery-pauses — public: the shipping rate card (state groups, their
 * rates and on/off switches; null when it can't be read, which closes delivery),
 * this week's shipment (shown as SOLD OUT) and the future shipment weeks checkout
 * offers, each open or full (no counts are shown to shoppers). weekFull = every
 * offered week is full. The server checks everything again at checkout.
 *
 * The group switches are edited in Admin → Settings (PUT /api/admin/rate-card).
 */
export async function GET() {
  const currentWeek = currentShipWeek();
  const open = () => offeredShipWeeks().map((week) => ({ week, full: false }));
  try {
    if (!isDbConfigured()) return ok({ rateCard: null, weekFull: false, currentWeek, weeks: open() });
    const db = getDb();
    const [rateCard, status] = await Promise.all([loadRateCard(db), deliveryWeeksStatus(db)]);
    return ok({ rateCard, weekFull: status.allFull, currentWeek, weeks: status.weeks.map(({ week, full }) => ({ week, full })) });
  } catch (e) {
    console.error('Delivery pauses fetch error:', e);
    return ok({ rateCard: null, weekFull: false, currentWeek, weeks: open() });
  }
}
