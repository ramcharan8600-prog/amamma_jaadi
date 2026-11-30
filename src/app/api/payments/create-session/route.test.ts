import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { getProductById } from '@/data/products';
import type { CouponRow } from '@/lib/coupons';
import { MAX_PRODUCT_QUANTITY } from '@/lib/cart-validation';
import { TEST_RATE_CARD, testRateCard } from '@/test-support/rate-card-fixture';
import type { RateCard } from '@/lib/shipping-groups';

const mocks = vi.hoisted(() => {
  const inserts: unknown[][] = [];
  const coupon = vi.fn(async () => null as CouponRow | null);
  const prepare = vi.fn(() => {
    let values: unknown[] = [];
    return {
      bind(...input: unknown[]) { values = input; return this; },
      async run() { inserts.push(values); return { success: true }; },
      first: coupon,
    };
  });
  return {
    inserts, coupon, prepare,
    getStockMap: vi.fn(async () => ({} as Record<string, number>)),
    rateLimit: vi.fn(() => true),
    isSoldOutDate: vi.fn<(db: unknown, date: unknown) => Promise<boolean>>(async () => false),
    loadRateCard: vi.fn<(db: unknown) => Promise<RateCard | null>>(async () => null),
    deliveryWeeksStatus: vi.fn(async () => ({
      limit: null as number | null,
      weeks: [] as Array<{ week: string; days: string; used: number; full: boolean }>,
      allFull: false,
    })),
    isBlockedCustomer: vi.fn<(db: unknown, phone: unknown, email?: unknown, address?: unknown) => Promise<boolean>>(async () => false),
    blockedCustomerMatch: vi.fn<(db: unknown, phone: unknown, email?: unknown, address?: unknown) => Promise<'customer' | 'street' | null>>(async () => null),
  };
});

vi.mock('@/lib/db', () => ({
  isDbConfigured: () => true,
  getDb: () => ({ prepare: mocks.prepare, batch: async (statements: Array<{ run: () => Promise<unknown> }>) => {
    const results = []; for (const statement of statements) results.push(await statement.run()); return results;
  } }),
  newId: () => 'TEST_SESSION',
}));
vi.mock('@/lib/square', () => ({
  isSquareEnabled: () => true,
  getSquarePublicConfig: () => ({ appId: 'test-app', locationId: 'test-location', environment: 'sandbox' }),
}));
vi.mock('@/lib/inventory', () => ({ getStockMap: mocks.getStockMap }));
vi.mock('@/lib/rate-limit', () => ({ rateLimit: mocks.rateLimit, getClientIp: () => '127.0.0.1' }));
vi.mock('@/lib/sold-out-dates', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/sold-out-dates')>(),
  isSoldOutDate: mocks.isSoldOutDate,
}));

vi.mock('@/lib/rate-card', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/rate-card')>(),
  loadRateCard: mocks.loadRateCard,
}));

vi.mock('@/lib/delivery-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/delivery-limit')>();
  return {
    ...actual,
    deliveryWeeksStatus: mocks.deliveryWeeksStatus,
    // Real offered weeks, so firstOpenWeek works with the mocked status.
    firstOpenWeek: (status: Parameters<typeof actual.firstOpenWeek>[0]) => status.weeks.find((w) => !w.full)?.week ?? null,
  };
});

vi.mock('@/lib/blocked-customers', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/blocked-customers')>(),
  isBlockedCustomer: mocks.isBlockedCustomer,
  blockedCustomerMatch: mocks.blockedCustomerMatch,
}));

import { POST } from './route';

const sweet = { productId: 'sweet-malpuri', quantity: 1, selectedTier: 15 };
const assorted = { productId: 'sweet-assorted-box', quantity: 1, selectedTier: 20 };
const gift = {
  productId: 'gift-box-sweet-memories', quantity: 1,
  selectedVariant: '12 pcs Guntur Malpuri',
};
const mini = { productId: 'gift-box-mini-combo', quantity: 1, selectedVariant: 'Assorted: 8 Malpuri + 8 Malai Khaja' };
const pickup = { type: 'pickup', date: '2026-10-10', locationId: 'plano-biryanify' };
const delivery = (state: string) => ({
  type: 'delivery', addressLine1: '123 Test Street', city: 'Test City',
  state, zip: '75075', country: 'USA',
});
const checkout = (items: unknown = [sweet], fulfillment: unknown = pickup) => ({
  items, fulfillment, customerName: 'Checkout Test', email: 'checkout@example.com', phone: '2145550100',
});

