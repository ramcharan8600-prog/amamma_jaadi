'use client';

import { AlertTriangle } from 'lucide-react';
import AddressAutocomplete from '@/components/checkout/AddressAutocomplete';
import ShippingCharge from '@/components/checkout/ShippingCharge';
import type { ResolvedAddress } from '@/lib/address-autocomplete';
import { DELIVERY_QUEUE_NOTICE } from '@/lib/constants';
import { FESTIVAL_SHIP_WEEKS, shipWeekDays } from '@/lib/delivery-limit';
import { isValidPhone, PHONE_ERROR } from '@/lib/contact-validation';
import { DELIVERY_STATE_OPTIONS, salesTaxLineLabel, type OrderTotals, type ShippingQuote } from '@/lib/pricing';
import { formatCurrency } from '@/lib/utils';
import type { AddOnOffer } from '@/lib/checkout-offers';
import {
  AmountLine, BackButton, ContinueToPaymentButton, DeliveryTastePackOffer, ErrorNotice, ExpressSweetsNote,
  StepHeading, TotalLine,
} from './CheckoutParts';
import type { DeliveryForm } from './useCheckoutForms';
import type { TrackStep } from './useCheckoutTelemetry';

interface DeliveryDetailsStepProps {
  form: DeliveryForm;
  totals: OrderTotals;
  shippingQuote: ShippingQuote;
  serviceLabel: string;
  /** The state's group is known, so the fee is real. */
  shippingKnown: boolean;
  showExpressNote: boolean;
  deliveryWeeks: Array<{ week: string; full: boolean }>;
  currentShipWeek: string;
  shipWeek: string;
  onShipWeekChange: (week: string) => void;
  minimumShortfall: number;
  minimumSubtotal: number;
  restrictionMessage: string | null;
  tastePackOffer: AddOnOffer | null;
  offerDisabled: boolean;
  onAddTastePack: () => void;
  nearbyPickupCity: string | undefined;
  switchToPickupDisabled: boolean;
  onSwitchToPickup: () => void;
  onAddressSelected: (address: ResolvedAddress) => void;
  submitError: string;
  submitting: boolean;
  canSubmit: boolean;
  trackStep: TrackStep;
  onBack: () => void;
  onSubmit: () => void;
}

