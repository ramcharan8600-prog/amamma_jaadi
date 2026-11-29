'use client';

import { Trash2 } from 'lucide-react';
import ShippingCharge from '@/components/checkout/ShippingCharge';
import { salesTaxLineLabel, type OrderTotals, type ShippingQuote } from '@/lib/pricing';
import { formatCurrency } from '@/lib/utils';
import type { AddOnOffer } from '@/lib/checkout-offers';
import type { CouponBenefit } from '@/lib/coupons';
import type { CartItem, FulfillmentType } from '@/types';
import { AmountLine, DeliveryTastePackOffer, ExpressSweetsNote, ItemLabel, StepHeading, TotalLine } from './CheckoutParts';

interface CartStepProps {
  items: CartItem[];
  totals: OrderTotals;
  shippingQuote: ShippingQuote;
  fulfillmentType: FulfillmentType | null;
  deliveryState: string;
  serviceLabel: string;
  /** The state's group is known, so the fee is real. */
  shippingKnown: boolean;
  showExpressNote: boolean;
  promoCode: string;
  promoMsg: string;
  promoApplying: boolean;
  appliedCoupon: CouponBenefit | null;
  onPromoCodeChange: (code: string) => void;
  onApplyPromo: () => void;
  tastePackOffer: AddOnOffer | null;
  offerDisabled: boolean;
  onAddTastePack: () => void;
  onRemoveItem: (item: CartItem) => void;
  onContinue: () => void;
}

/** Step 1: cart overview, promo code and the delivery Taste Pack offer. */
export default function CartStep(props: CartStepProps) {
  const { items, totals, fulfillmentType, promoApplying, appliedCoupon, tastePackOffer } = props;
  return (
    <div className="space-y-6">
      <StepHeading title="Step 1" subtitle="Cart overview" />

      <div className="card p-4 space-y-3">
        {items.map((item) => (
          <div
            key={`${item.productId}-${item.selectedTier}-${item.selectedVariant ?? ''}`}
            className="flex justify-between items-start gap-3 font-body text-sm"
          >
            <ItemLabel item={item} />
            <div className="flex items-center gap-3 shrink-0">
              <span className="font-medium text-brand-charcoal">
                {formatCurrency(item.lineTotal)}
              </span>
              <button
                onClick={() => props.onRemoveItem(item)}
                aria-label={`Remove ${item.product.name}`}
                className="text-brand-charcoal/30 hover:text-red-500 transition-colors"
              >
                <Trash2 size={16} />
              </button>
            </div>
          </div>
        ))}
        <div className="border-t border-brand-cream-dark pt-3 space-y-1.5">
          <AmountLine label="Subtotal">{formatCurrency(totals.subtotal)}</AmountLine>
          {fulfillmentType === 'delivery' && (props.shippingKnown ? (
            <ShippingCharge label={props.serviceLabel} shipping={totals.shipping} quote={props.shippingQuote} />
          ) : (
            <AmountLine label="Shipping estimate (select a state to confirm)">—</AmountLine>
          ))}
          {fulfillmentType === 'delivery' && props.showExpressNote && <ExpressSweetsNote />}
          <AmountLine label={salesTaxLineLabel(totals.tax)}>{formatCurrency(totals.tax)}</AmountLine>
          <TotalLine total={totals.total} />
        </div>
      </div>

      <div className="card p-4 space-y-2">
        <label htmlFor="promo-code" className="label-text mb-0">Promo code</label>
        <div className="flex gap-2">
          <input
            id="promo-code"
            type="text"
            autoComplete="off"
            value={props.promoCode}
            disabled={promoApplying}
            onChange={(e) => props.onPromoCodeChange(e.target.value)}
            placeholder="Enter code"
            className="input-field flex-1"
          />
          <button
            type="button"
            onClick={props.onApplyPromo}
            disabled={!props.promoCode.trim() || promoApplying}
            className="btn-secondary px-5"
          >
            {promoApplying ? '...' : 'Apply'}
          </button>
        </div>
        {props.promoMsg && (
          <p className={`font-body text-xs ${appliedCoupon ? 'text-green-600 font-medium' : 'text-brand-charcoal/60'}`}>
            {props.promoMsg}
          </p>
        )}
        {tastePackOffer && (
          <DeliveryTastePackOffer offer={tastePackOffer} disabled={props.offerDisabled} onAdd={props.onAddTastePack} />
        )}
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <a href="/sweets" className="btn-secondary flex-1 text-center">
          + Add more items
        </a>
        <button disabled={promoApplying} onClick={props.onContinue} className="btn-primary flex-1">
          Continue
        </button>
      </div>
    </div>
  );
}
