import { describe, it, expect } from 'vitest';
import {
  calculateOrderTotals,
  calculateShippingQuote,
  DELIVERY_STATE_OPTIONS,
  roundMoney,
  isTexas,
  getShippingZone,
  getDeliveryMinimumSubtotal,
  getDeliveryMinimumShortfall,
  isSupportedDeliveryState,
  normalizeStateCode,
  shippingMethodLabel,
  deliveryService,
  deliveryServiceLabel,
  isExpressDeliveryService,
  deliveryRestriction,
  isComboBoxCart,
  hasMiniCombo,
  SALES_TAX_RATE,
  SALES_TAX_LABEL,
  salesTaxLineLabel,
} from './pricing';
import {
  anyDeliveryOpen, cartShippingType, DELIVERY_ZONE_PAUSED_ERROR, groupCartError, groupForState, RATE_CARD_UNAVAILABLE_ERROR,
  stateDeliveryError, STATE_NOT_SERVED_ERROR, validateRateCard,
} from './shipping-groups';
import { getProductById } from '@/data/products';
import { TEST_GROUPS, TEST_RATE_CARD, testRateCard } from '@/test-support/rate-card-fixture';

describe('pricing — Texas sales tax on the taxable portion only', () => {
  it('uses the 8.25% Texas rate', () => {
    expect(SALES_TAX_RATE).toBe(0.0825);
    expect(SALES_TAX_LABEL).toBe('Sales Tax (8.25%)');
    expect(salesTaxLineLabel(1.49)).toBe('Sales Tax (8.25%)');
    expect(salesTaxLineLabel(0)).toBe('Sales tax (sweets are tax-free)');
  });

  it('charges NO tax on an all-exempt order (bakery items)', () => {
    expect(calculateOrderTotals(40, { taxableSubtotal: 0 })).toEqual({
      subtotal: 40,
      tax: 0,
      shipping: 0,
      total: 40,
    });
  });

  it('taxes a fully taxable order (pickles only)', () => {
    expect(calculateOrderTotals(14, { taxableSubtotal: 14 })).toEqual({
      subtotal: 14,
      tax: 1.16,
      shipping: 0,
      total: 15.16,
    });
  });

  it('taxes only the taxable share of a MIXED order', () => {
    expect(calculateOrderTotals(54, { taxableSubtotal: 14 })).toEqual({
      subtotal: 54,
      tax: 1.16,
      shipping: 0,
      total: 55.16,
    });
  });

  it('treats the whole subtotal as taxable when not told otherwise', () => {
    expect(calculateOrderTotals(100).tax).toBe(8.25);
  });

  it('never taxes more than the subtotal, even on bad input', () => {
    expect(calculateOrderTotals(10, { taxableSubtotal: 999 }).tax).toBe(roundMoney(10 * 0.0825));
    expect(calculateOrderTotals(10, { taxableSubtotal: -5 }).tax).toBe(0);
  });
});

describe('isTexas helper', () => {
  it('recognises TX in any case', () => {
    expect(isTexas('TX')).toBe(true);
    expect(isTexas('tx')).toBe(true);
    expect(isTexas('Tx')).toBe(true);
    expect(isTexas(' TX ')).toBe(true);
  });
  it('rejects non-Texas states', () => {
    expect(isTexas('AZ')).toBe(false);
    expect(isTexas('OR')).toBe(false);
    expect(isTexas('')).toBe(false);
    expect(isTexas(undefined)).toBe(false);
    expect(isTexas(null)).toBe(false);
  });
});


// ── Shipping by state group (owner, 2026-11-29; rates from a made-up test card) ──
const box = (quantity = 1) => ({ productId: 'sweet-assorted-box', quantity });
const pack = { productId: 'sweet-bobbatlu-taste-pack' };
const bobBox = (quantity = 1) => ({ productId: 'sweet-assorted-bobbatlu-box', quantity });
const malpuri = { productId: 'sweet-malpuri' };
const kova = { productId: 'sweet-kova' };
const mini = { productId: 'gift-box-mini-combo' };

/** Shipping the checkout and server charge for these cart lines. */
function ship(items: Array<{ productId: string; quantity?: number }>, subtotal: number, state: string, picklesOnly = false, rateCard = TEST_RATE_CARD) {
  return calculateShippingQuote(subtotal, {
    fulfillmentType: 'delivery', deliveryState: state, picklesOnly, comboBoxesOnly: isComboBoxCart(items), rateCard,
  }).shipping;
}

