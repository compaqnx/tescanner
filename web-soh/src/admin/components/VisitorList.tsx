/**
 * Side panel listing individual visitors (one row = one visitor on one day),
 * opened from the dashboard's daily chart or the human / bot tiles.
 * Visitors are identified only by the anonymous daily key: no IP is stored.
 */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { TrafficFilter, VisitRow } from '../../server/store/visits';
import { usePreferences } from '../../client/app/preferences';
import { Icon } from '../../client/components/ui';
import { adminApi } from '../api';
import { countryName, fmtDate, fmtNumber } from '../format';
import { useAdminT } from '../i18n';

const PAGE = 100;

const CATEGORY_BADGE: Record<string, string> = {
  search: 'text-[var(--good)] border-[color-mix(in_srgb,var(--good)_35%,transparent)]',
  ai: 'text-[var(--accent)] border-[color-mix(in_srgb,var(--accent)_35%,transparent)]',
  social: 'text-[var(--accent)] border-[color-mix(in_srgb,var(--accent)_35%,transparent)]',
  paid: 'text-[var(--watch)] border-[color-mix(in_srgb,var(--watch)_35%,transparent)]',
  referral: 'text-[var(--text-2)] border-[var(--border)]',
  direct: 'text-[var(--text-3)] border-[var(--border)]',
  bot: 'text-[var(--watch)] border-[color-mix(in_srgb,var(--watch)_35%,transparent)]',
};

