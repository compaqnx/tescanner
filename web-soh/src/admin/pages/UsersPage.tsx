/** Personal accounts: find one, block it, delete it, or hand out a reset link. */
import { useState } from 'react';
import { usePreferences } from '../../client/app/preferences';
import { Banner, Card, Icon } from '../../client/components/ui';
import { adminApi, type AdminUser } from '../api';
import { fmtDate, fmtNumber } from '../format';
import { useLoad } from '../hooks';
import { useAdminT } from '../i18n';

export function UsersPage() {
  const t = useAdminT();
  const { locale } = usePreferences();
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const users = useLoad(() => adminApi.users({ q: search || undefined, limit: 200 }), [search]);
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const act = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
      users.reload();
    } catch (problem) {
      setError((problem as Error).message);
    }
  };

  return (
    <div className="stack">
      <div className="row">
        <h1 className="admin-h1">{t('nav.users')}</h1>
        <span className="spacer" />
        <form
          className="row"
          style={{ gap: 8 }}
          onSubmit={(event) => {
            event.preventDefault();
            setSearch(q.trim());
          }}
        >
          <input className="input" placeholder={t('users.search')} value={q} onChange={(e) => setQ(e.target.value)} maxLength={80} />
          <button type="submit" className="btn">
            <Icon name="eye" size={16} /> {t('common.search')}
          </button>
        </form>
      </div>

      {(error || users.error) && (
        <Banner kind="bad" icon="alert">
          {t('common.error', { message: error ?? users.error ?? '' })}
        </Banner>
      )}

      {link && (
        <Banner kind="warn" icon="key" title={t('users.resetLinkFor', { email: link.email })}>
          <p style={{ margin: '4px 0' }}>{t('users.resetLinkHint')}</p>
          <input className="input mono" readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} />
          <button type="button" className="btn" style={{ marginTop: 8 }} onClick={() => setLink(null)}>
            {t('common.cancel')}
          </button>
        </Banner>
      )}

      <Card title={t('users.title')} icon="key" actions={<span className="faint">{t('users.count', { n: users.data?.total ?? 0 })}</span>}>
        {users.data && users.data.items.length === 0 ? (
          <p className="faint">{t('users.none')}</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('users.email')}</th>
                  <th>{t('users.signIn')}</th>
                  <th>{t('users.created')}</th>
                  <th>{t('users.scans')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {users.data?.items.map((user: AdminUser) => (
                  <tr key={user.id}>
                    <td>
                      <strong>{user.email}</strong>
                      {user.name ? <div className="faint">{user.name}</div> : null}
                      <div className="row" style={{ gap: 6, marginTop: 4 }}>
                        <span className={`badge ${user.emailVerified ? 'state-good' : 'state-watch'}`}>
                          {t(user.emailVerified ? 'users.verified' : 'users.unverified')}
                        </span>
                        {user.blockedAt !== null && <span className="badge state-bad">{t('users.blocked')}</span>}
                      </div>
                    </td>
                    <td>
                      {[user.hasPassword ? t('users.password') : null, ...user.providers].filter(Boolean).join(', ') || '—'}
                    </td>
                    <td>{fmtDate(locale, user.createdAt)}</td>
                    <td>
                      {fmtNumber(locale, user.reports)}
                      {user.lastReportAt ? <div className="faint">{fmtDate(locale, user.lastReportAt)}</div> : null}
                    </td>
                    <td>
                      <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => void act(async () => adminApi.setUserBlocked(user.id, user.blockedAt === null))}
                        >
                          {t(user.blockedAt === null ? 'users.block' : 'users.unblock')}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() =>
                            void act(async () => {
                              const result = await adminApi.resetLink(user.id);
                              setLink({ email: user.email, url: result.url });
                            })
                          }
                        >
                          {t('users.resetLink')}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() => {
                            if (window.confirm(t('users.deleteConfirm', { email: user.email }))) void act(async () => adminApi.deleteUser(user.id));
                          }}
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
