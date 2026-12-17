import { useCallback, useEffect, useState } from 'react';
import { formatDateTime, formatNumber } from '../../shared/i18n';
import { usePreferences } from '../../client/app/preferences';
import { Banner, Card, Icon, StatusText } from '../../client/components/ui';
import {
  adminApi,
  type CanDebugSessionDetail,
  type CanDebugSessionSummary,
  type CanDebugStats,
  type CanDebugTraceEntry,
} from '../api';
import { useAdminT, type AdminKey } from '../i18n';

type PhaseFilter = 'all' | 'error' | 'done' | 'stopped';

const PHASE_TONE: Record<CanDebugSessionSummary['phase'], 'good' | 'bad' | 'watch'> = {
  done: 'good',
  error: 'bad',
  stopped: 'watch',
};

function formatTraceAsPlainText(session: CanDebugSessionDetail): string {
  const vehicle = [session.make, session.model, session.year].filter(Boolean).join(' ') || session.profileId || 'Unknown EV';
  const lines: string[] = [
    '============================================================',
    'Sohastic EV CAN / OBD-II Debug Session',
    '============================================================',
    `Session ID : ${session.id}`,
    `Timestamp  : ${new Date(session.ts).toISOString()}`,
    `Outcome    : ${session.phase.toUpperCase()}`,
    `Profile    : ${session.profileId ?? 'auto / unknown'}`,
    `Vehicle    : ${vehicle}`,
    `Transport  : ${session.transport}`,
    `Adapter    : ${session.adapterName ?? '—'}`,
    `Firmware   : ${session.adapterFirmware ?? '—'}`,
    `Protocol   : ${session.protocol ?? '—'}`,
    `Entries    : ${session.entries.length}`,
  ];
  if (session.errorMessage) lines.push(`Error      : ${session.errorMessage}`);
  lines.push('------------------------------------------------------------', '');

  for (const entry of session.entries) {
    const at = `+${String(entry.at ?? 0).padStart(6, '0')}ms`;
    if (entry.kind === 'tx') {
      lines.push(`[${at}] TX    > ${entry.cmd ?? ''}`);
    } else if (entry.kind === 'rx') {
      const dur = entry.durationMs !== undefined ? ` (${entry.durationMs}ms)` : '';
      const header = `[${at}] RX    < ${entry.cmd ?? ''}${dur}`;
      if (!entry.lines || entry.lines.length === 0) {
        lines.push(`${header} :: (empty)`);
      } else {
        lines.push(header);
        for (const l of entry.lines) lines.push(`               ${l}`);
      }
    } else if (entry.kind === 'frame') {
      lines.push(`[${at}] FRAME   ${entry.text ?? ''}`);
    } else if (entry.kind === 'error') {
      const dur = entry.durationMs !== undefined ? ` (${entry.durationMs}ms)` : '';
      lines.push(`[${at}] ERR   ! ${entry.cmd ? `${entry.cmd}: ` : ''}${entry.text ?? ''}${dur}`);
    } else {
      lines.push(`[${at}] LOG     ${entry.text ?? ''}`);
    }
  }
  lines.push('');
  return lines.join('\n');
}

