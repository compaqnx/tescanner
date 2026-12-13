import { useState, type FormEvent } from 'react';
import { usePreferences } from '../../client/app/preferences';
import { Banner, Card, Icon, StatusText } from '../../client/components/ui';
import { adminApi, type AccessCode } from '../api';
import { fmtDate, fmtDateTime, fromDateInput, toDateInput } from '../format';
import { useLoad } from '../hooks';
import { useAdminT } from '../i18n';

const STATUS_TONE: Record<AccessCode['status'], 'good' | 'watch' | 'bad'> = {
  active: 'good',
  expired: 'watch',
  exhausted: 'watch',
  revoked: 'bad',
};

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
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-[var(--text)]">{t('nav.codes')}</h1>
        <button
          type="button"
          className="btn-base btn-secondary"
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
        {codes.data && codes.data.items.length === 0 && <p className="text-sm text-[var(--text-3)]">{t('codes.none')}</p>}
        {codes.data && codes.data.items.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-[var(--border)] text-left text-xs uppercase tracking-wider text-[var(--text-3)]">
                  <th className="py-2.5 pr-3 font-semibold">{t('codes.label')}</th>
                  <th className="py-2.5 px-3 font-semibold">{t('codes.code')}</th>
                  <th className="py-2.5 px-3 font-semibold">{t('codes.status')}</th>
                  <th className="py-2.5 px-3 text-right font-semibold">{t('codes.uses')}</th>
                  <th className="py-2.5 px-3 font-semibold">{t('codes.lastUsed')}</th>
                  <th className="py-2.5 px-3 font-semibold">{t('codes.expires')}</th>
                  <th className="py-2.5 pl-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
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
      <p className="text-sm text-[var(--text-2)] mb-4">{t('codes.createHint')}</p>
      <form className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end" onSubmit={submit}>
        <div className="md:col-span-5 space-y-1.5">
          <label htmlFor="code-label" className="block text-xs font-medium text-[var(--text-2)]">
            {t('codes.label')}
          </label>
          <input
            id="code-label"
            className="input-control"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={t('codes.labelPlaceholder')}
            required
            maxLength={80}
          />
        </div>
        <div className="md:col-span-3 space-y-1.5">
          <label htmlFor="code-expires" className="block text-xs font-medium text-[var(--text-2)]">
            {t('codes.expires')}
          </label>
          <input
            id="code-expires"
            className="input-control"
            type="date"
            value={expires}
            min={toDateInput(Date.now())}
            onChange={(e) => setExpires(e.target.value)}
          />
        </div>
        <div className="md:col-span-2 space-y-1.5">
          <label htmlFor="code-max" className="block text-xs font-medium text-[var(--text-2)]">
            {t('codes.maxUses')}
          </label>
          <input
            id="code-max"
            className="input-control mono"
            type="number"
            min={1}
            max={1000000}
            value={maxUses}
            onChange={(e) => setMaxUses(e.target.value)}
            placeholder={t('common.unlimited')}
          />
        </div>
        <div className="md:col-span-2">
          <button type="submit" className="btn-base btn-primary w-full" disabled={busy || !label.trim()}>
            <Icon name="key" size={15} />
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
    <Card title={t('codes.newTitle', { label })} icon="check" className="border-[var(--good)]">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <code className="mono text-2xl font-bold tracking-wider px-4 py-2.5 rounded-[6px] bg-[var(--surface-2)] border border-dashed border-[var(--border)] select-all">
            {code}
          </code>
          <button type="button" className="btn-base btn-secondary" onClick={() => copy(code, 'code')}>
            <Icon name={copied === 'code' ? 'check' : 'copy'} size={15} />
            {copied === 'code' ? t('common.copied') : t('common.copy')}
          </button>
        </div>

        <p className="text-xs text-[var(--text-3)]">{t('codes.newHint')}</p>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-[var(--text-2)]">{t('codes.share')}</label>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="surface-inset flex-1 min-w-[240px] px-3 py-2 text-sm text-[var(--text)]">{text}</span>
            <button type="button" className="btn-base btn-secondary" onClick={() => copy(text, 'text')}>
              <Icon name={copied === 'text' ? 'check' : 'copy'} size={15} />
              {copied === 'text' ? t('common.copied') : t('common.copy')}
            </button>
          </div>
        </div>

        <button type="button" className="btn-base btn-primary" onClick={onClose}>
          {t('codes.create')}
        </button>
      </div>
    </Card>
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
      <tr>
        <td className="py-2.5 pr-3">
          <input className="input-control !min-h-[34px] !py-1 text-sm" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} aria-label={t('codes.label')} />
        </td>
        <td className="py-2.5 px-3 mono text-[var(--text-3)]">••••{code.hint}</td>
        <td className="py-2.5 px-3" />
        <td className="py-2.5 px-3 text-right">
          <input
            className="input-control !min-h-[34px] !py-1 text-sm mono w-24 ml-auto"
            type="number"
            min={1}
            value={maxUses}
            onChange={(e) => setMaxUses(e.target.value)}
            placeholder="∞"
            aria-label={t('codes.maxUses')}
          />
        </td>
        <td className="py-2.5 px-3" />
        <td className="py-2.5 px-3">
          <input
            className="input-control !min-h-[34px] !py-1 text-sm"
            type="date"
            value={expires}
            onChange={(e) => setExpires(e.target.value)}
            aria-label={t('codes.expires')}
          />
        </td>
        <td className="py-2.5 pl-3 text-right whitespace-nowrap space-x-1.5">
          <button
            type="button"
            className="btn-base btn-primary !min-h-[32px] !px-2.5 text-xs"
            disabled={!label.trim()}
            onClick={() =>
              void act(() => adminApi.updateCode(code.id, { label: label.trim(), expiresAt: fromDateInput(expires), maxUses: maxUses ? Number(maxUses) : null })).then(() =>
                setEditing(false),
              )
            }
          >
            {t('common.save')}
          </button>
          <button type="button" className="btn-base btn-secondary !min-h-[32px] !px-2.5 text-xs" onClick={() => setEditing(false)}>
            {t('common.cancel')}
          </button>
        </td>
      </tr>
    );
  }

  return (
    <tr className="hover:bg-[var(--surface-2)]">
      <td className="py-3 pr-3">
        <div className="font-semibold text-[var(--text)]">{code.label}</div>
        <div className="text-xs text-[var(--text-3)]">
          {t('codes.created')} {fmtDate(locale, code.createdAt)}
          {code.source === 'env' && ` · ${t('codes.fromEnv')}`}
        </div>
      </td>
      <td className="py-3 px-3 mono text-[var(--text-3)]">••••{code.hint}</td>
      <td className="py-3 px-3">
        <StatusText tone={STATUS_TONE[code.status]}>{t(`codes.status.${code.status}`)}</StatusText>
      </td>
      <td className="py-3 px-3 text-right mono text-[var(--text)]">
        {code.uses}
        {code.maxUses ? ` / ${code.maxUses}` : ''}
      </td>
      <td className="py-3 px-3 text-[var(--text-2)] whitespace-nowrap">
        {code.lastUsedAt ? fmtDateTime(locale, code.lastUsedAt) : <span className="text-[var(--text-3)]">{t('common.never')}</span>}
      </td>
      <td className="py-3 px-3 text-[var(--text-2)] whitespace-nowrap">
        {code.expiresAt ? fmtDate(locale, code.expiresAt) : <span className="text-[var(--text-3)]">{t('common.never')}</span>}
      </td>
      <td className="py-3 pl-3 text-right whitespace-nowrap">
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            className="btn-base btn-secondary !min-h-[32px] !w-[32px] !p-0"
            title={t('common.edit')}
            aria-label={t('common.edit')}
            onClick={() => setEditing(true)}
          >
            <Icon name="pencil" size={14} />
          </button>
          {code.revokedAt === null ? (
            <button
              type="button"
              className="btn-base btn-secondary !min-h-[32px] !px-2.5 text-xs"
              onClick={() => {
                if (window.confirm(t('codes.confirmRevoke', { label: code.label }))) void act(() => adminApi.updateCode(code.id, { revoked: true }));
              }}
            >
              {t('codes.revoke')}
            </button>
          ) : (
            <button
              type="button"
              className="btn-base btn-secondary !min-h-[32px] !px-2.5 text-xs"
              onClick={() => void act(() => adminApi.updateCode(code.id, { revoked: false }))}
            >
              {t('codes.restore')}
            </button>
          )}
          <button
            type="button"
            className="btn-base btn-danger !min-h-[32px] !w-[32px] !p-0"
            title={t('common.delete')}
            aria-label={t('common.delete')}
            onClick={() => {
              if (window.confirm(t('codes.confirmDelete', { label: code.label }))) void act(() => adminApi.deleteCode(code.id));
            }}
          >
            <Icon name="trash" size={14} />
          </button>
        </div>
      </td>
    </tr>
  );
}
