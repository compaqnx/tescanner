/** Shared marketplace types and formatting helpers (safe on both client and server). */

export type ProductCategory = 'adapters' | 'cables' | 'kits';
export type ProductImageKey = 'ble-adapter' | 'usb-pro' | 'tesla-harness' | 'workshop-kit';
export type OrderStatus = 'pending' | 'confirmed' | 'shipped' | 'cancelled';
export type PaymentMethod = 'cod' | 'invoice';

export const PRODUCT_CATEGORIES: ProductCategory[] = ['adapters', 'cables', 'kits'];
export const PRODUCT_IMAGE_KEYS: ProductImageKey[] = ['ble-adapter', 'usb-pro', 'tesla-harness', 'workshop-kit'];
export const ORDER_STATUSES: OrderStatus[] = ['pending', 'confirmed', 'shipped', 'cancelled'];

export interface Product {
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  description: string;
  category: ProductCategory;
  priceCents: number;
  currency: string;
  stock: number;
  imageKey: ProductImageKey | null;
  imageDataUrl: string | null;
  active: boolean;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export interface OrderItem {
  productId: string;
  title: string;
  unitPriceCents: number;
  quantity: number;
  lineTotalCents: number;
}

export type ShopCurrency = 'EUR' | 'RON';
export type FxMode = 'auto' | 'manual';
export type FxSource = 'bnr' | 'ecb' | 'manual' | 'fallback';

export interface ShopPublicConfig {
  defaultCurrency: ShopCurrency;
  eurToRonRate: number;
  fxMode: FxMode;
  fxSource: FxSource;
  fxUpdatedAt: number | null;
  bnrDate: string | null;
  shippingFeeEurCents: number;
  freeShippingMinEurCents: number;
}

export interface ShippingBreakdown {
  subtotalCents: number;
  shippingCents: number;
  freeShippingThresholdCents: number;
  remainingForFreeCents: number;
  totalCents: number;
  freeShippingApplied: boolean;
  shippingEnabled: boolean;
}

export interface Order {
  id: string;
  orderNumber: string;
  userId: number | null;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  shippingAddress: string;
  shippingCity: string;
  postalCode: string;
  notes: string | null;
  paymentMethod: PaymentMethod;
  items: OrderItem[];
  subtotalCents: number;
  shippingCents: number;
  totalCents: number;
  currency: string;
  fxRate: number | null;
  status: OrderStatus;
  createdAt: number;
  updatedAt: number;
}

export function convertMoneyCents(
  amountCents: number,
  fromCurrency: string,
  toCurrency: ShopCurrency,
  eurToRonRate: number,
): number {
  const from = (fromCurrency || 'EUR').toUpperCase();
  const rate = Number.isFinite(eurToRonRate) && eurToRonRate > 0 ? eurToRonRate : 5.35;
  if (from === toCurrency) return Math.round(amountCents);
  if (from === 'EUR' && toCurrency === 'RON') return Math.round(amountCents * rate);
  if (from === 'RON' && toCurrency === 'EUR') return Math.round(amountCents / rate);
  return Math.round(amountCents);
}

export function computeShippingBreakdown(
  subtotalCents: number,
  targetCurrency: ShopCurrency,
  eurToRonRate: number,
  shippingFeeEurCents: number,
  freeShippingMinEurCents: number,
): ShippingBreakdown {
  const cleanSubtotal = Math.max(0, Math.round(subtotalCents));
  const shippingEnabled = shippingFeeEurCents > 0;
  const convertedFee = shippingEnabled
    ? convertMoneyCents(shippingFeeEurCents, 'EUR', targetCurrency, eurToRonRate)
    : 0;
  const freeShippingThresholdCents =
    freeShippingMinEurCents > 0
      ? convertMoneyCents(freeShippingMinEurCents, 'EUR', targetCurrency, eurToRonRate)
      : 0;

  if (!shippingEnabled) {
    return {
      subtotalCents: cleanSubtotal,
      shippingCents: 0,
      freeShippingThresholdCents,
      remainingForFreeCents: 0,
      totalCents: cleanSubtotal,
      freeShippingApplied: false,
      shippingEnabled: false,
    };
  }

  if (freeShippingThresholdCents > 0) {
    const freeShippingApplied = cleanSubtotal >= freeShippingThresholdCents;
    const shippingCents = freeShippingApplied ? 0 : convertedFee;
    return {
      subtotalCents: cleanSubtotal,
      shippingCents,
      freeShippingThresholdCents,
      remainingForFreeCents: freeShippingApplied ? 0 : Math.max(0, freeShippingThresholdCents - cleanSubtotal),
      totalCents: cleanSubtotal + shippingCents,
      freeShippingApplied,
      shippingEnabled: true,
    };
  }

  return {
    subtotalCents: cleanSubtotal,
    shippingCents: convertedFee,
    freeShippingThresholdCents: 0,
    remainingForFreeCents: 0,
    totalCents: cleanSubtotal + convertedFee,
    freeShippingApplied: false,
    shippingEnabled: true,
  };
}

export function formatMoney(cents: number, currency = 'EUR', locale = 'en'): string {
  const normalized = (currency || 'EUR').toUpperCase();
  try {
    return new Intl.NumberFormat(locale === 'ro' || normalized === 'RON' ? 'ro-RO' : 'en-IE', {
      style: 'currency',
      currency: normalized,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${normalized}`;
  }
}
