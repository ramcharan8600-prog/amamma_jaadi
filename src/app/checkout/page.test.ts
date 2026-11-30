// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getProductById } from '@/data/products';
import { useCartStore } from '@/store/cart';
import { PENDING_PAYMENT_KEY, readPendingPayment, rememberPendingPayment } from '@/lib/payment-recovery';
import { EXPRESS_SWEETS_NOTE } from '@/lib/pricing';
import CheckoutPage from './page';
import { invalidateStock } from '@/hooks/useStock';
import { testRateCard } from '@/test-support/rate-card-fixture';

// Resend dropped Pay requests without waiting in tests; payment-recovery.test covers the real pauses.
vi.mock('@/lib/payment-recovery', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/payment-recovery')>(),
  PAYMENT_RESEND_DELAYS_MS: [0, 0],
}));

vi.mock('next/link', () => ({
  default: ({ children, ...props }: { children: ReactNode; href: string }) =>
    createElement('a', props, children),
}));

const firstSession = '11111111-1111-4111-8111-111111111111';
const nextSession = '22222222-2222-4222-8222-222222222222';
let root: Root | null;
let host: HTMLDivElement;
let paymentResult: () => Promise<Response>;
let verifyResult: () => Promise<Response>;
let createdSessions: number;
let couponResult: () => Promise<Response>;
let bobbatluStock = 0;
let soldOutDates: string[] = [];
let pausedZones: string[] = [];
let weekFull = false;
let shipWeeks: Array<{ week: string; full: boolean }> = [];
let currentWeek = '';
let kovaBobbatluStock = 0;
const tokenize = vi.fn();
const squareConfigOk = () => Response.json({
  squareEnabled: true, squareAppId: 'test-app', squareLocationId: 'test-location', squareEnvironment: 'sandbox',
});
let squareConfig: () => Promise<Response> | Response = squareConfigOk;
const suggestOk = () => Response.json({ enabled: true, suggestions: [
  { placeId: 'ChIJ5YQQf1GHhYARPKG7WLIaOko', main: '123 Main St', secondary: 'Plano, TX, USA' },
] });
let suggestResult: () => Response = suggestOk;
const destroy = vi.fn(async () => undefined);
const completed = () => Response.json({ success: true, status: 'completed', orderNumber: 'AJ-1234' });
const pending = () => Response.json({
  status: 'unknown', code: 'PAYMENT_PENDING', canStartNewSession: false,
}, { status: 202 });
const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async (input) => {
  const url = String(input);
  if (url === '/api/inventory') return Response.json({ stock: {
    'sweet-bobbatlu': bobbatluStock,
    'sweet-kova-bobbatlu': kovaBobbatluStock,
  } });
  if (url === '/api/payments/create-session') {
    createdSessions += 1;
    return Response.json({
      sessionId: createdSessions === 1 ? firstSession : nextSession,
      subtotal: 40, tax: 0, shipping: 0, totalAmount: 40,
      shippingMethod: 'standard',
      squareEnabled: true, squareAppId: 'test-app', squareLocationId: 'test-location',
      squareEnvironment: 'sandbox',
    }, { status: 201 });
  }
  if (url === '/api/coupons/validate') return couponResult();
  if (url === '/api/payments/create-payment') return paymentResult();
  if (url === '/api/payments/verify') return verifyResult();
  if (url === '/api/checkout-log') return Response.json({ success: true });
  if (url === '/api/checkout-funnel') return new Response(null, { status: 204 });
  if (url === '/api/address/suggest') return suggestResult();
  if (url === '/api/address/resolve') return Response.json({ address: {
    line1: '123 Main St', line2: '', city: 'Plano', state: 'TX', zip: '75093',
  } });
  if (url === '/api/sold-out-dates') return Response.json({ dates: soldOutDates });
  // pausedZones names the old areas; the test rate card's groups are TX, NEAR and FAR (plus BOX).
  if (url === '/api/delivery-pauses') return Response.json({
    rateCard: testRateCard(pausedZones.map((zone) => ({ texas: 'TX', nearby: 'NEAR', far: 'FAR' } as Record<string, string>)[zone] ?? zone)),
    weekFull, weeks: shipWeeks, ...(currentWeek ? { currentWeek } : {}),
  });
  if (url === '/api/payments/config') return squareConfig();
  throw new Error(`Unexpected test request: ${url}`);
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function calls(path: string) {
  return fetchMock.mock.calls.filter(([input]) => String(input) === path);
}

function button(text: string) {
  const found = Array.from(host.querySelectorAll('button')).find((item) => item.textContent?.trim() === text);
  if (!found) throw new Error(`Button not found: ${text}. Visible text: ${host.textContent}`);
  return found;
}

async function click(text: string) {
  await act(async () => button(text).click());
}

async function input(selector: string, value: string) {
  const field = host.querySelector<HTMLInputElement | HTMLSelectElement>(selector);
  if (!field) throw new Error(`Input not found: ${selector}`);
  const prototype = field.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
}

async function render() {
  root = createRoot(host);
  await act(async () => root!.render(createElement(CheckoutPage)));
}

async function unmount() {
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
}

async function pickupDetails(quantity = 1) {
  useCartStore.getState().addItem(getProductById('sweet-malpuri')!, quantity, 16);
  await render();
  await click('Continue');
  const pickup = Array.from(host.querySelectorAll('button')).find((item) => item.querySelector('h3')?.textContent === 'Pickup');
  await act(async () => pickup!.click());
  await input('select', 'plano-biryanify');
  await input('input[autocomplete="name"]', 'Checkout Test');
  await input('input[type="tel"]', '2145550100');
  await input('input[type="email"]', 'checkout@example.com');
}

/** The pickup calendar keeps its allowed range on its wrapper for tests. */
function dateBounds() {
  const root = host.querySelector('#pickup-date')!.parentElement!;
  return { min: root.getAttribute('data-min'), max: root.getAttribute('data-max') };
}

/** Open the pickup calendar and move forward to the month containing `date`. */
async function showDay(date: string) {
  if (!host.querySelector('[role="dialog"][aria-label="Choose a pickup date"]')) {
    await act(async () => host.querySelector<HTMLButtonElement>('#pickup-date')!.click());
  }
  for (let i = 0; i < 24 && !host.querySelector(`[data-date="${date}"]`); i++) {
    const next = host.querySelector<HTMLButtonElement>('button[aria-label="Next month"]')!;
    if (next.disabled) break;
    await act(async () => next.click());
  }
  return host.querySelector<HTMLButtonElement>(`[data-date="${date}"]`);
}

/** Tap a date in the pickup calendar; fails if the date is greyed out. */
async function pickDate(date: string) {
  const day = await showDay(date);
  if (!day || day.disabled) throw new Error(`Pickup date ${date} is not selectable`);
  await act(async () => day.click());
}

/** Assert a date is greyed out (or outside the calendar) and close the calendar. */
async function expectDateUnavailable(date: string) {
  const day = await showDay(date);
  expect(day === null || day.disabled).toBe(true);
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
}

async function readyToPay() {
  await pickupDetails();
  await pickDate('2026-09-11');
  expect(button('Continue to payment').disabled).toBe(false);
  await click('Continue to payment');
  expect(button('Pay $40.00').disabled).toBe(false);
}

beforeEach(() => {
  invalidateStock();
  bobbatluStock = 0;
  kovaBobbatluStock = 0;
  soldOutDates = [];
  pausedZones = [];
  weekFull = false;
  shipWeeks = [];
  currentWeek = '';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-10T17:00:00Z'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  sessionStorage.clear();
  useCartStore.getState().clearCart();
  createdSessions = 0;
  couponResult = async () => Response.json({ code: 'BONUS', type: 'complimentary', bonusItem: 'Malpuri', bonusQty: 3 });
  fetchMock.mockClear();
  tokenize.mockReset().mockResolvedValue({ status: 'OK', token: 'TEST_CARD_TOKEN' });
  squareConfig = squareConfigOk;
  suggestResult = suggestOk;
  destroy.mockClear();
  paymentResult = async () => pending();
  verifyResult = async () => pending();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('Square', {
    payments: () => ({
      card: async () => ({ attach: async () => undefined, destroy, tokenize }),
      paymentRequest: () => ({}),
      applePay: async () => { throw new Error('Apple Pay unavailable in this test'); },
    }),
  });
  host = document.createElement('div');
  document.body.append(host);
  root = null;
});

afterEach(async () => {
  await unmount();
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('sold-out pickup dates', () => {
  it('greys out sold-out days with "Sold out" above the date, today included', async () => {
    soldOutDates = ['2026-09-10', '2026-09-12'];
    await pickupDetails();
    for (const date of soldOutDates) {
      const day = await showDay(date);
      expect(day?.disabled).toBe(true);
      expect(day?.textContent).toContain('Sold out');
      expect(day?.getAttribute('aria-label')).toContain('sold out');
    }
    const open = await showDay('2026-09-11');
    expect(open?.disabled).toBe(false);
    expect(open?.textContent).not.toContain('Sold out');
    await pickDate('2026-09-11');
    expect(button('Continue to payment').disabled).toBe(false);
  });
});

describe('checkout step counts (pickup vs delivery)', () => {
  /** Steps the page reported to /api/checkout-funnel, in order. */
  function funnelReports() {
    return calls('/api/checkout-funnel').map(([, init]) => JSON.parse(String(init?.body)) as { visitId: string; step: string; detail: string });
  }

  it('reports pickup, a sold-out soonest day, the chosen day and the payment step once each, with no customer details', async () => {
    soldOutDates = ['2026-09-10', '2026-09-11'];
    await pickupDetails();
    await pickDate('2026-09-12');
    await click('Continue to payment');
    const reports = funnelReports();
    expect(reports.map(({ step, detail }) => [step, detail])).toEqual([
      ['method_viewed', ''],
      ['pickup_chosen', ''],
      ['pickup_soonest_sold_out', '2'],
      ['pickup_date_chosen', '2'],
      ['payment_reached', 'pickup'],
    ]);
    expect(new Set(reports.map(({ visitId }) => visitId)).size).toBe(1);
    expect(JSON.stringify(reports)).not.toMatch(/Checkout Test|checkout@example|214555/);
  });

  it('reports delivery, a paused state as blocked, and the fee zone once a state can be delivered', async () => {
    pausedZones = ['far'];
    useCartStore.getState().addItem(getProductById('sweet-malpuri')!, 2, 15);
    await render();
    await click('Continue');
    const choice = Array.from(host.querySelectorAll('button')).find(item => item.querySelector('h3')?.textContent === 'Delivery');
    await act(async () => choice!.click());
    await input('#delivery-state', 'AZ');
    await input('#delivery-state', 'TX');
    expect(funnelReports().map(({ step, detail }) => [step, detail])).toEqual([
      ['method_viewed', ''],
      ['delivery_chosen', ''],
      ['delivery_blocked', 'paused'],
      ['delivery_fee_shown', 'TX'],
    ]);
  });

  it('reports the finished order, then starts a fresh visit for the next checkout in the tab', async () => {
    paymentResult = async () => completed();
    await readyToPay();
    await click('Pay $40.00');
    expect(host.textContent).toContain('AJ-1234');
    const first = funnelReports();
    expect(first.at(-1)).toMatchObject({ step: 'order_completed', detail: 'pickup' });
    expect(sessionStorage.getItem('aj-checkout-visit')).toBeNull();
    await unmount();
    fetchMock.mockClear();
    useCartStore.getState().addItem(getProductById('sweet-malpuri')!, 1, 16);
    await render();
    await click('Continue');
    const next = funnelReports();
    expect(next.map(({ step }) => step)).toEqual(['method_viewed']);
    expect(next[0].visitId).not.toBe(first[0].visitId);
  });
});

describe('Google address suggestions on delivery', () => {
  async function typeStreet(text: string) {
    const field = host.querySelector<HTMLInputElement>('#delivery-address-line1')!;
    await act(async () => field.focus());
    await input('#delivery-address-line1', text);
    // The lookup waits for a 300 ms pause in typing.
    await act(async () => { await new Promise((done) => setTimeout(done, 350)); });
  }
  async function toDeliveryForm() {
    useCartStore.getState().addItem(getProductById('sweet-malpuri')!, 2, 15);
    await render();
    await click('Continue');
    const choice = Array.from(host.querySelectorAll('button')).find(item => item.querySelector('h3')?.textContent === 'Delivery');
    await act(async () => choice!.click());
  }

  it('fills street, city, state and ZIP from a tapped suggestion, then asks for the apartment', async () => {
    await toDeliveryForm();
    await typeStreet('123 Mai');
    const option = host.querySelector<HTMLElement>('[role="option"]')!;
    expect(option.textContent).toContain('123 Main St');
    expect(option.textContent).toContain('Plano, TX, USA');
    expect(host.querySelector('[role="listbox"]')!.parentElement!.textContent).toContain('Google Maps');
    await act(async () => { option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); });
    expect(host.querySelector<HTMLInputElement>('#delivery-address-line1')!.value).toBe('123 Main St');
    expect(host.querySelector<HTMLInputElement>('#delivery-city')!.value).toBe('Plano');
    expect(host.querySelector<HTMLSelectElement>('#delivery-state')!.value).toBe('TX');
    expect(host.querySelector<HTMLInputElement>('#delivery-zip')!.value).toBe('75093');
    expect(document.activeElement?.id).toBe('delivery-address-line2');
    expect(host.querySelector('[role="listbox"]')).toBeNull();
    const steps = calls('/api/checkout-funnel').map(([, init]) => JSON.parse(String(init?.body)).step);
    expect(steps).toEqual(expect.arrayContaining(['address_suggestions_shown', 'address_suggestion_used']));
    const sent = JSON.parse(String(calls('/api/address/suggest')[0][1]?.body));
    expect(sent.input).toBe('123 Mai');
    expect(JSON.parse(String(calls('/api/address/resolve')[0][1]?.body)).sessionToken).toBe(sent.sessionToken);
  });

  it('stays quiet without a Google key: no list, no more lookups, typing works as before', async () => {
    suggestResult = () => Response.json({ enabled: false, suggestions: [] });
    await toDeliveryForm();
    await typeStreet('123 Mai');
    await typeStreet('123 Main Street');
    expect(calls('/api/address/suggest')).toHaveLength(1);
    expect(host.querySelector('[role="listbox"]')).toBeNull();
    expect(host.querySelector<HTMLInputElement>('#delivery-address-line1')!.value).toBe('123 Main Street');
  });

  it('waits for 4 characters before looking anything up', async () => {
    await toDeliveryForm();
    await typeStreet('12');
    expect(calls('/api/address/suggest')).toHaveLength(0);
  });
});

describe('paused delivery areas (Admin → Production)', () => {
  async function toDelivery(state: string) {
    useCartStore.getState().addItem(getProductById('sweet-malpuri')!, 2, 15);
    await render();
    await click('Continue');
    const choice = Array.from(host.querySelectorAll('button')).find(item => item.querySelector('h3')?.textContent === 'Delivery');
    await act(async () => choice!.click());
    await input('input[autocomplete="name"]', 'Pause Test');
    await input('input[type="tel"]', '2145550100');
    await input('input[type="email"]', 'pause@example.com');
    await input('input[placeholder="Street address"]', '123 Test Street');
    const city = Array.from(host.querySelectorAll('input')).find(field => field.parentElement?.querySelector('label')?.textContent === 'City')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(city, 'Test City');
      city.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await input('#delivery-state', state);
    await input('#delivery-zip', '75093');
  }

  it('turns Delivery off when every area is paused; pickup stays open', async () => {
    pausedZones = ['texas', 'nearby', 'far', 'BOX'];
    useCartStore.getState().addItem(getProductById('sweet-malpuri')!, 1, 15);
    await render();
    await click('Continue');
    const delivery = Array.from(host.querySelectorAll('button')).find(item => item.querySelector('h3')?.textContent === 'Delivery')!;
    expect(delivery.disabled).toBe(true);
    expect(delivery.textContent).toContain('Delivery is paused right now. Pickup in Dallas is still available.');
    const pickup = Array.from(host.querySelectorAll('button')).find(item => item.querySelector('h3')?.textContent === 'Pickup')!;
    expect(pickup.disabled).toBe(false);
  });

  it('blocks a paused state but lets other states continue', async () => {
    pausedZones = ['far'];
    await toDelivery('AZ');
    expect(host.textContent).toContain('Sorry, delivery to this state is paused right now.');
    expect(button('Continue to payment').disabled).toBe(true);
    await input('#delivery-state', 'TX');
    expect(host.textContent).not.toContain('delivery to this state is paused');
    expect(button('Continue to payment').disabled).toBe(false);
  });
});

describe('delivery queue notice', () => {
  it('says on the delivery details step (not on the method choice) that orders ship every Monday/Tuesday', async () => {
    useCartStore.getState().addItem(getProductById('sweet-malpuri')!, 1, 15);
    await render();
    await click('Continue');
    const delivery = Array.from(host.querySelectorAll('button')).find(item => item.querySelector('h3')?.textContent === 'Delivery');
    expect(delivery?.textContent).not.toContain('Monday/Tuesday');
    await act(async () => delivery!.click());
    const note = host.querySelector('[role="note"]');
    expect(note?.className).toContain('bg-green-50');
    expect(note?.textContent).toBe('Delivery orders are freshly prepared and shipped every Monday/Tuesday, so your sweets never sit in a UPS truck over the weekend.');
    expect(host.textContent).not.toContain('Shipping times begin after your order is prepared.');
    expect(host.textContent).not.toContain('needs 1 day for preparation before dispatch.');
  });
});

describe('shipment weeks', () => {
  async function toDeliveryDetails() {
    useCartStore.getState().addItem(getProductById('sweet-malpuri')!, 1, 15);
    await render();
    await click('Continue');
    const choice = Array.from(host.querySelectorAll('button')).find(item => item.querySelector('h3')?.textContent === 'Delivery')!;
    await act(async () => choice.click());
  }

  it("shows this week as SOLD OUT first, then the future weeks; full weeks are disabled and the earliest open one is pre-selected", async () => {
    currentWeek = '2026-09-07';
    shipWeeks = [{ week: '2026-09-14', full: true }, { week: '2026-09-21', full: false }, { week: '2026-11-02', full: false }];
    await toDeliveryDetails();
    const radios = [...host.querySelectorAll<HTMLInputElement>('input[name="ship-week"]')];
    expect(radios.map((r) => [r.value, r.disabled, r.checked])).toEqual([
      ['2026-09-07', true, false], ['2026-09-14', true, false], ['2026-09-21', false, true], ['2026-11-02', false, false],
    ]);
    const labels = [...host.querySelectorAll('fieldset label')];
    expect(labels[0].textContent).toContain('Ships Mon Sep 7 / Tue Sep 8(SOLD OUT)');
    expect(labels[0].querySelector('strong')?.textContent).toBe('(SOLD OUT)');
    expect(labels[1].textContent).toContain('(SOLD OUT)');
    expect(labels[2].textContent).not.toContain('SOLD OUT');
    // The Diwali week is highlighted; others are not.
    expect(labels[3].textContent).toContain('🪔 DIWALI · Taking pre-orders');
    expect(labels[2].textContent).not.toContain('DIWALI');
    await act(async () => { radios[3].click(); });
    expect(radios[3].checked).toBe(true);
    const steps = calls('/api/checkout-funnel').map(([, init]) => JSON.parse(String(init?.body)));
    expect(steps).toContainEqual(expect.objectContaining({ step: 'ship_week_chosen', detail: '2' }));
  });

  it("greys out Delivery when every offered week is full; pickup stays open and the visit is counted", async () => {
    weekFull = true;
    shipWeeks = [{ week: '2026-09-14', full: true }];
    useCartStore.getState().addItem(getProductById('sweet-malpuri')!, 1, 15);
    await render();
    await click('Continue');
    const delivery = Array.from(host.querySelectorAll('button')).find(item => item.querySelector('h3')?.textContent === 'Delivery')!;
    expect(delivery.disabled).toBe(true);
    expect(delivery.textContent).toContain('Delivery is fully booked for the next few weeks.');
    const pickup = Array.from(host.querySelectorAll('button')).find(item => item.querySelector('h3')?.textContent === 'Pickup')!;
    expect(pickup.disabled).toBe(false);
    const steps = calls('/api/checkout-funnel').map(([, init]) => JSON.parse(String(init?.body)).step);
    expect(steps).toContain('delivery_week_full');
  });
});

describe('pickup order total breakdown', () => {
  it('opens and closes a line-by-line breakdown from the blue order total', async () => {
    await pickupDetails();
    const total = host.querySelector<HTMLButtonElement>('button[aria-controls="pickup-total-breakdown"]')!;
    expect(total.textContent).toBe('Order total: $40.00');
    expect(total.className).toContain('text-blue-700');
    expect(total.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('#pickup-total-breakdown')).toBeNull();

    await act(async () => total.click());
    const breakdown = host.querySelector('#pickup-total-breakdown')!;
    expect(total.getAttribute('aria-expanded')).toBe('true');
    expect(breakdown.textContent).toContain('Guntur Malpuri (16 pcs) × 1$40.00');
    expect(breakdown.textContent).toContain('Subtotal$40.00');
    expect(breakdown.textContent).toContain('PickupFREE');
    expect(breakdown.textContent).toContain('Total$40.00');

    await act(async () => total.click());
    expect(host.querySelector('#pickup-total-breakdown')).toBeNull();
  });
});

describe('checkout pickup date controls', () => {
  it.each(['Pickup', 'Delivery'])('hides the cutoff banner on cart, method, and details steps (%s)', async (method) => {
    useCartStore.getState().addItem(getProductById('sweet-malpuri')!, 1, 15);
    await render();
    expect(host.textContent).toContain('Cart overview');
    expect(host.textContent).not.toContain('After 1:30 PM, pickup starts tomorrow');
    expect(host.textContent).not.toContain('Fast nationwide shipping:');
    expect(host.textContent).toContain('$40.00');
    await click('Continue');
    expect(host.textContent).not.toContain('After 1:30 PM, pickup starts tomorrow');
    const choice = Array.from(host.querySelectorAll('button')).find(item => item.querySelector('h3')?.textContent === method);
    await act(async () => choice!.click());
    expect(host.textContent).toContain('Step 3');
    expect(host.textContent).not.toContain('After 1:30 PM, pickup starts tomorrow');
    expect(host.textContent).not.toContain('needs 2 days to prepare');
    expect(host.textContent).not.toContain('Orders containing Kova are available for pickup from tomorrow.');
    if (method === 'Delivery') expect(host.textContent).toContain('shipped every Monday/Tuesday');
  });

  it.each(['2026-09-09', '2026-12-10'])('greys out %s so it cannot be picked or submitted', async (date) => {
    await pickupDetails();
    await expectDateUnavailable(date);
    expect(host.querySelector('#pickup-date')?.textContent).toContain('Choose a pickup date');
    expect(button('Continue to payment').disabled).toBe(true);
    await click('Continue to payment');
    expect(calls('/api/payments/create-session')).toHaveLength(0);
    expect(tokenize).not.toHaveBeenCalled();
  });

  it('marks today, greys out past days and highlights the chosen date', async () => {
    await pickupDetails();
    const today = await showDay('2026-09-10');
    expect(today?.disabled).toBe(false);
    expect(today?.getAttribute('aria-label')).toContain('today');
    const yesterday = host.querySelector<HTMLButtonElement>('[data-date="2026-09-09"]')!;
    expect(yesterday.disabled).toBe(true);
    expect(yesterday.className).toContain('line-through');
    expect(yesterday.getAttribute('aria-label')).toContain('not available');
    await act(async () => host.querySelector<HTMLButtonElement>('[data-date="2026-09-12"]')!.click());
    expect(host.querySelector('#pickup-date')?.textContent).toContain('Sat, Sep 12, 2026');
    expect((await showDay('2026-09-12'))?.getAttribute('aria-pressed')).toBe('true');
  });

  it('strikes off every Tuesday so it cannot be picked', async () => {
    await pickupDetails();
    // The calendar helper only pages forward, so dates are checked in order.
    expect((await showDay('2026-09-14'))?.disabled).toBe(false);
    for (const tuesday of ['2026-09-15', '2026-09-22', '2026-12-08']) {
      const day = await showDay(tuesday);
      expect(day?.disabled).toBe(true);
      expect(day?.className).toContain('line-through');
      expect(day?.getAttribute('aria-label')).toContain('not available');
    }
    expect((await showDay('2026-12-09'))?.disabled).toBe(false);
    expect(host.textContent).not.toContain('Tuesday');
  });

  it.each([
    ['plano-biryanify', '6:30 PM and 12:50 AM'],
    ['frisco-ravibabu', '6:30 PM and 10:25 PM'],
    ['irving-ravibabu', '6:30 PM and 1:30 AM'],
  ])('shows the pickup window for %s', async (locationId, window) => {
    await pickupDetails();
    await input('select', locationId);
    expect(host.textContent).toContain(`Please pick up your orders between ${window} at the selected pickup location.`);
  });

  it('allows the 90th day and sends that exact date; no date keeps checkout disabled', async () => {
    await pickupDetails();
    expect(dateBounds()).toEqual({ min: '2026-09-10', max: '2026-12-09' });
    expect(host.textContent).not.toContain('Schedule pickup up to');
    expect(host.querySelector('#pickup-date-help')).toBeNull();
    expect(button('Continue to payment').disabled).toBe(true);
    await pickDate('2026-12-09');
    expect(button('Continue to payment').disabled).toBe(false);
    await click('Continue to payment');
    expect(JSON.parse(calls('/api/payments/create-session')[0][1]!.body as string).fulfillment.date).toBe('2026-12-09');
  });

  it('blocks same-day large orders and permits tomorrow', async () => {
    await pickupDetails(10);
    expect(dateBounds().min).toBe('2026-09-11');
    await expectDateUnavailable('2026-09-10');
    expect(button('Continue to payment').disabled).toBe(true);
    await pickDate('2026-09-11');
    expect(button('Continue to payment').disabled).toBe(false);
  });

  it('refreshes boundaries when returning after Dallas midnight', async () => {
    await pickupDetails();
    await pickDate('2026-09-10');
    vi.setSystemTime(new Date('2026-09-11T05:00:00Z'));
    await act(async () => window.dispatchEvent(new Event('focus')));
    expect(dateBounds().min).toBe('2026-09-11');
    expect(button('Continue to payment').disabled).toBe(true);
  });

  it('rechecks the current date on submission even before the refresh timer fires', async () => {
    await pickupDetails();
    await pickDate('2026-09-10');
    vi.setSystemTime(new Date('2026-09-11T05:00:00Z'));
    await click('Continue to payment');
    expect(calls('/api/payments/create-session')).toHaveLength(0);
    expect(host.querySelector('#pickup-date-error')?.textContent).toContain('past');
  });
});

describe('checkout phone length', () => {
  it('blocks invalid pickup numbers with a visible US phone message', async () => {
    await pickupDetails();
    await pickDate('2026-09-11');
    for (const phone of ['1214555010', '1234567890', '24695550123', '1234567890123456']) {
      await input('#pickup-phone', phone);
      expect(host.querySelector<HTMLInputElement>('#pickup-phone')?.value).toBe(phone);
      expect(host.querySelector('#pickup-phone')?.getAttribute('aria-invalid')).toBe('true');
      expect(host.querySelector('#pickup-phone-error')?.textContent).toBe('Enter a 10-digit US phone number');
      expect(button('Continue to payment').disabled).toBe(true);
      await click('Continue to payment');
      expect(calls('/api/payments/create-session')).toHaveLength(0);
    }
  });

  it('waits until the customer leaves the field before flagging a short number', async () => {
    await pickupDetails();
    await input('#pickup-phone', '214555');
    expect(host.querySelector('#pickup-phone-error')).toBeNull();
    await act(async () => { host.querySelector('#pickup-phone')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    expect(host.querySelector('#pickup-phone-error')?.textContent).toBe('Enter a 10-digit US phone number');
  });

  it.each([
    ['(214) 555-0100', '2145550100'],
    ['+1 (214) 555-0100', '12145550100'],
    ['12145550100', '12145550100'],
  ])('accepts autofilled pickup phone %s and sends 10 digits', async (typed, shown) => {
    await pickupDetails();
    await pickDate('2026-09-11');
    await input('#pickup-phone', typed);
    expect(host.querySelector<HTMLInputElement>('#pickup-phone')?.value).toBe(shown);
    expect(host.querySelector('#pickup-phone')?.getAttribute('aria-invalid')).toBe('false');
    expect(host.querySelector('#pickup-phone-error')).toBeNull();
    expect(button('Continue to payment').disabled).toBe(false);
    await click('Continue to payment');
    const body = JSON.parse(String(calls('/api/payments/create-session')[0][1]?.body));
    expect(body.phone).toBe('2145550100');
    expect(body.fulfillment.phone).toBe('2145550100');
  });

  it('gives Square the phone in +1 E.164 format for card verification', async () => {
    await pickupDetails();
    await pickDate('2026-09-11');
    await input('#pickup-phone', '+1 (214) 555-0100');
    await click('Continue to payment');
    await click('Pay $40.00');
    expect(tokenize).toHaveBeenCalledWith(expect.objectContaining({
      billingContact: expect.objectContaining({ phone: '+12145550100' }),
    }));
  });
});

describe('Square warm-up on the details step', () => {
  function spySquare() {
    const attach = vi.fn<(selector: string) => Promise<void>>(async () => undefined);
    const card = vi.fn(async () => ({ attach, destroy, tokenize }));
    const payments = vi.fn<(appId: string, locationId: string) => unknown>(() => ({
      card,
      paymentRequest: () => ({}),
      applePay: async () => { throw new Error('Apple Pay unavailable in this test'); },
    }));
    vi.stubGlobal('Square', { payments });
    return { payments, card, attach };
  }

  it('starts Square while the customer types their details, so the payment step only attaches it', async () => {
    const square = spySquare();
    await pickupDetails();
    expect(calls('/api/payments/config')).toHaveLength(1);
    expect(square.payments.mock.calls).toEqual([['test-app', 'test-location']]);
    expect(square.card).toHaveBeenCalledTimes(1);
    expect(square.attach).not.toHaveBeenCalled();
    await pickDate('2026-09-11');
    await click('Continue to payment');
    expect(square.payments).toHaveBeenCalledTimes(1);
    expect(square.card).toHaveBeenCalledTimes(1);
    expect(square.attach.mock.calls).toEqual([['#square-card-container']]);
    expect(button('Pay $40.00').disabled).toBe(false);
    await click('Pay $40.00');
    expect(tokenize).toHaveBeenCalledTimes(1);
    expect(calls('/api/payments/create-payment')).toHaveLength(1);
  });

  it.each([
    ['the config request fails', () => Response.json({ error: 'Unavailable' }, { status: 500 })],
    ['the network drops', () => { throw new TypeError('Failed to fetch'); }],
    ['card payments are switched off', () => Response.json({ squareEnabled: false, squareAppId: null, squareLocationId: null, squareEnvironment: 'sandbox' })],
  ])('loads Square on the payment step as before when %s', async (_case, config) => {
    squareConfig = config;
    const square = spySquare();
    await pickupDetails();
    expect(square.payments).not.toHaveBeenCalled();
    await pickDate('2026-09-11');
    await click('Continue to payment');
    expect(square.payments.mock.calls).toEqual([['test-app', 'test-location']]);
    expect(square.attach).toHaveBeenCalledTimes(1);
    await click('Pay $40.00');
    expect(tokenize).toHaveBeenCalledTimes(1);
  });

  it("ignores a warm-up for different Square details and uses the session's own", async () => {
    squareConfig = () => Response.json({ squareEnabled: true, squareAppId: 'other-app', squareLocationId: 'test-location', squareEnvironment: 'sandbox' });
    const square = spySquare();
    await readyToPay();
    expect(square.payments.mock.calls).toEqual([['other-app', 'test-location'], ['test-app', 'test-location']]);
    expect(square.attach).toHaveBeenCalledTimes(1);
  });

  it('builds a fresh card form after going back from payment and returning', async () => {
    const square = spySquare();
    await readyToPay();
    await click('Back');
    expect(destroy).toHaveBeenCalledTimes(1);
    await click('Continue to payment');
    expect(square.payments).toHaveBeenCalledTimes(1);
    expect(square.card).toHaveBeenCalledTimes(2);
    expect(square.attach).toHaveBeenCalledTimes(2);
    await click('Pay $40.00');
    expect(tokenize).toHaveBeenCalledTimes(1);
  });

  it('throws away an unused warm card when the customer leaves checkout', async () => {
    spySquare();
    await pickupDetails();
    await unmount();
    await vi.waitFor(() => expect(destroy).toHaveBeenCalledTimes(1));
  });
});

describe('pickup cutoff and next-day products', () => {
  it.each(['2026-09-10T18:29:59.999Z', '2026-09-10T18:30:00.000Z'])(
    'allows today through exactly 1:30 PM at %s', async instant => {
      // Freeze timers too: at the exact cutoff the page schedules a 1 ms
      // refresh, which would re-fire forever against a frozen clock.
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      vi.setSystemTime(new Date(instant));
      await pickupDetails();
      expect(dateBounds().min).toBe('2026-09-10');
      await pickDate('2026-09-10');
      expect(button('Continue to payment').disabled).toBe(false);
      await click('Continue to payment');
      expect(JSON.parse(calls('/api/payments/create-session')[0][1]!.body as string).fulfillment.date).toBe('2026-09-10');
      expect(host.textContent).toContain('Place eligible same-day pickup orders on or before 1:30 PM Central. After 1:30 PM, pickup starts tomorrow.');
    }
  );

  it.each(['2026-09-10T18:30:00.001Z', '2026-09-11T04:59:59Z'])(
    'disables today when pickup is selected after the cutoff at %s', async instant => {
      vi.setSystemTime(new Date(instant));
      await pickupDetails();
      expect(dateBounds().min).toBe('2026-09-11');
      await expectDateUnavailable('2026-09-10');
      expect(button('Continue to payment').disabled).toBe(true);
      await pickDate('2026-09-11');
      expect(button('Continue to payment').disabled).toBe(false);
    }
  );

  it('allows exactly 1:30 PM then refreshes an open date picker one millisecond later without a network request', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date('2026-09-10T18:29:59Z'));
    await pickupDetails();
    await pickDate('2026-09-10');
    expect(button('Continue to payment').disabled).toBe(false);
    const requests = fetchMock.mock.calls.length;
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(dateBounds().min).toBe('2026-09-10');
    expect(button('Continue to payment').disabled).toBe(false);
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(dateBounds().min).toBe('2026-09-11');
    expect(button('Continue to payment').disabled).toBe(true);
    expect(fetchMock.mock.calls).toHaveLength(requests);
  });

  it('rechecks the cutoff at submission even if the browser timer has not fired', async () => {
    vi.setSystemTime(new Date('2026-09-10T18:29:59Z'));
    await pickupDetails();
    await pickDate('2026-09-10');
    vi.setSystemTime(new Date('2026-09-10T18:30:00.001Z'));
    await click('Continue to payment');
    expect(calls('/api/payments/create-session')).toHaveLength(0);
    expect(host.querySelector('#pickup-date-error')?.textContent).toContain('1:30 PM Central');
  });

  it.each([
    ['sweet-kova', '2026-09-11', ['2026-09-10'], 'needs 1 day prep time). Please select tomorrow or a later date for pickup.'],
    ['sweet-bobbatlu', '2026-09-12', ['2026-09-10', '2026-09-11'], 'needs 2 days prep time). Please select the day after tomorrow or a later date for pickup.'],
    ['sweet-kova-bobbatlu', '2026-09-12', ['2026-09-10', '2026-09-11'], 'needs 2 days prep time). Please select the day after tomorrow or a later date for pickup.'],
    ['sweet-assorted-bobbatlu-box', '2026-09-12', ['2026-09-10', '2026-09-11'], 'needs 2 days prep time). Please select the day after tomorrow or a later date for pickup.'],
  ])(
    'greys out the prep days for a pickup cart containing %s', async (productId, min, blocked, banner) => {
      bobbatluStock = 100;
      kovaBobbatluStock = 100;
      const product = getProductById(productId)!;
      const tier = product.quantityOptions?.[0] ?? 16;
      useCartStore.getState().addItem(product, 1, tier);
      await pickupDetails();
      expect(host.textContent).toContain(`Your order contains ${product.name} (${banner}`);
      expect(host.textContent).not.toContain('After 1:30 PM, pickup starts tomorrow');
      expect(dateBounds().min).toBe(min);
      for (const date of blocked) await expectDateUnavailable(date);
      expect(button('Continue to payment').disabled).toBe(true);
      await pickDate(min);
      expect(button('Continue to payment').disabled).toBe(false);
      await click('Continue to payment');
      const submitted = JSON.parse(String(calls('/api/payments/create-session')[0][1]?.body));
      expect(submitted.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ productId, quantity: 1, selectedTier: tier }),
      ]));
      expect(submitted.fulfillment.date).toBe(min);
    }
  );

  it('uses the 2-day Bobbatlu notice when the cart also has Kova', async () => {
    bobbatluStock = 100;
    useCartStore.getState().addItem(getProductById('sweet-kova')!, 1, 16);
    useCartStore.getState().addItem(getProductById('sweet-bobbatlu')!, 1, 16);
    await pickupDetails();
    expect(host.textContent).toContain('Your order contains Bobbatlu (needs 2 days prep time).');
    expect(dateBounds().min).toBe('2026-09-12');
  });
});

