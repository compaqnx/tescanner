import { useEffect, useRef, useState } from 'react';
import type { MessageKey } from '../../shared/i18n';
import { getProfileInfo, PROFILES, type ProfileId } from '../../shared/profiles';
import { usePreferences } from '../app/preferences';
import { HardwareGuide } from '../components/HardwareGuide';
import { Banner, Card, Icon, StatusText } from '../components/ui';
import { VehicleBrandLogo } from '../components/VehicleBrandLogo';

export interface Compat {
  secure: boolean;
  bluetooth: boolean;
  serial: boolean;
  wakeLock: boolean;
  ios: boolean;
}

export function detectCompat(): Compat {
  const ua = navigator.userAgent;
  return {
    secure: window.isSecureContext,
    bluetooth: 'bluetooth' in navigator,
    serial: 'serial' in navigator,
    wakeLock: 'wakeLock' in navigator,
    ios: /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1),
  };
}

const STATUS_TONE = { verified: 'good', community: 'info', experimental: 'watch' } as const;

interface Props {
  compat: Compat;
  profile: ProfileId | 'auto';
  onProfile(profile: ProfileId | 'auto'): void;
  capacity: number | null;
  onCapacity(capacity: number | null): void;
  onContinue(): void;
  autoDetectEnabled?: boolean;
  manualEstimateEnabled?: boolean;
  onOpenManualEstimate?(): void;
  shopEnabled?: boolean;
  onOpenShop?(): void;
}

