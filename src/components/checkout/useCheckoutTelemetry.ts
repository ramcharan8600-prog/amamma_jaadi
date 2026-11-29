'use client';

import { useCallback, useRef } from 'react';
import type { CheckoutFunnelStep } from '@/lib/checkout-funnel';

/**
 * Checkout breadcrumb trail + anonymous step counts.
 *
 * Breadcrumbs: everything past "Continue to payment" runs in the browser, so when
 * it breaks the server sees only a 'pending' row and no reason. We buffer the
 * steps and send them ONCE — one request per checkout, not one per step.
 *
 * Step counts (stored in our D1) answer "where do shoppers leave": pickup vs
 * delivery, a sold-out soonest pickup day, a delivery fee or block. One random id
 * per checkout visit, kept across reloads in this tab; each step is reported once
 * per visit.
 */
export function useCheckoutTelemetry() {
  const trailRef = useRef<Array<{ t: number; s: string; d?: string }>>([]);
  const trailStart = useRef<number>(Date.now());
  const sessionIdRef = useRef<string>('');
  const sentRef = useRef(false);

  const mark = useCallback((stage: string, detail?: string) => {
    try {
      if (trailRef.current.length < 40) {
        trailRef.current.push({
          t: Date.now() - trailStart.current,
          s: stage,
          ...(detail ? { d: String(detail).slice(0, 160) } : {}),
        });
      }
    } catch {
      /* Telemetry must never break checkout. */
    }
  }, []);

  /**
   * Flush the trail. `sendBeacon` is deliberate: a plain fetch is cancelled
   * when the tab closes, which is exactly when a hung checkout gets reported.
   * Fires at most once per checkout.
   */
  const flushTrail = useCallback((outcome: string, reason?: string) => {
    try {
      if (sentRef.current) return;
      if (!trailRef.current.length) return;
      sentRef.current = true;
      const payload = JSON.stringify({
        outcome,
        reason,
        sessionId: sessionIdRef.current || undefined,
        trail: trailRef.current,
      });
      const url = '/api/checkout-log';
      if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
        navigator.sendBeacon(url, new Blob([payload], { type: 'application/json' }));
      } else {
        fetch(url, { method: 'POST', body: payload, keepalive: true }).catch(() => {});
      }
    } catch {
      /* Never surface a telemetry failure to the customer. */
    }
  }, []);

  const funnelVisitRef = useRef('');
  const funnelSentRef = useRef(new Set<string>());
  const trackStep = useCallback((stepName: CheckoutFunnelStep, detail = '') => {
    try {
      if (funnelSentRef.current.has(stepName)) return;
      if (!funnelVisitRef.current) {
        let id = '';
        try { id = window.sessionStorage.getItem('aj-checkout-visit') || ''; } catch { /* Private mode. */ }
        if (!id) {
          id = crypto.randomUUID();
          try { window.sessionStorage.setItem('aj-checkout-visit', id); } catch { /* Private mode. */ }
        }
        funnelVisitRef.current = id;
      }
      funnelSentRef.current.add(stepName);
      const payload = JSON.stringify({ visitId: funnelVisitRef.current, step: stepName, detail });
      if (navigator.sendBeacon) navigator.sendBeacon('/api/checkout-funnel', new Blob([payload], { type: 'application/json' }));
      else fetch('/api/checkout-funnel', { method: 'POST', body: payload, keepalive: true }).catch(() => {});
    } catch {
      /* Tracking must never break checkout. */
    }
  }, []);

  /** After an order, the next checkout in this tab counts as a new visit. */
  const endFunnelVisit = useCallback(() => {
    funnelVisitRef.current = '';
    funnelSentRef.current = new Set();
    try { window.sessionStorage.removeItem('aj-checkout-visit'); } catch { /* Private mode. */ }
  }, []);

  return { mark, flushTrail, trackStep, endFunnelVisit, sessionIdRef, sentRef };
}

export type TrackStep = ReturnType<typeof useCheckoutTelemetry>['trackStep'];