describe('shipping by state group', () => {
  it.each([
    ['TX', 40, 5.99], ['TX', 99.99, 5.99], ['TX', 100, 3.99], ['TX', 250, 3.99],
    ['GA', 40, 9.99], ['GA', 100, 9.99], ['OK', 150, 9.99],
    ['AZ', 60, 11.99], ['OR', 150, 11.99],
  ])('a mix cart to %s at $%s pays $%s', (state, subtotal, rate) => {
    expect(ship([kova], subtotal as number, state as string)).toBe(rate);
  });

  it('charges combo-box carts the combo rate: the 10:10 box with or without its Taste Pack, and the Mini Combo', () => {
    expect(ship([box()], 60, 'GA')).toBe(7.99);
    expect(ship([box(2), pack], 144, 'GA')).toBe(7.99);
    expect(ship([mini], 48, 'GA')).toBe(7.99);
    expect(ship([box(), mini], 108, 'AZ')).toBe(10.99);
    // The group's lower rate from $100 applies to combo carts too.
    expect(ship([box()], 60, 'TX')).toBe(5.99);
    expect(ship([box(2)], 120, 'TX')).toBe(3.99);
  });

  it('charges the 8:8 Bobbatlu box, loose sweets and boxes mixed with anything the mix rate', () => {
    expect(ship([bobBox()], 49.99, 'GA')).toBe(9.99);
    expect(ship([box(), malpuri], 100, 'GA')).toBe(9.99);
    expect(ship([box(), { productId: 'pickle-chicken' }], 78, 'AZ')).toBe(11.99);
  });

  it('adds the group\'s Taste Pack extra to the fee when the Taste Pack is in the cart', () => {
    const withPack = (state: string, subtotal: number, combo = true) => calculateShippingQuote(subtotal, {
      fulfillmentType: 'delivery', deliveryState: state, comboBoxesOnly: combo, tastePackInCart: true, rateCard: TEST_RATE_CARD,
    });
    expect(withPack('AZ', 84).shipping).toBe(12.99);
    expect(withPack('AZ', 124, false).shipping).toBe(13.99);
    expect(withPack('WY', 84).shipping).toBe(14.99);
    expect(withPack('GA', 84).shipping).toBe(7.99);
    // No lower rate is shown as savings because of the extra.
    expect(withPack('AZ', 84)).toMatchObject({ regularShipping: 12.99, savings: 0 });
  });

  it('charges pickles only the group pickle rate at any value, with no lower rate', () => {
    expect(ship([{ productId: 'pickle-chicken' }], 18, 'TX', true)).toBe(6.99);
    expect(ship([{ productId: 'pickle-chicken' }], 150, 'TX', true)).toBe(6.99);
    expect(ship([{ productId: 'pickle-chicken' }], 18, 'AZ', true)).toBe(6.99);
  });

  it('shows the lower rate as savings on the regular one', () => {
    expect(calculateShippingQuote(100, { fulfillmentType: 'delivery', deliveryState: 'TX', rateCard: TEST_RATE_CARD })).toEqual({
      shipping: 3.99, regularShipping: 5.99, referenceShipping: 5.99, savings: 2, discountedShippingMinimum: 100,
    });
    expect(calculateShippingQuote(99, { fulfillmentType: 'delivery', deliveryState: 'TX', rateCard: TEST_RATE_CARD }))
      .toEqual({ shipping: 5.99, regularShipping: 5.99, referenceShipping: 5.99, savings: 0 });
  });

  it('quotes nothing for pickup, a state in no group, or no rate card (checkout refuses those deliveries first)', () => {
    expect(calculateShippingQuote(80, { fulfillmentType: 'pickup', deliveryState: 'TX', rateCard: TEST_RATE_CARD }).shipping).toBe(0);
    expect(ship([kova], 80, 'ME')).toBe(0);
    expect(calculateShippingQuote(80, { fulfillmentType: 'delivery', deliveryState: 'TX' }).shipping).toBe(0);
    expect(calculateShippingQuote(80, { fulfillmentType: 'delivery', deliveryState: 'TX', rateCard: TEST_RATE_CARD, freeDelivery: true }).shipping).toBe(0);
  });

  it("uses each group's minimum for combo and mix carts, never for pickles", () => {
    expect(getDeliveryMinimumSubtotal(TEST_RATE_CARD, 'AZ')).toBe(60);
    expect(getDeliveryMinimumSubtotal(TEST_RATE_CARD, 'AZ', true)).toBe(0);
    expect(getDeliveryMinimumSubtotal(TEST_RATE_CARD, 'GA')).toBe(0);
    expect(getDeliveryMinimumSubtotal(TEST_RATE_CARD, 'ME')).toBe(0);
    expect(getDeliveryMinimumShortfall(48, TEST_RATE_CARD, 'AZ')).toBe(12);
    expect(getDeliveryMinimumShortfall(60, TEST_RATE_CARD, 'AZ')).toBe(0);
    expect(getDeliveryMinimumShortfall(18, TEST_RATE_CARD, 'AZ', true)).toBe(0);
  });
});