function post(body: unknown) {
  return POST(new NextRequest('https://example.test/api/payments/create-session', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-08T18:00:00Z'));
  vi.clearAllMocks();
  mocks.inserts.length = 0;
  mocks.getStockMap.mockResolvedValue({});
  mocks.coupon.mockResolvedValue(null);
  mocks.rateLimit.mockReturnValue(true);
  mocks.loadRateCard.mockResolvedValue(TEST_RATE_CARD);
  mocks.deliveryWeeksStatus.mockResolvedValue({ limit: null, weeks: [{ week: '2026-09-14', days: '', used: 0, full: false }], allFull: false });
});
afterEach(() => vi.useRealTimers());

describe('create-session requires a US contact phone', () => {
  it.each([undefined, null, '', '   ', '214555', '1234567890123456', 'not a phone', '1234567890', '24695550123', '+91 98765 43210'])
    ('rejects phone %j before storing a session', async (phone) => {
      const response = await post({ ...checkout(), phone });
      expect(response.status).toBe(400);
      expect((await response.json()).error).toMatch(/phone/i);
      expect(mocks.inserts).toHaveLength(0);
      expect(mocks.getStockMap).not.toHaveBeenCalled();
    });

  it.each([pickup, delivery('TX')])('accepts exactly 10 digits for $type', async (fulfillment) => {
    const response = await post({ ...checkout([sweet], fulfillment), phone: '2145550100' });
    expect(response.status).toBe(201);
    expect(mocks.inserts[0][3]).toBe('2145550100');
  });

  it.each([pickup, delivery('TX')])('stores a +1 number as 10 digits for $type', async (fulfillment) => {
    const response = await post({ ...checkout([sweet], { ...fulfillment, phone: '+1 (214) 555-0100' }), phone: '+1 (214) 555-0100' });
    expect(response.status).toBe(201);
    expect(mocks.inserts[0][3]).toBe('2145550100');
    expect(JSON.parse(mocks.inserts[0][5] as string).phone).toBe('2145550100');
  });

  it.each([pickup, delivery('TX')])('rejects a 6-digit phone for $type', async (fulfillment) => {
    const response = await post({ ...checkout([sweet], fulfillment), phone: '214555' });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('Enter a 10-digit US phone number');
    expect(mocks.inserts).toHaveLength(0);
  });
});

describe('create-session only accepts current pickup locations', () => {
  it.each(['irving-biryanify', 'not-a-location', undefined])('rejects pickup at %j', async (locationId) => {
    const response = await post(checkout([sweet], { ...pickup, locationId }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('Please choose one of our current pickup locations.');
    expect(mocks.inserts).toHaveLength(0);
  });

  it.each(['plano-biryanify', 'frisco-ravibabu', 'irving-ravibabu'])('accepts pickup at %s', async (locationId) => {
    const response = await post(checkout([sweet], { ...pickup, locationId }));
    expect(response.status).toBe(201);
  });
});

describe('create-session validates pickup dates before storing a payable session', () => {
  it.each([undefined, null, '', {}, 20260909, '122026-01-09', '2026-02-30',
    '2026-02-29', '2026-09-07', '2026-12-08', '2026-9-09', '2026-09-09T00:00:00Z'])
    ('rejects invalid pickup date %j without inserting a session', async (date) => {
      const response = await post(checkout([sweet], { ...pickup, date }));
      expect(response.status).toBe(400);
      expect((await response.json()).error).toMatch(/pickup date|pickup can/i);
      expect(mocks.inserts).toHaveLength(0);
    });

  it('rejects a Tuesday pickup date', async () => {
    const response = await post(checkout([{ productId: 'pickle-chicken', quantity: 1 }], { ...pickup, date: '2026-09-15' }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain('Tuesdays');
    expect(mocks.inserts).toHaveLength(0);
  });

  it.each(['2026-09-09', '2026-09-10', '2026-12-07'])('stores valid %s exactly', async (date) => {
    expect((await post(checkout([sweet], { ...pickup, date }))).status).toBe(201);
    expect(JSON.parse(mocks.inserts[0][5] as string).date).toBe(date);
  });

  it.each([
    ['CDT before cutoff', '2026-07-15T18:29:59.999Z', '2026-07-15', '2026-07-16', 201],
    ['CDT exactly at cutoff', '2026-07-15T18:30:00.000Z', '2026-07-15', '2026-07-16', 201],
    ['CDT one millisecond after cutoff', '2026-07-15T18:30:00.001Z', '2026-07-15', '2026-07-16', 400],
    ['CDT one second after cutoff', '2026-07-15T18:30:01Z', '2026-07-15', '2026-07-16', 400],
    ['CST before cutoff', '2026-01-15T19:29:59.999Z', '2026-01-15', '2026-01-16', 201],
    ['CST exactly at cutoff', '2026-01-15T19:30:00.000Z', '2026-01-15', '2026-01-16', 201],
    ['CST one millisecond after cutoff', '2026-01-15T19:30:00.001Z', '2026-01-15', '2026-01-16', 400],
    ['CST one second after cutoff', '2026-01-15T19:30:01Z', '2026-01-15', '2026-01-16', 400],
  ] as const)('enforces same-day pickup at %s', async (_label, now, today, tomorrow, status) => {
    vi.setSystemTime(new Date(now));
    const response = await post(checkout([sweet], { ...pickup, date: today }));
    expect(response.status).toBe(status);
    if (status === 400) {
      expect((await response.json()).error).toMatch(/1:30\s*PM|tomorrow/i);
      expect(mocks.inserts).toHaveLength(0);
    }
    expect((await post(checkout([sweet], { ...pickup, date: tomorrow }))).status).toBe(201);
  });

  it('requires tomorrow for more than 150 canonical pieces despite forged product data', async () => {
    const items = [{ ...sweet, quantity: 11, product: { category: 'pickles' } }];
    const response = await post(checkout(items, { ...pickup, date: '2026-09-08' }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain('1 day notice');
    expect(mocks.inserts).toHaveLength(0);
    expect((await post(checkout(items, { ...pickup, date: '2026-09-09' }))).status).toBe(201);
  });

  it('does not apply pickup-date rules to delivery orders', async () => {
    vi.setSystemTime(new Date('2026-09-08T19:00:00Z'));
    expect((await post(checkout([sweet], { ...delivery('TX'), date: '122026-01-09' }))).status).toBe(201);
    expect(JSON.parse(mocks.inserts[0][5] as string)).not.toHaveProperty('date');
  });
});

describe('create-session rejects malformed carts before creating a payable session', () => {
  it.each(['TX', 'AL', 'NC'])('blocks the shipping-only NaN exploit for %s', async (state) => {
    const response = await post(checkout([
      { ...sweet, quantity: 2 },
      { ...gift, quantity: 'not-a-number', lineTotal: 30 },
    ], delivery(state)));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/quantity/i);
    expect(mocks.inserts).toHaveLength(0);
    expect(mocks.getStockMap).not.toHaveBeenCalled();
  });

  it.each([undefined, null, 0, -1, 1.5, '1', true, {}, [], MAX_PRODUCT_QUANTITY + 1])(
    'rejects invalid quantity %j without storing a session',
    async (quantity) => {
      expect((await post(checkout([{ ...sweet, quantity }], delivery('TX')))).status).toBe(400);
      expect(mocks.inserts).toHaveLength(0);
    }
  );

  it.each(['1e309', '-1e309'])('rejects a JSON number that overflows to %s', async (number) => {
    const body = JSON.stringify(checkout([{ ...sweet, quantity: 'OVERFLOW' }], delivery('TX')))
      .replace('"OVERFLOW"', number);
    const response = await POST(new NextRequest('https://example.test/api/payments/create-session', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
    }));
    expect(response.status).toBe(400);
    expect(mocks.inserts).toHaveLength(0);
  });

  it.each([null, [], 'invalid', {}, { items: [null] }, { items: [[]] }])(
    'returns 400 for malformed request %j',
    async (body) => {
      expect((await post(body)).status).toBe(400);
      expect(mocks.inserts).toHaveLength(0);
    }
  );

  it('returns 400 for invalid JSON', async () => {
    const response = await POST(new NextRequest('https://example.test/api/payments/create-session', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{',
    }));
    expect(response.status).toBe(400);
    expect(mocks.inserts).toHaveLength(0);
  });

  it.each([
    { ...sweet, selectedTier: '16' },
    { ...sweet, selectedTier: 1 },
    { ...sweet, selectedTier: null },
    { ...sweet, selectedVariant: 'free extra products' },
    { ...gift, selectedVariant: 'free extra products' },
    { ...gift, selectedVariant: null },
    { ...gift, selectedTier: 50 },
  ])('rejects malformed tier or contents %j', async (item) => {
    expect((await post(checkout([item]))).status).toBe(400);
    expect(mocks.inserts).toHaveLength(0);
  });

  it('checks combined stock across duplicate lines', async () => {
    mocks.getStockMap.mockResolvedValue({ 'pickle-chicken': 3 });
    const response = await post(checkout([
      { productId: 'pickle-chicken', quantity: 2 },
      { productId: 'pickle-chicken', quantity: 2 },
    ]));
    expect(response.status).toBe(409);
    expect(mocks.inserts).toHaveLength(0);
  });
});

describe('create-session retains approved shipping and gift-box rules', () => {
  it.each([
    { name: 'pickup gift box', items: [gift], fulfillment: pickup, subtotal: 30, shipping: 0 },
    { name: 'pickup Mini Combo Pack', items: [mini], fulfillment: pickup, subtotal: 48, shipping: 0 },
    { name: 'Mini Combo Pack in Texas', items: [mini], fulfillment: delivery('TX'), subtotal: 48, shipping: 5.99 },
    { name: 'Mini Combo Pack to a nearby state', items: [mini], fulfillment: delivery('FL'), subtotal: 48, shipping: 7.99 },
    { name: 'nearby below $60', items: [{ productId: 'sweet-kova', quantity: 1, selectedTier: 16 }], fulfillment: delivery('AL'), subtotal: 36, shipping: 9.99 },
    { name: 'two Mini Combo Packs to a nearby state', items: [{ ...mini, quantity: 2 }], fulfillment: delivery('CO'), subtotal: 96, shipping: 7.99 },
    { name: 'three Mini Combo Packs to a nearby state', items: [{ ...mini, quantity: 3 }], fulfillment: delivery('OK'), subtotal: 144, shipping: 7.99 },
    { name: 'two Mini Combo Packs in Texas', items: [{ ...mini, quantity: 2 }], fulfillment: delivery('TX'), subtotal: 96, shipping: 5.99 },
    { name: 'far at $80', items: [{ ...sweet, quantity: 2 }], fulfillment: delivery('NC'), subtotal: 80, shipping: 11.99 },
    // Malpuri and/or Malai Khaja only: the group's mix rate, like any sweets cart (2026-11-29).
    { name: 'Florida (now nearby) below $60 with no minimum, Malpuri only', items: [sweet], fulfillment: delivery('FL'), subtotal: 40, shipping: 9.99 },
    { name: 'Tennessee (now nearby) at $80, Malpuri only', items: [{ ...sweet, quantity: 2 }], fulfillment: delivery('TN'), subtotal: 80, shipping: 9.99 },
    { name: 'Georgia (now nearby) at $120, Malpuri only', items: [{ ...sweet, quantity: 3 }], fulfillment: delivery('GA'), subtotal: 120, shipping: 9.99 },
    { name: 'Malpuri 25 pcs to a nearby state', items: [{ ...sweet, selectedTier: 25 }], fulfillment: delivery('IL'), subtotal: 65, shipping: 9.99 },
    { name: 'Malpuri 50 pcs to a nearby state', items: [{ ...sweet, selectedTier: 50 }], fulfillment: delivery('LA'), subtotal: 125, shipping: 9.99 },
    { name: 'Malpuri with Malai Khaja to a nearby state', items: [sweet, { productId: 'sweet-malai-khaja', quantity: 1, selectedTier: 15 }], fulfillment: delivery('GA'), subtotal: 80, shipping: 9.99 },
    { name: 'Malpuri with Malai Khaja in Texas pays Texas rates', items: [sweet, { productId: 'sweet-malai-khaja', quantity: 1, selectedTier: 15 }], fulfillment: delivery('TX'), subtotal: 80, shipping: 5.99 },
    { name: 'Oklahoma at exactly $100 with a 10:10 box (the higher box rate)', items: [assorted, { productId: 'sweet-malpuri', quantity: 1, selectedTier: 15 }], fulfillment: delivery('OK'), subtotal: 100, shipping: 9.99 },
    { name: 'Oklahoma from $100 without a box', items: [{ ...sweet, quantity: 2 }, { productId: 'sweet-kova', quantity: 1, selectedTier: 25 }], fulfillment: delivery('OK'), subtotal: 136.25, shipping: 9.99 },
    { name: 'Mini Combo Pack mixed with Malpuri pays nearby rates', items: [mini, sweet], fulfillment: delivery('OK'), subtotal: 88, shipping: 9.99 },
    { name: 'far at $92.25 with Kova boxes', items: [{ productId: 'sweet-kova', quantity: 1, selectedTier: 25 }, { productId: 'sweet-kova', quantity: 1, selectedTier: 16 }], fulfillment: delivery('AZ'), subtotal: 92.25, shipping: 11.99 },
    { name: 'assorted box pickup', items: [assorted], fulfillment: pickup, subtotal: 60, shipping: 0 },
    // 10:10 boxes only, any number: the group's combo rate (and its lower rate from $100).
    { name: 'one assorted box alone in Texas', items: [assorted], fulfillment: delivery('TX'), subtotal: 60, shipping: 5.99 },
    { name: 'one assorted box alone to a nearby state', items: [assorted], fulfillment: delivery('FL'), subtotal: 60, shipping: 7.99 },
    { name: 'two assorted boxes in Texas', items: [{ ...assorted, quantity: 2 }], fulfillment: delivery('TX'), subtotal: 120, shipping: 3.99 },
    { name: 'two assorted boxes to a nearby state', items: [{ ...assorted, quantity: 2 }], fulfillment: delivery('GA'), subtotal: 120, shipping: 7.99 },
    { name: 'one assorted box alone to a far state, which meets the $60 minimum', items: [assorted], fulfillment: delivery('AZ'), subtotal: 60, shipping: 10.99 },
    { name: 'two assorted boxes to a far state', items: [{ ...assorted, quantity: 2 }], fulfillment: delivery('OR'), subtotal: 120, shipping: 10.99 },
    { name: 'far assorted box plus Kova at $96', items: [assorted, { productId: 'sweet-kova', quantity: 1, selectedTier: 16 }], fulfillment: delivery('AZ'), subtotal: 96, shipping: 11.99 },
  ])('$name', async ({ items, fulfillment, subtotal, shipping }) => {
    const response = await post(checkout(items, fulfillment));
    expect(response.status).toBe(201);
    const result = await response.json();
    expect(result).toMatchObject({ subtotal, tax: 0, shipping, totalAmount: subtotal + shipping });
    expect(mocks.inserts).toHaveLength(2);
    const stored = JSON.parse(mocks.inserts[0][4] as string) as Array<{ lineTotal: number }>;
    expect(stored.reduce((sum, item) => sum + item.lineTotal, 0)).toBe(subtotal);
  });

  it.each([
    ['TX', 5.99],
    ['FL', 9.99],
  ])('ships a $40 Malai Khaja-only cart to %s for %s (the mix rate)', async (state, shipping) => {
    const response = await post(checkout([{ productId: 'sweet-malai-khaja', quantity: 1, selectedTier: 15 }], delivery(state)));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ subtotal: 40, tax: 0, shipping, totalAmount: 40 + shipping });
  });

  it.each(['AZ', 'OR'])('needs the $60 minimum for a Malai Khaja-only cart to %s (no special far rate any more)', async (state) => {
    const response = await post(checkout([{ productId: 'sweet-malai-khaja', quantity: 1, selectedTier: 15 }], delivery(state)));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain('Add $20.00 more');
    expect(mocks.inserts).toHaveLength(0);
  });

  it('keeps the far-state minimum when Malai Khaja is mixed with another item', async () => {
    const response = await post(checkout([
      { productId: 'sweet-malai-khaja', quantity: 1, selectedTier: 15 },
      { productId: 'pickle-chicken', quantity: 1 },
    ], delivery('AZ')));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain('Add $2.00 more');
    expect(mocks.inserts).toHaveLength(0);
  });

  it('uses the regular far-state rate for an Assorted Box mixed with a pickle', async () => {
    const response = await post(checkout([assorted, { productId: 'pickle-chicken', quantity: 1 }], delivery('AZ')));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ subtotal: 78, tax: 1.49, shipping: 11.99, totalAmount: 91.48 });
  });

  it('rejects the Assorted Box when its box stock is 0', async () => {
    mocks.getStockMap.mockResolvedValue({ 'sweet-assorted-box': 0 });
    const response = await post(checkout([assorted], pickup));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain('sold out');
    expect(mocks.inserts).toHaveLength(0);
  });

  it('rejects more Assorted Boxes than are in stock', async () => {
    mocks.getStockMap.mockResolvedValue({ 'sweet-assorted-box': 2 });
    const response = await post(checkout([{ ...assorted, quantity: 3 }], pickup));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain('Only 2');
    expect(mocks.inserts).toHaveLength(0);
  });

  it('accepts Assorted Boxes within stock', async () => {
    mocks.getStockMap.mockResolvedValue({ 'sweet-assorted-box': 2 });
    const response = await post(checkout([{ ...assorted, quantity: 2 }], pickup));
    expect(response.status).toBe(201);
    expect((await response.json()).subtotal).toBe(120);
  });

  it.each([
    ['alone', [gift], 'TX'],
    ['alone', [gift], 'AL'],
    ['in a $70 cart', [gift, sweet], 'TX'],
    ['in a $110 cart', [gift, { ...sweet, quantity: 2 }], 'NC'],
  ] as const)('refuses delivery of the pickup-only $30 box %s (%s)', async (_label, items, state) => {
    const response = await post(checkout(items, delivery(state)));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain('is pickup only');
    expect(mocks.inserts).toHaveLength(0);
  });

  it('delivers the Mini Combo Pack to far states once the $60 minimum is met', async () => {
    const alone = await post(checkout([mini], delivery('AZ')));
    expect(alone.status).toBe(400);
    expect((await alone.json()).error).toContain('Add $12.00 more');
    const mixed = await post(checkout([mini, { ...sweet, quantity: 2 }], delivery('OR')));
    expect(mixed.status).toBe(201);
    expect(await mixed.json()).toMatchObject({ subtotal: 128, shipping: 11.99 });
  });

  it('ignores a forged product that drops the pickup-only rule', async () => {
    const response = await post(checkout([{ ...gift, product: { pickupOnly: false } }], delivery('TX')));
    expect(response.status).toBe(400);
    expect(mocks.inserts).toHaveLength(0);
  });

  it('does not let a forged line total bypass the far-state minimum', async () => {
    const response = await post(checkout([{ ...sweet, lineTotal: 1000 }], delivery('NC')));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain('$60.00');
    expect(mocks.inserts).toHaveLength(0);
  });

  it('persists catalog names, prices, product restrictions and canonical line amounts', async () => {
    const response = await post(checkout([
      { ...sweet, product: { name: 'Fifty free boxes', unitPrice: 0 }, lineTotal: 9999 },
      { ...mini, product: { name: 'Forged gift', deliveryZones: ['texas', 'nearby', 'far'] }, lineTotal: -1 },
      { productId: 'pickle-chicken', quantity: 1, product: { name: 'Free jar' }, lineTotal: 0 },
    ], delivery('AL')));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ subtotal: 106, tax: 1.49, shipping: 9.99, totalAmount: 117.48 });
    const saved = JSON.parse(mocks.inserts[0][4] as string);
    expect(saved[0]).toEqual({ ...sweet, product: getProductById(sweet.productId), lineTotal: 40 });
    expect(saved[1]).toEqual({ ...mini, product: getProductById(mini.productId), lineTotal: 48 });
    expect(saved[2].lineTotal).toBe(18);
    expect(mocks.inserts[0][6]).toBe(117.48);
  });

  it('keeps accepted gift contents and valid coupons unchanged', async () => {
    mocks.coupon.mockResolvedValue({ code: 'WELCOME', active: 1, coupon_type: 'complimentary', bonus_item: 'Malai Khaja', bonus_qty: 2, min_subtotal: 0 });
    const response = await post({ ...checkout([gift]), couponCode: 'welcome' });
    expect(response.status).toBe(201);
    const saved = JSON.parse(mocks.inserts[0][4] as string);
    expect(saved[0].selectedVariant).toBe(gift.selectedVariant);
    expect(mocks.inserts[0][9]).toBe('WELCOME');
  });
});

