import type { D1Database } from '@cloudflare/workers-types';
import { validateRateCard, type RateCard } from '@/lib/shipping-groups';

interface GroupRow {
  id: string;
  name: string;
  sort: number;
  enabled: number;
  combo_rate: number;
  mix_rate: number;
  pickles_rate: number;
  minimum_subtotal: number;
  discount_from: number | null;
  discount_rate: number | null;
  combo_service: string;
  mix_service: string;
  pickles_service: string;
  allow_combo: number;
  allow_mini_combo: number;
  allow_mix: number;
  allow_pickles: number;
  taste_pack_extra: number | null;
}

/**
 * The shipping rate card from D1, or null when it can't be read or is empty.
 * Fails CLOSED for delivery (pickup is unaffected): a missing card must never
 * mean free or wrong shipping.
 */
export async function loadRateCard(db: D1Database): Promise<RateCard | null> {
  try {
    const [groups, states] = await db.batch([
      db.prepare('SELECT * FROM shipping_groups ORDER BY sort, id'),
      db.prepare('SELECT state, group_id FROM shipping_group_states ORDER BY state'),
    ]) as unknown as [{ results?: GroupRow[] }, { results?: Array<{ state: string; group_id: string }> }];
    const rows = groups.results ?? [];
    if (rows.length === 0) return null;
    const statesByGroup = new Map<string, string[]>();
    for (const { state, group_id } of states.results ?? []) {
      statesByGroup.set(group_id, [...(statesByGroup.get(group_id) ?? []), state]);
    }
    const checked = validateRateCard({
      groups: rows.map((row) => ({
        id: row.id,
        name: row.name,
        enabled: row.enabled === 1,
        states: statesByGroup.get(row.id) ?? [],
        comboRate: row.combo_rate,
        mixRate: row.mix_rate,
        picklesRate: row.pickles_rate,
        minimumSubtotal: row.minimum_subtotal,
        discountFrom: row.discount_from,
        discountRate: row.discount_rate,
        comboService: row.combo_service,
        mixService: row.mix_service,
        picklesService: row.pickles_service,
        allowCombo: row.allow_combo === 1,
        allowMiniCombo: row.allow_mini_combo === 1,
        allowMix: row.allow_mix === 1,
        allowPickles: row.allow_pickles === 1,
        tastePackExtra: row.taste_pack_extra ?? 0,
      })),
    });
    if (!checked.ok) {
      console.error(JSON.stringify({ event: 'rate_card_invalid', error: checked.error }));
      return null;
    }
    return checked.card;
  } catch (error) {
    console.error(JSON.stringify({ event: 'rate_card_load_failed', error: error instanceof Error ? error.message : String(error) }));
    return null;
  }
}

/** Replace the whole card in one batch (admin). The card must already be validated. */
export async function saveRateCard(db: D1Database, card: RateCard): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM shipping_group_states'),
    db.prepare('DELETE FROM shipping_groups'),
    ...card.groups.map((group, index) => db.prepare(
      `INSERT INTO shipping_groups
        (id, name, sort, enabled, combo_rate, mix_rate, pickles_rate, minimum_subtotal, discount_from, discount_rate,
         combo_service, mix_service, pickles_service, allow_combo, allow_mini_combo, allow_mix, allow_pickles, taste_pack_extra, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
    ).bind(group.id, group.name, index + 1, group.enabled ? 1 : 0, group.comboRate, group.mixRate, group.picklesRate,
      group.minimumSubtotal, group.discountFrom, group.discountRate, group.comboService, group.mixService, group.picklesService,
      group.allowCombo ? 1 : 0, group.allowMiniCombo ? 1 : 0, group.allowMix ? 1 : 0, group.allowPickles ? 1 : 0, group.tastePackExtra)),
    ...card.groups.flatMap((group) => group.states.map((state) =>
      db.prepare('INSERT INTO shipping_group_states (state, group_id) VALUES (?, ?)').bind(state, group.id))),
  ]);
}

/** Payment sessions priced with this state-group rate card. Sessions saved under an older policy never charge. */
export const RATE_GROUPS_PRICING_POLICY = 'rate_groups_2026_11';
