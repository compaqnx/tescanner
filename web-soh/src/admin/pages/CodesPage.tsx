import { useState, type FormEvent } from 'react';
import { usePreferences } from '../../client/app/preferences';
import { Banner, Card, Icon } from '../../client/components/ui';
import { adminApi, type AccessCode } from '../api';
import { fmtDate, fmtDateTime, fromDateInput, toDateInput } from '../format';
import { useLoad } from '../hooks';
import { useAdminT } from '../i18n';

const STATUS_STATE: Record<AccessCode['status'], string> = { active: 'good', expired: 'watch', exhausted: 'watch', revoked: 'bad' };

export function CodesPage() {
  const t = useAdminT();
  const codes = useLoad(() => adminApi.codes(), []);
  const settings = useLoad(() => adminApi.settings(), []);
  const [created, setCreated] = useState<{ code: string; label: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const act = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
      await codes.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="stack">
      <div className="row">
        <h1 className="admin-h1">{t('nav.codes')}</h1>
        <span className="spacer" />
        <button
          type="button"
          className="btn"
          onClick={() => {
            if (!window.confirm(t('codes.confirmSignOutAll'))) return;
            void act(async () => {
              await adminApi.signOutAllClients();
              setNotice(t('codes.signedOutAll'));
            });
          }}
        >
          <Icon name="logout" size={16} />
          {t('codes.signOutAll')}
        </button>
      </div>
      {settings.data && !settings.data.requireCode && (
        <Banner kind="warn" icon="alert">
          {t('codes.openMode')}
        </Banner>
      )}
      {notice && (
        <Banner kind="info" icon="check">
          {notice}
        </Banner>
      )}
      {(error || codes.error) && (
        <Banner kind="bad" icon="alert">
          {t('common.error', { message: error ?? codes.error ?? '' })}
        </Banner>
      )}

      {created ? (
        <NewCode code={created.code} label={created.label} onClose={() => setCreated(null)} />
      ) : (
        <CreateForm
          onCreate={(input) =>
            act(async () => {
              const result = await adminApi.createCode(input);
              setCreated({ code: result.code, label: result.record.label });
            })
          }
        />
      )}

      <Card title={t('codes.list')} icon="key">
        {codes.data && codes.data.items.length === 0 && <p className="faint">{t('codes.none')}</p>}
        {codes.data && codes.data.items.length > 0 && (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('codes.label')}</th>
                  <th>{t('codes.code')}</th>
                  <th>{t('codes.status')}</th>
                  <th className="num">{t('codes.uses')}</th>
                  <th>{t('codes.lastUsed')}</th>
                  <th>{t('codes.expires')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {codes.data.items.map((code) => (
                  <CodeRow key={code.id} code={code} act={act} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function CreateForm({ onCreate }: { onCreate(input: { label: string; expiresAt: number | null; maxUses: number | null }): Promise<void> }) {
  const t = useAdminT();
  const [label, setLabel] = useState('');
  const [expires, setExpires] = useState('');
  const [maxUses, setMaxUses] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    await onCreate({ label: label.trim(), expiresAt: fromDateInput(expires), maxUses: maxUses ? Number(maxUses) : null });
    setBusy(false);
    setLabel('');
    setExpires('');
    setMaxUses('');
  };

  return (
    <Card title={t('codes.create')} icon="plus">
      <p className="muted" style={{ marginTop: 0 }}>
        {t('codes.createHint')}
      </p>
      <form className="form-grid" onSubmit={submit}>
        <div className="field">
          <label htmlFor="code-label">{t('codes.label')}</label>
          <input id="code-label" className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t('codes.labelPlaceholder')} required maxLength={80} />
        </div>
        <div className="field">
          <label htmlFor="code-expires">{t('codes.expires')}</label>
          <input id="code-expires" className="input" type="date" value={expires} min={toDateInput(Date.now())} onChange={(e) => setExpires(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="code-max">{t('codes.maxUses')}</label>
          <input id="code-max" className="input" type="number" min={1} max={1000000} value={maxUses} onChange={(e) => setMaxUses(e.target.value)} placeholder={t('common.unlimited')} />
        </div>
        <div className="field form-submit">
          <button type="submit" className="btn btn-primary" disabled={busy || !label.trim()}>
            <Icon name="key" size={16} />
            {t('codes.generate')}
          </button>
        </div>
      </form>
    </Card>
  );
}

function NewCode({ code, label, onClose }: { code: string; label: string; onClose(): void }) {
  const t = useAdminT();
  const [copied, setCopied] = useState<'code' | 'text' | null>(null);
  const url = window.location.origin;
  const text = t('codes.shareText', { url, code });
  const copy = (value: string, which: 'code' | 'text') => {
    void navigator.clipboard?.writeText(value).then(() => {
      setCopied(which);
      setTimeout(() => setCopied(null), 2000);
    });
  };
  return (
    <section className="card new-code">
      <div className="card-title">
        <Icon name="check" />
        <h2>{t('codes.newTitle', { label })}</h2>
      </div>
      <div className="row">
        <code className="code-big">{code}</code>
        <button type="button" className="btn" onClick={() => copy(code, 'code')}>
          <Icon name={copied === 'code' ? 'check' : 'copy'} size={16} />
          {copied === 'code' ? t('common.copied') : t('common.copy')}
        </button>
      </div>
      <p className="faint">{t('codes.newHint')}</p>
      <div className="field">
        <label>{t('codes.share')}</label>
        <div className="row">
          <span className="share-text">{text}</span>
          <button type="button" className="btn" onClick={() => copy(text, 'text')}>
            <Icon name={copied === 'text' ? 'check' : 'copy'} size={16} />
            {copied === 'text' ? t('common.copied') : t('common.copy')}
          </button>
        </div>
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        <button type="button" className="btn btn-primary" onClick={onClose}>
          {t('codes.create')}
        </button>
      </div>
    </section>
  );
}

function CodeRow({ code, act }: { code: AccessCode; act(action: () => Promise<unknown>): Promise<void> }) {
  const t = useAdminT();
  const { locale } = usePreferences();
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(code.label);
  const [expires, setExpires] = useState(toDateInput(code.expiresAt));
  const [maxUses, setMaxUses] = useState(code.maxUses ? String(code.maxUses) : '');

  if (editing) {
    return (
      <tr className="editing">
        <td>
          <input className="input input-sm" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} aria-label={t('codes.label')} />
        </td>
        <td className="mono faint">••••{code.hint}</td>
        <td />
        <td className="num">
          <input className="input input-sm" type="number" min={1} value={maxUses} onChange={(e) => setMaxUses(e.target.value)} placeholder="∞" aria-label={t('codes.maxUses')} />
        </td>
        <td />
        <td>
          <input className="input input-sm" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} aria-label={t('codes.expires')} />
        </td>
        <td className="actions-cell">
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={!label.trim()}
            onClick={() =>
              void act(() => adminApi.updateCode(code.id, { label: label.trim(), expiresAt: fromDateInput(expires), maxUses: maxUses ? Number(maxUses) : null })).then(() =>
                setEditing(false),
              )
            }
          >
            {t('common.save')}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setEditing(false)}>
            {t('common.cancel')}
          </button>
        </td>
      </tr>
    );
  }

  return (
    <tr>
      <td>
        <strong>{code.label}</strong>
        <div className="faint">
          {t('codes.created')} {fmtDate(locale, code.createdAt)}
          {code.source === 'env' && ` · ${t('codes.fromEnv')}`}
        </div>
      </td>
      <td className="mono faint">••••{code.hint}</td>
      <td>
        <span className={`badge state-${STATUS_STATE[code.status]}`}>{t(`codes.status.${code.status}`)}</span>
      </td>
      <td className="num">
        {code.uses}
        {code.maxUses ? ` / ${code.maxUses}` : ''}
      </td>
      <td>{code.lastUsedAt ? fmtDateTime(locale, code.lastUsedAt) : <span className="faint">{t('common.never')}</span>}</td>
      <td>{code.expiresAt ? fmtDate(locale, code.expiresAt) : <span className="faint">{t('common.never')}</span>}</td>
      <td className="actions-cell">
        <button type="button" className="btn btn-icon btn-sm" title={t('common.edit')} aria-label={t('common.edit')} onClick={() => setEditing(true)}>
          <Icon name="pencil" size={15} />
        </button>
        {code.revokedAt === null ? (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              if (window.confirm(t('codes.confirmRevoke', { label: code.label }))) void act(() => adminApi.updateCode(code.id, { revoked: true }));
            }}
          >
            {t('codes.revoke')}
          </button>
        ) : (
          <button type="button" className="btn btn-sm" onClick={() => void act(() => adminApi.updateCode(code.id, { revoked: false }))}>
            {t('codes.restore')}
          </button>
        )}
        <button
          type="button"
          className="btn btn-icon btn-sm btn-danger"
          title={t('common.delete')}
          aria-label={t('common.delete')}
          onClick={() => {
            if (window.confirm(t('codes.confirmDelete', { label: code.label }))) void act(() => adminApi.deleteCode(code.id));
          }}
        >
          <Icon name="trash" size={15} />
        </button>
      </td>
    </tr>
  );
}