export function CanDebugPage() {
  const t = useAdminT();
  const { locale } = usePreferences();
  const [enabled, setEnabled] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [phaseFilter, setPhaseFilter] = useState<PhaseFilter>('all');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<CanDebugSessionSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<CanDebugStats>({ total: 0, done: 0, error: 0, stopped: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CanDebugSessionDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.canDebug({
        phase: phaseFilter === 'all' ? undefined : phaseFilter,
        q: q.trim() || undefined,
        limit: 100,
      });
      setEnabled(res.enabled);
      setItems(res.items);
      setTotal(res.total);
      setStats(res.stats);
      setSelectedId((prev) => {
        if (prev && res.items.some((i) => i.id === prev)) return prev;
        return res.items[0]?.id ?? null;
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [phaseFilter, q]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadList();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadList]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setCopied(false);
    setConfirmDeleteId(null);
    adminApi
      .canDebugDetail(selectedId)
      .then((res) => {
        if (!cancelled) setDetail(res);
      })
      .catch((e: Error) => {
        if (!cancelled) {
          setDetail(null);
          setError(e.message);
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const toggleCapture = async () => {
    setToggling(true);
    setError(null);
    try {
      const saved = await adminApi.saveSettings({ debugCanEnabled: !enabled });
      setEnabled(saved.debugCanEnabled);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setToggling(false);
    }
  };

  const removeSession = async (id: string) => {
    setConfirmDeleteId(null);
    setBusyId(id);
    setError(null);
    try {
      await adminApi.deleteCanDebug(id);
      if (selectedId === id) {
        setSelectedId(null);
        setDetail(null);
      }
      await loadList();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const clearAll = async () => {
    setConfirmClear(false);
    setToggling(true);
    setError(null);
    try {
      await adminApi.clearCanDebug();
      setSelectedId(null);
      setDetail(null);
      await loadList();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setToggling(false);
    }
  };

  const copyDetailText = async () => {
    if (!detail) return;
    try {
      await navigator.clipboard.writeText(formatTraceAsPlainText(detail));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="space-y-6">
      {/* Header + Debug CAN toggle */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold text-[var(--text)]">{t('canDebug.title')}</h1>
            <StatusText tone={enabled ? 'good' : 'unknown'}>
              {t('canDebug.captureStatus')}: {t(enabled ? 'canDebug.enabled' : 'canDebug.disabled')}
            </StatusText>
          </div>
          <p className="text-sm text-[var(--text-2)]">{t('canDebug.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            className={`btn-base ${enabled ? 'btn-secondary' : 'btn-primary'}`}
            disabled={toggling}
            onClick={() => void toggleCapture()}
          >
            <Icon name={enabled ? 'stop' : 'play'} size={14} />
            <span>{t(enabled ? 'canDebug.disable' : 'canDebug.enable')}</span>
          </button>

          <button type="button" className="btn-base btn-secondary" disabled={loading} onClick={() => void loadList()}>
            <Icon name="refresh" size={14} />
            <span>{t('common.refresh')}</span>
          </button>

          {stats.total > 0 &&
            (confirmClear ? (
              <>
                <button type="button" className="btn-base btn-danger" disabled={toggling} onClick={() => void clearAll()}>
                  {t('canDebug.clearConfirm')}
                </button>
                <button type="button" className="btn-base btn-secondary" onClick={() => setConfirmClear(false)}>
                  {t('common.cancel')}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn-base btn-secondary text-[var(--bad)]"
                disabled={toggling}
                onClick={() => setConfirmClear(true)}
              >
                <Icon name="trash" size={14} />
                <span>{t('canDebug.clearAll')}</span>
              </button>
            ))}
        </div>
      </div>

      {/* KPI strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className="surface-card p-4">
          <div className="text-xs font-medium text-[var(--text-3)]">{t('canDebug.kpi.total')}</div>
          <div className="mt-1.5 text-2xl font-bold mono tabular-nums text-[var(--text)]">
            {formatNumber(locale, stats.total, 0)}
          </div>
        </div>
        <div className="surface-card p-4">
          <div className="text-xs font-medium text-[var(--text-3)]">{t('canDebug.kpi.error')}</div>
          <div className="mt-1.5 text-2xl font-bold mono tabular-nums text-[var(--bad)]">
            {formatNumber(locale, stats.error, 0)}
          </div>
        </div>
        <div className="surface-card p-4">
          <div className="text-xs font-medium text-[var(--text-3)]">{t('canDebug.kpi.done')}</div>
          <div className="mt-1.5 text-2xl font-bold mono tabular-nums text-[var(--good)]">
            {formatNumber(locale, stats.done, 0)}
          </div>
        </div>
        <div className="surface-card p-4">
          <div className="text-xs font-medium text-[var(--text-3)]">{t('canDebug.kpi.stopped')}</div>
          <div className="mt-1.5 text-2xl font-bold mono tabular-nums text-[var(--watch)]">
            {formatNumber(locale, stats.stopped, 0)}
          </div>
        </div>
      </div>

      {error && (
        <Banner kind="bad" icon="alert">
          {t('common.error', { message: error })}
        </Banner>
      )}

      {/* Filter bar */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-1">
            {(['all', 'error', 'done', 'stopped'] as const).map((phase) => (
              <button
                key={phase}
                type="button"
                onClick={() => setPhaseFilter(phase)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-[6px] transition-colors ${
                  phaseFilter === phase
                    ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs'
                    : 'text-[var(--text-2)] hover:text-[var(--text)]'
                }`}
              >
                {t(`canDebug.phase.${phase}` as AdminKey)}
              </button>
            ))}
          </div>

          <input
            type="search"
            className="input-control !w-72 max-w-full"
            placeholder={t('canDebug.search')}
            aria-label={t('canDebug.search')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      </Card>

      {/* Master-detail sessions + trace viewer */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Sessions List */}
        <Card className="xl:col-span-5 !p-0 overflow-hidden">
          {loading && items.length === 0 ? (
            <p className="p-5 text-sm text-[var(--text-3)]">{t('common.loading')}</p>
          ) : items.length === 0 ? (
            <p className="p-5 text-sm text-[var(--text-3)]">{t('canDebug.empty')}</p>
          ) : (
            <div className="divide-y divide-[var(--border)] max-h-[680px] overflow-y-auto">
              {items.map((item) => {
                const active = selectedId === item.id;
                const vehicle =
                  [item.make, item.model, item.year].filter(Boolean).join(' ') || item.profileId || t('common.none');
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={`w-full text-left px-4 py-3.5 transition-colors space-y-1.5 ${
                      active ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--surface-2)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm text-[var(--text)] truncate">{vehicle}</span>
                      <StatusText tone={PHASE_TONE[item.phase]}>
                        {t(`canDebug.phase.${item.phase}` as AdminKey)}
                      </StatusText>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-3)] mono tabular-nums">
                      <span>{formatDateTime(locale, new Date(item.ts).toISOString())}</span>
                      <span>·</span>
                      <span>{t(`transport.${item.transport}` as AdminKey)}</span>
                      {item.profileId && (
                        <>
                          <span>·</span>
                          <span>{item.profileId}</span>
                        </>
                      )}
                      <span>·</span>
                      <span>{t('canDebug.entriesCount', { n: item.messageCount })}</span>
                    </div>
                    {item.errorMessage && (
                      <p className="text-xs text-[var(--bad)] truncate">{item.errorMessage}</p>
                    )}
                  </button>
                );
              })}
            </div>
          )}
          {total > items.length && (
            <div className="px-4 py-2.5 border-t border-[var(--border)] text-xs text-[var(--text-3)] mono tabular-nums">
              {items.length} / {total}
            </div>
          )}
        </Card>

        {/* Session Trace Detail */}
        <Card className="xl:col-span-7">
          {!selectedId ? (
            <p className="text-sm text-[var(--text-3)]">{t('canDebug.selectHint')}</p>
          ) : detailLoading && !detail ? (
            <p className="text-sm text-[var(--text-3)]">{t('common.loading')}</p>
          ) : detail ? (
            <div className="space-y-4">
              {/* Top metadata & action toolbar */}
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[var(--border)]">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-base font-bold text-[var(--text)]">
                      {[detail.make, detail.model, detail.year].filter(Boolean).join(' ') ||
                        detail.profileId ||
                        detail.id.slice(0, 8)}
                    </h2>
                    <StatusText tone={PHASE_TONE[detail.phase]}>
                      {t(`canDebug.phase.${detail.phase}` as AdminKey)}
                    </StatusText>
                  </div>
                  <div className="text-xs text-[var(--text-3)] mono tabular-nums">
                    {formatDateTime(locale, new Date(detail.ts).toISOString())} · {detail.id}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <a
                    href={adminApi.canDebugExportUrl(detail.id)}
                    download
                    className="btn-base btn-ink !min-h-[34px] !px-3 text-xs"
                  >
                    <Icon name="download" size={13} />
                    <span>{t('canDebug.exportTxt')}</span>
                  </a>

                  <button
                    type="button"
                    className="btn-base btn-secondary !min-h-[34px] !px-3 text-xs"
                    onClick={() => void copyDetailText()}
                  >
                    <Icon name="copy" size={13} />
                    <span>{copied ? t('common.copied') : t('canDebug.copyTxt')}</span>
                  </button>

                  {confirmDeleteId === detail.id ? (
                    <>
                      <button
                        type="button"
                        className="btn-base btn-danger !min-h-[34px] !px-2.5 text-xs"
                        disabled={busyId === detail.id}
                        onClick={() => void removeSession(detail.id)}
                      >
                        {t('canDebug.confirmDelete')}
                      </button>
                      <button
                        type="button"
                        className="btn-base btn-secondary !min-h-[34px] !px-2.5 text-xs"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        {t('common.cancel')}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn-base btn-secondary !min-h-[34px] !w-[34px] !p-0 text-[var(--text-2)] hover:text-[var(--bad)]"
                      title={t('common.delete')}
                      aria-label={t('common.delete')}
                      disabled={busyId === detail.id}
                      onClick={() => setConfirmDeleteId(detail.id)}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  )}
                </div>
              </div>

              {/* Metadata grid */}
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-xs border-b border-[var(--border)] pb-4">
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-3)]">{t('canDebug.meta.profile')}</dt>
                  <dd className="mono font-medium text-[var(--text)]">{detail.profileId ?? t('common.none')}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-3)]">{t('reports.adapter')}</dt>
                  <dd className="mono font-medium text-[var(--text)] truncate">
                    {t(`transport.${detail.transport}` as AdminKey)}
                    {detail.adapterName ? ` · ${detail.adapterName}` : ''}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-3)]">{t('canDebug.meta.adapter')}</dt>
                  <dd className="mono font-medium text-[var(--text)] truncate">
                    {detail.adapterFirmware ?? t('common.none')}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-3)]">{t('canDebug.meta.protocol')}</dt>
                  <dd className="mono font-medium text-[var(--text)] truncate">{detail.protocol ?? t('common.none')}</dd>
                </div>
                {detail.errorMessage && (
                  <div className="sm:col-span-2 flex justify-between gap-2 pt-1">
                    <dt className="text-[var(--bad)] font-medium shrink-0">{t('canDebug.meta.error')}</dt>
                    <dd className="mono text-[var(--bad)] text-right break-words">{detail.errorMessage}</dd>
                  </div>
                )}
              </dl>

              {/* Monospace CAN / OBD trace viewer */}
              {detail.entries.length === 0 ? (
                <p className="text-sm text-[var(--text-3)]">{t('canDebug.noEntries')}</p>
              ) : (
                <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] max-h-[480px] overflow-auto p-3 font-mono text-xs leading-relaxed space-y-1">
                  {detail.entries.map((entry, idx) => (
                    <TraceLine key={idx} entry={entry} />
                  ))}
                </div>
              )}
            </div>
          ) : null}
        </Card>
      </div>
    </div>
  );
}

