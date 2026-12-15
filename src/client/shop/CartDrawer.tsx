import { useEffect, useState, type FormEvent } from 'react';
import {
  computeShippingBreakdown,
  convertMoneyCents,
  formatMoney,
  type Order,
  type PaymentMethod,
  type Product,
  type ShopCurrency,
  type ShopPublicConfig,
} from '../../shared/shop';
import { createShopOrder, type AccountUser } from '../api';
import { usePreferences } from '../app/preferences';
import { Banner, Icon } from '../components/ui';
import { resolveProductImage } from './productImages';
import type { CartEntry } from './useCart';

export function CartDrawer({
  open,
  onClose,
  entries,
  products,
  user,
  shopConfig,
  currency,
  onCurrencyChange,
  onSetQuantity,
  onRemove,
  onClear,
  onOrderCreated,
  onOpenOrders,
}: {
  open: boolean;
  onClose(): void;
  entries: CartEntry[];
  products: Product[];
  user: AccountUser | null;
  shopConfig: ShopPublicConfig | null;
  currency: ShopCurrency;
  onCurrencyChange(next: ShopCurrency): void;
  onSetQuantity(productId: string, quantity: number, maxStock: number): void;
  onRemove(productId: string): void;
  onClear(): void;
  onOrderCreated(order: Order): void;
  onOpenOrders?: () => void;
}) {
  const { t, locale } = usePreferences();
  const [stage, setStage] = useState<'bag' | 'checkout' | 'confirmed'>('bag');
  const [customerName, setCustomerName] = useState(user?.name ?? '');
  const [customerEmail, setCustomerEmail] = useState(user?.email ?? '');
  const [customerPhone, setCustomerPhone] = useState('');
  const [shippingAddress, setShippingAddress] = useState('');
  const [shippingCity, setShippingCity] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [notes, setNotes] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cod');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<Order | null>(null);

  useEffect(() => {
    if (user?.name && !customerName) setCustomerName(user.name);
    if (user?.email && !customerEmail) setCustomerEmail(user.email);
  }, [user, customerName, customerEmail]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const eurToRonRate = shopConfig?.eurToRonRate ?? 4.98;
  const shippingFeeEurCents = shopConfig?.shippingFeeEurCents ?? 1200;
  const freeShippingMinEurCents = shopConfig?.freeShippingMinEurCents ?? 15000;

  const productMap = new Map(products.map((p) => [p.id, p]));
  const lines = entries
    .map((entry) => {
      const product = productMap.get(entry.productId);
      if (!product) return null;
      const unitCents = convertMoneyCents(product.priceCents, product.currency, currency, eurToRonRate);
      return {
        product,
        quantity: entry.quantity,
        lineTotalCents: unitCents * entry.quantity,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const subtotalCents = lines.reduce((sum, l) => sum + l.lineTotalCents, 0);
  const breakdown = computeShippingBreakdown(
    subtotalCents,
    currency,
    eurToRonRate,
    shippingFeeEurCents,
    freeShippingMinEurCents,
  );
  const thresholdProgressPct =
    breakdown.freeShippingThresholdCents > 0
      ? Math.min(100, Math.round((breakdown.subtotalCents / breakdown.freeShippingThresholdCents) * 100))
      : 0;

  const submitOrder = async (event: FormEvent) => {
    event.preventDefault();
    if (lines.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await createShopOrder({
        customerName: customerName.trim(),
        customerEmail: customerEmail.trim(),
        customerPhone: customerPhone.trim(),
        shippingAddress: shippingAddress.trim(),
        shippingCity: shippingCity.trim(),
        postalCode: postalCode.trim(),
        notes: notes.trim() || undefined,
        paymentMethod,
        currency,
        items: lines.map((l) => ({ productId: l.product.id, quantity: l.quantity })),
      });
      setConfirmedOrder(res.order);
      onClear();
      onOrderCreated(res.order);
      setStage('confirmed');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex justify-end bg-black/45 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label={t('shop.bag')}>
      <div className="absolute inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-[var(--border)] bg-[var(--surface)] shadow-2xl">
        {/* Drawer header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Icon name={stage === 'confirmed' ? 'check' : 'bag'} size={18} className="text-[var(--accent)]" />
            <h2 className="text-base font-bold text-[var(--text)]">
              {stage === 'confirmed' ? t('shop.orderConfirmed') : stage === 'checkout' ? t('shop.checkout') : t('shop.bag')}
            </h2>
          </div>
          <div className="flex items-center gap-2">
            {stage !== 'confirmed' && (
              <div
                className="inline-flex items-center rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-0.5"
                role="group"
                aria-label={t('shop.currency')}
              >
                {(['EUR', 'RON'] as const).map((curr) => (
                  <button
                    key={curr}
                    type="button"
                    aria-pressed={currency === curr}
                    onClick={() => onCurrencyChange(curr)}
                    className={`mono px-2 py-0.5 text-[11px] font-semibold rounded-[4px] transition-colors ${
                      currency === curr
                        ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs'
                        : 'text-[var(--text-3)] hover:text-[var(--text)]'
                    }`}
                  >
                    {curr}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                if (stage === 'confirmed') setStage('bag');
                onClose();
              }}
              aria-label={t('common.close')}
              className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-[var(--border)] text-[var(--text-2)] hover:text-[var(--text)]"
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        </div>

        {/* Drawer body */}
        <div className="flex-1 overflow-y-auto px-5 py-5">
          {stage === 'confirmed' && confirmedOrder ? (
            <div className="space-y-5">
              <Banner kind="info" icon="check" title={t('shop.orderConfirmed')}>
                <div className="space-y-1">
                  <div className="mono font-semibold text-[var(--text)]">
                    {t('shop.orderNumber')}: {confirmedOrder.orderNumber}
                  </div>
                  <div className="text-xs text-[var(--text-2)]">
                    {confirmedOrder.customerName} · {confirmedOrder.shippingCity}
                  </div>
                </div>
              </Banner>

              <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-4 space-y-3">
                <div className="text-xs font-semibold text-[var(--text-2)]">{t('shop.orderSummary')}</div>
                <ul className="divide-y divide-[var(--border)] text-sm">
                  {confirmedOrder.items.map((item) => (
                    <li key={item.productId} className="py-2 flex items-center justify-between gap-2">
                      <span className="text-[var(--text)]">
                        {item.title} <span className="mono text-xs text-[var(--text-3)]">× {item.quantity}</span>
                      </span>
                      <span className="mono font-semibold text-[var(--text)]">
                        {formatMoney(item.lineTotalCents, confirmedOrder.currency, locale)}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="pt-2 border-t border-[var(--border)] space-y-1.5 text-sm">
                  <div className="flex items-center justify-between text-[var(--text-2)]">
                    <span>{t('shop.subtotal')}</span>
                    <span className="mono">{formatMoney(confirmedOrder.subtotalCents, confirmedOrder.currency, locale)}</span>
                  </div>
                  <div className="flex items-center justify-between text-[var(--text-2)]">
                    <span>{t('shop.shipping')}</span>
                    <span className={`mono ${confirmedOrder.shippingCents === 0 ? 'text-[var(--good)] font-semibold' : ''}`}>
                      {confirmedOrder.shippingCents === 0
                        ? t('shop.free')
                        : formatMoney(confirmedOrder.shippingCents, confirmedOrder.currency, locale)}
                    </span>
                  </div>
                  <div className="pt-1.5 border-t border-[var(--border)] flex items-center justify-between font-bold text-[var(--text)]">
                    <span>{t('shop.total')}</span>
                    <span className="mono">{formatMoney(confirmedOrder.totalCents, confirmedOrder.currency, locale)}</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2.5">
                {user && onOpenOrders && (
                  <button
                    type="button"
                    className="btn-base btn-secondary w-full"
                    onClick={() => {
                      setStage('bag');
                      onClose();
                      onOpenOrders();
                    }}
                  >
                    <Icon name="package" size={15} />
                    <span>{t('shop.viewOrdersInAccount')}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn-base btn-ink w-full"
                  onClick={() => {
                    setStage('bag');
                    onClose();
                  }}
                >
                  {t('shop.continueShopping')}
                </button>
              </div>
            </div>
          ) : lines.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <div className="inline-flex h-11 w-11 items-center justify-center rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-3)]">
                <Icon name="bag" size={20} />
              </div>
              <p className="text-sm font-semibold text-[var(--text)]">{t('shop.bagEmpty')}</p>
              <p className="text-xs text-[var(--text-3)] max-w-xs mx-auto">{t('shop.bagEmptyHint')}</p>
            </div>
          ) : stage === 'bag' ? (
            <ul className="divide-y divide-[var(--border)]">
              {lines.map(({ product, quantity, lineTotalCents }) => {
                const img = resolveProductImage(product);
                return (
                  <li key={product.id} className="py-4 first:pt-0 flex gap-3.5 items-start">
                    <div className="h-16 w-20 shrink-0 overflow-hidden rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-center">
                      {img ? (
                        <img src={img} alt={product.title} referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                      ) : (
                        <Icon name="package" size={20} className="text-[var(--text-3)]" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-semibold text-[var(--text)] leading-snug">{product.title}</h3>
                        <span className="mono text-sm font-semibold text-[var(--text)] shrink-0">
                          {formatMoney(lineTotalCents, currency, locale)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <div className="inline-flex items-center rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)]">
                          <button
                            type="button"
                            aria-label="Decrease quantity"
                            onClick={() => onSetQuantity(product.id, quantity - 1, product.stock)}
                            className="h-7 w-7 text-xs font-bold text-[var(--text)] hover:bg-[var(--surface)] rounded-l-[5px]"
                          >
                            −
                          </button>
                          <span className="mono px-2.5 text-xs font-semibold text-[var(--text)]">{quantity}</span>
                          <button
                            type="button"
                            aria-label="Increase quantity"
                            disabled={quantity >= product.stock}
                            onClick={() => onSetQuantity(product.id, quantity + 1, product.stock)}
                            className="h-7 w-7 text-xs font-bold text-[var(--text)] hover:bg-[var(--surface)] disabled:opacity-40 rounded-r-[5px]"
                          >
                            +
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => onRemove(product.id)}
                          className="text-xs text-[var(--text-3)] hover:text-[var(--bad)] transition-colors"
                        >
                          {t('shop.remove')}
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <form id="shop-checkout-form" className="space-y-4" onSubmit={submitOrder}>
              {error && (
                <Banner kind="bad" icon="alert">
                  {error}
                </Banner>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor="shop-name">
                  {t('shop.customerName')}
                </label>
                <input
                  id="shop-name"
                  className="input-control"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  required
                  minLength={2}
                  maxLength={120}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor="shop-email">
                    {t('shop.customerEmail')}
                  </label>
                  <input
                    id="shop-email"
                    type="email"
                    className="input-control"
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    required
                    maxLength={160}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor="shop-phone">
                    {t('shop.customerPhone')}
                  </label>
                  <input
                    id="shop-phone"
                    type="tel"
                    className="input-control"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    required
                    minLength={5}
                    maxLength={40}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor="shop-addr">
                  {t('shop.shippingAddress')}
                </label>
                <input
                  id="shop-addr"
                  className="input-control"
                  value={shippingAddress}
                  onChange={(e) => setShippingAddress(e.target.value)}
                  required
                  minLength={4}
                  maxLength={240}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor="shop-city">
                    {t('shop.shippingCity')}
                  </label>
                  <input
                    id="shop-city"
                    className="input-control"
                    value={shippingCity}
                    onChange={(e) => setShippingCity(e.target.value)}
                    required
                    minLength={2}
                    maxLength={100}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor="shop-zip">
                    {t('shop.postalCode')}
                  </label>
                  <input
                    id="shop-zip"
                    className="input-control mono"
                    value={postalCode}
                    onChange={(e) => setPostalCode(e.target.value)}
                    required
                    minLength={2}
                    maxLength={24}
                  />
                </div>
              </div>

              <fieldset className="space-y-2 pt-1">
                <legend className="text-xs font-medium text-[var(--text-2)] mb-1">{t('shop.paymentMethod')}</legend>
                {(['cod', 'invoice'] as const).map((method) => (
                  <label
                    key={method}
                    className={`flex items-start gap-2.5 rounded-[6px] border p-2.5 text-xs cursor-pointer transition-colors ${
                      paymentMethod === method
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text)]'
                        : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-2)]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="paymentMethod"
                      checked={paymentMethod === method}
                      onChange={() => setPaymentMethod(method)}
                      className="mt-0.5 accent-[var(--accent)]"
                    />
                    <span className="font-medium">{t(`shop.payment.${method}`)}</span>
                  </label>
                ))}
              </fieldset>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor="shop-notes">
                  {t('shop.notes')}
                </label>
                <textarea
                  id="shop-notes"
                  rows={2}
                  className="input-control"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  maxLength={500}
                />
              </div>
            </form>
          )}
        </div>

        {/* Drawer footer */}
        {stage !== 'confirmed' && lines.length > 0 && (
          <div className="border-t border-[var(--border)] bg-[var(--surface-2)] px-5 py-4 space-y-3">
            {breakdown.shippingEnabled && breakdown.freeShippingThresholdCents > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className={breakdown.freeShippingApplied ? 'font-semibold text-[var(--good)]' : 'text-[var(--text-2)]'}>
                    {breakdown.freeShippingApplied
                      ? t('shop.freeShippingUnlocked')
                      : t('shop.freeShippingProgress', {
                          amount: formatMoney(breakdown.remainingForFreeCents, currency, locale),
                        })}
                  </span>
                  <span className="mono text-[11px] text-[var(--text-3)]">{thresholdProgressPct}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-[4px] bg-[var(--border)]">
                  <div
                    className={`h-full transition-all duration-300 ${
                      breakdown.freeShippingApplied ? 'bg-[var(--good)]' : 'bg-[var(--accent)]'
                    }`}
                    style={{ width: `${thresholdProgressPct}%` }}
                  />
                </div>
              </div>
            )}

            <div className="space-y-1.5 text-sm">
              <div className="flex items-center justify-between text-[var(--text-2)]">
                <span>{t('shop.subtotal')}</span>
                <span className="mono font-medium text-[var(--text)]">
                  {formatMoney(breakdown.subtotalCents, currency, locale)}
                </span>
              </div>
              <div className="flex items-center justify-between text-[var(--text-2)]">
                <span>{t('shop.shipping')}</span>
                <span className={`mono font-medium ${breakdown.shippingCents === 0 ? 'text-[var(--good)]' : 'text-[var(--text)]'}`}>
                  {breakdown.shippingCents === 0
                    ? t('shop.free')
                    : formatMoney(breakdown.shippingCents, currency, locale)}
                </span>
              </div>
              <div className="pt-1.5 border-t border-[var(--border)] flex items-center justify-between">
                <span className="font-bold text-[var(--text)]">{t('shop.total')}</span>
                <span className="mono text-base font-bold text-[var(--text)]">
                  {formatMoney(breakdown.totalCents, currency, locale)}
                </span>
              </div>
            </div>

            {currency === 'RON' && shopConfig && (
              <p className="mono text-[11px] text-[var(--text-3)]">
                {t('shop.fxRateBadge', {
                  rate: eurToRonRate.toFixed(4),
                  source: t(`shop.fxSource.${shopConfig.fxSource}`),
                })}
              </p>
            )}

            {stage === 'bag' ? (
              <button type="button" className="btn-base btn-ink w-full" onClick={() => setStage('checkout')}>
                <span>{t('shop.checkout')}</span>
                <Icon name="arrowRight" size={15} />
              </button>
            ) : (
              <div className="flex gap-2">
                <button type="button" className="btn-base btn-secondary" onClick={() => setStage('bag')} disabled={busy}>
                  {t('common.back')}
                </button>
                <button type="submit" form="shop-checkout-form" className="btn-base btn-ink flex-1" disabled={busy}>
                  <span>{busy ? t('shop.placingOrder') : t('shop.placeOrder')}</span>
                  <Icon name="check" size={15} />
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
