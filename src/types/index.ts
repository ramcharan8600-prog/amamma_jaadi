// ============================================================
// Amamma Jaadi — Core Type Definitions
// ============================================================

export type ProductCategory = 'pickles' | 'sweets' | 'gift-boxes';

export interface Product {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: ProductCategory;
  unitPrice: number;
  image: string;
  /** Additional photos shown alongside the primary photo on gift-box cards. */
  additionalImages?: { src: string; alt: string }[];
  /** Override the card image fit. Defaults to 'cover' (fills/crops). 'contain' shows the whole image. */
  imageFit?: 'cover' | 'contain';
  /** For pickles: fixed size label */
  sizeLabel?: string;
  /** For sweets: available quantity tiers */
  quantityOptions?: number[];
  /** Diagonal corner ribbon on the card photo, e.g. "Special Edition". */
  ribbon?: string;
  /**
   * Add-on only: never listed on product pages, only offered at checkout, and
   * a cart made only of add-ons is refused (it must join another order).
   */
  addOnOnly?: boolean;
  /** For an add-on: the product it can only be bought with (and is only offered next to). */
  addOnFor?: string;
  /** Extra lines shown under this item in order emails only (e.g. box contents). */
  emailDetails?: string[];
  /** Fixed price for a tier, overriding unitPrice × pieces (e.g. the $49.99 Assorted Bobbatlu Box of 16). */
  tierPrices?: Partial<Record<number, number>>;
  /**
   * Selectable contents for a fixed-price product (gift boxes). Same price for
   * every option — only what goes in the box changes. The chosen label is
   * carried through the cart to the order, emails and the Square note so the
   * box is packed correctly.
   */
  variantOptions?: string[];
  /**
   * The choice a cart line without one means: the box's contents before it had
   * choices (the 10:10 box's 10 + 10). Saved orders keep the plain product name for it.
   */
  classicVariant?: string;
  /** Earlier wording of a variantOptions entry → its current wording (saved carts and open checkouts). */
  renamedVariants?: Record<string, string>;
  /** variantOptions entries that can't be bought right now: shown greyed out as (Sold out), refused at checkout. */
  unavailableVariants?: string[];
  /** Pickup only: checkout and the server refuse delivery for any cart holding it. */
  pickupOnly?: boolean;
  /** When present, delivery is permitted only to these shipping zones (see getShippingZone). No product uses it since the state-group rate card. */
  deliveryZones?: Array<'texas' | 'nearby' | 'far'>;
  /** When present, delivery is permitted only to these two-letter state codes. */
  deliveryStateCodes?: string[];
  /** Merchandise minimum that unlocks delivery outside `deliveryStateCodes`. */
  deliveryOutsideStateMinimum?: number;
  /** Optional lead-time / freshness notice shown on the product card. */
  prepNotice?: string;
  /**
   * How to present `prepNotice`.
   * 'lead-time' (default) = amber caution, the customer must plan ahead.
   * 'fresh' = green reassurance, e.g. made fresh daily.
   */
  prepNoticeTone?: 'lead-time' | 'fresh';
  /** For pickles: fixed jar quantity (always 1) */
  isFixedQuantity?: boolean;
  /** Square catalog ID for future integration */
  squareCatalogId?: string;
  inStock: boolean;
  tags: string[];
}

export interface CartItem {
  productId: string;
  product: Product;
  quantity: number;
  /** For sweets: selected tier (16, 25, 50) */
  selectedTier?: number;
  /** For gift boxes: which contents the customer chose (one of Product.variantOptions). */
  selectedVariant?: string;
  /** Computed line total */
  lineTotal: number;
}

export type FulfillmentType = 'pickup' | 'delivery';
export type DeliveryShippingMethod = 'standard' | 'ground' | 'expedited';

