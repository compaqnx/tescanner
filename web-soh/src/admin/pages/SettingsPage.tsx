import { useEffect, useState, type FormEvent } from 'react';
import { Banner, Card, Icon } from '../../client/components/ui';
import { adminApi, type Settings } from '../api';
import { useLoad } from '../hooks';
import { useAdminT } from '../i18n';

const STORAGE = ['off', 'summary', 'full'] as const;

export function SettingsPage() {
  const t = useAdminT();
  const loaded = useLoad(() => adminApi.settings(), []);
  const system = useLoad(() => adminApi.system(), []);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [message, setMessage] = useState<{ kind: 'info' | 'bad'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (loaded.data) setDraft(loaded.data);
  }, [loaded.data]);

  if (!draft) {
    return loaded.error ? (
      <Banner kind="bad" icon="alert">
        {t('common.error', { message: loaded.error })}
      </Banner>
    ) : null;
  }

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => setDraft({ ...draft, [key]: value });
  const dirty = JSON.stringify(draft) !== JSON.stringify(loaded.data);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const saved = await adminApi.saveSettings(draft);
      loaded.setData(saved);
      setMessage({ kind: 'info', text: t('common.saved') });
    } catch (e) {
      setMessage({ kind: 'bad', text: t('common.error', { message: (e as Error).message }) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-[var(--text)]">{t('nav.settings')}</h1>

      {message && (
        <Banner kind={message.kind} icon={message.kind === 'info' ? 'check' : 'alert'}>
          {message.text}
        </Banner>
      )}

      <form className="space-y-6" onSubmit={save}>
        <Card title={t('settings.general')} icon="gear">
          <div className="space-y-1.5 max-w-md">
            <label htmlFor="company" className="block text-sm font-medium text-[var(--text-2)]">
              {t('settings.company')}
            </label>
            <input id="company" className="input-control" value={draft.companyName} maxLength={80} onChange={(e) => set('companyName', e.target.value)} />
            <p className="text-xs text-[var(--text-3)]">{t('settings.companyHint')}</p>
          </div>
        </Card>

        <Card title={t('settings.access')} icon="key">
          <div className="space-y-4">
            <label className="flex items-start gap-3 text-sm cursor-pointer">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-[var(--accent)]"
                checked={draft.requireCode}
                onChange={(e) => set('requireCode', e.target.checked)}
              />
              <span className="space-y-0.5">
                <strong className="block text-[var(--text)]">{t('settings.requireCode')}</strong>
                <span className="block text-xs text-[var(--text-2)]">{t('settings.requireCodeHint')}</span>
                {system.data?.accountsEnabled && (
                  <span className="block text-xs text-[var(--text-3)]">
                    {t(draft.requireCode ? 'settings.requireCodeAccounts' : 'settings.requireCodeVisitors')}
                  </span>
                )}
              </span>
            </label>

            <div className="space-y-1.5 max-w-xs">
              <label htmlFor="ttl" className="block text-sm font-medium text-[var(--text-2)]">
                {t('settings.sessionTtl')}
              </label>
              <input
                id="ttl"
                className="input-control mono"
                type="number"
                min={0.25}
                max={720}
                step={0.25}
                value={draft.sessionTtlHours}
                onChange={(e) => set('sessionTtlHours', Number(e.target.value))}
              />
            </div>
          </div>
        </Card>

        <Card title={t('settings.privacy')} icon="eye">
          <div className="space-y-5">
            <fieldset className="space-y-2.5">
              <legend className="text-sm font-semibold text-[var(--text)] mb-1">{t('settings.storage')}</legend>
              {STORAGE.map((s) => (
                <label key={s} className="flex items-start gap-3 text-sm text-[var(--text)] cursor-pointer">
                  <input
                    type="radio"
                    name="storage"
                    className="mt-1 h-4 w-4 accent-[var(--accent)]"
                    checked={draft.reportStorage === s}
                    onChange={() => set('reportStorage', s)}
                  />
                  <span>{t(`settings.storage.${s}`)}</span>
                </label>
              ))}
              <p className="text-xs text-[var(--text-3)]">{t('settings.storageHint')}</p>
            </fieldset>

            <div className="flex flex-wrap items-end gap-3 pt-2 border-t border-[var(--border)]">
              <div className="space-y-1.5 w-48">
                <label htmlFor="retention" className="block text-sm font-medium text-[var(--text-2)]">
                  {t('settings.retention')}
                </label>
                <input
                  id="retention"
                  className="input-control mono"
                  type="number"
                  min={1}
                  max={3650}
                  value={draft.retentionDays}
                  onChange={(e) => set('retentionDays', Math.round(Number(e.target.value)))}
                />
              </div>
              <button
                type="button"
                className="btn-base btn-secondary"
                disabled={dirty}
                onClick={() =>
                  adminApi
                    .purge()
                    .then((r) => setMessage({ kind: 'info', text: t('settings.purged', { reports: r.reports, events: r.events }) }))
                    .catch((e: Error) => setMessage({ kind: 'bad', text: e.message }))
                }
              >
                {t('settings.purgeNow')}
              </button>
            </div>
          </div>
        </Card>

        <Card title={t('settings.maintenance')} icon="alert">
          <div className="space-y-4">
            <label className="flex items-center gap-3 text-sm cursor-pointer">
              <input
                type="checkbox"
                className="h-4 w-4 accent-[var(--accent)]"
                checked={draft.maintenance}
                onChange={(e) => set('maintenance', e.target.checked)}
              />
              <strong className="text-[var(--text)]">{t('settings.maintenanceOn')}</strong>
            </label>
            <div className="space-y-1.5 max-w-xl">
              <label htmlFor="mmsg" className="block text-sm font-medium text-[var(--text-2)]">
                {t('settings.maintenanceMessage')}
              </label>
              <input id="mmsg" className="input-control" value={draft.maintenanceMessage} maxLength={300} onChange={(e) => set('maintenanceMessage', e.target.value)} />
            </div>
          </div>
        </Card>

        <div className={dirty ? 'sticky bottom-4 z-20 inline-flex items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2.5 shadow-lg' : 'flex items-center gap-2.5'}>
          <button type="submit" className="btn-base btn-primary" disabled={!dirty || busy}>
            <Icon name="check" size={15} />
            {t('common.save')}
          </button>
          {dirty && (
            <button type="button" className="btn-base btn-secondary" onClick={() => setDraft(loaded.data)}>
              {t('common.cancel')}
            </button>
          )}
        </div>
      </form>

      <PasswordCard />

      <Card title={t('settings.security')} icon="lock">
        {system.data && <p className="text-sm text-[var(--text-2)]">{system.data.adminIpRestricted ? t('settings.ipRestricted') : t('settings.ipOpen')}</p>}
      </Card>
    </div>
  );
}

function PasswordCard() {
  const t = useAdminT();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [result, setResult] = useState<{ kind: 'info' | 'bad'; text: string } | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await adminApi.changePassword(current, next);
      setCurrent('');
      setNext('');
      setResult({ kind: 'info', text: t('settings.passwordChanged') });
    } catch (e) {
      setResult({ kind: 'bad', text: t('common.error', { message: (e as Error).message }) });
    }
  };

  return (
    <Card title={t('settings.password')} icon="lock">
      <form className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end" onSubmit={submit}>
        <div className="md:col-span-4 space-y-1.5">
          <label htmlFor="pw-current" className="block text-xs font-medium text-[var(--text-2)]">
            {t('settings.currentPassword')}
          </label>
          <input
            id="pw-current"
            className="input-control"
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            required
          />
        </div>
        <div className="md:col-span-5 space-y-1.5">
          <label htmlFor="pw-next" className="block text-xs font-medium text-[var(--text-2)]">
            {t('settings.newPassword')}
          </label>
          <input
            id="pw-next"
            className="input-control"
            type="password"
            autoComplete="new-password"
            minLength={12}
            value={next}
            onChange={(e) => setNext(e.target.value)}
            required
          />
        </div>
        <div className="md:col-span-3">
          <button type="submit" className="btn-base btn-secondary w-full" disabled={!current || next.length < 12}>
            {t('settings.changePassword')}
          </button>
        </div>
      </form>
      {result && (
        <Banner kind={result.kind} icon={result.kind === 'info' ? 'check' : 'alert'} className="mt-4">
          {result.text}
        </Banner>
      )}
    </Card>
  );
}
