import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  formatMoney,
  ORDER_STATUSES,
  PRODUCT_CATEGORIES,
  PRODUCT_IMAGE_KEYS,
  type FxMode,
  type Order,
  type OrderStatus,
  type Product,
  type ProductCategory,
  type ProductImageKey,
} from '../../shared/shop';
import { usePreferences } from '../../client/app/preferences';
import { resolveProductImage } from '../../client/shop/productImages';
import { Banner, Card, Icon } from '../../client/components/ui';
import { adminApi, type ShopPricingContext } from '../api';
import { useAdminT } from '../i18n';

interface ProductDraft {
  id: string | null;
  title: string;
  subtitle: string;
  description: string;
  category: ProductCategory;
  priceText: string;
  currency: 'EUR' | 'USD' | 'RON';
  stock: number;
  sortOrder: number;
  imageKey: ProductImageKey | '';
  imageDataUrl: string | null;
  active: boolean;
}

const EMPTY_DRAFT: ProductDraft = {
  id: null,
  title: '',
  subtitle: '',
  description: '',
  category: 'adapters',
  priceText: '49.00',
  currency: 'EUR',
  stock: 10,
  sortOrder: 10,
  imageKey: 'ble-adapter',
  imageDataUrl: null,
  active: true,
};

function draftFromProduct(p: Product): ProductDraft {
  return {
    id: p.id,
    title: p.title,
    subtitle: p.subtitle,
    description: p.description,
    category: p.category,
    priceText: (p.priceCents / 100).toFixed(2),
    currency: (p.currency === 'USD' || p.currency === 'RON' ? p.currency : 'EUR') as 'EUR' | 'USD' | 'RON',
    stock: p.stock,
    sortOrder: p.sortOrder,
    imageKey: p.imageKey ?? '',
    imageDataUrl: p.imageDataUrl,
    active: p.active,
  };
}

