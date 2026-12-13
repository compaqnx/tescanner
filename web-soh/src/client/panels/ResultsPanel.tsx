import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { assess, type Verdict } from '../../shared/health';
import { formatNumber, type MessageKey } from '../../shared/i18n';
import { buildSections, formatFactorValue } from '../../shared/presentation';
import { applyOperatorInput, type OperatorInput } from '../../shared/operator';
import { getProfileInfo } from '../../shared/profiles';
import type { ScanReport } from '../../shared/report';
import { checkVin } from '../../shared/vin';
import { downloadReportPdf, saveScan, type SessionInfo } from '../api';
import { usePreferences } from '../app/preferences';
import { CellChart } from '../components/CellChart';
import { Gauge } from '../components/Gauge';
import { Banner, Card, Icon, KvList } from '../components/ui';
import { VISITOR_LOCKED } from '../../shared/tiers';

const VERDICT_COLOR: Record<Verdict, string> = {
  excellent: 'var(--good)',
  good: 'var(--good)',
  fair: 'var(--watch)',
  poor: 'var(--bad)',
  check: 'var(--bad)',
  unknown: 'var(--text-3)',
};

export function ResultsPanel({
  report: scanned,
  onNewScan,
  session,
  onNavigate,
}: {
  report: ScanReport;
  onNewScan(): void;
  session: SessionInfo;
  onNavigate(path: string): void;
}) {
  const { t, locale } = usePreferences();
  // What the operator added (VIN, original capacity) on top of what the car reported.
  const [operator, setOperator] = useState<OperatorInput>({});
  const report = useMemo(() => applyOperatorInput(scanned, operator), [scanned, operator]);
  // The report language follows the UI language at download time.
  const localized = useMemo(() => ({ ...report, meta: { ...report.meta, locale } }), [report, locale]);
  const health = useMemo(() => assess(localized), [localized]);
  const sections = useMemo(() => buildSections(localized, health, locale), [localized, health, locale]);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Every real scan is kept in the history right away, and updated when the
  // operator completes it; the PDF download updates the same entry.
  const [saved, setSaved] = useState<'saving' | 'saved' | 'off' | 'failed' | null>(null);
  useEffect(() => {
    if (report.meta.adapter.transport === 'simulator') return;
    let current = true;
    setSaved('saving');
    saveScan(report)
      .then((result) => current && setSaved(result.stored ? 'saved' : 'off'))
      .catch(() => current && setSaved(can.store ? 'failed' : 'off'));
    return () => {
      current = false;
    };
  }, [report]);

  const can = session.entitlements;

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
              {can.pdf ? (
                <button type="button" className="btn btn-primary btn-lg" onClick={download} disabled={downloading}>
                  <Icon name="download" size={18} /> {downloading ? t('results.downloading') : t('results.download')}
                </button>
              ) : (
                <button type="button" className="btn btn-primary btn-lg" onClick={() => onNavigate('/account')}>
                  <Icon name="plus" size={18} /> {t('tier.createAccount')}
                </button>
              )}
              <button type="button" className="btn btn-lg" onClick={onNewScan}>
                <Icon name="refresh" size={18} /> {t('results.newScan')}
              </button>
            </div>
          </div>
        </div>
      </section>

      {session.tier === 'visitor' && session.accounts.enabled && (
        <Card title={t('tier.visitor.title')} icon="info">
          <p style={{ marginTop: 0 }}>{t('tier.visitor.body')}</p>
          <ul className="ticks">
            {VISITOR_LOCKED.map((item) => (
              <li key={item}>
                <Icon name="check" size={15} /> {t(`tier.locked.${item}` as MessageKey)}
              </li>
            ))}
          </ul>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" onClick={() => onNavigate('/account')}>
              {t('tier.createAccount')}
            </button>
            <button type="button" className="btn" onClick={() => onNavigate('/account')}>
              {t('tier.signIn')}
            </button>
          </div>
        </Card>
      )}
      {saved === 'failed' && (
        <Banner kind="warn" icon="alert">
          {t('results.saveFailed')}
        </Banner>
      )}
      {saved === 'saved' && <p className="faint" style={{ margin: 0 }}>{t('results.saved')}</p>}
      {error && (
        <Banner kind="bad" icon="alert">
          {t('results.downloadFailed', { message: error })}
        </Banner>
      )}
      {report.battery.charging === 'charging' && (
        <Banner kind="info" icon="bolt">
          {t('results.chargingNote')}
        </Banner>
      )}
      <CompleteReport scanned={scanned} needsCapacity={
          health.verdictReason === 'verdict.reason.noReference' ||
          (health.verdictReason === 'verdict.reason.implausible' && report.battery.nominalFullKwh !== undefined) ||
          // SOH from the BMS, but no original size: needed for the cycle count.
          (health.referenceKwh === null && report.counters.chargedKwh !== undefined) ||
          operator.capacityKwh !== undefined
        } onApply={setOperator} />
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

      {report.cellVoltages.length > 0 && !can.detail && (
        <Card title={t('results.cells')} icon="lock">
          <p className="faint" style={{ margin: 0 }}>
            {t('tier.detailLocked')}
          </p>
        </Card>
      )}
      {report.cellVoltages.length > 0 && can.detail && (
        <Card title={t('results.cells')} icon="bolt" actions={<span className="faint">{t('results.cells.count', { count: health.cells?.count ?? 0 })}</span>}>
          <CellChart cells={report.cellVoltages} />
          <div style={{ marginTop: 12 }}>
            <KvList rows={sections.cellStats} />
          </div>
        </Card>
      )}

      <div className="grid grid-2">
        {can.detail && (
          <Card title={t('results.charging')} icon="bolt">
            <KvList rows={sections.charging} />
          </Card>
        )}
        <div className="stack">
          {can.detail && report.moduleTempsC.length > 0 && (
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
          {sections.missing.length > 0 && (
            <Card title={t('results.missing')} icon="info">
              <div className="chips">
                {sections.missing.map((key) => (
                  <span key={key} className="chip">
                    {t(key)}
                  </span>
                ))}
              </div>
            </Card>
          )}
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

/** Lets the operator add what the car did not report: the VIN and the original battery size. */
function CompleteReport({ scanned, needsCapacity, onApply }: { scanned: ScanReport; needsCapacity: boolean; onApply(input: OperatorInput): void }) {
  const { t, locale } = usePreferences();
  const needsVin = !scanned.vehicle.vin;
  const capacities = getProfileInfo(scanned.meta.profileId)?.capacitiesKwh ?? [];
  const [vin, setVin] = useState('');
  const [capacity, setCapacity] = useState('');
  const [problem, setProblem] = useState<'format' | 'checkDigit' | null>(null);
  if (!needsVin && !needsCapacity) return null;

  const apply = (event: FormEvent) => {
    event.preventDefault();
    const input: OperatorInput = {};
    if (needsVin && vin.trim()) {
      const checked = checkVin(vin);
      setProblem(checked.problem);
      if (checked.problem) return;
      input.vin = checked.vin;
    }
    const kwh = Number(capacity);
    if (needsCapacity && capacity && kwh >= 1 && kwh <= 300) input.capacityKwh = kwh;
    onApply(input);
  };

  return (
    <Card title={t('results.complete')} icon="pencil">
      <form className="stack" onSubmit={apply}>
        <p className="faint" style={{ margin: 0 }}>
          {t('results.complete.hint')}
        </p>
        <div className="grid grid-2">
          {needsVin && (
            <div className="field">
              <label htmlFor="op-vin">{t('results.vin')}</label>
              <input
                id="op-vin"
                className="input mono"
                value={vin}
                maxLength={24}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => {
                  setVin(e.target.value.toUpperCase());
                  setProblem(null);
                }}
                aria-invalid={problem !== null}
              />
              {problem && <span className="state-bad">{t(problem === 'format' ? 'results.vin.format' : 'results.vin.checkDigit')}</span>}
            </div>
          )}
          {needsCapacity && (
            <div className="field">
              <label htmlFor="op-capacity">{t('results.capacity')}</label>
              {capacities.length > 0 ? (
                <select id="op-capacity" className="select" value={capacity} onChange={(e) => setCapacity(e.target.value)}>
                  <option value="">—</option>
                  {capacities.map((kwh) => (
                    <option key={kwh} value={kwh}>
                      {kwh.toLocaleString(locale)} kWh
                    </option>
                  ))}
                </select>
              ) : (
                <input id="op-capacity" className="input" type="number" min={1} max={300} step={0.1} value={capacity} onChange={(e) => setCapacity(e.target.value)} />
              )}
              <span className="faint">{t('results.capacity.hint')}</span>
            </div>
          )}
        </div>
        <div className="row">
          <button type="submit" className="btn btn-primary" disabled={!vin.trim() && !capacity}>
            <Icon name="check" size={16} /> {t('results.apply')}
          </button>
        </div>
      </form>
    </Card>
  );
}
