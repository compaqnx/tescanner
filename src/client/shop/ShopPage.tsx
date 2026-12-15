import { useEffect, useState } from 'react';
import {
  convertMoneyCents,
  formatMoney,
  PRODUCT_CATEGORIES,
  type Order,
  type Product,
  type ProductCategory,
  type ShopCurrency,
  type ShopPublicConfig,
} from '../../shared/shop';
import { myShopOrders, type SessionInfo } from '../api';
import { usePreferences } from '../app/preferences';
import { Banner, Card, Icon } from '../components/ui';
import { resolveProductImage } from './productImages';

function displayPrice(
  product: Product,
  targetCurrency: ShopCurrency,
  eurToRonRate: number,
): { cents: number; currency: string } {
  const rawCurr = (product.currency || 'EUR').toUpperCase();
  if (rawCurr !== 'EUR' && rawCurr !== 'RON') {
    return { cents: product.priceCents, currency: rawCurr };
  }
  return {
    cents: convertMoneyCents(product.priceCents, rawCurr, targetCurrency, eurToRonRate),
    currency: targetCurrency,
  };
}

export function ShopPage({
  products,
  loading,
  error,
  session,
  shopConfig,
  currency,
  onCurrencyChange,
  onAddToCart,
  onOpenCart,
  cartCount,
  lastOrder,
}: {
  products: Product[];
  loading: boolean;
  error: string | null;
  session: SessionInfo;
  shopConfig: ShopPublicConfig | null;
  currency: ShopCurrency;
  onCurrencyChange(next: ShopCurrency): void;
  onAddToCart(product: Product, qty?: number): void;
  onOpenCart(): void;
  cartCount: number;
  lastOrder: Order | null;
}) {
  const { t, locale } = usePreferences();
  const [category, setCategory] = useState<'all' | ProductCategory>('all');
  const [selected, setSelected] = useState<Product | null>(null);
  const [addedId, setAddedId] = useState<string | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);

  useEffect(() => {
    if (!session.user) {
      setOrders([]);
      return;
    }
    myShopOrders()
      .then((res) => setOrders(res.items))
      .catch(() => undefined);
  }, [session.user, lastOrder]);

  const filtered = category === 'all' ? products : products.filter((p) => p.category === category);
  const eurToRonRate = shopConfig?.eurToRonRate ?? 4.98;
  const shippingFeeEurCents = shopConfig?.shippingFeeEurCents ?? 1200;
  const freeShippingMinEurCents = shopConfig?.freeShippingMinEurCents ?? 15000;

  const shippingNoteText = (() => {
    if (!shopConfig) return t('shop.shippingNote');
    if (shippingFeeEurCents <= 0) return t('shop.shippingBannerFree');
    const feeStr = formatMoney(convertMoneyCents(shippingFeeEurCents, 'EUR', currency, eurToRonRate), currency, locale);
    if (freeShippingMinEurCents > 0) {
      const minStr = formatMoney(convertMoneyCents(freeShippingMinEurCents, 'EUR', currency, eurToRonRate), currency, locale);
      return t('shop.shippingBannerThreshold', { fee: feeStr, min: minStr });
    }
    return t('shop.shippingBannerFlat', { fee: feeStr });
  })();

  const handleAdd = (product: Product, qty = 1) => {
    onAddToCart(product, qty);
    setAddedId(product.id);
    window.setTimeout(() => setAddedId((current) => (current === product.id ? null : current)), 1400);
  };

  return (
    <div className="space-y-8">
      {/* Storefront Hero */}
      <section className="pt-2 pb-6 border-b border-[var(--border)] flex flex-col md:flex-row md:items-end justify-between gap-5">
        <div className="max-w-2xl space-y-3">
          <h1 className="text-3xl sm:text-4xl font-bold text-[var(--text)] leading-[1.08] tracking-[-0.03em]">
            {t('shop.title')}
          </h1>
          <p className="text-sm sm:text-base text-[var(--text-2)] leading-relaxed">{t('shop.subtitle')}</p>
        </div>

        <button type="button" onClick={onOpenCart} className="btn-base btn-ink shrink-0 self-start md:self-auto">
          <Icon name="bag" size={16} />
          <span>{t('shop.bag')}</span>
          {cartCount > 0 && <span className="mono opacity-90">({cartCount})</span>}
        </button>
      </section>

      {/* Interactive Category Filter + Currency Switcher Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div
          className="inline-flex flex-wrap items-center gap-1 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-1"
          role="group"
          aria-label={t('shop.title')}
        >
          <button
            type="button"
            onClick={() => setCategory('all')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-[6px] transition-colors whitespace-nowrap ${
              category === 'all'
                ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs border border-[var(--border)]'
                : 'text-[var(--text-2)] hover:text-[var(--text)]'
            }`}
          >
            {t('shop.category.all')}
          </button>
          {PRODUCT_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-[6px] transition-colors whitespace-nowrap ${
                category === cat
                  ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs border border-[var(--border)]'
                  : 'text-[var(--text-2)] hover:text-[var(--text)]'
              }`}
            >
              {t(`shop.category.${cat}`)}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="text-right space-y-0.5">
            <p className="text-xs text-[var(--text-2)] font-medium">{shippingNoteText}</p>
            {currency === 'RON' && shopConfig && (
              <p className="mono text-[11px] text-[var(--text-3)]">
                {t('shop.fxRateBadge', {
                  rate: eurToRonRate.toFixed(4),
                  source: t(`shop.fxSource.${shopConfig.fxSource}`),
                })}
              </p>
            )}
          </div>

          <div
            className="inline-flex items-center gap-1 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-1"
            role="group"
            aria-label={t('shop.currency')}
          >
            {(['EUR', 'RON'] as const).map((curr) => (
              <button
                key={curr}
                type="button"
                aria-pressed={currency === curr}
                onClick={() => onCurrencyChange(curr)}
                className={`mono px-2.5 py-1 text-xs font-semibold rounded-[6px] transition-colors ${
                  currency === curr
                    ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs border border-[var(--border)]'
                    : 'text-[var(--text-2)] hover:text-[var(--text)]'
                }`}
              >
                {curr}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error && (
        <Banner kind="bad" icon="alert">
          {error}
        </Banner>
      )}

      {/* Uniform 3-Column Product Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3].map((n) => (
            <div key={n} className="surface-card h-96 animate-pulse bg-[var(--surface-2)]" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <Card className="p-8 text-center">
          <p className="text-sm text-[var(--text-2)]">{t('shop.none')}</p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filtered.map((product) => {
            const img = resolveProductImage(product);
            const inStock = product.stock > 0;
            const justAdded = addedId === product.id;
            const shown = displayPrice(product, currency, eurToRonRate);

            return (
              <article
                key={product.id}
                className="surface-card overflow-hidden flex flex-col transition-transform duration-150 hover:-translate-y-0.5"
              >
                <button
                  type="button"
                  onClick={() => setSelected(product)}
                  className="relative aspect-[4/3] w-full overflow-hidden border-b border-[var(--border)] bg-[var(--surface-2)] text-left"
                >
                  {img ? (
                    <img
                      src={img}
                      alt={product.title}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover transition-transform duration-300 hover:scale-[1.02]"
                    />
                  ) : (
                    <div className="h-full w-full flex flex-col items-center justify-center gap-2 text-[var(--text-3)] px-4 text-center">
                      <Icon name="package" size={32} />
                      <span className="text-xs font-medium">{product.title}</span>
                    </div>
                  )}
                </button>

                <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    {/* Zero-pill quiet metadata line */}
                    <div className="flex items-center gap-2 text-xs text-[var(--text-3)]">
                      <span className="font-semibold uppercase tracking-wider">{t(`shop.category.${product.category}`)}</span>
                      <span aria-hidden="true">·</span>
                      <span className={inStock ? 'text-[var(--good)] font-medium' : 'text-[var(--bad)] font-medium'}>
                        {inStock ? t('shop.inStock', { n: product.stock }) : t('shop.outOfStock')}
                      </span>
                    </div>

                    <button type="button" onClick={() => setSelected(product)} className="text-left block w-full">
                      <h2 className="text-base font-semibold text-[var(--text)] leading-snug hover:text-[var(--accent)] transition-colors">
                        {product.title}
                      </h2>
                    </button>

                    <p className="text-xs text-[var(--text-2)] leading-relaxed line-clamp-2">{product.subtitle}</p>
                  </div>

                  <div className="pt-3 border-t border-[var(--border)] flex items-center justify-between gap-3">
                    <span className="mono text-base font-bold text-[var(--text)]">
                      {formatMoney(shown.cents, shown.currency, locale)}
                    </span>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSelected(product)}
                        className="btn-base btn-secondary !min-h-[36px] !px-3 !text-xs"
                      >
                        {t('shop.details')}
                      </button>
                      <button
                        type="button"
                        disabled={!inStock}
                        onClick={() => handleAdd(product, 1)}
                        className="btn-base btn-ink !min-h-[36px] !px-3.5 !text-xs"
                      >
                        <Icon name={justAdded ? 'check' : 'bag'} size={14} />
                        <span>{justAdded ? t('shop.added') : t('shop.addToCart')}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Signed-in buyer order history */}
      {session.user && orders.length > 0 && (
        <Card title={t('shop.myOrders')} icon="package">
          <div className="divide-y divide-[var(--border)]">
            {orders.map((order) => (
              <div key={order.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[var(--text)]">
                    <span className="mono">{order.orderNumber}</span>
                    <span className="text-[var(--text-3)]" aria-hidden="true">·</span>
                    <span>{t(`shop.status.${order.status}`)}</span>
                  </div>
                  <div className="text-xs text-[var(--text-2)] truncate">
                    {order.items.map((i) => `${i.title} × ${i.quantity}`).join(', ')}
                    {order.shippingCents > 0
                      ? ` · ${t('shop.shipping')}: ${formatMoney(order.shippingCents, order.currency, locale)}`
                      : ''}
                  </div>
                </div>
                <div className="flex items-center gap-4 shrink-0 text-xs">
                  <span className="text-[var(--text-3)]">
                    {new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(order.createdAt)}
                  </span>
                  <span className="mono text-sm font-bold text-[var(--text)]">
                    {formatMoney(order.totalCents, order.currency, locale)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Product Detail Modal */}
      {selected && (
        <ProductModal
          product={selected}
          currency={currency}
          eurToRonRate={eurToRonRate}
          onClose={() => setSelected(null)}
          onAdd={(qty) => {
            handleAdd(selected, qty);
            setSelected(null);
            onOpenCart();
          }}
        />
      )}
    </div>
  );
}

function ProductModal({
  product,
  currency,
  eurToRonRate,
  onClose,
  onAdd,
}: {
  product: Product;
  currency: ShopCurrency;
  eurToRonRate: number;
  onClose(): void;
  onAdd(qty: number): void;
}) {
  const { t, locale } = usePreferences();
  const [qty, setQty] = useState(1);
  const img = resolveProductImage(product);
  const inStock = product.stock > 0;
  const shown = displayPrice(product, currency, eurToRonRate);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label={product.title}>
      <div className="absolute inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-3xl overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--surface)] shadow-2xl grid grid-cols-1 md:grid-cols-12">
        <div className="md:col-span-6 bg-[var(--surface-2)] aspect-[4/3] md:aspect-auto flex items-center justify-center border-b md:border-b-0 md:border-r border-[var(--border)]">
          {img ? (
            <img src={img} alt={product.title} referrerPolicy="no-referrer" className="h-full w-full object-cover" />
          ) : (
            <Icon name="package" size={40} className="text-[var(--text-3)]" />
          )}
        </div>

        <div className="md:col-span-6 p-6 flex flex-col justify-between gap-5">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="text-xs text-[var(--text-3)] flex items-center gap-2">
                <span className="font-semibold uppercase tracking-wider">{t(`shop.category.${product.category}`)}</span>
                <span aria-hidden="true">·</span>
                <span className={inStock ? 'text-[var(--good)] font-medium' : 'text-[var(--bad)] font-medium'}>
                  {inStock ? t('shop.inStock', { n: product.stock }) : t('shop.outOfStock')}
                </span>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={t('common.close')}
                className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-[var(--border)] text-[var(--text-2)] hover:text-[var(--text)]"
              >
                <Icon name="close" size={16} />
              </button>
            </div>

            <h2 className="text-xl font-bold text-[var(--text)] leading-tight">{product.title}</h2>
            <p className="text-xs font-medium text-[var(--text-2)]">{product.subtitle}</p>
            <p className="text-sm text-[var(--text-2)] leading-relaxed pt-1">{product.description}</p>
          </div>

          <div className="pt-4 border-t border-[var(--border)] space-y-4">
            <div className="flex items-center justify-between gap-4">
              <span className="mono text-xl font-bold text-[var(--text)]">
                {formatMoney(shown.cents, shown.currency, locale)}
              </span>

              {inStock && (
                <div className="inline-flex items-center rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)]">
                  <button
                    type="button"
                    onClick={() => setQty((q) => Math.max(1, q - 1))}
                    className="h-8 w-8 text-xs font-bold text-[var(--text)]"
                  >
                    −
                  </button>
                  <span className="mono px-3 text-xs font-semibold text-[var(--text)]">{qty}</span>
                  <button
                    type="button"
                    disabled={qty >= product.stock}
                    onClick={() => setQty((q) => Math.min(product.stock, 25, q + 1))}
                    className="h-8 w-8 text-xs font-bold text-[var(--text)] disabled:opacity-40"
                  >
                    +
                  </button>
                </div>
              )}
            </div>

            <button type="button" disabled={!inStock} onClick={() => onAdd(qty)} className="btn-base btn-ink w-full">
              <Icon name="bag" size={16} />
              <span>{inStock ? t('shop.addToCart') : t('shop.outOfStock')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

