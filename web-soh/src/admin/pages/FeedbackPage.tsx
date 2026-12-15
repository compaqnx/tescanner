import { useCallback, useEffect, useState } from 'react';
import { formatDateTime, formatNumber } from '../../shared/i18n';
import { usePreferences } from '../../client/app/preferences';
import { Banner, Card, Icon, StatusText } from '../../client/components/ui';
import { adminApi, type FeedbackKind, type FeedbackRecord, type FeedbackStats, type FeedbackStatus } from '../api';
import { useAdminT, type AdminKey } from '../i18n';

const STATUSES: FeedbackStatus[] = ['open', 'acknowledged', 'resolved'];

const STATUS_TONE: Record<FeedbackStatus, 'bad' | 'watch' | 'good'> = {
  open: 'bad',
  acknowledged: 'watch',
  resolved: 'good',
};

export function FeedbackPage() {
  const t = useAdminT();
  const { locale } = usePreferences();
  const [kindFilter, setKindFilter] = useState<'all' | FeedbackKind>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | FeedbackStatus>('all');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<FeedbackRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<FeedbackStats>({
    likes: 0,
    issues: 0,
    openIssues: 0,
    acknowledgedIssues: 0,
    resolvedIssues: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.feedback({
        kind: kindFilter === 'all' ? undefined : kindFilter,
        status: statusFilter === 'all' ? undefined : statusFilter,
        q: q.trim() || undefined,
        limit: 100,
      });
      setItems(res.items);
      setTotal(res.total);
      setStats(res.stats);
      setNotes((prev) => {
        const next: Record<string, string> = { ...prev };
        for (const item of res.items) {
          if (!(item.id in next)) next[item.id] = item.adminNote ?? '';
        }
        return next;
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [kindFilter, statusFilter, q]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, 150);
    return () => clearTimeout(timer);
  }, [load]);

  const updateRow = async (id: string, patch: { status?: FeedbackStatus; adminNote?: string | null }) => {
    setSavingId(id);
    setError(null);
    try {
      const updated = await adminApi.updateFeedback(id, patch);
      setItems((prev) => prev.map((row) => (row.id === id ? updated : row)));
      setNotes((prev) => ({ ...prev, [id]: updated.adminNote ?? '' }));
      // Refresh KPI counts
      const refreshed = await adminApi.feedback({
        kind: kindFilter === 'all' ? undefined : kindFilter,
        status: statusFilter === 'all' ? undefined : statusFilter,
        q: q.trim() || undefined,
        limit: 100,
      });
      setStats(refreshed.stats);
      setItems(refreshed.items);
      setTotal(refreshed.total);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSavingId(null);
    }
  };

  const removeRow = async (id: string) => {
    setConfirmDeleteId(null);
    setSavingId(id);
    setError(null);
    try {
      await adminApi.deleteFeedback(id);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[var(--text)]">{t('feedback.title')}</h1>
          <p className="text-sm text-[var(--text-2)] mt-0.5">{t('feedback.subtitle')}</p>
        </div>
        <button type="button" className="btn-base btn-secondary" onClick={() => void load()} disabled={loading}>
          <Icon name="refresh" size={15} />
          <span>{t('common.refresh')}</span>
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className="surface-card p-4">
          <div className="text-xs font-medium text-[var(--text-3)]">{t('feedback.kpi.likes')}</div>
          <div className="mt-1.5 text-2xl font-bold mono tabular-nums text-[var(--good)]">
            {formatNumber(locale, stats.likes, 0)}
          </div>
        </div>
        <div className="surface-card p-4">
          <div className="text-xs font-medium text-[var(--text-3)]">{t('feedback.kpi.open')}</div>
          <div className="mt-1.5 text-2xl font-bold mono tabular-nums text-[var(--bad)]">
            {formatNumber(locale, stats.openIssues, 0)}
          </div>
        </div>
        <div className="surface-card p-4">
          <div className="text-xs font-medium text-[var(--text-3)]">{t('feedback.kpi.acknowledged')}</div>
          <div className="mt-1.5 text-2xl font-bold mono tabular-nums text-[var(--watch)]">
            {formatNumber(locale, stats.acknowledgedIssues, 0)}
          </div>
        </div>
        <div className="surface-card p-4">
          <div className="text-xs font-medium text-[var(--text-3)]">{t('feedback.kpi.resolved')}</div>
          <div className="mt-1.5 text-2xl font-bold mono tabular-nums text-[var(--text)]">
            {formatNumber(locale, stats.resolvedIssues, 0)}
          </div>
        </div>
      </div>

      {error && (
        <Banner kind="bad" icon="alert">
          {t('common.error', { message: error })}
        </Banner>
      )}

      {/* Filter Bar */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-1">
            {(['all', 'issue', 'like'] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                onClick={() => setKindFilter(kind)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-[6px] transition-colors ${
                  kindFilter === kind
                    ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs'
                    : 'text-[var(--text-2)] hover:text-[var(--text)]'
                }`}
              >
                {t(`feedback.filter.${kind}` as AdminKey)}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 flex-1 justify-end min-w-[240px]">
            <select
              className="input-control !w-auto min-w-[140px]"
              value={statusFilter}
              aria-label={t('feedback.status.all')}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | FeedbackStatus)}
            >
              <option value="all">{t('feedback.status.all')}</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`feedback.status.${s}` as AdminKey)}
                </option>
              ))}
            </select>

            <input
              type="search"
              className="input-control !w-64 max-w-full"
              placeholder={t('feedback.search')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </div>

        <div className="mt-4 pt-4 border-t border-[var(--border)]">
          {loading && items.length === 0 ? (
            <p className="text-sm text-[var(--text-3)]">{t('common.loading')}</p>
          ) : items.length === 0 ? (
            <p className="text-sm text-[var(--text-3)]">{t('feedback.none')}</p>
          ) : (
            <div className="divide-y divide-[var(--border)]">
              {items.map((item) => {
                const isIssue = item.kind === 'issue';
                const vehicle = [item.make, item.model, item.year].filter(Boolean).join(' ') || item.profileId || '—';
                const noteVal = notes[item.id] ?? item.adminNote ?? '';
                const noteDirty = noteVal.trim() !== (item.adminNote ?? '').trim();
                const busy = savingId === item.id;
                const confirmingDelete = confirmDeleteId === item.id;

                return (
                  <article key={item.id} className="py-4 first:pt-0 last:pb-0 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--text)]">
                            <Icon
                              name={isIssue ? 'flag' : 'heart'}
                              size={14}
                              className={isIssue ? 'text-[var(--watch)]' : 'text-[var(--good)]'}
                            />
                            <span>{t(isIssue ? 'feedback.kind.issue' : 'feedback.kind.like')}</span>
                          </span>

                          {item.category && (
                            <span className="text-xs font-medium text-[var(--text-2)]">
                              · {t(`feedback.category.${item.category}` as AdminKey)}
                            </span>
                          )}

                          {isIssue && (
                            <StatusText tone={STATUS_TONE[item.status]}>
                              {t(`feedback.status.${item.status}` as AdminKey)}
                            </StatusText>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--text-3)] mono tabular-nums">
                          <span>{formatDateTime(locale, new Date(item.ts).toISOString())}</span>
                          <span>·</span>
                          <span className="text-[var(--text-2)] font-medium">{vehicle}</span>
                          {item.transport && (
                            <>
                              <span>·</span>
                              <span>{item.transport}</span>
                            </>
                          )}
                          {item.soh !== null && (
                            <>
                              <span>·</span>
                              <span>SOH {formatNumber(locale, item.soh, 1)}%</span>
                            </>
                          )}
                          {item.scanId && (
                            <>
                              <span>·</span>
                              <span>
                                {t('feedback.scanRef')} {item.scanId.slice(0, 8)}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {isIssue && (
                          <select
                            className="input-control !w-auto !min-h-[34px] !py-1 text-xs"
                            value={item.status}
                            disabled={busy}
                            onChange={(e) => void updateRow(item.id, { status: e.target.value as FeedbackStatus })}
                          >
                            {STATUSES.map((s) => (
                              <option key={s} value={s}>
                                {t(`feedback.status.${s}` as AdminKey)}
                              </option>
                            ))}
                          </select>
                        )}

                        {confirmingDelete ? (
                          <>
                            <button
                              type="button"
                              className="btn-base btn-danger !min-h-[34px] !px-2.5 text-xs"
                              disabled={busy}
                              onClick={() => void removeRow(item.id)}
                            >
                              {t('feedback.confirmDelete')}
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
                            disabled={busy}
                            onClick={() => setConfirmDeleteId(item.id)}
                          >
                            <Icon name="trash" size={14} />
                          </button>
                        )}
                      </div>
                    </div>

                    {item.message && (
                      <p className="text-sm text-[var(--text)] bg-[var(--surface-2)] rounded-[6px] border border-[var(--border)] px-3.5 py-2.5 whitespace-pre-wrap">
                        {item.message}
                      </p>
                    )}

                    {item.contactEmail && (
                      <div className="text-xs text-[var(--text-2)]">
                        <span className="text-[var(--text-3)]">{t('feedback.contact')}: </span>
                        <a href={`mailto:${item.contactEmail}`} className="mono text-[var(--accent)] hover:underline">
                          {item.contactEmail}
                        </a>
                      </div>
                    )}

                    {isIssue && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <input
                          type="text"
                          className="input-control !min-h-[34px] !py-1 text-xs flex-1 min-w-[200px]"
                          aria-label={t('feedback.adminNote')}
                          placeholder={t('feedback.adminNotePlaceholder')}
                          maxLength={1000}
                          value={noteVal}
                          onChange={(e) => setNotes((prev) => ({ ...prev, [item.id]: e.target.value }))}
                        />
                        {noteDirty && (
                          <button
                            type="button"
                            className="btn-base btn-primary !min-h-[34px] !px-3 text-xs"
                            disabled={busy}
                            onClick={() => void updateRow(item.id, { adminNote: noteVal })}
                          >
                            {t('feedback.saveNote')}
                          </button>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          {total > items.length && (
            <p className="mt-4 text-xs text-[var(--text-3)] mono tabular-nums">
              {items.length} / {total}
            </p>
          )}
        </div>
      </Card>
    </div>
  );
}
