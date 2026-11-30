'use client';

import { useEffect, useState } from 'react';
import { Loader2, Plus, Tags, Trash2 } from 'lucide-react';
import {
  DELIVERY_SERVICES, DELIVERY_SERVICE_LABELS, RATE_CARD_STATE_CODES,
  type DeliveryService, type RateCard, type ShippingGroup,
} from '@/lib/shipping-groups';

/** One group as the form edits it: money as typed text, states as "TX, AR". */
interface GroupDraft {
  id: string;
  name: string;
  enabled: boolean;
  states: string;
  comboRate: string;
  mixRate: string;
  picklesRate: string;
  minimumSubtotal: string;
  discountFrom: string;
  discountRate: string;
  tastePackExtra: string;
  comboService: DeliveryService;
  mixService: DeliveryService;
  picklesService: DeliveryService;
  allowCombo: boolean;
  allowMiniCombo: boolean;
  allowMix: boolean;
  allowPickles: boolean;
}

const money = (n: number | null) => (n == null ? '' : n.toFixed(2));
const toDraft = (g: ShippingGroup): GroupDraft => ({
  ...g,
  states: g.states.join(', '),
  comboRate: money(g.comboRate),
  mixRate: money(g.mixRate),
  picklesRate: money(g.picklesRate),
  minimumSubtotal: money(g.minimumSubtotal),
  discountFrom: money(g.discountFrom),
  discountRate: money(g.discountRate),
  tastePackExtra: money(g.tastePackExtra),
});
const num = (text: string) => (text.trim() === '' ? null : Number(text));
const fromDraft = (d: GroupDraft) => ({
  ...d,
  states: d.states.split(/[\s,]+/).map((s) => s.trim().toUpperCase()).filter(Boolean),
  comboRate: num(d.comboRate),
  mixRate: num(d.mixRate),
  picklesRate: num(d.picklesRate),
  minimumSubtotal: num(d.minimumSubtotal) ?? 0,
  discountFrom: num(d.discountFrom),
  discountRate: num(d.discountRate),
  tastePackExtra: num(d.tastePackExtra) ?? 0,
});

const newGroup = (n: number): GroupDraft => ({
  id: `G${n}`, name: `Group ${n}`, enabled: false, states: '',
  comboRate: '', mixRate: '', picklesRate: '', minimumSubtotal: '0.00', discountFrom: '', discountRate: '', tastePackExtra: '0.00',
  comboService: 'standard', mixService: 'express', picklesService: 'standard',
  allowCombo: true, allowMiniCombo: true, allowMix: true, allowPickles: true,
});

const CART_TYPES = [
  { key: 'combo', label: 'Combo boxes only', hint: '10:10 box ± Taste Pack, Mini Combo' },
  { key: 'mix', label: 'Mix (everything else)', hint: 'Sweets, 8:8 box, boxes with sweets' },
  { key: 'pickles', label: 'Pickles only', hint: 'Never a minimum' },
] as const;

/**
 * Admin → Settings: the shipping rate card. Each group lists its states, a rate for
 * each cart type with its checkout wording, a minimum order, an optional lower rate
 * from an order value, and which carts it takes. A state in no group isn't
 * delivered to. Saved all at once; checkout uses it from the next page load on.
 */
