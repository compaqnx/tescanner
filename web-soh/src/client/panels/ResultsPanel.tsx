import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { assess, type Verdict } from '../../shared/health';
import { formatNumber, type MessageKey } from '../../shared/i18n';
import { buildSections, formatFactorValue } from '../../shared/presentation';
import { applyOperatorInput, type OperatorInput } from '../../shared/operator';
import { getProfileInfo } from '../../shared/profiles';
import type { ScanReport } from '../../shared/report';
import { VISITOR_LOCKED } from '../../shared/tiers';
import { checkVin } from '../../shared/vin';
import {
  ApiError,
  analyzeReportWithAi,
  createPassport,
  downloadReportPdf,
  saveScan,
  submitFeedback,
  type AiReportAnalysis,
  type FeedbackCategory,
  type Passport,
  type SessionInfo,
} from '../api';
import { PassportLink } from '../components/PassportLink';
import { StickerShareModal } from '../components/StickerShareModal';
import { usePreferences } from '../app/preferences';
import { CellChart } from '../components/CellChart';
import { Gauge } from '../components/Gauge';
import { Banner, Card, Icon, KvList, StatusText } from '../components/ui';

const VERDICT_COLOR: Record<Verdict, string> = {
  excellent: 'var(--good)',
  good: 'var(--good)',
  fair: 'var(--watch)',
  poor: 'var(--bad)',
  check: 'var(--bad)',
  unknown: 'var(--text-3)',
};

