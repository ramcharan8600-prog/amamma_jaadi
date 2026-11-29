import {
  BOBBATLU_PICKUP_TASTE_PACK_PRODUCT_ID,
  BOBBATLU_TASTE_PACK_PRODUCT_ID,
  calculateSweetPrice,
  getProductById,
} from '@/data/products';
import { daysBetween } from '@/lib/checkout-funnel';
import { productPickupLeadDays } from '@/lib/pickup-date';
import { isSupportedDeliveryState } from '@/lib/pricing';
import type { CartItem, FulfillmentType, Product } from '@/types';

export interface AddOnOffer {
  product: Product;
  tier: number;
  price: number;
}

/**
 * Delivery Taste Pack add-on (8 Bobbatlu), only for carts with its partner (the
 * 10:10 Assorted Box), for delivery once a state is chosen, before payment, and
 * once per cart. It ships at the box's rate, so shipping never rises.
 */
export function deliveryTastePackOffer(opts: {
  items: CartItem[];
  onPaymentStep: boolean;
  fulfillmentType: FulfillmentType | null;
  deliveryState: string;
}): AddOnOffer | null {
  const tastePack = getProductById(BOBBATLU_TASTE_PACK_PRODUCT_ID);
  const tier = tastePack?.quantityOptions?.[0] ?? 0;
  const price = tastePack ? calculateSweetPrice(tastePack, tier) : 0;
  return tastePack && !opts.onPaymentStep && opts.fulfillmentType !== 'pickup' &&
    isSupportedDeliveryState(opts.deliveryState) &&
    opts.items.some(({ productId }) => productId === tastePack.addOnFor) &&
    !opts.items.some(({ productId }) => productId === BOBBATLU_TASTE_PACK_PRODUCT_ID)
    ? { product: tastePack, tier, price }
    : null;
}

/**
 * Pickup Taste Pack (6 Bobbatlu, $20): offered once a valid pickup date the pack
 * itself can make is chosen: tomorrow if it is not yet past 6:30 PM Central,
 * otherwise 2+ days out. Once per cart, and never next to the delivery Taste Pack.
 */
export function pickupTastePackOffer(opts: {
  items: CartItem[];
  onPaymentStep: boolean;
  fulfillmentType: FulfillmentType | null;
  pickupDate: string;
  pickupDateError: string | null;
  today: string;
  now: Date;
}): AddOnOffer | null {
  const pack = getProductById(BOBBATLU_PICKUP_TASTE_PACK_PRODUCT_ID);
  const tier = pack?.quantityOptions?.[0] ?? 0;
  return pack && !opts.onPaymentStep && opts.fulfillmentType === 'pickup' &&
    Boolean(opts.pickupDate) && !opts.pickupDateError &&
    daysBetween(opts.today, opts.pickupDate) >= productPickupLeadDays(BOBBATLU_PICKUP_TASTE_PACK_PRODUCT_ID, opts.now) &&
    !opts.items.some(({ productId }) => productId === BOBBATLU_PICKUP_TASTE_PACK_PRODUCT_ID || productId === BOBBATLU_TASTE_PACK_PRODUCT_ID)
    ? { product: pack, tier, price: calculateSweetPrice(pack, tier) }
    : null;
}
