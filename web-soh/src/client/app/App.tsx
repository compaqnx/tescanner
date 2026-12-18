import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MessageKey } from '../../shared/i18n';
import { PROFILES, type ProfileId } from '../../shared/profiles';
import type { Order, OrderItem, Product, ShopCurrency, ShopPublicConfig } from '../../shared/shop';
import { getSession, listShopProducts, logout, pingVisit, signOutAccount, type AccountUser, type SessionInfo } from '../api';
import { AccountPage } from '../account/AccountPage';
import { Header } from '../components/Header';
import { CookieBanner } from '../components/CookieBanner';
import { AnimatedScanCounter } from '../components/AnimatedScanCounter';
import { Banner, Card, Icon } from '../components/ui';
import { SIMULATED_CARS } from '../obd/simulator/cars';
import { SimulatedElm327 } from '../obd/simulator/simulatedElm';
import type { Transport } from '../obd/transport/types';
import { AcademyPage } from '../pages/AcademyPage';
import { FaqPage } from '../pages/FaqPage';
import { HowItWorksPage } from '../pages/HowItWorksPage';
import { LegalPage } from '../pages/LegalPage';
import { ManualEstimatePage } from '../pages/ManualEstimatePage';
import { AuthGate } from '../panels/AuthGate';
import { ConnectPanel } from '../panels/ConnectPanel';
import { PreparePanel, detectCompat } from '../panels/PreparePanel';
import { ResultsPanel } from '../panels/ResultsPanel';
import { ScanPanel } from '../panels/ScanPanel';
import { useScan } from '../session/useScan';
import { CartDrawer } from '../shop/CartDrawer';
import { ShopPage } from '../shop/ShopPage';
import { useCart } from '../shop/useCart';
import { usePreferences } from './preferences';

type Step = 'prepare' | 'connect' | 'scan' | 'results';
const STEPS: Step[] = ['prepare', 'connect', 'scan', 'results'];

const STEP_KEYS: Record<Step, MessageKey> = {
  prepare: 'steps.prepare',
  connect: 'steps.connect',
  scan: 'steps.scan',
  results: 'steps.results',
};

