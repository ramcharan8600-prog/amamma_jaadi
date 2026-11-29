'use client';

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Clock, ArrowLeft, AlertTriangle, CheckCircle2, Package } from 'lucide-react';
import { useCartStore } from '@/store/cart';
import { DELIVERY_STATE_OPTIONS } from '@/lib/pricing';
import {
  cartShippingType, DELIVERY_SERVICES, DELIVERY_ZONE_PAUSED_ERROR, groupCartError, groupForState,
  RATE_CARD_UNAVAILABLE_ERROR, STATE_NOT_SERVED_ERROR, stateDeliveryError, type DeliveryService,
} from '@/lib/shipping-groups';
import { DELIVERY_WEEK_FULL_ERROR, SHIP_WEEK_UNAVAILABLE_ERROR } from '@/lib/delivery-limit';
import { cartLines, trackFunnel } from '@/lib/analytics';
import {
  ACTIVE_PICKUP_LOCATIONS,
  getPickupLocationById,
  getTotalPieces as calculateTotalPieces,
  getProductById,
} from '@/data/products';
import { invalidateStock } from '@/hooks/useStock';
import { getNearbyPickup } from '@/lib/nearby-pickup';
import ShopClosed from '@/components/layout/ShopClosed';
import { SHOP_CLOSED } from '@/lib/constants';
import { couponBenefitLabel, type CouponBenefit } from '@/lib/coupons';
import { getPickupDateBounds, getPickupDateError, getNextPickupRefreshDelay, isPickupClosedDate, getPickupLeadDays, productPickupLeadDays } from '@/lib/pickup-date';
import { daysBetween } from '@/lib/checkout-funnel';
import { isValidCustomerName, isValidEmail, isValidPhone, normalizeUsPhone } from '@/lib/contact-validation';
import {
  getDeliveryMinimumSubtotal,
  getDeliveryMinimumShortfall,
  isSupportedDeliveryState,
  deliveryRestriction,
  deliveryService,
  deliveryServiceLabel,
  hasMiniCombo,
} from '@/lib/pricing';
import { deliveryTastePackOffer, pickupTastePackOffer } from '@/lib/checkout-offers';
import PaymentRecoveryPanel from '@/components/checkout/PaymentRecoveryPanel';
import CartStep from '@/components/checkout/CartStep';
import MethodStep from '@/components/checkout/MethodStep';
import PickupDetailsStep from '@/components/checkout/PickupDetailsStep';
import DeliveryDetailsStep from '@/components/checkout/DeliveryDetailsStep';
import PaymentStep from '@/components/checkout/PaymentStep';
import { StepIndicator } from '@/components/checkout/CheckoutParts';
import type { CheckoutSessionInfo, Step } from '@/components/checkout/checkout-types';
import { useCheckoutTelemetry } from '@/components/checkout/useCheckoutTelemetry';
import { useDeliveryAvailability, useSoldOutDates } from '@/components/checkout/useCheckoutAvailability';
import { useCheckoutPricing } from '@/components/checkout/useCheckoutPricing';
import { useDeliveryForm, usePickupForm } from '@/components/checkout/useCheckoutForms';
import { useSquarePayment } from '@/components/checkout/useSquarePayment';
import type { ResolvedAddress } from '@/lib/address-autocomplete';
import { SOLD_OUT_DATE_ERROR } from '@/lib/sold-out-dates';
import {
  forgetPendingPayment, PENDING_PAYMENT_KEY, readPendingPayment, type PendingPayment,
} from '@/lib/payment-recovery';
import type {
  FulfillmentType,
  PickupDetails,
  DeliveryDetails,
  DeliveryShippingMethod,
} from '@/types';

/**
 * While the shop is closed there is no checkout at all: the cart, the forms and
 * the payment step below never render. See SHOP_CLOSED in src/lib/constants.ts.
 * The guard is a wrapper rather than an early return so the hooks underneath
 * are never conditionally skipped.
 *
 * The steps themselves live in src/components/checkout/ (CartStep, MethodStep,
 * PickupDetailsStep, DeliveryDetailsStep, PaymentStep); this file holds the
 * checkout's state and the rules that connect them.
 */
export default function CheckoutPage() {
  if (SHOP_CLOSED) return <ShopClosed />;
  return <CheckoutFlow />;
}

