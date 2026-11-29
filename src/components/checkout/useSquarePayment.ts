'use client';

import { useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { toUsE164 } from '@/lib/contact-validation';
import { discardWarmSquare, loadSquareSdk, squareSdkUrl, takeWarmSquare, warmSquare, type SquareWarmup } from '@/lib/square-client';
import {
  claimPendingPayment, classifyPaymentOutcome, PAYMENT_RESEND_DELAYS_MS, sendPaymentRequest, type PendingPayment,
} from '@/lib/payment-recovery';
import type { FulfillmentDetails } from '@/types';
import type { CheckoutSessionInfo, Step } from './checkout-types';

// A 3-D Secure challenge can legitimately take a while — the customer has to
// wait for their bank's SMS code and type it in. So we surface a reassuring
// hint early and only give up much later.
const VERIFY_HINT_MS = 20_000;
const TOKENIZE_TIMEOUT_MS = 120_000;

interface SquarePaymentOptions {
  step: Step;
  sessionInfo: CheckoutSessionInfo | null;
  fulfillment: FulfillmentDetails | null;
  pendingPayment: PendingPayment | null;
  orderComplete: boolean;
  checkoutActive: MutableRefObject<boolean>;
  mark: (stage: string, detail?: string) => void;
  flushTrail: (outcome: string, reason?: string) => void;
  setPaying: Dispatch<SetStateAction<boolean>>;
  setPaymentError: Dispatch<SetStateAction<string>>;
  setPendingPayment: Dispatch<SetStateAction<PendingPayment | null>>;
  setPaymentRequestActive: Dispatch<SetStateAction<boolean>>;
  completePayment: (sessionId: string, orderNumber: string) => void;
  releasePayment: (sessionId: string, message: string) => void;
}

/**
 * The Square Web Payments form: warmed up during the details step, mounted on
 * the payment step, plus the card and Apple Pay buttons that charge the session.
 */
export function useSquarePayment(opts: SquarePaymentOptions) {
  const {
    step, sessionInfo, fulfillment, pendingPayment, orderComplete, checkoutActive, mark, flushTrail,
    setPaying, setPaymentError, setPendingPayment, setPaymentRequestActive, completePayment, releasePayment,
  } = opts;
  const [cardReady, setCardReady] = useState(false);
  const [applePayReady, setApplePayReady] = useState(false);
  // Shown while a 3-D Secure challenge is on screen — see handleCardPay().
  const [verifying, setVerifying] = useState(false);
  const paymentActionRef = useRef(false);
  const squareCardRef = useRef<SquareCard | null>(null);
  const applePayRef = useRef<SquareApplePay | null>(null);
  const squareWarmRef = useRef<Promise<SquareWarmup | null> | null>(null);

  // Warm Square up (SDK + a card form) while the customer fills in their
  // details, so the payment step opens in well under a second instead of ~2.8s.
  useEffect(() => {
    if (step === 'details' && !pendingPayment && !orderComplete && !squareWarmRef.current) {
      squareWarmRef.current = warmSquare();
    }
  }, [step, pendingPayment, orderComplete]);
  useEffect(() => () => {
    discardWarmSquare(squareWarmRef.current);
    squareWarmRef.current = null;
  }, []);

  // Load the Square Web Payments SDK + mount card/Apple Pay on the payment step.
  useEffect(() => {
    if (pendingPayment || orderComplete || step !== 'payment' || !sessionInfo?.appId || !sessionInfo?.locationId) return;
    let cancelled = false;

    // Which SDK to load comes from the session (runtime Cloudflare env), not a
    // build-time NEXT_PUBLIC_* value.
    const env = sessionInfo.environment === 'production' ? 'production' : 'sandbox';

    const init = async () => {
      try {
        mark('payment_step', `env=${env}`);
        // Use the warmed-up Square from the details step when it matches this session.
        const warm = await takeWarmSquare(squareWarmRef.current,
          { appId: sessionInfo.appId!, locationId: sessionInfo.locationId!, environment: env });
        if (cancelled) {
          warm?.card?.then((c) => c.destroy()).catch(() => {});
          return;
        }
        let payments = warm?.payments;
        if (!payments) {
          await loadSquareSdk(squareSdkUrl(env));
          if (cancelled || !window.Square) return;
          payments = window.Square.payments(sessionInfo.appId!, sessionInfo.locationId!);
        }
        mark('sdk_loaded', warm ? 'warm' : 'cold');

        const card = (warm?.card ? await warm.card.catch(() => null) : null) ?? await payments.card();
        if (cancelled) {
          await card.destroy().catch(() => {});
          return;
        }
        await card.attach('#square-card-container');
        mark('card_form_ready');
        squareCardRef.current = card;
        setCardReady(true);

        // Apple Pay — progressive enhancement. Only initializes on a supported
        // device/browser with a registered domain; otherwise it silently no-ops.
        try {
          const req = payments.paymentRequest({
            countryCode: 'US',
            currencyCode: 'USD',
            total: { amount: sessionInfo.total.toFixed(2), label: 'Amamma Jaadi' },
          });
          const ap = await payments.applePay(req);
          if (!cancelled) {
            applePayRef.current = ap;
            setApplePayReady(true);
          }
        } catch {
          /* Apple Pay not available here — card still works. */
        }
      } catch (e) {
        console.error('Square init failed:', e);
        mark('sdk_init_failed', e instanceof Error ? e.message : String(e));
        flushTrail('failed', 'payment form never loaded');
        setPaymentError('We could not load the secure payment form. Please refresh and try again.');
      }
    };
    init();

    return () => {
      cancelled = true;
      setCardReady(false);
      setApplePayReady(false);
      applePayRef.current = null;
      const card = squareCardRef.current;
      squareCardRef.current = null;
      if (card) card.destroy().catch(() => {});
    };
  }, [step, sessionInfo, mark, flushTrail, pendingPayment, orderComplete, setPaymentError]);

  // ── Payment submission (shared by card + Apple Pay) ─────────────────
  // Modern Square tokens include buyer authentication; retain a separate
  // verification token only for SDK flows that supply one.
  const submitPayment = async (token: string, verificationToken?: string) => {
    if (!sessionInfo || !checkoutActive.current) return;
    setPaying(true);
    setPaymentError('');
    const sessionId = sessionInfo.sessionId;
    try {
      const saved = await claimPendingPayment(window.localStorage, sessionId, navigator.locks);
      if (!checkoutActive.current) return;
      setPendingPayment(saved);
    } catch {
      setPaymentError('Your browser could not safely save this payment reference, or an earlier payment is unresolved. No new charge was submitted. Please reload checkout to check its status.');
      setPaying(false);
      return;
    }
    setPaymentRequestActive(true);
    mark('charging', 'saved original payment reference');
    try {
      const res = await sendPaymentRequest({ sessionId, sourceId: token, verificationToken },
        (resend) => mark('payment_resend', `connection dropped; resending the same request (${resend})`),
        PAYMENT_RESEND_DELAYS_MS);
      const outcome = classifyPaymentOutcome(res.status, res.body);
      if (outcome.kind === 'completed') completePayment(sessionId, outcome.orderNumber);
      else if (outcome.kind === 'released') releasePayment(sessionId, outcome.message);
      else mark('payment_unconfirmed', `HTTP ${res.status}; original reference retained`);
    } catch {
      mark('payment_unconfirmed', 'connection lost; original reference retained');
    } finally {
      setPaymentRequestActive(false);
      setPaying(false);
    }
  };

  // Buyer-verification (3DS/SCA) details for tokenization. When the card
  // network demands verification (Amex SafeKey, Visa Secure, ...), the SDK
  // can only run the challenge if these are supplied — omitting them gets
  // such payments declined by Square risk as GENERIC_DECLINE.
  const buildVerificationDetails = (): SquareVerificationDetails | undefined => {
    if (!sessionInfo || !fulfillment) return undefined;
    const [givenName, ...restName] = fulfillment.customerName.trim().split(/\s+/);
    return {
      amount: sessionInfo.total.toFixed(2),
      currencyCode: 'USD',
      intent: 'CHARGE',
      customerInitiated: true,
      sellerKeyedIn: false,
      billingContact: {
        givenName: givenName || undefined,
        familyName: restName.join(' ') || undefined,
        email: fulfillment.email || undefined,
        // Square expects E.164 (+1XXXXXXXXXX) for buyer verification.
        phone: toUsE164(fulfillment.phone),
        countryCode: 'US',
        ...(fulfillment.type === 'delivery'
          ? {
              addressLines: [fulfillment.addressLine1, fulfillment.addressLine2].filter(Boolean),
              city: fulfillment.city,
              state: fulfillment.state,
              postalCode: fulfillment.zip,
            }
          : {}),
      },
    };
  };

  const handleCardPay = async () => {
    if (!squareCardRef.current || paymentActionRef.current || pendingPayment) return;
    paymentActionRef.current = true;
    setPaying(true);
    setPaymentError('');

    mark('pay_clicked');
    const hintTimer = setTimeout(() => {
      setVerifying(true);
      mark('slow_still_waiting');
    }, VERIFY_HINT_MS);

    // If the browser refuses the issuer's challenge frame, tokenize() never
    // settles — no error, no rejection, just a spinner that runs forever. Watch
    // for the violation directly so that failure becomes visible immediately
    // instead of waiting out the full timeout.
    let frameBlocked = false;
    const onViolation = (e: SecurityPolicyViolationEvent) => {
      if (e.effectiveDirective === 'frame-src' || e.effectiveDirective === 'child-src') {
        frameBlocked = true;
      }
      // Record EVERY directive, not just frame-src — if the challenge is broken
      // by something we haven't anticipated (worker-src, default-src), this is
      // the line that will say so.
      mark('csp_violation', `${e.effectiveDirective} blocked ${e.blockedURI}`);
    };
    document.addEventListener('securitypolicyviolation', onViolation);

    // Nothing is charged until submitPayment() runs, so every path that ends
    // here can safely tell the customer no money moved.
    const TIMED_OUT = Symbol('timeout');
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;

    try {
      const result = await Promise.race([
        squareCardRef.current.tokenize(buildVerificationDetails()),
        new Promise<typeof TIMED_OUT>((resolve) => {
          timeoutTimer = setTimeout(() => resolve(TIMED_OUT), TOKENIZE_TIMEOUT_MS);
        }),
      ]);

      if (result === TIMED_OUT) {
        mark('tokenize_timeout', frameBlocked ? 'after a blocked frame' : 'no CSP block seen');
        flushTrail('failed', frameBlocked ? 'bank frame blocked' : 'tokenize never returned');
        setPaymentError(
          frameBlocked
            ? "Your bank's verification page could not open in this browser. No charge was made — please try a different card or browser."
            : "Card verification didn't finish in time. No charge was made — please try again."
        );
        setPaying(false);
        return;
      }

      if (result.status !== 'OK' || !result.token) {
        mark('tokenize_rejected', `${result.status}: ${result.errors?.[0]?.message || 'no message'}`);
        flushTrail('failed', 'card details rejected');
        setPaymentError(result.errors?.[0]?.message || 'Please check your card details.');
        setPaying(false);
        return;
      }
      mark('tokenize_ok', 'authentication handled by Square');
      await submitPayment(result.token, result.verificationToken);
    } catch (e) {
      mark('tokenize_threw', e instanceof Error ? e.message : String(e));
      flushTrail('failed', 'tokenize threw');
      setPaymentError('Payment failed. Please try again.');
      setPaying(false);
    } finally {
      paymentActionRef.current = false;
      clearTimeout(hintTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      document.removeEventListener('securitypolicyviolation', onViolation);
      setVerifying(false);
    }
  };

  const handleApplePay = async () => {
    if (!applePayRef.current || paymentActionRef.current || pendingPayment) return;
    paymentActionRef.current = true;
    setPaying(true);
    try {
      mark('applepay_clicked');
      const result = await applePayRef.current.tokenize();
      if (result.status !== 'OK' || !result.token) {
        mark('applepay_rejected', `${result.status}: ${result.errors?.[0]?.message || 'no message'}`);
        setPaymentError(result.errors?.[0]?.message || 'Apple Pay was cancelled.');
        return;
      }
      mark('applepay_ok');
      await submitPayment(result.token, result.verificationToken);
    } catch (e) {
      mark('applepay_threw', e instanceof Error ? e.message : String(e));
      flushTrail('failed', 'Apple Pay threw');
      setPaymentError('Apple Pay failed. Please try a card instead.');
    } finally {
      paymentActionRef.current = false;
      setPaying(false);
    }
  };

  return { cardReady, applePayReady, verifying, handleCardPay, handleApplePay };
}