export interface PickupLocation {
  id: string;
  name: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  /** Pickup window at this location, e.g. { from: '6:30 PM', until: '10:25 PM' }. */
  pickupHours: { from: string; until: string };
  /**
   * False for a partner we no longer pick up from. The location stays in the
   * catalog so past orders still show its name and address, but customers
   * can no longer choose it.
   */
  active?: boolean;
}

export interface PickupDetails {
  type: 'pickup';
  date: string;
  locationId: string;
  customerName: string;
  phone: string;
  email: string;
}

export interface DeliveryDetails {
  type: 'delivery';
  shippingMethod: DeliveryShippingMethod;
  customerName: string;
  phone: string;
  email: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  zip: string;
  country: string;
  /** Shipment week chosen at checkout: its Monday, YYYY-MM-DD. */
  shipWeek?: string;
  /** The delivery service checkout showed for this state and cart (see DELIVERY_SERVICES). */
  shippingService?: string;
}

export type FulfillmentDetails = PickupDetails | DeliveryDetails;

export type OrderStatus = 'pending' | 'confirmed' | 'preparing' | 'ready' | 'completed' | 'cancelled';
export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'partially_refunded' | 'refunded';
export type ShipmentStatus = 'yet_to_ship' | 'shipped' | 'delivered';

export interface Order {
  id: string;
  orderNumber: string;
  items: CartItem[];
  fulfillment: FulfillmentDetails;
  subtotal: number;
  tax: number;
  shippingFee: number;
  total: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  squarePaymentId?: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Database row shapes (snake_case) — match the Cloudflare D1 `orders` /
 * `order_items` tables (see src/lib/d1-schema.sql). These are the canonical
 * shapes that admin/analytics consume,
 * unlike the camelCase `Order` domain type above (used for the cart/checkout flow).
 */
export interface OrderItemRecord {
  product_name: string;
  quantity: number;
  product_price: number;
  selected_tier: number | null;
  line_total: number;
}

export interface OrderRecord {
  id: string;
  order_number: string;
  customer_name: string;
  phone_number: string;
  email: string | null;
  order_type: FulfillmentType;
  pickup_date: string | null;
  pickup_location: string | null;
  delivery_address: string | null;
  shipping_method: DeliveryShippingMethod | null;
  total_price: number;
  tax?: number;
  maintenance_fee?: number;
  status: string;
  payment_status: string;
  /** Owner-confirmed production tests remain visible in history, outside reporting totals. */
  is_test_order?: number;
  refunded_amount: number;
  shipment_status: ShipmentStatus;
  tracking_id: string | null;
  /** Project Shippo: the owner's route override, and the usable label's summary (from /api/orders). */
  ship_route?: 'shippo' | 'pirate_ship' | null;
  label_status?: 'buying' | 'purchased' | null;
  label_service?: string | null;
  label_amount?: number | null;
  /** When the customer's tracking email was queued (ISO time), 'emails-off', 'before-shippo', or null = waiting for 6:30 PM. */
  tracking_emailed_at?: string | null;
  /** Owner's private note; never shown to customers. */
  admin_note?: string | null;
  /** Delivery shipment week (its Monday, YYYY-MM-DD). */
  ship_week?: string | null;
  /** The delivery service the order was sold with (orders from the state-group rate card on). */
  shipping_service?: string | null;
  created_at: string;
  /** Present when the query joins order_items (e.g. analytics). */
  order_items?: OrderItemRecord[] | null;
}

export interface EventInquiry {
  id: string;
  eventType: string;
  sweetSelection: string[];
  quantity: number;
  deliveryAddress: string;
  phone: string;
  eventDate: string;
  status: 'pending' | 'confirmed' | 'completed';
  createdAt: string;
}

export interface ProductionRequirement {
  productId: string;
  productName: string;
  totalQuantity: number;
  unit: string;
}

export interface SalesMetric {
  date: string;
  revenue: number;
  orders: number;
}

export interface ProductSalesData {
  productId: string;
  productName: string;
  totalSold: number;
  revenue: number;
  trend: 'up' | 'down' | 'stable';
}