describe('Gongura Chicken price and stock enforcement', () => {
  it('charges the catalog price and enforces the admin stock count', async () => {
    mocks.getStockMap.mockResolvedValue({ 'pickle-gongura-chicken': 2 });
    const response = await post(checkout([{ productId: 'pickle-gongura-chicken', quantity: 2, lineTotal: 1 }], pickup));
    expect(response.status).toBe(201);
    const result = await response.json();
    expect(result.subtotal).toBe(38);
    expect(result.shipping).toBe(0);
    expect(result.totalAmount).toBe(41.14);
    const oversold = await post(checkout([{ productId: 'pickle-gongura-chicken', quantity: 3 }], pickup));
    expect(oversold.status).toBe(409);
    expect((await oversold.json()).error).toMatch(/stock|available|left/i);
  });
});

describe('Texas tax and shipping recorded by checkout', () => {
  it.each([
    { items: [{ productId: 'pickle-gongura-chicken', quantity: 1 }], subtotal: 19, shipping: 6.99, tax: 2.14, totalAmount: 28.13 },
    { items: [mini], subtotal: 48, shipping: 5.99, tax: 0, totalAmount: 53.99 },
    { items: [mini, { productId: 'pickle-gongura-chicken', quantity: 1 }], subtotal: 67, shipping: 5.99, tax: 2.06, totalAmount: 75.05 },
  ])('recomputes and stores subtotal $subtotal tax $tax and shipping $shipping', async ({items, ...expected}) => {
    mocks.getStockMap.mockResolvedValue({ 'pickle-gongura-chicken': 10 });
    const response = await post({ ...checkout(items, delivery('TX')), tax: 0, shipping: 0, total: 1 });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject(expected);
    const bindings = mocks.inserts[0];
    expect(bindings).toContain(expected.totalAmount);
    expect(bindings).toContain(expected.tax);
    expect(bindings).toContain(expected.shipping);
  });
});


