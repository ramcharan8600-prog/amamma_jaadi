/**
 * PRODUCT CATALOG (source of truth)
 *
 * The storefront and server-side price recomputation read products from this
 * file. Orders/sessions are persisted in Cloudflare D1 (see lib/d1-schema.sql),
 * but the product catalog itself is code-managed here.
 *
 * Prices here are authoritative — create-session recomputes every total from them.
 */
import { Product, PickupLocation, ProductCategory } from '@/types';

// ============================================================
// Product Catalog — Amamma Jaadi
// ============================================================

/** The $48 Mini Combo Pack: a box-only cart ships $3.99 in Texas and a flat $7.99 to nearby states. */
export const MINI_COMBO_PACK_PRODUCT_ID = 'gift-box-mini-combo';
export const MINI_PARTY_BOX_PRODUCT_ID = 'gift-box-party';

export const PRODUCTS: Product[] = [
  // ── Pickles ──────────────────────────────────────────────
  {
    id: 'pickle-chicken',
    slug: 'chicken-pickle',
    name: 'Chicken Pickle',
    description:
      'Tender chicken pieces marinated in a fiery blend of traditional Andhra spices, slow-cooked to perfection in cold-pressed sesame oil. A bold, tangy pickle that pairs beautifully with steamed rice.',
    category: 'pickles',
    unitPrice: 18,
    image: '/images/web/chicken-pickle.webp',
    sizeLabel: '12oz / 354ml Glass Jar',
    isFixedQuantity: true,
    inStock: true,
    tags: ['spicy', 'non-veg', 'andhra'],
  },
  {
    id: 'pickle-gongura-chicken',
    slug: 'gongura-chicken-pickle',
    name: 'Gongura Chicken Pickle',
    description:
      'Made with fresh boneless chicken and tangy gongura, blended with traditional Andhra spices.',
    category: 'pickles',
    unitPrice: 19,
    image: '/images/web/chicken-pickle.webp',
    sizeLabel: '12oz / 354ml Glass Jar',
    isFixedQuantity: true,
    inStock: true,
    tags: ['spicy', 'non-veg', 'andhra'],
  },
  {
    id: 'pickle-mutton',
    slug: 'mutton-pickle',
    name: 'Mutton Pickle',
    description:
      'Succulent mutton pieces infused with roasted mustard, fenugreek, and red chilli in a rich sesame oil base. An heirloom recipe passed down through generations.',
    category: 'pickles',
    unitPrice: 21,
    image: '/images/web/mutton-pickle.webp',
    sizeLabel: '12oz / 354ml Glass Jar',
    isFixedQuantity: true,
    inStock: true,
    tags: ['spicy', 'non-veg', 'andhra'],
  },
  {
    id: 'pickle-prawns',
    slug: 'prawns-pickle',
    name: 'Prawns Pickle',
    description:
      'Fresh prawns tossed in a vibrant masala of curry leaves, garlic, and coastal spices, preserved in premium sesame oil. A taste of the Andhra coastline in every bite.',
    category: 'pickles',
    unitPrice: 21,
    image: '/images/web/prawns-pickle.webp',
    sizeLabel: '12oz / 354ml Glass Jar',
    isFixedQuantity: true,
    inStock: true,
    tags: ['spicy', 'non-veg', 'seafood', 'andhra'],
  },

  // ── Sweets ───────────────────────────────────────────────
  {
    id: 'sweet-malpuri',
    slug: 'guntur-malpuri',
    name: 'Guntur Malpuri',
    description:
      'A signature Guntur delicacy — deep-fried discs of refined flour soaked in fragrant sugar syrup infused with cardamom. Crispy on the outside, melt-in-your-mouth inside.',
    category: 'sweets',
    unitPrice: 2.5,
    // 15 pieces for $40 (owner, 2026-10-12); 25 pieces for $65 (owner, 2026-10-18); 50 stays at $2.50/pc.
    tierPrices: { 15: 40, 25: 65 },
    image: '/images/web/guntur-malpuri.webp',
    imageFit: 'contain',
    quantityOptions: [15, 25, 50],
    inStock: true,
    prepNotice: 'Made fresh every day.',
    prepNoticeTone: 'fresh',
    tags: ['traditional', 'andhra', 'festival'],
  },
  {
    id: 'sweet-malai-khaja',
    slug: 'nellore-malai-khaja',
    name: 'Nellore Malai Khaja',
    description:
      'Flaky, layered pastry from Nellore, delicately fried and dipped in sugar syrup. Each layer shatters into a shower of sweetness — a true South Indian masterpiece.',
    category: 'sweets',
    unitPrice: 2.5,
    // 15 pieces for $40 (owner, 2026-10-12); 25 pieces for $65 (owner, 2026-10-18); 50 stays at $2.50/pc.
    tierPrices: { 15: 40, 25: 65 },
    image: '/images/web/nellore-malai-khaja.webp',
    quantityOptions: [15, 25, 50],
    inStock: true,
    prepNotice: 'Made fresh every day.',
    prepNoticeTone: 'fresh',
    tags: ['traditional', 'andhra', 'festival', 'premium'],
  },
  {
    // The 10:10 box: a single 20-piece box on the sweets tier, tax and pickup rules.
    // Stock is counted separately, in whole boxes (see isStockTracked).
    id: 'sweet-assorted-box',
    slug: 'assorted-sweets-box',
    name: 'Assorted Box — Malpuri & Malai Khaja',
    ribbon: 'Special Edition',
    // **…** renders bold; each new line starts a line on the card and "* " makes
    // it a bullet. Markers are stripped for search engines.
    description:
      'Made for **your 10:10 sweet cravings**. Choose your 20 pieces:\n* **10 Guntur Malpuri + 10 Nellore Malai Khaja**\n* or **20 Guntur Malpuri**\n* or **20 Nellore Malai Khaja**\nShipping throughout the USA.',
    category: 'sweets',
    // 20 pieces for $60 ($3/pc). Orders placed before 2026-10-12 hold the 22-piece
    // 11:11 box; the production sheet counts those by their own size.
    unitPrice: 3,
    tierPrices: { 20: 60 },
    // Shown under the item in order emails so the team packs 11 + 11.
    emailDetails: ['Made for your 10:10 sweet cravings', '• 10 Guntur Malpuri', '• 10 Nellore Malai Khaja'],
    image: '/images/web/texas-limited-gift-box-closed.webp',
    imageFit: 'contain',
    // Shown side by side with the closed box, like the Sweet Memories gift box.
    additionalImages: [{
      src: '/images/web/texas-limited-gift-box-open.webp',
      alt: 'Assorted Box open with individually wrapped Malpuri and Malai Khaja',
    }],
    quantityOptions: [20],
    // Contents choices, same price (owner, 2026-11-29). The chosen one is saved in the
    // order line's name, so the kitchen list counts it; the first is the classic 10 + 10.
    variantOptions: ['10:10 Assorted: 10 Malpuri + 10 Malai Khaja', '20 pcs Guntur Malpuri', '20 pcs Nellore Malai Khaja'],
    classicVariant: '10:10 Assorted: 10 Malpuri + 10 Malai Khaja',
    inStock: true,
    prepNotice: 'Made fresh every day.',
    prepNoticeTone: 'fresh',
    tags: ['traditional', 'andhra', 'festival', 'gifting'],
  },
  {
    // 8 Bobbatlu + 8 Kova Bobbatlu in one box at $48.99. Stock is counted in
    // whole boxes like the Assorted Box; needs 2 days' notice for pickup (getPickupLeadDays).
    id: 'sweet-assorted-bobbatlu-box',
    slug: 'assorted-bobbatlu-box',
    name: 'Assorted Bobbatlu Box — Bobbatlu & Kova Bobbatlu',
    description:
      'Made for your **8:8 Bobbatlu cravings**, with **Ghee**\n* **8 Bobbatlu**\n* **8 Kova Bobbatlu**',
    category: 'sweets',
    unitPrice: 3,
    tierPrices: { 16: 49.99 },
    emailDetails: ['Made for your 8:8 Bobbatlu cravings, with Ghee', '• 8 Bobbatlu', '• 8 Kova Bobbatlu'],
    image: '/images/web/bobbatlu.webp',
    quantityOptions: [16],
    inStock: true,
    prepNotice: 'Made fresh to order — please allow 2 days for preparation.',
    tags: ['traditional', 'andhra', 'festival', 'ghee'],
  },
  {
    // Temporary checkout add-on (Oct 2026), only with the 10:10 Assorted Box: in
    // Texas next to a shipping coupon, out of state for anyone with the box (it
    // ships at the box's rate). Never listed on the Sweets page or sold alone.
    id: 'sweet-bobbatlu-taste-pack',
    slug: 'bobbatlu-taste-pack',
    name: 'Bobbatlu Taste Pack',
    description: 'Eight Bobbatlu made with pure **Ghee** — a taste of Amamma\'s recipe.',
    category: 'sweets',
    unitPrice: 3,
    image: '/images/web/bobbatlu.webp',
    quantityOptions: [8],
    inStock: true,
    addOnOnly: true,
    addOnFor: 'sweet-assorted-box',
    emailDetails: ['• 8 Bobbatlu'],
    prepNotice: 'Made fresh to order — please allow 2 days for preparation.',
    tags: ['traditional', 'andhra', 'ghee'],
  },
  {
    // Pickup add-on (owner, 2026-11-26): 6 Bobbatlu for $20, offered at checkout
    // once a pickup date at least 2 days out is chosen (the chef's Bobbatlu
    // notice). Joins any pickup order; never delivered, listed or sold alone.
    id: 'sweet-bobbatlu-pickup-taste-pack',
    slug: 'bobbatlu-pickup-taste-pack',
    name: 'Bobbatlu Taste Pack',
    description: 'Six Bobbatlu made with pure **Ghee** — a taste of Amamma\'s recipe.',
    category: 'sweets',
    unitPrice: 3,
    tierPrices: { 6: 20 },
    image: '/images/web/bobbatlu.webp',
    quantityOptions: [6],
    inStock: true,
    addOnOnly: true,
    pickupOnly: true,
    emailDetails: ['• 6 Bobbatlu'],
    prepNotice: 'Made fresh to order — order by 6:30 PM for next-day pickup.',
    tags: ['traditional', 'andhra', 'ghee'],
  },
  {
    id: 'sweet-bobbatlu',
    slug: 'bobbatlu',
    name: 'Bobbatlu',
    description:
      'Made with pure **Ghee** — thin, golden flatbreads stuffed with a sweet filling of chana dal and jaggery, cooked on a griddle. Amamma\'s recipe, made with patience and love.',
    category: 'sweets',
    unitPrice: 3,
    image: '/images/web/bobbatlu.webp',
    quantityOptions: [16, 25, 50],
    // Bigger packs are discounted; the regular $3/pc price shows struck through.
    tierPrices: { 25: 70, 50: 135 },
    inStock: true,
    prepNotice: 'Made fresh to order — please allow 2 days for preparation.',
    tags: ['traditional', 'andhra', 'festival', 'ghee'],
  },
  {
    id: 'sweet-kova-bobbatlu',
    slug: 'kova-bobbatlu',
    name: 'Kova Bobbatlu',
    description:
      'Made with pure **Ghee** — thin, golden flatbreads stuffed with a rich, sweet kova filling, cooked on a griddle. A creamy twist on a traditional favourite.',
    category: 'sweets',
    unitPrice: 3,
    image: '/images/web/bobbatlu.webp',
    quantityOptions: [16, 25, 50],
    inStock: true,
    prepNotice: 'Made fresh to order — please allow 2 days for preparation.',
    tags: ['traditional', 'andhra', 'festival', 'ghee', 'milk-based'],
  },
  {
    id: 'sweet-kova',
    slug: 'kova',
    name: 'Kova',
    description:
      'Slow-simmered A2 milk reduced to a rich, caramelised fudge. Flavoured with cardamom and garnished with slivers of pistachio. Pure indulgence, one spoonful at a time.',
    category: 'sweets',
    unitPrice: 2.25,
    image: '/images/web/pala-kova.webp',
    quantityOptions: [16, 25, 50],
    inStock: true,
    prepNotice: 'Made fresh to order — pickup available from tomorrow. Please allow 1–2 days for preparation.',
    tags: ['traditional', 'andhra', 'milk-based'],
  },

  // ── Gift Boxes ───────────────────────────────────────────
  {
    id: 'gift-box-sweet-memories',
    slug: 'sweet-memories-gift-box',
    name: 'Sweet Memories Gift Box (Texas Limited Edition)',
    description:
      'A desi-style sweets gift box with 12 pieces, packed in an elegant matt-finish box. Perfect for festivals, birthdays, and celebrations. Pickup only, at our partner locations in Plano, Frisco and Irving. Need delivery? Choose the Mini Combo Pack.',
    category: 'gift-boxes',
    unitPrice: 30,
    image: '/images/web/texas-limited-gift-box-closed.webp',
    imageFit: 'contain',
    additionalImages: [{
      src: '/images/web/texas-limited-gift-box-open.webp',
      alt: 'Texas Limited Edition gift box open with individually wrapped sweets',
    }],
    isFixedQuantity: true,
    inStock: true,
    pickupOnly: true,
    ribbon: '#Pick-up limited',
    // The 6 + 6 mix is listed first, so the card opens on it.
    variantOptions: [
      'Mix: 6 Malpuri + 6 Malai Khaja',
      '12 pcs Guntur Malpuri',
      '12 pcs Nellore Malai Khaja',
    ],
    renamedVariants: { 'Mix — 6 pcs Malpuri + 6 pcs Malai Khaja': 'Mix: 6 Malpuri + 6 Malai Khaja' },
    tags: ['gifting', 'festival', 'celebrations'],
  },
  {
    id: MINI_COMBO_PACK_PRODUCT_ID,
    slug: 'mini-combo-pack',
    name: 'Mini Combo Pack - #Delivery',
    description:
      'Our combo gift box for delivery: 8 Guntur Malpuri + 8 Nellore Malai Khaja (16 pieces) in a desi-style matt-finish box. Free pickup is available too.',
    category: 'gift-boxes',
    unitPrice: 48,
    image: '/images/web/texas-limited-gift-box-closed.webp',
    imageFit: 'contain',
    additionalImages: [{
      src: '/images/web/texas-limited-gift-box-open.webp',
      alt: 'Mini Combo Pack open with individually wrapped Malpuri and Malai Khaja',
    }],
    isFixedQuantity: true,
    inStock: true,
    deliveryZones: ['texas', 'nearby'],
    // One choice for now, shown like the other boxes' contents dropdown. The
    // all-Malpuri choice from the weekend of Oct 24–25, 2026 is gone (owner, 2026-11-03).
    variantOptions: ['Assorted: 8 Malpuri + 8 Malai Khaja'],
    tags: ['gifting', 'festival', 'celebrations'],
  },
  {
    id: MINI_PARTY_BOX_PRODUCT_ID,
    slug: 'mini-party-box',
    name: 'Mini Party Box',
    ribbon: '#Pick-up only',
    description:
      'Our bigger box for parties and gatherings: 20 pieces of Guntur Malpuri, Nellore Malai Khaja, or a 10 + 10 mix, in a desi-style matt-finish sweets gift box. Pickup only, at our partner locations in Plano, Frisco and Irving. Need delivery? Choose the 10:10 Assorted Box.',
    category: 'gift-boxes',
    // Pickup boxes are $2.50/pc; boxes that ship are $3/pc (owner, 2026-10-12).
    unitPrice: 50,
    image: '/images/web/gift-box.webp',
    isFixedQuantity: true,
    inStock: true,
    pickupOnly: true,
    variantOptions: [
      '20 pcs Guntur Malpuri',
      '20 pcs Nellore Malai Khaja',
      'Mix: 10 Malpuri + 10 Malai Khaja',
    ],
    renamedVariants: { 'Mix — 10 pcs Malpuri + 10 pcs Malai Khaja': 'Mix: 10 Malpuri + 10 Malai Khaja' },
    tags: ['gifting', 'events', 'party', 'corporate'],
  },
];

