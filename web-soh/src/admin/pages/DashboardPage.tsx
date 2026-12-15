import { useState } from 'react';
import type { MessageKey } from '../../shared/i18n';
import { usePreferences } from '../../client/app/preferences';
import { Banner, Card } from '../../client/components/ui';
import { adminApi, type Stats, type TrafficFilter } from '../api';
import { VisitorInsights } from '../components/VisitorInsights';
import { fmtBytes, fmtDuration, fmtNumber } from '../format';
import { useLoad } from '../hooks';
import { useAdminT } from '../i18n';

const PERIODS = [7, 30, 90, 365];
const VERDICTS = ['excellent', 'good', 'fair', 'poor', 'check', 'unknown'] as const;
const VERDICT_FILL: Record<string, string> = {
  excellent: 'bg-[var(--good)]',
  good: 'bg-[var(--good)]',
  fair: 'bg-[var(--watch)]',
  poor: 'bg-[var(--bad)]',
  check: 'bg-[var(--bad)]',
  unknown: 'bg-[var(--info)]',
};

export function DashboardPage() {
  const t = useAdminT();
  const { locale, t: appT } = usePreferences();
  const [days, setDays] = useState(30);
  const [traffic, setTraffic] = useState<TrafficFilter>('all');
  const stats = useLoad(() => adminApi.stats(days, traffic), [days, traffic]);
  const system = useLoad(() => adminApi.system(), []);
  const s = stats.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-[var(--text)]">{t('nav.dashboard')}</h1>
        <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-0.5" role="group" aria-label={t('dash.period')}>
          {PERIODS.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={days === d}
              onClick={() => setDays(d)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${
                days === d ? 'bg-[var(--surface)] text-[var(--text)] shadow-sm' : 'text-[var(--text-2)] hover:text-[var(--text)]'
              }`}
            >
              {t('common.days', { n: d })}
            </button>
          ))}
        </div>
      </div>

      {stats.error && (
        <Banner kind="bad" icon="alert">
          {t('common.error', { message: stats.error })}
        </Banner>
      )}

      {s && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
            <Tile label={t('dash.reports')} value={fmtNumber(locale, s.totals.reports)} />
            <Tile label={t('dash.scans')} value={fmtNumber(locale, s.totals.scans)} />
            <Tile label={t('dash.scanFailures')} value={fmtNumber(locale, s.totals.scanFailures)} tone={s.totals.scanFailures > 0 ? 'watch' : undefined} />
            <Tile label={t('dash.logins')} value={fmtNumber(locale, s.totals.logins)} />
            <Tile label={t('dash.failedLogins')} value={fmtNumber(locale, s.totals.failedLogins)} tone={s.totals.failedLogins > 10 ? 'bad' : undefined} />
            <Tile label={t('dash.activeCodes')} value={fmtNumber(locale, s.activeCodes)} />
            <Tile
              label={t('dash.visitors')}
              value={fmtNumber(locale, s.visits.totals.visitors)}
              hint={`${fmtNumber(locale, s.visits.breakdown.humanVisitors)} ${t('dash.humanShort')} · ${fmtNumber(locale, s.visits.breakdown.botVisitors)} ${t('dash.botShort')}`}
            />
            <Tile label={t('dash.visitorsScanned')} value={fmtNumber(locale, s.visits.totals.scanned)} />
            {s.accountsEnabled && <Tile label={t('dash.users')} value={fmtNumber(locale, s.users.total)} />}
            {s.accountsEnabled && <Tile label={t('dash.newUsers')} value={fmtNumber(locale, s.users.created)} />}
            <Tile label={t('dash.avgSoh')} value={s.avgSoh === null ? t('common.none') : `${fmtNumber(locale, s.avgSoh, 1)} %`} />
            <Tile label={t('dash.errors')} value={fmtNumber(locale, s.totals.errors)} tone={s.totals.errors > 0 ? 'bad' : undefined} />
          </div>

          <Card title={t('dash.activity')} icon="chart">
            <ActivityChart perDay={s.perDay} />
          </Card>

          <VisitorInsights
            visits={s.visits}
            traffic={traffic}
            onTrafficChange={setTraffic}
            days={days}
            mapApiKey={s.mapApiKey}
            mapTileUrl={s.mapTileUrl}
          />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card title={t('dash.verdicts')} icon="battery">
              {Object.keys(s.verdicts).length === 0 ? (
                <p className="text-sm text-[var(--text-3)]">{t('dash.noData')}</p>
              ) : (
                <div className="space-y-3">
                  {VERDICTS.filter((v) => s.verdicts[v]).map((v) => {
                    const max = Math.max(...Object.values(s.verdicts));
                    return (
                      <div key={v} className="grid grid-cols-[120px_1fr_42px] items-center gap-3 text-sm">
                        <span className="text-[var(--text-2)] truncate">{appT(`verdict.${v}` as MessageKey)}</span>
                        <div className="h-2.5 rounded-full bg-[var(--surface-2)] overflow-hidden">
                          <div className={`h-full rounded-full ${VERDICT_FILL[v]}`} style={{ width: `${(s.verdicts[v]! / max) * 100}%` }} />
                        </div>
                        <strong className="text-right mono text-[var(--text)]">{s.verdicts[v]}</strong>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>

            <Card title={t('dash.topModels')} icon="car">
              {s.topModels.length === 0 ? (
                <p className="text-sm text-[var(--text-3)]">{t('dash.noData')}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--border)] text-left text-xs uppercase tracking-wider text-[var(--text-3)]">
                        <th className="py-2 pr-3 font-semibold">{t('dash.model')}</th>
                        <th className="py-2 px-3 text-right font-semibold">{t('dash.count')}</th>
                        <th className="py-2 pl-3 text-right font-semibold">{t('dash.avgSoh')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {s.topModels.map((m) => (
                        <tr key={`${m.make}-${m.model}`}>
                          <td className="py-2.5 pr-3 text-[var(--text)]">{`${m.make} ${m.model}`.trim() || t('common.none')}</td>
                          <td className="py-2.5 px-3 text-right mono text-[var(--text)]">{m.count}</td>
                          <td className="py-2.5 pl-3 text-right mono text-[var(--text)]">
                            {m.avgSoh === null ? t('common.none') : `${fmtNumber(locale, m.avgSoh, 1)} %`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            <Card title={t('dash.byCode')} icon="key">
              {s.byCode.length === 0 ? (
                <p className="text-sm text-[var(--text-3)]">{t('dash.noData')}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--border)] text-left text-xs uppercase tracking-wider text-[var(--text-3)]">
                        <th className="py-2 pr-3 font-semibold">{t('dash.code')}</th>
                        <th className="py-2 px-3 text-right font-semibold">{t('dash.signins')}</th>
                        <th className="py-2 pl-3 text-right font-semibold">{t('dash.reports')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {s.byCode.map((c) => (
                        <tr key={c.label}>
                          <td className="py-2.5 pr-3 font-medium text-[var(--text)]">{c.label}</td>
                          <td className="py-2.5 px-3 text-right mono text-[var(--text)]">{c.logins}</td>
                          <td className="py-2.5 pl-3 text-right mono text-[var(--text)]">{c.reports}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            <Card title={t('dash.system')} icon="monitor">
              {system.data && (
                <dl className="divide-y divide-[var(--border)] text-sm">
                  <div className="flex justify-between py-2">
                    <dt className="text-[var(--text-2)]">{t('dash.version')}</dt>
                    <dd className="mono font-semibold text-[var(--text)]">{system.data.version}</dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-[var(--text-2)]">{t('dash.uptime')}</dt>
                    <dd className="mono font-semibold text-[var(--text)]">{fmtDuration(system.data.uptimeSeconds)}</dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-[var(--text-2)]">{t('dash.memory')}</dt>
                    <dd className="mono font-semibold text-[var(--text)]">
                      {system.data.memoryMb} MB (heap {system.data.heapMb} MB)
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-[var(--text-2)]">{t('dash.database')}</dt>
                    <dd className="mono font-semibold text-[var(--text)]">{fmtBytes(system.data.databaseBytes)}</dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-[var(--text-2)]">{t('dash.allTime')}</dt>
                    <dd className="mono font-semibold text-[var(--text)]">{fmtNumber(locale, s.allTime.reports)}</dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-[var(--text-2)]">{t('dash.node')}</dt>
                    <dd className="mono font-semibold text-[var(--text)]">{system.data.node}</dd>
                  </div>
                </dl>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function Tile({ label, value, tone, hint }: { label: string; value: string; tone?: 'watch' | 'bad'; hint?: string }) {
  const valueColor = tone === 'watch' ? 'text-[var(--watch)]' : tone === 'bad' ? 'text-[var(--bad)]' : 'text-[var(--text)]';
  return (
    <div className="surface-card p-4">
      <div className="text-xs font-medium text-[var(--text-2)] truncate">{label}</div>
      <div className={`mt-1.5 text-2xl font-bold mono ${valueColor}`}>{value}</div>
      {hint && <div className="mt-1 text-[11px] text-[var(--text-3)] truncate tabular-nums">{hint}</div>}
    </div>
  );
}

function ActivityChart({ perDay }: { perDay: Stats['perDay'] }) {
  const t = useAdminT();
  const { locale } = usePreferences();
  const max = Math.max(1, ...perDay.map((d) => Math.max(d.reports, d.scans, d.failures)));
  const width = 760;
  const height = 180;
  const slot = width / Math.max(1, perDay.length);
  const bar = Math.max(1.5, Math.min(10, slot / 3.6));
  const y = (v: number) => height - (v / max) * (height - 14);
  const label = (date: string) =>
    new Intl.DateTimeFormat(locale === 'ro' ? 'ro-RO' : 'en-GB', { day: 'numeric', month: 'short' }).format(new Date(`${date}T12:00:00Z`));
  const every = Math.max(1, Math.ceil(perDay.length / 8));

  return (
    <div className="space-y-3">
      <div className="w-full overflow-x-auto">
        <svg className="block w-full min-w-[480px] h-auto" viewBox={`0 0 ${width} ${height + 24}`} role="img" aria-label={t('dash.activity')}>
          {[0.25, 0.5, 0.75, 1].map((f) => (
            <line key={f} x1={0} x2={width} y1={y(max * f)} y2={y(max * f)} stroke="var(--border)" strokeDasharray="3 4" />
          ))}
          {perDay.map((d, i) => {
            const x = i * slot + slot / 2;
            return (
              <g key={d.date}>
                <title>{`${label(d.date)} — ${t('dash.legend.reports')}: ${d.reports}, ${t('dash.legend.scans')}: ${d.scans}, ${t('dash.legend.failures')}: ${d.failures}`}</title>
                <rect x={x - bar * 1.5} y={y(d.reports)} width={bar} height={height - y(d.reports)} fill="var(--accent)" rx={1.5} />
                <rect x={x - bar * 0.5} y={y(d.scans)} width={bar} height={height - y(d.scans)} fill="var(--good)" rx={1.5} />
                <rect x={x + bar * 0.5} y={y(d.failures)} width={bar} height={height - y(d.failures)} fill="var(--bad)" rx={1.5} />
                <rect x={i * slot} y={0} width={slot} height={height} fill="transparent" />
                {i % every === 0 && (
                  <text x={x} y={height + 16} textAnchor="middle" className="mono" style={{ fill: 'var(--text-3)', fontSize: 11 }}>
                    {label(d.date)}
                  </text>
                )}
              </g>
            );
          })}
          <text x={2} y={11} className="mono" style={{ fill: 'var(--text-3)', fontSize: 11 }}>
            {max}
          </text>
        </svg>
      </div>
      <div className="flex flex-wrap gap-5 text-xs text-[var(--text-2)]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-[var(--accent)]" /> {t('dash.legend.reports')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-[var(--good)]" /> {t('dash.legend.scans')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-[var(--bad)]" /> {t('dash.legend.failures')}
        </span>
      </div>
    </div>
  );
}