describe('which states and carts a group takes', () => {
  it('refuses a state in no group, a group switched off, and a missing card', () => {
    expect(stateDeliveryError(TEST_RATE_CARD, 'GA')).toBeNull();
    expect(stateDeliveryError(TEST_RATE_CARD, 'ME')).toBe(STATE_NOT_SERVED_ERROR);
    expect(stateDeliveryError(testRateCard(['NEAR']), 'GA')).toBe(DELIVERY_ZONE_PAUSED_ERROR);
    expect(stateDeliveryError(null, 'GA')).toBe(RATE_CARD_UNAVAILABLE_ERROR);
  });

  it('lets a box-only group take the 10:10 box and pickles, but not mixed carts or the Mini Combo', () => {
    const group = groupForState(TEST_RATE_CARD, 'WY')!;
    expect(groupCartError(group, 'combo', false)).toBeNull();
    expect(groupCartError(group, 'pickles', false)).toBeNull();
    expect(groupCartError(group, 'combo', true)).toBe(
      'Delivery to this state is for orders of only the 10:10 Assorted Box or pickles. Remove the other items, or choose pickup.');
    expect(groupCartError(group, 'mix', false)).toBe(groupCartError(group, 'combo', true));
    expect(groupCartError(groupForState(TEST_RATE_CARD, 'GA')!, 'mix', true)).toBeNull();
  });

  it('knows when any delivery is open', () => {
    expect(anyDeliveryOpen(TEST_RATE_CARD)).toBe(true);
    expect(anyDeliveryOpen(testRateCard(['TX', 'NEAR', 'FAR', 'BOX']))).toBe(false);
    expect(anyDeliveryOpen(null)).toBe(false);
  });

  it('sorts carts into combo, pickles and mix', () => {
    expect(isComboBoxCart([box()])).toBe(true);
    expect(isComboBoxCart([box(), pack])).toBe(true);
    expect(isComboBoxCart([mini, box()])).toBe(true);
    expect(isComboBoxCart([pack])).toBe(false);
    expect(isComboBoxCart([bobBox()])).toBe(false);
    expect(isComboBoxCart([box(), malpuri])).toBe(false);
    expect(hasMiniCombo([box(), mini])).toBe(true);
    expect(hasMiniCombo([box()])).toBe(false);
    expect(cartShippingType(true, false)).toBe('pickles');
    expect(cartShippingType(false, true)).toBe('combo');
    expect(cartShippingType(false, false)).toBe('mix');
  });

  it('classifies zones (used for shipping routes, no longer for prices)', () => {
    expect(getShippingZone('tx')).toBe('texas');
    expect(getShippingZone('GA')).toBe('nearby');
    expect(getShippingZone('AZ')).toBe('far');
  });
});

describe('validateRateCard', () => {
  const groups = () => TEST_GROUPS.map((g) => ({ ...g, states: [...g.states] }));

  it('accepts the test card and cleans up state codes', () => {
    const input = groups();
    input[0] = { ...input[0], states: [' tx '] };
    const checked = validateRateCard({ groups: input });
    expect(checked.ok && checked.card.groups[0].states).toEqual(['TX']);
  });

  it.each([
    ['no groups', { groups: [] }, 'between 1 and 20 groups'],
    ['a state in two groups', { groups: [...groups(), { ...TEST_GROUPS[0], id: 'G9', name: 'Copy', states: ['TX'] }] }, 'TX is in both TX and G9'],
    ['Alaska', { groups: [{ ...TEST_GROUPS[0], states: ['AK'] }] }, 'AK in group TX is not a state we can deliver to'],
    ['a rate with fractions of a cent', { groups: [{ ...TEST_GROUPS[0], mixRate: 5.999 }] }, 'enter a shipping rate'],
    ['a lower rate without its order value', { groups: [{ ...TEST_GROUPS[0], discountFrom: null }] }, 'fill in both'],
    ['unknown wording', { groups: [{ ...TEST_GROUPS[0], mixService: 'overnight' }] }, 'choose the shipping wording'],
    ['missing cart switches', { groups: [{ ...TEST_GROUPS[0], allowMix: undefined }] }, 'which carts it takes'],
    ['a duplicate id', { groups: [TEST_GROUPS[0], { ...TEST_GROUPS[1], id: 'tx' }] }, 'Group TX appears twice'],
  ])('refuses %s', (_, card, message) => {
    const checked = validateRateCard(card);
    expect(checked.ok).toBe(false);
    expect(!checked.ok && checked.error).toContain(message);
  });
});