/** Pickles, the Assorted Boxes, Malpuri and Malai Khaja have a hard stock limit; Bobbatlu falls back to made-to-order. */
export const TRACKED_CATEGORY: ProductCategory = 'pickles';
export const BOBBATLU_PRODUCT_ID = 'sweet-bobbatlu';
export const KOVA_BOBBATLU_PRODUCT_ID = 'sweet-kova-bobbatlu';
/** Counted in whole boxes, separately from the loose sweets it contains. */
export const ASSORTED_BOX_PRODUCT_ID = 'sweet-assorted-box';
export const ASSORTED_BOBBATLU_BOX_PRODUCT_ID = 'sweet-assorted-bobbatlu-box';
/** Pickup gift box of 12 (6 Malpuri + 6 Malai Khaja, or 12 of one); every choice shares one box count. */
export const SWEET_MEMORIES_BOX_PRODUCT_ID = 'gift-box-sweet-memories';
/** Checkout add-on offered alongside a Texas shipping coupon (temporary promotion). */
export const BOBBATLU_TASTE_PACK_PRODUCT_ID = 'sweet-bobbatlu-taste-pack';
/** Pickup add-on: 6 Bobbatlu for $20, offered once the pickup date is 2+ days out. */
export const BOBBATLU_PICKUP_TASTE_PACK_PRODUCT_ID = 'sweet-bobbatlu-pickup-taste-pack';
/** Boxes whose stock is counted in whole boxes, separately from loose sweets. */
export const BOX_STOCK_PRODUCT_IDS: readonly string[] = [ASSORTED_BOX_PRODUCT_ID, ASSORTED_BOBBATLU_BOX_PRODUCT_ID, SWEET_MEMORIES_BOX_PRODUCT_ID,
  MINI_COMBO_PACK_PRODUCT_ID, MINI_PARTY_BOX_PRODUCT_ID];

