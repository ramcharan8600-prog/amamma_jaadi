/**
 * Shipping rate card: state groups, each with its own rates (owner, 2026-11-29).
 *
 * The card itself lives in D1 (tables shipping_groups + shipping_group_states) and
 * is edited in Admin → Settings, so no rate is written in this public repo. This
 * module is pure (no database) so checkout, the server and admin share one set of
 * rules. Every cart is one of three types:
 * - combo: only the combo boxes (10:10 Assorted Box ± Taste Pack, Mini Combo Pack)
 * - pickles: only pickles (no minimum)
 * - mix: anything else (the 8:8 Bobbatlu Box counts as mix, owner 2026-11-29)
 * A state in no group is not delivered to; a group switched off is paused. A group
 * can also take only some cart types (G6 and G8: the 10:10 box and pickles only,
 * owner 2026-11-29).
 */

export const DELIVERY_SERVICES = ['texas', 'standard', 'express', 'second-day-air', 'second-day-air-required'] as const;
export type DeliveryService = typeof DELIVERY_SERVICES[number];

/** What customers read next to the shipping fee, in checkout and emails. */
export const DELIVERY_SERVICE_LABELS: Record<DeliveryService, string> = {
  texas: 'Shipping (estimated 1 business day after dispatch)',
  standard: 'Express shipping',
  express: 'Express shipping (2-day ETA)',
  'second-day-air': 'UPS 2nd Day Air',
  'second-day-air-required': 'UPS 2Day Air (Required)',
};

export type CartShippingType = 'combo' | 'pickles' | 'mix';

export interface ShippingGroup {
  id: string;
  name: string;
  enabled: boolean;
  states: string[];
  comboRate: number;
  mixRate: number;
  picklesRate: number;
  /** Product subtotal needed for combo and mix carts (pickles never have a minimum). 0 = none. */
  minimumSubtotal: number;
  /** Combo and mix carts from this product subtotal pay discountRate instead. */
  discountFrom: number | null;
  discountRate: number | null;
  comboService: DeliveryService;
  mixService: DeliveryService;
  picklesService: DeliveryService;
  /**
   * Added to the shipping fee when the cart holds the delivery Bobbatlu Taste Pack
   * (G5–G8: $2, owner 2026-11-30). Not shown as its own line. 0 = none.
   */
  tastePackExtra: number;
  /** Which carts this group takes. A combo cart holding a Mini Combo Pack also needs allowMiniCombo. */
  allowCombo: boolean;
  allowMiniCombo: boolean;
  allowMix: boolean;
  allowPickles: boolean;
}

export interface RateCard {
  groups: ShippingGroup[];
}

/** Every state and DC checkout lists (Alaska and Hawaii are never delivered). */
export const RATE_CARD_STATE_CODES = [
  'AL', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD',
  'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI',
  'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY',
] as const;

export function cartShippingType(picklesOnly: boolean, comboBoxesOnly: boolean): CartShippingType {
  return picklesOnly ? 'pickles' : comboBoxesOnly ? 'combo' : 'mix';
}

export function groupForState(card: RateCard | null | undefined, state: unknown): ShippingGroup | null {
  const code = typeof state === 'string' ? state.trim().toUpperCase() : '';
  if (!card || !code) return null;
  return card.groups.find((group) => group.states.includes(code)) ?? null;
}

/** True when at least one group with states is switched on. */
export function anyDeliveryOpen(card: RateCard | null | undefined): boolean {
  return Boolean(card?.groups.some((group) => group.enabled && group.states.length > 0));
}

/** Customer-facing refusal when every delivery group is switched off. */
export const DELIVERY_PAUSED_ERROR = 'Delivery is paused right now. Pickup in Dallas is still available.';

/** Customer-facing refusal for a delivery to a switched-off group. */
export const DELIVERY_ZONE_PAUSED_ERROR =
  'Sorry, delivery to this state is paused right now. Please choose pickup or check back soon.';

/** Customer-facing refusal for a state in no group. */
export const STATE_NOT_SERVED_ERROR =
  "Sorry, we don't deliver to this state yet. Please choose pickup or contact us on WhatsApp.";

/** Customer-facing refusal when the rate card could not be read. */
export const RATE_CARD_UNAVAILABLE_ERROR =
  'Delivery prices could not be loaded. Please try again in a moment, or choose pickup.';

/** Why delivery to this state can't be ordered right now, or null when it can. */
export function stateDeliveryError(card: RateCard | null | undefined, state: unknown): string | null {
  if (!card) return RATE_CARD_UNAVAILABLE_ERROR;
  const group = groupForState(card, state);
  if (!group) return STATE_NOT_SERVED_ERROR;
  return group.enabled ? null : DELIVERY_ZONE_PAUSED_ERROR;
}

/**
 * Why this group can't take this cart, or null when it can. `hasMiniCombo` is true
 * when the cart holds a Mini Combo Pack.
 */
export function groupCartError(group: ShippingGroup, type: CartShippingType, hasMiniCombo: boolean): string | null {
  const allowed = type === 'combo' ? group.allowCombo && (!hasMiniCombo || group.allowMiniCombo)
    : type === 'pickles' ? group.allowPickles : group.allowMix;
  if (allowed) return null;
  const takes: string[] = [];
  if (group.allowCombo) takes.push(group.allowMiniCombo ? 'the 10:10 Assorted Box and Mini Combo Pack' : 'the 10:10 Assorted Box');
  if (group.allowMix) takes.push('sweets');
  if (group.allowPickles) takes.push('pickles');
  if (takes.length === 0) return DELIVERY_ZONE_PAUSED_ERROR;
  const list = takes.length > 1 ? `${takes.slice(0, -1).join(', ')} or ${takes[takes.length - 1]}` : takes[0];
  return `Delivery to this state is for orders of only ${list}. Remove the other items, or choose pickup.`;
}