describe('checkout payment recovery wiring', () => {
  it('serializes two immediate Pay clicks and saves a reference before sending the charge', async () => {
    const response = deferred<Response>();
    paymentResult = () => {
      expect(readPendingPayment(localStorage)?.sessionId).toBe(firstSession);
      return response.promise;
    };
    await readyToPay();
    const pay = button('Pay $40.00');
    await act(async () => { pay.click(); pay.click(); });
    expect(tokenize).toHaveBeenCalledTimes(1);
    expect(calls('/api/payments/create-payment')).toHaveLength(1);
    expect(calls('/api/payments/verify')).toHaveLength(0);
    expect(host.textContent).toContain('Confirming your payment');
    await act(async () => response.resolve(pending()));
    expect(calls('/api/payments/verify')).toHaveLength(1);
    expect(calls('/api/payments/create-session')).toHaveLength(1);
  });

  it.each([
    ['connection lost', 3],
    ['generic 409', 1],
    ['bad JSON', 1],
  ])('retains the original attempt after %s', async (failure, sends) => {
    paymentResult = async () => {
      if (failure === 'connection lost') throw new Error('Network connection lost');
      if (failure === 'generic 409') return Response.json({ error: 'Invalid session' }, { status: 409 });
      return new Response('not JSON', { status: 200 });
    };
    await readyToPay();
    await click('Pay $40.00');
    // Let the (zero-delay) resends of a dropped request finish.
    await act(() => vi.waitFor(() => expect(calls('/api/payments/create-payment')).toHaveLength(sends)));
    expect(readPendingPayment(localStorage)?.sessionId).toBe(firstSession);
    expect(host.textContent).toContain('Confirming your payment');
    expect(calls('/api/payments/create-session')).toHaveLength(1);
    // Only a dropped connection is resent (twice), always with the same body.
    expect(calls('/api/payments/create-payment')).toHaveLength(sends);
    const firstBody = calls('/api/payments/create-payment')[0][1]!.body;
    for (const [, init] of calls('/api/payments/create-payment')) expect(init!.body).toBe(firstBody);
    paymentResult = async () => pending();
    await click('Check / finish this payment');
    expect(calls('/api/payments/create-payment')).toHaveLength(sends + 1);
    expect(JSON.parse(calls('/api/payments/create-payment')[sends][1]!.body as string))
      .toEqual({ sessionId: firstSession, retry: true });
    expect(calls('/api/payments/create-session')).toHaveLength(1);
  });

  it('resends a Pay request the browser dropped and completes the order without a status screen', async () => {
    let sends = 0;
    paymentResult = async () => {
      if (++sends === 1) throw new TypeError('Load failed');
      return completed();
    };
    await readyToPay();
    await click('Pay $40.00');
    await act(() => vi.waitFor(() => expect(host.textContent).toContain('AJ-1234')));
    expect(tokenize).toHaveBeenCalledTimes(1);
    const bodies = calls('/api/payments/create-payment').map(([, init]) => JSON.parse(String(init!.body)));
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toEqual(bodies[0]);
    expect(bodies[0]).toMatchObject({ sessionId: firstSession });
    expect(bodies[0].sourceId).toBeTruthy();
    expect(host.textContent).toContain('AJ-1234');
    expect(host.textContent).not.toContain('Confirming your payment');
    expect(readPendingPayment(localStorage)).toBeNull();
  });

  it('restores recovery on reload even when the cart is empty', async () => {
    rememberPendingPayment(localStorage, firstSession);
    await render();
    expect(host.textContent).toContain('Confirming your payment');
    expect(host.textContent).not.toContain('No items to checkout');
    expect(calls('/api/payments/verify')).toHaveLength(1);
    expect(calls('/api/payments/create-session')).toHaveLength(0);
    expect(calls('/api/payments/create-payment')).toHaveLength(0);
  });

  it('clears the cart and reference only after the explicit completed order contract', async () => {
    paymentResult = async () => completed();
    await readyToPay();
    await click('Pay $40.00');
    expect(host.textContent).toContain('AJ-1234');
    expect(readPendingPayment(localStorage)).toBeNull();
    expect(useCartStore.getState().items).toHaveLength(0);
    expect(calls('/api/payments/create-payment')).toHaveLength(1);
  });

  it('requires another customer action to create a fresh session after a confirmed decline', async () => {
    paymentResult = async () => Response.json({
      status: 'declined', code: 'PAYMENT_DECLINED', canStartNewSession: true, error: 'Card declined',
    }, { status: 402 });
    await readyToPay();
    await click('Pay $40.00');
    expect(readPendingPayment(localStorage)).toBeNull();
    expect(host.textContent).toContain('Card declined');
    expect(calls('/api/payments/create-session')).toHaveLength(1);
    expect(calls('/api/payments/create-payment')).toHaveLength(1);
    await click('Continue to payment');
    expect(calls('/api/payments/create-session')).toHaveLength(2);
    expect(calls('/api/payments/create-payment')).toHaveLength(1);
  });

  it('keeps the recovery reference when a payment completes after navigating away', async () => {
    const response = deferred<Response>();
    paymentResult = () => response.promise;
    await readyToPay();
    await click('Pay $40.00');
    await unmount();
    await act(async () => response.resolve(completed()));
    expect(readPendingPayment(localStorage)?.sessionId).toBe(firstSession);
    expect(useCartStore.getState().items).toHaveLength(1);
    verifyResult = async () => completed();
    await render();
    expect(host.textContent).toContain('AJ-1234');
    expect(readPendingPayment(localStorage)).toBeNull();
    expect(calls('/api/payments/create-payment')).toHaveLength(1);
  });

  it('does not start a charge when tokenization resolves after checkout unmounts', async () => {
    const token = deferred<{ status: string; token: string }>();
    tokenize.mockReturnValue(token.promise);
    await readyToPay();
    await click('Pay $40.00');
    await unmount();
    await act(async () => token.resolve({ status: 'OK', token: 'LATE_TOKEN' }));
    expect(calls('/api/payments/create-payment')).toHaveLength(0);
    expect(readPendingPayment(localStorage)).toBeNull();
    expect(useCartStore.getState().items).toHaveLength(1);
  });

  it('stops before charging when the recovery reference cannot be saved', async () => {
    await readyToPay();
    const save = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key === PENDING_PAYMENT_KEY) throw new Error('Storage unavailable');
      save.call(this, key, value);
    });
    await click('Pay $40.00');
    expect(calls('/api/payments/create-payment')).toHaveLength(0);
    expect(host.textContent).toContain('No new charge was submitted');
  });

  it('fails closed for unreadable saved recovery state without initializing checkout', async () => {
    localStorage.setItem(PENDING_PAYMENT_KEY, '{bad JSON');
    await render();
    expect(host.textContent).toContain('Payment safety check');
    expect(calls('/api/payments/create-session')).toHaveLength(0);
    expect(calls('/api/payments/create-payment')).toHaveLength(0);
  });
});