async function fileToProductJpegDataUrl(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('invalid image'));
      el.src = objectUrl;
    });
    const maxW = 960;
    const maxH = 720;
    const ratio = Math.min(maxW / Math.max(1, img.naturalWidth || 960), maxH / Math.max(1, img.naturalHeight || 720), 1);
    const w = Math.max(1, Math.round((img.naturalWidth || 960) * ratio));
    const h = Math.max(1, Math.round((img.naturalHeight || 720) * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas unavailable');
    ctx.fillStyle = '#f6f7f9';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', 0.86);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function ShopAdminPage() {
  const t = useAdminT();
  const { locale } = usePreferences();
  const [tab, setTab] = useState<'products' | 'orders'>('products');
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersTotal, setOrdersTotal] = useState(0);
  const [shopEnabled, setShopEnabled] = useState(true);
  const [pricing, setPricing] = useState<ShopPricingContext | null>(null);
  const [fxMode, setFxMode] = useState<FxMode>('auto');
  const [fxManualText, setFxManualText] = useState('4.9800');
  const [shippingFeeText, setShippingFeeText] = useState('12.00');
  const [freeShippingMinText, setFreeShippingMinText] = useState('150.00');
  const [fxRefreshing, setFxRefreshing] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [draft, setDraft] = useState<ProductDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'info' | 'bad'; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const tRef = useRef(t);
  tRef.current = t;

  const loadProducts = useCallback(async () => {
    const res = await adminApi.products();
    setProducts(res.items);
  }, []);

  const loadOrders = useCallback(async () => {
    const res = await adminApi.orders({
      status: statusFilter || undefined,
      q: searchQuery.trim() || undefined,
      limit: 100,
    });
    setOrders(res.items);
    setOrdersTotal(res.total);
  }, [statusFilter, searchQuery]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      adminApi.products().then((res) => {
        if (active) setProducts(res.items);
      }),
      adminApi.settings().then((s) => {
        if (!active) return;
        setShopEnabled(s.shopEnabled);
        setFxMode(s.fxMode);
        setFxManualText(s.fxManualEurToRon.toFixed(4));
        setShippingFeeText((s.shopShippingFeeCents / 100).toFixed(2));
        setFreeShippingMinText((s.shopFreeShippingMinCents / 100).toFixed(2));
      }),
      adminApi.shopConfig().then((cfg) => {
        if (active) setPricing(cfg);
      }),
    ])
      .catch((e: Error) => {
        if (active) setMessage({ kind: 'bad', text: tRef.current('common.error', { message: e.message }) });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      loadOrders().catch((e: Error) => {
        if (active) setMessage({ kind: 'bad', text: tRef.current('common.error', { message: e.message }) });
      });
    }, searchQuery ? 200 : 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [loadOrders, searchQuery]);

  const toggleStorefront = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const updated = await adminApi.saveSettings({ shopEnabled: !shopEnabled });
      setShopEnabled(updated.shopEnabled);
      setMessage({ kind: 'info', text: t('common.saved') });
    } catch (e) {
      setMessage({ kind: 'bad', text: t('common.error', { message: (e as Error).message }) });
    } finally {
      setBusy(false);
    }
  };

  const savePricingSettings = async (event: FormEvent) => {
    event.preventDefault();
    const rate = Number(fxManualText.replace(',', '.'));
    if (!Number.isFinite(rate) || rate < 2 || rate > 20) {
      setMessage({ kind: 'bad', text: t('common.error', { message: 'FX rate must be between 2.00 and 20.00 RON' }) });
      return;
    }
    const feeNum = Number(shippingFeeText.replace(',', '.'));
    const minNum = Number(freeShippingMinText.replace(',', '.'));
    if (!Number.isFinite(feeNum) || feeNum < 0 || !Number.isFinite(minNum) || minNum < 0) {
      setMessage({ kind: 'bad', text: t('common.error', { message: 'Shipping amounts must be 0 or higher' }) });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const updated = await adminApi.saveSettings({
        fxMode,
        fxManualEurToRon: Math.round(rate * 10_000) / 10_000,
        shopShippingFeeCents: Math.round(feeNum * 100),
        shopFreeShippingMinCents: Math.round(minNum * 100),
      });
      setFxMode(updated.fxMode);
      setFxManualText(updated.fxManualEurToRon.toFixed(4));
      setShippingFeeText((updated.shopShippingFeeCents / 100).toFixed(2));
      setFreeShippingMinText((updated.shopFreeShippingMinCents / 100).toFixed(2));
      const nextPricing = await adminApi.shopConfig();
      setPricing(nextPricing);
      setMessage({ kind: 'info', text: t('common.saved') });
    } catch (e) {
      setMessage({ kind: 'bad', text: t('common.error', { message: (e as Error).message }) });
    } finally {
      setBusy(false);
    }
  };

  const refreshBnrRate = async () => {
    setFxRefreshing(true);
    setMessage(null);
    try {
      const res = await adminApi.refreshFx();
      setPricing(res.pricing);
      if (res.refreshed) {
        setMessage({
          kind: 'info',
          text: t('shop.fxRefreshed', {
            rate: res.pricing.eurToRonRate.toFixed(4),
            source: t(`shop.fxSource.${res.pricing.fxSource}`),
          }),
        });
      } else {
        setMessage({
          kind: 'bad',
          text: t('shop.fxRefreshFailed', { rate: res.pricing.eurToRonRate.toFixed(4) }),
        });
      }
    } catch (e) {
      setMessage({ kind: 'bad', text: t('common.error', { message: (e as Error).message }) });
    } finally {
      setFxRefreshing(false);
    }
  };

  const onImageUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !draft) return;
    try {
      const dataUrl = await fileToProductJpegDataUrl(file);
      setDraft({ ...draft, imageDataUrl: dataUrl });
      setMessage(null);
    } catch {
      setMessage({ kind: 'bad', text: t('shop.imageInvalid') });
    }
  };

  const saveProduct = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    const priceNum = Number(draft.priceText.replace(',', '.'));
    if (!Number.isFinite(priceNum) || priceNum < 1) {
      setMessage({ kind: 'bad', text: t('common.error', { message: 'Price must be at least 1.00' }) });
      return;
    }
    const priceCents = Math.round(priceNum * 100);
    setBusy(true);
    setMessage(null);
    try {
      const payload = {
        title: draft.title.trim(),
        subtitle: draft.subtitle.trim(),
        description: draft.description.trim(),
        category: draft.category,
        priceCents,
        currency: draft.currency,
        stock: Math.max(0, Math.round(Number(draft.stock) || 0)),
        sortOrder: Math.max(0, Math.round(Number(draft.sortOrder) || 0)),
        imageKey: draft.imageKey || null,
        imageDataUrl: draft.imageDataUrl || null,
        active: draft.active,
      };
      if (draft.id) {
        await adminApi.updateProduct(draft.id, payload);
      } else {
        await adminApi.createProduct(payload);
      }
      setDraft(null);
      await loadProducts();
      setMessage({ kind: 'info', text: t('common.saved') });
    } catch (e) {
      setMessage({ kind: 'bad', text: t('common.error', { message: (e as Error).message }) });
    } finally {
      setBusy(false);
    }
  };

  const deleteProduct = async (p: Product) => {
    if (!window.confirm(t('shop.confirmDelete', { title: p.title }))) return;
    setBusy(true);
    setMessage(null);
    try {
      await adminApi.deleteProduct(p.id);
      if (draft?.id === p.id) setDraft(null);
      await loadProducts();
    } catch (e) {
      setMessage({ kind: 'bad', text: t('common.error', { message: (e as Error).message }) });
    } finally {
      setBusy(false);
    }
  };

  const changeOrderStatus = async (orderId: string, status: OrderStatus) => {
    setBusy(true);
    setMessage(null);
    try {
      await adminApi.updateOrderStatus(orderId, status);
      await Promise.all([loadOrders(), loadProducts()]);
    } catch (e) {
      setMessage({ kind: 'bad', text: t('common.error', { message: (e as Error).message }) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-[var(--text)]">{t('shop.title')}</h1>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-1" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'products'}
              onClick={() => setTab('products')}
              className={`inline-flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-xs font-semibold transition-colors ${
                tab === 'products' ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs' : 'text-[var(--text-2)] hover:text-[var(--text)]'
              }`}
            >
              <Icon name="package" size={14} />
              <span>
                {t('shop.tab.products')} ({products.length})
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'orders'}
              onClick={() => setTab('orders')}
              className={`inline-flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-xs font-semibold transition-colors ${
                tab === 'orders' ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs' : 'text-[var(--text-2)] hover:text-[var(--text)]'
              }`}
            >
              <Icon name="bag" size={14} />
              <span>
                {t('shop.tab.orders')} ({ordersTotal})
              </span>
            </button>
          </div>

          {tab === 'products' && !draft && (
            <button type="button" onClick={() => setDraft({ ...EMPTY_DRAFT })} className="btn-base btn-ink !min-h-[36px] !text-xs">
              <Icon name="plus" size={14} />
              <span>{t('shop.addProduct')}</span>
            </button>
          )}
        </div>
      </div>

      {message && (
        <Banner kind={message.kind} icon={message.kind === 'info' ? 'check' : 'alert'}>
          {message.text}
        </Banner>
      )}

      <div className="surface-card p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text)]">
            <span>{t('shop.storefrontStatus')}</span>
            <span className="text-[var(--text-3)]" aria-hidden="true">·</span>
            <span className={shopEnabled ? 'text-[var(--good)]' : 'text-[var(--bad)]'}>
              {shopEnabled ? t('shop.storefrontActive') : t('shop.storefrontDisabled')}
            </span>
          </div>
          <p className="text-xs text-[var(--text-2)]">
            {shopEnabled ? t('shop.storefrontActiveHint') : t('shop.storefrontDisabledHint')}
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          aria-pressed={shopEnabled}
          onClick={() => void toggleStorefront()}
          className={`btn-base !min-h-[36px] !text-xs ${shopEnabled ? 'btn-danger' : 'btn-primary'}`}
        >
          <Icon name={shopEnabled ? 'eye' : 'check'} size={14} />
          <span>{shopEnabled ? t('shop.storefrontDisable') : t('shop.storefrontEnable')}</span>
        </button>
      </div>

      <Card
        title={t('shop.pricingTitle')}
        subtitle={t('shop.pricingSubtitle')}
        icon="globe"
        actions={
          pricing ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="mono text-xs font-semibold text-[var(--text)]">
                1 EUR = {pricing.eurToRonRate.toFixed(4)} RON
              </span>
              <span className="text-xs text-[var(--text-3)]">
                ({t(`shop.fxSource.${pricing.fxSource}`)}
                {pricing.bnrDate ? ` · ${pricing.bnrDate}` : ''})
              </span>
            </div>
          ) : undefined
        }
      >
        <form className="space-y-4" onSubmit={savePricingSettings}>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor="shop-fx-mode">
                {t('shop.fxMode')}
              </label>
              <select
                id="shop-fx-mode"
                className="input-control"
                value={fxMode}
                onChange={(e) => setFxMode(e.target.value as FxMode)}
              >
                <option value="auto">{t('shop.fxMode.auto')}</option>
                <option value="manual">{t('shop.fxMode.manual')}</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor="shop-fx-manual">
                {t('shop.fxManualRate')}
              </label>
              <input
                id="shop-fx-manual"
                type="number"
                step="0.0001"
                min="2"
                max="20"
                className="input-control mono"
                value={fxManualText}
                onChange={(e) => setFxManualText(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor="shop-shipping-fee">
                {t('shop.shippingFeeEur')}
              </label>
              <input
                id="shop-shipping-fee"
                type="number"
                step="0.01"
                min="0"
                max="5000"
                className="input-control mono"
                value={shippingFeeText}
                onChange={(e) => setShippingFeeText(e.target.value)}
                required
              />
              <p className="text-[11px] text-[var(--text-3)]">{t('shop.shippingFeeHint')}</p>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor="shop-free-min">
                {t('shop.freeShippingMinEur')}
              </label>
              <input
                id="shop-free-min"
                type="number"
                step="0.01"
                min="0"
                max="50000"
                className="input-control mono"
                value={freeShippingMinText}
                onChange={(e) => setFreeShippingMinText(e.target.value)}
                required
              />
              <p className="text-[11px] text-[var(--text-3)]">{t('shop.freeShippingMinHint')}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border)]">
            <button
              type="button"
              disabled={fxRefreshing || busy}
              onClick={() => void refreshBnrRate()}
              className="btn-base btn-secondary !min-h-[36px] !text-xs"
            >
              <Icon name="refresh" size={14} />
              <span>{fxRefreshing ? t('shop.fxRefreshing') : t('shop.fxRefresh')}</span>
            </button>

            <button type="submit" disabled={busy} className="btn-base btn-primary !min-h-[36px] !text-xs">
              <Icon name="check" size={14} />
              <span>{t('shop.savePricing')}</span>
            </button>
          </div>
        </form>
      </Card>

      {tab === 'products' ? (
        <div className="space-y-6">
          {draft && (
            <Card title={draft.id ? t('shop.editProduct') : t('shop.newProduct')} icon="package">
              <form className="space-y-4" onSubmit={saveProduct}>
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                  <div className="md:col-span-6 space-y-1.5">
                    <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor="prod-title">
                      {t('shop.field.title')}
                    </label>
                    <input
                      id="prod-title"
                      className="input-control"
                      value={draft.title}
                      onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                      required
                      minLength={2}
                      maxLength={120}
                    />
                  </div>
                  <div className="md:col-span-3 space-y-1.5">
                    <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor="prod-cat">
                      {t('shop.field.category')}
                    </label>
                    <select
                      id="prod-cat"
                      className="input-control"
                      value={draft.category}
                      onChange={(e) => setDraft({ ...draft, category: e.target.value as ProductCategory })}
                    >
                      {PRODUCT_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {t(`shop.category.${c}`)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="md:col-span-3 space-y-1.5">
                    <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor="prod-sort">
                      {t('shop.field.sortOrder')}
                    </label>
                    <input
                      id="prod-sort"
                      type="number"
                      min={0}
                      max={10000}
                      className="input-control mono"
                      value={draft.sortOrder}
                      onChange={(e) => setDraft({ ...draft, sortOrder: Number(e.target.value) })}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor="prod-sub">
                    {t('shop.field.subtitle')}
                  </label>
                  <input
                    id="prod-sub"
                    className="input-control"
                    value={draft.subtitle}
                    onChange={(e) => setDraft({ ...draft, subtitle: e.target.value })}
                    required
                    minLength={2}
                    maxLength={200}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor="prod-desc">
                    {t('shop.field.description')}
                  </label>
                  <textarea
                    id="prod-desc"
                    rows={3}
                    className="input-control"
                    value={draft.description}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                    required
                    minLength={2}
                    maxLength={2000}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor="prod-price">
                      {t('shop.field.price')}
                    </label>
                    <input
                      id="prod-price"
                      type="number"
                      step="0.01"
                      min="1"
                      className="input-control mono"
                      value={draft.priceText}
                      onChange={(e) => setDraft({ ...draft, priceText: e.target.value })}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor="prod-curr">
                      {t('shop.field.currency')}
                    </label>
                    <select
                      id="prod-curr"
                      className="input-control"
                      value={draft.currency}
                      onChange={(e) => setDraft({ ...draft, currency: e.target.value as 'EUR' | 'USD' | 'RON' })}
                    >
                      <option value="EUR">EUR</option>
                      <option value="RON">RON</option>
                      <option value="USD">USD</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor="prod-stock">
                      {t('shop.field.stock')}
                    </label>
                    <input
                      id="prod-stock"
                      type="number"
                      min={0}
                      max={100000}
                      className="input-control mono"
                      value={draft.stock}
                      onChange={(e) => setDraft({ ...draft, stock: Number(e.target.value) })}
                      required
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center pt-1">
                  <div className="md:col-span-5 space-y-1.5">
                    <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor="prod-imgkey">
                      {t('shop.field.imagePreset')}
                    </label>
                    <select
                      id="prod-imgkey"
                      className="input-control"
                      value={draft.imageKey}
                      onChange={(e) => setDraft({ ...draft, imageKey: e.target.value as ProductImageKey | '' })}
                    >
                      <option value="">{t('shop.preset.none')}</option>
                      {PRODUCT_IMAGE_KEYS.map((key) => (
                        <option key={key} value={key}>
                          {t(`shop.preset.${key}`)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="md:col-span-7 space-y-1.5">
                    <span className="block text-xs font-medium text-[var(--text-2)]">{t('shop.field.image')}</span>
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={onImageUpload}
                      className="sr-only"
                    />
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button type="button" className="btn-base btn-secondary !min-h-[38px] !text-xs" onClick={() => fileRef.current?.click()}>
                        <Icon name="image" size={15} />
                        <span>{t('shop.field.imageUpload')}</span>
                      </button>
                      {draft.imageDataUrl && (
                        <button
                          type="button"
                          className="btn-base btn-danger !min-h-[38px] !text-xs"
                          onClick={() => setDraft({ ...draft, imageDataUrl: null })}
                        >
                          <Icon name="trash" size={14} />
                          <span>{t('shop.field.imageClear')}</span>
                        </button>
                      )}
                      {(() => {
                        const preview = resolveProductImage({
                          imageKey: draft.imageKey || null,
                          imageDataUrl: draft.imageDataUrl,
                        });
                        return preview ? (
                          <img
                            src={preview}
                            alt=""
                            className="h-10 w-14 rounded-[4px] border border-[var(--border)] object-cover"
                          />
                        ) : null;
                      })()}
                    </div>
                  </div>
                </div>

                <label className="flex items-center gap-2.5 text-sm text-[var(--text)] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-[var(--accent)]"
                    checked={draft.active}
                    onChange={(e) => setDraft({ ...draft, active: e.target.checked })}
                  />
                  <span>{t('shop.field.active')}</span>
                </label>

                <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-[var(--border)]">
                  <button type="submit" disabled={busy} className="btn-base btn-primary">
                    <Icon name="check" size={15} />
                    <span>{t('common.save')}</span>
                  </button>
                  <button type="button" disabled={busy} onClick={() => setDraft(null)} className="btn-base btn-secondary">
                    {t('common.cancel')}
                  </button>
                </div>
              </form>
            </Card>
          )}

          {loading ? null : products.length === 0 ? (
            <Card>
              <p className="text-sm text-[var(--text-2)]">{t('shop.noProducts')}</p>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {products.map((product) => {
                const img = resolveProductImage(product);
                return (
                  <div key={product.id} className="surface-card p-4 flex gap-4 items-start">
                    <div className="h-20 w-24 shrink-0 overflow-hidden rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-center">
                      {img ? (
                        <img src={img} alt={product.title} className="h-full w-full object-cover" />
                      ) : (
                        <Icon name="package" size={24} className="text-[var(--text-3)]" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-bold text-[var(--text)] leading-snug">{product.title}</h3>
                        <span className="mono text-sm font-bold text-[var(--text)] shrink-0">
                          {formatMoney(product.priceCents, product.currency, locale)}
                        </span>
                      </div>
                      <div className="text-xs text-[var(--text-2)] truncate">{product.subtitle}</div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-3)]">
                        <span>{t(`shop.category.${product.category}`)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="mono">{t('shop.stockCount', { n: product.stock })}</span>
                        <span aria-hidden="true">·</span>
                        <span className={product.active ? 'text-[var(--good)] font-medium' : 'text-[var(--bad)] font-medium'}>
                          {product.active ? t('shop.visible') : t('shop.hidden')}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1.5">
                        <button
                          type="button"
                          onClick={() => setDraft(draftFromProduct(product))}
                          className="btn-base btn-secondary !min-h-[32px] !px-2.5 !text-xs"
                        >
                          <Icon name="pencil" size={13} />
                          <span>{t('common.edit')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteProduct(product)}
                          className="btn-base btn-danger !min-h-[32px] !px-2.5 !text-xs"
                        >
                          <Icon name="trash" size={13} />
                          <span>{t('common.delete')}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
              <input
                type="search"
                className="input-control max-w-xs"
                placeholder={t('shop.searchOrders')}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              <select
                className="input-control !w-auto min-w-[150px]"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="">{t('common.all')}</option>
                {ORDER_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(`shop.status.${s}`)}
                  </option>
                ))}
              </select>
            </div>
            <span className="text-xs text-[var(--text-3)]">{t('shop.ordersTotal', { n: ordersTotal })}</span>
          </div>

          {loading ? null : orders.length === 0 ? (
            <Card>
              <p className="text-sm text-[var(--text-2)]">{t('shop.noOrders')}</p>
            </Card>
          ) : (
            <div className="space-y-3">
              {orders.map((order) => (
                <Card key={order.id} className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-[var(--text)]">
                        <span className="mono">{order.orderNumber}</span>
                        <span className="text-[var(--text-3)]" aria-hidden="true">·</span>
                        <span>{order.customerName}</span>
                      </div>
                      <div className="text-xs text-[var(--text-2)]">
                        {order.customerEmail} · {order.customerPhone}
                      </div>
                      <div className="text-xs text-[var(--text-3)]">
                        {order.shippingAddress}, {order.shippingCity} ({order.postalCode}) · {t(`shop.payment.${order.paymentMethod}`)}
                      </div>
                      {order.notes && <div className="text-xs italic text-[var(--text-2)]">{order.notes}</div>}
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right">
                        <div className="mono text-base font-bold text-[var(--text)]">
                          {formatMoney(order.totalCents, order.currency, locale)}
                        </div>
                        <div className="text-[11px] text-[var(--text-3)]">
                          {new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(order.createdAt)}
                        </div>
                      </div>
                      <select
                        aria-label={order.orderNumber}
                        disabled={busy}
                        className="input-control !w-auto !min-h-[36px] text-xs font-semibold"
                        value={order.status}
                        onChange={(e) => void changeOrderStatus(order.id, e.target.value as OrderStatus)}
                      >
                        {ORDER_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {t(`shop.status.${s}`)}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="border-t border-[var(--border)] pt-2.5 flex flex-wrap items-center justify-between gap-x-5 gap-y-1.5 text-xs text-[var(--text-2)]">
                    <div className="flex flex-wrap gap-x-5 gap-y-1">
                      {order.items.map((item) => (
                        <span key={item.productId} className="mono">
                          {item.title} × {item.quantity} ({formatMoney(item.lineTotalCents, order.currency, locale)})
                        </span>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[var(--text-3)]">
                      <span>
                        {t('shop.subtotal')}: <strong className="mono text-[var(--text)]">{formatMoney(order.subtotalCents, order.currency, locale)}</strong>
                      </span>
                      <span>
                        {t('shop.shipping')}:{' '}
                        <strong className={`mono ${order.shippingCents === 0 ? 'text-[var(--good)]' : 'text-[var(--text)]'}`}>
                          {order.shippingCents === 0 ? t('shop.shippingFree') : formatMoney(order.shippingCents, order.currency, locale)}
                        </strong>
                      </span>
                      {order.fxRate && order.currency === 'RON' && (
                        <span className="mono">1 EUR = {order.fxRate.toFixed(4)} RON</span>
                      )}
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