export function groupRate(group: ShippingGroup, type: CartShippingType): number {
  return type === 'combo' ? group.comboRate : type === 'pickles' ? group.picklesRate : group.mixRate;
}

export function groupService(group: ShippingGroup, type: CartShippingType): DeliveryService {
  return type === 'combo' ? group.comboService : type === 'pickles' ? group.picklesService : group.mixService;
}

// ── Validation (admin saves and database reads) ─────────────────────────────

const MAX_RATE = 200;
const isMoney = (value: unknown, max = MAX_RATE): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max &&
  Math.abs(Math.round(value * 100) - value * 100) < 1e-6;
const isService = (value: unknown): value is DeliveryService =>
  typeof value === 'string' && (DELIVERY_SERVICES as readonly string[]).includes(value);

/**
 * Check a whole card (from the admin form or the database). Every state may sit
 * in at most one group; rates are dollars and cents from $0 to $200.
 */
export function validateRateCard(input: unknown): { ok: true; card: RateCard } | { ok: false; error: string } {
  const groupsIn = (input as { groups?: unknown } | null)?.groups;
  if (!Array.isArray(groupsIn) || groupsIn.length === 0 || groupsIn.length > 20) {
    return { ok: false, error: 'The rate card needs between 1 and 20 groups.' };
  }
  const seenIds = new Set<string>();
  const seenStates = new Map<string, string>();
  const groups: ShippingGroup[] = [];
  for (const raw of groupsIn as Array<Record<string, unknown>>) {
    const id = typeof raw?.id === 'string' ? raw.id.trim().toUpperCase() : '';
    const name = typeof raw?.name === 'string' ? raw.name.trim() : '';
    if (!/^[A-Z0-9-]{1,12}$/.test(id)) return { ok: false, error: 'Each group needs a short id such as G1.' };
    if (seenIds.has(id)) return { ok: false, error: `Group ${id} appears twice.` };
    seenIds.add(id);
    if (!name || name.length > 40) return { ok: false, error: `Group ${id} needs a name of up to 40 characters.` };
    if (!Array.isArray(raw.states)) return { ok: false, error: `Group ${id} needs a list of states.` };
    const states: string[] = [];
    for (const s of raw.states) {
      const code = typeof s === 'string' ? s.trim().toUpperCase() : '';
      if (!(RATE_CARD_STATE_CODES as readonly string[]).includes(code)) {
        return { ok: false, error: `${String(s)} in group ${id} is not a state we can deliver to.` };
      }
      const other = seenStates.get(code);
      if (other) return { ok: false, error: `${code} is in both ${other} and ${id}. Put each state in one group.` };
      seenStates.set(code, id);
      if (!states.includes(code)) states.push(code);
    }
    for (const field of ['comboRate', 'mixRate', 'picklesRate'] as const) {
      if (!isMoney(raw[field])) return { ok: false, error: `Group ${id}: enter a shipping rate from $0 to $${MAX_RATE} for every cart type.` };
    }
    if (!isMoney(raw.minimumSubtotal, 1000)) return { ok: false, error: `Group ${id}: the minimum order must be from $0 to $1,000.` };
    const tastePackExtra = raw.tastePackExtra == null || raw.tastePackExtra === '' ? 0 : raw.tastePackExtra;
    if (!isMoney(tastePackExtra, 50)) return { ok: false, error: `Group ${id}: the Taste Pack extra must be from $0 to $50.` };
    const discountFrom = raw.discountFrom == null || raw.discountFrom === '' ? null : raw.discountFrom;
    const discountRate = raw.discountRate == null || raw.discountRate === '' ? null : raw.discountRate;
    if ((discountFrom === null) !== (discountRate === null)) {
      return { ok: false, error: `Group ${id}: fill in both the lower rate and the order value it starts from, or neither.` };
    }
    if (discountFrom !== null && (!isMoney(discountFrom, 10000) || !isMoney(discountRate))) {
      return { ok: false, error: `Group ${id}: the lower rate and its order value must be dollar amounts.` };
    }
    for (const field of ['comboService', 'mixService', 'picklesService'] as const) {
      if (!isService(raw[field])) return { ok: false, error: `Group ${id}: choose the shipping wording for every cart type.` };
    }
    for (const field of ['allowCombo', 'allowMiniCombo', 'allowMix', 'allowPickles'] as const) {
      if (typeof raw[field] !== 'boolean') return { ok: false, error: `Group ${id}: say which carts it takes.` };
    }
    groups.push({
      id, name, enabled: raw.enabled === true, states,
      comboRate: raw.comboRate as number, mixRate: raw.mixRate as number, picklesRate: raw.picklesRate as number,
      minimumSubtotal: raw.minimumSubtotal as number,
      tastePackExtra: tastePackExtra as number,
      discountFrom: discountFrom as number | null, discountRate: discountRate as number | null,
      comboService: raw.comboService as DeliveryService, mixService: raw.mixService as DeliveryService,
      picklesService: raw.picklesService as DeliveryService,
      allowCombo: raw.allowCombo as boolean, allowMiniCombo: raw.allowMiniCombo as boolean,
      allowMix: raw.allowMix as boolean, allowPickles: raw.allowPickles as boolean,
    });
  }
  return { ok: true, card: { groups } };
}
