import { readFileSync } from 'node:fs';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { createTestD1 } from '@/lib/test-utils/d1';

const { queue } = vi.hoisted(() => ({ queue: { send: vi.fn(async () => undefined) } }));
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: () => ({ env: { EMAIL_QUEUE: queue } }) }));

import { createOrderFromSession, mapSessionRow, type PaymentSessionRow } from '@/lib/order-service';
import { recoverPendingEmailOutbox } from '@/lib/email-outbox';
import type { Queue } from '@cloudflare/workers-types';
import type { EmailQueueMessage } from '@/lib/email-outbox';
import { buildTaxSnapshot } from '@/lib/tax-records';
import { getProductById } from '@/data/products';
import type { CouponBenefit } from '@/lib/coupons';
import type { CartItem } from '@/types';

const schema = readFileSync(new URL('./d1-schema.sql', import.meta.url), 'utf8');
const migration = readFileSync(new URL('./migrations/008-order-finalization.sql', import.meta.url), 'utf8');
const emailQueue = queue as unknown as Queue<EmailQueueMessage>;

function setup(overrides: Partial<PaymentSessionRow> = {}) {
  const database = createTestD1();
  database.sqlite.exec(schema);
  const session: PaymentSessionRow = {
    id: 'session-test', order_id: null, customer_name: 'Test Customer', phone_number: '2145550100',
    email: 'buyer@example.invalid',
    cart_data: [{ productId: 'pickle-chicken', product: { name: '<b>forged name</b>' }, quantity: 2, lineTotal: 36 }],
    fulfillment_data: { type: 'pickup', date: '2026-09-10', locationId: 'plano-biryanify' },
    total_amount: 36, tax: 0, shipping: 0, coupon_code: 'TESTBONUS', ...overrides,
  };
  database.sqlite.prepare(
    `INSERT INTO payment_sessions (id, customer_name, phone_number, email, cart_data, fulfillment_data,
      total_amount, tax, shipping, coupon_code, payment_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'processing')`
  ).run(session.id, session.customer_name, session.phone_number, session.email,
    JSON.stringify(session.cart_data), JSON.stringify(session.fulfillment_data),
    session.total_amount, session.tax, session.shipping, session.coupon_code);
  database.sqlite.exec("INSERT INTO influencer_coupons (code,influencer_name,bonus_item,bonus_qty) VALUES ('TESTBONUS','Test','Malai Khaja',2)");
  return { ...database, session };
}

function count(sqlite: ReturnType<typeof createTestD1>['sqlite'], table: string) {
  return Number(sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n);
}

