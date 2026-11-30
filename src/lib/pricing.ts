/**
 * Order pricing — the SINGLE source of truth for money math.
 *
 * Both the checkout UI (what the customer is shown) and the server
 * (`create-session`, which computes the authoritative amount actually charged)
 * import from here, so the displayed total and the charged total can never
 * drift apart.
 */

import type { DeliveryShippingMethod, Product } from '@/types';
import { ASSORTED_BOX_PRODUCT_ID, BOBBATLU_TASTE_PACK_PRODUCT_ID, MINI_COMBO_PACK_PRODUCT_ID } from '@/data/products';
import {
  cartShippingType, DELIVERY_SERVICE_LABELS, groupForState, groupRate, groupService,
  type DeliveryService, type RateCard,
} from '@/lib/shipping-groups';

export type { DeliveryService } from '@/lib/shipping-groups';

/**
 * Texas sales tax rate.
 *
 * NOT charged on the whole order — only on the TAXABLE portion. Texas exempts
 * bakery items, so sweets are exempt while pickles are taxable; which
 * categories are exempt is defined by TAX_EXEMPT_CATEGORIES in data/products.ts.
 */
export const SALES_TAX_RATE = 0.0825;

/** Human label for the tax line, e.g. "Sales Tax (8.25%)". */
export const SALES_TAX_LABEL = `Sales Tax (${(SALES_TAX_RATE * 100).toFixed(2).replace(/\.?0+$/, '')}%)`;

/**
 * The checkout's tax line label. Only pickles (and Texas delivery on them) are taxed,
 * so a $0 line means sweets only — say so instead of showing "8.25%" next to $0.00.
 */
export function salesTaxLineLabel(tax: number): string {
  return tax > 0 ? SALES_TAX_LABEL : 'Sales tax (sweets are tax-free)';
}

/** Round to whole cents — money must never carry float dust. */
export function roundMoney(amount: number): number {
  return Math.round((Number(amount) + Number.EPSILON) * 100) / 100;
}

/** True when the delivery state (2-letter code) is Texas. */
export function isTexas(state: string | undefined | null): boolean {
  return (state ?? '').trim().toUpperCase() === 'TX';
}

/** States in the nearby shipping region. */
export const NEARBY_STATE_CODES = ['AL', 'AR', 'CO', 'FL', 'GA', 'IA', 'IL', 'KS', 'LA', 'MO', 'MS', 'NE', 'NM', 'OK', 'TN'] as const;

/**
 * Supported delivery destinations. Alaska and Hawaii intentionally remain
 * unavailable until a separate rate is approved.
 */
export const DELIVERY_STATE_OPTIONS = [
  { code: 'AL', name: 'Alabama' },
  { code: 'AZ', name: 'Arizona' },
  { code: 'AR', name: 'Arkansas' },
  { code: 'CA', name: 'California' },
  { code: 'CO', name: 'Colorado' },
  { code: 'CT', name: 'Connecticut' },
  { code: 'DE', name: 'Delaware' },
  { code: 'DC', name: 'District of Columbia' },
  { code: 'FL', name: 'Florida' },
  { code: 'GA', name: 'Georgia' },
  { code: 'ID', name: 'Idaho' },
  { code: 'IL', name: 'Illinois' },
  { code: 'IN', name: 'Indiana' },
  { code: 'IA', name: 'Iowa' },
  { code: 'KS', name: 'Kansas' },
  { code: 'KY', name: 'Kentucky' },
  { code: 'LA', name: 'Louisiana' },
  { code: 'ME', name: 'Maine' },
  { code: 'MD', name: 'Maryland' },
  { code: 'MA', name: 'Massachusetts' },
  { code: 'MI', name: 'Michigan' },
  { code: 'MN', name: 'Minnesota' },
  { code: 'MS', name: 'Mississippi' },
  { code: 'MO', name: 'Missouri' },
  { code: 'MT', name: 'Montana' },
  { code: 'NE', name: 'Nebraska' },
  { code: 'NV', name: 'Nevada' },
  { code: 'NH', name: 'New Hampshire' },
  { code: 'NJ', name: 'New Jersey' },
  { code: 'NM', name: 'New Mexico' },
  { code: 'NY', name: 'New York' },
  { code: 'NC', name: 'North Carolina' },
  { code: 'ND', name: 'North Dakota' },
  { code: 'OH', name: 'Ohio' },
  { code: 'OK', name: 'Oklahoma' },
  { code: 'OR', name: 'Oregon' },
  { code: 'PA', name: 'Pennsylvania' },
  { code: 'RI', name: 'Rhode Island' },
  { code: 'SC', name: 'South Carolina' },
  { code: 'SD', name: 'South Dakota' },
  { code: 'TN', name: 'Tennessee' },
  { code: 'TX', name: 'Texas' },
  { code: 'UT', name: 'Utah' },
  { code: 'VT', name: 'Vermont' },
  { code: 'VA', name: 'Virginia' },
  { code: 'WA', name: 'Washington' },
  { code: 'WV', name: 'West Virginia' },
  { code: 'WI', name: 'Wisconsin' },
  { code: 'WY', name: 'Wyoming' },
] as const;

