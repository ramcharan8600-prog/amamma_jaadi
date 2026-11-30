import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createTestD1 } from '@/lib/test-utils/d1';
import { addressKey, blockCustomer, blockedCustomerMatch, streetKey, isBlockedCustomer, listBlockedCustomers, orderAddressParts, unblockCustomer } from './blocked-customers';

let fixture: ReturnType<typeof createTestD1>;
beforeEach(() => {
  fixture = createTestD1();
  fixture.sqlite.exec(readFileSync(new URL('./d1-schema.sql', import.meta.url), 'utf8'));
});
afterEach(() => fixture.sqlite.close());

it('blocks a phone number however it is typed, plus the email saved with it, and can unblock', async () => {
  expect(await blockCustomer(fixture.db, { phone: '+1 (214) 555-0100', email: ' Blocked@Example.com ', name: 'Test', orderNumber: 'AJ-1228' })).toBe('2145550100');
  for (const typed of ['2145550100', '(214) 555-0100', '+12145550100', '214-555-0100']) {
    expect(await isBlockedCustomer(fixture.db, typed, 'someone@else.com')).toBe(true);
  }
  expect(await isBlockedCustomer(fixture.db, '9725550111', 'blocked@example.com')).toBe(true);
  expect(await isBlockedCustomer(fixture.db, '9725550111', 'friend@example.com')).toBe(false);
  expect(await isBlockedCustomer(fixture.db, '9725550111', '')).toBe(false);
  expect((await listBlockedCustomers(fixture.db)).map((c) => [c.phone, c.order_number])).toEqual([['2145550100', 'AJ-1228']]);
  expect(await unblockCustomer(fixture.db, '(214) 555-0100')).toBe(true);
  expect(await isBlockedCustomer(fixture.db, '2145550100')).toBe(false);
});

it('refuses invalid phone numbers and fails open if the table is missing', async () => {
  expect(await blockCustomer(fixture.db, { phone: '12345' })).toBeNull();
  fixture.sqlite.exec('DROP TABLE blocked_customers');
  const original = console.error;
  console.error = () => {};
  try {
    expect(await isBlockedCustomer(fixture.db, '2145550100')).toBe(false);
  } finally {
    console.error = original;
  }
});

it('matches an address however the street is typed, with the unit as part of it', () => {
  const key = addressKey({ line1: '100 Example Hill Drive', line2: '', zip: '75001-1234' });
  expect(key).toBe('100 example hill dr|75001|');
  expect(addressKey({ line1: '100 example hill dr.', zip: '75001' })).toBe(key);
  expect(addressKey({ line1: '200 Test Ave', line2: 'Apt 12', zip: '75002' })).toBe('200 test ave|75002|12');
  expect(addressKey({ line1: '200 Test Avenue', line2: 'Apartment #12', zip: '75002' })).toBe('200 test ave|75002|12');
  expect(addressKey({ line1: '', zip: '75001' })).toBeNull();
  expect(addressKey({ line1: '1 Main St', zip: '750' })).toBeNull();
  expect(orderAddressParts('100 Example Hill Dr\nTest City, TX 75001-1234\nUSA'))
    .toEqual({ line1: '100 Example Hill Dr', line2: '', zip: '75001' });
  expect(orderAddressParts('200 Test Ave\nApt 12\nTest City, TX 75002\nUSA'))
    .toEqual({ line1: '200 Test Ave', line2: 'Apt 12', zip: '75002' });
});