export default function ShippingRatesPanel({ card, onSaved }: {
  card: RateCard | null | undefined;
  onSaved: (card: RateCard) => void;
}) {
  const [draft, setDraft] = useState<GroupDraft[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  // Show the saved card; a group switched on or off elsewhere keeps the edits here.
  useEffect(() => {
    if (card === undefined) return;
    setDraft((current) => {
      const saved = (card?.groups ?? []).map(toDraft);
      if (!current) return saved;
      return current.map((d) => ({ ...d, enabled: saved.find((s) => s.id === d.id)?.enabled ?? d.enabled }));
    });
  }, [card]);

  const update = (index: number, patch: Partial<GroupDraft>) => {
    setDraft((groups) => groups && groups.map((g, i) => (i === index ? { ...g, ...patch } : g)));
    setMessage(null);
  };

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/admin/rate-card', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rateCard: { groups: draft.map(fromDraft) } }),
      });
      const data = await res.json();
      if (!res.ok || !data.rateCard) throw new Error(data.error);
      setDraft(data.rateCard.groups.map(toDraft));
      onSaved(data.rateCard);
      setMessage({ text: 'Saved. Checkout uses these rates from now on.', error: false });
    } catch (e) {
      setMessage({ text: e instanceof Error && e.message ? e.message : 'Could not save the shipping rates.', error: true });
    } finally {
      setBusy(false);
    }
  };

  const saved = JSON.stringify((card?.groups ?? []).map(toDraft));
  const changed = draft !== null && JSON.stringify(draft) !== saved;
  const grouped = new Set((draft ?? []).flatMap((g) => fromDraft(g).states));
  const notServed = RATE_CARD_STATE_CODES.filter((code) => !grouped.has(code));

  return (
    <section aria-labelledby="shipping-rates-title" className="card p-5 mb-6">
      <div className="flex items-center gap-2 mb-1">
        <Tags size={20} className="text-brand-gold" />
        <h2 id="shipping-rates-title" className="font-display text-lg font-semibold text-brand-charcoal">Shipping rates</h2>
      </div>
      <p className="font-body text-xs text-brand-charcoal/60 mb-4">
        One rate per cart type for each group of states. Customers see only their own fee at checkout. Save applies right away.
      </p>

      {draft === null ? (
        <p className="font-body text-sm text-brand-charcoal/60">Loading…</p>
      ) : (
        <div className="space-y-4">
          {draft.map((g, i) => (
            <fieldset key={i} className={`rounded-lg border p-4 space-y-3 ${g.enabled ? 'border-brand-cream-dark' : 'border-red-200 bg-red-50/40'}`}>
              <legend className="sr-only">{g.name}</legend>
              <div className="flex flex-wrap items-end gap-3">
                <label className="font-body text-xs text-brand-charcoal/70">
                  Id
                  <input value={g.id} onChange={(e) => update(i, { id: e.target.value })} className="input-field w-16 py-1.5 mt-1" aria-label="Group id" />
                </label>
                <label className="font-body text-xs text-brand-charcoal/70 flex-1 min-w-[8rem]">
                  Name
                  <input value={g.name} onChange={(e) => update(i, { name: e.target.value })} className="input-field py-1.5 mt-1" aria-label="Group name" />
                </label>
                <span className={`font-body text-[11px] font-bold uppercase ${g.enabled ? 'text-green-700' : 'text-red-600'}`}>
                  {g.enabled ? 'Delivering' : 'Off'}
                </span>
                <button type="button" onClick={() => setDraft(draft.filter((_, j) => j !== i))} disabled={busy}
                  className="text-brand-charcoal/40 hover:text-red-600" aria-label={`Remove ${g.name}`}>
                  <Trash2 size={16} />
                </button>
              </div>

              <label className="block font-body text-xs text-brand-charcoal/70">
                States (2-letter codes)
                <input value={g.states} onChange={(e) => update(i, { states: e.target.value })} className="input-field py-1.5 mt-1"
                  aria-label={`States in ${g.name}`} placeholder="TX, AR" />
              </label>

              <div className="grid sm:grid-cols-3 gap-3">
                {CART_TYPES.map(({ key, label, hint }) => {
                  const rateKey = `${key}Rate` as const;
                  const serviceKey = `${key}Service` as const;
                  const allowKey = key === 'combo' ? 'allowCombo' : key === 'mix' ? 'allowMix' : 'allowPickles';
                  return (
                    <div key={key} className="rounded-md bg-brand-cream/40 p-3 space-y-2">
                      <label className="flex items-center gap-2 font-body text-sm font-semibold text-brand-charcoal">
                        <input type="checkbox" checked={g[allowKey]} onChange={(e) => update(i, { [allowKey]: e.target.checked })}
                          className="h-4 w-4 accent-brand-maroon" aria-label={`${g.name} takes ${label}`} />
                        {label}
                      </label>
                      <p className="font-body text-[11px] text-brand-charcoal/50 -mt-1">{hint}</p>
                      <label className="block font-body text-xs text-brand-charcoal/70">
                        Rate $
                        <input inputMode="decimal" value={g[rateKey]} onChange={(e) => update(i, { [rateKey]: e.target.value })}
                          className="input-field py-1.5 mt-1" aria-label={`${g.name} ${label} rate`} />
                      </label>
                      <label className="block font-body text-xs text-brand-charcoal/70">
                        Customers see
                        <select value={g[serviceKey]} onChange={(e) => update(i, { [serviceKey]: e.target.value as DeliveryService })}
                          className="input-field py-1.5 mt-1" aria-label={`${g.name} ${label} wording`}>
                          {DELIVERY_SERVICES.map((s) => <option key={s} value={s}>{DELIVERY_SERVICE_LABELS[s]}</option>)}
                        </select>
                      </label>
                      {key === 'combo' && (
                        <label className="flex items-center gap-2 font-body text-xs text-brand-charcoal/70">
                          <input type="checkbox" checked={g.allowMiniCombo} onChange={(e) => update(i, { allowMiniCombo: e.target.checked })}
                            disabled={!g.allowCombo} className="h-4 w-4 accent-brand-maroon" aria-label={`${g.name} takes the Mini Combo`} />
                          Mini Combo allowed
                        </label>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-end gap-3">
                <label className="font-body text-xs text-brand-charcoal/70">
                  Minimum order $ (not pickles)
                  <input inputMode="decimal" value={g.minimumSubtotal} onChange={(e) => update(i, { minimumSubtotal: e.target.value })}
                    className="input-field w-28 py-1.5 mt-1" aria-label={`${g.name} minimum order`} />
                </label>
                <label className="font-body text-xs text-brand-charcoal/70">
                  Lower rate $
                  <input inputMode="decimal" value={g.discountRate} onChange={(e) => update(i, { discountRate: e.target.value })}
                    className="input-field w-24 py-1.5 mt-1" placeholder="none" aria-label={`${g.name} lower rate`} />
                </label>
                <label className="font-body text-xs text-brand-charcoal/70">
                  Taste Pack extra $
                  <input inputMode="decimal" value={g.tastePackExtra} onChange={(e) => update(i, { tastePackExtra: e.target.value })}
                    className="input-field w-24 py-1.5 mt-1" aria-label={`${g.name} Taste Pack extra`} />
                </label>
                <label className="font-body text-xs text-brand-charcoal/70">
                  from an order of $
                  <input inputMode="decimal" value={g.discountFrom} onChange={(e) => update(i, { discountFrom: e.target.value })}
                    className="input-field w-24 py-1.5 mt-1" placeholder="none" aria-label={`${g.name} lower rate from`} />
                </label>
              </div>
            </fieldset>
          ))}

          <button type="button" onClick={() => setDraft([...draft, newGroup(draft.length + 1)])} disabled={busy}
            className="btn-secondary text-xs py-2 px-4 gap-1">
            <Plus size={14} /> Add group
          </button>

          <p className="font-body text-xs text-brand-charcoal/70">
            <strong>Not delivered</strong> (in no group): {notServed.length ? notServed.join(', ') : 'none'}. Alaska and Hawaii are never delivered.
          </p>

          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={save} disabled={busy || !changed} className="btn-primary text-xs py-2 px-4 disabled:opacity-50 gap-1">
              {busy && <Loader2 size={14} className="animate-spin" />} {busy ? 'Saving…' : 'Save shipping rates'}
            </button>
            {changed && (
              <button type="button" onClick={() => { setDraft((card?.groups ?? []).map(toDraft)); setMessage(null); }} disabled={busy}
                className="btn-secondary text-xs py-2 px-4">
                Undo changes
              </button>
            )}
            {message && <span role={message.error ? 'alert' : 'status'} className={`font-body text-xs ${message.error ? 'text-red-600' : 'text-green-700'}`}>{message.text}</span>}
          </div>
        </div>
      )}
    </section>
  );
}