type ResultsTab = 'all' | 'cells' | 'diagnostics';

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
  const [operator, setOperator] = useState<OperatorInput>({});
  const [activeTab, setActiveTab] = useState<ResultsTab>('all');
  const report = useMemo(() => applyOperatorInput(scanned, operator), [scanned, operator]);
  const localized = useMemo(() => ({ ...report, meta: { ...report.meta, locale } }), [report, locale]);
  const health = useMemo(() => assess(localized), [localized]);
  const sections = useMemo(() => buildSections(localized, health, locale), [localized, health, locale]);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<'saving' | 'saved' | 'off' | 'failed' | null>(null);

  const can = session.entitlements;
  const scanId = report.meta.scanId;
  const isDemo = report.meta.adapter.transport === 'simulator';
  const [stickerOpen, setStickerOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [passport, setPassport] = useState<Passport | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);

  const share = async () => {
    setShareError(null);
    if (!session.user) return setShareError(t('share.needAccount'));
    if (!scanId || saved !== 'saved') return setShareError(t('share.needSaved'));
    setSharing(true);
    try {
      setPassport(await createPassport({ reportId: scanId, reuse: true, label: carTitle }));
    } catch (e) {
      const code = e instanceof ApiError ? e.code : e instanceof Error ? e.message : String(e);
      setShareError(code === 'scan not found' ? t('share.needSaved') : t('share.failed', { message: code }));
    } finally {
      setSharing(false);
    }
  };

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
  }, [report, can.store]);

  const download = async () => {
    setDownloading(true);
    setError(null);
    try {
      await downloadReportPdf(localized);
    } catch (e) {
      setError(t('results.downloadFailed', { message: e instanceof Error ? e.message : String(e) }));
    } finally {
      setDownloading(false);
    }
  };

  const sohText = health.sohPct === null ? '—' : `${formatNumber(locale, health.sohPct, 1)}%`;
  const carTitle = [report.vehicle.make, report.vehicle.model, report.vehicle.year].filter(Boolean).join(' ') || t('results.vehicle');

  const showOverview = activeTab === 'all';
  const showCells = activeTab === 'all' || activeTab === 'cells';
  const showDiagnostics = activeTab === 'all' || activeTab === 'diagnostics';

  return (
    <div className="space-y-6">
      {/* Hero Verdict & Gauge Card */}
      <section className="surface-card p-6 sm:p-8">
        <div className="flex flex-col md:flex-row items-center md:items-start gap-7 md:gap-9">
          <Gauge value={health.sohPct} label="SOH" color={VERDICT_COLOR[health.verdict]} text={sohText} />

          <div className="flex-1 min-w-0 space-y-3 text-center md:text-left">
            <div className="text-xs font-medium text-[var(--text-3)]">
              {carTitle}
              {report.vehicle.vin ? ` · ${report.vehicle.vin}` : ''}
            </div>

            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-3)]">{t('results.soh')}</div>
              <h1 className="text-2xl sm:text-3xl font-extrabold mt-0.5" style={{ color: VERDICT_COLOR[health.verdict] }}>
                {t(`verdict.${health.verdict}` as MessageKey)}
              </h1>
            </div>

            <p className="text-sm sm:text-base text-[var(--text-2)] max-w-2xl">
              {t(`verdict.${health.verdict}.desc` as MessageKey)}
            </p>

            {health.verdictReason && (
              <p className="text-sm font-medium text-[var(--watch)]">{t(health.verdictReason)}</p>
            )}
            {health.sohSource && (
              <p className="text-xs text-[var(--text-3)]">{t(`results.sohSource.${health.sohSource}` as MessageKey)}</p>
            )}
            {(health.verdict === 'unknown' || Boolean(health.verdictReason)) && (
              <div>
                <button
                  type="button"
                  onClick={() => onNavigate('/faq#troubleshooting')}
                  className="text-xs font-semibold text-[var(--accent)] underline underline-offset-4 hover:opacity-85"
                >
                  {t('faq.incompleteHint')}
                </button>
              </div>
            )}
            {(health.verdict === 'check' || health.verdict === 'poor' || health.verdict === 'fair' || report.dtcs.length > 0) && (
              <div>
                <button
                  type="button"
                  onClick={() =>
                    onNavigate(
                      health.verdict === 'check' || report.dtcs.length > 0
                        ? '/academy#troubleshooting-dtcs-no-ready-12v'
                        : '/academy#troubleshooting-low-soh-imbalance',
                    )
                  }
                  className="text-xs font-semibold text-[var(--accent)] underline underline-offset-4 hover:opacity-85"
                >
                  {t('results.academyAlertHint')}
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center md:justify-start gap-3 pt-2">
              {can.pdf ? (
                <button type="button" className="btn-base btn-primary !min-h-[44px] !px-5" onClick={download} disabled={downloading}>
                  <Icon name="download" size={17} />
                  {downloading ? t('results.downloading') : t('results.download')}
                </button>
              ) : (
                <button type="button" className="btn-base btn-primary !min-h-[44px] !px-5" onClick={() => onNavigate('/account')}>
                  <Icon name="plus" size={17} />
                  {t('tier.createAccount')}
                </button>
              )}
              <button type="button" className="btn-base btn-secondary !min-h-[44px] !px-5" onClick={() => setStickerOpen(true)}>
                <Icon name="share" size={16} />
                {t('sticker.shareButton')}
              </button>
              {session.user && !isDemo && (
                <button type="button" className="btn-base btn-secondary !min-h-[44px] !px-5" onClick={share} disabled={sharing || saved === 'saving'}>
                  <Icon name="external" size={16} />
                  {sharing ? t('share.busy') : t('share.button')}
                </button>
              )}
              <button type="button" className="btn-base btn-secondary !min-h-[44px] !px-5" onClick={onNewScan}>
                <Icon name="refresh" size={16} />
                {t('results.newScan')}
              </button>
            </div>
          </div>
        </div>

        {/* Quick Telemetry Strip */}
        <div className="mt-6 pt-6 border-t border-[var(--border)] grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="surface-inset px-3.5 py-3">
            <div className="text-xs text-[var(--text-3)]">{t('field.packVoltageV')}</div>
            <div className="mt-1 text-lg font-bold mono text-[var(--text)]">
              {report.battery.packVoltageV !== undefined ? `${formatNumber(locale, report.battery.packVoltageV, 1)} V` : '—'}
            </div>
          </div>
          <div className="surface-inset px-3.5 py-3">
            <div className="text-xs text-[var(--text-3)]">{t('field.socBmsPct')}</div>
            <div className="mt-1 text-lg font-bold mono text-[var(--text)]">
              {(report.battery.socBmsPct ?? report.battery.socDisplayPct) !== undefined
                ? `${formatNumber(locale, (report.battery.socBmsPct ?? report.battery.socDisplayPct)!, 1)} %`
                : '—'}
            </div>
          </div>
          <div className="surface-inset px-3.5 py-3">
            <div className="text-xs text-[var(--text-3)]">{t('field.nominalFullKwh')}</div>
            <div className="mt-1 text-lg font-bold mono text-[var(--text)]">
              {report.battery.nominalFullKwh !== undefined ? `${formatNumber(locale, report.battery.nominalFullKwh, 1)} kWh` : '—'}
            </div>
          </div>
          <div className="surface-inset px-3.5 py-3">
            <div className="text-xs text-[var(--text-3)]">{t('field.cellDeltaMv')}</div>
            <div className="mt-1 text-lg font-bold mono text-[var(--text)]">
              {health.cells ? `${formatNumber(locale, health.cells.deltaMv, 0)} mV` : '—'}
            </div>
          </div>
        </div>
      </section>

      {shareError && (
        <Banner kind="warn" icon="alert">
          {shareError}
        </Banner>
      )}
      {passport && (
        <Card
          title={t('share.title')}
          icon="check"
          actions={
            <a className="text-sm font-medium text-[var(--accent)] hover:underline underline-offset-4" href="/account?tab=passports" target="_blank" rel="noreferrer">
              {t('share.manage')}
            </a>
          }
        >
          <p className="text-sm text-[var(--text-2)] mb-4">{t('share.body')}</p>
          <PassportLink url={passport.url} filename={`passport-qr-${passport.slug.slice(0, 6)}.png`} />
        </Card>
      )}

      {session.tier === 'visitor' && session.accounts.enabled && (
        <Card title={t('tier.visitor.title')} icon="info">
          <p className="text-sm text-[var(--text-2)] mb-3">{t('tier.visitor.body')}</p>
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-4">
            {VISITOR_LOCKED.map((item) => (
              <li key={item} className="flex items-center gap-2 text-sm text-[var(--text-2)]">
                <span className="text-[var(--good)]">
                  <Icon name="check" size={15} />
                </span>
                <span>{t(`tier.locked.${item}` as MessageKey)}</span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2.5">
            <button type="button" className="btn-base btn-primary" onClick={() => onNavigate('/account')}>
              {t('tier.createAccount')}
            </button>
            <button type="button" className="btn-base btn-secondary" onClick={() => onNavigate('/account')}>
              {t('tier.signIn')}
            </button>
          </div>
        </Card>
      )}

      {saved === 'failed' && (
        <Banner kind="warn" icon="alert">
          <div className="space-y-1">
            <p>{t('results.saveFailed')}</p>
            <button
              type="button"
              onClick={() => onNavigate('/faq#troubleshooting')}
              className="text-xs font-semibold text-[var(--accent)] underline underline-offset-4 hover:opacity-85"
            >
              {t('faq.errorHint')}
            </button>
          </div>
        </Banner>
      )}
      {saved === 'saved' && <p className="text-xs text-[var(--text-3)] px-1">{t('results.saved')}</p>}
      {error && (
        <Banner kind="bad" icon="alert">
          <div className="space-y-1">
            <p>{error}</p>
            <button
              type="button"
              onClick={() => onNavigate('/faq#troubleshooting')}
              className="text-xs font-semibold text-[var(--accent)] underline underline-offset-4 hover:opacity-85"
            >
              {t('faq.errorHint')}
            </button>
          </div>
        </Banner>
      )}
      {report.battery.charging === 'charging' && (
        <Banner kind="info" icon="bolt">
          {t('results.chargingNote')}
        </Banner>
      )}

      <CompleteReport
        scanned={scanned}
        needsCapacity={
          health.verdictReason === 'verdict.reason.noReference' ||
          (health.verdictReason === 'verdict.reason.implausible' && report.battery.nominalFullKwh !== undefined) ||
          (health.referenceKwh === null && report.counters.chargedKwh !== undefined) ||
          operator.capacityKwh !== undefined
        }
        onApply={setOperator}
      />

      {report.meta.experimental && (
        <Banner kind="info" icon="info">
          {t('results.experimental')}
        </Banner>
      )}

      {session.aiAnalysisEnabled !== false && (
        <AiReportAnalysisSection
          report={localized}
          isDemo={isDemo}
          canAnalyze={can.aiAnalysis}
          sohPct={health.sohPct}
          verdict={health.verdict}
          dtcCount={report.dtcs.length}
          onNavigate={onNavigate}
        />
      )}

      {/* Interactive section filter tabs */}
      <div className="flex items-center gap-1 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-1 overflow-x-auto" role="tablist">
        {(
          [
            ['all', 'results.tab.all'],
            ['cells', 'results.tab.cells'],
            ['diagnostics', 'results.tab.diagnostics'],
          ] as Array<[ResultsTab, MessageKey]>
        ).map(([id, key]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            onClick={() => setActiveTab(id)}
            className={`px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors ${
              activeTab === id
                ? 'bg-[var(--surface)] text-[var(--text)] shadow-sm'
                : 'text-[var(--text-2)] hover:text-[var(--text)]'
            }`}
          >
            {t(key)}
          </button>
        ))}
      </div>

      {/* Health factors */}
      {showOverview && health.factors.length > 0 && (
        <Card title={t('results.factors')} icon="check">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {health.factors.map((factor) => (
              <div key={factor.id} className="surface-inset p-4 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[var(--text)]">{t(`factor.${factor.id}` as MessageKey)}</span>
                  <StatusText tone={factor.state}>{t(`factor.state.${factor.state}` as MessageKey)}</StatusText>
                </div>
                <div className="text-xl font-bold mono text-[var(--text)]">{formatFactorValue(factor, locale)}</div>
                <p className="text-xs text-[var(--text-2)] leading-relaxed">{t(`factor.detail.${factor.id}` as MessageKey)}</p>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Vehicle & Battery Specs */}
      {showDiagnostics && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          <Card title={t('results.vehicle')} icon="car">
            <KvList rows={sections.vehicle} />
          </Card>
          <Card title={t('results.battery')} icon="battery">
            <KvList rows={sections.battery} />
          </Card>
        </div>
      )}

      {/* Cells */}
      {showCells && report.cellVoltages.length > 0 && !can.detail && (
        <Card title={t('results.cells')} icon="lock">
          <p className="text-sm text-[var(--text-3)]">{t('tier.detailLocked')}</p>
        </Card>
      )}

      {showCells && report.cellVoltages.length > 0 && can.detail && (
        <Card
          title={t('results.cells')}
          icon="bolt"
          actions={<span className="text-xs font-medium mono text-[var(--text-3)]">{t('results.cells.count', { count: health.cells?.count ?? 0 })}</span>}
        >
          <CellChart cells={report.cellVoltages} />
          <div className="mt-5 pt-4 border-t border-[var(--border)]">
            <KvList rows={sections.cellStats} />
          </div>
        </Card>
      )}

      {/* Charging, Module Temperatures, DTCs, Missing & Notes */}
      {(showDiagnostics || showCells) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {showDiagnostics && can.detail && (
            <Card title={t('results.charging')} icon="bolt">
              <KvList rows={sections.charging} />
            </Card>
          )}

          <div className="space-y-6">
            {showCells && can.detail && report.moduleTempsC.length > 0 && (
              <Card title={t('results.temps')} icon="sun">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {report.moduleTempsC.map((v, i) => (
                    <div key={i} className="surface-inset px-3 py-2.5 flex items-baseline justify-between gap-2">
                      <span className="text-xs text-[var(--text-3)] mono">#{i + 1}</span>
                      <span className="text-sm font-bold mono text-[var(--text)]">{formatNumber(locale, v, 1)} °C</span>
                    </div>
                  ))}
                </div>
              </Card>
            )}

            {showDiagnostics && (
              <Card title={t('results.dtcs')} icon="alert">
                {report.dtcs.length === 0 ? (
                  <p className="text-sm text-[var(--text-3)]">{t('results.dtcs.none')}</p>
                ) : (
                  <div className="divide-y divide-[var(--border)]">
                    {report.dtcs.map((dtc) => (
                      <div key={`${dtc.code}-${dtc.status}`} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0 text-sm">
                        <span className="mono font-bold text-[var(--text)]">{dtc.code}</span>
                        <StatusText tone={dtc.status === 'confirmed' ? 'bad' : dtc.status === 'pending' ? 'watch' : 'info'}>
                          {t(`dtc.${dtc.status}` as MessageKey)}
                        </StatusText>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            )}

            {showDiagnostics && sections.missing.length > 0 && (
              <Card title={t('results.missing')} icon="info">
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-x-3 gap-y-1.5 text-xs text-[var(--text-2)]">
                    {sections.missing.map((key, idx) => (
                      <span key={key}>
                        {t(key)}
                        {idx < sections.missing.length - 1 ? ' ·' : ''}
                      </span>
                    ))}
                  </div>
                  <div>
                    <button
                      type="button"
                      onClick={() => onNavigate('/faq#troubleshooting')}
                      className="text-xs font-semibold text-[var(--accent)] underline underline-offset-4 hover:opacity-85"
                    >
                      {t('faq.incompleteHint')}
                    </button>
                  </div>
                </div>
              </Card>
            )}

            {showDiagnostics && report.notes.length > 0 && (
              <Card title={t('results.notes')} icon="info">
                <ul className="list-disc pl-5 space-y-1.5 text-sm text-[var(--text-2)]">
                  {report.notes.map((note, i) => (
                    <li key={i}>{note}</li>
                  ))}
                </ul>
              </Card>
            )}
          </div>
        </div>
      )}

      {/* Suggest visiting EV HV Academy after scanning */}
      <Card
        title={t('results.academyTitle')}
        subtitle={t('academy.navLabel')}
        icon="book"
        actions={
          <button
            type="button"
            className="btn-base btn-secondary !min-h-[38px] !px-3.5 text-xs"
            onClick={() => onNavigate('/academy')}
          >
            <span>{t('results.academyCta')}</span>
            <Icon name="arrowRight" size={14} />
          </button>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-[var(--text-2)] leading-relaxed">{t('results.academyBody')}</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate('/academy#cell-balance-voltage-delta')}
              className="surface-inset px-3.5 py-2.5 text-left hover:border-[var(--accent)] transition-colors flex items-center justify-between gap-2 text-xs font-semibold text-[var(--text)]"
            >
              <span>{t('results.academyCellsLink')}</span>
              <Icon name="arrowRight" size={13} className="text-[var(--accent)] shrink-0" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/academy#hv-isolation-safety')}
              className="surface-inset px-3.5 py-2.5 text-left hover:border-[var(--accent)] transition-colors flex items-center justify-between gap-2 text-xs font-semibold text-[var(--text)]"
            >
              <span>{t('results.academyIsolationLink')}</span>
              <Icon name="arrowRight" size={13} className="text-[var(--accent)] shrink-0" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/academy#troubleshooting-dtcs-no-ready-12v')}
              className="surface-inset px-3.5 py-2.5 text-left hover:border-[var(--accent)] transition-colors flex items-center justify-between gap-2 text-xs font-semibold text-[var(--text)]"
            >
              <span>{t('results.academyTroubleshootLink')}</span>
              <Icon name="arrowRight" size={13} className="text-[var(--accent)] shrink-0" />
            </button>
          </div>
        </div>
      </Card>

      <PostScanFeedback
        report={localized}
        sohPct={health.sohPct}
        verdict={health.verdict}
        session={session}
      />

      <StickerShareModal
        open={stickerOpen}
        onClose={() => setStickerOpen(false)}
        report={localized}
        reportId={!isDemo && saved === 'saved' ? scanId : undefined}
        passportUrl={passport?.url ?? null}
        canActivatePassport={Boolean(session.user && !isDemo && scanId && saved === 'saved')}
        onActivatePassport={
          session.user && !isDemo && scanId && saved === 'saved'
            ? async () => {
                const created = await createPassport({ reportId: scanId, reuse: true, label: carTitle });
                setPassport(created);
                return created;
              }
            : undefined
        }
      />
    </div>
  );
}

function AiReportAnalysisSection({
  report,
  isDemo,
  canAnalyze,
  sohPct,
  verdict,
  dtcCount,
  onNavigate,
}: {
  report: ScanReport;
  isDemo: boolean;
  canAnalyze: boolean;
  sohPct: number | null;
  verdict: Verdict;
  dtcCount: number;
  onNavigate(path: string): void;
}) {
  const { t, locale } = usePreferences();
  const [analysis, setAnalysis] = useState<AiReportAnalysis | null>(null);
  const [loading, setLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const reportFingerprint = `${report.meta.scanId ?? ''}:${locale}:${sohPct ?? 'na'}:${report.vehicle.nominalCapacityKwh ?? ''}`;
  useEffect(() => {
    setAnalysis(null);
    setAiError(null);
  }, [reportFingerprint]);

  const likelyPredefined = sohPct !== null && sohPct >= 99 && verdict !== 'check' && verdict !== 'unknown' && dtcCount === 0;

  const run = async () => {
    if (loading || isDemo || !canAnalyze) return;
    setLoading(true);
    setAiError(null);
    try {
      const result = await analyzeReportWithAi(report);
      setAnalysis(result);
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.code === 'ai_not_configured' || e.code === 'ai_auth_error') {
          setAiError(t('results.ai.error.notConfigured'));
        } else if (e.code === 'ai_rate_limited') {
          setAiError(t('results.ai.error.rateLimited'));
        } else if (e.code === 'ai_analysis_disabled') {
          setAiError(t('results.ai.error.disabled'));
        } else if (e.code === 'demo_not_supported') {
          setAiError(t('results.ai.demoExcluded'));
        } else {
          setAiError(t('results.ai.error.generic', { message: e.code }));
        }
      } else {
        setAiError(t('results.ai.error.generic', { message: e instanceof Error ? e.message : String(e) }));
      }
    } finally {
      setLoading(false);
    }
  };

  const premiumTag = (
    <span className="inline-flex items-center rounded-[4px] border border-[color-mix(in_srgb,var(--accent)_38%,transparent)] bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--accent)]">
      {t('results.ai.premiumLabel')}
    </span>
  );

  return (
    <Card
      title={t('results.ai.title')}
      subtitle={t('results.ai.subtitle')}
      icon="bolt"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {premiumTag}
          {!isDemo && canAnalyze && (
            <button
              type="button"
              onClick={run}
              disabled={loading}
              className={`btn-base !min-h-[38px] !px-3.5 text-xs ${analysis ? 'btn-secondary' : 'btn-primary'}`}
            >
              <Icon name={analysis ? 'refresh' : 'bolt'} size={14} />
              <span>
                {loading
                  ? t('results.ai.running')
                  : analysis
                    ? t('results.ai.rerunButton')
                    : t('results.ai.runButton')}
              </span>
            </button>
          )}
        </div>
      }
    >
      {isDemo ? (
        <div className="flex items-center gap-2.5 text-xs sm:text-sm text-[var(--text-3)]">
          <Icon name="info" size={16} className="shrink-0" />
          <span>{t('results.ai.demoExcluded')}</span>
        </div>
      ) : !canAnalyze ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-[var(--text-2)] max-w-2xl">{t('results.ai.lockedPrompt')}</p>
          <button type="button" className="btn-base btn-primary !min-h-[38px] text-xs" onClick={() => onNavigate('/account')}>
            <Icon name="lock" size={14} />
            <span>{t('tier.createAccount')}</span>
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {!analysis && !aiError && (
            <p className="text-xs sm:text-sm text-[var(--text-2)]">
              {likelyPredefined ? t('results.ai.predefinedHint') : t('results.ai.optimizedHint')}
            </p>
          )}

          {aiError && (
            <Banner kind="warn" icon="alert">
              {aiError}
            </Banner>
          )}

          {analysis && (
            <div className="space-y-4">
              <div className="surface-inset p-4 space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-base font-bold text-[var(--text)]">{analysis.headline}</h3>
                  <span className="text-[11px] font-medium mono tabular-nums text-[var(--text-3)]">
                    {t(`results.ai.source.${analysis.source}` as MessageKey)}
                  </span>
                </div>
                <p className="text-sm text-[var(--text-2)] leading-relaxed">{analysis.summary}</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                <div className="surface-inset p-4 space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-[var(--good)]">
                    {t('results.ai.strengths')}
                  </div>
                  <ul className="space-y-1.5 text-xs sm:text-sm text-[var(--text-2)] leading-relaxed">
                    {analysis.strengths.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <Icon name="check" size={14} className="mt-0.5 text-[var(--good)] shrink-0" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="surface-inset p-4 space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-[var(--watch)]">
                    {t('results.ai.watchouts')}
                  </div>
                  <ul className="space-y-1.5 text-xs sm:text-sm text-[var(--text-2)] leading-relaxed">
                    {analysis.watchouts.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <Icon name="alert" size={14} className="mt-0.5 text-[var(--watch)] shrink-0" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="surface-inset p-4 space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
                    {t('results.ai.recommendations')}
                  </div>
                  <ul className="space-y-1.5 text-xs sm:text-sm text-[var(--text-2)] leading-relaxed">
                    {analysis.recommendations.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <Icon name="arrowRight" size={14} className="mt-0.5 text-[var(--accent)] shrink-0" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="pt-3 border-t border-[var(--border)] flex flex-wrap items-baseline justify-between gap-2 text-xs text-[var(--text-2)]">
                <span>
                  <strong className="text-[var(--text)]">{t('results.ai.resale')}:</strong> {analysis.resaleNote}
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

const FEEDBACK_CATEGORIES: FeedbackCategory[] = ['connection', 'readings', 'vehicle_support', 'pdf_report', 'other'];

function PostScanFeedback({
  report,
  sohPct,
  verdict,
  session,
}: {
  report: ScanReport;
  sohPct: number | null;
  verdict: Verdict;
  session: SessionInfo;
}) {
  const { t, locale } = usePreferences();
  const [liked, setLiked] = useState(false);
  const [likeBusy, setLikeBusy] = useState(false);
  const [likesCount, setLikesCount] = useState<number>(session.feedbackStats?.likes ?? 0);
  const [issueOpen, setIssueOpen] = useState(false);
  const [category, setCategory] = useState<FeedbackCategory>('readings');
  const [message, setMessage] = useState('');
  const [contactEmail, setContactEmail] = useState(session.user?.email ?? '');
  const [issueBusy, setIssueBusy] = useState(false);
  const [issueSent, setIssueSent] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof session.feedbackStats?.likes === 'number') {
      setLikesCount((prev) => Math.max(prev, session.feedbackStats!.likes));
    }
  }, [session.feedbackStats?.likes]);

  const contextPayload = useMemo(
    () => ({
      profileId: report.meta.profileId,
      make: report.vehicle.make || undefined,
      model: report.vehicle.model || undefined,
      year: report.vehicle.year || undefined,
      transport: report.meta.adapter.transport,
      soh: sohPct === null ? undefined : Math.round(sohPct * 10) / 10,
      verdict,
    }),
    [report.meta.profileId, report.vehicle.make, report.vehicle.model, report.vehicle.year, report.meta.adapter.transport, sohPct, verdict],
  );

  const contextSummary = [
    [report.vehicle.make, report.vehicle.model, report.vehicle.year].filter(Boolean).join(' ') || report.meta.profileId,
    report.meta.adapter.transport,
    sohPct !== null ? `SOH ${formatNumber(locale, sohPct, 1)}%` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const handleLike = async () => {
    if (liked || likeBusy) return;
    setLikeBusy(true);
    setFeedbackError(null);
    try {
      const res = await submitFeedback({
        kind: 'like',
        scanId: report.meta.scanId,
        locale,
        context: contextPayload,
      });
      setLiked(true);
      setLikesCount(res.totalLikes);
    } catch (e) {
      setFeedbackError(t('feedback.errorGeneric', { message: e instanceof Error ? e.message : String(e) }));
    } finally {
      setLikeBusy(false);
    }
  };

  const handleIssueSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFeedbackError(null);
    if (message.trim().length < 5) {
      setFeedbackError(t('feedback.errorMin'));
      return;
    }
    setIssueBusy(true);
    try {
      await submitFeedback({
        kind: 'issue',
        scanId: report.meta.scanId,
        category,
        message: message.trim(),
        contactEmail: contactEmail.trim() || undefined,
        locale,
        context: contextPayload,
      });
      setIssueSent(true);
      setIssueOpen(false);
      setMessage('');
    } catch (e) {
      setFeedbackError(t('feedback.errorGeneric', { message: e instanceof Error ? e.message : String(e) }));
    } finally {
      setIssueBusy(false);
    }
  };

  return (
    <Card title={t('feedback.title')} subtitle={t('feedback.subtitle')} icon="heart">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleLike}
              disabled={liked || likeBusy}
              className={`btn-base !min-h-[42px] !px-4 ${liked ? 'btn-primary' : 'btn-secondary'}`}
            >
              <Icon name={liked ? 'check' : 'heart'} size={16} />
              <span>{liked ? t('feedback.likedButton') : t('feedback.likeButton')}</span>
              {likesCount > 0 && (
                <span className="ml-1 pl-2 border-l border-current/25 mono tabular-nums text-xs">
                  {formatNumber(locale, likesCount, 0)}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setIssueOpen((v) => !v);
                setFeedbackError(null);
              }}
              aria-expanded={issueOpen}
              className="btn-base btn-secondary !min-h-[42px] !px-4"
            >
              <Icon name="flag" size={15} />
              <span>{t('feedback.reportButton')}</span>
            </button>
          </div>

          {likesCount > 0 && (
            <span className="text-xs text-[var(--text-3)] mono tabular-nums">
              {t('feedback.likesCount', { n: formatNumber(locale, likesCount, 0) })}
            </span>
          )}
        </div>

        {liked && (
          <p className="text-xs font-medium text-[var(--good)]">{t('feedback.likeThanks')}</p>
        )}

        {issueSent && (
          <Banner kind="info" icon="check">
            {t('feedback.issueSent')}
          </Banner>
        )}

        {feedbackError && (
          <Banner kind="bad" icon="alert">
            {feedbackError}
          </Banner>
        )}

        {issueOpen && (
          <form className="pt-4 border-t border-[var(--border)] space-y-4" onSubmit={handleIssueSubmit}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="fb-category" className="block text-sm font-medium text-[var(--text-2)]">
                  {t('feedback.categoryLabel')}
                </label>
                <select
                  id="fb-category"
                  className="input-control"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as FeedbackCategory)}
                >
                  {FEEDBACK_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {t(`feedback.category.${cat}` as MessageKey)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="fb-email" className="block text-sm font-medium text-[var(--text-2)]">
                  {t('feedback.emailLabel')}
                </label>
                <input
                  id="fb-email"
                  type="email"
                  className="input-control"
                  value={contactEmail}
                  maxLength={120}
                  placeholder={t('feedback.emailPlaceholder')}
                  onChange={(e) => setContactEmail(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="fb-message" className="block text-sm font-medium text-[var(--text-2)]">
                {t('feedback.messageLabel')}
              </label>
              <textarea
                id="fb-message"
                rows={3}
                className="input-control"
                value={message}
                maxLength={1500}
                placeholder={t('feedback.messagePlaceholder')}
                onChange={(e) => {
                  setMessage(e.target.value);
                  if (feedbackError) setFeedbackError(null);
                }}
                required
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-[var(--text-3)] mono">
                {t('feedback.contextNote', { summary: contextSummary })}
              </p>
              <div className="flex items-center gap-2">
                <button type="button" className="btn-base btn-secondary !min-h-[38px]" onClick={() => setIssueOpen(false)}>
                  {t('common.cancel')}
                </button>
                <button type="submit" className="btn-base btn-primary !min-h-[38px]" disabled={issueBusy}>
                  <Icon name="check" size={15} />
                  <span>{issueBusy ? t('feedback.submitting') : t('feedback.submitIssue')}</span>
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </Card>
  );
}

function CompleteReport({
  scanned,
  needsCapacity,
  onApply,
}: {
  scanned: ScanReport;
  needsCapacity: boolean;
  onApply(input: OperatorInput): void;
}) {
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
      <form className="space-y-4" onSubmit={apply}>
        <p className="text-sm text-[var(--text-2)]">{t('results.complete.hint')}</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {needsVin && (
            <div className="space-y-1.5">
              <label htmlFor="op-vin" className="block text-sm font-medium text-[var(--text-2)]">
                {t('results.vin')}
              </label>
              <input
                id="op-vin"
                className="input-control mono"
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
              {problem && (
                <p className="text-xs font-medium text-[var(--bad)]">
                  {t(problem === 'format' ? 'results.vin.format' : 'results.vin.checkDigit')}
                </p>
              )}
            </div>
          )}

          {needsCapacity && (
            <div className="space-y-1.5">
              <label htmlFor="op-capacity" className="block text-sm font-medium text-[var(--text-2)]">
                {t('results.capacity')}
              </label>
              {capacities.length > 0 ? (
                <select id="op-capacity" className="input-control" value={capacity} onChange={(e) => setCapacity(e.target.value)}>
                  <option value="">—</option>
                  {capacities.map((kwh) => (
                    <option key={kwh} value={kwh}>
                      {kwh.toLocaleString(locale)} kWh
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="op-capacity"
                  className="input-control mono"
                  type="number"
                  min={1}
                  max={300}
                  step={0.1}
                  value={capacity}
                  onChange={(e) => setCapacity(e.target.value)}
                />
              )}
              <p className="text-xs text-[var(--text-3)]">{t('results.capacity.hint')}</p>
            </div>
          )}
        </div>

        <div>
          <button type="submit" className="btn-base btn-primary" disabled={!vin.trim() && !capacity}>
            <Icon name="check" size={15} />
            {t('results.apply')}
          </button>
        </div>
      </form>
    </Card>
  );
}