function CheckoutFlow() {
  const [mounted, setMounted] = useState(false);
  const { items, fulfillment, setFulfillment, clearCart, removeItem, addItem } =
    useCartStore();

  const [step, setStep] = useState<Step>('cart');
  const [fulfillmentType, setFulfillmentType] = useState<FulfillmentType | null>(null);
  // Pickup details: the blue "Order total" opens a line-by-line breakdown.
  const [showPickupBreakdown, setShowPickupBreakdown] = useState(false);

  const pickup = usePickupForm();
  const delivery = useDeliveryForm();
  const pickupDate = pickup.date;
  const pickupNow = pickup.now;
  const deliveryState = delivery.state;

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [orderComplete, setOrderComplete] = useState(false);
  const [orderNumber, setOrderNumber] = useState('');

  // Square payment state
  const [sessionInfo, setSessionInfo] = useState<CheckoutSessionInfo | null>(null);

  const [promoCode, setPromoCode] = useState('');
  const [promoMsg, setPromoMsg] = useState('');
  const [promoApplying, setPromoApplying] = useState(false);
  const [appliedCoupon, setAppliedCoupon] = useState<CouponBenefit | null>(null);
  const [paying, setPaying] = useState(false);
  const [paymentError, setPaymentError] = useState('');
  const [pendingPayment, setPendingPayment] = useState<PendingPayment | null>(null);
  const [paymentRequestActive, setPaymentRequestActive] = useState(false);
  const [recoveryStorageError, setRecoveryStorageError] = useState('');
  const checkoutActive = useRef(false);

  const { mark, flushTrail, trackStep, endFunnelVisit, sessionIdRef, sentRef } = useCheckoutTelemetry();
  const {
    rateCard, rateCardLoaded, deliveryWeekFull, deliveryWeeks, currentShipWeek, shipWeek, setShipWeek,
    refreshPausedZones, allDeliveryPaused, deliveryClosed,
  } = useDeliveryAvailability(step, fulfillmentType, trackStep);
  const { soldOutDates, refreshSoldOutDates } = useSoldOutDates(step, fulfillmentType);

  // A customer who closes a hung payment page never triggers any other path —
  // this is the only way that failure is ever recorded.
  useEffect(() => {
    if (step !== 'payment') return;
    const onLeave = () => {
      if (!sentRef.current) flushTrail('abandoned', 'left the payment step');
    };
    window.addEventListener('pagehide', onLeave);
    return () => window.removeEventListener('pagehide', onLeave);
  }, [step, flushTrail, sentRef]);

  useEffect(() => {
    checkoutActive.current = true;
    const restore = () => {
      try {
        const saved = readPendingPayment(window.localStorage);
        // Another tab clearing its reference is not a server result for this
        // tab. Keep checking our existing attempt until it resolves explicitly.
        setPendingPayment(previous => saved ?? previous);
        setRecoveryStorageError('');
      } catch {
        setRecoveryStorageError('We could not read your saved payment reference. Please contact us before paying again, or use a browser with website storage enabled if you have not attempted payment.');
      }
    };
    restore();
    setMounted(true);
    const onStorage = (event: StorageEvent) => {
      if (event.key === PENDING_PAYMENT_KEY) restore();
    };
    window.addEventListener('storage', onStorage);
    return () => { checkoutActive.current = false; window.removeEventListener('storage', onStorage); };
  }, []);

  // Latest cart and totals for the 'Order Completed' analytics event (the cart is cleared right after).
  const funnelRef = useRef<{ items: typeof items; total: number; shipping: number; tax: number }>({ items: [], total: 0, shipping: 0, tax: 0 });

  const fulfillmentTypeRef = useRef('');
  useEffect(() => { fulfillmentTypeRef.current = fulfillmentType ?? ''; }, [fulfillmentType]);

  const completePayment = useCallback((sessionId: string, number: string) => {
    if (!checkoutActive.current) return;
    try {
      const latest = readPendingPayment(window.localStorage);
      if (latest && latest.sessionId !== sessionId) { setPendingPayment(latest); return; }
    } catch { return; }
    try { forgetPendingPayment(window.localStorage, sessionId); } catch { /* Retain reference for safe re-check on reload. */ }
    setPendingPayment(null);
    setOrderNumber(number);
    setOrderComplete(true);
    const paid = funnelRef.current;
    trackFunnel('Order Completed', { order_id: number, products: cartLines(paid.items), value: paid.total, shipping: paid.shipping, tax: paid.tax });
    mark('order_created', number);
    flushTrail('completed');
    trackStep('order_completed', fulfillmentTypeRef.current);
    endFunnelVisit();
    clearCart();
    invalidateStock();
  }, [clearCart, mark, flushTrail, trackStep, endFunnelVisit]);

  const releasePayment = useCallback((sessionId: string, message: string) => {
    if (!checkoutActive.current) return;
    try {
      const latest = readPendingPayment(window.localStorage);
      if (latest && latest.sessionId !== sessionId) { setPendingPayment(latest); return; }
      forgetPendingPayment(window.localStorage, sessionId);
    } catch {
      setRecoveryStorageError('The payment result is known, but this browser could not clear its saved reference. Please contact us before starting another payment.');
      return;
    }
    setPendingPayment(null);
    setSessionInfo(null);
    setPaying(false);
    setStep(fulfillment ? 'details' : 'cart');
    setSubmitError(message);
    setPaymentError(message);
    mark('payment_terminal', message);
  }, [fulfillment, mark]);

  const { cardReady, applePayReady, verifying, handleCardPay, handleApplePay } = useSquarePayment({
    step, sessionInfo, fulfillment, pendingPayment, orderComplete, checkoutActive, mark, flushTrail,
    setPaying, setPaymentError, setPendingPayment, setPaymentRequestActive, completePayment, releasePayment,
  });

  const { subtotal, picklesOnly, comboBoxesOnly, totals, shippingQuote } =
    useCheckoutPricing(mounted, items, fulfillmentType, deliveryState, rateCard);
  const resolvedShippingMethod: DeliveryShippingMethod = 'standard';
  useEffect(() => {
    funnelRef.current = { items, total: totals.total, shipping: totals.shipping, tax: totals.tax };
  }, [items, totals]);
  // One funnel event per step the customer reaches.
  useEffect(() => {
    if (!mounted || items.length === 0) return;
    const event = step === 'cart' ? 'Cart Viewed' : step === 'method' ? 'Checkout Started' : step === 'payment' ? 'Payment Info Entered' : null;
    if (event) trackFunnel(event, { products: cartLines(items), value: step === 'payment' ? totals.total : subtotal });
    // Only a step change should fire; cart edits within a step should not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, mounted]);
  const service = deliveryService(rateCard, deliveryState, picklesOnly, comboBoxesOnly);
  const serviceLabel = deliveryServiceLabel(service);
  // The owner's ghee / no-preservatives note shows on every delivery order with sweets
  // once a state is chosen; pickle-only orders don't get it (owner, 2026-10-10).
  const showExpressNote = !!deliveryState.trim() && !picklesOnly;
  // Step 4 describes the delivery saved with the payment session.
  const savedService = fulfillment?.type === 'delivery' ? fulfillment.shippingService : undefined;
  const paymentService: DeliveryService | null = fulfillment?.type === 'delivery'
    ? typeof savedService === 'string' && (DELIVERY_SERVICES as readonly string[]).includes(savedService)
      ? savedService as DeliveryService
      : deliveryService(rateCard, fulfillment.state, picklesOnly, comboBoxesOnly)
    : null;
  const nearbyPickup = getNearbyPickup(deliveryState, delivery.zip);
  const pickupLocations = nearbyPickup
    ? [...ACTIVE_PICKUP_LOCATIONS].sort((a, b) => Number(b.zip === nearbyPickup.zip) - Number(a.zip === nearbyPickup.zip))
    : ACTIVE_PICKUP_LOCATIONS;

  /** A tapped Google address suggestion fills the rest of the delivery form. */
  const fillDeliveryAddress = (address: ResolvedAddress) => {
    trackStep('address_suggestion_used');
    delivery.setAddressLine1(address.line1);
    if (address.line2) delivery.setAddressLine2(address.line2);
    if (address.city) delivery.setCity(address.city);
    if (DELIVERY_STATE_OPTIONS.some(({ code }) => code === address.state)) delivery.setState(address.state);
    if (address.zip) delivery.setZip(address.zip);
    // Apartment or suite numbers are the detail most often missed; ask for it next.
    if (!address.line2) document.getElementById('delivery-address-line2')?.focus();
  };

  const switchToPickup = () => {
    if (!nearbyPickup || submitting || paying || pendingPayment) return;
    pickup.setName(delivery.name);
    pickup.setPhone(delivery.phone);
    pickup.setEmail(delivery.email);
    trackStep('pickup_chosen');
    setFulfillmentType('pickup');
    setSessionInfo(null);
    sessionIdRef.current = '';
    setPaymentError('');
    setSubmitError('');
    setStep('details');
  };

  // The state's group in the rate card: not served, switched off, or not taking
  // this kind of cart (G6/G8: the 10:10 box and pickles only). Waits for the card.
  const stateSupported = isSupportedDeliveryState(deliveryState);
  const stateError = stateSupported && rateCardLoaded ? stateDeliveryError(rateCard, deliveryState) : null;
  const deliveryGroup = groupForState(rateCard, deliveryState);
  const cartTypeError = stateSupported && deliveryGroup && !stateError
    ? groupCartError(deliveryGroup, cartShippingType(picklesOnly, comboBoxesOnly), hasMiniCombo(items))
    : null;
  const deliveryMinimumShortfall = stateSupported && !stateError && !cartTypeError
    ? getDeliveryMinimumShortfall(subtotal, rateCard, deliveryState, picklesOnly)
    : 0;
  const deliveryMinimumSubtotal = getDeliveryMinimumSubtotal(rateCard, deliveryState, picklesOnly);
  // The fee is only known once the state's group is (never show $0 as "Free" before that).
  const shippingKnown = Boolean(deliveryGroup) && !stateError;
  // A saved cart keeps each product as it was when added; delivery rules come
  // from the current catalog, as on the server.
  const catalogProducts = items.map((item) => getProductById(item.productId) ?? item.product);
  const pickupOnlyProduct = catalogProducts.find((product) => product.pickupOnly);
  // Pickup-only items block delivery outright; other limits wait for a valid state and minimum.
  const deliveryRestrictionMessage = stateError ?? cartTypeError ?? catalogProducts
    .map((product) => product.pickupOnly || (stateSupported && deliveryMinimumShortfall === 0)
      ? deliveryRestriction(product, deliveryState, subtotal)
      : null)
    .find(Boolean) ?? null;
  const totalPieces = useMemo(
    () => (mounted ? calculateTotalPieces(items) : 0),
    [mounted, items]
  );
  const largeOrder = totalPieces > 150;
  // Days of notice the cart needs (Bobbatlu 2, Kova 1); the banner names the
  // items that set it.
  const pickupLeadDays = getPickupLeadDays(items, pickupNow);
  // The prep-time banner is only for what the customer chose from the shop
  // (Bobbatlu, Kova, the 8:8 box). A Taste Pack taken from a checkout offer
  // still needs its notice (the calendar keeps it), but gets no banner.
  const shopItems = items.filter(item => !getProductById(item.productId)?.addOnOnly);
  const bannerLeadDays = getPickupLeadDays(shopItems, pickupNow);
  const nextDayProductNames = Array.from(new Set(
    shopItems.filter(item => productPickupLeadDays(item.productId) === bannerLeadDays).map(item => item.product.name)
  )).join(' and ');
  // Not offered where this state or cart can't be delivered (no group, switched off, box-only group).
  const tastePackOffer = stateError || cartTypeError
    ? null
    : deliveryTastePackOffer({ items, onPaymentStep: step === 'payment', fulfillmentType, deliveryState });
  const pickupBounds = getPickupDateBounds(totalPieces, pickupNow, pickupLeadDays);
  const pickupDateError = getPickupDateError(pickupDate, totalPieces, pickupNow, pickupLeadDays, items)
    ?? (soldOutDates.includes(pickupDate) ? SOLD_OUT_DATE_ERROR : null);
  const showPickupDateError = Boolean(pickupDateError && (pickup.dateTouched || pickupDate));
  const pickupOffer = pickupTastePackOffer({
    items, onPaymentStep: step === 'payment', fulfillmentType, pickupDate, pickupDateError,
    today: pickupBounds.today, now: pickupNow,
  });

  // Checkout step counts — see useCheckoutTelemetry().
  useEffect(() => {
    if (!mounted || items.length === 0) return;
    if (step === 'method') trackStep('method_viewed');
    if (step === 'payment' && fulfillmentType) trackStep('payment_reached', fulfillmentType);
  }, [step, mounted, items.length, fulfillmentType, trackStep]);
  // Sold-out days can't be clicked, so record when the soonest pickup day was
  // sold out on arrival and how many days away the first open day was.
  useEffect(() => {
    if (step !== 'details' || fulfillmentType !== 'pickup' || !soldOutDates.includes(pickupBounds.min)) return;
    let open = pickupBounds.min;
    for (let i = 0; i < 30 && (soldOutDates.includes(open) || isPickupClosedDate(open)); i++) {
      const next = new Date(`${open}T00:00:00Z`);
      next.setUTCDate(next.getUTCDate() + 1);
      open = next.toISOString().slice(0, 10);
    }
    trackStep('pickup_soonest_sold_out', String(daysBetween(pickupBounds.today, open)));
  }, [step, fulfillmentType, soldOutDates, pickupBounds.min, pickupBounds.today, trackStep]);
  const deliveryBlock = step !== 'details' || fulfillmentType !== 'delivery' || !stateSupported || !rateCardLoaded
    ? null
    : stateError === STATE_NOT_SERVED_ERROR ? 'not_served'
    : stateError ? 'paused'
    : cartTypeError ? 'cart_type'
    : deliveryMinimumShortfall > 0 ? 'minimum'
    : deliveryRestrictionMessage ? 'restricted'
    : '';
  const deliveryGroupId = deliveryGroup?.id ?? '';
  useEffect(() => {
    if (deliveryBlock === null) return;
    if (deliveryBlock) trackStep('delivery_blocked', deliveryBlock);
    else trackStep('delivery_fee_shown', deliveryGroupId);
  }, [deliveryBlock, deliveryGroupId, trackStep]);
  // Refresh at the Central-time cutoff or midnight, and when returning to the tab.
  const setPickupNow = pickup.setNow;
  useEffect(() => {
    if (step !== 'details' || fulfillmentType !== 'pickup') return;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      const now = new Date();
      setPickupNow(now);
      timer = setTimeout(refresh, getNextPickupRefreshDelay(now));
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [step, fulfillmentType, setPickupNow]);
  const selectedLocation = useMemo(
    () => (pickup.locationId ? getPickupLocationById(pickup.locationId) : null),
    [pickup.locationId]
  );

  if (!mounted) {
    return (
      <div className="section-padding py-16 text-center">
        <p className="font-body text-brand-charcoal/60">Loading...</p>
      </div>
    );
  }

  if (recoveryStorageError && !orderComplete) {
    return <div className="section-padding py-20 max-w-xl mx-auto space-y-4">
      <h1 className="font-display text-2xl">Payment safety check</h1>
      <p role="alert">{recoveryStorageError}</p>
      <a className="underline" href="https://wa.me/15105745578">Contact Amamma Jaadi</a>
    </div>;
  }

  if (pendingPayment && !orderComplete) {
    return <PaymentRecoveryPanel payment={pendingPayment} submitting={paymentRequestActive}
      onCompleted={completePayment} onReleased={releasePayment} />;
  }

  if (items.length === 0 && !orderComplete) {
    return (
      <div className="section-padding py-24 text-center space-y-4">
        <Package size={48} className="mx-auto text-brand-charcoal/20" />
        <h1 className="font-display text-2xl font-bold text-brand-charcoal">No items to checkout</h1>
        <a href="/sweets" className="btn-primary inline-flex gap-2">
          <ArrowLeft size={16} /> Go to Shop
        </a>
      </div>
    );
  }

  // ── Step 5: order complete ─────────────────────────────────────────
  if (orderComplete) {
    return (
      <div className="section-padding py-24 text-center space-y-6 max-w-lg mx-auto">
        <CheckCircle2 size={64} className="mx-auto text-green-500" />
        <p className="font-body text-xs font-semibold tracking-widest text-brand-gold uppercase">
          Step 5
        </p>
        <h1 className="font-display text-3xl font-bold text-brand-charcoal">Payment Confirmed!</h1>
        <p className="font-body text-brand-charcoal/70">
          {orderNumber ? (
            <>
              Your order number is{' '}
              <span className="font-display font-bold text-brand-maroon">{orderNumber}</span>.{' '}
            </>
          ) : null}
          Your confirmation email has been queued for delivery to your inbox.
        </p>
        <a href="/sweets" className="btn-primary inline-flex gap-2">
          Continue Shopping
        </a>
      </div>
    );
  }

  // ── Promo codes ────────────────────────────────────────────────────
  const applyCoupon = async (code: string, cartItems: typeof items) => {
    if (!code.trim()) return;
    setPromoApplying(true);
    setPromoMsg('');
    try {
      const res = await fetch('/api/coupons/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, items: cartItems }),
      });
      const data = await res.json();
      if (res.ok && data.code) {
        setPromoCode(data.code);
        setAppliedCoupon(data as CouponBenefit);
        setPromoMsg('');
      } else {
        setAppliedCoupon(null);
        setPromoMsg(data.error || "That promo code isn't valid.");
      }
    } catch {
      setAppliedCoupon(null);
      setPromoMsg('Could not verify code. Please try again.');
    }
    setPromoApplying(false);
  };

  // ── Session creation (never used to recover an uncertain payment) ──
  const requestSession = async (
    details: PickupDetails | DeliveryDetails
  ): Promise<{ sessionId: string } | { error: string }> => {
    try {
      const pending = readPendingPayment(window.localStorage);
      if (pending) {
        setPendingPayment(pending);
        return { error: 'Please confirm your existing payment before starting another checkout.' };
      }
      const res = await fetch('/api/payments/create-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items,
          fulfillment: details,
          customerName: details.customerName,
          email: details.email,
          phone: details.phone,
          tax: 0,
          total: subtotal, // reference only — server recomputes authoritatively
          couponCode: appliedCoupon?.code || null,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        return { error: err.error || 'We could not start checkout. Please try again.' };
      }
      const data = await res.json();
      setAppliedCoupon(data.coupon ?? null);
      // Recorded for telemetry so a browser-side failure can be tied back to
      // its payment_sessions row.
      sessionIdRef.current = data.sessionId || '';
      setSessionInfo({
        sessionId: data.sessionId,
        subtotal: Number(data.subtotal ?? 0),
        tax: Number(data.tax ?? 0),
        shipping: Number(data.shipping ?? 0),
        shippingQuote: data.shippingQuote,
        shippingMethod:
          data.shippingMethod === 'expedited'
            ? 'expedited'
            : data.shippingMethod === 'standard'
              ? 'standard'
              : 'ground',
        total: data.totalAmount,
        appId: data.squareEnabled ? data.squareAppId : null,
        locationId: data.squareEnabled ? data.squareLocationId : null,
        environment: data.squareEnvironment === 'production' ? 'production' : 'sandbox',
      });
      return { sessionId: data.sessionId };
    } catch {
      return { error: 'We could not start checkout. Please check your connection and try again.' };
    }
  };

  // ── Build fulfillment + create a payment session, then go to payment ──
  const createSessionAndPay = async (details: PickupDetails | DeliveryDetails) => {
    setSubmitting(true);
    setSubmitError('');
    setFulfillment(details);
    const result = await requestSession(details);
    if ('error' in result) {
      setSubmitError(result.error);
      // Sold out since the calendar loaded: show it on the calendar too.
      if (result.error === SOLD_OUT_DATE_ERROR) refreshSoldOutDates();
      if ([DELIVERY_ZONE_PAUSED_ERROR, STATE_NOT_SERVED_ERROR, RATE_CARD_UNAVAILABLE_ERROR, DELIVERY_WEEK_FULL_ERROR,
        SHIP_WEEK_UNAVAILABLE_ERROR].includes(result.error)) {
        refreshPausedZones();
      }
    } else {
      setStep('payment');
    }
    setSubmitting(false);
  };

  const proceedPickup = () => {
    const now = new Date();
    pickup.setNow(now);
    pickup.setDateTouched(true);
    const dateError = getPickupDateError(pickupDate, totalPieces, now, getPickupLeadDays(items, now), items);
    if (dateError) {
      setSubmitError(dateError);
      return;
    }
    return createSessionAndPay({
      type: 'pickup',
      date: pickupDate,
      locationId: pickup.locationId,
      customerName: pickup.name,
      phone: normalizeUsPhone(pickup.phone) ?? pickup.phone,
      email: pickup.email,
    });
  };

  const proceedDelivery = () =>
    createSessionAndPay({
      type: 'delivery',
      shippingMethod: resolvedShippingMethod,
      customerName: delivery.name,
      phone: normalizeUsPhone(delivery.phone) ?? delivery.phone,
      email: delivery.email,
      addressLine1: delivery.addressLine1,
      addressLine2: delivery.addressLine2,
      city: delivery.city,
      state: deliveryState,
      zip: delivery.zip,
      country: 'USA',
      ...(shipWeek ? { shipWeek } : {}),
    });

  const canSubmitPickup = Boolean(
    !pickupDateError &&
    pickup.locationId &&
    isValidCustomerName(pickup.name) &&
    isValidPhone(pickup.phone) &&
    isValidEmail(pickup.email)
  );
  const canSubmitDelivery = Boolean(
    isValidCustomerName(delivery.name) &&
    isValidPhone(delivery.phone) &&
    isValidEmail(delivery.email) &&
    delivery.addressLine1.trim() &&
    delivery.city.trim() &&
    stateSupported &&
    rateCardLoaded &&
    /^\d{5}(?:-\d{4})?$/.test(delivery.zip.trim()) &&
    deliveryMinimumShortfall === 0 &&
    !deliveryRestrictionMessage &&
    (deliveryWeeks.length === 0 || Boolean(shipWeek))
  );
  const offerDisabled = submitting || paying || promoApplying;

  return (
    <div className="section-padding py-12 sm:py-16 max-w-3xl mx-auto">
      <StepIndicator step={step} />

      {appliedCoupon && (
        <div role="status" className="card p-4 mb-6 font-body text-sm space-y-2">
          <p className="font-semibold text-brand-maroon">{appliedCoupon.code}: {couponBenefitLabel(appliedCoupon)}</p>
          {step !== 'payment' && <button type="button" disabled={submitting || paying} className="underline text-brand-charcoal/60"
            onClick={() => { setAppliedCoupon(null); setPromoCode(''); setPromoMsg(''); }}>Remove promo code</button>}
        </div>
      )}

      {/* Pickup instructions only apply to customers who selected pickup. */}
      {fulfillmentType === 'pickup' && step === 'payment' && <div className="bg-brand-gold/10 border border-brand-gold/30 rounded-xl p-4 mb-6 flex items-start gap-3">
        <Clock size={20} className="text-brand-gold shrink-0 mt-0.5" />
        <div className="font-body text-sm text-brand-charcoal/80">
          <p>
            Place eligible <strong className="font-bold text-brand-charcoal">same-day pickup</strong>{' '}
            orders on or before 1:30 PM Central. After 1:30 PM, pickup starts tomorrow.
          </p>
        </div>
      </div>}

      {largeOrder && step !== 'payment' && (
        <div className="flex items-start gap-3 bg-amber-50 border border-amber-200 rounded-xl p-4 mb-6">
          <AlertTriangle size={20} className="text-amber-600 shrink-0 mt-0.5" />
          <p className="font-body text-sm text-amber-700">
            Your order has {totalPieces} pieces. Orders above 150 pieces require minimum 1 day prior
            notice. Same-day pickup is disabled.
          </p>
        </div>
      )}

      {step === 'cart' && (
        <CartStep
          items={items}
          totals={totals}
          shippingQuote={shippingQuote}
          fulfillmentType={fulfillmentType}
          deliveryState={deliveryState}
          serviceLabel={serviceLabel}
          shippingKnown={shippingKnown}
          showExpressNote={showExpressNote}
          promoCode={promoCode}
          promoMsg={promoMsg}
          promoApplying={promoApplying}
          appliedCoupon={appliedCoupon}
          onPromoCodeChange={(code) => {
            setPromoCode(code);
            setPromoMsg('');
            if (appliedCoupon) setAppliedCoupon(null);
          }}
          onApplyPromo={() => applyCoupon(promoCode, items)}
          tastePackOffer={tastePackOffer}
          offerDisabled={offerDisabled}
          onAddTastePack={() => { if (tastePackOffer) addItem(tastePackOffer.product, 1, tastePackOffer.tier); }}
          onRemoveItem={(item) => removeItem(item.productId, item.selectedTier, item.selectedVariant)}
          onContinue={() => setStep('method')}
        />
      )}

      {step === 'method' && (
        <MethodStep
          pickupOnlyProduct={pickupOnlyProduct}
          deliveryClosed={deliveryClosed}
          allDeliveryPaused={allDeliveryPaused}
          deliveryWeekFull={deliveryWeekFull}
          onBack={() => setStep('cart')}
          onPickup={() => {
            trackStep('pickup_chosen');
            setFulfillmentType('pickup');
            if (delivery.name) pickup.setName(delivery.name);
            if (delivery.phone) pickup.setPhone(delivery.phone);
            if (delivery.email) pickup.setEmail(delivery.email);
            setStep('details');
          }}
          onDelivery={() => {
            trackStep('delivery_chosen');
            setFulfillmentType('delivery');
            if (pickup.name) delivery.setName(pickup.name);
            if (pickup.phone) delivery.setPhone(pickup.phone);
            if (pickup.email) delivery.setEmail(pickup.email);
            setStep('details');
          }}
        />
      )}

      {step === 'details' && fulfillmentType === 'pickup' && (
        <PickupDetailsStep
          form={pickup}
          items={items}
          totals={totals}
          bounds={pickupBounds}
          soldOutDates={soldOutDates}
          dateError={pickupDateError}
          showDateError={showPickupDateError}
          bannerLeadDays={bannerLeadDays}
          leadProductNames={nextDayProductNames}
          tastePackOffer={pickupOffer}
          offerDisabled={offerDisabled}
          onAddTastePack={() => { if (pickupOffer) addItem(pickupOffer.product, 1, pickupOffer.tier); }}
          locations={pickupLocations}
          nearbyZip={nearbyPickup?.zip}
          selectedLocation={selectedLocation}
          showBreakdown={showPickupBreakdown}
          onToggleBreakdown={() => setShowPickupBreakdown((open) => !open)}
          submitError={submitError}
          clearSubmitError={() => setSubmitError('')}
          submitting={submitting}
          canSubmit={canSubmitPickup}
          trackStep={trackStep}
          onBack={() => setStep('method')}
          onSubmit={proceedPickup}
        />
      )}

      {step === 'details' && fulfillmentType === 'delivery' && (
        <DeliveryDetailsStep
          form={delivery}
          totals={totals}
          shippingQuote={shippingQuote}
          serviceLabel={serviceLabel}
          shippingKnown={shippingKnown}
          showExpressNote={showExpressNote}
          deliveryWeeks={deliveryWeeks}
          currentShipWeek={currentShipWeek}
          shipWeek={shipWeek}
          onShipWeekChange={(week) => { setShipWeek(week); trackStep('ship_week_chosen', String(deliveryWeeks.findIndex((d) => d.week === week))); }}
          minimumShortfall={deliveryMinimumShortfall}
          minimumSubtotal={deliveryMinimumSubtotal}
          restrictionMessage={deliveryRestrictionMessage}
          tastePackOffer={tastePackOffer}
          offerDisabled={offerDisabled}
          onAddTastePack={() => { if (tastePackOffer) addItem(tastePackOffer.product, 1, tastePackOffer.tier); }}
          nearbyPickupCity={nearbyPickup?.city}
          switchToPickupDisabled={submitting || paying || !!pendingPayment}
          onSwitchToPickup={switchToPickup}
          onAddressSelected={fillDeliveryAddress}
          submitError={submitError}
          submitting={submitting}
          canSubmit={canSubmitDelivery}
          trackStep={trackStep}
          onBack={() => setStep('method')}
          onSubmit={proceedDelivery}
        />
      )}

      {step === 'payment' && sessionInfo && (
        <PaymentStep
          sessionInfo={sessionInfo}
          fulfillment={fulfillment}
          paymentService={paymentService}
          picklesOnly={picklesOnly}
          paying={paying}
          verifying={verifying}
          cardReady={cardReady}
          applePayReady={applePayReady}
          paymentError={paymentError}
          onBack={() => {
            setPaymentError('');
            setStep('details');
          }}
          onCardPay={handleCardPay}
          onApplePay={handleApplePay}
        />
      )}
    </div>
  );
}