describe('nearby delivery pickup switch', () => {
  async function delivery(zip = '75093', state = 'TX') {
    useCartStore.getState().addItem(getProductById('sweet-bobbatlu')!, state === 'TX' ? 1 : 2, 16);
    await render();
    await click('Continue');
    const choice = Array.from(host.querySelectorAll('button')).find(item => item.querySelector('h3')?.textContent === 'Delivery');
    await act(async () => choice!.click());
    await input('input[autocomplete="name"]', 'Nearby Test');
    await input('input[type="tel"]', '2145550100');
    await input('input[type="email"]', 'nearby@example.com');
    await input('input[placeholder="Street address"]', '123 Test Street');
    const city = Array.from(host.querySelectorAll('input')).find(field => field.parentElement?.querySelector('label')?.textContent === 'City')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(city, 'Test City');
      city.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await input('#delivery-state', state);
    await input('#delivery-zip', zip);
    expect(button('Continue to payment').disabled).toBe(false);
    expect(host.textContent).toContain('Step 3');
  }

  it('accepts a +1 autofilled delivery phone and still blocks invalid numbers', async () => {
    await delivery();
    for (const phone of ['214555', '1214555010', '1234567890123456']) {
      await input('#delivery-phone', phone);
      expect(host.querySelector<HTMLInputElement>('#delivery-phone')?.value).toBe(phone);
      expect(button('Continue to payment').disabled).toBe(true);
    }
    expect(host.querySelector('#delivery-phone-error')?.textContent).toBe('Enter a 10-digit US phone number');
    expect(calls('/api/payments/create-session')).toHaveLength(0);
    await input('#delivery-phone', '+1 (214) 555-0100');
    expect(host.querySelector<HTMLInputElement>('#delivery-phone')?.value).toBe('12145550100');
    expect(host.querySelector('#delivery-phone-error')).toBeNull();
    expect(button('Continue to payment').disabled).toBe(false);
    await click('Continue to payment');
    expect(JSON.parse(String(calls('/api/payments/create-session')[0][1]?.body)).phone).toBe('2145550100');
  });

  it('preserves contacts/address, permits any pickup point, and creates a new pickup session', async () => {
    await delivery();
    expect(host.textContent).toContain('estimated 1 business day after dispatch');
    expect(host.textContent).not.toContain('After 1:30 PM, pickup starts tomorrow');
    expect(host.textContent).toContain('Plano pickup point is closest');
    expect(host.textContent).toContain('Save $5.99 with free pickup');
    expect(calls('/api/payments/create-session')).toHaveLength(0);
    await click('Continue to payment');
    expect(host.textContent).toContain('Step 4');
    expect(host.textContent).not.toContain('After 1:30 PM, pickup starts tomorrow');
    expect(host.textContent).not.toContain('Pick up for free →');
    await click('Back');
    await click('Pick up for free →');
    expect(host.textContent).toContain('Step 3');
    expect(host.textContent).toContain('Free pickup · Order total: $48.00');
    expect(host.querySelector<HTMLInputElement>('input[autocomplete="name"]')?.value).toBe('Nearby Test');
    expect(host.querySelector<HTMLInputElement>('input[type="tel"]')?.value).toBe('2145550100');
    expect(host.querySelector<HTMLInputElement>('input[type="email"]')?.value).toBe('nearby@example.com');
    const options = Array.from(host.querySelectorAll('select option'));
    expect(options).toHaveLength(4);
    expect(options.map((option) => option.textContent).join(' ')).not.toContain('Biryanify - Irving');
    expect(options[1].textContent).toContain('Plano');
    expect(options[1].textContent).toContain('Closest to your ZIP');
    await input('select', 'irving-ravibabu');
    // Bobbatlu: today and tomorrow are greyed out.
    await pickDate('2026-09-12');
    await click('Continue to payment');
    const requests = calls('/api/payments/create-session');
    expect(requests).toHaveLength(2);
    expect(JSON.parse(String(requests[1][1]?.body)).fulfillment).toMatchObject({ type: 'pickup', locationId: 'irving-ravibabu', customerName: 'Nearby Test' });
    expect(host.textContent).toContain('After 1:30 PM, pickup starts tomorrow');
    expect(host.textContent).not.toContain('Pick up for free →');
    await click('Back');
    await click('Back');
    const choice = Array.from(host.querySelectorAll('button')).find(item => item.querySelector('h3')?.textContent === 'Delivery');
    await act(async () => choice!.click());
    expect(host.querySelector<HTMLInputElement>('input[placeholder="Street address"]')?.value).toBe('123 Test Street');
    expect(host.querySelector<HTMLInputElement>('#delivery-zip')?.value).toBe('75093');
  });

  it('shows Texas mixed-order tax separately and removes shipping tax on pickup', async () => {
    useCartStore.getState().addItem(getProductById('pickle-gongura-chicken')!, 1);
    await delivery();
    expect(host.textContent).toContain('Sales Tax (8.25%)');
    expect(host.textContent).toContain('$2.06');
    expect(host.textContent).toContain('$75.05');
    await click('Pick up for free →');
    expect(host.textContent).toContain('Free pickup · Order total: $68.57');
  });

  it.each([['77002', 'TX'], ['97201', 'OR'], ['99999', 'TX']])('does not offer a pickup switch for %s %s', async (zip, state) => {
    await delivery(zip, state);
    expect(host.textContent).not.toContain('Pick up for free →');
    expect(host.textContent).not.toContain('After 1:30 PM, pickup starts tomorrow');
    if (state === 'OR') expect(host.textContent).not.toContain('1 business day');
    await click('Continue to payment');
    expect(host.textContent).toContain('Step 4');
    expect(host.textContent).not.toContain('Pick up for free →');
  });
});


