'use client';

import { useId, useState } from 'react';
import Image from 'next/image';
import { ShoppingBag, Eye, CreditCard, Clock, Sparkles, Gift } from 'lucide-react';
import { Product } from '@/types';
import { useCartStore } from '@/store/cart';
import { calculateSweetPrice, isBobbatluProduct, isBoxStockProduct, isFixedPriceBox, isPieceStockSweet, isVariantAvailable, regularSweetPrice } from '@/data/products';
import { useStock } from '@/hooks/useStock';
import { formatCurrency, strikeThrough } from '@/lib/utils';
import { renderDescription } from '@/lib/description';

interface SweetCardProps {
  product: Product;
  /** First card on the page: load its photo right away (likely the LCP image). */
  eager?: boolean;
}

/**
 * The per-piece badge: "From $2.50/pc" when a pack costs more per piece than the
 * regular price (15 Malpuri for $40 is $2.67/pc; 25 and 50 are $2.50/pc).
 */
export function perPieceBadge(product: Pick<Product, 'unitPrice' | 'tierPrices' | 'quantityOptions'>): string {
  const dearer = (product.quantityOptions ?? []).some((tier) => calculateSweetPrice(product, tier) > product.unitPrice * tier + 0.001);
  return `${dearer ? 'From ' : ''}${formatCurrency(product.unitPrice)}/pc`;
}

