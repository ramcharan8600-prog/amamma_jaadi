'use client';

import { useCallback, useEffect, useState } from 'react';
import { DELIVERY_ZONES } from '@/lib/delivery-pauses';
import type { ShippingZone } from '@/lib/pricing';
import type { FulfillmentType } from '@/types';
import type { Step } from './checkout-types';
import type { TrackStep } from './useCheckoutTelemetry';

/**
 * Delivery areas paused in Admin → Production, this week's limit, and the
 * shipment weeks the shopper can choose (the server enforces all of them too).
 */
export function useDeliveryAvailability(step: Step, fulfillmentType: FulfillmentType | null, trackStep: TrackStep) {
  const [pausedZones, setPausedZones] = useState<ShippingZone[]>([]);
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
      if (Array.isArray(data?.paused)) setPausedZones(data.paused);
      if (typeof data?.weekFull === 'boolean') setDeliveryWeekFull(data.weekFull);
      if (Array.isArray(data?.weeks)) setDeliveryWeeks(data.weeks);
      if (typeof data?.currentWeek === 'string') setCurrentShipWeek(data.currentWeek);
    } catch {
      // The server still refuses a paused delivery at checkout.
    }
  }, []);
  useEffect(() => {
    if (step === 'method' || (step === 'details' && fulfillmentType === 'delivery')) refreshPausedZones();
  }, [step, fulfillmentType, refreshPausedZones]);
  const allDeliveryPaused = DELIVERY_ZONES.every((zone) => pausedZones.includes(zone));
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
    pausedZones, deliveryWeekFull, deliveryWeeks, currentShipWeek, shipWeek, setShipWeek,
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