describe.each(['sweet-bobbatlu', 'sweet-kova-bobbatlu'])('%s pickup preparation', productId => {
  it.each([0, 15, 16, 100])('requires 2 days notice for pickup even with %s available pieces', async stock => {
    bobbatluStock = stock;
    kovaBobbatluStock = stock;
    useCartStore.getState().addItem(getProductById(productId)!, 1, 16);
    await render();
    await click('Continue');
    const pickup = Array.from(host.querySelectorAll('button')).find(item => item.querySelector('h3')?.textContent === 'Pickup');
    await act(async () => pickup!.click());
    expect(dateBounds().min).toBe('2026-09-12');
    expect(host.textContent).toContain(`Your order contains ${getProductById(productId)!.name} (needs 2 days prep time). Please select the day after tomorrow or a later date for pickup.`);
  });
});

it.each([[1,'6.99','2.14','28.13'],[2,'6.99','3.71','48.70'],[3,'6.99','5.28','69.27']])(
  'displays the correct shipping and tax for %s pickle jars',async(quantity,shipping,tax,total)=>{
    useCartStore.getState().addItem(getProductById('pickle-gongura-chicken')!,Number(quantity));
    await render();await click('Continue');
    const choice=Array.from(host.querySelectorAll('button')).find(item=>item.querySelector('h3')?.textContent==='Delivery');
    await act(async()=>choice!.click());
    await input('#delivery-state','TX');
    await input('#delivery-zip','75093');
    expect(host.textContent).toContain(`Save $${shipping} with free pickup`);
    expect(host.textContent).toContain(`$${tax}`);
    expect(host.textContent).toContain(`$${total}`);
  });

