import { useMemo, useState } from 'react';
import { assess, type Verdict } from '../../shared/health';
import { formatNumber, type MessageKey } from '../../shared/i18n';
import { buildSections, formatFactorValue } from '../../shared/presentation';
import type { ScanReport } from '../../shared/report';
import { downloadReportPdf } from '../api';
import { usePreferences } from '../app/preferences';
import { CellChart } from '../components/CellChart';
import { Gauge } from '../components/Gauge';
import { Banner, Card, Icon, KvList } from '../components/ui';

const VERDICT_COLOR: Record<Verdict, string> = {
  excellent: 'var(--good)',
  good: 'var(--good)',
  fair: 'var(--watch)',
  poor: 'var(--bad)',
  check: 'var(--bad)',
  unknown: 'var(--text-3)',
};

export function ResultsPanel({ report, onNewScan }: { report: ScanReport; onNewScan(): void }) {
  const { t, locale } = usePreferences();
  // The report language follows the UI language at download time.
  const localized = useMemo(() => ({ ...report, meta: { ...report.meta, locale } }), [report, locale]);
  const health = useMemo(() => assess(localized), [localized]);
  const sections = useMemo(() => buildSections(localized, health, locale), [localized, health, locale]);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const download = async () => {
    setDownloading(true);
    setError(null);
    try {
      await downloadReportPdf(localized);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDownloading(false);
    }
  };

  const sohText = health.sohPct === null ? '—' : `${formatNumber(locale, health.sohPct, 1)}%`;

  return (
    <div className="stack">
      <section className="card">
        <div className="summary">
          <Gauge value={health.sohPct} label="SOH" color={VERDICT_COLOR[health.verdict]} text={sohText} />
          <div className="stack" style={{ gap: 6 }}>
            <span className="faint">{t('results.soh')}</span>
            <div className="verdict" style={{ color: VERDICT_COLOR[health.verdict] }}>
              {t(`verdict.${health.verdict}` as MessageKey)}
            </div>
            <p>{t(`verdict.${health.verdict}.desc` as MessageKey)}</p>
            {health.verdictReason && <p className="state-watch">{t(health.verdictReason)}</p>}
            {health.sohSource && <p className="faint">{t(`results.sohSource.${health.sohSource}` as MessageKey)}</p>}
            <div className="actions" style={{ justifyContent: 'flex-start', marginTop: 10 }}>
              <button type="button" className="btn btn-primary btn-lg" onClick={download} disabled={downloading}>
                <Icon name="download" size={18} /> {downloading ? t('results.downloading') : t('results.download')}
              </button>
              <button type="button" className="btn btn-lg" onClick={onNewScan}>
                <Icon name="refresh" size={18} /> {t('results.newScan')}
              </button>
            </div>
          </div>
        </div>
      </section>

      {error && (
        <Banner kind="bad" icon="alert">
          {t('results.downloadFailed', { message: error })}
        </Banner>
      )}
      {report.meta.experimental && (
        <Banner kind="info" icon="info">
          {t('results.experimental')}
        </Banner>
      )}

      {health.factors.length > 0 && (
        <Card title={t('results.factors')} icon="check">
          <div className="grid grid-3">
            {health.factors.map((factor) => (
              <div className="factor" key={factor.id}>
                <div className="row">
                  <strong>{t(`factor.${factor.id}` as MessageKey)}</strong>
                  <span className="spacer" />
                  <span className={`badge state-${factor.state}`}>{t(`factor.state.${factor.state}` as MessageKey)}</span>
                </div>
                <div className="value">{formatFactorValue(factor, locale)}</div>
                <span className="faint">{t(`factor.detail.${factor.id}` as MessageKey)}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="grid grid-2">
        <Card title={t('results.vehicle')} icon="car">
          <KvList rows={sections.vehicle} />
        </Card>
        <Card title={t('results.battery')} icon="battery">
          <KvList rows={sections.battery} />
        </Card>
      </div>

      {report.cellVoltages.length > 0 && (
        <Card title={t('results.cells')} icon="bolt" actions={<span className="faint">{t('results.cells.count', { count: health.cells?.count ?? 0 })}</span>}>
          <CellChart cells={report.cellVoltages} />
          <div style={{ marginTop: 12 }}>
            <KvList rows={sections.cellStats} />
          </div>
        </Card>
      )}

      <div className="grid grid-2">
        <Card title={t('results.charging')} icon="bolt">
          <KvList rows={sections.charging} />
        </Card>
        <div className="stack">
          {report.moduleTempsC.length > 0 && (
            <Card title={t('results.temps')} icon="sun">
              <div className="chips">
                {report.moduleTempsC.map((v, i) => (
                  <span key={i} className="chip">
                    #{i + 1} · {formatNumber(locale, v, 1)} °C
                  </span>
                ))}
              </div>
            </Card>
          )}
          <Card title={t('results.dtcs')} icon="alert">
            {report.dtcs.length === 0 ? (
              <p className="faint">{t('results.dtcs.none')}</p>
            ) : (
              <div className="chips">
                {report.dtcs.map((dtc) => (
                  <span key={`${dtc.code}-${dtc.status}`} className="chip">
                    <strong className="mono">{dtc.code}</strong> · {t(`dtc.${dtc.status}` as MessageKey)}
                  </span>
                ))}
              </div>
            )}
          </Card>
          {report.notes.length > 0 && (
            <Card title={t('results.notes')} icon="info">
              <ul className="faint" style={{ margin: 0, paddingLeft: 18 }}>
                {report.notes.map((note, i) => (
                  <li key={i}>{note}</li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
