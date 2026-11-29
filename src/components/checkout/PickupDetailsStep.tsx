'use client';

import { ChevronDown } from 'lucide-react';
import PickupDateCalendar from '@/components/checkout/PickupDateCalendar';
import { pickupWindowLabel } from '@/data/products';
import { daysBetween } from '@/lib/checkout-funnel';
import { isValidPhone, PHONE_ERROR } from '@/lib/contact-validation';
import { salesTaxLineLabel, type OrderTotals } from '@/lib/pricing';
import { formatCurrency } from '@/lib/utils';
import type { AddOnOffer } from '@/lib/checkout-offers';
import type { CartItem, PickupLocation } from '@/types';
import {
  AmountLine, BackButton, ContinueToPaymentButton, ErrorNotice, ItemLabel, StepHeading, TotalLine,
} from './CheckoutParts';
import type { PickupForm } from './useCheckoutForms';
import type { TrackStep } from './useCheckoutTelemetry';

interface PickupDetailsStepProps {
  form: PickupForm;
  items: CartItem[];
  totals: OrderTotals;
  bounds: { min: string; max: string; today: string };
  soldOutDates: string[];
  dateError: string | null;
  showDateError: boolean;
  /** Days of notice set by what the customer chose from the shop (banner). */
  bannerLeadDays: number;
  leadProductNames: string;
  tastePackOffer: AddOnOffer | null;
  offerDisabled: boolean;
  onAddTastePack: () => void;
  locations: PickupLocation[];
  nearbyZip: string | undefined;
  selectedLocation: PickupLocation | null | undefined;
  /** The blue "Order total" opens a line-by-line breakdown. */
  showBreakdown: boolean;
  onToggleBreakdown: () => void;
  submitError: string;
  clearSubmitError: () => void;
  submitting: boolean;
  canSubmit: boolean;
  trackStep: TrackStep;
  onBack: () => void;
  onSubmit: () => void;
}