describe('nationwide pickle-only delivery', () => {
  it('shows $3.99 Texas shipping from $100 and no operational fee', async () => {
    useCartStore.getState().addItem(getProductById('sweet-malpuri')!, 3, 15);
    await enterDeliveryDetails('TX');
    expect(host.textContent).toContain('$3.99 shipping on orders of $100.00+');
    expect(host.textContent).not.toContain('Operational fee');
    expect(host.textContent).toContain('$123.99');
    await enterDeliveryDetails('GA');
    expect(host.textContent).not.toContain('Operational fee');
    // Malpuri only to a nearby state: $9.99 from $60 (owner, 2026-11-03).
    expect(host.textContent).toContain('Express shipping (2-day ETA)$9.99');
  });

  async function enterDeliveryDetails(state: string) {
    await render();
    await click('Continue');
    const choice = Array.from(host.querySelectorAll('button'))
      .find(item => item.querySelector('h3')?.textContent === 'Delivery');
    await act(async () => choice!.click());
    await input('input[autocomplete="name"]', 'Pickle Shipping Test');
    await input('input[type="tel"]', '2145550100');
    await input('input[type="email"]', 'pickle-shipping@example.com');
    await input('input[placeholder="Street address"]', '123 Test Street');
    const city = Array.from(host.querySelectorAll('input'))
      .find(field => field.parentElement?.querySelector('label')?.textContent === 'City')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(city, 'Test City');
      city.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await input('#delivery-state', state);
    await input('#delivery-zip', state === 'AZ' ? '85004' : '73102');
  }

  it.each([
    ['AZ', 1, '6.99', '1.57', '27.56'],
    ['AZ', 2, '6.99', '3.14', '48.13'],
    ['AZ', 3, '6.99', '4.70', '68.69'],
    ['OK', 3, '6.99', '4.70', '68.69'],
  ] as const)('allows %s delivery of %s jars below $80', async (state, quantity, shipping, tax, total) => {
    useCartStore.getState().addItem(getProductById('pickle-gongura-chicken')!, quantity);
    await enterDeliveryDetails(state);
    expect(host.textContent).not.toContain('A minimum product subtotal');
    expect(host.textContent).toContain('Express shipping');
    expect(host.textContent).not.toContain('Standard shipping');
    expect(host.textContent).not.toContain('UPS 2nd Day Air');
    expect(host.textContent).not.toContain('within 2 business days');
    expect(host.textContent).toContain(`$${shipping}`);
    expect(host.textContent).toContain(`$${tax}`);
    expect(host.textContent).toContain(`$${total}`);
    expect(button('Continue to payment').disabled).toBe(false);
    await click('Continue to payment');
    expect(host.textContent).toContain('Step 4');
    expect(host.textContent).toContain('Express shipping');
    expect(host.textContent).not.toContain('Standard shipping');
    expect(host.textContent).not.toContain('UPS 2nd Day Air');
    expect(calls('/api/payments/create-session')).toHaveLength(1);
    expect(JSON.parse(String(calls('/api/payments/create-session')[0][1]?.body))).toMatchObject({
      fulfillment: { type: 'delivery', state },
      items: [{ productId: 'pickle-gongura-chicken', quantity }],
    });
  });

  it('ships one 10:10 box alone to a far state at the combo rate (it meets the $60 minimum)', async () => {
    useCartStore.getState().addItem(getProductById('sweet-assorted-box')!, 1, 20);
    await enterDeliveryDetails('AZ');
    expect(host.textContent).not.toContain('A minimum product subtotal');
    expect(host.textContent).toContain('$10.99');
    expect(host.textContent).toContain('$70.99');
    expect(host.textContent).toContain('Express shipping');
    expect(host.textContent).not.toContain('Standard shipping');
    expect(button('Continue to payment').disabled).toBe(false);
  });

  it('keeps the far-state minimum when the Assorted Box is mixed with Malai Khaja', async () => {
    useCartStore.getState().addItem(getProductById('sweet-assorted-box')!, 1, 20);
    useCartStore.getState().addItem(getProductById('sweet-malai-khaja')!, 1, 15);
    await enterDeliveryDetails('AZ');
    expect(host.textContent).toContain('UPS 2nd Day Air');
    expect(host.textContent).toContain('$11.99');
    expect(button('Continue to payment').disabled).toBe(false);
  });

  it("treats Florida as nearby: no minimum and the group's mix rate for Malpuri only", async () => {
    useCartStore.getState().addItem(getProductById('sweet-malpuri')!, 1, 15);
    await enterDeliveryDetails('FL');
    expect(host.textContent).not.toContain('A minimum product subtotal');
    expect(host.textContent).toContain('$49.99');
    expect(host.textContent).toContain('Express shipping (2-day ETA)$9.99');
    expect(host.textContent).toContain(EXPRESS_SWEETS_NOTE);
    expect(host.textContent).not.toContain('UPS 2nd Day Air');
    expect(button('Continue to payment').disabled).toBe(false);
    await click('Continue to payment');
    expect(host.textContent).toContain('Step 4');
    expect(host.textContent).toContain('Express shipping (2-day ETA)');
    expect(host.textContent).toContain(EXPRESS_SWEETS_NOTE);
  });

  it.each([
    ['TX', '$5.99', '$53.99', 'Shipping (estimated 1 business day after dispatch)'],
    ['OK', '$7.99', '$55.99', 'Express shipping'],
  ])('ships the Mini Combo Pack to %s for %s', async (state, shipping, total, label) => {
    useCartStore.getState().addItem(getProductById('gift-box-mini-combo')!, 1, undefined, 'Assorted: 8 Malpuri + 8 Malai Khaja');
    await enterDeliveryDetails(state);
    expect(host.textContent).toContain(`${label}${shipping}`);
    expect(host.textContent).toContain(total);
    expect(button('Continue to payment').disabled).toBe(false);
  });

  it('ships two Mini Combo Packs to a far state at the combo rate', async () => {
    useCartStore.getState().addItem(getProductById('gift-box-mini-combo')!, 2, undefined, 'Assorted: 8 Malpuri + 8 Malai Khaja');
    await enterDeliveryDetails('AZ');
    expect(host.textContent).toContain('Express shipping$10.99');
    expect(host.textContent).toContain('$106.99');
    expect(button('Continue to payment').disabled).toBe(false);
  });

  it('refuses the Mini Combo Pack and mixed carts in a box-only group, but ships the 10:10 box there', async () => {
    useCartStore.getState().addItem(getProductById('gift-box-mini-combo')!, 2, undefined, 'Assorted: 8 Malpuri + 8 Malai Khaja');
    await enterDeliveryDetails('WY');
    expect(host.textContent).toContain('Delivery to this state is for orders of only the 10:10 Assorted Box or pickles.');
    expect(button('Continue to payment').disabled).toBe(true);
    expect(host.textContent).not.toContain('$12.99');
    await unmount();
    useCartStore.getState().clearCart();
    useCartStore.getState().addItem(getProductById('sweet-assorted-box')!, 1, 20);
    await enterDeliveryDetails('WY');
    expect(host.textContent).toContain('Express shipping$12.99');
    expect(button('Continue to payment').disabled).toBe(false);
  });

  it('does not offer the Taste Pack where the 10:10 box cannot be delivered', async () => {
    useCartStore.getState().addItem(getProductById('sweet-assorted-box')!, 1, 20);
    await enterDeliveryDetails('ME');
    expect(host.textContent).toContain("Sorry, we don't deliver to this state yet.");
    expect(host.textContent).not.toContain('Ships together with your 10:10 box.');
    await input('#delivery-state', 'GA');
    expect(host.textContent).toContain('Ships together with your 10:10 box.');
  });

  it("tells shoppers in a state with no group that it isn't delivered yet", async () => {
    useCartStore.getState().addItem(getProductById('sweet-malpuri')!, 2, 15);
    await enterDeliveryDetails('ME');
    expect(host.textContent).toContain("Sorry, we don't deliver to this state yet.");
    expect(button('Continue to payment').disabled).toBe(true);
    expect(host.textContent).not.toContain('Free');
  });

  it('applies the pickup-only rule to a $30 box saved in a cart before the rule existed', async () => {
    const saved = { ...getProductById('gift-box-sweet-memories')!, pickupOnly: undefined };
    useCartStore.getState().addItem(saved, 1, undefined, '12 pcs Guntur Malpuri');
    await render();
    await click('Continue');
    const choice = Array.from(host.querySelectorAll('button')).find(item => item.querySelector('h3')?.textContent === 'Delivery')!;
    expect(choice.disabled).toBe(true);
    expect(choice.textContent).toContain('is pickup only');
  });

  it('keeps the $30 box pickup only: Delivery is disabled and explains why', async () => {
    useCartStore.getState().addItem(getProductById('gift-box-sweet-memories')!, 1, undefined, '12 pcs Guntur Malpuri');
    useCartStore.getState().addItem(getProductById('sweet-malpuri')!, 1, 15);
    await render();
    await click('Continue');
    const choice = Array.from(host.querySelectorAll('button')).find(item => item.querySelector('h3')?.textContent === 'Delivery')!;
    expect(choice.disabled).toBe(true);
    expect(choice.textContent).toContain('Sweet Memories Gift Box (Texas Limited Edition) is pickup only');
    await act(async () => choice.click());
    expect(host.textContent).not.toContain('Delivery details');
    const pickupChoice = Array.from(host.querySelectorAll('button')).find(item => item.querySelector('h3')?.textContent === 'Pickup')!;
    expect(pickupChoice.disabled).toBe(false);
  });

  it('needs the $60 far-state minimum for a Malai Khaja-only cart (no special rate any more)', async () => {
    useCartStore.getState().addItem(getProductById('sweet-malai-khaja')!, 1, 15);
    await enterDeliveryDetails('AZ');
    expect(host.textContent).toContain('A minimum product subtotal of $60.00');
    expect(host.textContent).toContain('Add $20.00 more');
    expect(button('Continue to payment').disabled).toBe(true);
  });

  it('retains the far-state minimum when sweets are included', async () => {
    useCartStore.getState().addItem(getProductById('pickle-gongura-chicken')!, 1);
    useCartStore.getState().addItem(getProductById('sweet-malpuri')!, 1, 15);
    await enterDeliveryDetails('AZ');
    expect(host.textContent).toContain('A minimum product subtotal of $60.00');
    expect(host.textContent).toContain('Add $1.00 more');
    expect(button('Continue to payment').disabled).toBe(true);
    await click('Continue to payment');
    expect(calls('/api/payments/create-session')).toHaveLength(0);
    expect(tokenize).not.toHaveBeenCalled();
  });

  it.each([
    ['Texas sweets', 'TX', 'sweet-malpuri', 16],
    ['nearby sweets', 'GA', 'sweet-malpuri', 16],
    ['far sweets', 'AZ', 'sweet-malpuri', 25],
    ['far Malai Khaja only', 'AZ', 'sweet-malai-khaja', 16],
  ] as const)('shows the ghee / no-preservatives note on every delivery order with sweets (%s), through to payment', async (_label, state, productId, tier) => {
    useCartStore.getState().addItem(getProductById(productId)!, 1, tier);
    await enterDeliveryDetails(state);
    expect(host.textContent).toContain(EXPRESS_SWEETS_NOTE);
    await click('Continue to payment');
    expect(host.textContent).toContain(EXPRESS_SWEETS_NOTE);
  });

  it.each(['TX', 'GA', 'OR'])('never shows the sweets note on a pickles-only order to %s, through to payment', async (state) => {
    useCartStore.getState().addItem(getProductById('pickle-chicken')!, 2);
    await enterDeliveryDetails(state);
    expect(host.textContent).not.toContain(EXPRESS_SWEETS_NOTE);
    await click('Continue to payment');
    expect(host.textContent).not.toContain(EXPRESS_SWEETS_NOTE);
  });

  it('keeps the note when pickles are mixed with sweets', async () => {
    useCartStore.getState().addItem(getProductById('pickle-chicken')!, 1);
    useCartStore.getState().addItem(getProductById('sweet-malpuri')!, 1, 15);
    await enterDeliveryDetails('TX');
    expect(host.textContent).toContain(EXPRESS_SWEETS_NOTE);
  });

  it('keeps the Texas shipping estimate for pickle-only orders', async () => {
    useCartStore.getState().addItem(getProductById('pickle-chicken')!, 1);
    await enterDeliveryDetails('TX');
    expect(host.textContent).toContain('Shipping (estimated 1 business day after dispatch)');
    expect(host.textContent).not.toContain(EXPRESS_SWEETS_NOTE);
    await click('Continue to payment');
    expect(host.textContent).toContain('Shipping (estimated 1 business day after dispatch)');
  });

  it.each([false, true])('retains UPS shipping when sweets are included (mixed: %s)', async mixed => {
    useCartStore.getState().addItem(getProductById('sweet-malpuri')!, 2, 15);
    if (mixed) useCartStore.getState().addItem(getProductById('pickle-chicken')!, 1);
    await enterDeliveryDetails('AZ');
    expect(host.textContent).toContain('UPS 2nd Day Air');
    expect(host.textContent).not.toContain('Standard shipping');
    expect(host.textContent).toContain('$11.99');
    expect(host.textContent).toContain(EXPRESS_SWEETS_NOTE);
    await click('Continue to payment');
    expect(host.textContent).toContain('Step 4');
    expect(host.textContent).toContain('UPS 2nd Day Air');
    expect(host.textContent).not.toContain('Standard shipping');
  });
});


