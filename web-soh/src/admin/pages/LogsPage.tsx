import { Fragment, useEffect, useState } from 'react';
import { usePreferences } from '../../client/app/preferences';
import { Banner, Card, Icon } from '../../client/components/ui';
import { adminApi, type EventRecord } from '../api';
import { fmtTime } from '../format';
import { useDebounced } from '../hooks';
import { useAdminT, type AdminKey } from '../i18n';

const LEVELS = ['info', 'warn', 'error'] as const;
const TYPES = ['auth', 'scan', 'connect', 'report', 'admin', 'system'] as const;
const LEVEL_STATE = { info: 'info', warn: 'watch', error: 'bad' } as const;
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
    <div className="stack">
      <div className="row">
        <h1 className="admin-h1">{t('nav.logs')}</h1>
        <span className="spacer" />
        <label className="switch">
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
          {t('logs.autoRefresh')}
        </label>
        <button type="button" className="btn btn-sm" onClick={() => void load()}>
          <Icon name="refresh" size={15} />
          {t('common.refresh')}
        </button>
      </div>
      {error && (
        <Banner kind="bad" icon="alert">
          {t('common.error', { message: error })}
        </Banner>
      )}
      <Card>
        <div className="row filters">
          <input className="input" type="search" placeholder={t('common.search')} aria-label={t('common.search')} value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="select" value={level} aria-label={t('logs.level')} onChange={(e) => setLevel(e.target.value as typeof level)}>
            {LEVELS.map((l) => (
              <option key={l} value={l}>
                {t(`logs.level.${l}` as AdminKey)}
              </option>
            ))}
          </select>
          <select className="select" value={type} aria-label={t('logs.type')} onChange={(e) => setType(e.target.value)}>
            <option value="">{t('common.all')}</option>
            {TYPES.map((ty) => (
              <option key={ty} value={ty}>
                {t(`logs.type.${ty}` as AdminKey)}
              </option>
            ))}
          </select>
        </div>
        {items.length === 0 && <p className="faint">{t('logs.none')}</p>}
        {items.length > 0 && (
          <div className="table-wrap">
            <table className="table table-log">
              <thead>
                <tr>
                  <th>{t('logs.time')}</th>
                  <th>{t('logs.event')}</th>
                  <th>{t('logs.client')}</th>
                  <th>{t('logs.ip')}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((e) => (
                  <Fragment key={e.id}>
                    <tr className={e.data ? 'clickable' : undefined} onClick={() => e.data && setOpen(open === e.id ? null : e.id)}>
                      <td className="nowrap faint">{fmtTime(locale, e.ts)}</td>
                      <td>
                        <span className={`badge state-${LEVEL_STATE[e.level]}`}>{e.type}</span> {e.message}
                        {e.data && <span className="faint"> ▾</span>}
                      </td>
                      <td>{e.codeLabel ?? <span className="faint">{t('common.none')}</span>}</td>
                      <td className="mono faint">{e.ip ?? ''}</td>
                    </tr>
                    {open === e.id && e.data && (
                      <tr className="details">
                        <td colSpan={4}>
                          <pre>{JSON.stringify(e.data, null, 2)}</pre>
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
          <div className="row" style={{ marginTop: 12 }}>
            <button type="button" className="btn btn-sm" onClick={() => void load(items[items.length - 1]?.id)}>
              {t('common.loadMore')}
            </button>
          </div>
        )}
      </Card>
    </div>
  );
}