export function isBoxStockProduct(productId: string): boolean {
  return BOX_STOCK_PRODUCT_IDS.includes(productId);
}

export function isVariantAvailable(product: Pick<Product, 'unavailableVariants'>, variant: string): boolean {
  return !product.unavailableVariants?.includes(variant);
}

/** A single-size box sold at a fixed price (e.g. the Assorted Boxes), not per piece. */
export function isFixedPriceBox(product: Pick<Product, 'quantityOptions' | 'tierPrices'>): boolean {
  return product.quantityOptions?.length === 1 && product.tierPrices?.[product.quantityOptions[0]] !== undefined;
}

export function isBobbatluProduct(productId: string): boolean {
  return productId === BOBBATLU_PRODUCT_ID || productId === KOVA_BOBBATLU_PRODUCT_ID;
}

/**
 * Loose Malpuri and Malai Khaja (not the boxes they go into): counted in pieces,
 * and unlike Bobbatlu a pack size sells out when not enough pieces are left.
 */
export const PIECE_STOCK_SWEET_IDS: readonly string[] = ['sweet-malpuri', 'sweet-malai-khaja'];

export function isPieceStockSweet(productId: string): boolean {
  return PIECE_STOCK_SWEET_IDS.includes(productId);
}

export function isStockTracked(product: Product): boolean {
  return product.category === TRACKED_CATEGORY || isBobbatluProduct(product.id) ||
    isBoxStockProduct(product.id) || isPieceStockSweet(product.id);
}