describe('6-piece Bobbatlu Taste Pack offer on pickup', () => {
  const offer = () => host.querySelector('[data-testid="pickup-taste-pack-offer"]');

  it('appears for a next-day pickup chosen before 6:30 PM and adds 6 pcs for $20', async () => {
    // Thursday Sep 10, 12 PM Dallas.
    await pickupDetails();
    expect(offer()).toBeNull(); // no date yet
    await pickDate('2026-09-10'); // today
    expect(offer()).toBeNull();
    await pickDate('2026-09-12'); // day after tomorrow
    expect(offer()?.textContent).toContain('Add a Delicious Bobbatlu Taste Pack (6 pcs) $20.00 →');
    await pickDate('2026-09-11'); // tomorrow, before 6:30 PM
    expect(offer()?.textContent).toContain('Add a Delicious Bobbatlu Taste Pack (6 pcs) $20.00 →');
    await act(async () => offer()!.querySelector('button')!.click());
    expect(useCartStore.getState().items.map(({ productId, selectedTier, lineTotal }) => [productId, selectedTier, lineTotal]))
      .toEqual([['sweet-malpuri', 16, 40], ['sweet-bobbatlu-pickup-taste-pack', 6, 20]]);
    expect(offer()).toBeNull();
    // The prep banner is only for Bobbatlu the customer chose; the calendar keeps the pack's 1-day notice.
    expect(host.textContent).not.toContain('prep time');
    expect(dateBounds().min).toBe('2026-09-11');
    expect(button('Continue to payment').disabled).toBe(false);
    await click('Continue to payment');
    const submitted = JSON.parse(String(calls('/api/payments/create-session')[0][1]?.body));
    expect(submitted.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ productId: 'sweet-bobbatlu-pickup-taste-pack', quantity: 1, selectedTier: 6 }),
    ]));
    expect(submitted.fulfillment.date).toBe('2026-09-11');
  });

  it('is not offered for a next-day pickup after 6:30 PM, only 2+ days out', async () => {
    vi.setSystemTime(new Date('2026-09-10T23:30:00.001Z')); // 6:30 PM Dallas, just past
    await pickupDetails();
    await pickDate('2026-09-11'); // tomorrow
    expect(offer()).toBeNull();
    await pickDate('2026-09-12');
    expect(offer()?.textContent).toContain('Bobbatlu Taste Pack (6 pcs)');
    await act(async () => offer()!.querySelector('button')!.click());
    expect(dateBounds().min).toBe('2026-09-12');
  });

  it('asks for a later date when the pack was added for tomorrow and 6:30 PM passes', async () => {
    vi.setSystemTime(new Date('2026-09-10T23:00:00Z')); // 6 PM Dallas
    await pickupDetails();
    await pickDate('2026-09-11');
    await act(async () => offer()!.querySelector('button')!.click());
    expect(host.textContent).not.toContain('by 6:30 PM');
    vi.setSystemTime(new Date('2026-09-10T23:31:00Z'));
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(host.textContent).toContain('The Bobbatlu Taste Pack can be picked up tomorrow only when ordered by 6:30 PM Central.');
    expect(dateBounds().min).toBe('2026-09-12');
  });

  it('is not offered with the delivery Taste Pack already in the cart', async () => {
    useCartStore.getState().addItem(getProductById('sweet-assorted-box')!, 1, 20);
    useCartStore.getState().addItem(getProductById('sweet-bobbatlu-taste-pack')!, 1, 8);
    await pickupDetails();
    await pickDate('2026-09-12');
    expect(offer()).toBeNull();
  });
});

