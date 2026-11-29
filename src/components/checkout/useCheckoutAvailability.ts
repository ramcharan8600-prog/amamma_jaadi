'use client';

import { useCallback, useEffect, useState } from 'react';
import { anyDeliveryOpen, type RateCard } from '@/lib/shipping-groups';
import type { FulfillmentType } from '@/types';
import type { Step } from './checkout-types';
import type { TrackStep } from './useCheckoutTelemetry';

/**
 * The shipping rate card (state groups switched on or off in Admin → Settings),
 * this week's limit, and the shipment weeks the shopper can choose (the server
 * enforces all of them too).
 */
export function useDeliveryAvailability(step: Step, fulfillmentType: FulfillmentType | null, trackStep: TrackStep) {
  const [rateCard, setRateCard] = useState<RateCard | null>(null);
  // Until the first answer, delivery is neither shown as closed nor priced.
  const [rateCardLoaded, setRateCardLoaded] = useState(false);
  // This week's delivery orders reached the owner's weekly limit (Admin → Production).
  const [deliveryWeekFull, setDeliveryWeekFull] = useState(false);
  // Shipment weeks the shopper can choose (Mon/Tue dispatch), each open or full.
  const [deliveryWeeks, setDeliveryWeeks] = useState<Array<{ week: string; full: boolean }>>([]);
  // This week's shipment, shown first as SOLD OUT (never bookable).
  const [currentShipWeek, setCurrentShipWeek] = useState('');
  const [shipWeek, setShipWeek] = useState('');
  const refreshPausedZones = useCallback(async () => {
    try {
      const res = await fetch('/api/delivery-pauses', { cache: 'no-store' });
      const data = res.ok ? await res.json() : null;
      if (data && 'rateCard' in data) {
        setRateCard(data.rateCard && Array.isArray(data.rateCard.groups) ? data.rateCard : null);
        setRateCardLoaded(true);
      }
      if (typeof data?.weekFull === 'boolean') setDeliveryWeekFull(data.weekFull);
      if (Array.isArray(data?.weeks)) setDeliveryWeeks(data.weeks);
      if (typeof data?.currentWeek === 'string') setCurrentShipWeek(data.currentWeek);
    } catch {
      // The server still prices and checks every delivery at checkout.
    }
  }, []);
  useEffect(() => {
    if (step === 'method' || (step === 'details' && fulfillmentType === 'delivery')) refreshPausedZones();
  }, [step, fulfillmentType, refreshPausedZones]);
  const allDeliveryPaused = rateCardLoaded && !anyDeliveryOpen(rateCard);
  const deliveryClosed = allDeliveryPaused || deliveryWeekFull;
  useEffect(() => {
    if (step === 'method' && deliveryWeekFull && !allDeliveryPaused) trackStep('delivery_week_full');
  }, [step, deliveryWeekFull, allDeliveryPaused, trackStep]);
  // Keep the chosen week open: fall back to the first open week.
  useEffect(() => {
    const open = deliveryWeeks.filter((w) => !w.full).map((w) => w.week);
    if (!open.includes(shipWeek)) setShipWeek(open[0] ?? '');
  }, [deliveryWeeks, shipWeek]);

  return {
    rateCard, rateCardLoaded, deliveryWeekFull, deliveryWeeks, currentShipWeek, shipWeek, setShipWeek,
    refreshPausedZones, allDeliveryPaused, deliveryClosed,
  };
}

/**
 * Pickup dates the shop marked sold out in admin, refreshed each time pickup
 * details open; the calendar greys them out with "Sold out".
 */
export function useSoldOutDates(step: Step, fulfillmentType: FulfillmentType | null) {
  const [soldOutDates, setSoldOutDates] = useState<string[]>([]);
  const refreshSoldOutDates = useCallback(async () => {
    try {
      const res = await fetch('/api/sold-out-dates', { cache: 'no-store' });
      const data = res.ok ? await res.json() : null;
      if (Array.isArray(data?.dates)) setSoldOutDates(data.dates);
    } catch {
      // The server still refuses a sold-out date at checkout.
    }
  }, []);
  useEffect(() => {
    if (step === 'details' && fulfillmentType === 'pickup') refreshSoldOutDates();
  }, [step, fulfillmentType, refreshSoldOutDates]);
  return { soldOutDates, refreshSoldOutDates };
}
