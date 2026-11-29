import type { ShippingQuote } from '@/lib/pricing';
import type { DeliveryShippingMethod } from '@/types';

export type Step = 'cart' | 'method' | 'details' | 'payment';

export const STEP_LABELS: { key: Step | 'done'; label: string }[] = [
  { key: 'cart', label: 'Cart' },
  { key: 'method', label: 'Method' },
  { key: 'details', label: 'Details' },
  { key: 'payment', label: 'Payment' },
  { key: 'done', label: 'Done' },
];

/** The payment session the server created for this checkout (Step 4). */
export interface CheckoutSessionInfo {
  sessionId: string;
  subtotal: number;
  tax: number;
  shipping: number;
  shippingQuote?: ShippingQuote;
  shippingMethod: DeliveryShippingMethod;
  total: number;
  appId: string | null;
  locationId: string | null;
  environment: 'sandbox' | 'production';
}