describe('Bobbatlu needs 2 days and Kova 1 day before pickup, regardless of stock', () => {
  const bobbatlu = { productId: 'sweet-bobbatlu', quantity: 1, selectedTier: 16 };
  const kovaBobbatlu = { productId: 'sweet-kova-bobbatlu', quantity: 1, selectedTier: 16 };
  const kova = { productId: 'sweet-kova', quantity: 1, selectedTier: 16 };
  // Today is Tue Sep 8: Kova opens Wed Sep 9, Bobbatlu opens Thu Sep 10.
  const firstDate = (item: { productId: string }) => item.productId === 'sweet-kova' ? '2026-09-09' : '2026-09-10';

  it.each([0, 15, 16, 100])('blocks today and tomorrow with %s Bobbatlu pieces in stock', async stock => {
    mocks.getStockMap.mockResolvedValue({ 'sweet-bobbatlu': stock });
    for (const date of ['2026-09-08', '2026-09-09']) {
      const response = await post(checkout([bobbatlu], { ...pickup, date }));
      expect(response.status).toBe(400);
      expect((await response.json()).error).toMatch(/Bobbatlu.*2 days/i);
    }
    expect(mocks.inserts).toHaveLength(0);
    expect((await post(checkout([bobbatlu], { ...pickup, date: '2026-09-10' }))).status).toBe(201);
    expect((await post(checkout([bobbatlu], delivery('TX')))).status).toBe(201);
  });

  it('blocks today and tomorrow for fully stocked duplicate Bobbatlu lines', async () => {
    mocks.getStockMap.mockResolvedValue({ 'sweet-bobbatlu': 41 });
    const items = [bobbatlu, { ...bobbatlu, selectedTier: 25 }];
    expect((await post(checkout(items, { ...pickup, date: '2026-09-09' }))).status).toBe(400);
    expect(mocks.inserts).toHaveLength(0);
    expect((await post(checkout(items, { ...pickup, date: '2026-09-10' }))).status).toBe(201);
  });

  it.each([bobbatlu, kovaBobbatlu, kova])('requires the prep days for $productId without an inventory count', async item => {
    expect((await post(checkout([item], { ...pickup, date: '2026-09-08' }))).status).toBe(400);
    if (item !== kova) expect((await post(checkout([item], { ...pickup, date: '2026-09-09' }))).status).toBe(400);
    expect(mocks.inserts).toHaveLength(0);
    expect((await post(checkout([item], { ...pickup, date: firstDate(item) }))).status).toBe(201);
  });

  it.each([bobbatlu, kovaBobbatlu, kova])('requires the prep days for mixed carts containing $productId despite forged metadata', async item => {
    mocks.getStockMap.mockResolvedValue({ 'sweet-bobbatlu': 100, 'sweet-kova-bobbatlu': 100, 'sweet-kova': 100 });
    const items = [sweet, { productId: 'pickle-chicken', quantity: 1 },
      { ...item, product: { id: 'sweet-malpuri', category: 'pickles' }, requiresNextDayPickup: false }];
    expect((await post({ ...checkout(items, { ...pickup, date: '2026-09-08' }), hasNextDayProduct: false })).status).toBe(400);
    if (item !== kova) expect((await post({ ...checkout(items, { ...pickup, date: '2026-09-09' }), leadDays: 0 })).status).toBe(400);
    expect(mocks.inserts).toHaveLength(0);
    expect((await post(checkout(items, { ...pickup, date: firstDate(item) }))).status).toBe(201);
  });

  it('uses the 2-day Bobbatlu notice when the cart also has Kova', async () => {
    expect((await post(checkout([kova, bobbatlu], { ...pickup, date: '2026-09-09' }))).status).toBe(400);
    expect((await post(checkout([kova, bobbatlu], { ...pickup, date: '2026-09-10' }))).status).toBe(201);
  });

  it.each([bobbatlu, kovaBobbatlu, kova])('keeps delivery available for $productId after 1:30 PM', async item => {
    vi.setSystemTime(new Date('2026-09-08T19:00:00Z'));
    expect((await post(checkout([item], { ...delivery('TX'), date: '2026-09-08' }))).status).toBe(201);
    expect(JSON.parse(mocks.inserts[0][5] as string)).not.toHaveProperty('date');
  });

  it.each([0, 15, 16, 100])('keeps Kova Bobbatlu purchasable at %s pieces but requires 2 days before pickup', async stock => {
    mocks.getStockMap.mockResolvedValue({ 'sweet-kova-bobbatlu': stock, 'sweet-bobbatlu': 100 });
    const sameDay = await post(checkout([kovaBobbatlu], { ...pickup, date: '2026-09-09' }));
    expect(sameDay.status).toBe(400);
    expect(mocks.inserts).toHaveLength(0);
    const nextDay = await post(checkout([kovaBobbatlu], { ...pickup, date: '2026-09-10' }));
    expect(nextDay.status).toBe(201);
    expect(await nextDay.json()).toMatchObject({ subtotal: 48, shipping: 0, tax: 0, totalAmount: 48 });
    const shipped = await post(checkout([kovaBobbatlu], delivery('TX')));
    expect(shipped.status).toBe(201);
    expect(await shipped.json()).toMatchObject({ subtotal: 48, shipping: 5.99, tax: 0, totalAmount: 53.99 });
  });
});