/** Jars for pickles; individual pieces for Bobbatlu, Malpuri and Malai Khaja pack sizes. */
export function stockUnits(productId: string, quantity: number, selectedTier?: number | null): number {
  if (isBobbatluProduct(productId)) return quantity * (selectedTier ?? 16);
  if (isPieceStockSweet(productId)) return quantity * (selectedTier ?? 15);
  return quantity;
}

export function getBobbatluPieces(items: Array<{ productId: string; quantity: number; selectedTier?: number | null }>, productId = BOBBATLU_PRODUCT_ID): number {
  return items.filter(item => item.productId === productId)
    .reduce((sum, item) => sum + stockUnits(item.productId, item.quantity, item.selectedTier), 0);
}

// ── Pickup Locations ────────────────────────────────────────
export const PICKUP_LOCATIONS: PickupLocation[] = [
  {
    id: 'plano-biryanify',
    name: 'Biryanify - Plano',
    address: '4006W Plano Pkwy',
    city: 'Plano',
    state: 'TX',
    zip: '75093',
    pickupHours: { from: '6:30 PM', until: '12:50 AM' },
  },
  {
    id: 'irving-biryanify',
    name: 'Biryanify - Irving',
    address: '9400 N MacArthur Blvd #150',
    city: 'Irving',
    state: 'TX',
    zip: '75063',
    pickupHours: { from: '6:30 PM', until: '12:45 AM' },
    // Partnership ended Sept 27, 2026; kept so earlier orders still resolve.
    active: false,
  },
  {
    id: 'frisco-ravibabu',
    name: 'Ravi Babu Biryani - Frisco',
    address: '6226 All Stars Ave',
    city: 'Frisco',
    state: 'TX',
    zip: '75033',
    pickupHours: { from: '6:30 PM', until: '10:25 PM' },
  },
  {
    id: 'irving-ravibabu',
    name: 'Ravi Babu Biryani - Irving',
    address: '8505 Walton Blvd',
    city: 'Irving',
    state: 'TX',
    zip: '75063',
    pickupHours: { from: '6:30 PM', until: '1:30 AM' },
  },
];