describe('promo codes and the Taste Pack offer in checkout', () => {
  async function apply(code = 'bonus') {
    await render();
    await input('input[placeholder="Enter code"]', code);
    await click('Apply');
  }
  async function delivery(state = 'TX') {
    await click('Continue');
    const choice = Array.from(host.querySelectorAll('button')).find(item => item.querySelector('h3')?.textContent === 'Delivery');
    await act(async () => choice!.click());
    await input('#delivery-state', state);
  }
  async function returnToCart() {
    await click('Back');
    await click('Back');
    expect(host.textContent).toContain('Step 1');
  }
  const tastePackLine = () => Array.from(host.querySelectorAll('div')).find(d => /Taste Pack/.test(d.textContent ?? '') && d.querySelector('button')?.textContent === 'Add');

  it('applies a free-piece coupon and still charges shipping, with no operational fee', async () => {
    useCartStore.getState().addItem(getProductById('sweet-malpuri')!, 1, 15);
    await apply();
    expect(host.textContent).toContain('BONUS: 3 complimentary Malpuri pcs');
    await delivery();
    expect(host.textContent).toContain('$5.99');
    expect(host.textContent).toContain('$45.99');
    expect(host.textContent).not.toContain('Operational fee');
    expect(host.textContent).not.toContain('free shipping');
  });

  it('shows the refusal for an old free-shipping code without applying it', async () => {
    couponResult = async () => Response.json({ error: "That promo code isn't valid." }, { status: 400 });
    useCartStore.getState().addItem(getProductById('sweet-malpuri')!, 2, 15);
    await apply('ANU2026');
    expect(host.textContent).toContain("That promo code isn't valid.");
    expect(host.textContent).not.toContain('Remove promo code');
    await delivery();
    expect(host.textContent).toContain('$5.99');
  });

  it('sends a free-piece coupon with a pickup order too', async () => {
    useCartStore.getState().addItem(getProductById('sweet-malpuri')!, 2, 15);
    await apply();
    await click('Continue');
    const choice = Array.from(host.querySelectorAll('button')).find(item => item.querySelector('h3')?.textContent === 'Pickup');
    await act(async () => choice!.click());
    await input('select', 'plano-biryanify');
    await pickDate('2026-09-11');
    await input('input[autocomplete="name"]', 'Checkout Test');
    await input('input[type="tel"]', '2145550100');
    await input('input[type="email"]', 'checkout@example.com');
    await click('Continue to payment');
    expect(JSON.parse(String(calls('/api/payments/create-session')[0][1]?.body)).couponCode).toBe('BONUS');
  });

  it.each([
    ['Texas', 'TX', '$5.99', 'Shipping (estimated 1 business day after dispatch)'],
    ['a nearby state', 'OK', '$7.99', 'Express shipping'],
    ['a far state', 'AZ', '$10.99', 'Express shipping', '$12.99'],
  ])('offers the Taste Pack with the 10:10 box in %s, at the combo rate before and after', async (_zone, state, rate, label, after = rate) => {
    useCartStore.getState().addItem(getProductById('sweet-assorted-box')!, 1, 20);
    await render();
    expect(tastePackLine()).toBeUndefined(); // no state chosen yet
    await delivery(state);
    expect(tastePackLine()?.textContent).toContain('Ships together with your 10:10 box. Add a Bobbatlu Taste Pack (8 pcs) $24.00 →');
    expect(host.textContent).toContain(`${label}${rate}`);
    await act(async () => tastePackLine()!.querySelector('button')!.click());
    expect(useCartStore.getState().items.map(i => [i.productId, i.selectedTier, i.lineTotal]))
      .toEqual([['sweet-assorted-box', 20, 60], ['sweet-bobbatlu-taste-pack', 8, 24]]);
    expect(tastePackLine()).toBeUndefined();
    const summary = Array.from(host.querySelectorAll('.card')).find(c => c.textContent?.startsWith('Subtotal'))!.textContent;
    expect(summary).toContain('$84.00');
    // The far group's Taste Pack extra is folded into the fee, never its own line.
    expect(summary).toContain(`${label}${after}`);
    expect(summary).not.toContain('Taste Pack extra');
    // The cart line adds the tier once, like every other sweet.
    await returnToCart();
    expect(host.textContent).toContain('Bobbatlu Taste Pack (8 pcs) × 1');
    expect(host.textContent).not.toContain('(8 pcs) (8 pcs)');
  });

  it('keeps offering the Taste Pack when a free-piece coupon is applied', async () => {
    useCartStore.getState().addItem(getProductById('sweet-assorted-box')!, 1, 20);
    await apply();
    await delivery('GA');
    expect(tastePackLine()?.textContent).toContain('Ships together with your 10:10 box.');
  });

  it.each([
    ['Malpuri', 'sweet-malpuri', 15],
    ['the 8:8 Bobbatlu box', 'sweet-assorted-bobbatlu-box', 16],
  ])('does not offer the Taste Pack without the 10:10 box (%s)', async (_name, productId, tier) => {
    useCartStore.getState().addItem(getProductById(productId)!, 1, tier);
    await render();
    await delivery('GA');
    expect(tastePackLine()).toBeUndefined();
  });

  it('hides retained delivery charges after switching to pickup and returning to cart', async () => {
    useCartStore.getState().addItem(getProductById('sweet-malpuri')!, 2, 15);
    await render();
    await delivery();
    expect(host.textContent).toContain('$5.99');
    await click('Back');
    const pickup = Array.from(host.querySelectorAll('button')).find(item => item.querySelector('h3')?.textContent === 'Pickup');
    await act(async () => pickup!.click());
    await returnToCart();
    expect(host.textContent).not.toContain('$5.99');
    expect(host.textContent).toContain('$80.00');
  });

  it('labels retained shipping as an estimate when returning before choosing a state', async () => {
    useCartStore.getState().addItem(getProductById('sweet-malpuri')!, 2, 15);
    await render();
    expect(host.textContent).not.toContain('Shipping estimate');
    await click('Continue');
    const choice = Array.from(host.querySelectorAll('button')).find(item => item.querySelector('h3')?.textContent === 'Delivery');
    await act(async () => choice!.click());
    await returnToCart();
    expect(host.textContent).toContain('Shipping estimate (select a state to confirm)—');
    expect(host.textContent).not.toContain('Free');
  });
});