describe('pickle-only shipping counts canonical jar quantities', () => {
  it.each([
    {items:[{productId:'pickle-gongura-chicken',quantity:2}], subtotal:38,shipping:6.99,tax:3.71,totalAmount:48.70},
    {items:[{productId:'pickle-gongura-chicken',quantity:3}], subtotal:57,shipping:6.99,tax:5.28,totalAmount:69.27},
    {items:[{productId:'pickle-gongura-chicken',quantity:1},{productId:'pickle-chicken',quantity:1}],subtotal:37,shipping:6.99,tax:3.63,totalAmount:47.62},
    {items:[{productId:'pickle-gongura-chicken',quantity:1},{productId:'pickle-gongura-chicken',quantity:1}],subtotal:38,shipping:6.99,tax:3.71,totalAmount:48.70},
  ])('stores $shipping shipping for $subtotal of jars', async ({items,...expected}) => {
    const response=await post({...checkout(items,delivery('TX')),pickleJarCount:1,picklesOnly:false,shipping:0});
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject(expected);
    expect(JSON.parse(mocks.inserts[1][1] as string)).toMatchObject({
      shippingCents:Math.round(expected.shipping*100),taxableShippingCents:Math.round(expected.shipping*100),taxCents:Math.round(expected.tax*100),
      policyVersion:'2026-09-23-texas-coupon-v5',
    });
  });
  it('ignores a forged jar count and mixed-order flag', async () => {
    const response=await post({...checkout([{productId:'pickle-gongura-chicken',quantity:1}],delivery('TX')),pickleJarCount:3});
    expect((await response.json()).shipping).toBe(6.99);
    const mixed=await post({...checkout([sweet,{productId:'pickle-gongura-chicken',quantity:2}],delivery('TX')),pickleJarCount:2,picklesOnly:true});
    expect((await mixed.json()).shipping).toBe(5.99);
  });
});

describe('pickle-only orders have no destination minimum', () => {
  it.each([
    ['AZ', 1, 19, 6.99, 1.57, 27.56],
    ['OR', 2, 38, 6.99, 3.14, 48.13],
    ['AZ', 3, 57, 6.99, 4.70, 68.69],
    ['OK', 4, 76, 6.99, 6.27, 89.26],
  ] as const)('quotes %s %s jars below $80', async (state, quantity, subtotal, shipping, tax, totalAmount) => {
    const response = await post(checkout([{ productId: 'pickle-gongura-chicken', quantity }], delivery(state)));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ subtotal, shipping, tax, totalAmount });
    expect(JSON.parse(mocks.inserts[1][1] as string)).toMatchObject({
      shippingCents: Math.round(shipping * 100), taxableShippingCents: 0,
      taxCents: Math.round(tax * 100), policyVersion: '2026-09-23-texas-coupon-v5',
    });
  });
  it('keeps the $60 minimum on mixed carts even with forged category and flags', async () => {
    const response = await post({ ...checkout([
      { ...sweet, product: { category: 'pickles' } },
      { productId: 'pickle-gongura-chicken', quantity: 1 },
    ], delivery('AZ')), picklesOnly: true });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain('$60.00');
    expect(mocks.inserts).toHaveLength(0);
  });
  it.each(['AK', 'HI', 'PR'])('does not waive destination eligibility for %s pickles', async (state) => {
    const response = await post(checkout([{ productId: 'pickle-chicken', quantity: 1 }], delivery(state)));
    expect(response.status).toBe(400);
    expect(mocks.inserts).toHaveLength(0);
  });
});


describe('coupons at payment (free-shipping offers ended 2026-10-12)', () => {
  const free = { code: 'SHIP', active: 1, coupon_type: 'free_delivery' as const, bonus_item: '', bonus_qty: 0, min_subtotal: 19 };
  const bonus = { code: 'BONUS', active: 1, coupon_type: 'complimentary' as const, bonus_item: 'Malai Khaja', bonus_qty: 2, min_subtotal: 0 };

  it.each(['TX', 'OK', 'AZ'])('refuses an old free-shipping code in %s before storing a session', async state => {
    mocks.coupon.mockResolvedValue(free);
    const response = await post({ ...checkout([{ productId: 'pickle-chicken', quantity: 4 }], delivery(state)), couponCode: 'ship' });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('That promo code is no longer valid. Please remove it or apply another code.');
    expect(mocks.inserts).toHaveLength(0);
  });

  it.each([['TX', 6.99, 6.52, 85.51], ['OK', 6.99, 5.94, 84.93]])('charges full shipping with a free-piece coupon in %s, with no operational fee', async (state, shipping, tax, total) => {
    mocks.coupon.mockResolvedValue(bonus);
    const response = await post({ ...checkout([{ productId: 'pickle-chicken', quantity: 4 }], delivery(String(state))), couponCode: 'bonus' });
    expect(response.status).toBe(201);
    const result = await response.json();
    expect(result).toMatchObject({ subtotal: 72, shipping, tax, totalAmount: total, coupon: { code: 'BONUS', type: 'complimentary' } });
    expect(result).not.toHaveProperty('maintenanceFee');
    expect(mocks.inserts[0][11]).toBe(JSON.stringify({ code: 'BONUS', type: 'complimentary', bonusItem: 'Malai Khaja', bonusQty: 2 }));
  });

  it.each([null, { ...bonus, active: 0 }])('rejects missing or disabled codes without creating a chargeable session', async coupon => {
    mocks.coupon.mockResolvedValue(coupon);
    expect((await post({ ...checkout([sweet], delivery('TX')), couponCode: 'BONUS' })).status).toBe(400);
    expect(mocks.inserts).toHaveLength(0);
  });

  it('ignores a forged free-delivery flag', async () => {
    const response = await post({ ...checkout([sweet], delivery('TX')), freeDelivery: true, coupon: free });
    expect((await response.json()).shipping).toBe(5.99);
  });
});