const DELIVERY_STATE_CODES = new Set<string>(DELIVERY_STATE_OPTIONS.map(({ code }) => code));
const NEARBY_STATES = new Set<string>(NEARBY_STATE_CODES);

export type ShippingZone = 'texas' | 'nearby' | 'far';

export function normalizeStateCode(state: unknown): string {
  return typeof state === 'string' ? state.trim().toUpperCase() : '';
}

export function isSupportedDeliveryState(state: unknown): boolean {
  return DELIVERY_STATE_CODES.has(normalizeStateCode(state));
}

export function getShippingZone(state: string | undefined | null): ShippingZone {
  const code = normalizeStateCode(state);
  if (code === 'TX') return 'texas';
  if (NEARBY_STATES.has(code)) return 'nearby';
  return 'far';
}

/**
 * `standardShipping` is true for carts that do not go UPS 2nd Day Air. Only for
 * orders saved without a service (see deliveryServiceLabel).
 */
export function shippingMethodLabel(method: DeliveryShippingMethod | null | undefined, standardShipping = false): string {
  if (method === 'expedited') return 'Expedited — estimated 2 business days in transit';
  if (method === 'ground') return 'Ground — estimated 2–5 business days in transit';
  // Customers never see "Standard shipping" (owner, 2026-10-10).
  return standardShipping ? 'Express shipping' : 'UPS 2nd Day Air';
}

/** The delivery service customers are told about for this state and cart (the group's wording). */
export function deliveryService(
  card: RateCard | null | undefined,
  state: string | undefined | null,
  picklesOnly: boolean,
  comboBoxesOnly: boolean
): DeliveryService {
  const group = groupForState(card, state);
  if (!group) return picklesOnly ? 'standard' : 'second-day-air';
  return groupService(group, cartShippingType(picklesOnly, comboBoxesOnly));
}

/** The shipping line's label. Orders recorded with a legacy method keep its wording. */
export function deliveryServiceLabel(
  service: DeliveryService,
  method?: DeliveryShippingMethod | null
): string {
  return method === 'expedited' || method === 'ground' ? shippingMethodLabel(method) : DELIVERY_SERVICE_LABELS[service];
}

/** Shown under the shipping charge on every delivery order with sweets; not on pickle-only orders (owner, 2026-10-10). */
export const EXPRESS_SWEETS_NOTE =
  'Our sweets have ZERO preservatives and are made with ghee, so express shipping is mandatory to enjoy them fresh and delicious. Thanks for understanding.';

export function isExpressDeliveryService(service: DeliveryService): boolean {
  return service === 'express' || service === 'second-day-air' || service === 'second-day-air-required';
}

const ZONE_NAMES: Record<ShippingZone, string> = { texas: 'Texas', nearby: 'nearby states', far: 'other states' };

/**
 * Why `product` can't be delivered to `state` with this merchandise subtotal,
 * or null when it can. One rule for checkout, create-session and the first charge.
 * Which states and carts are served at all is the rate card's job (see
 * stateDeliveryError and groupCartError in shipping-groups).
 */
export function deliveryRestriction(
  product: Pick<Product, 'name' | 'pickupOnly' | 'deliveryZones' | 'deliveryStateCodes' | 'deliveryOutsideStateMinimum'>,
  state: string | undefined | null,
  subtotal: number
): string | null {
  if (product.pickupOnly) {
    return `${product.name} is pickup only. Choose pickup, or remove it from your cart to have your order delivered.`;
  }
  if (product.deliveryZones && !product.deliveryZones.includes(getShippingZone(state))) {
    const zones = product.deliveryZones.map((zone) => ZONE_NAMES[zone]).join(' and ');
    return `${product.name} is delivered within ${zones} only. Choose pickup, remove it from your cart, or select an address in ${zones}.`;
  }
  const code = normalizeStateCode(state);
  if (product.deliveryStateCodes?.length && !product.deliveryStateCodes.includes(code) &&
      subtotal < (product.deliveryOutsideStateMinimum ?? Number.POSITIVE_INFINITY)) {
    const minimum = product.deliveryOutsideStateMinimum;
    return minimum === undefined
      ? `${product.name} can't be delivered to this state. Choose pickup or remove it from your cart.`
      : `${product.name} can be delivered outside Texas when the product subtotal is $${minimum.toFixed(2)} or more. Add $${roundMoney(minimum - subtotal).toFixed(2)} more, remove it, or select a Texas address.`;
  }
  return null;
}

/**
 * Only the combo boxes: the 10:10 Assorted Box (with or without the Taste Pack add-on)
 * and/or the Mini Combo Pack. They pay the group's combo rate.
 */
export function isComboBoxCart(items: ReadonlyArray<{ productId: string }>): boolean {
  const boxes = [ASSORTED_BOX_PRODUCT_ID, MINI_COMBO_PACK_PRODUCT_ID];
  return items.some(({ productId }) => boxes.includes(productId)) &&
    items.every(({ productId }) => boxes.includes(productId) || productId === BOBBATLU_TASTE_PACK_PRODUCT_ID);
}

