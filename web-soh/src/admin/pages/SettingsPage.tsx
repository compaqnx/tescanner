import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { DEFAULT_BRAND_COLOR, DEFAULT_SITE_NAME, deriveBrandPalette, normalizeHexColor } from '../../shared/branding';
import { usePreferences } from '../../client/app/preferences';
import { Banner, BrandMark, Card, Icon } from '../../client/components/ui';
import { adminApi, type Settings } from '../api';
import { useLoad } from '../hooks';
import { useAdminT } from '../i18n';

const STORAGE = ['off', 'summary', 'full'] as const;

const COLOR_PRESETS = [
  { label: 'Cobalt Blue', hex: '#1e50ff' },
  { label: 'Emerald', hex: '#059669' },
  { label: 'Teal', hex: '#0f766e' },
  { label: 'Indigo', hex: '#6366f1' },
  { label: 'Crimson', hex: '#dc2626' },
  { label: 'Amber', hex: '#d97706' },
] as const;

async function fileToLogoPngDataUrl(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('invalid image'));
      el.src = objectUrl;
    });
    const maxW = 380;
    const maxH = 128;
    const ratio = Math.min(maxW / Math.max(1, img.naturalWidth || 128), maxH / Math.max(1, img.naturalHeight || 128), 1);
    const w = Math.max(1, Math.round((img.naturalWidth || 128) * ratio));
    const h = Math.max(1, Math.round((img.naturalHeight || 128) * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas unavailable');
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function SettingsPage() {
  const t = useAdminT();
  const { setBranding } = usePreferences();
  const loaded = useLoad(() => adminApi.settings(), []);
  const system = useLoad(() => adminApi.system(), []);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [message, setMessage] = useState<{ kind: 'info' | 'bad'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (loaded.data) {
      setDraft(loaded.data);
      setBranding({
        siteName: loaded.data.siteName || DEFAULT_SITE_NAME,
        brandColor: loaded.data.brandColor || DEFAULT_BRAND_COLOR,
        logoDataUrl: loaded.data.logoDataUrl || null,
      });
    }
  }, [loaded.data, setBranding]);

  if (!draft) {
    return loaded.error ? (
      <Banner kind="bad" icon="alert">
        {t('common.error', { message: loaded.error })}
      </Banner>
    ) : null;
  }

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => setDraft({ ...draft, [key]: value });
  const dirty = JSON.stringify(draft) !== JSON.stringify(loaded.data);
  const previewPalette = deriveBrandPalette(draft.brandColor);
  const previewName = draft.siteName.trim() || DEFAULT_SITE_NAME;

  const onLogoFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await fileToLogoPngDataUrl(file);
      set('logoDataUrl', dataUrl);
      setMessage(null);
    } catch {
      setMessage({ kind: 'bad', text: t('settings.logoInvalid') });
    }
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const payload: Settings = {
        ...draft,
        siteName: draft.siteName.trim() || DEFAULT_SITE_NAME,
        brandColor: normalizeHexColor(draft.brandColor),
      };
      const saved = await adminApi.saveSettings(payload);
      loaded.setData(saved);
      setDraft(saved);
      setBranding({
        siteName: saved.siteName || DEFAULT_SITE_NAME,
        brandColor: saved.brandColor,
        logoDataUrl: saved.logoDataUrl || null,
      });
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
        {/* Branding & Appearance */}
        <Card title={t('settings.branding')} icon="palette">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 space-y-5">
              <div className="space-y-1.5">
                <label htmlFor="siteName" className="block text-sm font-medium text-[var(--text-2)]">
                  {t('settings.siteName')}
                </label>
                <input
                  id="siteName"
                  className="input-control"
                  value={draft.siteName}
                  placeholder={DEFAULT_SITE_NAME}
                  maxLength={80}
                  onChange={(e) => set('siteName', e.target.value)}
                />
                <p className="text-xs text-[var(--text-3)]">{t('settings.siteNameHint')}</p>
              </div>

              <div className="space-y-2">
                <label htmlFor="brandColorHex" className="block text-sm font-medium text-[var(--text-2)]">
                  {t('settings.brandColor')}
                </label>
                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    aria-label={t('settings.brandColor')}
                    type="color"
                    value={normalizeHexColor(draft.brandColor)}
                    onChange={(e) => set('brandColor', e.target.value)}
                    className="h-10 w-12 cursor-pointer rounded-[6px] border border-[var(--border)] bg-[var(--surface)] p-1"
                  />
                  <input
                    id="brandColorHex"
                    className="input-control mono !w-32"
                    value={draft.brandColor}
                    maxLength={7}
                    onChange={(e) => set('brandColor', e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn-base btn-secondary !min-h-[40px] !text-xs"
                    onClick={() => set('brandColor', DEFAULT_BRAND_COLOR)}
                  >
                    {t('settings.brandReset')}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {COLOR_PRESETS.map((preset) => {
                    const active = draft.brandColor.toLowerCase() === preset.hex;
                    return (
                      <button
                        key={preset.hex}
                        type="button"
                        title={preset.label}
                        onClick={() => set('brandColor', preset.hex)}
                        className={`inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-xs font-medium transition-colors ${
                          active
                            ? 'border-[var(--text)] bg-[var(--surface-2)] text-[var(--text)]'
                            : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-2)] hover:text-[var(--text)]'
                        }`}
                      >
                        <span className="h-3 w-3 rounded-[3px] border border-black/15" style={{ backgroundColor: preset.hex }} />
                        <span>{preset.label}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-[var(--text-3)]">{t('settings.brandColorHint')}</p>
              </div>

              <div className="space-y-2">
                <span className="block text-sm font-medium text-[var(--text-2)]">{t('settings.logo')}</span>
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  onChange={onLogoFile}
                  className="sr-only"
                />
                <div className="flex flex-wrap items-center gap-2.5">
                  <button type="button" className="btn-base btn-secondary" onClick={() => logoInputRef.current?.click()}>
                    <Icon name="image" size={16} />
                    <span>{t('settings.logoUpload')}</span>
                  </button>
                  {draft.logoDataUrl && (
                    <button type="button" className="btn-base btn-danger" onClick={() => set('logoDataUrl', '')}>
                      <Icon name="trash" size={15} />
                      <span>{t('settings.logoRemove')}</span>
                    </button>
                  )}
                </div>
                <p className="text-xs text-[var(--text-3)]">{t('settings.logoHint')}</p>
              </div>
            </div>

            {/* Light & Dark Live Theme Preview */}
            <div className="lg:col-span-5 space-y-2.5">
              <div className="text-xs font-semibold text-[var(--text-2)]">{t('settings.preview')}</div>
              <div className="grid grid-cols-1 gap-3">
                {/* Light card preview */}
                <div className="rounded-[8px] border border-[#e5e7eb] bg-white p-4 text-[#0a0a0c] space-y-3">
                  <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#e5e7eb]">
                    <div className="flex items-center gap-2 min-w-0">
                      <BrandMark siteName={previewName} logoDataUrl={draft.logoDataUrl || null} />
                      <span className="font-bold text-sm tracking-tight truncate">{previewName}</span>
                    </div>
                    <span className="text-[11px] font-medium text-[#6b7280]">Light</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className="inline-flex items-center rounded-[6px] px-3 py-1.5 text-xs font-semibold"
                      style={{ backgroundColor: previewPalette.light.accent, color: previewPalette.light.fg }}
                    >
                      {t('common.save')}
                    </span>
                    <span className="inline-flex items-center rounded-[6px] bg-[#0a0a0c] text-white px-3 py-1.5 text-xs font-semibold">
                      Scanner
                    </span>
                  </div>
                </div>

                {/* Dark card preview */}
                <div className="rounded-[8px] border border-[#26262e] bg-[#09090b] p-4 text-[#fafafa] space-y-3">
                  <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#26262e]">
                    <div className="flex items-center gap-2 min-w-0">
                      <BrandMark siteName={previewName} logoDataUrl={draft.logoDataUrl || null} />
                      <span className="font-bold text-sm tracking-tight truncate">{previewName}</span>
                    </div>
                    <span className="text-[11px] font-medium text-[#a1a1aa]">Dark</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className="inline-flex items-center rounded-[6px] px-3 py-1.5 text-xs font-semibold"
                      style={{ backgroundColor: previewPalette.dark.accent, color: previewPalette.dark.fg }}
                    >
                      {t('common.save')}
                    </span>
                    <span className="inline-flex items-center rounded-[6px] bg-[#fafafa] text-[#09090b] px-3 py-1.5 text-xs font-semibold">
                      Scanner
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </Card>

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

        <div className={dirty ? 'sticky bottom-4 z-20 inline-flex items-center gap-2.5 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-2.5 shadow-lg' : 'flex items-center gap-2.5'}>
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

      {/* In-page ZIP export + unpack script for iframe previews */}
      <ExportCard />

      <PasswordCard />

      <Card title={t('settings.security')} icon="lock">
        {system.data && <p className="text-sm text-[var(--text-2)]">{system.data.adminIpRestricted ? t('settings.ipRestricted') : t('settings.ipOpen')}</p>}
      </Card>
    </div>
  );
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/(.{76})/g, '$1\n');
}

function ExportCard() {
  const t = useAdminT();
  const [busy, setBusy] = useState<'zip' | 'script' | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'info' | 'bad'; text: string } | null>(null);
  const [manualScript, setManualScript] = useState<string | null>(null);

  const fetchZipBuffer = async () => {
    const res = await fetch(adminApi.exportZipUrl(), { credentials: 'include' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.arrayBuffer();
  };

  const downloadZip = async () => {
    setBusy('zip');
    setFeedback(null);
    try {
      const buffer = await fetchZipBuffer();
      const blob = new Blob([buffer], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'tescanner-web-soh-updated.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      setFeedback({ kind: 'bad', text: t('common.error', { message: (e as Error).message }) });
    } finally {
      setBusy(null);
    }
  };

  const copyScript = async () => {
    setBusy('script');
    setFeedback(null);
    setManualScript(null);
    try {
      const buffer = await fetchZipBuffer();
      const b64 = bytesToBase64(new Uint8Array(buffer));
      const script = [
        "cat <<'EOF' | (base64 -d 2>/dev/null || base64 -D) > tescanner-web-soh-updated.zip && unzip -o tescanner-web-soh-updated.zip -d .",
        b64,
        'EOF',
      ].join('\n');
      try {
        await navigator.clipboard.writeText(script);
        setFeedback({ kind: 'info', text: t('settings.scriptCopied') });
      } catch {
        setManualScript(script);
      }
    } catch (e) {
      setFeedback({ kind: 'bad', text: t('common.error', { message: (e as Error).message }) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card title={t('settings.updates')} icon="download">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm text-[var(--text-2)] max-w-2xl">{t('settings.updatesHint')}</p>
          <div className="flex flex-wrap items-center gap-2.5">
            <button type="button" className="btn-base btn-ink" disabled={busy !== null} onClick={downloadZip}>
              <Icon name="download" size={16} />
              <span>{busy === 'zip' ? t('common.loading') : t('settings.downloadZip')}</span>
            </button>
            <button type="button" className="btn-base btn-secondary" disabled={busy !== null} onClick={copyScript}>
              <Icon name="copy" size={15} />
              <span>{busy === 'script' ? t('common.loading') : t('settings.copyScript')}</span>
            </button>
          </div>
        </div>

        {feedback && (
          <Banner kind={feedback.kind} icon={feedback.kind === 'info' ? 'check' : 'alert'}>
            {feedback.text}
          </Banner>
        )}

        {manualScript && (
          <div className="space-y-2 pt-2 border-t border-[var(--border)]">
            <p className="text-xs font-medium text-[var(--text-2)]">{t('settings.scriptManual')}</p>
            <textarea
              readOnly
              rows={5}
              value={manualScript}
              onFocus={(e) => e.currentTarget.select()}
              className="input-control mono text-xs"
            />
          </div>
        )}
      </div>
    </Card>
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