it("blocks the order's delivery address when blocking with an order number, whatever name or phone is used", async () => {
  fixture.sqlite.prepare(`INSERT INTO orders (id, order_number, customer_name, phone_number, order_type, delivery_address, total_price, payment_status)
    VALUES ('o1', 'AJ-9001', 'Test Buyer', '2145550100', 'delivery', ?, 50, 'paid')`).run('100 Example Hill Dr\nTest City, TX 75001-1234\nUSA');
  await blockCustomer(fixture.db, { phone: '2145550100', email: 'buyer@example.com', orderNumber: 'aj-9001' });
  expect((await listBlockedCustomers(fixture.db))[0]).toMatchObject({ order_number: 'AJ-9001', address: '100 Example Hill Dr, 75001' });
  expect(await isBlockedCustomer(fixture.db, '9725550111', 'new@example.com', { line1: '100 Example Hill Drive', line2: '', zip: '75001' })).toBe(true);
  expect(await isBlockedCustomer(fixture.db, '9725550111', 'new@example.com', { line1: '102 Example Hill Dr', zip: '75001' })).toBe(false);
  expect(await isBlockedCustomer(fixture.db, '9725550111', 'new@example.com', null)).toBe(false);
  // Blocking again without an order number keeps the address.
  await blockCustomer(fixture.db, { phone: '2145550100', reason: 'still blocked' });
  expect((await listBlockedCustomers(fixture.db))[0].address).toBe('100 Example Hill Dr, 75001');
});

it('blocks a whole street when asked: every house and apartment on it, same ZIP only', async () => {
  expect(streetKey({ line1: '100 Example Hill Drive', zip: '75001' })).toBe('example hill dr|75001');
  expect(streetKey({ line1: 'Example Hill Dr', zip: '75001' })).toBe('example hill dr|75001');
  fixture.sqlite.prepare(`INSERT INTO orders (id, order_number, customer_name, phone_number, order_type, delivery_address, total_price, payment_status)
    VALUES ('o2', 'AJ-9002', 'Test Buyer', '2145550100', 'delivery', ?, 50, 'paid')`).run('100 Example Hill Dr\nTest City, TX 75001\nUSA');
  await blockCustomer(fixture.db, { phone: '2145550100', orderNumber: 'AJ-9002', wholeStreet: true });
  expect((await listBlockedCustomers(fixture.db))[0]).toMatchObject({ block_street: 1, address: '100 Example Hill Dr, 75001' });
  for (const line1 of ['102 Example Hill Dr', '9 Example Hill Drive', '100 example hill dr']) {
    expect(await isBlockedCustomer(fixture.db, '9725550111', 'n@example.com', { line1, line2: 'Apt 4', zip: '75001' })).toBe(true);
  }
  expect(await isBlockedCustomer(fixture.db, '9725550111', 'n@example.com', { line1: '102 Example Hill Dr', zip: '75002' })).toBe(false);
  expect(await isBlockedCustomer(fixture.db, '9725550111', 'n@example.com', { line1: '102 Other Rd', zip: '75001' })).toBe(false);
  // Without the switch only the one address is blocked.
  await unblockCustomer(fixture.db, '2145550100');
  await blockCustomer(fixture.db, { phone: '2145550100', orderNumber: 'AJ-9002' });
  expect(await isBlockedCustomer(fixture.db, '9725550111', 'n@example.com', { line1: '102 Example Hill Dr', zip: '75001' })).toBe(false);
});

it("tells a street block apart from a customer block, for the checkout's message", async () => {
  fixture.sqlite.prepare(`INSERT INTO orders (id, order_number, customer_name, phone_number, order_type, delivery_address, total_price, payment_status)
    VALUES ('o3', 'AJ-9003', 'Test Buyer', '2145550100', 'delivery', ?, 50, 'paid')`).run('100 Example Hill Dr\nTest City, TX 75001\nUSA');
  await blockCustomer(fixture.db, { phone: '2145550100', email: 'buyer@example.com', orderNumber: 'AJ-9003', wholeStreet: true });
  const street = { line1: '250 Example Hill Dr', zip: '75001' };
  expect(await blockedCustomerMatch(fixture.db, '9725550111', 'n@example.com', street)).toBe('street');
  expect(await blockedCustomerMatch(fixture.db, '9725550111', 'n@example.com', { line1: '100 Example Hill Dr', zip: '75001' })).toBe('street');
  expect(await blockedCustomerMatch(fixture.db, '2145550100', 'n@example.com', street)).toBe('customer');
  expect(await blockedCustomerMatch(fixture.db, '9725550111', 'buyer@example.com', null)).toBe('customer');
  expect(await blockedCustomerMatch(fixture.db, '9725550111', 'n@example.com', { line1: '5 Other St', zip: '75001' })).toBeNull();
});