describe('Bobbatlu pack prices', () => {
  it.each([[16, 48], [25, 70], [50, 135]])('charges %i Bobbatlu at $%i', async (tier, subtotal) => {
    const response = await post(checkout([{ productId: 'sweet-bobbatlu', quantity: 1, selectedTier: tier }], pickup));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ subtotal, shipping: 0, tax: 0, totalAmount: subtotal });
  });

  it.each([12, 20])('rejects a %i-piece Bobbatlu pack, which is not sold', async (tier) => {
    const response = await post(checkout([{ productId: 'sweet-bobbatlu', quantity: 1, selectedTier: tier }], pickup));
    expect(response.status).toBe(400);
    expect(mocks.inserts).toHaveLength(0);
  });
});

describe('Mini Party Box (pickup only)', () => {
  const party = { productId: 'gift-box-party', quantity: 1, selectedVariant: 'Mix: 10 Malpuri + 10 Malai Khaja' };
  it('costs $50 for pickup', async () => {
    const response = await post(checkout([party], pickup));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ subtotal: 50, tax: 0, shipping: 0, totalAmount: 50 });
  });
  it.each(['TX', 'GA', 'AZ'])('refuses delivery to %s, also with other items, before storing a session', async (state) => {
    for (const items of [[party], [party, sweet]]) {
      const response = await post(checkout(items, delivery(state)));
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe('Mini Party Box is pickup only. Choose pickup, or remove it from your cart to have your order delivered.');
    }
    expect(mocks.inserts).toHaveLength(0);
  });
});

describe('Assorted Bobbatlu Box', () => {
  const box = { productId: 'sweet-assorted-bobbatlu-box', quantity: 1, selectedTier: 16 };

  it('costs $49.99 and needs 2 days of preparation for pickup', async () => {
    vi.setSystemTime(new Date('2026-09-08T15:00:00Z'));
    for (const date of ['2026-09-08', '2026-09-09']) {
      const early = await post(checkout([box], { ...pickup, date }));
      expect(early.status).toBe(400);
      expect((await early.json()).error).toContain('2 days to prepare');
    }
    const nextDay = await post(checkout([box], { ...pickup, date: '2026-09-10' }));
    expect(nextDay.status).toBe(201);
    expect(await nextDay.json()).toMatchObject({ subtotal: 49.99, tax: 0, shipping: 0, totalAmount: 49.99 });
  });

  it.each([['TX', 201, 5.99], ['OK', 201, 9.99], ['AZ', 400, 0]])('ships one box at the mix rate in %s (far states need two boxes)', async (state, status, shipping) => {
    const response = await post(checkout([box], delivery(state)));
    expect(response.status).toBe(status);
    const body = await response.json();
    if (status === 201) expect(body).toMatchObject({ subtotal: 49.99, shipping, totalAmount: Math.round((49.99 + shipping) * 100) / 100 });
    else expect(body.error).toContain('Add $10.01 more');
  });
});

describe('Assorted Bobbatlu Box stock', () => {
  const box = { productId: 'sweet-assorted-bobbatlu-box', quantity: 1, selectedTier: 16 };
  it('rejects the box when its box stock is 0', async () => {
    mocks.getStockMap.mockResolvedValue({ 'sweet-assorted-bobbatlu-box': 0 });
    const response = await post(checkout([box], pickup));
    expect(response.status).toBe(409);
    expect(mocks.inserts).toHaveLength(0);
  });
  it('allows boxes within stock and rejects more than are left', async () => {
    mocks.getStockMap.mockResolvedValue({ 'sweet-assorted-bobbatlu-box': 2 });
    expect((await post(checkout([{ ...box, quantity: 2 }], pickup))).status).toBe(201);
    expect((await post(checkout([{ ...box, quantity: 3 }], pickup))).status).toBe(409);
  });
});

describe('far-state $60 minimum', () => {
  it.each([
    ['Malpuri 25', [{ ...sweet, selectedTier: 25 }], 65, 76.99],
    ['Bobbatlu 25', [{ productId: 'sweet-bobbatlu', quantity: 1, selectedTier: 25 }], 70, 81.99],
    ['Malpuri + Kova', [sweet, { productId: 'sweet-kova', quantity: 1, selectedTier: 16 }], 76, 87.99],
  ])('now accepts %s to a far state at $11.99', async (_name, items, subtotal, totalAmount) => {
    const response = await post(checkout(items, delivery('AZ')));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ subtotal, shipping: 11.99, totalAmount });
  });

  it('still blocks a far-state sweets cart under $60', async () => {
    const response = await post(checkout([{ productId: 'sweet-bobbatlu', quantity: 1, selectedTier: 16 }], delivery('OR')));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('A minimum product subtotal of $60.00 is required for delivery to this state. Add $12.00 more to continue.');
  });
});

describe('Malai Khaja-only shipping by pack size', () => {
  const mk = (tier: number, quantity = 1) => ({ productId: 'sweet-malai-khaja', quantity, selectedTier: tier });
  it.each([
    ['25 to a far state', [mk(25)], 'AZ', 11.99],
    ['50 to a far state', [mk(50)], 'AZ', 11.99],
    ['15 to GA (nearby, under $60)', [mk(15)], 'GA', 9.99],
    ['25 to GA (nearby, from $60)', [mk(25)], 'GA', 9.99],
    ['50 to GA (nearby, $100 and up)', [mk(50)], 'GA', 9.99],
    ['50 to TX ($3.99 from $100)', [mk(50)], 'TX', 3.99],
    ['2 x 25 to a far state', [mk(25, 2)], 'OR', 11.99],
    ['15 to TX', [mk(15)], 'TX', 5.99],
  ])('charges Malai Khaja %s at $%s', async (_name, items, state, shipping) => {
    const response = await post(checkout(items, delivery(String(state))));
    expect(response.status).toBe(201);
    expect((await response.json()).shipping).toBe(shipping);
  });

  it('uses the normal rules once anything else is in the cart', async () => {
    const response = await post(checkout([mk(50), sweet], delivery('AZ')));
    expect(response.status).toBe(201);
    expect((await response.json()).shipping).toBe(11.99);
  });
});

