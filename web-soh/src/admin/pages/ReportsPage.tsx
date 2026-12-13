import { useState } from 'react';
import type { MessageKey } from '../../shared/i18n';
import { usePreferences } from '../../client/app/preferences';
import { Banner, Card, Icon, StatusText } from '../../client/components/ui';
import { adminApi } from '../api';
import { fmtDateTime, fmtNumber } from '../format';
import { useDebounced, useLoad } from '../hooks';
import { useAdminT, type AdminKey } from '../i18n';

const PAGE = 25;
const VERDICTS = ['excellent', 'good', 'fair', 'poor', 'check', 'unknown'];
const VERDICT_TONE: Record<string, 'good' | 'watch' | 'bad' | 'info'> = {
  excellent: 'good',
  good: 'good',
  fair: 'watch',
  poor: 'bad',
  check: 'bad',
  unknown: 'info',
};

export function ReportsPage() {
  const t = useAdminT();
  const { locale, t: appT } = usePreferences();
  const [q, setQ] = useState('');
  const [verdict, setVerdict] = useState('');
  const [offset, setOffset] = useState(0);
  const query = useDebounced(q);
  const reports = useLoad(() => adminApi.reports({ q: query, verdict, limit: PAGE, offset }), [query, verdict, offset]);
  const settings = useLoad(() => adminApi.settings(), []);
  const [error, setError] = useState<string | null>(null);
  const total = reports.data?.total ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-[var(--text)]">{t('reports.title')}</h1>
        <a className="btn-base btn-secondary" href={adminApi.reportsCsvUrl({ q: query, verdict })} download>
          <Icon name="download" size={16} />
          {t('reports.export')}
        </a>
      </div>

      {settings.data && (
        <Banner kind={settings.data.reportStorage === 'off' ? 'warn' : 'info'} icon="info">
          {t(`reports.storage.${settings.data.reportStorage}` as AdminKey)}
        </Banner>
      )}
      {(error || reports.error) && (
        <Banner kind="bad" icon="alert">
          {t('common.error', { message: error ?? reports.error ?? '' })}
        </Banner>
      )}

      <Card>
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <input
            className="input-control flex-1 min-w-[220px]"
            type="search"
            placeholder={t('reports.search')}
            aria-label={t('common.search')}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setOffset(0);
            }}
          />
          <select
            className="input-control w-auto min-w-[160px]"
            value={verdict}
            aria-label={t('reports.verdict')}
            onChange={(e) => {
              setVerdict(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">{t('common.all')}</option>
            {VERDICTS.map((v) => (
              <option key={v} value={v}>
                {appT(`verdict.${v}` as MessageKey)}
              </option>
            ))}
          </select>
          <span className="text-xs font-medium text-[var(--text-3)] whitespace-nowrap">{t('reports.total', { n: total })}</span>
        </div>

        {reports.data && reports.data.items.length === 0 && <p className="text-sm text-[var(--text-3)]">{t('reports.none')}</p>}

        {reports.data && reports.data.items.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-[var(--border)] text-left text-xs uppercase tracking-wider text-[var(--text-3)]">
                  <th className="py-2.5 pr-3 font-semibold">{t('reports.date')}</th>
                  <th className="py-2.5 px-3 font-semibold">{t('reports.vehicle')}</th>
                  <th className="py-2.5 px-3 font-semibold">{t('reports.vin')}</th>
                  <th className="py-2.5 px-3 text-right font-semibold">{t('reports.soh')}</th>
                  <th className="py-2.5 px-3 font-semibold">{t('reports.verdict')}</th>
                  <th className="py-2.5 px-3 font-semibold">{t('reports.code')}</th>
                  <th className="py-2.5 px-3 font-semibold">{t('reports.adapter')}</th>
                  <th className="py-2.5 pl-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {reports.data.items.map((r) => (
                  <tr key={r.id} className="hover:bg-[var(--surface-2)]">
                    <td className="py-3 pr-3 whitespace-nowrap text-[var(--text-2)]">{fmtDateTime(locale, r.scannedAt)}</td>
                    <td className="py-3 px-3 text-[var(--text)]">
                      {[r.make, r.model].filter(Boolean).join(' ') || <span className="text-[var(--text-3)]">{r.profile}</span>}
                      {r.year ? <span className="text-[var(--text-3)]"> · {r.year}</span> : null}
                    </td>
                    <td className="py-3 px-3 mono text-xs text-[var(--text)]">
                      {r.vin ?? <span className="text-[var(--text-3)]">{t('common.none')}</span>}
                    </td>
                    <td className="py-3 px-3 text-right mono font-semibold text-[var(--text)]">
                      {r.soh === null ? t('common.none') : `${fmtNumber(locale, r.soh, 1)} %`}
                    </td>
                    <td className="py-3 px-3">
                      <StatusText tone={VERDICT_TONE[r.verdict] ?? 'info'}>{appT(`verdict.${r.verdict}` as MessageKey)}</StatusText>
                    </td>
                    <td className="py-3 px-3 text-[var(--text-2)]">{r.codeLabel ?? <span className="text-[var(--text-3)]">{t('common.none')}</span>}</td>
                    <td className="py-3 px-3 text-[var(--text-2)]">{t(`transport.${r.transport}` as AdminKey)}</td>
                    <td className="py-3 pl-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {r.stored && (
                          <a className="btn-base btn-secondary !min-h-[32px] !px-2.5 text-xs" href={adminApi.reportPdfUrl(r.id)} download title={t('reports.pdf')}>
                            <Icon name="download" size={14} />
                            PDF
                          </a>
                        )}
                        <button
                          type="button"
                          className="btn-base btn-danger !min-h-[32px] !w-[32px] !p-0"
                          title={t('common.delete')}
                          aria-label={t('common.delete')}
                          onClick={() => {
                            if (!window.confirm(t('reports.confirmDelete'))) return;
                            adminApi
                              .deleteReport(r.id)
                              .then(reports.reload)
                              .catch((e: Error) => setError(e.message));
                          }}
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {total > PAGE && (
          <div className="flex items-center justify-between gap-3 mt-4 pt-4 border-t border-[var(--border)]">
            <button type="button" className="btn-base btn-secondary !min-h-[34px] !px-3 text-xs" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
              {t('reports.prev')}
            </button>
            <span className="text-xs mono text-[var(--text-3)]">
              {offset + 1}–{Math.min(offset + PAGE, total)} / {total}
            </span>
            <button type="button" className="btn-base btn-secondary !min-h-[34px] !px-3 text-xs" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>
              {t('reports.next')}
            </button>
          </div>
        )}
      </Card>
    </div>
  );
}
