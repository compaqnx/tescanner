import { useState } from 'react';
import type { MessageKey } from '../../shared/i18n';
import { usePreferences } from '../../client/app/preferences';
import { Banner, Card } from '../../client/components/ui';
import { adminApi, type Stats } from '../api';
import { fmtBytes, fmtDuration, fmtNumber } from '../format';
import { useLoad } from '../hooks';
import { useAdminT } from '../i18n';

const PERIODS = [7, 30, 90, 365];
const VERDICTS = ['excellent', 'good', 'fair', 'poor', 'check', 'unknown'] as const;
const VERDICT_STATE: Record<string, string> = { excellent: 'good', good: 'good', fair: 'watch', poor: 'bad', check: 'bad', unknown: 'info' };

export function DashboardPage() {
  const t = useAdminT();
  const { locale, t: appT } = usePreferences();
  const [days, setDays] = useState(30);
  const stats = useLoad(() => adminApi.stats(days), [days]);
  const system = useLoad(() => adminApi.system(), []);
  const s = stats.data;

  return (
    <div className="stack">
      <div className="row">
        <h1 className="admin-h1">{t('nav.dashboard')}</h1>
        <span className="spacer" />
        <div className="segmented" role="group" aria-label={t('dash.period')}>
          {PERIODS.map((d) => (
            <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>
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
          <div className="tiles">
            <Tile label={t('dash.reports')} value={fmtNumber(locale, s.totals.reports)} />
            <Tile label={t('dash.scans')} value={fmtNumber(locale, s.totals.scans)} />
            <Tile label={t('dash.scanFailures')} value={fmtNumber(locale, s.totals.scanFailures)} tone={s.totals.scanFailures > 0 ? 'watch' : undefined} />
            <Tile label={t('dash.logins')} value={fmtNumber(locale, s.totals.logins)} />
            <Tile label={t('dash.failedLogins')} value={fmtNumber(locale, s.totals.failedLogins)} tone={s.totals.failedLogins > 10 ? 'bad' : undefined} />
            <Tile label={t('dash.activeCodes')} value={fmtNumber(locale, s.activeCodes)} />
            <Tile label={t('dash.visitors')} value={fmtNumber(locale, s.visits.totals.visitors)} />
            <Tile label={t('dash.visitorsScanned')} value={fmtNumber(locale, s.visits.totals.scanned)} />
            {s.accountsEnabled && <Tile label={t('dash.users')} value={fmtNumber(locale, s.users.total)} />}
            {s.accountsEnabled && <Tile label={t('dash.newUsers')} value={fmtNumber(locale, s.users.created)} />}
            <Tile label={t('dash.avgSoh')} value={s.avgSoh === null ? t('common.none') : `${fmtNumber(locale, s.avgSoh, 1)} %`} />
            <Tile label={t('dash.errors')} value={fmtNumber(locale, s.totals.errors)} tone={s.totals.errors > 0 ? 'bad' : undefined} />
          </div>

          <Card title={t('dash.activity')} icon="chart">
            <ActivityChart perDay={s.perDay} />
          </Card>

          <Card
            title={t('dash.visits')}
            icon="eye"
            actions={
              <span className="faint">
                {s.visits.conversion.scanned === null
                  ? t('dash.noData')
                  : t('dash.conversion', { scanned: s.visits.conversion.scanned, reported: s.visits.conversion.reported ?? 0 })}
              </span>
            }
          >
            <p className="faint" style={{ marginTop: 0 }}>
              {t('dash.visitsHint')}
            </p>
            <VisitChart perDay={s.visits.perDay} />
          </Card>

          <div className="grid grid-2">
            <Card title={t('dash.verdicts')} icon="battery">
              {Object.keys(s.verdicts).length === 0 ? (
                <p className="faint">{t('dash.noData')}</p>
              ) : (
                <div className="hbars">
                  {VERDICTS.filter((v) => s.verdicts[v]).map((v) => {
                    const max = Math.max(...Object.values(s.verdicts));
                    return (
                      <div key={v} className="hbar">
                        <span>{appT(`verdict.${v}` as MessageKey)}</span>
                        <div className="hbar-track">
                          <div className={`hbar-fill fill-${VERDICT_STATE[v]}`} style={{ width: `${(s.verdicts[v]! / max) * 100}%` }} />
                        </div>
                        <strong>{s.verdicts[v]}</strong>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
            <Card title={t('dash.topModels')} icon="car">
              {s.topModels.length === 0 ? (
                <p className="faint">{t('dash.noData')}</p>
              ) : (
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t('dash.model')}</th>
                      <th className="num">{t('dash.count')}</th>
                      <th className="num">{t('dash.avgSoh')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.topModels.map((m) => (
                      <tr key={`${m.make}-${m.model}`}>
                        <td>{`${m.make} ${m.model}`.trim() || t('common.none')}</td>
                        <td className="num">{m.count}</td>
                        <td className="num">{m.avgSoh === null ? t('common.none') : `${fmtNumber(locale, m.avgSoh, 1)} %`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <Card title={t('dash.byCode')} icon="key">
              {s.byCode.length === 0 ? (
                <p className="faint">{t('dash.noData')}</p>
              ) : (
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t('dash.code')}</th>
                      <th className="num">{t('dash.signins')}</th>
                      <th className="num">{t('dash.reports')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.byCode.map((c) => (
                      <tr key={c.label}>
                        <td>{c.label}</td>
                        <td className="num">{c.logins}</td>
                        <td className="num">{c.reports}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <Card title={t('dash.system')} icon="monitor">
              {system.data && (
                <dl className="kv">
                  <dt>{t('dash.version')}</dt>
                  <dd className="mono">{system.data.version}</dd>
                  <dt>{t('dash.uptime')}</dt>
                  <dd>{fmtDuration(system.data.uptimeSeconds)}</dd>
                  <dt>{t('dash.memory')}</dt>
                  <dd>
                    {system.data.memoryMb} MB (heap {system.data.heapMb} MB)
                  </dd>
                  <dt>{t('dash.database')}</dt>
                  <dd>{fmtBytes(system.data.databaseBytes)}</dd>
                  <dt>{t('dash.allTime')}</dt>
                  <dd>{fmtNumber(locale, s.allTime.reports)}</dd>
                  <dt>{t('dash.node')}</dt>
                  <dd className="mono">{system.data.node}</dd>
                </dl>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function Tile({ label, value, tone }: { label: string; value: string; tone?: 'watch' | 'bad' }) {
  return (
    <div className={`tile${tone ? ` tile-${tone}` : ''}`}>
      <div className="label">{label}</div>
      <div className="value">{value}</div>
    </div>
  );
}

function ActivityChart({ perDay }: { perDay: Stats['perDay'] }) {
  const t = useAdminT();
  const { locale } = usePreferences();
  const max = Math.max(1, ...perDay.map((d) => Math.max(d.reports, d.scans, d.failures)));
  const width = 720;
  const height = 180;
  const slot = width / perDay.length;
  const bar = Math.max(1, Math.min(10, slot / 3.6));
  const y = (v: number) => height - (v / max) * (height - 12);
  const label = (date: string) =>
    new Intl.DateTimeFormat(locale === 'ro' ? 'ro-RO' : 'en-GB', { day: 'numeric', month: 'short' }).format(new Date(`${date}T12:00:00Z`));
  const every = Math.ceil(perDay.length / 8);

  return (
    <div className="chart">
      <svg viewBox={`0 0 ${width} ${height + 22}`} role="img" aria-label={t('dash.activity')}>
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line key={f} x1={0} x2={width} y1={y(max * f)} y2={y(max * f)} className="grid-line" />
        ))}
        {perDay.map((d, i) => {
          const x = i * slot + slot / 2;
          return (
            <g key={d.date}>
              <title>{`${label(d.date)} — ${t('dash.legend.reports')}: ${d.reports}, ${t('dash.legend.scans')}: ${d.scans}, ${t('dash.legend.failures')}: ${d.failures}`}</title>
              <rect x={x - bar * 1.5} y={y(d.reports)} width={bar} height={height - y(d.reports)} className="bar-reports" rx={1.5} />
              <rect x={x - bar * 0.5} y={y(d.scans)} width={bar} height={height - y(d.scans)} className="bar-scans" rx={1.5} />
              <rect x={x + bar * 0.5} y={y(d.failures)} width={bar} height={height - y(d.failures)} className="bar-failures" rx={1.5} />
              <rect x={i * slot} y={0} width={slot} height={height} fill="transparent" />
              {i % every === 0 && (
                <text x={x} y={height + 16} textAnchor="middle" className="axis">
                  {label(d.date)}
                </text>
              )}
            </g>
          );
        })}
        <text x={2} y={10} className="axis">
          {max}
        </text>
      </svg>
      <div className="legend">
        <span>
          <i className="sw bar-reports" /> {t('dash.legend.reports')}
        </span>
        <span>
          <i className="sw bar-scans" /> {t('dash.legend.scans')}
        </span>
        <span>
          <i className="sw bar-failures" /> {t('dash.legend.failures')}
        </span>
      </div>
    </div>
  );
}

/** Unique visitors per day, and how many of them completed a scan. */
function VisitChart({ perDay }: { perDay: Array<{ date: string; visitors: number; scanned: number }> }) {
  const t = useAdminT();
  const { locale } = usePreferences();
  const peak = Math.max(1, ...perDay.map((d) => d.visitors));
  return (
    <div className="chart" role="img" aria-label={t('dash.visits')}>
      {perDay.map((day) => (
        <div className="chart-col" key={day.date} title={`${day.date}: ${day.visitors} / ${day.scanned}`}>
          <div className="chart-stack">
            <span className="chart-bar" style={{ height: `${(day.visitors / peak) * 100}%`, background: 'var(--accent-2)' }} />
            <span className="chart-bar" style={{ height: `${(day.scanned / peak) * 100}%`, background: 'var(--accent)' }} />
          </div>
        </div>
      ))}
      <span className="sr-only">
        {perDay.map((day) => `${day.date}: ${fmtNumber(locale, day.visitors)}`).join(', ')}
      </span>
    </div>
  );
}
