import { useState } from 'react';
import type { MessageKey } from '../../shared/i18n';
import { usePreferences } from '../../client/app/preferences';
import { Banner, Card, Icon } from '../../client/components/ui';
import { adminApi } from '../api';
import { fmtDateTime, fmtNumber } from '../format';
import { useDebounced, useLoad } from '../hooks';
import { useAdminT, type AdminKey } from '../i18n';

const PAGE = 25;
const VERDICTS = ['excellent', 'good', 'fair', 'poor', 'check', 'unknown'];
const VERDICT_STATE: Record<string, string> = { excellent: 'good', good: 'good', fair: 'watch', poor: 'bad', check: 'bad', unknown: 'info' };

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
    <div className="stack">
      <div className="row">
        <h1 className="admin-h1">{t('reports.title')}</h1>
        <span className="spacer" />
        <a className="btn" href={adminApi.reportsCsvUrl({ q: query, verdict })} download>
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
        <div className="row filters">
          <input
            className="input"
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
            className="select"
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
          <span className="faint">{t('reports.total', { n: total })}</span>
        </div>
        {reports.data && reports.data.items.length === 0 && <p className="faint">{t('reports.none')}</p>}
        {reports.data && reports.data.items.length > 0 && (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('reports.date')}</th>
                  <th>{t('reports.vehicle')}</th>
                  <th>{t('reports.vin')}</th>
                  <th className="num">{t('reports.soh')}</th>
                  <th>{t('reports.verdict')}</th>
                  <th>{t('reports.code')}</th>
                  <th>{t('reports.adapter')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {reports.data.items.map((r) => (
                  <tr key={r.id}>
                    <td className="nowrap">{fmtDateTime(locale, r.scannedAt)}</td>
                    <td>
                      {[r.make, r.model].filter(Boolean).join(' ') || <span className="faint">{r.profile}</span>}
                      {r.year ? <span className="faint"> · {r.year}</span> : null}
                    </td>
                    <td className="mono">{r.vin ?? <span className="faint">{t('common.none')}</span>}</td>
                    <td className="num">{r.soh === null ? t('common.none') : `${fmtNumber(locale, r.soh, 1)} %`}</td>
                    <td>
                      <span className={`badge state-${VERDICT_STATE[r.verdict] ?? 'info'}`}>{appT(`verdict.${r.verdict}` as MessageKey)}</span>
                    </td>
                    <td>{r.codeLabel ?? <span className="faint">{t('common.none')}</span>}</td>
                    <td>{t(`transport.${r.transport}` as AdminKey)}</td>
                    <td className="actions-cell">
                      {r.stored && (
                        <a className="btn btn-sm" href={adminApi.reportPdfUrl(r.id)} download title={t('reports.pdf')}>
                          <Icon name="download" size={15} />
                          PDF
                        </a>
                      )}
                      <button
                        type="button"
                        className="btn btn-icon btn-sm btn-danger"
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
                        <Icon name="trash" size={15} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {total > PAGE && (
          <div className="row" style={{ marginTop: 12 }}>
            <button type="button" className="btn btn-sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
              {t('reports.prev')}
            </button>
            <span className="faint">
              {offset + 1}–{Math.min(offset + PAGE, total)} / {total}
            </span>
            <button type="button" className="btn btn-sm" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>
              {t('reports.next')}
            </button>
          </div>
        )}
      </Card>
    </div>
  );
}
