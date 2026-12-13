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

  if (!draft) return loaded.error ? <Banner kind="bad" icon="alert">{t('common.error', { message: loaded.error })}</Banner> : null;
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
    <div className="stack">
      <h1 className="admin-h1">{t('nav.settings')}</h1>
      {message && (
        <Banner kind={message.kind} icon={message.kind === 'info' ? 'check' : 'alert'}>
          {message.text}
        </Banner>
      )}
      <form className="stack" onSubmit={save}>
        <Card title={t('settings.general')} icon="gear">
          <div className="field">
            <label htmlFor="company">{t('settings.company')}</label>
            <input id="company" className="input" value={draft.companyName} maxLength={80} onChange={(e) => set('companyName', e.target.value)} />
            <span className="faint">{t('settings.companyHint')}</span>
          </div>
        </Card>

        <Card title={t('settings.access')} icon="key">
          <div className="stack">
            <label className="switch">
              <input type="checkbox" checked={draft.requireCode} onChange={(e) => set('requireCode', e.target.checked)} />
              <span>
                <strong>{t('settings.requireCode')}</strong>
                <span className="faint block">{t('settings.requireCodeHint')}</span>
                {system.data?.accountsEnabled && (
                  <span className="faint block">{t(draft.requireCode ? 'settings.requireCodeAccounts' : 'settings.requireCodeVisitors')}</span>
                )}
              </span>
            </label>
            <div className="field narrow">
              <label htmlFor="ttl">{t('settings.sessionTtl')}</label>
              <input id="ttl" className="input" type="number" min={0.25} max={720} step={0.25} value={draft.sessionTtlHours} onChange={(e) => set('sessionTtlHours', Number(e.target.value))} />
            </div>
          </div>
        </Card>

        <Card title={t('settings.privacy')} icon="eye">
          <div className="stack">
            <fieldset className="radio-group">
              <legend>{t('settings.storage')}</legend>
              {STORAGE.map((s) => (
                <label key={s} className="radio">
                  <input type="radio" name="storage" checked={draft.reportStorage === s} onChange={() => set('reportStorage', s)} />
                  {t(`settings.storage.${s}`)}
                </label>
              ))}
              <span className="faint">{t('settings.storageHint')}</span>
            </fieldset>
            <div className="row">
              <div className="field narrow">
                <label htmlFor="retention">{t('settings.retention')}</label>
                <input id="retention" className="input" type="number" min={1} max={3650} value={draft.retentionDays} onChange={(e) => set('retentionDays', Math.round(Number(e.target.value)))} />
              </div>
              <button
                type="button"
                className="btn btn-sm purge-btn"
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
          <div className="stack">
            <label className="switch">
              <input type="checkbox" checked={draft.maintenance} onChange={(e) => set('maintenance', e.target.checked)} />
              <strong>{t('settings.maintenanceOn')}</strong>
            </label>
            <div className="field">
              <label htmlFor="mmsg">{t('settings.maintenanceMessage')}</label>
              <input id="mmsg" className="input" value={draft.maintenanceMessage} maxLength={300} onChange={(e) => set('maintenanceMessage', e.target.value)} />
            </div>
          </div>
        </Card>

        <div className={`row${dirty ? ' sticky-save' : ''}`}>
          <button type="submit" className="btn btn-primary" disabled={!dirty || busy}>
            <Icon name="check" size={16} />
            {t('common.save')}
          </button>
          {dirty && (
            <button type="button" className="btn" onClick={() => setDraft(loaded.data)}>
              {t('common.cancel')}
            </button>
          )}
        </div>
      </form>

      <PasswordCard />

      <Card title={t('settings.security')} icon="lock">
        {system.data && <p className="muted" style={{ margin: 0 }}>{system.data.adminIpRestricted ? t('settings.ipRestricted') : t('settings.ipOpen')}</p>}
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
      <form className="form-grid" onSubmit={submit}>
        <div className="field">
          <label htmlFor="pw-current">{t('settings.currentPassword')}</label>
          <input id="pw-current" className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="pw-next">{t('settings.newPassword')}</label>
          <input id="pw-next" className="input" type="password" autoComplete="new-password" minLength={12} value={next} onChange={(e) => setNext(e.target.value)} required />
        </div>
        <div className="field form-submit">
          <button type="submit" className="btn" disabled={!current || next.length < 12}>
            {t('settings.changePassword')}
          </button>
        </div>
      </form>
      {result && (
        <div style={{ marginTop: 12 }}>
          <Banner kind={result.kind} icon={result.kind === 'info' ? 'check' : 'alert'}>
            {result.text}
          </Banner>
        </div>
      )}
    </Card>
  );
}
