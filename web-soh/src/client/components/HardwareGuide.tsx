import { convertMoneyCents, formatMoney, type Product, type ShopCurrency, type ShopPublicConfig } from '../../shared/shop';
import type { MessageKey } from '../../shared/i18n';
import { usePreferences } from '../app/preferences';
import { Banner, Icon, StatusText, type IconName } from './ui';

interface Props {
  mode?: 'full' | 'compact';
  shopEnabled?: boolean;
  onOpenShop?(): void;
  products?: Product[];
  currency?: ShopCurrency;
  shopConfig?: ShopPublicConfig | null;
}

const FEATURED_ITEMS: Array<{
  productId: string;
  icon: IconName;
  titleKey: MessageKey;
  specKey: MessageKey;
}> = [
  { productId: 'prod-vlinker-ble', icon: 'bluetooth', titleKey: 'hardware.item.bleTitle', specKey: 'hardware.item.bleSpec' },
  { productId: 'prod-canfd-usb', icon: 'usb', titleKey: 'hardware.item.usbTitle', specKey: 'hardware.item.usbSpec' },
  { productId: 'prod-tesla-harness', icon: 'bolt', titleKey: 'hardware.item.teslaTitle', specKey: 'hardware.item.teslaSpec' },
  { productId: 'prod-workshop-kit', icon: 'package', titleKey: 'hardware.item.kitTitle', specKey: 'hardware.item.kitSpec' },
];