describe('6-piece pickup Bobbatlu Taste Pack add-on', () => {
  const pack = { productId: 'sweet-bobbatlu-pickup-taste-pack', quantity: 1, selectedTier: 6 };
  it('adds $20 to any pickup order 2 or more days out', async () => {
    vi.setSystemTime(new Date('2026-09-08T15:00:00Z'));
    const response = await post(checkout([sweet, pack], { ...pickup, date: '2026-09-10' }));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ subtotal: 60, shipping: 0 });
  });
  it('allows next-day pickup when ordered by 6:30 PM Central', async () => {
    vi.setSystemTime(new Date('2026-09-08T23:30:00.000Z')); // 6:30 PM CDT sharp
    const response = await post(checkout([sweet, pack], { ...pickup, date: '2026-09-09' }));
    expect(response.status).toBe(201);
  });
  it('needs 2 days when ordered after 6:30 PM Central', async () => {
    vi.setSystemTime(new Date('2026-09-08T23:30:00.001Z'));
    const response = await post(checkout([sweet, pack], { ...pickup, date: '2026-09-09' }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain('only when ordered by 6:30 PM');
    expect(mocks.inserts).toHaveLength(0);
  });
  it('never goes same day', async () => {
    vi.setSystemTime(new Date('2026-09-08T15:00:00Z'));
    const response = await post(checkout([sweet, pack], { ...pickup, date: '2026-09-08' }));
    expect(response.status).toBe(400);
    expect(mocks.inserts).toHaveLength(0);
  });
  it('is pickup only and never bought on its own', async () => {
    const shipped = await post(checkout([sweet, pack], delivery('TX')));
    expect(shipped.status).toBe(400);
    expect((await shipped.json()).error).toContain('is pickup only');
    const alone = await post(checkout([pack], pickup));
    expect(alone.status).toBe(400);
    expect((await alone.json()).error).toBe('Bobbatlu Taste Pack can only be added to an order with other items.');
    expect(mocks.inserts).toHaveLength(0);
  });
  it('rejects any other size', async () => {
    expect((await post(checkout([sweet, { ...pack, selectedTier: 8 }], pickup))).status).toBe(400);
  });
});

describe('Bobbatlu Taste Pack add-on', () => {
  const pack = { productId: 'sweet-bobbatlu-taste-pack', quantity: 1, selectedTier: 8 };
  it('cannot be bought on its own', async () => {
    const response = await post(checkout([pack], delivery('TX')));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('Bobbatlu Taste Pack can only be added to an order with other items.');
    expect(mocks.inserts).toHaveLength(0);
  });
  it('can only join an order with the 10:10 Assorted Box', async () => {
    const response = await post(checkout([sweet, pack], delivery('TX')));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('Bobbatlu Taste Pack can only be added to an order with the Assorted Box — Malpuri & Malai Khaja.');
    expect(mocks.inserts).toHaveLength(0);
  });
  it.each([
    ['Texas', 'TX', 5.99],
    ['a nearby state', 'GA', 7.99],
    ['another nearby state', 'OK', 7.99],
    // The test card's far group adds $2 for the Taste Pack, like G5–G8 (owner, 2026-11-30).
    ['a far state', 'AZ', 12.99],
  ])('adds $24 to the 10:10 box and ships at the combo rate (plus any Taste Pack extra) to %s', async (_name, state, shipping) => {
    const response = await post(checkout([assorted, pack], delivery(state)));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ subtotal: 84, shipping, totalAmount: Math.round((84 + shipping) * 100) / 100 });
  });
  it('keeps the regular rates when the box shares the cart with other sweets, plus the Taste Pack extra', async () => {
    const response = await post(checkout([assorted, sweet, pack], delivery('AZ')));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ shipping: 13.99 });
  });

  it('adds the Taste Pack extra only where the group has one, and only with the Taste Pack', async () => {
    const boxOnlyGroup = await post(checkout([assorted, pack], delivery('WY')));
    expect(await boxOnlyGroup.json()).toMatchObject({ subtotal: 84, shipping: 14.99 });
    const withoutPack = await post(checkout([assorted], delivery('WY')));
    expect(await withoutPack.json()).toMatchObject({ subtotal: 60, shipping: 12.99 });
    const texas = await post(checkout([assorted, pack], delivery('TX')));
    expect(await texas.json()).toMatchObject({ shipping: 5.99 });
  });
  it('rejects the old 6-piece size', async () => {
    expect((await post(checkout([assorted, { ...pack, selectedTier: 6 }], delivery('TX')))).status).toBe(400);
  });
  it('needs 2 days of preparation for pickup', async () => {
    vi.setSystemTime(new Date('2026-09-08T15:00:00Z'));
    expect((await post(checkout([assorted, pack], { ...pickup, date: '2026-09-08' }))).status).toBe(400);
    expect((await post(checkout([assorted, pack], { ...pickup, date: '2026-09-09' }))).status).toBe(400);
    expect((await post(checkout([assorted, pack], { ...pickup, date: '2026-09-10' }))).status).toBe(201);
  });
});

describe('Texas $5.99, $3.99 from $100', () => {
  it.each([
    ['sweets at $120', [{ ...sweet, quantity: 3 }], 120, 0, 3.99, 123.99],
    ['a 10:10 box + Malpuri at exactly $100', [assorted, { productId: 'sweet-malpuri', quantity: 1, selectedTier: 15 }], 100, 0, 3.99, 103.99],
  ])('ships %s for $3.99', async (_name, items, subtotal, tax, shipping, totalAmount) => {
    const response = await post(checkout(items, delivery('TX')));
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body).toMatchObject({ subtotal, tax, shipping, totalAmount });
    expect(body).not.toHaveProperty('maintenanceFee');
  });
  it('keeps pickles only at the pickle rate at any value (no lower rate)', async () => {
    const response = await post(checkout([{ productId: 'pickle-chicken', quantity: 7 }], delivery('TX')));
    expect(await response.json()).toMatchObject({ subtotal: 126, tax: 10.97, shipping: 6.99, totalAmount: 143.96 });
  });
  it('keeps $5.99 under $100, and other states on their own rates', async () => {
    expect(await (await post(checkout([{ ...sweet, quantity: 2 }], delivery('TX')))).json()).toMatchObject({ shipping: 5.99, totalAmount: 85.99 });
    expect(await (await post(checkout([assorted, { productId: 'sweet-kova', quantity: 1, selectedTier: 16 }], delivery('TX')))).json())
      .toMatchObject({ subtotal: 96, shipping: 5.99 });
    expect(await (await post(checkout([{ ...sweet, quantity: 3 }], delivery('GA')))).json()).toMatchObject({ shipping: 9.99, totalAmount: 129.99 });
  });
});

describe('box-only carts in Texas', () => {
  it.each([
    ['one 10:10 box', [assorted], 60, 5.99],
    ['two 10:10 boxes', [{ ...assorted, quantity: 2 }], 120, 3.99],
    ['Malai Khaja 50', [{ productId: 'sweet-malai-khaja', quantity: 1, selectedTier: 50 }], 125, 3.99],
    ['one 8:8 Bobbatlu box', [{ productId: 'sweet-assorted-bobbatlu-box', quantity: 1, selectedTier: 16 }], 49.99, 5.99],
    ['three 8:8 Bobbatlu boxes', [{ productId: 'sweet-assorted-bobbatlu-box', quantity: 3, selectedTier: 16 }], 149.97, 3.99],
  ])('ships %s for its rate', async (_name, items, subtotal, shipping) => {
    const response = await post(checkout(items, delivery('TX')));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ subtotal, shipping, totalAmount: Math.round((subtotal + shipping) * 100) / 100 });
  });
});

