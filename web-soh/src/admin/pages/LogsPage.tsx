import { Fragment, useEffect, useState } from 'react';
import { usePreferences } from '../../client/app/preferences';
import { Banner, Card, Icon, StatusText } from '../../client/components/ui';
import { adminApi, type EventRecord } from '../api';
import { fmtTime } from '../format';
import { useDebounced } from '../hooks';
import { useAdminT, type AdminKey } from '../i18n';

const LEVELS = ['info', 'warn', 'error'] as const;
const TYPES = ['auth', 'scan', 'connect', 'report', 'feedback', 'admin', 'system'] as const;
const LEVEL_TONE = { info: 'info', warn: 'watch', error: 'bad' } as const;
const PAGE = 100;

export function LogsPage() {
  const t = useAdminT();
  const { locale } = usePreferences();
  const [level, setLevel] = useState<(typeof LEVELS)[number]>('info');
  const [type, setType] = useState('');
  const [q, setQ] = useState('');
  const query = useDebounced(q);
  const [items, setItems] = useState<EventRecord[]>([]);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [auto, setAuto] = useState(false);
  const [open, setOpen] = useState<number | null>(null);

  const load = async (before?: number) => {
    try {
      const { items: page } = await adminApi.events({ level, type, q: query, before, limit: PAGE });
      setItems((current) => (before ? [...current, ...page] : page));
      setMore(page.length === PAGE);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [level, type, query]);

  useEffect(() => {
    if (!auto) return;
    const timer = setInterval(() => void load(), 10_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, level, type, query]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-[var(--text)]">{t('nav.logs')}</h1>
        <div className="flex items-center gap-3">
          <label className="inline-flex items-center gap-2 text-sm text-[var(--text-2)] cursor-pointer">
            <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
            <span>{t('logs.autoRefresh')}</span>
          </label>
          <button type="button" className="btn-base btn-secondary !min-h-[36px] !px-3 text-xs" onClick={() => void load()}>
            <Icon name="refresh" size={14} />
            {t('common.refresh')}
          </button>
        </div>
      </div>

      {error && (
        <Banner kind="bad" icon="alert">
          {t('common.error', { message: error })}
        </Banner>
      )}

      <Card>
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <input
            className="input-control flex-1 min-w-[220px]"
            type="search"
            placeholder={t('common.search')}
            aria-label={t('common.search')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <select className="input-control w-auto min-w-[130px]" value={level} aria-label={t('logs.level')} onChange={(e) => setLevel(e.target.value as typeof level)}>
            {LEVELS.map((l) => (
              <option key={l} value={l}>
                {t(`logs.level.${l}` as AdminKey)}
              </option>
            ))}
          </select>
          <select className="input-control w-auto min-w-[150px]" value={type} aria-label={t('logs.type')} onChange={(e) => setType(e.target.value)}>
            <option value="">{t('common.all')}</option>
            {TYPES.map((ty) => (
              <option key={ty} value={ty}>
                {t(`logs.type.${ty}` as AdminKey)}
              </option>
            ))}
          </select>
        </div>

        {items.length === 0 && <p className="text-sm text-[var(--text-3)]">{t('logs.none')}</p>}

        {items.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm border-collapse">
              <thead>
                <tr className="border-b border-[var(--border)] text-left text-xs uppercase tracking-wider text-[var(--text-3)]">
                  <th className="py-2.5 pr-3 font-semibold">{t('logs.time')}</th>
                  <th className="py-2.5 px-3 font-semibold">{t('logs.event')}</th>
                  <th className="py-2.5 px-3 font-semibold">{t('logs.client')}</th>
                  <th className="py-2.5 pl-3 font-semibold">{t('logs.ip')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {items.map((e) => (
                  <Fragment key={e.id}>
                    <tr
                      className={e.data ? 'cursor-pointer hover:bg-[var(--surface-2)]' : 'hover:bg-[var(--surface-2)]'}
                      onClick={() => e.data && setOpen(open === e.id ? null : e.id)}
                    >
                      <td className="py-2.5 pr-3 whitespace-nowrap mono text-xs text-[var(--text-3)]">{fmtTime(locale, e.ts)}</td>
                      <td className="py-2.5 px-3 text-[var(--text)]">
                        <span className="inline-flex flex-wrap items-center gap-2">
                          <StatusText tone={LEVEL_TONE[e.level]}>
                            <span className="mono">{e.type}</span>
                          </StatusText>
                          <span>{e.message}</span>
                          {e.data && <span className="text-[var(--text-3)]">▾</span>}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-[var(--text-2)]">{e.codeLabel ?? <span className="text-[var(--text-3)]">{t('common.none')}</span>}</td>
                      <td className="py-2.5 pl-3 mono text-xs text-[var(--text-3)]">{e.ip ?? ''}</td>
                    </tr>
                    {open === e.id && e.data && (
                      <tr>
                        <td colSpan={4} className="bg-[var(--surface-2)] p-3">
                          <pre className="m-0 mono text-xs text-[var(--text-2)] whitespace-pre-wrap break-words">{JSON.stringify(e.data, null, 2)}</pre>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {more && (
          <div className="mt-4 pt-4 border-t border-[var(--border)]">
            <button type="button" className="btn-base btn-secondary !min-h-[34px] !px-3 text-xs" onClick={() => void load(items[items.length - 1]?.id)}>
              {t('common.loadMore')}
            </button>
          </div>
        )}
      </Card>
    </div>
  );
}