/** Step 3 for delivery: contact, address, shipment week and the delivery fee. */
export default function DeliveryDetailsStep(props: DeliveryDetailsStepProps) {
  const { form, totals, deliveryWeeks, currentShipWeek, shipWeek, tastePackOffer } = props;
  const showPhoneError = Boolean(form.phone) && !isValidPhone(form.phone) &&
    (form.phoneTouched || form.phone.length >= 10);
  return (
    <div className="space-y-6">
      <BackButton onClick={props.onBack} />
      <StepHeading title="Step 3" subtitle="Delivery details" />

      {/* The weekly dispatch note (moved here from Step 2, owner 2026-10-18). */}
      {DELIVERY_QUEUE_NOTICE && (
        <div role="note" className="bg-green-50 border border-green-200 rounded-xl p-4">
          <p className="font-body text-sm text-green-800 font-semibold">{DELIVERY_QUEUE_NOTICE}</p>
        </div>
      )}

      <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="delivery-name" className="label-text">Your Name <span aria-hidden="true">*</span></label>
          <input
            id="delivery-name"
            type="text"
            value={form.name}
            onChange={(e) => form.setName(e.target.value)}
            className="input-field"
            placeholder="Full name"
            required
            autoComplete="name"
          />
        </div>
        <div>
          <label htmlFor="delivery-phone" className="label-text">Phone Number <span aria-hidden="true">*</span></label>
          <input
            id="delivery-phone"
            type="tel"
            inputMode="numeric"
            value={form.phone}
            onChange={(e) => form.setPhone(e.target.value.replace(/\D/g, ''))}
            onBlur={() => form.setPhoneTouched(true)}
            className="input-field"
            placeholder="(xxx) xxx-xxxx"
            aria-invalid={Boolean(form.phone && !isValidPhone(form.phone))}
            aria-describedby={showPhoneError ? 'delivery-phone-error' : undefined}
            required
            autoComplete="tel"
          />
          {showPhoneError && (
            <p id="delivery-phone-error" className="font-body text-xs text-red-600 mt-1">{PHONE_ERROR}</p>
          )}
        </div>
      </div>

      <div>
        <label htmlFor="delivery-email" className="label-text">Email <span aria-hidden="true">*</span></label>
        <input
          id="delivery-email"
          type="email"
          value={form.email}
          onChange={(e) => form.setEmail(e.target.value)}
          className="input-field"
          placeholder="you@example.com"
          required
          autoComplete="email"
        />
      </div>

      <div>
        <label htmlFor="delivery-address-line1" className="label-text">Address Line 1</label>
        <AddressAutocomplete
          id="delivery-address-line1"
          value={form.addressLine1}
          onChange={form.setAddressLine1}
          onSelect={props.onAddressSelected}
          onSuggestionsShown={() => props.trackStep('address_suggestions_shown')}
          className="input-field"
          placeholder="Street address"
          autoComplete="shipping address-line1"
        />
      </div>

      <div>
        <label htmlFor="delivery-address-line2" className="label-text">
          Address Line 2 <span className="text-brand-charcoal/40">(optional)</span>
        </label>
        <input
          id="delivery-address-line2"
          type="text"
          value={form.addressLine2}
          onChange={(e) => form.setAddressLine2(e.target.value)}
          className="input-field"
          placeholder="Apt, suite, unit, building, floor"
          autoComplete="shipping address-line2"
        />
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-[minmax(0,1fr)_12rem_8rem_6rem] gap-4">
        <div className="min-w-0">
          <label htmlFor="delivery-city" className="label-text">City</label>
          <input
            id="delivery-city"
            type="text"
            value={form.city}
            onChange={(e) => form.setCity(e.target.value)}
            className="input-field"
            autoComplete="shipping address-level2"
          />
        </div>
        <div>
          <label htmlFor="delivery-state" className="label-text">State</label>
          <select
            id="delivery-state"
            name="shipping-state"
            value={form.state}
            onChange={(e) => form.setState(e.currentTarget.value)}
            className="input-field"
            required
            autoComplete="shipping address-level1"
          >
            <option value="" disabled>Select state</option>
            {DELIVERY_STATE_OPTIONS.map(({ code, name }) => (
              <option key={code} value={code}>{name}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="delivery-zip" className="label-text">ZIP</label>
          <input
            id="delivery-zip"
            type="text"
            value={form.zip}
            onChange={(e) => form.setZip(e.target.value)}
            className="input-field"
            inputMode="numeric"
            autoComplete="shipping postal-code"
            maxLength={10}
            placeholder="12345"
            required
          />
        </div>
        <div>
          <label htmlFor="delivery-country" className="label-text">Country</label>
          <input
            id="delivery-country"
            type="text"
            value="USA"
            readOnly
            aria-readonly="true"
            className="input-field bg-brand-cream/60"
          />
        </div>
      </div>

      <p className="font-body text-xs text-brand-charcoal/50 -mt-3">
        Alaska and Hawaii require a manual shipping quote. Please contact us before ordering.
      </p>

      {deliveryWeeks.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="label-text">Choose your shipment week</legend>
          <p className="font-body text-xs text-brand-charcoal/60 -mt-1 mb-1">
            Your sweets are freshly made and shipped on the Monday/Tuesday of the week you choose.
          </p>
          {[
            ...(currentShipWeek ? [{ week: currentShipWeek, full: true, current: true }] : []),
            ...deliveryWeeks.map((w) => ({ ...w, current: false })),
          ].map((w) => (
            <label
              key={w.week}
              className={`flex items-center gap-3 rounded-xl border p-3 font-body text-sm ${w.full
                ? 'border-brand-cream-dark bg-brand-cream/40 text-brand-charcoal/50 cursor-not-allowed'
                : shipWeek === w.week ? 'border-brand-maroon bg-brand-cream cursor-pointer' : 'border-brand-cream-dark cursor-pointer hover:border-brand-maroon/50'}`}
            >
              <input
                type="radio"
                name="ship-week"
                value={w.week}
                checked={!w.full && shipWeek === w.week}
                disabled={w.full}
                onChange={() => props.onShipWeekChange(w.week)}
                className="h-4 w-4 accent-brand-maroon"
              />
              <span className="flex-1">
                <span className="font-semibold">Ships {shipWeekDays(w.week)}</span>
                {w.full && <strong className="ml-1 font-bold text-brand-maroon whitespace-nowrap">(SOLD OUT)</strong>}
                {!w.full && FESTIVAL_SHIP_WEEKS[w.week] && (
                  <span className="block sm:inline sm:ml-2 text-brand-maroon">
                    <span aria-hidden="true">🪔</span> <strong className="font-bold">{FESTIVAL_SHIP_WEEKS[w.week]}</strong> · Taking pre-orders
                  </span>
                )}
              </span>
            </label>
          ))}
        </fieldset>
      )}

      {props.minimumShortfall > 0 && (
        <div className="flex items-start gap-2.5 bg-amber-50 border border-amber-200 rounded-xl p-3.5">
          <AlertTriangle size={18} className="text-amber-600 shrink-0 mt-0.5" />
          <p className="font-body text-sm text-amber-800">
            A minimum product subtotal of {formatCurrency(props.minimumSubtotal)} is required
            for delivery to this state. Add{' '}
            <strong>{formatCurrency(props.minimumShortfall)}</strong> more to continue.
          </p>
        </div>
      )}

      {props.restrictionMessage && <ErrorNotice message={props.restrictionMessage} />}

      {tastePackOffer && (
        <DeliveryTastePackOffer offer={tastePackOffer} disabled={props.offerDisabled} onAdd={props.onAddTastePack} />
      )}

      {/* No totals while an item can't be delivered here: there is nothing to pay. */}
      {props.shippingKnown && !props.restrictionMessage && (
        <div className="card p-4 space-y-1.5">
          <AmountLine label="Subtotal">{formatCurrency(totals.subtotal)}</AmountLine>
          <ShippingCharge label={props.serviceLabel} shipping={totals.shipping} quote={props.shippingQuote} />
          {props.showExpressNote && <ExpressSweetsNote />}
          {props.nearbyPickupCity && (
            <div className="font-body text-xs text-green-800 space-y-1 py-2">
              <p className="font-bold">
                {totals.shipping > 0 ? `Save ${formatCurrency(totals.shipping)} with free pickup` : 'Free pickup is also available'}
              </p>
              <p>Our {props.nearbyPickupCity} pickup point is closest to your delivery ZIP.</p>
              <button type="button" onClick={props.onSwitchToPickup} disabled={props.switchToPickupDisabled}
                className="font-bold underline underline-offset-2 disabled:opacity-50">
                Pick up for free →
              </button>
            </div>
          )}
          <AmountLine label={salesTaxLineLabel(totals.tax)}>{formatCurrency(totals.tax)}</AmountLine>
          <TotalLine total={totals.total} />
        </div>
      )}

      {props.submitError && <ErrorNotice message={props.submitError} />}

      <ContinueToPaymentButton onClick={props.onSubmit} disabled={!props.canSubmit || props.submitting}
        submitting={props.submitting} />
    </div>
  );
}
