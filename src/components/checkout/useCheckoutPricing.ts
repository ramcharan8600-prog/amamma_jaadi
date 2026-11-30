'use client';

import { useMemo } from 'react';
import { isProductTaxExempt } from '@/data/products';
import {
  calculateOrderTotals,
  calculateShippingQuote,
  hasTastePack,
  isComboBoxCart,
  type ShippingOptions,
} from '@/lib/pricing';
import type { RateCard } from '@/lib/shipping-groups';
import type { CartItem, FulfillmentType } from '@/types';

/**
 * Subtotal, tax, shipping and total for the cart as the customer sees it. Same
 * helpers the server uses in create-session, so the displayed total always
 * matches the amount charged.
 */
export function useCheckoutPricing(
  mounted: boolean,
  items: CartItem[],
  fulfillmentType: FulfillmentType | null,
  deliveryState: string,
  rateCard: RateCard | null,
) {
  const subtotal = useMemo(
    () => (mounted ? items.reduce((sum, item) => sum + item.lineTotal, 0) : 0),
    [mounted, items]
  );
  // Only non-exempt lines (pickles) are taxed — bakery items are exempt. Mirrors
  // the same calculation the server does in create-session.
  const taxableSubtotal = useMemo(
    () =>
      mounted
        ? items.reduce((sum, i) => (isProductTaxExempt(i.product) ? sum : sum + i.lineTotal), 0)
        : 0,
    [mounted, items]
  );
  const picklesOnly = items.length > 0 && items.every(({ product }) => product.category === 'pickles');
  const comboBoxesOnly = isComboBoxCart(items);
  const tastePackInCart = hasTastePack(items);
  const pricingOptions = useMemo<ShippingOptions & { taxableSubtotal: number }>(
    () => ({
      taxableSubtotal,
      picklesOnly,
      comboBoxesOnly,
      tastePackInCart,
      rateCard,
      fulfillmentType: fulfillmentType ?? undefined,
      deliveryState: fulfillmentType === 'delivery' ? deliveryState : undefined,
      shippingMethod:
        fulfillmentType === 'delivery'
          ? 'standard'
          : undefined,
    }),
    [taxableSubtotal, fulfillmentType, deliveryState, picklesOnly, comboBoxesOnly, tastePackInCart, rateCard]
  );
  const totals = useMemo(() => calculateOrderTotals(subtotal, pricingOptions), [subtotal, pricingOptions]);
  const shippingQuote = useMemo(() => calculateShippingQuote(subtotal, pricingOptions), [subtotal, pricingOptions]);

  return { subtotal, picklesOnly, comboBoxesOnly, totals, shippingQuote };
}