describe('delivery-state validation', () => {
  it('offers every contiguous state plus DC exactly once', () => {
    const codes = DELIVERY_STATE_OPTIONS.map(({ code }) => code);
    expect(codes).toEqual([
      'AL', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA',
      'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA',
      'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM',
      'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD',
      'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY',
    ]);
    expect(new Set(codes).size).toBe(49);
    expect(codes.every((code) => isSupportedDeliveryState(code))).toBe(true);
    for (const excluded of ['AK', 'HI', 'PR', 'VI', 'TE', 'TC']) {
      expect(codes).not.toContain(excluded);
    }
    expect(codes.every((code) => /^[A-Z]{2}$/.test(code))).toBe(true);
  });

  it('rejects full names, state typos, empty values and malformed input', () => {
    for (const state of [
      'T', 'Tex', 'Texas', 'TE', 'TC', 'Not a state', '', '   ', undefined, null, 42, {}, [],
    ]) {
      expect(isSupportedDeliveryState(state)).toBe(false);
    }
  });

  it('normalizes valid code casing and safely handles non-text API input', () => {
    expect(normalizeStateCode(' tx ')).toBe('TX');
    expect(normalizeStateCode(42)).toBe('');
    expect(normalizeStateCode({ state: 'TX' })).toBe('');
  });

  it('accepts all configured contiguous destinations and DC', () => {
    for (const state of ['TX', 'OK', 'OR', 'AZ', 'DC']) {
      expect(isSupportedDeliveryState(state)).toBe(true);
    }
  });

  it('does not allow Alaska, Hawaii, territories or arbitrary input', () => {
    for (const state of ['AK', 'HI', 'PR', 'XX', '', undefined]) {
      expect(isSupportedDeliveryState(state)).toBe(false);
    }
  });
});

describe('pricing — pickup and general', () => {
  it('identifies the standard shipping service consistently', () => {
    expect(shippingMethodLabel('standard')).toBe('UPS 2nd Day Air');
    expect(shippingMethodLabel(undefined)).toBe('UPS 2nd Day Air');
    expect(shippingMethodLabel('standard', true)).toBe('Express shipping');
    expect(shippingMethodLabel(undefined, true)).toBe('Express shipping');
    expect(shippingMethodLabel(null, true)).toBe('Express shipping');
    expect(shippingMethodLabel('ground', true)).toBe('Ground — estimated 2–5 business days in transit');
    expect(shippingMethodLabel('expedited', true)).toBe('Expedited — estimated 2 business days in transit');
  });

  it('does NOT charge shipping for pickup, even below $60', () => {
    expect(calculateOrderTotals(30, { fulfillmentType: 'pickup' }).shipping).toBe(0);
  });

  it('pickup remains free regardless of the merchandise subtotal', () => {
    expect(
      calculateOrderTotals(14, { fulfillmentType: 'pickup' }).shipping
    ).toBe(0);
  });

  it('taxes the delivery fee when Texas merchandise is taxable', () => {
    const t = calculateOrderTotals(30, { fulfillmentType: 'delivery', rateCard: TEST_RATE_CARD, taxableSubtotal: 30, deliveryState: 'TX' });
    expect(t.tax).toBe(roundMoney((30 + 5.99) * 0.0825));
    expect(t.total).toBe(roundMoney(30 + t.tax + 5.99));
  });

  it('subtotal + tax + shipping always equals total exactly (no float dust), with no operational fee', () => {
    for (const s of [2.5, 5, 14, 16, 30, 37.5, 49.99, 123.45, 999.99]) {
      const totals = calculateOrderTotals(s, { fulfillmentType: 'delivery', rateCard: TEST_RATE_CARD, deliveryState: 'TX', taxableSubtotal: s });
      expect(Object.keys(totals).sort()).toEqual(['shipping', 'subtotal', 'tax', 'total']);
      expect(roundMoney(totals.subtotal + totals.tax + totals.shipping)).toBe(totals.total);
    }
    for (const s of [2.5, 14, 30, 49.99, 123.45]) {
      const { subtotal, tax, shipping, total } = calculateOrderTotals(s, { fulfillmentType: 'delivery', rateCard: TEST_RATE_CARD, deliveryState: 'AZ' });
      expect(roundMoney(subtotal + tax + shipping)).toBe(total);
    }
  });

  it('never returns fractional cents', () => {
    for (const s of [2.5, 14, 33.33, 66.67, 87.77]) {
      const { tax, total } = calculateOrderTotals(s);
      expect(Number.isInteger(Math.round(tax * 100))).toBe(true);
      expect(tax * 100).toBeCloseTo(Math.round(tax * 100), 9);
      expect(total * 100).toBeCloseTo(Math.round(total * 100), 9);
    }
  });

  it('coerces junk and negatives to a zero order', () => {
    expect(calculateOrderTotals(0)).toEqual({ subtotal: 0, tax: 0, shipping: 0, total: 0 });
    expect(calculateOrderTotals(-5)).toEqual({ subtotal: 0, tax: 0, shipping: 0, total: 0 });
    expect(calculateOrderTotals(NaN as unknown as number)).toEqual({
      subtotal: 0, tax: 0, shipping: 0, total: 0,
    });
  });

  it('rounds half up to the nearest cent', () => {
    expect(roundMoney(1.155)).toBe(1.16);
    expect(roundMoney(0.005)).toBe(0.01);
    expect(roundMoney(2.674999)).toBe(2.67);
  });
});



