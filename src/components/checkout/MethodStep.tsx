'use client';

import { MapPin, Truck } from 'lucide-react';
import { DELIVERY_PAUSED_ERROR } from '@/lib/shipping-groups';
import { DELIVERY_WEEK_FULL_ERROR } from '@/lib/delivery-limit';
import type { Product } from '@/types';
import { BackButton, StepHeading } from './CheckoutParts';

interface MethodStepProps {
  pickupOnlyProduct: Product | undefined;
  deliveryClosed: boolean;
  allDeliveryPaused: boolean;
  deliveryWeekFull: boolean;
  onBack: () => void;
  onPickup: () => void;
  onDelivery: () => void;
}

/** Step 2: pickup or delivery. */
export default function MethodStep(props: MethodStepProps) {
  const { pickupOnlyProduct, deliveryClosed } = props;
  return (
    <div className="space-y-6">
      <BackButton onClick={props.onBack} />
      <StepHeading title="Step 2" subtitle="How would you like to receive your order?" />
      <div className="grid sm:grid-cols-2 gap-4">
        <button
          onClick={props.onPickup}
          className="card p-6 text-left hover:border-brand-maroon transition-colors group"
        >
          <MapPin size={28} className="text-brand-maroon mb-3 group-hover:scale-110 transition-transform" />
          <h3 className="font-display text-xl font-semibold text-brand-charcoal">Pickup</h3>
          <p className="font-body text-sm text-brand-charcoal/60 mt-1">
            <strong className="font-bold text-brand-charcoal">FREE</strong> — same-day pickup on eligible orders placed on or before 1:30 PM Central, or schedule for a later date.
            <br />
            Pick-up from our partner locations in{' '}
            <strong className="font-semibold text-[1.1em] leading-[inherit] text-brand-charcoal">Frisco</strong>,{' '}
            <strong className="font-semibold text-[1.1em] leading-[inherit] text-brand-charcoal">Irving</strong> or{' '}
            <strong className="font-semibold text-[1.1em] leading-[inherit] text-brand-charcoal">Plano</strong>
          </p>
        </button>
        <button
          onClick={() => {
            if (pickupOnlyProduct || deliveryClosed) return;
            props.onDelivery();
          }}
          disabled={!!pickupOnlyProduct || deliveryClosed}
          className="card p-6 text-left hover:border-brand-maroon transition-colors group disabled:opacity-60 disabled:cursor-not-allowed disabled:hover:border-brand-cream-dark"
        >
          <Truck size={28} className="text-brand-maroon mb-3 group-hover:scale-110 transition-transform" />
          <h3 className="font-display text-xl font-semibold text-brand-charcoal">Delivery</h3>
          {pickupOnlyProduct ? (
            <p className="font-body text-sm text-brand-maroon mt-1">
              Not available for this cart: <strong>{pickupOnlyProduct.name}</strong> is pickup only.
              Remove it to have your order delivered.
            </p>
          ) : props.allDeliveryPaused ? (
            <p className="font-body text-sm text-brand-maroon mt-1">{DELIVERY_PAUSED_ERROR}</p>
          ) : props.deliveryWeekFull ? (
            <p className="font-body text-sm text-brand-maroon mt-1">{DELIVERY_WEEK_FULL_ERROR}</p>
          ) : (
            <p className="font-body text-sm text-brand-charcoal/60 mt-1">
              Nationwide shipping with destination-based rates shown before payment.
            </p>
          )}
        </button>
      </div>
    </div>
  );
}