function TraceLine({ entry }: { entry: CanDebugTraceEntry }) {
  const at = `+${String(entry.at ?? 0).padStart(6, '0')}ms`;

  if (entry.kind === 'tx') {
    return (
      <div className="flex items-start gap-2.5 text-[var(--text)]">
        <span className="text-[var(--text-3)] shrink-0 tabular-nums">{at}</span>
        <span className="font-bold text-[var(--accent)] w-12 shrink-0">TX &gt;</span>
        <span className="break-all font-semibold">{entry.cmd ?? ''}</span>
      </div>
    );
  }

  if (entry.kind === 'rx') {
    return (
      <div className="space-y-0.5">
        <div className="flex items-start gap-2.5 text-[var(--text-2)]">
          <span className="text-[var(--text-3)] shrink-0 tabular-nums">{at}</span>
          <span className="font-bold text-[var(--good)] w-12 shrink-0">RX &lt;</span>
          <span className="break-all">
            {entry.cmd ?? ''}
            {entry.durationMs !== undefined && (
              <span className="text-[var(--text-3)] ml-1.5 tabular-nums">({entry.durationMs}ms)</span>
            )}
            {(!entry.lines || entry.lines.length === 0) && <span className="text-[var(--text-3)] ml-1.5">(empty)</span>}
          </span>
        </div>
        {entry.lines && entry.lines.length > 0 && (
          <div className="pl-[7.5rem] space-y-0.5 text-[var(--text)]">
            {entry.lines.map((line, i) => (
              <div key={i} className="break-all">
                {line}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (entry.kind === 'frame') {
    return (
      <div className="flex items-start gap-2.5 text-[var(--text-2)]">
        <span className="text-[var(--text-3)] shrink-0 tabular-nums">{at}</span>
        <span className="font-bold text-[var(--info)] w-12 shrink-0">FRAME</span>
        <span className="break-all">{entry.text ?? ''}</span>
      </div>
    );
  }

  if (entry.kind === 'error') {
    return (
      <div className="flex items-start gap-2.5 text-[var(--bad)]">
        <span className="text-[var(--text-3)] shrink-0 tabular-nums">{at}</span>
        <span className="font-bold w-12 shrink-0">ERR !</span>
        <span className="break-words">
          {entry.cmd ? `${entry.cmd}: ` : ''}
          {entry.text ?? ''}
          {entry.durationMs !== undefined ? ` (${entry.durationMs}ms)` : ''}
        </span>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-2.5 text-[var(--text-3)]">
      <span className="shrink-0 tabular-nums">{at}</span>
      <span className="font-bold w-12 shrink-0">LOG</span>
      <span className="break-words text-[var(--text-2)]">{entry.text ?? ''}</span>
    </div>
  );
}