export function HardwareGuide({
  mode = 'full',
  shopEnabled = true,
  onOpenShop,
  products = [],
  currency = 'EUR',
  shopConfig,
}: Props) {
  const { t, locale } = usePreferences();
  const eurToRonRate = shopConfig?.eurToRonRate ?? 5.35;
  const byId = new Map(products.map((p) => [p.id, p]));

  const resolvePrice = (productId: string): string | null => {
    const product = byId.get(productId);
    if (!product || !product.active) return null;
    const cents = convertMoneyCents(product.priceCents, product.currency, currency, eurToRonRate);
    return formatMoney(cents, currency, locale);
  };

  if (mode === 'compact') {
    return (
      <section className="surface-card p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-[var(--accent-soft)] text-[var(--accent)]">
              <Icon name="usb" size={16} />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[var(--text)] leading-snug">{t('hardware.title')}</h2>
              <p className="text-xs text-[var(--text-3)] mt-0.5 leading-relaxed">{t('hardware.storeBadge')}</p>
            </div>
          </div>
          {shopEnabled && onOpenShop && (
            <button
              type="button"
              onClick={onOpenShop}
              className="btn-base btn-secondary !min-h-[32px] !px-2.5 !text-xs shrink-0 whitespace-nowrap"
            >
              <span>{t('nav.shop')}</span>
              <Icon name="arrowRight" size={13} />
            </button>
          )}
        </div>

        <p className="text-xs text-[var(--text-2)] leading-relaxed">{t('hardware.storeLead')}</p>

        <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-3 space-y-1.5 text-xs">
          <div className="font-semibold text-[var(--text)] flex items-center gap-1.5">
            <Icon name="info" size={14} className="text-[var(--info)]" />
            <span>{t('hardware.obd16Title')}</span>
          </div>
          <p className="text-[var(--text-2)] leading-relaxed">{t('hardware.obd16Body')}</p>
        </div>
      </section>
    );
  }

  return (
    <section className="surface-card p-5 sm:p-6 space-y-6" aria-labelledby="compatible-hw-heading">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[var(--border)]">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="compatible-hw-heading" className="text-base sm:text-lg font-bold text-[var(--text)]">
              {t('hardware.title')}
            </h3>
            <StatusText tone="good">{t('hardware.storeBadge')}</StatusText>
          </div>
          <p className="text-xs sm:text-sm text-[var(--text-2)] leading-relaxed">{t('hardware.subtitle')}</p>
        </div>

        {shopEnabled && onOpenShop && (
          <button
            type="button"
            onClick={onOpenShop}
            className="btn-base btn-primary !min-h-[40px] !px-4 !text-sm shrink-0 whitespace-nowrap self-start sm:self-auto"
          >
            <Icon name="bag" size={15} />
            <span>{t('hardware.browseStore')}</span>
            <Icon name="arrowRight" size={14} />
          </button>
        )}
      </div>

      {/* Store-first recommended hardware block */}
      <div className="rounded-[8px] border border-[color-mix(in_srgb,var(--accent)_42%,var(--border))] bg-[color-mix(in_srgb,var(--accent-soft)_38%,var(--surface))] p-4 sm:p-5 space-y-4">
        <div className="space-y-1">
          <div className="text-sm font-bold text-[var(--text)] flex items-center gap-2">
            <Icon name="shield" size={16} className="text-[var(--accent)]" />
            <span>{t('hardware.storeTitle')}</span>
          </div>
          <p className="text-xs sm:text-sm text-[var(--text-2)] leading-relaxed">{t('hardware.storeLead')}</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {FEATURED_ITEMS.map((item) => {
            const livePrice = resolvePrice(item.productId);
            const liveProduct = byId.get(item.productId);
            const inStock = liveProduct ? liveProduct.active && liveProduct.stock > 0 : true;
            return (
              <div
                key={item.productId}
                className="flex flex-col justify-between gap-2.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] p-3.5"
              >
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-[var(--accent-soft)] text-[var(--accent)]">
                    <Icon name={item.icon} size={16} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-[var(--text)] leading-snug">
                      {liveProduct?.title ?? t(item.titleKey)}
                    </div>
                    <p className="text-xs text-[var(--text-2)] mt-0.5 leading-relaxed">
                      {liveProduct?.subtitle ?? t(item.specKey)}
                    </p>
                  </div>
                </div>

                {(livePrice || (shopEnabled && onOpenShop)) && (
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border)] text-xs">
                    {livePrice ? (
                      <span className="font-bold mono text-[var(--text)]">
                        {livePrice}
                        {!inStock && (
                          <span className="ml-2 font-medium text-[var(--bad)]">· {t('shop.outOfStock')}</span>
                        )}
                      </span>
                    ) : (
                      <span className="text-[var(--good)] font-medium">{t('prepare.supportStatus.verified')}</span>
                    )}
                    {shopEnabled && onOpenShop && (
                      <button
                        type="button"
                        onClick={onOpenShop}
                        className="font-semibold text-[var(--accent)] hover:underline underline-offset-4 inline-flex items-center gap-1"
                      >
                        <span>{t('hardware.viewInStore')}</span>
                        <Icon name="arrowRight" size={12} />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Tesla / Vehicle-specific 16-pin OBD adapter callout */}
      <Banner kind="info" icon="usb" title={t('hardware.obd16Title')}>
        <span>{t('hardware.obd16Body')}</span>
        {shopEnabled && onOpenShop && (
          <>
            {' '}
            <button
              type="button"
              onClick={onOpenShop}
              className="font-semibold text-[var(--accent)] underline underline-offset-4 hover:opacity-85"
            >
              {t('hardware.browseStore')}
            </button>
          </>
        )}
      </Banner>

      {/* Third-party compatible adapter matrix */}
      <div className="space-y-3">
        <h4 className="text-sm font-semibold text-[var(--text)]">{t('hardware.compatTitle')}</h4>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-3.5 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text)]">
              <Icon name="bluetooth" size={14} className="text-[var(--accent)]" />
              <span>{t('hardware.compatBleLabel')}</span>
            </div>
            <p className="text-xs text-[var(--text-2)] leading-relaxed">{t('hardware.compatBleList')}</p>
          </div>

          <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-3.5 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text)]">
              <Icon name="usb" size={14} className="text-[var(--accent)]" />
              <span>{t('hardware.compatUsbLabel')}</span>
            </div>
            <p className="text-xs text-[var(--text-2)] leading-relaxed">{t('hardware.compatUsbList')}</p>
          </div>

          <div className="rounded-[6px] border border-[color-mix(in_srgb,var(--bad)_28%,var(--border))] bg-[var(--surface-2)] p-3.5 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--bad)]">
              <Icon name="alert" size={14} />
              <span>{t('hardware.avoidLabel')}</span>
            </div>
            <p className="text-xs text-[var(--text-2)] leading-relaxed">{t('hardware.avoidList')}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