describe('atomic order finalization using real SQLite transactions', () => {
  beforeEach(() => {
    queue.send.mockReset();
    queue.send.mockResolvedValue(undefined);
    vi.stubEnv('ORDER_CONFIRMATION_BCC_EMAIL', 'business@example.invalid');
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it('commits canonical items, stock, coupon, session link and one email intent together', async () => {
    const { db, sqlite, session } = setup();
    const result = await createOrderFromSession(db, session, 'PAY-TEST');
    expect(result.duplicate).toBe(false);
    for (const table of ['orders', 'order_finalizations', 'email_outbox']) expect(count(sqlite, table)).toBe(1);
    expect(count(sqlite, 'order_items')).toBe(2);
    expect(sqlite.prepare("SELECT product_name FROM order_items WHERE line_total > 0").get()?.product_name).toBe('Chicken Pickle');
    expect(sqlite.prepare("SELECT stock_count FROM inventory WHERE product_id='pickle-chicken'").get()?.stock_count).toBe(18);
    expect(sqlite.prepare('SELECT times_used FROM influencer_coupons').get()?.times_used).toBe(1);
    expect(sqlite.prepare('SELECT order_id, payment_status FROM payment_sessions').get()).toMatchObject({ order_id: result.orderId, payment_status: 'completed' });
    const outbox = sqlite.prepare('SELECT dedupe_key, html, status FROM email_outbox').get();
    expect(outbox).toMatchObject({ dedupe_key: `order-confirmation:${result.orderNumber}`, status: 'pending' });
    expect(outbox?.html).toContain('Chicken Pickle');
    expect(outbox?.html).not.toContain('forged name');
    expect(queue.send).toHaveBeenCalledOnce();
    sqlite.close();
  });

  it.each([
    /INSERT INTO order_items/,
    /UPDATE inventory/,
    /UPDATE payment_sessions SET/,
    /INSERT INTO email_outbox/,
  ])('rolls back every dependent write on %s failure and a replay succeeds once', async (failOnSql) => {
    const { db, sqlite, session, faults } = setup();
    faults.failOnSql = failOnSql;
    faults.failuresRemaining = 1;
    await expect(createOrderFromSession(db, session, 'PAY-TEST')).rejects.toThrow('Injected');
    for (const table of ['orders', 'order_items', 'order_finalizations', 'email_outbox']) expect(count(sqlite, table)).toBe(0);
    expect(sqlite.prepare("SELECT stock_count FROM inventory WHERE product_id='pickle-chicken'").get()?.stock_count).toBe(20);
    expect(sqlite.prepare('SELECT times_used FROM influencer_coupons').get()?.times_used).toBe(0);
    expect(sqlite.prepare('SELECT order_id, payment_status FROM payment_sessions').get()).toMatchObject({ order_id: null, payment_status: 'processing' });
    expect(queue.send).not.toHaveBeenCalled();
    const first = await createOrderFromSession(db, session, 'PAY-TEST');
    const repeat = await createOrderFromSession(db, session, 'PAY-TEST');
    expect(repeat).toEqual({ ...first, duplicate: true });
    expect(count(sqlite, 'orders')).toBe(1);
    expect(count(sqlite, 'email_outbox')).toBe(1);
    expect(sqlite.prepare('SELECT times_used FROM influencer_coupons').get()?.times_used).toBe(1);
    expect(queue.send).toHaveBeenCalledOnce();
    sqlite.close();
  });

  it('resolves racing calls to the winning receipt without duplicate stock/coupon/email effects', async () => {
    const { db, sqlite, session } = setup();
    const results = await Promise.all([
      createOrderFromSession(db, session, 'PAY-TEST'),
      createOrderFromSession(db, session, 'PAY-TEST'),
      createOrderFromSession(db, session, 'PAY-TEST'),
    ]);
    expect(new Set(results.map((r) => r.orderId)).size).toBe(1);
    expect(new Set(results.map((r) => r.orderNumber)).size).toBe(1);
    expect(results.filter((r) => !r.duplicate)).toHaveLength(1);
    expect(count(sqlite, 'orders')).toBe(1);
    expect(count(sqlite, 'order_items')).toBe(2);
    expect(count(sqlite, 'email_outbox')).toBe(1);
    expect(sqlite.prepare("SELECT stock_count FROM inventory WHERE product_id='pickle-chicken'").get()?.stock_count).toBe(18);
    expect(sqlite.prepare('SELECT times_used FROM influencer_coupons').get()?.times_used).toBe(1);
    expect(queue.send).toHaveBeenCalledOnce();
    sqlite.close();
  });

  it.each([100, 20, 0])('deducts Bobbatlu pieces once and allows made-to-order at %s stock', async stock => {
    const { db, sqlite, session } = setup({
      cart_data: [
        { productId: 'sweet-bobbatlu', quantity: 2, selectedTier: 16, lineTotal: 96 },
        { productId: 'sweet-bobbatlu', quantity: 1, selectedTier: 25, lineTotal: 75 },
      ], total_amount: 171,
    });
    sqlite.prepare("UPDATE inventory SET stock_count=? WHERE product_id='sweet-bobbatlu'").run(stock);
    await createOrderFromSession(db, session, 'PAY-BOBBATLU');
    await createOrderFromSession(db, session, 'PAY-BOBBATLU');
    expect(sqlite.prepare("SELECT stock_count FROM inventory WHERE product_id='sweet-bobbatlu'").get()?.stock_count)
      .toBe(Math.max(0, stock - 57));
    expect(count(sqlite, 'orders')).toBe(1);
    expect(count(sqlite, 'order_items')).toBe(3); // Includes the existing coupon bonus.
    sqlite.close();
  });

  it.each([100, 20, 0])('deducts Kova Bobbatlu pieces independently once at %s stock', async stock => {
    const { db, sqlite, session } = setup({
      cart_data: [
        { productId: 'sweet-kova-bobbatlu', quantity: 2, selectedTier: 16, lineTotal: 96 },
        { productId: 'sweet-kova-bobbatlu', quantity: 1, selectedTier: 25, lineTotal: 75 },
        { productId: 'sweet-bobbatlu', quantity: 1, selectedTier: 16, lineTotal: 48 },
      ], total_amount: 219,
    });
    sqlite.prepare("UPDATE inventory SET stock_count=? WHERE product_id='sweet-kova-bobbatlu'").run(stock);
    sqlite.prepare("UPDATE inventory SET stock_count=80 WHERE product_id='sweet-bobbatlu'").run();
    await createOrderFromSession(db, session, 'PAY-KOVA-BOBBATLU');
    await createOrderFromSession(db, session, 'PAY-KOVA-BOBBATLU');
    expect(sqlite.prepare("SELECT stock_count FROM inventory WHERE product_id='sweet-kova-bobbatlu'").get()?.stock_count)
      .toBe(Math.max(0, stock - 57));
    expect(sqlite.prepare("SELECT stock_count FROM inventory WHERE product_id='sweet-bobbatlu'").get()?.stock_count).toBe(64);
    expect(sqlite.prepare('SELECT product_name FROM order_items WHERE line_total=96').get()?.product_name)
      .toBe('Kova Bobbatlu');
    expect(sqlite.prepare('SELECT html FROM email_outbox').get()?.html).toContain('Kova Bobbatlu');
    expect(count(sqlite, 'orders')).toBe(1);
    expect(count(sqlite, 'order_items')).toBe(4); // Three purchased lines plus the coupon bonus.
    expect(queue.send).toHaveBeenCalledOnce();
    sqlite.close();
  });

  it('seeds Kova Bobbatlu at zero without copying or resetting either product inventory', () => {
    const { sqlite } = setup();
    const newInventory = readFileSync(new URL('./migrations/015-kova-bobbatlu-inventory.sql', import.meta.url), 'utf8');
    sqlite.prepare("DELETE FROM inventory WHERE product_id='sweet-kova-bobbatlu'").run();
    sqlite.prepare("UPDATE inventory SET stock_count=80 WHERE product_id='sweet-bobbatlu'").run();
    sqlite.exec(newInventory);
    expect(sqlite.prepare("SELECT stock_count FROM inventory WHERE product_id='sweet-kova-bobbatlu'").get()?.stock_count).toBe(0);
    sqlite.prepare("UPDATE inventory SET stock_count=75 WHERE product_id='sweet-kova-bobbatlu'").run();
    sqlite.exec(newInventory);
    expect(sqlite.prepare("SELECT stock_count FROM inventory WHERE product_id='sweet-kova-bobbatlu'").get()?.stock_count).toBe(75);
    expect(sqlite.prepare("SELECT stock_count FROM inventory WHERE product_id='sweet-bobbatlu'").get()?.stock_count).toBe(80);
    sqlite.close();
  });

  it('keeps an email durable when Queue publication fails and cron recovers it', async () => {
    const { db, sqlite, session } = setup();
    queue.send.mockRejectedValueOnce(new Error('Queue unavailable'));
    await expect(createOrderFromSession(db, session, 'PAY-TEST')).resolves.toMatchObject({ duplicate: false });
    expect(sqlite.prepare('SELECT status, last_enqueued_at FROM email_outbox').get()).toMatchObject({ status: 'pending', last_enqueued_at: null });
    expect(await recoverPendingEmailOutbox(db, emailQueue)).toBe(1);
    expect(queue.send).toHaveBeenCalledTimes(2);
    expect(sqlite.prepare('SELECT last_enqueued_at FROM email_outbox').get()?.last_enqueued_at).not.toBeNull();
    sqlite.close();
  });

  it('does not report a payment failure when post-commit email lookup fails', async () => {
    const { db, sqlite, session, faults } = setup();
    faults.failOnSql = /SELECT id, status FROM email_outbox/;
    faults.failuresRemaining = 1;
    await expect(createOrderFromSession(db, session, 'PAY-TEST')).resolves.toMatchObject({ duplicate: false });
    expect(count(sqlite, 'orders')).toBe(1);
    expect(count(sqlite, 'email_outbox')).toBe(1);
    expect(queue.send).not.toHaveBeenCalled();
    expect(await recoverPendingEmailOutbox(db, emailQueue)).toBe(1);
    expect(queue.send).toHaveBeenCalledOnce();
    sqlite.close();
  });

  it('does not publish a losing receipt number when a legacy header appears during finalization', async () => {
    const { db, sqlite, session } = setup();
    const originalBatch = db.batch.bind(db);
    vi.spyOn(db, 'batch').mockImplementationOnce(async (statements) => {
      sqlite.exec(`INSERT INTO orders (id,order_number,customer_name,phone_number,email,order_type,
        total_price,square_payment_id,payment_status)
        VALUES ('legacy-race','AJ-LEGACY-RACE','Test','555','buyer@example.invalid','pickup',36,'PAY-TEST','paid')`);
      return originalBatch(statements);
    });
    await expect(createOrderFromSession(db, session, 'PAY-TEST')).rejects.toThrow('did not resolve');
    expect(count(sqlite, 'orders')).toBe(1);
    expect(count(sqlite, 'order_finalizations')).toBe(0);
    expect(count(sqlite, 'order_items')).toBe(0);
    expect(count(sqlite, 'email_outbox')).toBe(0);
    const recovered = await createOrderFromSession(db, session, 'PAY-TEST');
    expect(recovered).toEqual({ orderNumber: 'AJ-LEGACY-RACE', orderId: 'legacy-race', duplicate: true });
    const email = sqlite.prepare('SELECT dedupe_key,html FROM email_outbox').get();
    expect(email?.dedupe_key).toBe('order-confirmation:AJ-LEGACY-RACE');
    expect(email?.html).toContain('AJ-LEGACY-RACE');
    expect(queue.send).toHaveBeenCalledOnce();
    sqlite.close();
  });

  it('rejects linking a second payment to an already finalized session without partial writes', async () => {
    const { db, sqlite, session } = setup();
    await createOrderFromSession(db, session, 'PAY-FIRST');
    await expect(createOrderFromSession(db, session, 'PAY-SECOND')).rejects.toThrow('linkage is inconsistent');
    expect(count(sqlite, 'orders')).toBe(1);
    expect(count(sqlite, 'order_finalizations')).toBe(1);
    expect(count(sqlite, 'email_outbox')).toBe(1);
    expect(queue.send).toHaveBeenCalledOnce();
    sqlite.close();
  });

  it('survives losing the batch response after commit without losing the email intent', async () => {
    const { db, sqlite, session } = setup();
    const originalBatch = db.batch.bind(db);
    vi.spyOn(db, 'batch').mockImplementationOnce(async (statements) => {
      await originalBatch(statements);
      throw new Error('Connection lost after commit');
    });
    await expect(createOrderFromSession(db, session, 'PAY-TEST')).rejects.toThrow('Connection lost');
    expect(count(sqlite, 'email_outbox')).toBe(1);
    expect((await createOrderFromSession(db, session, 'PAY-TEST')).duplicate).toBe(true);
    expect(await recoverPendingEmailOutbox(db, emailQueue)).toBe(1);
    expect(queue.send).toHaveBeenCalledOnce();
    expect(sqlite.prepare('SELECT times_used FROM influencer_coupons').get()?.times_used).toBe(1);
    sqlite.close();
  });

  it('repairs incomplete legacy receipts preserving refund/shipment data and old side effects', async () => {
    const { db, sqlite, session } = setup();
    sqlite.exec(`INSERT INTO orders (id,order_number,customer_name,phone_number,email,order_type,total_price,
      square_payment_id,payment_status,status,refunded_amount,shipment_status,tracking_id)
      VALUES ('legacy','AJ-LEGACY','Test','555','buyer@example.invalid','delivery',36,'PAY-TEST',
      'partially_refunded','confirmed',5,'shipped','EXISTING-TRACKING');
      UPDATE inventory SET stock_count=18 WHERE product_id='pickle-chicken';
      UPDATE influencer_coupons SET times_used=1;
      UPDATE payment_sessions SET payment_status='partially_refunded';`);
    const result = await createOrderFromSession(db, session, 'PAY-TEST');
    expect(result).toEqual({ orderId: 'legacy', orderNumber: 'AJ-LEGACY', duplicate: true });
    expect(count(sqlite, 'order_items')).toBe(2);
    expect(count(sqlite, 'email_outbox')).toBe(1);
    expect(sqlite.prepare('SELECT payment_status,refunded_amount,shipment_status,tracking_id FROM orders').get()).toMatchObject({ payment_status: 'partially_refunded', refunded_amount: 5, shipment_status: 'shipped', tracking_id: 'EXISTING-TRACKING' });
    expect(sqlite.prepare('SELECT payment_status,order_id FROM payment_sessions').get()).toMatchObject({ payment_status: 'partially_refunded', order_id: 'legacy' });
    expect(sqlite.prepare("SELECT stock_count FROM inventory WHERE product_id='pickle-chicken'").get()?.stock_count).toBe(18);
    expect(sqlite.prepare('SELECT times_used FROM influencer_coupons').get()?.times_used).toBe(1);
    expect(sqlite.prepare('SELECT legacy_repair FROM order_finalizations').get()?.legacy_repair).toBe(1);
    await createOrderFromSession(db, session, 'PAY-TEST');
    expect(queue.send).toHaveBeenCalledOnce();
    sqlite.close();
  });

  it('rejects malformed paid legacy cart without committing any receipt or email', async () => {
    const { db, sqlite, session } = setup({ cart_data: [{ productId: 'pickle-chicken', quantity: 200, lineTotal: 1 }] });
    await expect(createOrderFromSession(db, session, 'PAY-TEST')).rejects.toThrow('does not match charged total');
    expect(count(sqlite, 'orders')).toBe(0);
    expect(count(sqlite, 'email_outbox')).toBe(0);
    expect(queue.send).not.toHaveBeenCalled();
    sqlite.close();
  });

  it('preserves a paid historical price while resolving canonical names', async () => {
    const { db, sqlite, session } = setup({ total_amount: 25, cart_data: [{ productId: 'pickle-chicken', quantity: 2, lineTotal: 25 }] });
    await createOrderFromSession(db, session, 'PAY-TEST');
    expect(sqlite.prepare('SELECT total_price FROM orders').get()?.total_price).toBe(25);
    expect(sqlite.prepare('SELECT line_total FROM order_items WHERE line_total > 0').get()?.line_total).toBe(25);
    sqlite.close();
  });

  it('baselines complete pre-outbox receipts without sending historical customer email', async () => {
    const { db, sqlite, session } = setup({
      cart_data: [{ productId: 'pickle-chicken', quantity: 2, lineTotal: 28 }],
      total_amount: 28,
    });
    sqlite.exec(`INSERT INTO orders (id,order_number,customer_name,phone_number,email,order_type,total_price,
      square_payment_id,payment_status,created_at)
      VALUES ('legacy','AJ-LEGACY','Test','555','buyer@example.invalid','pickup',28,'PAY-TEST','paid','2026-01-01 00:00:00');
      INSERT INTO order_items (id,order_id,product_name,quantity,product_price,line_total)
      VALUES ('item-legacy','legacy','Chicken Pickle',2,14,28);
      UPDATE payment_sessions SET payment_status='completed',order_id='legacy',square_payment_id='PAY-TEST';`);
    sqlite.exec(migration);
    sqlite.exec(migration);
    expect(count(sqlite, 'order_finalizations')).toBe(1);
    expect((await createOrderFromSession(db, session, 'PAY-TEST')).duplicate).toBe(true);
    expect(count(sqlite, 'email_outbox')).toBe(0);
    expect(queue.send).not.toHaveBeenCalled();
    sqlite.close();
  });
});


it('preserves mixed Texas tax in the order record and confirmation', async () => {
  const { db, sqlite, session } = setup({
    cart_data: [
      {productId: 'gift-box-sweet-memories', quantity: 1, selectedVariant: '12 pcs Guntur Malpuri', lineTotal: 30},
      {productId: 'pickle-gongura-chicken', quantity: 1, lineTotal: 19},
    ],
    fulfillment_data: {type: 'delivery', addressLine1: '123 Test Street', city: 'Plano', state: 'TX', zip: '75093', country: 'USA'},
    total_amount: 58.13, tax: 2.14, shipping: 6.99, coupon_code: null,
  });
  try {
    await createOrderFromSession(db, session, 'PAY-MIXED-TAX-TEST');
    expect(sqlite.prepare('SELECT tax, total_price FROM orders').get()).toMatchObject({tax: 2.14, total_price: 58.13});
    const outbox = sqlite.prepare('SELECT html FROM email_outbox').get();
    expect(outbox?.html).toContain('Sales Tax (8.25%)');
    expect(outbox?.html).toContain('$2.14');
  } finally {
    sqlite.close();
  }
});

it.each([null, 'TESTBONUS'])('records Express shipping in a pickle-only confirmation with coupon %s', async coupon => {
  const { db, sqlite, session } = setup({
    cart_data: [{ productId: 'pickle-chicken', quantity: 1, lineTotal: 18 }],
    fulfillment_data: { type: 'delivery', addressLine1: '123 Test Street', city: 'New York', state: 'NY', zip: '10001', country: 'USA', shippingMethod: 'standard' },
    total_amount: 26.48, tax: 1.49, shipping: 6.99, coupon_code: coupon,
  });
  try {
    await createOrderFromSession(db, session, 'PAY-PICKLE-SHIPPING-LABEL');
    expect(sqlite.prepare('SELECT shipping_method, total_price FROM orders').get())
      .toMatchObject({ shipping_method: 'standard', total_price: 26.48 });
    const outbox = sqlite.prepare('SELECT html FROM email_outbox').get();
    expect(outbox?.html).toContain('Chicken Pickle');
    expect(outbox?.html).toContain('Express shipping');
    expect(outbox?.html).not.toContain('Standard shipping');
    expect(outbox?.html).not.toContain('UPS 2nd Day Air');
    expect(outbox?.html).toContain('$6.99');
    expect(outbox?.html).toContain('$26.48');
    if (coupon) expect(outbox?.html).toContain('complimentary Malai Khaja');
  } finally {
    sqlite.close();
  }
});


// Sessions paid before the 2026-10-12 rate card may hold a free-shipping offer; they still finalize.
const legacyShippingOffer = (fields: Record<string, unknown>) => fields as unknown as CouponBenefit;

it('finalizes a legacy free-delivery session without adding bonus pieces and counts usage only once', async () => {
  const snapshot = legacyShippingOffer({ code: 'TESTBONUS', type: 'free_delivery', minSubtotal: 30 });
  const { db, sqlite, session } = setup({
    coupon_snapshot: snapshot,
    fulfillment_data: { type: 'delivery', state: 'TX', shippingMethod: 'standard' },
    tax: 2.97, shipping: 0, total_amount: 38.97,
  });
  try {
    // Admin edits after the payment session do not alter the promise already quoted.
    sqlite.exec("UPDATE influencer_coupons SET active=0, coupon_type='free_delivery', min_subtotal=100, bonus_qty=0, bonus_item=''");
    expect(mapSessionRow({ ...session, coupon_snapshot: JSON.stringify(snapshot) }).coupon_snapshot).toEqual(snapshot);
    await createOrderFromSession(db, session, 'PAY-FREE-DELIVERY');
    await createOrderFromSession(db, session, 'PAY-FREE-DELIVERY');
    expect(count(sqlite, 'order_items')).toBe(1);
    expect(sqlite.prepare('SELECT total_price, coupon_code FROM orders').get()).toMatchObject({ total_price: 38.97, coupon_code: 'TESTBONUS' });
    expect(sqlite.prepare('SELECT times_used FROM influencer_coupons').get()?.times_used).toBe(1);
    const html = String(sqlite.prepare('SELECT html FROM email_outbox').get()?.html);
    expect(html).toContain('Free');
    expect(html).not.toContain('complimentary');
    expect(html).toContain('$38.97');
  } finally { sqlite.close(); }
});

it('preserves the complimentary pieces promised in the session after coupon changes', async () => {
  const { db, sqlite, session } = setup({
    coupon_snapshot: { code: 'TESTBONUS', type: 'complimentary', bonusItem: 'Malpuri', bonusQty: 3 },
  });
  try {
    sqlite.exec('UPDATE influencer_coupons SET active=0, bonus_qty=8');
    await createOrderFromSession(db, session, 'PAY-BONUS-SNAPSHOT');
    expect(sqlite.prepare('SELECT product_name, quantity FROM order_items WHERE line_total=0').get())
      .toMatchObject({ product_name: 'Malpuri (Complimentary)', quantity: 3 });
  } finally { sqlite.close(); }
});

it('persists and reconciles a legacy maintenance fee through the paid order and confirmation once', async () => {
  const { db, sqlite, session } = setup({
    cart_data: [{ productId: 'pickle-chicken', quantity: 4, lineTotal: 72 }],
    coupon_snapshot: legacyShippingOffer({ code: 'TESTBONUS', type: 'free_delivery', minSubtotal: 70, shippingPolicy: 'texas_v3' }),
    fulfillment_data: { type: 'delivery', state: 'TX', shippingMethod: 'standard' },
    total_amount: 80.09, tax: 6.10, shipping: 0, maintenance_fee: 1.99,
  });
  try {
    const items = [{ productId: 'pickle-chicken', product: getProductById('pickle-chicken')!, quantity: 4, lineTotal: 72 }] as CartItem[];
    const snapshot = buildTaxSnapshot(items, { subtotal: 72, tax: 6.10, shipping: 0, maintenanceFee: 1.99, total: 80.09 },
      { type: 'delivery', state: 'TX' }, 'sandbox');
    expect(snapshot).toMatchObject({ merchandiseCents: 7200, shippingCents: 199, maintenanceFeeCents: 199, taxCents: 610, totalCents: 8009 });
    sqlite.prepare('INSERT INTO payment_tax_quotes(session_id,snapshot_json) VALUES (?,?)').run(session.id, JSON.stringify(snapshot));
    sqlite.exec("UPDATE influencer_coupons SET active=0, min_subtotal=100");
    const result = await createOrderFromSession(db, session, 'PAY-MAINTENANCE');
    expect(await createOrderFromSession(db, session, 'PAY-MAINTENANCE')).toEqual({ ...result, duplicate: true });
    expect(sqlite.prepare('SELECT total_price,maintenance_fee FROM orders').get()).toEqual({ total_price: 80.09, maintenance_fee: 1.99 });
    expect(sqlite.prepare('SELECT shipping_cents,taxable_shipping_cents,total_cents FROM order_tax_records').get())
      .toEqual({ shipping_cents: 199, taxable_shipping_cents: 199, total_cents: 8009 });
    const html = String(sqlite.prepare('SELECT html FROM email_outbox').get()?.html);
    expect(html.match(/Operational fee/g)).toHaveLength(1);
    expect(html).toContain('$1.99');
    expect(html).toContain('$80.09');
    expect(html).toContain('Free');
    expect(html).not.toContain('complimentary');
    expect(count(sqlite, 'orders')).toBe(1);
    expect(count(sqlite, 'email_outbox')).toBe(1);
    expect(sqlite.prepare('SELECT times_used FROM influencer_coupons').get()?.times_used).toBe(1);
  } finally { sqlite.close(); }
});

it.each([['TX', 0, false], ['OK', 8.99, false], ['NY', 11.99, false]] as const)(
  'finalizes sweets in %s with the appropriate maintenance label and no complimentary pieces', async (state, shipping, gift) => {
    const { db, sqlite, session } = setup({
      cart_data: [{ productId: 'sweet-malpuri', quantity: 2, selectedTier: 15, lineTotal: 80 }],
      coupon_snapshot: legacyShippingOffer({ code: 'TESTBONUS', type: 'free_delivery', minSubtotal: 70, shippingPolicy: 'texas_v3' }),
      fulfillment_data: { type: 'delivery', state, shippingMethod: 'standard' },
      total_amount: 80 + shipping + (state === 'TX' ? 0.99 : 0), tax: 0, shipping, maintenance_fee: state === 'TX' ? 0.99 : 0,
    });
    try {
      sqlite.exec("UPDATE influencer_coupons SET active=0, min_subtotal=100, bonus_item='Malpuri', bonus_qty=9");
      await createOrderFromSession(db, session, 'PAY-SWEETS-COUPON');
      await createOrderFromSession(db, session, 'PAY-SWEETS-COUPON');
      const gifts = sqlite.prepare('SELECT product_name,quantity FROM order_items WHERE line_total=0').all();
      expect(gifts).toEqual(gift ? [{ product_name: 'Malai Khaja (Complimentary)', quantity: 2 }] : []);
      const html = String(sqlite.prepare('SELECT html FROM email_outbox').get()?.html);
      expect(html.includes('Operational fee')).toBe(state === 'TX');
      expect(html.includes('2 complimentary Malai Khaja (FREE)')).toBe(gift);
      expect(sqlite.prepare('SELECT times_used FROM influencer_coupons').get()?.times_used).toBe(1);
    } finally { sqlite.close(); }
  });

it('lists the Assorted Box contents under the item in the email and keeps the plain name on the order', async () => {
  const { db, sqlite, session } = setup({
    cart_data: [{ productId: 'sweet-assorted-box', quantity: 1, selectedTier: 20, lineTotal: 60 }],
    fulfillment_data: { type: 'delivery', addressLine1: '100 Test St', city: 'New York', state: 'NY', zip: '10001', country: 'USA', shippingMethod: 'standard' },
    total_amount: 69.99, tax: 0, shipping: 9.99, coupon_code: null,
  });
  try {
    await createOrderFromSession(db, session, 'PAY-ASSORTED-1111');
    const outbox = sqlite.prepare('SELECT html FROM email_outbox').get();
    expect(outbox?.html).toContain('Assorted Box — Malpuri &amp; Malai Khaja<br /><span style="font-size:12px; color:#666;">Made for your 10:10 sweet cravings</span>'
      + '<br /><span style="font-size:12px; color:#666;">• 10 Guntur Malpuri</span>'
      + '<br /><span style="font-size:12px; color:#666;">• 10 Nellore Malai Khaja</span>');
    expect(outbox?.html).not.toContain('(10:10)');
    expect(outbox?.html).not.toContain('Shipping throughout the USA');
    expect(sqlite.prepare('SELECT product_name FROM order_items').get())
      .toEqual({ product_name: 'Assorted Box — Malpuri & Malai Khaja' });
  } finally {
    sqlite.close();
  }
});

it('saves a 10:10 box with 20 Malpuri under its choice, without the 10 + 10 contents lines', async () => {
  const { db, sqlite, session } = setup({
    cart_data: [{ productId: 'sweet-assorted-box', quantity: 1, selectedTier: 20, selectedVariant: '20 pcs Guntur Malpuri', lineTotal: 60 }],
    fulfillment_data: { type: 'delivery', addressLine1: '100 Test St', city: 'New York', state: 'NY', zip: '10001', country: 'USA', shippingMethod: 'standard' },
    total_amount: 69.99, tax: 0, shipping: 9.99, coupon_code: null,
  });
  try {
    await createOrderFromSession(db, session, 'PAY-ASSORTED-2222');
    const outbox = sqlite.prepare('SELECT html FROM email_outbox').get();
    expect(outbox?.html).toContain('Assorted Box — Malpuri &amp; Malai Khaja (20 pcs Guntur Malpuri)');
    expect(outbox?.html).not.toContain('• 10 Guntur Malpuri');
    expect(sqlite.prepare('SELECT product_name FROM order_items').get())
      .toEqual({ product_name: 'Assorted Box — Malpuri & Malai Khaja (20 pcs Guntur Malpuri)' });
  } finally {
    sqlite.close();
  }
});

it('keeps the plain name and the 10 + 10 lines for the classic 10:10 choice', async () => {
  const { db, sqlite, session } = setup({
    cart_data: [{ productId: 'sweet-assorted-box', quantity: 1, selectedTier: 20, selectedVariant: '10:10 Assorted: 10 Malpuri + 10 Malai Khaja', lineTotal: 60 }],
    fulfillment_data: { type: 'delivery', addressLine1: '100 Test St', city: 'New York', state: 'NY', zip: '10001', country: 'USA', shippingMethod: 'standard' },
    total_amount: 69.99, tax: 0, shipping: 9.99, coupon_code: null,
  });
  try {
    await createOrderFromSession(db, session, 'PAY-ASSORTED-3333');
    const outbox = sqlite.prepare('SELECT html FROM email_outbox').get();
    expect(outbox?.html).toContain('• 10 Guntur Malpuri');
    expect(sqlite.prepare('SELECT product_name FROM order_items').get())
      .toEqual({ product_name: 'Assorted Box — Malpuri & Malai Khaja' });
  } finally {
    sqlite.close();
  }
});

it('shows how many pieces each sweet pack holds under the item in the confirmation email', async () => {
  const { db, sqlite, session } = setup({
    cart_data: [
      { productId: 'sweet-malai-khaja', quantity: 1, selectedTier: 15, lineTotal: 40 },
      { productId: 'sweet-malpuri', quantity: 2, selectedTier: 25, lineTotal: 125 },
      { productId: 'sweet-bobbatlu', quantity: 1, selectedTier: 16, lineTotal: 48 },
      { productId: 'sweet-assorted-box', quantity: 1, selectedTier: 20, lineTotal: 60 },
      { productId: 'pickle-chicken', quantity: 1, lineTotal: 18 },
    ],
    total_amount: 292.49, tax: 1.49, shipping: 0, coupon_code: null,
  });
  try {
    await createOrderFromSession(db, session, 'PAY-PIECE-COUNTS');
    const html = String(sqlite.prepare('SELECT html FROM email_outbox').get()?.html);
    const row = (name: string) => html.slice(html.indexOf(name), html.indexOf('</tr>', html.indexOf(name)));
    expect(row('Nellore Malai Khaja')).toContain('15 pcs');
    expect(row('Guntur Malpuri')).toContain('25 pcs × 2 = 50 pcs');
    expect(row('Bobbatlu')).toContain('16 pcs');
    // Boxes keep their own contents lines; pickles have no piece count.
    expect(row('Assorted Box')).toContain('10 Guntur Malpuri');
    expect(row('Assorted Box')).not.toContain('20 pcs');
    expect(row('Chicken Pickle')).not.toContain('pcs');
    // Saved order items keep the plain product name for reports.
    expect(sqlite.prepare("SELECT product_name, selected_tier FROM order_items WHERE product_name = 'Nellore Malai Khaja'").get())
      .toMatchObject({ product_name: 'Nellore Malai Khaja', selected_tier: 15 });
  } finally {
    sqlite.close();
  }
});

it.each([
  ['TX', 'Plano', '75093', 'texas', 'Shipping (estimated 1 business day after dispatch)', 6.99],
  ['OK', 'Tulsa', '74103', 'express', 'Express shipping (2-day ETA)', 10.99],
  ['NY', 'New York', '10001', 'second-day-air', 'UPS 2nd Day Air', 11.99],
] as const)('names the %s sweets delivery service in the confirmation as checkout did', async (state, city, zip, service, label, shipping) => {
  const { db, sqlite, session } = setup({
    cart_data: [{ productId: 'sweet-malpuri', quantity: 1, selectedTier: 25, lineTotal: 70 }],
    fulfillment_data: { type: 'delivery', addressLine1: '123 Test Street', city, state, zip, country: 'USA', shippingMethod: 'standard', shippingService: service },
    total_amount: 70 + shipping, tax: 0, shipping, coupon_code: null,
  });
  try {
    await createOrderFromSession(db, session, `PAY-SERVICE-LABEL-${state}`);
    expect(sqlite.prepare('SELECT shipping_service FROM orders').get()).toEqual({ shipping_service: service });
    const html = String(sqlite.prepare('SELECT html FROM email_outbox').get()?.html);
    // The method line and the fee row.
    expect(html.split(label).length - 1).toBe(2);
    for (const other of ['Shipping (estimated 1 business day after dispatch)', 'Express shipping (2-day ETA)', 'UPS 2nd Day Air', 'Standard shipping']) {
      if (other !== label) expect(html).not.toContain(other);
    }
  } finally {
    sqlite.close();
  }
});

it('finalizes a paid checkout opened with the old Mix wording, recording the new wording', async () => {
  const { db, sqlite, session } = setup({
    cart_data: [{ productId: 'gift-box-party', quantity: 1, selectedVariant: 'Mix — 10 pcs Malpuri + 10 pcs Malai Khaja', lineTotal: 50 }],
    fulfillment_data: { type: 'pickup', date: '2026-10-10', locationId: 'plano-biryanify' },
    total_amount: 50, tax: 0, shipping: 0, coupon_code: null,
  });
  try {
    await createOrderFromSession(db, session, 'PAY-RENAMED-VARIANT');
    expect(sqlite.prepare('SELECT product_name FROM order_items').get())
      .toMatchObject({ product_name: 'Mini Party Box (Mix: 10 Malpuri + 10 Malai Khaja)' });
  } finally {
    sqlite.close();
  }
});