// ── Helper lookups ──────────────────────────────────────────
/** A saved contents choice in its current wording (renamed options map to their new label). */
export function currentVariant(product: Pick<Product, 'renamedVariants'>, variant: string): string {
  return product.renamedVariants?.[variant] ?? variant;
}

export function getProductById(id: string): Product | undefined {
  return PRODUCTS.find((p) => p.id === id);
}

export function getProductBySlug(slug: string): Product | undefined {
  return PRODUCTS.find((p) => p.slug === slug);
}

/** Products listed on a category page; checkout-only add-ons are never listed. */
export function getProductsByCategory(category: string): Product[] {
  return PRODUCTS.filter((p) => p.category === category && !p.addOnOnly);
}

export function getPickupLocationById(id: string): PickupLocation | undefined {
  return PICKUP_LOCATIONS.find((l) => l.id === id);
}

/** Locations customers can choose for new orders. */
export const ACTIVE_PICKUP_LOCATIONS: PickupLocation[] = PICKUP_LOCATIONS.filter((l) => l.active !== false);

/** "6:30 PM and 10:25 PM" — the pickup window for a location, as shown to customers. */
export function pickupWindowLabel(location: Pick<PickupLocation, 'pickupHours'>): string {
  return `${location.pickupHours.from} and ${location.pickupHours.until}`;
}