export default function SweetCard({ product, eager = false }: SweetCardProps) {
  const tiers = product.quantityOptions || [16, 25, 50];
  const [selectedTier, setSelectedTier] = useState(tiers[0]);
  const quantityId = useId();
  // A boxed sweet with contents choices (the 10:10 box: 10 + 10, 20 Malpuri or 20 Malai Khaja).
  const variants = product.variantOptions ?? [];
  const openVariants = variants.filter((v) => isVariantAvailable(product, v));
  const [selectedVariant, setSelectedVariant] = useState(openVariants[0] ?? variants[0]);
  const contentsId = useId();
  const [added, setAdded] = useState(false);
  const addItem = useCartStore((s) => s.addItem);
  const isBobbatlu = isBobbatluProduct(product.id);
  // Assorted boxes have a hard limit in whole boxes; Bobbatlu stock only
  // changes the preparation notice. `count === null` means untracked.
  const isAssortedBox = isBoxStockProduct(product.id);
  // Loose Malpuri / Malai Khaja: a hard limit in pieces, per pack size.
  const isPieceSweet = isPieceStockSweet(product.id);
  const { count, loaded } = useStock(isBobbatlu || isAssortedBox || isPieceSweet ? product.id : null);
  const boxesInCart = useCartStore((s) => s.items
    .filter((item) => item.productId === product.id)
    .reduce((sum, item) => sum + item.quantity, 0));
  const piecesInCart = useCartStore((s) => s.items
    .filter((item) => item.productId === product.id)
    .reduce((sum, item) => sum + item.quantity * (item.selectedTier ?? 0), 0));
  const piecesLeft = isPieceSweet && loaded && count !== null ? count - piecesInCart : null;
  const tierAvailable = (tier: number) => piecesLeft === null || tier <= piecesLeft;
  const readyFromStock = isBobbatlu && (count ?? 0) >= selectedTier;
  const prepNotice = readyFromStock ? 'Freshly made and in stock.' : product.prepNotice;
  const freshNotice = readyFromStock || product.prepNoticeTone === 'fresh';

  const currentPrice = calculateSweetPrice(product, selectedTier);
  const regularPrice = regularSweetPrice(product, selectedTier);

  const boxLimit = isAssortedBox && loaded && count !== null ? count : null;
  const smallestTier = Math.min(...tiers);
  const soldOut = !product.inStock || (boxLimit !== null && boxLimit <= 0)
    || (isPieceSweet && loaded && count !== null && count < smallestTier)
    || (variants.length > 0 && openVariants.length === 0);
  const limitReached = !soldOut && ((boxLimit !== null && boxesInCart >= boxLimit) || !tierAvailable(selectedTier));
  const lowStock = !soldOut && boxLimit !== null && boxLimit <= 5;

  const handleAdd = () => {
    if (soldOut || limitReached) return;
    addItem(product, 1, selectedTier, variants.length > 0 ? selectedVariant : undefined);
    setAdded(true);
    setTimeout(() => setAdded(false), 1500);
  };

  const photos = [{ src: product.image, alt: product.name }, ...(product.additionalImages ?? [])];
  const outOfStockOverlay = soldOut && (
    <div className="absolute inset-0 bg-white/70 flex items-center justify-center">
      <span className="bg-brand-charcoal text-white text-xs font-semibold px-3 py-1.5 rounded-full uppercase tracking-wide">
        Out of Stock
      </span>
    </div>
  );

  return (
    // The home page's "Buy now" links here (/sweets#slug); scroll-mt keeps it below the sticky header.
    <div id={product.slug} className="card group scroll-mt-40">
      {photos.length > 1 ? (
        // Boxed sweets (the Assorted Box) use the gift-box look: closed and
        // open photos side by side with a Gift Box badge.
        <div className="relative aspect-[4/3] overflow-hidden bg-gradient-to-br from-brand-gold/10 to-brand-cream">
          <div className="absolute inset-0 flex">
            {photos.map((photo, i) => (
              <div key={photo.src} className="relative flex-1 min-w-0">
                <Image
                  src={photo.src}
                  alt={photo.alt}
                  fill
                  loading={eager ? 'eager' : 'lazy'}
                  fetchPriority={eager && i === 0 ? 'high' : undefined}
                  sizes="(max-width: 768px) 50vw, 25vw"
                  className={product.imageFit === 'contain' ? 'object-contain' : 'object-cover group-hover:scale-105 transition-transform duration-500'}
                />
              </div>
            ))}
          </div>
          <div className="absolute inset-0 bg-gradient-to-t from-black/30 to-transparent" />
          <span className="absolute bottom-4 left-4 flex items-center gap-1.5 bg-brand-gold text-white text-sm font-semibold px-3 py-1.5 rounded-full">
            <Gift size={14} />
            Gift Box
          </span>
          {product.ribbon && (
            // Diagonal sash across the top-left corner of the photo.
            <span className="pointer-events-none absolute top-11 -left-12 w-52 -rotate-45 bg-brand-maroon text-center font-body text-[11px] font-semibold uppercase tracking-wider text-white py-1.5 shadow-md">
              {product.ribbon}
            </span>
          )}
          {outOfStockOverlay}
        </div>
      ) : (
        <div className="relative aspect-[4/3] overflow-hidden bg-brand-cream">
          <Image
            src={product.image}
            alt={product.name}
            fill
            loading={eager ? 'eager' : 'lazy'}
            fetchPriority={eager ? 'high' : undefined}
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
            className={`${product.imageFit === 'contain' ? 'object-contain' : 'object-cover'} group-hover:scale-105 transition-transform duration-500`}
          />
          {/* A fixed-price box isn't sold per piece, so it gets no per-piece badge. */}
          {!isFixedPriceBox(product) && (
            <span className="absolute top-3 right-3 bg-brand-gold text-white text-xs font-medium px-2.5 py-1 rounded-full">
              {perPieceBadge(product)}
            </span>
          )}
          {outOfStockOverlay}
        </div>
      )}

      <div className="p-5 space-y-4">
        <div>
          <h3 className="font-display text-xl font-semibold text-brand-charcoal">
            {product.name}
          </h3>
          <p className={`font-body text-sm text-brand-charcoal/60 mt-1.5 leading-relaxed ${product.description.includes('\n') ? '' : 'line-clamp-2'}`}>
            {renderDescription(product.description)}
          </p>
        </div>

        {prepNotice &&
          (freshNotice ? (
            // Reassurance (made fresh daily) — reads as good news, not a caution.
            <div className="flex items-start gap-2 bg-green-50 border border-green-200 rounded-lg px-3 py-2">
              <Sparkles size={14} className="text-green-600 shrink-0 mt-0.5" />
              <p className="font-body text-xs text-green-800">{prepNotice}</p>
            </div>
          ) : (
            // Lead time required — the customer needs to plan ahead.
            <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              <Clock size={14} className="text-amber-600 shrink-0 mt-0.5" />
              <p className="font-body text-xs text-amber-800">{prepNotice}</p>
            </div>
          ))}

        {variants.length > 0 && (
          <div>
            <label htmlFor={contentsId} className="label-text">Choose contents</label>
            <select
              id={contentsId}
              value={selectedVariant}
              onChange={(e) => setSelectedVariant(e.target.value)}
              disabled={soldOut}
              className="input-field"
            >
              {variants.map((v) => (
                <option key={v} value={v} disabled={!isVariantAvailable(product, v)}>
                  {v}{isVariantAvailable(product, v) ? '' : ' (Sold out)'}
                </option>
              ))}
            </select>
            {openVariants.length > 1 && (
              <p className="font-body text-xs text-brand-charcoal/50 mt-1">
                Same price for every option.
              </p>
            )}
          </div>
        )}

        {/* Tier Selection */}
        <div>
          <label htmlFor={quantityId} className="label-text">Quantity</label>
          <select
            id={quantityId}
            value={selectedTier}
            onChange={(e) => setSelectedTier(Number(e.target.value))}
            className="input-field"
          >
            {tiers.map((tier) => {
              // A bulk discount shows the regular price struck through. <option>
              // can't be styled, so the line is drawn with characters; screen
              // readers get the plain wording from aria-label.
              const price = formatCurrency(calculateSweetPrice(product, tier));
              const regular = regularSweetPrice(product, tier);
              return (
                <option key={tier} value={tier} disabled={!tierAvailable(tier)}
                  aria-label={regular !== null ? `${tier} pcs, ${price}, regular price ${formatCurrency(regular)}` : undefined}>
                  {tier} pcs — {price}
                  {regular !== null ? `  ${strikeThrough(formatCurrency(regular))}` : ''}
                  {tierAvailable(tier) ? '' : ' (Sold out)'}
                </option>
              );
            })}
          </select>
        </div>

        {/* Dynamic Price */}
        <div className="flex items-baseline gap-2">
          <span className="font-display text-2xl font-bold text-brand-maroon">
            {formatCurrency(currentPrice)}
          </span>
          {regularPrice !== null && (
            <s className="font-body text-sm text-brand-charcoal/50" aria-label={`Regular price ${formatCurrency(regularPrice)}`}>
              {formatCurrency(regularPrice)}
            </s>
          )}
          <span className="font-body text-xs text-brand-charcoal/50">
            for {selectedTier} pieces
          </span>
        </div>

        {/* Actions */}
        <div className="flex flex-col gap-2">
          <button onClick={handleAdd} disabled={soldOut || limitReached} className="btn-primary w-full gap-2">
            <ShoppingBag size={16} />
            {soldOut ? 'Out of Stock' : limitReached ? (isPieceSweet ? (piecesLeft !== null && piecesLeft < smallestTier ? 'All available in cart' : 'Sold out — pick a smaller pack') : 'All available boxes in cart') : added ? 'Added!' : 'Add to Cart'}
          </button>
          {lowStock && (
            <p className="font-body text-xs font-medium text-amber-600 text-center">
              Only {boxLimit} {boxLimit === 1 ? 'box' : 'boxes'} left
            </p>
          )}
          <div className="grid grid-cols-2 gap-2">
            <a href="/checkout" className="btn-secondary text-center text-xs py-2">
              <Eye size={14} className="inline mr-1" />
              View Cart
            </a>
            <a href="/checkout" className="btn-gold text-center text-xs py-2">
              <CreditCard size={14} className="inline mr-1" />
              Checkout
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
