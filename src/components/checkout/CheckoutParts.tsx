'use client';

import { Fragment, type ReactNode } from 'react';
import { AlertCircle, ArrowLeft, Check, Loader2 } from 'lucide-react';
import { EXPRESS_SWEETS_NOTE } from '@/lib/pricing';
import { formatCurrency } from '@/lib/utils';
import type { AddOnOffer } from '@/lib/checkout-offers';
import type { CartItem } from '@/types';
import { STEP_LABELS, type Step } from './checkout-types';

/** The 1–5 progress dots at the top of checkout. */
export function StepIndicator({ step }: { step: Step }) {
  const currentIndex = STEP_LABELS.findIndex((s) => s.key === step);
  return (
    <div className="flex items-center justify-between mb-8">
      {STEP_LABELS.map((s, i) => {
        const done = i < currentIndex;
        const active = i === currentIndex;
        return (
          <Fragment key={s.key}>
            <div className="flex flex-col items-center gap-1.5 shrink-0">
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center font-body text-sm font-semibold transition-colors ${
                  active
                    ? 'bg-brand-maroon text-white'
                    : done
                      ? 'bg-brand-gold text-white'
                      : 'bg-brand-cream text-brand-charcoal/40'
                }`}
              >
                {done ? <Check size={15} /> : i + 1}
              </div>
              <span
                className={`font-body text-[11px] ${active ? 'text-brand-maroon font-semibold' : 'text-brand-charcoal/40'}`}
              >
                {s.label}
              </span>
            </div>
            {i < STEP_LABELS.length - 1 && (
              <div className={`flex-1 h-0.5 mx-1 ${done ? 'bg-brand-gold' : 'bg-brand-cream'}`} />
            )}
          </Fragment>
        );
      })}
    </div>
  );
}

export function BackButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="font-body text-sm text-brand-charcoal/50 hover:text-brand-maroon flex items-center gap-1"
    >
      <ArrowLeft size={14} /> Back
    </button>
  );
}

export function StepHeading({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div>
      <h2 className="font-display text-2xl font-bold text-brand-charcoal">{title}</h2>
      <p className="font-body text-sm text-brand-charcoal/60">{subtitle}</p>
    </div>
  );
}

/** "Guntur Malpuri (16 pcs) × 1" with the chosen box contents underneath. */
export function ItemLabel({ item }: { item: CartItem }) {
  return (
    <span className="text-brand-charcoal/80">
      {item.product.name}
      {item.selectedTier ? ` (${item.selectedTier} pcs)` : ''}
      <span className="text-brand-charcoal/40"> × {item.quantity}</span>
      {item.selectedVariant && (
        <span className="block text-xs text-brand-charcoal/50">
          {item.selectedVariant}
        </span>
      )}
    </span>
  );
}

/** The delivery Taste Pack add-on line (see deliveryTastePackOffer). */
export function DeliveryTastePackOffer({ offer, disabled, onAdd }: {
  offer: AddOnOffer;
  disabled: boolean;
  onAdd: () => void;
}) {
  return (
    <div className="font-body text-sm">
      <div className="flex items-center justify-between gap-3 bg-brand-gold/10 border border-brand-gold/30 rounded-lg px-3 py-2">
        <p className="text-brand-charcoal">
          Ships together with your 10:10 box.{' '}
          Add a <strong>{offer.product.name} ({offer.tier} pcs)</strong> {formatCurrency(offer.price)} →
        </p>
        <button type="button" disabled={disabled}
          className="btn-primary shrink-0 text-xs py-1.5 px-3"
          onClick={onAdd}>
          Add
        </button>
      </div>
    </div>
  );
}

export function ErrorNotice({ message }: { message: string }) {
  return (
    <div className="flex items-start gap-2.5 bg-red-50 border border-red-200 rounded-xl p-3.5">
      <AlertCircle size={18} className="text-red-500 shrink-0 mt-0.5" />
      <p className="font-body text-sm text-red-700">{message}</p>
    </div>
  );
}

/** The owner's ghee / no-preservatives note for delivery orders with sweets. */
export function ExpressSweetsNote() {
  return <p className="font-body text-xs text-brand-maroon">{EXPRESS_SWEETS_NOTE}</p>;
}

/** A plain "Subtotal $40.00" style line in an order summary. */
export function AmountLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between font-body text-sm text-brand-charcoal/70">
      <span>{label}</span>
      <span>{children}</span>
    </div>
  );
}

export function TotalLine({ total }: { total: number }) {
  return (
    <div className="flex justify-between font-display text-base font-bold pt-1.5 border-t border-brand-cream-dark">
      <span>Total</span>
      <span className="text-brand-maroon">{formatCurrency(total)}</span>
    </div>
  );
}

export function ContinueToPaymentButton({ onClick, disabled, submitting }: {
  onClick: () => void;
  disabled: boolean;
  submitting: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="btn-primary w-full gap-2"
    >
      {submitting ? (
        <>
          <Loader2 size={16} className="animate-spin" /> Starting checkout…
        </>
      ) : (
        'Continue to payment'
      )}
    </button>
  );
}
