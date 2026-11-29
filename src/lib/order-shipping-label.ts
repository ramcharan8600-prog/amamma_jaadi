import { getShippingZone, shippingMethodLabel } from '@/lib/pricing';
import { DELIVERY_SERVICES, type DeliveryService } from '@/lib/shipping-groups';
import { lineProduct } from '@/lib/production';
import { stateFromAddress } from '@/lib/ship-routing';
import type { OrderRecord } from '@/types';

const ADMIN_SERVICE_LABELS: Record<DeliveryService, string> = {
  texas: 'Texas · about 1 business day',
  standard: 'Ground rate (customer sees "Express shipping")',
  express: 'Express · 2-day',
  'second-day-air': 'UPS 2nd Day Air',
  'second-day-air-required': 'UPS 2Day Air (Required)',
};

/**
 * Admin: the shipping service a delivery order was sold with. Orders from the
 * state-group rate card on save it (orders.shipping_service); older orders show
 * the service of their area (Texas, nearby, far). Orders saved with a legacy
 * method (expedited / ground) keep its wording.
 */
export function orderShippingLabel(order: Pick<OrderRecord, 'delivery_address' | 'shipping_method' | 'order_items' | 'shipping_service'>): string {
  if (order.shipping_method === 'expedited' || order.shipping_method === 'ground') return shippingMethodLabel(order.shipping_method);
  const saved = order.shipping_service;
  if (saved && (DELIVERY_SERVICES as readonly string[]).includes(saved)) return ADMIN_SERVICE_LABELS[saved as DeliveryService];
  const products = (order.order_items ?? []).map((item) => lineProduct(item.product_name).product);
  if (products.length > 0 && products.every((product) => product?.category === 'pickles')) return ADMIN_SERVICE_LABELS.standard;
  const zone = getShippingZone(stateFromAddress(order.delivery_address));
  return ADMIN_SERVICE_LABELS[zone === 'texas' ? 'texas' : zone === 'nearby' ? 'express' : 'second-day-air'];
}