function usePath(): [string, (path: string) => void] {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const go = (next: string) => {
    window.history.pushState(null, '', next);
    setPath(next.split(/[?#]/)[0] || '/');
    if (!next.includes('#')) window.scrollTo({ top: 0 });
  };
  return [path, go];
}

export function App() {
  const { t, locale, applyAutoLocale, branding, setBranding } = usePreferences();
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [path, go] = usePath();
  const [step, setStep] = useState<Step>('prepare');
  const [profile, setProfile] = useState<ProfileId | 'auto'>('auto');
  const [capacity, setCapacity] = useState<number | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [productsError, setProductsError] = useState<string | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [lastOrder, setLastOrder] = useState<Order | null>(null);
  const [shopConfig, setShopConfig] = useState<ShopPublicConfig | null>(null);
  const [shopCurrency, setShopCurrency] = useState<ShopCurrency>(() => {
    try {
      const saved = window.localStorage.getItem('soh.shop.currency');
      if (saved === 'RON' || saved === 'EUR') return saved;
    } catch {
      // ignore storage errors
    }
    return 'EUR';
  });
  const hasManualCurrencyRef = useRef<boolean>((() => {
    try {
      const saved = window.localStorage.getItem('soh.shop.currency');
      return saved === 'RON' || saved === 'EUR';
    } catch {
      return false;
    }
  })());
  const cart = useCart();
  const compat = useMemo(detectCompat, []);
  const scan = useScan();

  // Compute browser timezone once so session & storefront detect Romania -> RON automatically.
  const tzRef = useRef<string | undefined>(undefined);
  if (tzRef.current === undefined && typeof Intl !== 'undefined') {
    try {
      tzRef.current = Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
    } catch {
      tzRef.current = undefined;
    }
  }

  const handleCurrencyChange = useCallback((next: ShopCurrency) => {
    hasManualCurrencyRef.current = true;
    setShopCurrency(next);
    try {
      window.localStorage.setItem('soh.shop.currency', next);
    } catch {
      // ignore storage errors
    }
  }, []);

  const applyShopConfig = useCallback((cfg: ShopPublicConfig | null | undefined) => {
    if (!cfg) return;
    setShopConfig(cfg);
    if (!hasManualCurrencyRef.current) {
      setShopCurrency(cfg.defaultCurrency);
    }
  }, []);

  const reloadProducts = useCallback(() => {
    setProductsLoading(true);
    listShopProducts({ tz: tzRef.current })
      .then((res) => {
        setProducts(res.items);
        if (res.config) applyShopConfig(res.config);
        setProductsError(null);
      })
      .catch((e: Error) => setProductsError(e.message))
      .finally(() => setProductsLoading(false));
  }, [applyShopConfig]);

  useEffect(() => {
    getSession(tzRef.current)
      .then((s) => {
        setSession(s);
        if (s.branding) setBranding(s.branding);
        if (s.visitorCountry === 'RO') applyAutoLocale('ro');
        if (s.shopConfig) applyShopConfig(s.shopConfig);
      })
      .catch(() =>
        setSession({
          authRequired: false,
          authenticated: true,
          company: null,
          tier: 'code',
          entitlements: { pdf: true, store: true, history: false, passport: false, detail: true, aiAnalysis: true },
          accounts: { enabled: false, providers: [], canSendMail: false, passwordMinLength: 10 },
          user: null,
          code: null,
          shopEnabled: true,
          aiAnalysisEnabled: true,
        }),
      );
  }, [setBranding, applyAutoLocale, applyShopConfig]);

  useEffect(() => {
    if (!session) return;
    if (session.shopEnabled === false) {
      setProducts([]);
      setProductsError(null);
      setProductsLoading(false);
      setCartOpen(false);
      return;
    }
    reloadProducts();
  }, [session?.shopEnabled, session, reloadProducts]);

  useEffect(() => {
    const baseName = branding.siteName || t('app.name');
    const routeMeta: Record<string, { title: string; desc: string; canonicalPath: string }> = {
      '/': {
        title: `${baseName} — ${t('app.tagline')}`,
        desc: t('hero.lead'),
        canonicalPath: '/',
      },
      '/how-it-works': {
        title: `${t('how.title')} · ${baseName}`,
        desc: t('how.subtitle'),
        canonicalPath: '/how-it-works',
      },
      '/estimate': {
        title: `${t('manual.title')} · ${baseName}`,
        desc: t('manual.subtitle'),
        canonicalPath: '/estimate',
      },
      '/academy': {
        title: `${t('academy.title')} · ${baseName}`,
        desc: t('academy.subtitle'),
        canonicalPath: '/academy',
      },
      '/faq': {
        title: `${t('faq.title')} · ${baseName}`,
        desc: t('faq.subtitle'),
        canonicalPath: '/faq',
      },
      '/shop': {
        title: `${t('nav.shop')} · ${baseName}`,
        desc: t('shop.subtitle'),
        canonicalPath: '/shop',
      },
      '/gdpr': {
        title: `${t('legal.gdpr.title')} · ${baseName}`,
        desc: t('legal.gdpr.subtitle'),
        canonicalPath: '/gdpr',
      },
      '/terms': {
        title: `${t('legal.terms.title')} · ${baseName}`,
        desc: t('legal.terms.subtitle'),
        canonicalPath: '/terms',
      },
      '/account': {
        title: `${t('nav.account')} · ${baseName}`,
        desc: t('hero.lead'),
        canonicalPath: '/account',
      },
    };
    const info = routeMeta[path] ?? routeMeta['/']!;
    document.title = info.title;
    const descEl = document.querySelector('meta[name="description"]');
    if (descEl) descEl.setAttribute('content', info.desc);
    const canonEl = document.querySelector('link[rel="canonical"]');
    if (canonEl) {
      const origin =
        window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
          ? 'https://sohastic.com'
          : window.location.origin;
      canonEl.setAttribute('href', `${origin}${info.canonicalPath}`);
    }
  }, [branding.siteName, path, t]);

  useEffect(() => {
    if (step === 'scan' && scan.state?.phase === 'done') {
      setStep('results');
      // Refresh homepage public scan counter shortly after scan.completed settles.
      const timer = setTimeout(() => {
        void getSession().then((s) => setSession(s)).catch(() => undefined);
      }, 600);
      return () => clearTimeout(timer);
    }
  }, [step, scan.state?.phase]);

  useEffect(() => {
    if (session && session.autoDetectVehicle === false && profile === 'auto') {
      setProfile(PROFILES[0].id);
    }
  }, [session, profile]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [step]);

  // Track active foreground dwell duration and referral / campaign attribution via /api/visits/ping.
  const activeSinceRef = useRef<number | null>(
    typeof document !== 'undefined' && document.visibilityState === 'visible' ? Date.now() : null,
  );
  const firstPathRef = useRef(true);

  useEffect(() => {
    const automated = typeof navigator !== 'undefined' && navigator.webdriver === true ? true : undefined;
    if (firstPathRef.current) {
      firstPathRef.current = false;
      let ref: string | undefined;
      try {
        if (document.referrer) {
          const parsedRef = new URL(document.referrer);
          if ((parsedRef.protocol === 'http:' || parsedRef.protocol === 'https:') && parsedRef.hostname !== window.location.hostname) {
            ref = document.referrer;
          }
        }
      } catch {
        ref = undefined;
      }
      const sp = new URLSearchParams(window.location.search);
      const utmSource = sp.get('utm_source')?.trim() || undefined;
      const utmMedium = sp.get('utm_medium')?.trim() || undefined;
      const gclid = sp.has('gclid') || undefined;
      const fbclid = sp.has('fbclid') || undefined;
      const msclkid = sp.has('msclkid') || undefined;

      if (automated || tzRef.current || ref || utmSource || utmMedium || gclid || fbclid || msclkid) {
        pingVisit(0, { pageView: true, tz: tzRef.current, ref, utmSource, utmMedium, gclid, fbclid, msclkid, automated });
      }
      return;
    }
    pingVisit(0, { pageView: true, tz: tzRef.current, automated });
  }, [path]);

  useEffect(() => {
    const flushDwell = () => {
      if (activeSinceRef.current === null) return;
      const now = Date.now();
      const delta = Math.min(Math.max(0, now - activeSinceRef.current), 120_000);
      activeSinceRef.current = document.visibilityState === 'visible' ? now : null;
      if (delta >= 1000) pingVisit(delta, { tz: tzRef.current });
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        activeSinceRef.current = Date.now();
      } else {
        flushDwell();
      }
    };

    const interval = setInterval(flushDwell, 20_000);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flushDwell);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flushDwell);
      flushDwell();
    };
  }, []);

  const onUser = (user: AccountUser | null) => {
    setSession((current) => (current ? { ...current, user, tier: user ? 'user' : current.code ? 'code' : 'visitor' } : current));
    getSession(tzRef.current)
      .then((s) => {
        setSession(s);
        if (s.branding) setBranding(s.branding);
        if (s.visitorCountry === 'RO') applyAutoLocale('ro');
        if (s.shopConfig) applyShopConfig(s.shopConfig);
      })
      .catch(() => undefined);
  };

  if (!session) {
    return (
      <div className="min-h-screen bg-[var(--bg)]">
        <div className="h-16 border-b border-[var(--border)] bg-[var(--surface)]" />
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-10 space-y-6 animate-pulse lg:border-x lg:border-[var(--border)] min-h-[calc(100vh-4rem)]">
          <div className="h-12 w-72 rounded-[6px] bg-[var(--surface-2)]" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 h-72 rounded-[8px] bg-[var(--surface)] border border-[var(--border)]" />
            <div className="lg:col-span-7 h-72 rounded-[8px] bg-[var(--surface)] border border-[var(--border)]" />
          </div>
        </div>
      </div>
    );
  }

  const maintenance = session.maintenance ? (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 pt-4">
      <Banner kind="warn" icon="alert" title={t('app.maintenance')}>
        {session.maintenance === 'maintenance' ? '' : session.maintenance}
      </Banner>
    </div>
  ) : null;

  const onConnected = (transport: Transport, profileOverride?: ProfileId | 'auto') => {
    const effectiveProfile = profileOverride ?? profile;
    const effectiveCapacity = profileOverride !== undefined ? undefined : (capacity ?? undefined);
    if (profileOverride !== undefined) {
      setProfile(profileOverride);
      setCapacity(null);
    }
    setStep('scan');
    scan.start(transport, {
      locale,
      profile: effectiveProfile,
      userCapacityKwh: effectiveCapacity,
      debugCan: Boolean(session.debugCanEnabled),
    });
  };

  const autoDetectEnabled = session.autoDetectVehicle !== false;

  const startDemoScan = () => {
    const demoProfile: ProfileId | 'auto' = autoDetectEnabled ? 'auto' : 'hyundai-kia';
    setProfile(demoProfile);
    setCapacity(null);
    setStep('scan');
    scan.start(new SimulatedElm327(SIMULATED_CARS.kona.create()), {
      locale,
      profile: demoProfile,
      debugCan: Boolean(session.debugCanEnabled),
    });
  };

  const accountLabel = session.user ? session.user.name || session.user.email : session.code?.label ?? null;
  const shopEnabled = session.shopEnabled !== false;
  const manualEstimateEnabled = session.manualEstimateEnabled !== false;

  const goHome = () => {
    if (step === 'scan' || step === 'results' || scan.state) {
      scan.reset();
    }
    setStep('prepare');
    go('/');
  };

  const nav = {
    path,
    go,
    onGoHome: goHome,
    accounts: session.accounts.enabled,
    signedIn: Boolean(session.user),
    accountLabel,
    accountAvatarUrl: session.user?.avatarUrl ?? null,
    shopEnabled,
    autoDetectEnabled,
    manualEstimateEnabled,
    cartCount: cart.totalCount,
    onOpenCart: shopEnabled ? () => setCartOpen(true) : undefined,
    onSelectProfile: (next: ProfileId | 'auto') => {
      setProfile(next === 'auto' && !autoDetectEnabled ? PROFILES[0].id : next);
      setCapacity(null);
      setStep('prepare');
    },
    onStartDemo: path === '/' ? startDemoScan : undefined,
  };

  const signOut = session.user
    ? () => {
        void signOutAccount().then(() => onUser(null));
      }
    : session.authRequired
      ? () => {
          void logout().then(() => setSession({ ...session, authenticated: false }));
        }
      : undefined;

  const siteTitle = branding.siteName || t('app.name');

  const leadWithHowItWorks = (
    <>
      {t('hero.lead')}{' '}
      <button
        type="button"
        onClick={() => go('/how-it-works')}
        className="font-semibold text-[var(--accent)] underline decoration-[color-mix(in_srgb,var(--accent)_45%,transparent)] underline-offset-4 hover:decoration-[var(--accent)] transition-colors"
      >
        {t('hero.howItWorks')}
      </button>
    </>
  );

  const footer = (
    <footer className="border-t border-[var(--border)] py-6 px-4 text-center text-xs text-[var(--text-3)] space-y-2">
      <div>
        {session.company ? `${session.company} · ` : ''}
        {siteTitle} · {leadWithHowItWorks}
      </div>
      <div className="flex flex-wrap items-center justify-center gap-4 text-[var(--text-2)] font-medium">
        {manualEstimateEnabled && (
          <>
            <button
              type="button"
              onClick={() => go('/estimate')}
              className="hover:text-[var(--accent)] transition-colors underline underline-offset-2 decoration-[color-mix(in_srgb,var(--border)_80%,transparent)]"
            >
              {t('nav.estimate')}
            </button>
            <span>·</span>
          </>
        )}
        <button
          type="button"
          onClick={() => go('/academy')}
          className="hover:text-[var(--accent)] transition-colors underline underline-offset-2 decoration-[color-mix(in_srgb,var(--border)_80%,transparent)]"
        >
          {t('academy.navLabel')}
        </button>
        <span>·</span>
        <button
          type="button"
          onClick={() => go('/faq')}
          className="hover:text-[var(--accent)] transition-colors underline underline-offset-2 decoration-[color-mix(in_srgb,var(--border)_80%,transparent)]"
        >
          {t('faq.navLabel')}
        </button>
        <span>·</span>
        <button
          type="button"
          onClick={() => go('/gdpr')}
          className="hover:text-[var(--accent)] transition-colors underline underline-offset-2 decoration-[color-mix(in_srgb,var(--border)_80%,transparent)]"
        >
          {t('legal.gdpr.title')}
        </button>
        <span>·</span>
        <button
          type="button"
          onClick={() => go('/terms')}
          className="hover:text-[var(--accent)] transition-colors underline underline-offset-2 decoration-[color-mix(in_srgb,var(--border)_80%,transparent)]"
        >
          {t('legal.terms.title')}
        </button>
      </div>
    </footer>
  );

  const reorderItems = (items: OrderItem[]) => {
    if (!shopEnabled) return;
    const byId = new Map(products.map((p) => [p.id, p]));
    for (const item of items) {
      const product = byId.get(item.productId);
      if (product && product.active && product.stock > 0) {
        cart.addItem(product, item.quantity);
      }
    }
    setCartOpen(true);
  };

  const cartDrawer = shopEnabled ? (
    <CartDrawer
      open={cartOpen}
      onClose={() => setCartOpen(false)}
      entries={cart.entries}
      products={products}
      user={session.user}
      shopConfig={shopConfig}
      currency={shopCurrency}
      onCurrencyChange={handleCurrencyChange}
      onSetQuantity={cart.setQuantity}
      onRemove={cart.removeItem}
      onClear={cart.clearCart}
      onOrderCreated={(order) => {
        setLastOrder(order);
        reloadProducts();
      }}
      onOpenOrders={
        session.user && session.accounts.enabled
          ? () => {
              setCartOpen(false);
              go('/account?tab=orders');
            }
          : undefined
      }
    />
  ) : null;

  if (path === '/gdpr' || path === '/terms') {
    return (
      <div className="min-h-screen flex flex-col bg-[var(--bg)]">
        <Header company={session.company} onLogout={signOut} nav={nav} />
        {maintenance}
        <main className="flex-1 w-full mx-auto max-w-6xl px-4 sm:px-6 py-8 lg:border-x lg:border-[var(--border)]">
          <LegalPage
            type={path === '/gdpr' ? 'gdpr' : 'terms'}
            onStartScan={() => {
              setStep('connect');
              go('/');
            }}
            onStartDemo={() => {
              go('/');
              startDemoScan();
            }}
          />
        </main>
        {footer}
        {cartDrawer}
      </div>
    );
  }


  if (path === '/estimate') {
    return (
      <div className="min-h-screen flex flex-col bg-[var(--bg)]">
        <Header company={session.company} onLogout={signOut} nav={nav} />
        {maintenance}
        <main className="flex-1 w-full mx-auto max-w-6xl px-4 sm:px-6 py-8 lg:border-x lg:border-[var(--border)]">
          <ManualEstimatePage
            enabled={manualEstimateEnabled}
            session={session}
            onUser={onUser}
            onOpenAccount={(tab) => go(tab ? `/account?tab=${encodeURIComponent(tab)}` : '/account')}
            onStartObd={() => {
              setStep('connect');
              go('/');
            }}
            onStartDemo={() => {
              go('/');
              startDemoScan();
            }}
            shopEnabled={shopEnabled}
            onOpenShop={() => go('/shop')}
          />
        </main>
        {footer}
        {cartDrawer}
      </div>
    );
  }

  if (path === '/how-it-works') {
    return (
      <div className="min-h-screen flex flex-col bg-[var(--bg)]">
        <Header company={session.company} onLogout={signOut} nav={nav} />
        {maintenance}
        <main className="flex-1 w-full mx-auto max-w-6xl px-4 sm:px-6 py-8 lg:border-x lg:border-[var(--border)]">
          <HowItWorksPage
            onStartScan={() => {
              setStep('connect');
              go('/');
            }}
            onStartDemo={() => {
              go('/');
              startDemoScan();
            }}
            shopEnabled={shopEnabled}
            onOpenShop={() => go('/shop')}
          />
        </main>
        {footer}
        {cartDrawer}
      </div>
    );
  }

  if (path === '/academy') {
    return (
      <div className="min-h-screen flex flex-col bg-[var(--bg)]">
        <Header company={session.company} onLogout={signOut} nav={nav} />
        {maintenance}
        <main className="flex-1 w-full mx-auto max-w-6xl px-4 sm:px-6 py-8 lg:border-x lg:border-[var(--border)]">
          <AcademyPage
            onStartScan={() => {
              setStep('connect');
              go('/');
            }}
            onStartDemo={() => {
              go('/');
              startDemoScan();
            }}
            onOpenFaq={(hash = '') => go(`/faq${hash}`)}
            shopEnabled={shopEnabled}
            onOpenShop={() => go('/shop')}
          />
        </main>
        {footer}
        {cartDrawer}
      </div>
    );
  }

  if (path === '/faq') {
    return (
      <div className="min-h-screen flex flex-col bg-[var(--bg)]">
        <Header company={session.company} onLogout={signOut} nav={nav} />
        {maintenance}
        <main className="flex-1 w-full mx-auto max-w-6xl px-4 sm:px-6 py-8 lg:border-x lg:border-[var(--border)]">
          <FaqPage
            onStartScan={() => {
              setStep('connect');
              go('/');
            }}
            onStartDemo={() => {
              go('/');
              startDemoScan();
            }}
            shopEnabled={shopEnabled}
            onOpenShop={() => go('/shop')}
          />
        </main>
        {footer}
        {cartDrawer}
      </div>
    );
  }

  if (path === '/shop') {
    return (
      <div className="min-h-screen flex flex-col bg-[var(--bg)]">
        <Header company={session.company} onLogout={signOut} nav={nav} />
        {maintenance}
        <main className="flex-1 w-full mx-auto max-w-6xl px-4 sm:px-6 py-8 lg:border-x lg:border-[var(--border)]">
          {shopEnabled ? (
            <ShopPage
              products={products}
              loading={productsLoading}
              error={productsError}
              session={session}
              shopConfig={shopConfig}
              currency={shopCurrency}
              onCurrencyChange={handleCurrencyChange}
              onAddToCart={(product, qty) => cart.addItem(product, qty)}
              onOpenCart={() => setCartOpen(true)}
              cartCount={cart.totalCount}
              lastOrder={lastOrder}
            />
          ) : (
            <Card className="p-8 text-center max-w-xl mx-auto space-y-4">
              <div className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-[8px] bg-[var(--surface-2)] text-[var(--text-2)]">
                <Icon name="bag" size={20} />
              </div>
              <div className="space-y-1.5">
                <h1 className="text-lg font-semibold text-[var(--text)]">{t('shop.unavailable')}</h1>
                <p className="text-sm text-[var(--text-2)]">{t('shop.unavailableHint')}</p>
              </div>
              <div>
                <button type="button" className="btn-base btn-ink" onClick={() => go('/')}>
                  <span>{t('nav.scanner')}</span>
                  <Icon name="arrowRight" size={15} />
                </button>
              </div>
            </Card>
          )}
        </main>
        {footer}
        {cartDrawer}
      </div>
    );
  }

  if (path === '/account') {
    return (
      <div className="min-h-screen flex flex-col bg-[var(--bg)]">
        <Header company={session.company} onLogout={signOut} nav={nav} />
        {maintenance}
        <main className="flex-1 w-full mx-auto max-w-6xl px-4 sm:px-6 py-8 lg:border-x lg:border-[var(--border)]">
          <AccountPage
            session={session}
            onUser={onUser}
            onNavigate={go}
            onReorder={shopEnabled ? reorderItems : undefined}
            onOrdersChanged={() => reloadProducts()}
          />
        </main>
        {footer}
        {cartDrawer}
      </div>
    );
  }

  if (session.authRequired && !session.authenticated) {
    return (
      <div className="min-h-screen flex flex-col bg-[var(--bg)]">
        <Header company={session.company} nav={nav} />
        {maintenance}
        <main className="flex-1 w-full mx-auto max-w-6xl px-4 sm:px-6 py-10 flex items-center justify-center lg:border-x lg:border-[var(--border)]">
          <AuthGate
            accounts={session.accounts}
            onAuthenticated={() => getSession().then(setSession).catch(() => setSession({ ...session, authenticated: true }))}
          />
        </main>
        {footer}
      </div>
    );
  }

  const newScan = () => {
    scan.reset();
    setStep('prepare');
  };

  const currentIndex = STEPS.indexOf(step);

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg)]">
      <Header company={session.company} onLogout={signOut} nav={nav} />
      {maintenance}

      <div className="flex-1 w-full mx-auto max-w-6xl lg:border-x lg:border-[var(--border)]">
        {step === 'prepare' && (
          <section className="px-4 sm:px-8 pt-10 pb-8 sm:pt-14 sm:pb-10 border-b border-[var(--border)]">
            <div className="max-w-3xl space-y-5">
              <h1 className="text-4xl sm:text-5xl lg:text-[3.35rem] font-bold text-[var(--text)] leading-[1.04] tracking-[-0.035em]">
                {t('app.tagline')}
              </h1>
              <p className="text-base sm:text-lg text-[var(--text-2)] max-w-2xl leading-relaxed">
                {leadWithHowItWorks}
              </p>
              {shopEnabled && (
                <div className="flex flex-wrap items-center gap-1.5 text-sm sm:text-base text-[var(--text-2)]">
                  <span>{t('hero.shopPrompt')}</span>
                  <button
                    type="button"
                    onClick={() => go('/shop')}
                    className="font-semibold text-[var(--accent)] underline decoration-[color-mix(in_srgb,var(--accent)_45%,transparent)] underline-offset-4 hover:decoration-[var(--accent)] transition-colors inline-flex items-center gap-1"
                  >
                    <span>{t('hero.shopLink')}</span>
                    <Icon name="arrowRight" size={13} />
                  </button>
                </div>
              )}
              {manualEstimateEnabled && (
                <div className="flex flex-wrap items-center gap-1.5 text-sm sm:text-base text-[var(--text-2)]">
                  <span>{t('hero.noObdPrompt')}</span>
                  <button
                    type="button"
                    onClick={() => go('/estimate')}
                    className="font-semibold text-[var(--accent)] underline decoration-[color-mix(in_srgb,var(--accent)_45%,transparent)] underline-offset-4 hover:decoration-[var(--accent)] transition-colors inline-flex items-center gap-1"
                  >
                    <span>{t('hero.noObdLink')}</span>
                    <Icon name="arrowRight" size={13} />
                  </button>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button type="button" className="btn-base btn-ink" onClick={() => setStep('connect')}>
                  <span>{t('hero.startScan')}</span>
                  <Icon name="arrowRight" size={15} />
                </button>
                <button type="button" className="btn-base btn-secondary" onClick={startDemoScan}>
                  <span>{t('hero.tryDemo')}</span>
                  <Icon name="arrowRight" size={15} />
                </button>
                {manualEstimateEnabled && (
                  <button type="button" className="btn-base btn-secondary" onClick={() => go('/estimate')}>
                    <Icon name="calculator" size={15} />
                    <span>{t('prepare.noObdAction')}</span>
                  </button>
                )}
              </div>
            </div>
          </section>
        )}

        <div className="px-4 sm:px-8 py-6 sm:py-8 space-y-6">
          {/* Responsive Stepper */}
          <nav aria-label="Progress">
            <ol className="grid grid-cols-4 gap-2 sm:gap-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-1.5 sm:p-2">
              {STEPS.map((s, i) => {
                const state = i < currentIndex ? 'done' : i === currentIndex ? 'active' : 'todo';
                return (
                  <li
                    key={s}
                    data-state={state}
                    aria-current={state === 'active' ? 'step' : undefined}
                    className={`flex items-center justify-center sm:justify-start gap-2 rounded-[6px] px-2 py-2 sm:px-3 text-xs sm:text-sm font-semibold transition-colors ${
                      state === 'active'
                        ? 'bg-[var(--surface)] text-[var(--text)] border border-[var(--border)] shadow-xs'
                        : state === 'done'
                          ? 'text-[var(--good)]'
                          : 'text-[var(--text-3)]'
                    }`}
                  >
                    <span
                      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-xs mono ${
                        state === 'active'
                          ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                          : state === 'done'
                            ? 'bg-[var(--good-soft)] text-[var(--good)]'
                            : 'bg-[var(--surface)] text-[var(--text-3)] border border-[var(--border)]'
                      }`}
                    >
                      {state === 'done' ? <Icon name="check" size={13} /> : i + 1}
                    </span>
                    <span className="truncate hidden xs:inline sm:inline">{t(STEP_KEYS[s])}</span>
                  </li>
                );
              })}
            </ol>
          </nav>

          <main>
            {step === 'prepare' && (
              <PreparePanel
                compat={compat}
                profile={profile}
                onProfile={setProfile}
                capacity={capacity}
                onCapacity={setCapacity}
                onContinue={() => setStep('connect')}
                autoDetectEnabled={autoDetectEnabled}
                manualEstimateEnabled={manualEstimateEnabled}
                onOpenManualEstimate={() => go('/estimate')}
                shopEnabled={shopEnabled}
                onOpenShop={() => go('/shop')}
              />
            )}
            {step === 'connect' && (
              <ConnectPanel
                compat={compat}
                profile={profile}
                onProfile={(next) => {
                  setProfile(next === 'auto' && !autoDetectEnabled ? PROFILES[0].id : next);
                  setCapacity(null);
                }}
                capacity={capacity}
                onCapacity={setCapacity}
                autoDetectEnabled={autoDetectEnabled}
                manualEstimateEnabled={manualEstimateEnabled}
                onOpenManualEstimate={() => go('/estimate')}
                onConnected={onConnected}
                onBack={() => setStep('prepare')}
                onOpenFaq={() => go('/faq#troubleshooting')}
                shopEnabled={shopEnabled}
                onOpenShop={() => go('/shop')}
                products={products}
                currency={shopCurrency}
                shopConfig={shopConfig}
              />
            )}
            {step === 'scan' && scan.state && (
              <ScanPanel
                state={scan.state}
                focusLost={scan.focusLost}
                onStop={scan.stop}
                onRetry={() => {
                  scan.reset();
                  setStep('connect');
                }}
                onBack={() => {
                  scan.reset();
                  setStep('prepare');
                }}
                onOpenFaq={() => go('/faq#troubleshooting')}
              />
            )}
            {step === 'results' && scan.state && (
              <ResultsPanel report={scan.state.report} onNewScan={newScan} session={session} onNavigate={go} />
            )}
          </main>
        </div>

        {session.publicStats && (
          <AnimatedScanCounter
            value={session.publicStats.finishedScans}
            label={t('stats.finishedScansLabel')}
            locale={locale}
            topModels={session.publicStats.topModels}
          />
        )}
      </div>

      {footer}
      {cartDrawer}
      <CookieBanner />
    </div>
  );
}
