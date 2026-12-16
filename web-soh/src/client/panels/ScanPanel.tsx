import { useState } from 'react';
import { formatNumber, type MessageKey } from '../../shared/i18n';
import { usePreferences } from '../app/preferences';
import { Banner, Card, Icon } from '../components/ui';
import type { SessionState } from '../session/scanSession';

interface Props {
  state: SessionState;
  focusLost: boolean;
  onStop(): void;
  onRetry(): void;
  onBack(): void;
  onOpenFaq?(): void;
}

export function ScanPanel({ state, focusLost, onStop, onRetry, onBack, onOpenFaq }: Props) {
  const { t, locale } = usePreferences();
  const { report } = state;
  const [copied, setCopied] = useState(false);

  const fmtVal = (v: number | undefined, d: number, unit: string): [string, string] =>
    v === undefined ? ['—', ''] : [formatNumber(locale, v, d), unit];

  const done = state.steps.filter((s) => s.status === 'done').length;
  const progress = state.phase === 'done' ? 100 : Math.round((done / Math.max(1, state.steps.length)) * 100);
  const cells = report.cellVoltages.filter((v) => v > 0);
  const failed = state.phase === 'error' || state.phase === 'stopped';

  const tiles: Array<[MessageKey, [string, string]]> = [
    ['field.sohPct', fmtVal(report.battery.sohPct, 1, '%')],
    ['field.socBmsPct', fmtVal(report.battery.socBmsPct ?? report.battery.socDisplayPct, 1, '%')],
    ['field.packVoltageV', fmtVal(report.battery.packVoltageV, 1, 'V')],
    ['field.packCurrentA', fmtVal(report.battery.packCurrentA, 1, 'A')],
    ['field.nominalFullKwh', fmtVal(report.battery.nominalFullKwh, 1, 'kWh')],
    ['results.cells', cells.length ? [formatNumber(locale, cells.length, 0), 'cells'] : ['—', '']],
  ];

  const copyLog = () => {
    const text = state.log.map((e) => `${(e.at / 1000).toFixed(1)}s  ${e.text}`).join('\n');
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div className="space-y-6">
      {focusLost ? (
        <Banner kind="warn" icon="alert" className="focus-enter">
          {t('focus.lost')}
        </Banner>
      ) : (
        state.phase === 'running' && (
          <Banner kind="info" icon="eye" title={t('focus.title')} className="focus-attention">
            {t('focus.body')}
          </Banner>
        )
      )}

      {failed && state.phase === 'error' && (
        <Banner kind="bad" icon="alert">
          <div className="space-y-1.5">
            <p>{state.errorKey ? t(state.errorKey) : t('scan.error', { message: state.error ?? '' })}</p>
            {onOpenFaq && (
              <button
                type="button"
                onClick={onOpenFaq}
                className="font-semibold text-[var(--accent)] underline underline-offset-4 hover:opacity-85"
              >
                {t('faq.errorHint')}
              </button>
            )}
          </div>
        </Banner>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Progress pipeline */}
        <Card
          className="lg:col-span-5"
          title={t('scan.title')}
          subtitle={`${progress}%`}
          icon="battery"
          actions={
            state.phase === 'running' ? (
              <button type="button" className="btn-base btn-danger !min-h-[34px] !px-3 text-xs" onClick={onStop}>
                <Icon name="stop" size={13} />
                {t('scan.stop')}
              </button>
            ) : null
          }
        >
          <div className="h-2 w-full rounded-full bg-[var(--surface-2)] border border-[var(--border)] overflow-hidden" aria-hidden="true">
            <div
              className="h-full bg-[var(--accent)] transition-[width] duration-300 ease-out"
              style={{ width: `${progress}%` }}
            />
          </div>

          <ol className="mt-4 divide-y divide-[var(--border)]" aria-live="polite">
            {state.steps.map((step) => (
              <li key={step.id} className="flex items-center gap-3 py-2.5 text-sm">
                <span
                  className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${
                    step.status === 'done'
                      ? 'border-transparent bg-[var(--good-soft)] text-[var(--good)]'
                      : step.status === 'active'
                        ? 'border-[var(--accent)] border-r-transparent spin-ring'
                        : 'border-[var(--border)]'
                  }`}
                >
                  {step.status === 'done' && <Icon name="check" size={13} />}
                </span>
                <span
                  className={
                    step.status === 'active'
                      ? 'font-semibold text-[var(--text)]'
                      : step.status === 'done'
                        ? 'text-[var(--text-2)]'
                        : 'text-[var(--text-3)]'
                  }
                >
                  {t(`scan.step.${step.id}` as MessageKey)}
                </span>
              </li>
            ))}
          </ol>

          {failed && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 mt-5 pt-4 border-t border-[var(--border)]">
              {onOpenFaq ? (
                <button
                  type="button"
                  className="btn-base btn-secondary !text-xs"
                  onClick={onOpenFaq}
                >
                  <Icon name="help" size={14} />
                  <span>{t('nav.faq')}</span>
                </button>
              ) : (
                <span />
              )}
              <div className="flex flex-wrap items-center gap-2.5">
                <button type="button" className="btn-base btn-secondary" onClick={onBack}>
                  {t('common.back')}
                </button>
                <button type="button" className="btn-base btn-primary" onClick={onRetry}>
                  <Icon name="refresh" size={15} />
                  {t('scan.retry')}
                </button>
              </div>
            </div>
          )}
        </Card>

        {/* Live telemetry grid */}
        <Card className="lg:col-span-7" title={t('scan.live')} icon="bolt">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {tiles.map(([key, [val, unit]]) => (
              <div key={key} className="surface-inset p-3.5 sm:p-4">
                <div className="text-xs font-medium text-[var(--text-2)] truncate">{t(key)}</div>
                <div className="mt-1.5 flex items-baseline gap-1.5">
                  <span className="text-xl sm:text-2xl font-bold mono text-[var(--text)]">{val}</span>
                  {unit && <span className="text-xs font-medium mono text-[var(--text-3)]">{unit}</span>}
                </div>
              </div>
            ))}
          </div>

          {report.vehicle.vin && (
            <div className="mt-4 pt-3 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-2)]">
              <span>VIN</span>
              <span className="mono font-semibold text-[var(--text)]">{report.vehicle.vin}</span>
            </div>
          )}
        </Card>
      </div>

      {/* Collapsible session log with Copy action */}
      <details className="surface-card p-5 sm:p-6 group">
        <summary className="flex items-center justify-between gap-3 text-sm font-semibold text-[var(--text)] select-none">
          <span>
            {t('scan.log')} ({state.log.length})
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              copyLog();
            }}
            className="btn-base btn-secondary !min-h-[32px] !px-3 text-xs"
          >
            <Icon name={copied ? 'check' : 'copy'} size={13} />
            {copied ? t('scan.copiedLog') : t('scan.copyLog')}
          </button>
        </summary>
        <div className="mt-4 max-h-64 overflow-auto rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-3.5 mono text-xs text-[var(--text-2)] whitespace-pre-wrap break-words space-y-1">
          {state.log.slice(-200).map((entry, i) => (
            <div key={i}>
              <span className="text-[var(--text-3)] mr-2.5">{(entry.at / 1000).toFixed(1)}s</span>
              <span>{entry.text}</span>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}
