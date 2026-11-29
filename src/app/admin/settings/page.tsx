'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, Ticket } from 'lucide-react';
import DeliveryPausePanel from '@/components/admin/DeliveryPausePanel';
import ShippingRatesPanel from '@/components/admin/ShippingRatesPanel';
import SoldOutDatesPanel from '@/components/admin/SoldOutDatesPanel';
import BlockedCustomersPanel from '@/components/admin/BlockedCustomersPanel';
import type { RateCard } from '@/lib/shipping-groups';

/**
 * Admin → Settings: everything that changes what customers can order, in one place —
 * delivery on/off per state group and the weekly delivery limit, the shipping rate
 * card, sold-out pickup dates, blocked customers and coupons. Each panel saves on
 * its own, right away.
 */
export default function AdminSettingsPage() {
  // undefined = loading, null = no rate card saved (delivery is closed).
  const [card, setCard] = useState<RateCard | null | undefined>(undefined);
  const [cardError, setCardError] = useState('');
  useEffect(() => {
    fetch('/api/admin/rate-card', { cache: 'no-store' })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        setCard(data.rateCard ?? null);
      })
      .catch(() => setCardError('Could not load the shipping rates.'));
  }, []);

  return (
    <div className="section-padding py-6 sm:py-10">
      <h1 className="font-display text-2xl sm:text-3xl font-bold text-brand-charcoal">Settings</h1>
      <p className="font-body text-sm text-brand-charcoal/60 mb-6">What customers can order and when. Changes apply right away.</p>

      {cardError && <p role="alert" className="font-body text-sm text-red-600 mb-4">{cardError}</p>}
      <DeliveryPausePanel card={card} onSaved={setCard} />
      <ShippingRatesPanel card={card} onSaved={setCard} />
      <SoldOutDatesPanel />
      <BlockedCustomersPanel />

      <Link href="/admin/coupons" className="card p-5 flex items-center gap-3 hover:shadow-md transition-shadow">
        <Ticket size={20} className="text-brand-gold shrink-0" aria-hidden="true" />
        <span className="flex-1">
          <span className="block font-display text-lg font-semibold text-brand-charcoal">Coupons</span>
          <span className="block font-body text-xs text-brand-charcoal/60">Create coupons, turn them on or off, and see how each one sells.</span>
        </span>
        <ChevronRight size={18} className="text-brand-maroon" aria-hidden="true" />
      </Link>
    </div>
  );
}
