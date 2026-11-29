import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { D1Database } from '@cloudflare/workers-types';
import { createTestD1 } from '@/lib/test-utils/d1';
import { rateCardSeedSql, TEST_RATE_CARD } from '@/test-support/rate-card-fixture';

const mocks = vi.hoisted(() => ({ db: null as D1Database | null }));
vi.mock('@/lib/db', () => ({ getDb: () => mocks.db, isDbConfigured: () => true }));
import { GET } from './route';

let fixture: ReturnType<typeof createTestD1>;
beforeEach(() => {
  fixture = createTestD1();
  fixture.sqlite.exec(readFileSync(new URL('../../../lib/d1-schema.sql', import.meta.url), 'utf8'));
  mocks.db = fixture.db;
});
afterEach(() => fixture.sqlite.close());

it('shows checkout the rate card, with each group switched on or off', async () => {
  fixture.sqlite.exec(rateCardSeedSql());
  fixture.sqlite.prepare("UPDATE shipping_groups SET enabled = 0 WHERE id = 'FAR'").run();
  const body = await (await GET()).json();
  expect(body.rateCard.groups.map((g: { id: string; enabled: boolean }) => [g.id, g.enabled]))
    .toEqual([['TX', true], ['NEAR', true], ['FAR', false], ['BOX', true]]);
  expect(body.rateCard.groups[0]).toEqual(TEST_RATE_CARD.groups[0]);
  expect(body).toHaveProperty('weeks');
  expect(body).toHaveProperty('currentWeek');
});

it('says there is no rate card (delivery closed) when none is saved', async () => {
  expect((await (await GET()).json()).rateCard).toBeNull();
});