/** The cart holds the delivery Bobbatlu Taste Pack (some groups charge a little extra shipping for it). */
export function hasTastePack(items: ReadonlyArray<{ productId: string }>): boolean {
  return items.some(({ productId }) => productId === BOBBATLU_TASTE_PACK_PRODUCT_ID);
}

/** The cart holds a Mini Combo Pack (some groups take only the 10:10 box). */
export function hasMiniCombo(items: ReadonlyArray<{ productId: string }>): boolean {
  return items.some(({ productId }) => productId === MINI_COMBO_PACK_PRODUCT_ID);
}

/** The group's minimum product subtotal for this cart; pickles only never have one. */
export function getDeliveryMinimumSubtotal(
  card: RateCard | null | undefined,
  state: string | undefined | null,
  picklesOnly = false
): number {
  if (picklesOnly) return 0;
  return groupForState(card, state)?.minimumSubtotal ?? 0;
}

export function getDeliveryMinimumShortfall(
  subtotal: number,
  card: RateCard | null | undefined,
  state: string | undefined | null,
  picklesOnly = false
): number {
  return roundMoney(Math.max(0, getDeliveryMinimumSubtotal(card, state, picklesOnly) - Math.max(0, subtotal)));
}

export interface OrderTotals {
  subtotal: number;
  tax: number;
  shipping: number;
  total: number;
}

export interface ShippingOptions {
  fulfillmentType?: 'pickup' | 'delivery';
  picklesOnly?: boolean;
  /** The cart is only combo boxes (see isComboBoxCart). */
  comboBoxesOnly?: boolean;
  /** The cart holds the delivery Bobbatlu Taste Pack (see hasTastePack and the group's tastePackExtra). */
  tastePackInCart?: boolean;
  deliveryState?: string;
  /** The state groups and their rates (src/lib/shipping-groups.ts). */
  rateCard?: RateCard | null;
  shippingMethod?: DeliveryShippingMethod;
  freeDelivery?: boolean;
}

export interface ShippingQuote {
  shipping: number;
  regularShipping: number;
  /** Shipping before the group's lower rate; shown struck through when it applies. */
  referenceShipping: number;
  /** Shipping saved by the group's lower rate. */
  savings: number;
  /** Set when the group's lower rate (e.g. from $100) lowered the delivery fee. */
  discountedShippingMinimum?: number;
}

/**
 * One quote for the checkout display, session amount, tax, and first charge: the
 * rate of the state's group for this cart type. A state in no group quotes $0 —
 * callers refuse such a delivery before pricing it (stateDeliveryError).
 */
export function calculateShippingQuote(subtotal: number, opts: ShippingOptions = {}): ShippingQuote {
  let regularShipping = 0;
  let discountedShippingMinimum: number | undefined;
  let shipping = 0;
  const group = opts.fulfillmentType === 'delivery' ? groupForState(opts.rateCard, opts.deliveryState) : null;
  if (group) {
    const type = cartShippingType(Boolean(opts.picklesOnly), Boolean(opts.comboBoxesOnly));
    regularShipping = groupRate(group, type);
    shipping = regularShipping;
    if (type !== 'pickles' && group.discountFrom != null && group.discountRate != null &&
        subtotal >= group.discountFrom && regularShipping > group.discountRate) {
      shipping = group.discountRate;
      discountedShippingMinimum = group.discountFrom;
    }
    // The Taste Pack's extra is part of the fee, never its own line (owner, 2026-11-30).
    if (opts.tastePackInCart && group.tastePackExtra > 0) {
      regularShipping = roundMoney(regularShipping + group.tastePackExtra);
      shipping = roundMoney(shipping + group.tastePackExtra);
    }
  }
  if (opts.freeDelivery) shipping = 0;
  return {
    shipping,
    regularShipping,
    referenceShipping: regularShipping,
    savings: roundMoney(regularShipping - shipping),
    ...(discountedShippingMinimum !== undefined ? { discountedShippingMinimum } : {}),
  };
}

/**
 * Break a subtotal into subtotal + tax + shipping + total (rates: calculateShippingQuote).
 *
 * Taxable merchandise plus the whole delivery fee is taxed when taxable
 * merchandise is present in a Texas delivery; exempt-only carts have zero tax.
 * Pickup is always free. `subtotal + tax + shipping === total` exactly.
 */
export function calculateOrderTotals(
  subtotal: number,
  opts: ShippingOptions & { taxableSubtotal?: number } = {}
): OrderTotals {
  const safeSubtotal = roundMoney(Math.max(0, Number(subtotal) || 0));
  const taxable = roundMoney(
    Math.min(safeSubtotal, Math.max(0, Number(opts.taxableSubtotal ?? safeSubtotal) || 0))
  );

  const { shipping } = calculateShippingQuote(safeSubtotal, opts);

  const taxableShipping = opts.fulfillmentType === 'delivery' && isTexas(opts.deliveryState) && taxable > 0 ? shipping : 0;
  const tax = roundMoney((taxable + taxableShipping) * SALES_TAX_RATE);

  return { subtotal: safeSubtotal, tax, shipping, total: roundMoney(safeSubtotal + tax + shipping) };
}