describe('deliveryService', () => {
  it("uses the group's wording for the cart type", () => {
    expect(deliveryService(TEST_RATE_CARD, 'TX', false, false)).toBe('texas');
    expect(deliveryService(TEST_RATE_CARD, 'TX', true, false)).toBe('texas');
    expect(deliveryService(TEST_RATE_CARD, 'OK', false, false)).toBe('express');
    expect(deliveryService(TEST_RATE_CARD, 'FL', false, true)).toBe('standard');
    expect(deliveryService(TEST_RATE_CARD, 'AZ', false, false)).toBe('second-day-air');
    expect(deliveryService(TEST_RATE_CARD, 'AZ', true, false)).toBe('standard');
    expect(deliveryService(TEST_RATE_CARD, 'WY', false, false)).toBe('second-day-air-required');
    // No group: a safe generic wording (checkout refuses the delivery anyway).
    expect(deliveryService(TEST_RATE_CARD, 'ME', false, false)).toBe('second-day-air');
    expect(deliveryService(null, 'TX', true, false)).toBe('standard');
  });

  it('labels each service, keeping a legacy recorded method', () => {
    expect(deliveryServiceLabel('texas')).toBe('Shipping (estimated 1 business day after dispatch)');
    expect(deliveryServiceLabel('express')).toBe('Express shipping (2-day ETA)');
    expect(deliveryServiceLabel('second-day-air')).toBe('UPS 2nd Day Air');
    expect(deliveryServiceLabel('second-day-air-required')).toBe('UPS 2Day Air (Required)');
    expect(deliveryServiceLabel('standard', 'standard')).toBe('Express shipping');
    expect(deliveryServiceLabel('express', 'ground')).toBe('Ground — estimated 2–5 business days in transit');
  });

  it('treats nearby Express and UPS 2nd Day Air as express for the sweets note', () => {
    expect(isExpressDeliveryService('express')).toBe(true);
    expect(isExpressDeliveryService('second-day-air')).toBe(true);
    expect(isExpressDeliveryService('standard')).toBe(false);
    expect(isExpressDeliveryService('texas')).toBe(false);
  });
});


describe('deliveryRestriction', () => {
  const sweetMemories = getProductById('gift-box-sweet-memories')!;
  const mini = getProductById('gift-box-mini-combo')!;

  it('refuses delivery of the pickup-only $30 box anywhere, at any subtotal', () => {
    for (const state of ['TX', 'OK', 'AZ', null]) {
      expect(deliveryRestriction(sweetMemories, state, 500)).toContain('is pickup only');
    }
  });

  it('no longer limits the Mini Combo Pack to Texas and nearby states (each group decides)', () => {
    expect(deliveryRestriction(mini, 'TX', 48)).toBeNull();
    expect(deliveryRestriction(mini, 'AZ', 96)).toBeNull();
  });

  it('leaves unrestricted products alone', () => {
    expect(deliveryRestriction(getProductById('sweet-malpuri')!, 'AZ', 40)).toBeNull();
  });

  it('still supports a state list with an out-of-state minimum', () => {
    const product = { name: 'Test Box', deliveryStateCodes: ['TX'], deliveryOutsideStateMinimum: 60 };
    expect(deliveryRestriction(product, 'TX', 30)).toBeNull();
    expect(deliveryRestriction(product, 'OK', 60)).toBeNull();
    expect(deliveryRestriction(product, 'OK', 30)).toContain('Add $30.00 more');
  });
});