describe('paused delivery areas', () => {
  it('refuses delivery to a paused state before storing a session; other states and pickup still work', async () => {
    mocks.loadRateCard.mockResolvedValue(testRateCard(['TX']));
    const response = await post(checkout([sweet], delivery('TX')));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe('Sorry, delivery to this state is paused right now. Please choose pickup or check back soon.');
    expect(mocks.inserts).toHaveLength(0);
    expect((await post(checkout([sweet], pickup))).status).toBe(201);
  });
});

describe('state groups of the rate card', () => {
  it('ships only the 10:10 box and pickles to a box-only group, at its combo and pickle rates', async () => {
    const boxes = await post(checkout([{ ...assorted, quantity: 2 }], delivery('WY')));
    expect(boxes.status).toBe(201);
    expect(await boxes.json()).toMatchObject({ subtotal: 120, shipping: 12.99 });
    const pickles = await post(checkout([{ productId: 'pickle-chicken', quantity: 1 }], delivery('WY')));
    expect(pickles.status).toBe(201);
    expect((await pickles.json()).shipping).toBe(6.99);
    for (const items of [[{ ...sweet, quantity: 2 }], [assorted, mini], [assorted, sweet]]) {
      mocks.inserts.length = 0;
      const refused = await post(checkout(items, delivery('WY')));
      expect(refused.status).toBe(400);
      expect((await refused.json()).error).toBe(
        'Delivery to this state is for orders of only the 10:10 Assorted Box or pickles. Remove the other items, or choose pickup.');
      expect(mocks.inserts).toHaveLength(0);
    }
  });

  it('refuses a state in no group, and every delivery when the card is missing; pickup still works', async () => {
    const notServed = await post(checkout([{ ...sweet, quantity: 2 }], delivery('ME')));
    expect(notServed.status).toBe(400);
    expect((await notServed.json()).error).toBe("Sorry, we don't deliver to this state yet. Please choose pickup or contact us on WhatsApp.");
    mocks.loadRateCard.mockResolvedValue(null);
    const missing = await post(checkout([{ ...sweet, quantity: 2 }], delivery('TX')));
    expect(missing.status).toBe(409);
    expect((await missing.json()).error).toBe('Delivery prices could not be loaded. Please try again in a moment, or choose pickup.');
    expect(mocks.inserts).toHaveLength(0);
    expect((await post(checkout([sweet], pickup))).status).toBe(201);
  });

  it('saves the wording checkout showed and the rate-card pricing policy with the session', async () => {
    const response = await post(checkout([{ ...sweet, quantity: 2 }], delivery('AZ')));
    expect(response.status).toBe(201);
    expect(JSON.parse(mocks.inserts[0][5] as string)).toMatchObject({ state: 'AZ', shippingService: 'second-day-air' });
    expect(mocks.inserts[0]).toContain('rate_groups_2026_11');
    mocks.inserts.length = 0;
    await post(checkout([assorted], delivery('GA')));
    expect(JSON.parse(mocks.inserts[0][5] as string)).toMatchObject({ shippingService: 'standard' });
  });
});

describe('blocked customers', () => {
  it('refuses a blocked phone number with the owner\'s message before storing a session, for pickup and delivery', async () => {
    mocks.blockedCustomerMatch.mockImplementation(async (_db: unknown, phone: unknown) => (phone === '2145550100' ? 'customer' : null));
    for (const fulfillment of [pickup, delivery('TX')]) {
      const response = await post(checkout([sweet], fulfillment));
      expect(response.status).toBe(403);
      expect((await response.json()).error).toBe('You have been added to the blocked list due to your unprofessional behaviour with our team.');
    }
    expect(mocks.inserts).toHaveLength(0);
    expect(mocks.blockedCustomerMatch).toHaveBeenCalledWith(expect.anything(), '2145550100', 'checkout@example.com', expect.toBeOneOf([null, expect.objectContaining({ zip: '75075' })]));
    mocks.blockedCustomerMatch.mockResolvedValue(null);
    expect((await post(checkout([sweet], pickup))).status).toBe(201);
  });

  it('tells shoppers on a blocked street that deliveries there are paused', async () => {
    mocks.blockedCustomerMatch.mockResolvedValue('street');
    const response = await post(checkout([sweet], delivery('TX')));
    expect(response.status).toBe(403);
    expect((await response.json()).error).toBe(
      "Sorry, we've paused deliveries to this street. Orders delivered here were received, then later disputed with the bank as unknown charges. Pickup in Dallas is still available. We apologise for the inconvenience.");
    expect(mocks.inserts).toHaveLength(0);
    mocks.blockedCustomerMatch.mockResolvedValue(null);
  });
});

describe('shipment weeks', () => {
  const weeks = (full: Record<string, boolean>) => ({
    limit: 30,
    weeks: ['2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09'].map((week) => ({ week, days: '', used: full[week] ? 30 : 0, full: !!full[week] })),
    allFull: Object.keys(full).length === 4 && Object.values(full).every(Boolean),
  });
  const storedFulfillment = () => JSON.parse(String(mocks.inserts.find((values) => values.some((v) => typeof v === 'string' && v.includes('"type":"delivery"')))!
    .find((v) => typeof v === 'string' && v.includes('"type":"delivery"'))));

  it('stores the chosen open week with the delivery, and refuses a full or unknown week before storing anything', async () => {
    mocks.deliveryWeeksStatus.mockResolvedValue(weeks({ '2026-10-19': true }));
    expect((await post(checkout([sweet], { ...delivery('TX'), shipWeek: '2026-11-02' }))).status).toBe(201);
    expect(storedFulfillment().shipWeek).toBe('2026-11-02');
    mocks.inserts.length = 0;
    for (const shipWeek of ['2026-10-19', '2026-12-28']) {
      const response = await post(checkout([sweet], { ...delivery('TX'), shipWeek }));
      expect(response.status).toBe(409);
      expect((await response.json()).error).toBe('That shipment week is no longer available. Please choose another week.');
    }
    expect(mocks.inserts).toHaveLength(0);
  });

  it('gives an older checkout page that sends no week the earliest open one', async () => {
    mocks.deliveryWeeksStatus.mockResolvedValue(weeks({ '2026-10-19': true }));
    expect((await post(checkout([sweet], delivery('TX')))).status).toBe(201);
    expect(storedFulfillment().shipWeek).toBe('2026-10-26');
  });

  it('refuses delivery when every week is full; pickup still works', async () => {
    mocks.deliveryWeeksStatus.mockResolvedValue(weeks({ '2026-10-19': true, '2026-10-26': true, '2026-11-02': true, '2026-11-09': true }));
    const response = await post(checkout([sweet], delivery('TX')));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe('Delivery is fully booked for the next few weeks. Free pickup in Plano, Frisco and Irving is still available.');
    expect(mocks.inserts).toHaveLength(0);
    expect((await post(checkout([sweet], pickup))).status).toBe(201);
  });
});

describe('sold-out pickup dates', () => {
  it('refuses pickup on a date marked sold out, before storing a session; delivery is unaffected', async () => {
    mocks.isSoldOutDate.mockImplementation(async (_db: unknown, date: unknown) => date === pickup.date);
    const response = await post(checkout([sweet], pickup));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe('Sorry, we are sold out for pickup on that date. Please choose another date.');
    expect(mocks.inserts).toHaveLength(0);

    expect((await post(checkout([sweet], { ...pickup, date: '2026-09-11' }))).status).toBe(201);
    expect((await post(checkout([sweet], delivery('TX')))).status).toBe(201);
    mocks.isSoldOutDate.mockResolvedValue(false);
  });
});
