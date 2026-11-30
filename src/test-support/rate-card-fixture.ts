import type { RateCard, ShippingGroup } from '@/lib/shipping-groups';

/**
 * A made-up rate card for tests only (the real card lives in D1, never in this
 * public repo). Shaped like the old Texas / nearby / far rates so older checks
 * still read naturally, plus a group that takes only the 10:10 box and pickles
 * (like G6/G8) and two states in no group (ME, VT).
 */
export const TEST_NEARBY_STATES = ['AL', 'AR', 'CO', 'FL', 'GA', 'IA', 'IL', 'KS', 'LA', 'MO', 'MS', 'NE', 'NM', 'OK', 'TN'];
export const TEST_BOX_ONLY_STATES = ['NV', 'WY'];
export const TEST_NOT_SERVED_STATES = ['ME', 'VT'];
const FAR = [
  'AZ', 'CA', 'CT', 'DE', 'DC', 'ID', 'IN', 'KY', 'MD', 'MA', 'MI', 'MN', 'MT', 'NH', 'NJ', 'NY', 'NC', 'ND', 'OH',
  'OR', 'PA', 'RI', 'SC', 'SD', 'UT', 'VA', 'WA', 'WV', 'WI',
].sort(); // the database lists states alphabetically

const all = { allowCombo: true, allowMiniCombo: true, allowMix: true, allowPickles: true };

export const TEST_GROUPS: ShippingGroup[] = [
  {
    id: 'TX', name: 'Texas', enabled: true, states: ['TX'],
    comboRate: 5.99, mixRate: 5.99, picklesRate: 6.99, minimumSubtotal: 0, discountFrom: 100, discountRate: 3.99,
    comboService: 'texas', mixService: 'texas', picklesService: 'texas', tastePackExtra: 0, ...all,
  },
  {
    id: 'NEAR', name: 'Nearby', enabled: true, states: TEST_NEARBY_STATES,
    comboRate: 7.99, mixRate: 9.99, picklesRate: 6.99, minimumSubtotal: 0, discountFrom: null, discountRate: null,
    comboService: 'standard', mixService: 'express', picklesService: 'standard', tastePackExtra: 0, ...all,
  },
  {
    id: 'FAR', name: 'Far', enabled: true, states: FAR,
    comboRate: 10.99, mixRate: 11.99, picklesRate: 6.99, minimumSubtotal: 60, discountFrom: null, discountRate: null,
    comboService: 'standard', mixService: 'second-day-air', picklesService: 'standard', tastePackExtra: 2, ...all,
  },
  {
    id: 'BOX', name: 'Boxes only', enabled: true, states: TEST_BOX_ONLY_STATES,
    comboRate: 12.99, mixRate: 15.99, picklesRate: 6.99, minimumSubtotal: 60, discountFrom: null, discountRate: null,
    comboService: 'standard', mixService: 'second-day-air-required', picklesService: 'standard', tastePackExtra: 2,
    allowCombo: true, allowMiniCombo: false, allowMix: false, allowPickles: true,
  },
];

export const TEST_RATE_CARD: RateCard = { groups: TEST_GROUPS };

/** The test card with some groups switched off (e.g. ['FAR']). */
export function testRateCard(off: string[] = []): RateCard {
  return { groups: TEST_GROUPS.map((group) => ({ ...group, enabled: !off.includes(group.id) })) };
}

/** Rows to put the test card into a D1/SQLite test database. */
export function rateCardSeedSql(card: RateCard = TEST_RATE_CARD): string {
  const q = (v: string | number | null) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${v}'`);
  const b = (v: boolean) => (v ? 1 : 0);
  return card.groups.map((g, i) =>
    `INSERT INTO shipping_groups (id, name, sort, enabled, combo_rate, mix_rate, pickles_rate, minimum_subtotal, discount_from, discount_rate,
      combo_service, mix_service, pickles_service, allow_combo, allow_mini_combo, allow_mix, allow_pickles, taste_pack_extra)
     VALUES (${[q(g.id), q(g.name), i + 1, b(g.enabled), g.comboRate, g.mixRate, g.picklesRate, g.minimumSubtotal, q(g.discountFrom),
       q(g.discountRate), q(g.comboService), q(g.mixService), q(g.picklesService), b(g.allowCombo), b(g.allowMiniCombo), b(g.allowMix),
       b(g.allowPickles), g.tastePackExtra].join(', ')});\n` +
    g.states.map((s) => `INSERT INTO shipping_group_states (state, group_id) VALUES ('${s}', '${g.id}');\n`).join('')).join('');
}