export function PreparePanel({
  compat,
  profile,
  onProfile,
  capacity,
  onCapacity,
  onContinue,
  autoDetectEnabled = true,
  manualEstimateEnabled = true,
  onOpenManualEstimate,
  shopEnabled = true,
  onOpenShop,
}: Props) {
  const { t, locale } = usePreferences();
  const info = profile === 'auto' ? undefined : getProfileInfo(profile);
  const usable = compat.secure && (compat.bluetooth || compat.serial);
  const detailsRef = useRef<HTMLDivElement | null>(null);
  const continueRef = useRef<HTMLDivElement | null>(null);

  // Collapsed by default on mobile or squeezed desktop windows (< 1024px) unless incompatible; expanded on desktop.
  const [checklistOpen, setChecklistOpen] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : !window.matchMedia('(max-width: 1023px)').matches,
  );
  const [compatOpen, setCompatOpen] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : !window.matchMedia('(max-width: 1023px)').matches || !usable,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 1023px)');
    const onChange = (event: MediaQueryListEvent) => {
      setChecklistOpen(!event.matches);
      setCompatOpen(!event.matches || !usable);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [usable]);

  // After a vehicle is picked, bring its details and the Continue button into view.
  const choose = (next: ProfileId | 'auto') => {
    onProfile(next);
    onCapacity(null);
    requestAnimationFrame(() => requestAnimationFrame(() => revealSelection(detailsRef.current, continueRef.current)));
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left column: Pre-scan checklist + Browser readiness */}
      <div className="lg:col-span-5 space-y-6">
        <Card
          title={t('prepare.title')}
          subtitle={checklistOpen ? t('prepare.checklist') : t('prepare.checklist.collapsedHint')}
          icon="car"
          collapsed={!checklistOpen}
          actions={
            <button
              type="button"
              aria-expanded={checklistOpen}
              aria-controls="prepare-checklist-body"
              aria-label={t('prepare.checklist.toggleLabel')}
              onClick={() => setChecklistOpen((v) => !v)}
              className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 text-xs font-semibold text-[var(--text)] hover:border-[var(--border-strong)] transition-colors"
            >
              <span>{t(checklistOpen ? 'common.hide' : 'common.show')}</span>
              <Icon name="chevronDown" size={14} className={`transition-transform duration-150 ${checklistOpen ? 'rotate-180' : ''}`} />
            </button>
          }
        >
          <div id="prepare-checklist-body">
            <ol className="space-y-3.5">
              {(['prepare.item1', 'prepare.item2', 'prepare.item3', 'prepare.item4'] as MessageKey[]).map((key, i) => (
                <li key={key} className="flex items-start gap-3 text-sm text-[var(--text-2)] leading-relaxed">
                  <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] border border-[var(--border)] text-xs font-bold mono text-[var(--text)]">
                    {i + 1}
                  </span>
                  <span>{t(key)}</span>
                </li>
              ))}
            </ol>

            <Banner kind="info" icon="eye" title={t('focus.title')} className="mt-5">
              {t('focus.body')}
            </Banner>
          </div>
        </Card>

        <div className={usable ? 'hidden lg:block' : ''}>
          <Card
            title={t('compat.title')}
            subtitle={!compatOpen ? t(usable ? 'compat.verdictReady' : 'compat.verdictIssue') : undefined}
            icon="globe"
            collapsed={!compatOpen}
            actions={
              <div className="flex items-center gap-2">
                {!compatOpen && (
                  <span
                    data-testid="compat-verdict-icon"
                    data-verdict={usable ? 'ready' : 'issue'}
                    title={t(usable ? 'compat.verdictReady' : 'compat.verdictIssue')}
                    className={`inline-flex h-8 w-8 items-center justify-center rounded-[6px] border ${
                      usable
                        ? 'border-[color-mix(in_srgb,var(--good)_35%,transparent)] bg-[var(--good-soft)] text-[var(--good)]'
                        : 'border-[color-mix(in_srgb,var(--bad)_35%,transparent)] bg-[var(--bad-soft)] text-[var(--bad)]'
                    }`}
                  >
                    <Icon name={usable ? 'check' : 'alert'} size={15} />
                    <span className="sr-only">{t(usable ? 'compat.verdictReady' : 'compat.verdictIssue')}</span>
                  </span>
                )}
                <button
                  type="button"
                  aria-expanded={compatOpen}
                  aria-controls="prepare-compat-body"
                  aria-label={t('compat.toggleLabel')}
                  onClick={() => setCompatOpen((v) => !v)}
                  className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 text-xs font-semibold text-[var(--text)] hover:border-[var(--border-strong)] transition-colors"
                >
                  <span>{t(compatOpen ? 'common.hide' : 'common.show')}</span>
                  <Icon name="chevronDown" size={14} className={`transition-transform duration-150 ${compatOpen ? 'rotate-180' : ''}`} />
                </button>
              </div>
            }
          >
            <div id="prepare-compat-body">
              <ul className="divide-y divide-[var(--border)]">
                {(
                  [
                    ['compat.secure', compat.secure],
                    ['compat.bluetooth', compat.bluetooth],
                    ['compat.serial', compat.serial],
                    ['compat.wakeLock', compat.wakeLock],
                  ] as Array<[MessageKey, boolean]>
                ).map(([key, ok]) => (
                  <li key={key} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0 text-sm">
                    <span className={ok ? 'text-[var(--text)]' : 'text-[var(--text-3)]'}>{t(key)}</span>
                    <StatusText tone={ok ? 'good' : 'unknown'}>{t(ok ? 'common.yes' : 'common.no')}</StatusText>
                  </li>
                ))}
              </ul>

              {!usable && (
                <Banner kind="warn" icon="alert" className="mt-4">
                  {compat.ios ? t('compat.ios') : t('compat.unsupported')}
                </Banner>
              )}
            </div>
          </Card>
        </div>

        <div className="hidden lg:block space-y-6">
          {manualEstimateEnabled && onOpenManualEstimate && (
            <Card title={t('prepare.noObdTitle')} icon="calculator" className="bg-[var(--surface-2)]">
              <div className="space-y-3">
                <p className="text-xs sm:text-sm text-[var(--text-2)] leading-relaxed">{t('prepare.noObdBody')}</p>
                <button
                  type="button"
                  onClick={onOpenManualEstimate}
                  className="btn-base btn-secondary w-full sm:w-auto !min-h-[40px] text-xs"
                >
                  <Icon name="calculator" size={14} />
                  <span>{t('prepare.noObdAction')}</span>
                  <Icon name="arrowRight" size={13} />
                </button>
              </div>
            </Card>
          )}

          <HardwareGuide mode="compact" shopEnabled={shopEnabled} onOpenShop={onOpenShop} />
        </div>
      </div>

      {/* Right column: Vehicle profile & pack configuration */}
      <div className="lg:col-span-7 space-y-6">
        <Card title={t('prepare.vehicle')} icon="battery">
          <div className="space-y-5">
            <div>
              <label htmlFor="profile" className="block text-sm font-medium text-[var(--text-2)] mb-2">
                {t('prepare.vehicle')}
              </label>
              <select
                id="profile"
                className="input-control"
                value={profile}
                onChange={(event) => choose(event.target.value as ProfileId | 'auto')}
              >
                {autoDetectEnabled && <option value="auto">{t('prepare.vehicle.auto')}</option>}
                {PROFILES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.make === 'Any' ? p.name : `${p.make} — ${p.name}`}
                  </option>
                ))}
              </select>
              {!autoDetectEnabled && (
                <p className="mt-1.5 text-xs text-[var(--text-3)]">{t('prepare.vehicle.manualHint')}</p>
              )}
            </div>

            {/* Quick interactive vehicle cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {autoDetectEnabled && (
                <button
                  type="button"
                  onClick={() => choose('auto')}
                  className={`flex items-start gap-3 text-left rounded-[6px] border p-3.5 transition-colors ${
                    profile === 'auto'
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border)] bg-[var(--surface-2)] hover:border-[var(--text-3)]'
                  }`}
                >
                  <VehicleBrandLogo id="auto" active={profile === 'auto'} />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-[var(--text)] truncate">{t('prepare.vehicle.auto')}</div>
                    <div className="text-xs text-[var(--text-2)] mt-0.5 truncate">Hyundai · Kia · Nissan · OBD-II</div>
                  </div>
                </button>
              )}

              {PROFILES.map((p) => {
                const selected = profile === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => choose(p.id)}
                    className={`flex items-start gap-3 text-left rounded-[6px] border p-3.5 transition-colors ${
                      selected
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                        : 'border-[var(--border)] bg-[var(--surface-2)] hover:border-[var(--text-3)]'
                    }`}
                  >
                    <VehicleBrandLogo id={p.id} active={selected} />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-[var(--text)] truncate">
                        {p.make === 'Any' ? p.name : p.make}
                      </div>
                      <div className="text-xs text-[var(--text-2)] mt-0.5 truncate">
                        {p.name}
                        {p.years ? ` · ${p.years}` : ''}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {info && (
              <div ref={detailsRef} className="surface-inset p-4 space-y-3 scroll-mt-24">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <VehicleBrandLogo id={info.id} size="sm" />
                    <div className="text-sm font-semibold text-[var(--text)] min-w-0">
                      {info.make === 'Any' ? info.name : `${info.make} — ${info.name}`}
                      {info.years && <span className="font-normal text-[var(--text-2)]"> · {info.years}</span>}
                    </div>
                  </div>
                  <StatusText tone={STATUS_TONE[info.status]}>
                    {t(`prepare.supportStatus.${info.status}` as MessageKey)}
                  </StatusText>
                </div>

                <div>
                  <div className="text-xs font-medium text-[var(--text-3)] mb-2">{t('prepare.coverage')}</div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1.5">
                    {info.coverage.map((key) => (
                      <div key={key} className="flex items-center gap-1.5 text-xs text-[var(--text)]">
                        <span className="text-[var(--good)]">
                          <Icon name="check" size={13} />
                        </span>
                        <span>{t(`coverage.${key}` as MessageKey)}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {info.note && <p className="text-xs text-[var(--text-2)] leading-relaxed">{info.note}</p>}
              </div>
            )}

            {info && info.capacitiesKwh.length > 0 && (
              <div className="space-y-1.5">
                <label htmlFor="capacity" className="block text-sm font-medium text-[var(--text-2)]">
                  {t('prepare.capacity')}
                </label>
                <select
                  id="capacity"
                  className="input-control"
                  value={capacity ?? ''}
                  onChange={(event) => onCapacity(event.target.value ? Number(event.target.value) : null)}
                >
                  <option value="">{t('prepare.capacity.auto')}</option>
                  {info.capacitiesKwh.map((kwh) => (
                    <option key={kwh} value={kwh}>
                      {kwh.toLocaleString(locale)} kWh
                    </option>
                  ))}
                </select>
                <p className="text-xs text-[var(--text-3)]">{t('prepare.capacity.hint')}</p>
              </div>
            )}
          </div>
        </Card>

        <div ref={continueRef} className="flex justify-end">
          <button type="button" className="btn-base btn-primary !min-h-[46px] !px-6 text-base w-full sm:w-auto" onClick={onContinue}>
            {t('common.continue')}
            <Icon name="play" size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}

/** Header height plus breathing room, so scrolled content is not hidden under the sticky header. */
const TOP_OFFSET = 88;
const BOTTOM_GAP = 24;

/**
 * Scrolls so the vehicle details (when shown) and the Continue button are both
 * visible above any fixed bottom bar: aligns Continue to the bottom of the screen when everything fits,
 * otherwise puts the top of the details under the header. Does nothing when
 * both are already on screen.
 */
function revealSelection(details: HTMLElement | null, cta: HTMLElement | null): void {
  if (!cta) return;
  // Fixed bars at the bottom (the cookie notice) cover part of the screen.
  const covered = Math.max(
    0,
    ...[...document.querySelectorAll<HTMLElement>('[data-bottom-overlay]')].map((el) => window.innerHeight - el.getBoundingClientRect().top),
  );
  const viewport = window.innerHeight - covered;
  const ctaRect = cta.getBoundingClientRect();
  const top = details ? details.getBoundingClientRect().top : ctaRect.top;
  if (top >= TOP_OFFSET && ctaRect.bottom <= viewport - BOTTOM_GAP) return;
  const fits = ctaRect.bottom - top <= viewport - TOP_OFFSET - BOTTOM_GAP;
  const delta = fits ? ctaRect.bottom - (viewport - BOTTOM_GAP) : top - TOP_OFFSET;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  window.scrollBy({ top: delta, behavior: reduce ? 'auto' : 'smooth' });
}
