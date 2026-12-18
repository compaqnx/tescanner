import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { DEFAULT_BRAND_COLOR, DEFAULT_SITE_NAME, deriveBrandPalette, normalizeHexColor } from '../../shared/branding';
import { formatDateTime } from '../../shared/i18n';
import { usePreferences } from '../../client/app/preferences';
import { Banner, BrandMark, Card, Icon, StatusText } from '../../client/components/ui';
import { adminApi, type Settings, type SnapshotSummary } from '../api';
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
  const stats = useLoad(() => adminApi.stats(30), []);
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
          <div className="space-y-4 max-w-xl">
            <div className="space-y-1.5 max-w-md">
              <label htmlFor="company" className="block text-sm font-medium text-[var(--text-2)]">
                {t('settings.company')}
              </label>
              <input id="company" className="input-control" value={draft.companyName} maxLength={80} onChange={(e) => set('companyName', e.target.value)} />
              <p className="text-xs text-[var(--text-3)]">{t('settings.companyHint')}</p>
            </div>

            <label className="flex items-start gap-3 text-sm cursor-pointer pt-2 border-t border-[var(--border)]">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-[var(--accent)]"
                checked={draft.shopEnabled}
                onChange={(e) => set('shopEnabled', e.target.checked)}
              />
              <span className="space-y-0.5">
                <strong className="block text-[var(--text)]">{t('shop.storefrontStatus')}</strong>
                <span className="block text-xs text-[var(--text-2)]">
                  {draft.shopEnabled ? t('shop.storefrontActiveHint') : t('shop.storefrontDisabledHint')}
                </span>
              </span>
            </label>

            <label className="flex items-start gap-3 text-sm cursor-pointer pt-2 border-t border-[var(--border)]">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-[var(--accent)]"
                checked={draft.autoDetectVehicle}
                onChange={(e) => set('autoDetectVehicle', e.target.checked)}
              />
              <span className="space-y-0.5">
                <strong className="block text-[var(--text)]">{t('settings.autoDetectVehicle')}</strong>
                <span className="block text-xs text-[var(--text-2)]">{t('settings.autoDetectVehicleHint')}</span>
              </span>
            </label>

            <label className="flex items-start gap-3 text-sm cursor-pointer pt-2 border-t border-[var(--border)]">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-[var(--accent)]"
                checked={draft.debugCanEnabled}
                onChange={(e) => set('debugCanEnabled', e.target.checked)}
              />
              <span className="space-y-0.5">
                <strong className="block text-[var(--text)]">{t('settings.debugCan')}</strong>
                <span className="block text-xs text-[var(--text-2)]">{t('settings.debugCanHint')}</span>
              </span>
            </label>

            <label className="flex items-start gap-3 text-sm cursor-pointer pt-2 border-t border-[var(--border)]">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-[var(--accent)]"
                checked={draft.manualEstimateEnabled}
                onChange={(e) => set('manualEstimateEnabled', e.target.checked)}
              />
              <span className="space-y-0.5">
                <strong className="block text-[var(--text)]">{t('settings.manualEstimate')}</strong>
                <span className="block text-xs text-[var(--text-2)]">{t('settings.manualEstimateHint')}</span>
              </span>
            </label>

            <label className="flex items-start gap-3 text-sm cursor-pointer pt-2 border-t border-[var(--border)]">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-[var(--accent)]"
                checked={draft.aiAnalysisEnabled}
                onChange={(e) => set('aiAnalysisEnabled', e.target.checked)}
              />
              <span className="space-y-0.5">
                <strong className="block text-[var(--text)]">{t('settings.aiAnalysis')}</strong>
                <span className="block text-xs text-[var(--text-2)]">{t('settings.aiAnalysisHint')}</span>
              </span>
            </label>
          </div>
        </Card>

        <Card title={t('settings.scanCounter')} icon="chart">
          <div className="space-y-4 max-w-xl">
            <label className="flex items-start gap-3 text-sm cursor-pointer">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-[var(--accent)]"
                checked={draft.scanCounterEnabled}
                onChange={(e) => set('scanCounterEnabled', e.target.checked)}
              />
              <span className="space-y-0.5">
                <strong className="block text-[var(--text)]">{t('settings.scanCounterEnabled')}</strong>
                <span className="block text-xs text-[var(--text-2)]">{t('settings.scanCounterEnabledHint')}</span>
              </span>
            </label>

            <div className="space-y-1.5 max-w-xs">
              <label htmlFor="scanCounterOffset" className="block text-sm font-medium text-[var(--text-2)]">
                {t('settings.scanCounterOffset')}
              </label>
              <input
                id="scanCounterOffset"
                className="input-control mono tabular-nums"
                type="number"
                min={0}
                max={10_000_000}
                step={1}
                value={draft.scanCounterOffset}
                onChange={(e) => {
                  const n = Math.floor(Number(e.target.value));
                  set('scanCounterOffset', Number.isFinite(n) && n >= 0 ? Math.min(10_000_000, n) : 0);
                }}
              />
              <p className="text-xs text-[var(--text-3)]">{t('settings.scanCounterOffsetHint')}</p>
            </div>

            {stats.data && (
              <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-xs font-medium mono tabular-nums text-[var(--text)]">
                {t('settings.scanCounterPreview', {
                  actual: stats.data.allTime.finishedScans,
                  offset: draft.scanCounterOffset,
                  total: stats.data.allTime.finishedScans + draft.scanCounterOffset,
                })}
              </div>
            )}
          </div>
        </Card>

        <Card title={t('settings.map')} icon="globe">
          <div className="space-y-4">
            <p className="text-sm text-[var(--text-2)] leading-relaxed">
              {t('settings.mapIntro')}
            </p>

            <div className="space-y-1.5 max-w-lg">
              <label htmlFor="mapApiKey" className="block text-sm font-medium text-[var(--text-2)]">
                {t('settings.mapApiKey')}
              </label>
              <input
                id="mapApiKey"
                className="input-control mono"
                type="text"
                placeholder="e.g. carto_live_... or custom key"
                value={draft.mapApiKey}
                onChange={(e) => set('mapApiKey', e.target.value)}
              />
              <p className="text-xs text-[var(--text-3)] leading-relaxed">
                {t('settings.mapApiKeyHint')}{' '}
                <a
                  href="https://carto.com/basemaps/apikey/"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[var(--accent)] underline underline-offset-2 hover:opacity-85 font-semibold"
                >
                  carto.com/basemaps/apikey
                </a>
                . {t('settings.mapApiKeyEnvHint')}
              </p>
            </div>

            <div className="space-y-1.5 max-w-lg">
              <label htmlFor="mapTileUrl" className="block text-sm font-medium text-[var(--text-2)]">
                {t('settings.mapTileUrl')}
              </label>
              <input
                id="mapTileUrl"
                className="input-control mono text-xs"
                type="text"
                placeholder="https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png"
                value={draft.mapTileUrl}
                onChange={(e) => set('mapTileUrl', e.target.value)}
              />
              <p className="text-xs text-[var(--text-3)]">{t('settings.mapTileUrlHint')}</p>
            </div>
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

      {/* Database + reports/passports/orders backup & snapshot restore */}
      <BackupCard
        onRestored={() => {
          loaded.reload();
          system.reload();
          stats.reload();
        }}
      />

      {/* In-page ZIP export + unpack script for iframe previews */}
      <ExportCard />

      <PasswordCard />

      <Card title={t('settings.security')} icon="lock">
        {system.data && (
          <div className="space-y-3 text-sm text-[var(--text-2)]">
            <p>{system.data.adminIpRestricted ? t('settings.ipRestricted') : t('settings.ipOpen')}</p>
            {system.data.adminPath && (
              <div className="pt-3 border-t border-[var(--border)] space-y-1">
                <div className="text-xs font-medium text-[var(--text-3)]">{t('settings.adminPath')}</div>
                <div className="mono text-sm font-semibold text-[var(--text)]">{system.data.adminPath}</div>
                <p className="text-xs text-[var(--text-3)]">{t('settings.adminPathHint')}</p>
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function BackupCard({ onRestored }: { onRestored(): void }) {
  const t = useAdminT();
  const { locale } = usePreferences();
  const [snapshots, setSnapshots] = useState<SnapshotSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [label, setLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'info' | 'bad'; text: string } | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null);

  const loadSnapshots = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.backups();
      setSnapshots(res.items);
    } catch (e) {
      setFeedback({ kind: 'bad', text: t('common.error', { message: (e as Error).message }) });
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadSnapshots();
  }, [loadSnapshots]);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setCreating(true);
    setFeedback(null);
    try {
      await adminApi.createBackup(label.trim() || undefined);
      setLabel('');
      await loadSnapshots();
    } catch (e) {
      setFeedback({ kind: 'bad', text: t('common.error', { message: (e as Error).message }) });
    } finally {
      setCreating(false);
    }
  };

  const restoreById = async (id: string) => {
    setRestoringId(id);
    setConfirmRestoreId(null);
    setFeedback(null);
    try {
      const res = await adminApi.restoreSnapshot(id);
      setFeedback({ kind: 'info', text: t('backups.restored', { preLabel: res.preRestoreSnapshot.label }) });
      await loadSnapshots();
      onRestored();
    } catch (e) {
      setFeedback({ kind: 'bad', text: t('common.error', { message: (e as Error).message }) });
    } finally {
      setRestoringId(null);
    }
  };

  const onFilePick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    event.target.value = '';
    setFeedback(null);
    setPendingFile(file);
  };

  const applyUploadedFile = async () => {
    if (!pendingFile) return;
    setUploading(true);
    setFeedback(null);
    try {
      const res = await adminApi.restoreBackupFile(pendingFile);
      setPendingFile(null);
      setFeedback({ kind: 'info', text: t('backups.restored', { preLabel: res.preRestoreSnapshot.label }) });
      await loadSnapshots();
      onRestored();
    } catch (e) {
      setFeedback({ kind: 'bad', text: t('common.error', { message: (e as Error).message }) });
    } finally {
      setUploading(false);
    }
  };

  const removeSnapshot = async (id: string) => {
    setConfirmDeleteId(null);
    setFeedback(null);
    try {
      await adminApi.deleteBackup(id);
      await loadSnapshots();
    } catch (e) {
      setFeedback({ kind: 'bad', text: t('common.error', { message: (e as Error).message }) });
    }
  };

  return (
    <Card title={t('settings.backups')} icon="package">
      <div className="space-y-5">
        <p className="text-sm text-[var(--text-2)] max-w-3xl">{t('settings.backupsHint')}</p>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <form className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]" onSubmit={create}>
            <input
              className="input-control !w-56 flex-1 min-w-[180px] max-w-xs"
              placeholder={t('backups.labelPlaceholder')}
              value={label}
              maxLength={80}
              onChange={(e) => setLabel(e.target.value)}
            />
            <button type="submit" className="btn-base btn-primary" disabled={creating}>
              <Icon name="plus" size={15} />
              <span>{creating ? t('backups.creating') : t('backups.create')}</span>
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-2">
            <a href={adminApi.exportBackupUrl('zip')} className="btn-base btn-ink" download>
              <Icon name="download" size={15} />
              <span>{t('backups.downloadZip')}</span>
            </a>
            <a href={adminApi.exportBackupUrl('db')} className="btn-base btn-secondary" download>
              <Icon name="download" size={15} />
              <span>{t('backups.downloadDb')}</span>
            </a>
            <input
              ref={uploadRef}
              type="file"
              accept=".zip,.db,.sqlite,.json,.gz"
              onChange={onFilePick}
              className="sr-only"
            />
            <button
              type="button"
              className="btn-base btn-secondary"
              disabled={uploading}
              onClick={() => uploadRef.current?.click()}
            >
              <Icon name="refresh" size={15} />
              <span>{t('backups.uploadRestore')}</span>
            </button>
          </div>
        </div>

        {pendingFile && (
          <div className="rounded-[8px] border border-[color-mix(in_srgb,var(--watch)_40%,transparent)] bg-[var(--watch-soft)] p-3.5 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs sm:text-sm text-[var(--text)]">
              {t('backups.uploadSelected', { name: pendingFile.name, size: formatBytes(pendingFile.size) })}
            </p>
            <div className="flex items-center gap-2">
              <button type="button" className="btn-base btn-danger !min-h-[34px] !text-xs" disabled={uploading} onClick={applyUploadedFile}>
                <Icon name="refresh" size={14} />
                <span>{uploading ? t('backups.restoring') : t('backups.uploadConfirm')}</span>
              </button>
              <button type="button" className="btn-base btn-secondary !min-h-[34px] !text-xs" disabled={uploading} onClick={() => setPendingFile(null)}>
                {t('common.cancel')}
              </button>
            </div>
          </div>
        )}

        {feedback && (
          <Banner kind={feedback.kind} icon={feedback.kind === 'info' ? 'check' : 'alert'}>
            {feedback.text}
          </Banner>
        )}

        <div className="border-t border-[var(--border)] pt-4">
          {loading && snapshots.length === 0 ? (
            <p className="text-sm text-[var(--text-3)]">{t('common.loading')}</p>
          ) : snapshots.length === 0 ? (
            <p className="text-sm text-[var(--text-3)]">{t('backups.none')}</p>
          ) : (
            <div className="divide-y divide-[var(--border)]">
              {snapshots.map((snap) => {
                const isPreRestore = snap.kind === 'pre-restore';
                const confirmingRestore = confirmRestoreId === snap.id;
                const confirmingDelete = confirmDeleteId === snap.id;
                const isRestoring = restoringId === snap.id;
                return (
                  <div key={snap.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-semibold text-sm text-[var(--text)]">{snap.label}</span>
                        <StatusText tone={isPreRestore ? 'watch' : 'info'}>
                          {t(isPreRestore ? 'backups.kind.preRestore' : 'backups.kind.manual')}
                        </StatusText>
                      </div>
                      <div className="text-xs text-[var(--text-3)] flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                        <span className="mono">{formatDateTime(locale, new Date(snap.createdAt).toISOString())}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {t('backups.counts', {
                            reports: snap.counts.reports,
                            passports: snap.counts.passports,
                            users: snap.counts.users,
                            orders: snap.counts.orders,
                          })}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="mono">{formatBytes(snap.dbSizeBytes || snap.sizeBytes)}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <a
                        href={adminApi.downloadBackupUrl(snap.id, 'zip')}
                        className="btn-base btn-secondary !min-h-[34px] !px-2.5 text-xs mono"
                        download
                      >
                        <Icon name="download" size={13} />
                        {t('backups.zipShort')}
                      </a>
                      <a
                        href={adminApi.downloadBackupUrl(snap.id, 'db')}
                        className="btn-base btn-secondary !min-h-[34px] !px-2.5 text-xs mono"
                        download
                      >
                        <Icon name="download" size={13} />
                        {t('backups.dbShort')}
                      </a>

                      {confirmingRestore ? (
                        <>
                          <button
                            type="button"
                            className="btn-base btn-primary !min-h-[34px] !px-2.5 text-xs"
                            disabled={isRestoring}
                            onClick={() => void restoreById(snap.id)}
                          >
                            {isRestoring ? t('backups.restoring') : t('backups.restoreConfirm')}
                          </button>
                          <button
                            type="button"
                            className="btn-base btn-secondary !min-h-[34px] !px-2.5 text-xs"
                            onClick={() => setConfirmRestoreId(null)}
                          >
                            {t('common.cancel')}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="btn-base btn-secondary !min-h-[34px] !px-2.5 text-xs"
                          disabled={restoringId !== null}
                          onClick={() => {
                            setConfirmDeleteId(null);
                            setConfirmRestoreId(snap.id);
                          }}
                        >
                          <Icon name="refresh" size={13} />
                          <span>{isRestoring ? t('backups.restoring') : t('backups.restore')}</span>
                        </button>
                      )}

                      {confirmingDelete ? (
                        <>
                          <button
                            type="button"
                            className="btn-base btn-danger !min-h-[34px] !px-2.5 text-xs"
                            onClick={() => void removeSnapshot(snap.id)}
                          >
                            {t('backups.deleteConfirm')}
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
                          title={t('backups.delete')}
                          aria-label={t('backups.delete')}
                          onClick={() => {
                            setConfirmRestoreId(null);
                            setConfirmDeleteId(snap.id);
                          }}
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Card>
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
      a.download = 'sohastic-ev-web-soh-updated.zip';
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
        "cat <<'EOF' | (base64 -d 2>/dev/null || base64 -D) > sohastic-ev-web-soh-updated.zip && unzip -o sohastic-ev-web-soh-updated.zip -d .",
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
