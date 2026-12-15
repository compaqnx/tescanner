import { useState } from 'react';
import { usePreferences } from '../../client/app/preferences';
import { Banner, Card, Icon, StatusText } from '../../client/components/ui';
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
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-[var(--text)]">{t('nav.users')}</h1>
        <form
          className="flex items-center gap-2 w-full sm:w-auto"
          onSubmit={(event) => {
            event.preventDefault();
            setSearch(q.trim());
          }}
        >
          <input
            className="input-control flex-1 sm:w-64"
            placeholder={t('users.search')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            maxLength={80}
          />
          <button type="submit" className="btn-base btn-secondary">
            <Icon name="eye" size={15} />
            {t('common.search')}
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
          <p className="my-1.5">{t('users.resetLinkHint')}</p>
          <input className="input-control mono my-2" readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} />
          <button type="button" className="btn-base btn-secondary !min-h-[34px] text-xs" onClick={() => setLink(null)}>
            {t('common.cancel')}
          </button>
        </Banner>
      )}

      <Card
        title={t('users.title')}
        icon="key"
        actions={<span className="text-xs font-medium text-[var(--text-3)]">{t('users.count', { n: users.data?.total ?? 0 })}</span>}
      >
        {users.data && users.data.items.length === 0 ? (
          <p className="text-sm text-[var(--text-3)]">{t('users.none')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-[var(--border)] text-left text-xs uppercase tracking-wider text-[var(--text-3)]">
                  <th className="py-2.5 pr-3 font-semibold">{t('users.email')}</th>
                  <th className="py-2.5 px-3 font-semibold">{t('users.signIn')}</th>
                  <th className="py-2.5 px-3 font-semibold">{t('users.created')}</th>
                  <th className="py-2.5 px-3 text-right font-semibold">{t('users.scans')}</th>
                  <th className="py-2.5 pl-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {users.data?.items.map((user: AdminUser) => (
                  <tr key={user.id} className="hover:bg-[var(--surface-2)]">
                    <td className="py-3 pr-3">
                      <div className="font-semibold text-[var(--text)]">{user.email}</div>
                      {user.name && <div className="text-xs text-[var(--text-2)]">{user.name}</div>}
                      <div className="flex flex-wrap items-center gap-3 mt-1">
                        <StatusText tone={user.emailVerified ? 'good' : 'watch'}>
                          {t(user.emailVerified ? 'users.verified' : 'users.unverified')}
                        </StatusText>
                        {user.blockedAt !== null && <StatusText tone="bad">{t('users.blocked')}</StatusText>}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-[var(--text-2)]">
                      {[user.hasPassword ? t('users.password') : null, ...user.providers].filter(Boolean).join(', ') || '—'}
                    </td>
                    <td className="py-3 px-3 text-[var(--text-2)] whitespace-nowrap">{fmtDate(locale, user.createdAt)}</td>
                    <td className="py-3 px-3 text-right mono">
                      <div className="font-semibold text-[var(--text)]">{fmtNumber(locale, user.reports)}</div>
                      {user.lastReportAt && <div className="text-xs text-[var(--text-3)]">{fmtDate(locale, user.lastReportAt)}</div>}
                    </td>
                    <td className="py-3 pl-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          className="btn-base btn-secondary !min-h-[32px] !px-2.5 text-xs"
                          onClick={() => void act(async () => adminApi.setUserBlocked(user.id, user.blockedAt === null))}
                        >
                          {t(user.blockedAt === null ? 'users.block' : 'users.unblock')}
                        </button>
                        <button
                          type="button"
                          className="btn-base btn-secondary !min-h-[32px] !px-2.5 text-xs"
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
                          className="btn-base btn-danger !min-h-[32px] !w-[32px] !p-0"
                          title={t('common.delete')}
                          aria-label={t('common.delete')}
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
