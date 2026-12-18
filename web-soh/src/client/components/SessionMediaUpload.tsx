import { useRef, useState, type ChangeEvent } from 'react';
import {
  decodeDataUrlByteSize,
  MANUAL_MEDIA_ALLOWED_MIME,
  MANUAL_MEDIA_MAX_FILE_BYTES,
  MANUAL_MEDIA_MAX_PER_SESSION,
  type ManualMediaMime,
  type SessionMediaItem,
} from '../../shared/manualSoh';
import { usePreferences } from '../app/preferences';
import { Icon } from './ui';

function makeMediaId(): string {
  return `med-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function formatSizeMb(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('unreadable file'));
    };
    reader.onerror = () => reject(new Error('unreadable file'));
    reader.readAsDataURL(file);
  });
}

async function optimizeRasterImage(file: File): Promise<{ dataUrl: string; mimeType: ManualMediaMime; sizeBytes: number } | null> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('invalid image'));
      el.src = objectUrl;
    });
    const w0 = img.naturalWidth || img.width;
    const h0 = img.naturalHeight || img.height;
    if (!w0 || !h0) return null;

    // Keep small files in their crisp original dimensions unless oversized.
    const maxDim = 1400;
    const scale = Math.min(1, maxDim / Math.max(w0, h0));
    const w = Math.max(1, Math.round(w0 * scale));
    const h = Math.max(1, Math.round(h0 * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);

    const candidates: Array<{ mime: ManualMediaMime; quality?: number }> = [
      { mime: 'image/webp', quality: 0.86 },
      { mime: 'image/jpeg', quality: 0.84 },
      { mime: 'image/jpeg', quality: 0.68 },
    ];
    for (const c of candidates) {
      const dataUrl = canvas.toDataURL(c.mime, c.quality);
      const parsed = decodeDataUrlByteSize(dataUrl);
      if (parsed && parsed.byteLength <= MANUAL_MEDIA_MAX_FILE_BYTES) {
        return { dataUrl, mimeType: parsed.mimeType, sizeBytes: parsed.byteLength };
      }
    }
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function processMediaFile(file: File): Promise<
  | { ok: true; item: SessionMediaItem }
  | { ok: false; code: 'invalidType' | 'tooLarge' }
> {
  const mime = file.type as ManualMediaMime;
  if (!MANUAL_MEDIA_ALLOWED_MIME.includes(mime)) {
    return { ok: false, code: 'invalidType' };
  }

  if (mime === 'application/pdf') {
    if (file.size > MANUAL_MEDIA_MAX_FILE_BYTES) {
      return { ok: false, code: 'tooLarge' };
    }
    const dataUrl = await readAsDataUrl(file);
    const parsed = decodeDataUrlByteSize(dataUrl);
    if (!parsed || parsed.byteLength > MANUAL_MEDIA_MAX_FILE_BYTES) {
      return { ok: false, code: 'tooLarge' };
    }
    return {
      ok: true,
      item: {
        id: makeMediaId(),
        name: file.name.slice(0, 140) || 'receipt.pdf',
        mimeType: 'application/pdf',
        sizeBytes: parsed.byteLength,
        dataUrl,
      },
    };
  }

  // Raster image: if already small and valid, keep directly; otherwise resize cleanly.
  if (file.size <= MANUAL_MEDIA_MAX_FILE_BYTES) {
    const dataUrl = await readAsDataUrl(file);
    const parsed = decodeDataUrlByteSize(dataUrl);
    if (parsed && parsed.byteLength <= MANUAL_MEDIA_MAX_FILE_BYTES) {
      return {
        ok: true,
        item: {
          id: makeMediaId(),
          name: file.name.slice(0, 140) || 'photo.jpg',
          mimeType: parsed.mimeType,
          sizeBytes: parsed.byteLength,
          dataUrl,
        },
      };
    }
  }

  const optimized = await optimizeRasterImage(file);
  if (!optimized) {
    return { ok: false, code: 'tooLarge' };
  }
  return {
    ok: true,
    item: {
      id: makeMediaId(),
      name: file.name.slice(0, 140) || 'photo.jpg',
      mimeType: optimized.mimeType,
      sizeBytes: optimized.sizeBytes,
      dataUrl: optimized.dataUrl,
    },
  };
}

export function SessionMediaUpload({
  sessionId,
  media,
  onChange,
  canUpload = false,
  onRequireAuth,
}: {
  sessionId: string;
  media: SessionMediaItem[];
  onChange(next: SessionMediaItem[]): void;
  canUpload?: boolean;
  onRequireAuth?(): void;
}) {
  const { t } = usePreferences();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewItem, setPreviewItem] = useState<SessionMediaItem | null>(null);

  const maxSizeMb = (MANUAL_MEDIA_MAX_FILE_BYTES / 1_000_000).toFixed(1);
  const atLimit = media.length >= MANUAL_MEDIA_MAX_PER_SESSION;

  if (!canUpload) {
    return (
      <div className="pt-3 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2.5">
        <div className="space-y-0.5 min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-2)]">
            <Icon name="lock" size={13} />
            <span>{t('manual.media.lockedTitle')}</span>
          </div>
          <p className="text-[11px] text-[var(--text-3)]">{t('manual.media.lockedHint')}</p>
        </div>
        {onRequireAuth && (
          <button
            type="button"
            onClick={onRequireAuth}
            className="btn-base btn-secondary !min-h-[36px] !px-3 text-xs shrink-0"
          >
            <Icon name="lock" size={13} />
            <span>{t('manual.auth.signInBtn')}</span>
          </button>
        )}
      </div>
    );
  }

  const onFilesSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (picked.length === 0) return;

    setError(null);
    const remainingSlots = MANUAL_MEDIA_MAX_PER_SESSION - media.length;
    if (remainingSlots <= 0 || picked.length > remainingSlots) {
      setError(t('manual.media.tooMany', { max: MANUAL_MEDIA_MAX_PER_SESSION }));
      return;
    }

    setBusy(true);
    try {
      const added: SessionMediaItem[] = [];
      for (const file of picked) {
        const res = await processMediaFile(file);
        if (!res.ok) {
          setError(
            res.code === 'invalidType'
              ? t('manual.media.invalidType')
              : t('manual.media.tooLarge', { sizeMb: maxSizeMb }),
          );
          break;
        }
        added.push(res.item);
      }
      if (added.length > 0) {
        onChange([...media, ...added].slice(0, MANUAL_MEDIA_MAX_PER_SESSION));
      }
    } finally {
      setBusy(false);
    }
  };

  const downloadPdf = (item: SessionMediaItem) => {
    const comma = item.dataUrl.indexOf(',');
    if (comma < 0) return;
    const binary = atob(item.dataUrl.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = item.name.endsWith('.pdf') ? item.name : `${item.name}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  return (
    <div className="pt-3 border-t border-[var(--border)] space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="text-xs font-semibold text-[var(--text-2)]">{t('manual.media.title')}</div>
          <div className="text-[11px] text-[var(--text-3)] mono tabular-nums">
            {t('manual.media.limitInfo', {
              count: media.length,
              max: MANUAL_MEDIA_MAX_PER_SESSION,
              sizeMb: maxSizeMb,
            })}
          </div>
        </div>

        <input
          ref={inputRef}
          id={`media-${sessionId}`}
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp,application/pdf"
          onChange={onFilesSelected}
          className="sr-only"
          disabled={atLimit || busy}
        />
        <button
          type="button"
          disabled={atLimit || busy}
          onClick={() => inputRef.current?.click()}
          className="btn-base btn-secondary !min-h-[38px] !px-3 text-xs"
        >
          <Icon name="upload" size={14} />
          <span>{busy ? t('manual.media.processing') : t('manual.media.add')}</span>
        </button>
      </div>

      {error && (
        <div className="rounded-[6px] border border-[color-mix(in_srgb,var(--bad)_35%,transparent)] bg-[var(--bad-soft)] px-3 py-2 text-xs font-medium text-[var(--text)]" role="alert">
          {error}
        </div>
      )}

      {media.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {media.map((item) => {
            const isPdf = item.mimeType === 'application/pdf';
            return (
              <div
                key={item.id}
                className="flex items-center gap-2.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-2 min-w-0"
              >
                {isPdf ? (
                  <button
                    type="button"
                    onClick={() => downloadPdf(item)}
                    title={item.name}
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[4px] border border-[var(--border)] bg-[var(--surface)] text-[var(--accent)] hover:border-[var(--accent)] transition-colors"
                  >
                    <Icon name="file" size={17} />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setPreviewItem(item)}
                    aria-label={t('manual.media.preview')}
                    className="h-10 w-10 shrink-0 overflow-hidden rounded-[4px] border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--accent)] transition-colors"
                  >
                    <img src={item.dataUrl} alt={item.name} className="h-full w-full object-cover" />
                  </button>
                )}

                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-[var(--text)] truncate" title={item.name}>
                    {item.name}
                  </div>
                  <div className="text-[11px] text-[var(--text-3)] mono tabular-nums">
                    {isPdf ? 'PDF' : item.mimeType.replace('image/', '').toUpperCase()} · {formatSizeMb(item.sizeBytes)}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    onChange(media.filter((m) => m.id !== item.id));
                  }}
                  aria-label={t('manual.media.remove')}
                  title={t('manual.media.remove')}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[5px] text-[var(--text-2)] hover:text-[var(--bad)] hover:bg-[var(--bad-soft)] transition-colors"
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {previewItem && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label={previewItem.name}
          onClick={() => setPreviewItem(null)}
        >
          <div
            className="relative max-w-2xl w-full rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-3 shadow-2xl space-y-2.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border)]">
              <div className="text-xs font-semibold text-[var(--text)] truncate">{previewItem.name}</div>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                aria-label={t('common.close')}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)]"
              >
                <Icon name="close" size={16} />
              </button>
            </div>
            <div className="max-h-[72vh] overflow-auto flex items-center justify-center bg-[var(--surface-2)] rounded-[6px] p-2">
              <img src={previewItem.dataUrl} alt={previewItem.name} className="max-h-[68vh] w-auto object-contain rounded-[4px]" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
