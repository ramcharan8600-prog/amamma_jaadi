'use client';

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { CartItem, Product, FulfillmentDetails } from '@/types';
import { calculateSweetPrice, currentVariant, getProductById, getTotalPieces } from '@/data/products';
import { productLine, trackFunnel } from '@/lib/analytics';

interface CartState {
  items: CartItem[];
  fulfillment: FulfillmentDetails | null;

  // Actions
  addItem: (
    product: Product,
    quantity: number,
    selectedTier?: number,
    selectedVariant?: string
  ) => void;
  removeItem: (productId: string, selectedTier?: number, selectedVariant?: string) => void;
  updateQuantity: (
    productId: string,
    quantity: number,
    selectedTier?: number,
    selectedVariant?: string
  ) => void;
  clearCart: () => void;
  setFulfillment: (details: FulfillmentDetails) => void;

  // Computed
  getItemCount: () => number;
  getSubtotal: () => number;
  getTotalPieces: () => number;
  isLargeOrder: () => boolean;
}

function computeLineTotal(product: Product, quantity: number, selectedTier?: number): number {
  if (product.category === 'sweets' && selectedTier) {
    return calculateSweetPrice(product, selectedTier) * quantity;
  }
  return product.unitPrice * quantity;
}

/**
 * Unique key for a cart line: product + tier + variant.
 * Two gift boxes with different contents are separate lines, not merged.
 */
function lineKey(productId: string, selectedTier?: number, selectedVariant?: string): string {
  return [productId, selectedTier ?? '', selectedVariant ?? ''].join('__');
}

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => ({
      items: [],
      fulfillment: null,

      addItem: (product, quantity, selectedTier, selectedVariant) => {
        const added = computeLineTotal(product, quantity, selectedTier);
        trackFunnel('Product Added', { products: [productLine(product, quantity, added, selectedTier, selectedVariant)], value: added });
        set((state) => {
          const key = lineKey(product.id, selectedTier, selectedVariant);
          const existing = state.items.find(
            (i) => lineKey(i.productId, i.selectedTier, i.selectedVariant) === key
          );

          if (existing) {
            return {
              items: state.items.map((i) =>
                lineKey(i.productId, i.selectedTier, i.selectedVariant) === key
                  ? {
                      ...i,
                      quantity: i.quantity + quantity,
                      lineTotal: computeLineTotal(product, i.quantity + quantity, selectedTier),
                    }
                  : i
              ),
            };
          }

          return {
            items: [
              ...state.items,
              {
                productId: product.id,
                product,
                quantity,
                selectedTier,
                selectedVariant,
                lineTotal: computeLineTotal(product, quantity, selectedTier),
              },
            ],
          };
        });
      },

      removeItem: (productId, selectedTier, selectedVariant) => {
        set((state) => {
          const kept = state.items.filter(
            (i) =>
              lineKey(i.productId, i.selectedTier, i.selectedVariant) !==
              lineKey(productId, selectedTier, selectedVariant)
          );
          // An add-on leaves with the item it was bought for (the Taste Pack with the 10:10 box).
          return {
            items: kept.filter((i) => !i.product.addOnFor || kept.some((k) => k.productId === i.product.addOnFor)),
          };
        });
      },

      updateQuantity: (productId, quantity, selectedTier, selectedVariant) => {
        if (quantity <= 0) {
          get().removeItem(productId, selectedTier, selectedVariant);
          return;
        }
        set((state) => ({
          items: state.items.map((i) =>
            lineKey(i.productId, i.selectedTier, i.selectedVariant) ===
            lineKey(productId, selectedTier, selectedVariant)
              ? {
                  ...i,
                  quantity,
                  lineTotal: computeLineTotal(i.product, quantity, selectedTier),
                }
              : i
          ),
        }));
      },

      clearCart: () => set({ items: [], fulfillment: null }),

      setFulfillment: (details) => set({ fulfillment: details }),

      getItemCount: () =>
        get().items.reduce((sum, i) => sum + i.quantity, 0),

      getSubtotal: () =>
        get().items.reduce((sum, i) => sum + i.lineTotal, 0),

      getTotalPieces: () => getTotalPieces(get().items),

      isLargeOrder: () => getTotalPieces(get().items) > 150,
    }),
    {
      name: 'amamma-jaadi-cart',
      partialize: (state) => ({ items: state.items }),
      // A saved cart keeps a copy of each product: re-read today's catalog so a
      // price change shows in the cart and checkout, not only at payment.
      merge: (persisted, current) => ({
        ...current,
        items: ((persisted as Partial<CartState> | undefined)?.items ?? []).flatMap((item) => {
          const product = getProductById(item.productId);
          if (!product) return [];
          // A sweet saved in a size that is gone moves to today's first size
          // (the 22-piece 11:11 box → the 10:10 box, 16 pcs Malpuri → 15 pcs).
          const sizes = product.category === 'sweets' ? product.quantityOptions : undefined;
          const selectedTier = sizes?.length && !sizes.includes(item.selectedTier ?? -1) ? sizes[0] : item.selectedTier;
          // Box contents that are gone move to today's first choice
          // (the Mini Combo's 16 pcs Guntur Malpuri → the 8 + 8 mix, same price).
          const choices = product.variantOptions;
          // A box saved before it had choices (the 10:10 box until 2026-11-29) gets the first one.
          const selectedVariant = choices?.length && (item.selectedVariant == null
            || !choices.includes(currentVariant(product, item.selectedVariant))) ? product.classicVariant ?? choices[0] : item.selectedVariant;
          return [{ ...item, product, selectedTier, selectedVariant, lineTotal: computeLineTotal(product, item.quantity, selectedTier) }];
        }),
      }),
    }
  )
);