export function isActivePickupLocation(id: unknown): boolean {
  return typeof id === 'string' && ACTIVE_PICKUP_LOCATIONS.some((l) => l.id === id);
}

/**
 * Categories exempt from Texas sales tax.
 *
 * Texas exempts bakery items, so sweets/pastries are not taxed. Gift boxes are
 * included because they contain only baked sweets. Pickles are taxable.
 * Changing this list is the ONLY place tax treatment needs to be edited — both
 * the checkout UI and the server read it through `isProductTaxExempt`.
 */
export const TAX_EXEMPT_CATEGORIES: ProductCategory[] = ['sweets', 'gift-boxes'];

/** True when a product is not subject to sales tax. */
export function isProductTaxExempt(product: Pick<Product, 'category'>): boolean {
  return TAX_EXEMPT_CATEGORIES.includes(product.category);
}

/** Map product ids to a comma-joined list of readable names (unknown ids kept as-is). */
export function productNamesFromIds(ids: string[]): string {
  return ids.map((id) => getProductById(id)?.name || id).join(', ');
}

export function calculateSweetPrice(product: Pick<Product, 'unitPrice' | 'tierPrices'>, tier: number): number {
  return product.tierPrices?.[tier] ?? product.unitPrice * tier;
}

/** The regular price (unitPrice × pieces) when a pack is discounted below it, else null. */
export function regularSweetPrice(product: Pick<Product, 'unitPrice' | 'tierPrices'>, tier: number): number | null {
  const regular = product.unitPrice * tier;
  return calculateSweetPrice(product, tier) < regular ? regular : null;
}

/** Total pieces across all cart items (for large-order restriction) */
export function getTotalPieces(
  items: { quantity: number; selectedTier?: number; product: Product }[]
): number {
  return items.reduce((sum, item) => {
    if (item.product.category === 'sweets' && item.selectedTier) {
      return sum + item.quantity * item.selectedTier;
    }
    return sum + item.quantity;
  }, 0);
}