function seconds(total: number): string {
  if (total < 60) return `${total}s`;
  const m = Math.floor(total / 60);
  if (m < 60) return `${m}m ${total % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export interface VisitorListScope {
  /** A single day (YYYY-MM-DD), or the dashboard's whole period. */
  day?: string;
  days: number;
  traffic: TrafficFilter;
}

export function VisitorList({ scope, onClose }: { scope: VisitorListScope; onClose(): void }) {
  const t = useAdminT();
  const { locale } = usePreferences();
  const [traffic, setTraffic] = useState<TrafficFilter>(scope.traffic);
  const [items, setItems] = useState<VisitRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async (offset: number) => {
    setLoading(true);
    try {
      const res = await adminApi.visits({ day: scope.day, days: scope.day ? undefined : scope.days, traffic, limit: PAGE, offset });
      setItems((prev) => (offset === 0 ? res.items : [...prev, ...res.items]));
      setTotal(res.total);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [traffic, scope.day, scope.days]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const timeFmt = new Intl.DateTimeFormat(locale === 'ro' ? 'ro-RO' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
  const title = scope.day
    ? t('visits.titleDay', { date: fmtDate(locale, new Date(`${scope.day}T12:00:00Z`).getTime()) })
    : t('visits.titlePeriod', { n: scope.days });

  return createPortal(
    <div className="fixed inset-0 z-[90] flex" role="dialog" aria-modal="true" aria-label={title}>
      <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 ml-auto flex h-full w-full max-w-4xl flex-col bg-[var(--surface)] border-l border-[var(--border)] shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-[var(--text)]">{title}</h2>
            <p className="text-xs text-[var(--text-3)] mt-0.5">{t('visits.hint')}</p>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-0.5" role="group">
              {(
                [
                  ['all', t('dash.traffic.all')],
                  ['human', t('dash.traffic.human')],
                  ['bot', t('dash.traffic.bot')],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={traffic === mode}
                  onClick={() => setTraffic(mode)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap ${
                    traffic === mode ? 'bg-[var(--surface)] text-[var(--text)] shadow-sm' : 'text-[var(--text-2)] hover:text-[var(--text)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('visits.close')}
              className="inline-flex h-9 w-9 items-center justify-center rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)]"
            >
              <Icon name="close" size={18} />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto px-5 py-3">
          {error && <p className="text-sm text-[var(--bad)] py-2">{t('common.error', { message: error })}</p>}
          {!error && !loading && items.length === 0 && <p className="text-sm text-[var(--text-3)] py-6">{t('visits.empty')}</p>}
          {items.length > 0 && (
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-[var(--surface)]">
                <tr className="text-left text-[11px] uppercase tracking-wider text-[var(--text-3)] border-b border-[var(--border)]">
                  <th className="py-2 pr-3 font-semibold">{t('visits.when')}</th>
                  <th className="py-2 pr-3 font-semibold">{t('visits.who')}</th>
                  <th className="py-2 pr-3 font-semibold">{t('visits.source')}</th>
                  <th className="py-2 pr-3 font-semibold">{t('visits.device')}</th>
                  <th className="py-2 pr-3 font-semibold">{t('visits.location')}</th>
                  <th className="py-2 font-semibold text-right">{t('visits.activity')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {items.map((v) => {
                  const place = [v.city, v.region].filter(Boolean).join(', ');
                  const country = v.country ? countryName(locale, v.country, t('dash.unknownCountry')) : t('dash.unknownCountry');
                  return (
                    <tr key={`${v.day}:${v.visitorId}`} className="align-top">
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        <div className="mono tabular-nums text-[var(--text)]">
                          {timeFmt.format(v.firstAt)}–{timeFmt.format(v.lastAt)}
                        </div>
                        {!scope.day && <div className="text-xs text-[var(--text-3)]">{fmtDate(locale, v.firstAt)}</div>}
                      </td>
                      <td className="py-2.5 pr-3">
                        {v.isBot ? (
                          <>
                            <span className="inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold text-[var(--watch)] border-[color-mix(in_srgb,var(--watch)_35%,transparent)]">
                              {v.botLabel ?? t('dash.botKind.bot')}
                            </span>
                            <div className="text-xs text-[var(--text-3)] mt-1">{t(`dash.botKind.${v.botKind ?? 'bot'}` as const)}</div>
                          </>
                        ) : (
                          <>
                            <span className="inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold text-[var(--good)] border-[color-mix(in_srgb,var(--good)_35%,transparent)]">
                              {t('visits.human')}
                            </span>
                            <div className="text-xs text-[var(--text-3)] mt-1">{t(`visits.kind.${v.kind}` as const)}</div>
                          </>
                        )}
                        <div className="mono text-[10px] text-[var(--text-3)] mt-0.5" title={t('visits.idHint')}>
                          #{v.visitorId}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-[var(--text)] break-words">{v.source}</div>
                        <span
                          className={`inline-flex mt-1 rounded border px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide ${
                            CATEGORY_BADGE[v.sourceCategory] ?? CATEGORY_BADGE.direct
                          }`}
                        >
                          {t(`dash.sourceCat.${v.sourceCategory}` as const)}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap text-[var(--text-2)]">{t(`dash.device.${v.device}` as const)}</td>
                      <td className="py-2.5 pr-3">
                        <div className="text-[var(--text)]">{country}</div>
                        {place && <div className="text-xs text-[var(--text-3)]">{place}</div>}
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap text-xs text-[var(--text-2)] tabular-nums">
                        <div className="text-sm font-semibold text-[var(--text)]">{seconds(v.durationSec)}</div>
                        <div>{v.pageViews === 1 ? t('visits.page') : t('visits.pages', { n: v.pageViews })}</div>
                        {(v.scans > 0 || v.reports > 0) && (
                          <div className="text-[var(--accent)]">
                            {t('visits.scansReports', { scans: v.scans, reports: v.reports })}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] px-5 py-3 text-xs text-[var(--text-3)]">
          <span>{t('visits.count', { shown: fmtNumber(locale, items.length), total: fmtNumber(locale, total) })}</span>
          {items.length < total && (
            <button type="button" className="btn-base btn-secondary !min-h-[32px] !px-3 text-xs" disabled={loading} onClick={() => void load(items.length)}>
              {loading ? t('common.loading') : t('common.loadMore')}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
