'use client';

import { AlertTriangle, Loader2 } from 'lucide-react';
import ShippingCharge from '@/components/checkout/ShippingCharge';
import { shipWeekDays } from '@/lib/delivery-limit';
import { deliveryServiceLabel, salesTaxLineLabel, type DeliveryService } from '@/lib/pricing';
import { formatCurrency } from '@/lib/utils';
import type { FulfillmentDetails } from '@/types';
import type { CheckoutSessionInfo } from './checkout-types';
import { BackButton, ErrorNotice, ExpressSweetsNote, StepHeading } from './CheckoutParts';

interface PaymentStepProps {
  sessionInfo: CheckoutSessionInfo;
  fulfillment: FulfillmentDetails | null;
  /** The delivery service saved with the payment session (null for pickup). */
  paymentService: DeliveryService | null;
  picklesOnly: boolean;
  paying: boolean;
  verifying: boolean;
  cardReady: boolean;
  applePayReady: boolean;
  paymentError: string;
  onBack: () => void;
  onCardPay: () => void;
  onApplePay: () => void;
}

/** Step 4: the amount due and the Square card / Apple Pay form. */
export default function PaymentStep(props: PaymentStepProps) {
  const { sessionInfo, fulfillment, paymentService, paying, verifying, paymentError } = props;
  return (
    <div className="space-y-6">
      <BackButton onClick={props.onBack} disabled={paying} />
      <StepHeading title="Step 4" subtitle="Payment method" />

      <div className="card p-4 space-y-1.5">
        <div className="flex justify-between font-body text-sm text-brand-charcoal/60">
          <span>Subtotal</span>
          <span>{formatCurrency(sessionInfo.subtotal)}</span>
        </div>
        {paymentService && (
          <ShippingCharge label={deliveryServiceLabel(paymentService, sessionInfo.shippingMethod)}
            shipping={sessionInfo.shipping} quote={sessionInfo.shippingQuote} />
        )}
        {paymentService && !props.picklesOnly && <ExpressSweetsNote />}
        {fulfillment?.type === 'delivery' && fulfillment.shipWeek && (
          <p className="font-body text-sm text-brand-charcoal/80">Ships <strong>{shipWeekDays(fulfillment.shipWeek)}</strong></p>
        )}
        <div className="flex justify-between font-body text-sm text-brand-charcoal/60">
          <span>{salesTaxLineLabel(sessionInfo.tax)}</span>
          <span>{formatCurrency(sessionInfo.tax)}</span>
        </div>
        <div className="flex justify-between items-center pt-1.5 border-t border-brand-cream-dark">
          <span className="font-body text-sm text-brand-charcoal/60">Amount due</span>
          <span className="font-display text-xl font-bold text-brand-maroon">
            {formatCurrency(sessionInfo.total)}
          </span>
        </div>
      </div>

      {sessionInfo.appId && sessionInfo.locationId ? (
        <>
          {props.applePayReady && (
            <div className="space-y-3">
              <button
                onClick={props.onApplePay}
                disabled={paying}
                className="w-full h-12 rounded-lg bg-black text-white font-body font-medium flex items-center justify-center gap-2 disabled:opacity-60"
                aria-label="Pay with Apple Pay"
              >
                Pay with Apple Pay
              </button>
              <div className="flex items-center gap-3">
                <div className="flex-1 h-px bg-brand-cream-dark" />
                <span className="font-body text-xs text-brand-charcoal/40">or pay by card</span>
                <div className="flex-1 h-px bg-brand-cream-dark" />
              </div>
            </div>
          )}

          <div className="card p-5 space-y-4">
            <label className="label-text">Card details</label>
            <div id="square-card-container" className="min-h-[44px]" />
            {!props.cardReady && !paymentError && (
              <p className="font-body text-xs text-brand-charcoal/40 flex items-center gap-1.5">
                <Loader2 size={12} className="animate-spin" /> Loading secure payment form…
              </p>
            )}
            <p className="font-body text-xs text-brand-charcoal/40">
              Payments are processed securely by Square. We never see your card number.
            </p>
          </div>

          {paymentError && <ErrorNotice message={paymentError} />}

          <button
            onClick={props.onCardPay}
            disabled={!props.cardReady || paying}
            className="btn-primary w-full gap-2"
          >
            {paying ? (
              <>
                <Loader2 size={16} className="animate-spin" />{' '}
                {verifying ? 'Waiting for your bank…' : 'Processing payment…'}
              </>
            ) : (
              `Pay ${formatCurrency(sessionInfo.total)}`
            )}
          </button>

          {/* A 3-D Secure challenge opens the bank's own window. Say so, or a
              long silent wait reads as a frozen page and the customer bails. */}
          {verifying && (
            <p className="font-body text-xs text-brand-charcoal/60 text-center">
              Your bank may ask you to confirm this payment. Please complete
              that step — don&apos;t close or refresh this page.
            </p>
          )}
        </>
      ) : (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 text-center space-y-2">
          <AlertTriangle size={22} className="text-amber-600 mx-auto" />
          <p className="font-body text-sm text-amber-800 font-semibold">
            Online payment is being set up.
          </p>
          <p className="font-body text-sm text-amber-700">
            We can&apos;t take card payments just yet. Please reach out on WhatsApp to complete
            your order — your cart is saved.
          </p>
        </div>
      )}
    </div>
  );
}