/** Step 3 for pickup: date, location, contact details. */
export default function PickupDetailsStep(props: PickupDetailsStepProps) {
  const { form, totals, bounds, tastePackOffer, selectedLocation } = props;
  const { showBreakdown } = props;
  const showPhoneError = Boolean(form.phone) && !isValidPhone(form.phone) &&
    (form.phoneTouched || form.phone.length >= 10);
  return (
    <div className="space-y-6">
      <BackButton onClick={props.onBack} />
      <StepHeading title="Step 3" subtitle="Pickup details" />

      {props.bannerLeadDays > 0 && (
        <p className="font-body text-sm text-amber-800">
          {props.bannerLeadDays >= 2
            ? `Your order contains ${props.leadProductNames} (needs 2 days prep time). Please select the day after tomorrow or a later date for pickup.`
            : `Your order contains ${props.leadProductNames} (needs 1 day prep time). Please select tomorrow or a later date for pickup.`}
        </p>
      )}

      <div>
        <label htmlFor="pickup-date" className="label-text">Pickup Date</label>
        <PickupDateCalendar
          id="pickup-date"
          value={form.date}
          min={bounds.min}
          max={bounds.max}
          today={bounds.today}
          soldOut={props.soldOutDates}
          invalid={props.showDateError}
          describedBy={props.showDateError ? 'pickup-date-error' : undefined}
          onChange={(date) => {
            props.trackStep('pickup_date_chosen', String(daysBetween(bounds.today, date)));
            form.setDate(date);
            form.setDateTouched(true);
            form.setNow(new Date());
            props.clearSubmitError();
          }}
          onClose={() => form.setDateTouched(true)}
        />
        {props.showDateError && (
          <p id="pickup-date-error" role="alert" className="text-red-500 text-xs mt-1">{props.dateError}</p>
        )}
        {tastePackOffer && (
          <div data-testid="pickup-taste-pack-offer" className="mt-3 flex items-center justify-between gap-3 bg-brand-gold/10 border border-brand-gold/30 rounded-lg px-3 py-2 font-body text-sm">
            <p className="text-brand-charcoal">
              Your pickup date gives our chef time to make Bobbatlu fresh.{' '}
              Add a <strong>Delicious {tastePackOffer.product.name} ({tastePackOffer.tier} pcs)</strong> {formatCurrency(tastePackOffer.price)} →
            </p>
            <button type="button" disabled={props.offerDisabled}
              className="btn-primary shrink-0 text-xs py-1.5 px-3"
              onClick={props.onAddTastePack}>
              Add
            </button>
          </div>
        )}
      </div>

      <div>
        <label htmlFor="pickup-location" className="label-text">Pickup Location</label>
        <select
          id="pickup-location"
          value={form.locationId}
          onChange={(e) => form.setLocationId(e.target.value)}
          className="input-field"
        >
          <option value="">Select a location</option>
          {props.locations.map((loc) => (
            <option key={loc.id} value={loc.id}>
              {loc.name}{props.nearbyZip === loc.zip ? ' — Closest to your ZIP' : ''}
            </option>
          ))}
        </select>
        {selectedLocation && (
          <p className="font-body text-xs text-brand-charcoal/60 mt-2 bg-brand-cream rounded-lg p-3">
            📍 {selectedLocation.address}, {selectedLocation.city}, {selectedLocation.state}{' '}
            {selectedLocation.zip}
          </p>
        )}
      </div>

      <div>
        <p className="font-body text-sm text-brand-charcoal">
          Free pickup ·{' '}
          <button
            type="button"
            onClick={props.onToggleBreakdown}
            aria-expanded={showBreakdown}
            aria-controls="pickup-total-breakdown"
            className="inline-flex items-center gap-1 text-blue-700 underline underline-offset-2 hover:text-blue-800"
          >
            Order total: <strong>{formatCurrency(totals.total)}</strong>
            <ChevronDown size={14} aria-hidden="true" className={`transition-transform ${showBreakdown ? 'rotate-180' : ''}`} />
          </button>
        </p>
        {showBreakdown && (
          <div id="pickup-total-breakdown" className="card p-4 mt-2 space-y-3">
            {props.items.map((item) => (
              <div
                key={`${item.productId}-${item.selectedTier}-${item.selectedVariant ?? ''}`}
                className="flex justify-between items-start gap-3 font-body text-sm"
              >
                <ItemLabel item={item} />
                <span className="font-medium text-brand-charcoal shrink-0">{formatCurrency(item.lineTotal)}</span>
              </div>
            ))}
            <div className="border-t border-brand-cream-dark pt-3 space-y-1.5">
              <AmountLine label="Subtotal">{formatCurrency(totals.subtotal)}</AmountLine>
              <AmountLine label="Pickup">FREE</AmountLine>
              <AmountLine label={salesTaxLineLabel(totals.tax)}>{formatCurrency(totals.tax)}</AmountLine>
              <TotalLine total={totals.total} />
            </div>
          </div>
        )}
      </div>

      {form.locationId && (
        <div className="bg-[#F7F0DF] border border-[#DDC795] rounded-xl p-4">
          <p className="font-body text-sm text-[#5A4524]">
            Please pick up your orders between{' '}
            <span className="font-semibold">{selectedLocation ? pickupWindowLabel(selectedLocation) : '6:30 PM and 12:45 AM'}</span> at the selected pickup
            location.
          </p>
        </div>
      )}

      <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="pickup-name" className="label-text">Your Name <span aria-hidden="true">*</span></label>
          <input
            id="pickup-name"
            type="text"
            value={form.name}
            onChange={(e) => form.setName(e.target.value)}
            placeholder="Full name"
            className="input-field"
            required
            autoComplete="name"
          />
        </div>
        <div>
          <label htmlFor="pickup-phone" className="label-text">Phone Number <span aria-hidden="true">*</span></label>
          <input
            id="pickup-phone"
            type="tel"
            inputMode="numeric"
            value={form.phone}
            onChange={(e) => form.setPhone(e.target.value.replace(/\D/g, ''))}
            onBlur={() => form.setPhoneTouched(true)}
            placeholder="(xxx) xxx-xxxx"
            className="input-field"
            aria-invalid={Boolean(form.phone && !isValidPhone(form.phone))}
            aria-describedby={showPhoneError ? 'pickup-phone-error' : undefined}
            required
            autoComplete="tel"
          />
          {showPhoneError && (
            <p id="pickup-phone-error" className="font-body text-xs text-red-600 mt-1">{PHONE_ERROR}</p>
          )}
        </div>
      </div>

      <div>
        <label htmlFor="pickup-email" className="label-text">Email Address <span aria-hidden="true">*</span></label>
        <input
          id="pickup-email"
          type="email"
          value={form.email}
          onChange={(e) => form.setEmail(e.target.value)}
          placeholder="you@example.com"
          className="input-field"
          required
          autoComplete="email"
        />
        <p className="font-body text-xs text-brand-charcoal/50 mt-1">
          Order confirmation will be sent to this email.
        </p>
      </div>

      {props.submitError && <ErrorNotice message={props.submitError} />}

      <ContinueToPaymentButton onClick={props.onSubmit} disabled={!props.canSubmit || props.submitting}
        submitting={props.submitting} />
    </div>
  );
}
