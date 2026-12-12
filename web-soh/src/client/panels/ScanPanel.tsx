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
}

export function ScanPanel({ state, focusLost, onStop, onRetry, onBack }: Props) {
  const { t, locale } = usePreferences();
  const { report } = state;
  const n = (v: number | undefined, d: number, unit: string) => (v === undefined ? '—' : `${formatNumber(locale, v, d)} ${unit}`);
  const done = state.steps.filter((s) => s.status === 'done').length;
  const progress = state.phase === 'done' ? 100 : Math.round((done / Math.max(1, state.steps.length)) * 100);
  const cells = report.cellVoltages.filter((v) => v > 0);
  const failed = state.phase === 'error' || state.phase === 'stopped';

  const tiles: Array<[MessageKey, string]> = [
    ['field.sohPct', n(report.battery.sohPct, 1, '%')],
    ['field.socBmsPct', n(report.battery.socBmsPct ?? report.battery.socDisplayPct, 1, '%')],
    ['field.packVoltageV', n(report.battery.packVoltageV, 1, 'V')],
    ['field.packCurrentA', n(report.battery.packCurrentA, 1, 'A')],
    ['field.nominalFullKwh', n(report.battery.nominalFullKwh, 1, 'kWh')],
    ['results.cells', cells.length ? t('results.cells.count', { count: cells.length }) : '—'],
  ];

  return (
    <div className="stack">
      <div className="sticky">
        {focusLost ? (
          <Banner kind="warn" icon="alert">
            {t('focus.lost')}
          </Banner>
        ) : (
          state.phase === 'running' && (
            <Banner kind="info" icon="eye" title={t('focus.title')}>
              {t('focus.body')}
            </Banner>
          )
        )}
      </div>

      {failed && state.phase === 'error' && (
        <Banner kind="bad" icon="alert">
          {state.errorKey ? t(state.errorKey) : t('scan.error', { message: state.error ?? '' })}
        </Banner>
      )}

      <div className="grid grid-2">
        <Card
          title={t('scan.title')}
          icon="battery"
          actions={
            state.phase === 'running' ? (
              <button type="button" className="btn btn-danger" onClick={onStop}>
                <Icon name="stop" size={14} /> {t('scan.stop')}
              </button>
            ) : null
          }
        >
          <div className="bar" aria-hidden="true">
            <span style={{ width: `${progress}%` }} />
          </div>
          <ol className="progress-list" style={{ marginTop: 14 }} aria-live="polite">
            {state.steps.map((step) => (
              <li key={step.id} data-status={step.status}>
                <span className="state">{step.status === 'done' && <Icon name="check" size={14} />}</span>
                {t(`scan.step.${step.id}` as MessageKey)}
              </li>
            ))}
          </ol>
          {failed && (
            <div className="actions" style={{ marginTop: 16 }}>
              <button type="button" className="btn" onClick={onBack}>
                {t('common.back')}
              </button>
              <button type="button" className="btn btn-primary" onClick={onRetry}>
                <Icon name="refresh" size={16} /> {t('scan.retry')}
              </button>
            </div>
          )}
        </Card>

        <Card title={t('scan.live')} icon="bolt">
          <div className="tiles">
            {tiles.map(([key, value]) => (
              <div className="tile" key={key}>
                <div className="label">{t(key)}</div>
                <div className="value">{value}</div>
              </div>
            ))}
          </div>
          {report.vehicle.vin && (
            <p className="faint" style={{ marginTop: 12 }}>
              VIN <span className="mono">{report.vehicle.vin}</span>
            </p>
          )}
        </Card>
      </div>

      <details className="card">
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
          {t('scan.log')} ({state.log.length})
        </summary>
        <div className="log" style={{ marginTop: 12 }}>
          {state.log.slice(-200).map((entry, i) => (
            <div key={i}>
              <span className="t">{(entry.at / 1000).toFixed(1)}s</span>
              {entry.text}
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}
