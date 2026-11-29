import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { D1Database } from '@cloudflare/workers-types';
import { createTestD1 } from '@/lib/test-utils/d1';
import { TEST_RATE_CARD } from '@/test-support/rate-card-fixture';

const mocks = vi.hoisted(() => ({ db: null as D1Database | null, authed: true }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => (mocks.authed ? { value: 'valid' } : undefined) }) }));
vi.mock('@/lib/session', () => ({ SESSION_COOKIE: 'session', verifySessionToken: () => true }));
vi.mock('@/lib/db', () => ({ getDb: () => mocks.db, isDbConfigured: () => true }));
import { GET, PUT } from './route';

let fixture: ReturnType<typeof createTestD1>;
beforeEach(() => {
  mocks.authed = true;
  fixture = createTestD1();
  fixture.sqlite.exec(readFileSync(new URL('../../../../lib/d1-schema.sql', import.meta.url), 'utf8'));
  mocks.db = fixture.db;
});
afterEach(() => fixture.sqlite.close());

const put = (rateCard: unknown) =>
  PUT(new NextRequest('https://shop.test/api/admin/rate-card', { method: 'PUT', body: JSON.stringify({ rateCard }) }));

it('saves the whole card, reads it back the same, and replaces it on the next save', async () => {
  expect((await (await GET()).json()).rateCard).toBeNull();
  const saved = await put(TEST_RATE_CARD);
  expect(saved.status).toBe(200);
  expect((await saved.json()).rateCard).toEqual(TEST_RATE_CARD);
  expect((await (await GET()).json()).rateCard).toEqual(TEST_RATE_CARD);

  // Move Wyoming to Texas's group, switch the box-only group off and drop a group.
  const next = {
    groups: TEST_RATE_CARD.groups.slice(0, 2).map((g) => (g.id === 'TX' ? { ...g, states: ['TX', 'WY'], mixRate: 6.49 } : g))
      .concat([{ ...TEST_RATE_CARD.groups[3], states: ['NV'], enabled: false }]),
  };
  const replaced = await (await put(next)).json();
  expect(replaced.rateCard).toEqual(next);
  expect(fixture.sqlite.prepare("SELECT group_id FROM shipping_group_states WHERE state = 'WY'").get()).toEqual({ group_id: 'TX' });
  expect(fixture.sqlite.prepare("SELECT COUNT(*) AS n FROM shipping_group_states WHERE state = 'AZ'").get()).toEqual({ n: 0 });
});

it('refuses anyone not signed in to admin, and a card that does not check out, without changing anything', async () => {
  await put(TEST_RATE_CARD);
  mocks.authed = false;
  expect((await put(TEST_RATE_CARD)).status).toBe(401);
  expect((await GET()).status).toBe(401);
  mocks.authed = true;
  const twice = await put({ groups: [TEST_RATE_CARD.groups[0], { ...TEST_RATE_CARD.groups[1], states: ['TX'] }] });
  expect(twice.status).toBe(400);
  expect((await twice.json()).error).toBe('TX is in both TX and NEAR. Put each state in one group.');
  expect((await put(null)).status).toBe(400);
  expect((await (await GET()).json()).rateCard).toEqual(TEST_RATE_CARD);
});
