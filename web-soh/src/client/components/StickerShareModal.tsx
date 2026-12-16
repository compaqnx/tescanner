import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { assess } from '../../shared/health';
import { formatNumber, type MessageKey } from '../../shared/i18n';
import type { ScanReport } from '../../shared/report';
import type { Passport } from '../api';
import { usePreferences } from '../app/preferences';
import { downloadCanvas, verifyUrl } from '../qr';
import { renderSummaryImage, summaryFilename } from '../summaryImage';
import { Banner, Icon } from './ui';

interface Props {
  open: boolean;
  onClose(): void;
  report: ScanReport | null;
  reportId?: string;
  passportUrl?: string | null;
  canActivatePassport?: boolean;
  onActivatePassport?(): Promise<Passport | null>;
}

export function StickerShareModal({
  open,
  onClose,
  report,
  reportId,
  passportUrl,
  canActivatePassport = false,
  onActivatePassport,
}: Props) {
  const { t, locale, branding } = usePreferences();
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sharingNative, setSharingNative] = useState(false);
  const [copiedImage, setCopiedImage] = useState(false);
  const [copiedText, setCopiedText] = useState(false);
  const [activatingPassport, setActivatingPassport] = useState(false);
  const [localPassportUrl, setLocalPassportUrl] = useState<string | null>(passportUrl ?? null);

  useEffect(() => {
    setLocalPassportUrl(passportUrl ?? null);
  }, [passportUrl, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  const effectiveQrUrl = useMemo(() => {
    if (localPassportUrl) return localPassportUrl;
    if (reportId) return verifyUrl(reportId);
    return undefined;
  }, [localPassportUrl, reportId]);

  const localizedReport = useMemo(
    () => (report ? { ...report, meta: { ...report.meta, locale } } : null),
    [report, locale],
  );

  const health = useMemo(
    () => (localizedReport ? assess(localizedReport) : null),
    [localizedReport],
  );

  useEffect(() => {
    if (!open || !localizedReport || !health) return;
    let active = true;
    let nextUrl: string | null = null;
    setLoading(true);
    setError(null);
    setCanvas(null);
    setBlob(null);
    setPreviewUrl(null);

    void renderSummaryImage({
      report: localizedReport,
      health,
      t,
      locale,
      branding,
      qrUrl: effectiveQrUrl,
      reportId,
    })
      .then(
        (rendered) =>
          new Promise<{ rendered: HTMLCanvasElement; renderedBlob: Blob }>((resolve, reject) => {
            rendered.toBlob((out) => {
              if (!out) reject(new Error('canvas export failed'));
              else resolve({ rendered, renderedBlob: out });
            }, 'image/png');
          }),
      )
      .then(({ rendered, renderedBlob }) => {
        if (!active) return;
        nextUrl = URL.createObjectURL(renderedBlob);
        setCanvas(rendered);
        setBlob(renderedBlob);
        setPreviewUrl(nextUrl);
      })
      .catch((e) => {
        if (!active) return;
        setError(t('results.summaryImageFailed', { message: e instanceof Error ? e.message : String(e) }));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (nextUrl) URL.revokeObjectURL(nextUrl);
    };
  }, [open, localizedReport, health, t, locale, branding, effectiveQrUrl, reportId]);

  const carName = useMemo(() => {
    if (!localizedReport) return t('results.vehicle');
    return [localizedReport.vehicle.make, localizedReport.vehicle.model, localizedReport.vehicle.year].filter(Boolean).join(' ') || t('results.vehicle');
  }, [localizedReport, t]);

  const siteTitle = branding.siteName || t('app.name');

  const shareText = useMemo(() => {
    if (!health) return '';
    const verdict = t(`verdict.${health.verdict}` as MessageKey);
    if (health.sohPct !== null) {
      return t('sticker.shareCaption', {
        car: carName,
        soh: `${formatNumber(locale, health.sohPct, 1)}%`,
        verdict,
        site: siteTitle,
      });
    }
    return t('sticker.shareCaptionNoSoh', {
      car: carName,
      verdict,
      site: siteTitle,
    });
  }, [health, carName, locale, siteTitle, t]);

  const shareUrl = useMemo(() => {
    if (localPassportUrl) return localPassportUrl;
    if (reportId) return verifyUrl(reportId);
    if (typeof window !== 'undefined') return window.location.origin;
    return 'https://sohastic.com';
  }, [localPassportUrl, reportId]);

  const filename = useMemo(
    () => (localizedReport ? summaryFilename(localizedReport) : 'battery-summary.png'),
    [localizedReport],
  );

  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const canCopyClipboardImage =
    typeof window !== 'undefined' &&
    'ClipboardItem' in window &&
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.write === 'function';

  const handleNativeShare = useCallback(async () => {
    if (!canNativeShare) return;
    setSharingNative(true);
    setError(null);
    try {
      if (blob) {
        const file = new File([blob], filename, { type: 'image/png' });
        const withFile: ShareData = {
          title: `${carName} · ${siteTitle}`,
          text: shareText,
          files: [file],
        };
        if (navigator.canShare?.(withFile)) {
          await navigator.share(withFile);
          return;
        }
      }
      await navigator.share({
        title: `${carName} · ${siteTitle}`,
        text: shareText,
        url: shareUrl,
      });
    } catch (e) {
      if ((e as { name?: string })?.name !== 'AbortError') {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setSharingNative(false);
    }
  }, [canNativeShare, blob, filename, carName, siteTitle, shareText, shareUrl]);

  const handleDownload = async () => {
    if (!canvas) return;
    await downloadCanvas(canvas, filename);
  };

  const handleCopyImage = async () => {
    if (!blob || !canCopyClipboardImage) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setCopiedImage(true);
      setTimeout(() => setCopiedImage(false), 2200);
    } catch {
      // Fallback gracefully if browser blocks image clipboard write in iframe.
    }
  };

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(`${shareText}\n${shareUrl}`);
      setCopiedText(true);
      setTimeout(() => setCopiedText(false), 2200);
    } catch {
      // ignore clipboard restriction
    }
  };

  const handleActivatePassport = async () => {
    if (!onActivatePassport) return;
    setActivatingPassport(true);
    setError(null);
    try {
      const created = await onActivatePassport();
      if (created?.url) setLocalPassportUrl(created.url);
    } catch (e) {
      setError(t('share.failed', { message: e instanceof Error ? e.message : String(e) }));
    } finally {
      setActivatingPassport(false);
    }
  };

  if (!open || !localizedReport || typeof document === 'undefined') return null;

  const fullText = `${shareText} ${shareUrl}`;
  const socialLinks = [
    {
      id: 'whatsapp',
      label: 'WhatsApp',
      href: `https://wa.me/?text=${encodeURIComponent(fullText)}`,
    },
    {
      id: 'telegram',
      label: 'Telegram',
      href: `https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(shareText)}`,
    },
    {
      id: 'x',
      label: 'X / Twitter',
      href: `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(shareUrl)}`,
    },
    {
      id: 'facebook',
      label: 'Facebook',
      href: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}&quote=${encodeURIComponent(shareText)}`,
    },
    {
      id: 'linkedin',
      label: 'LinkedIn',
      href: `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(shareUrl)}`,
    },
  ] as const;

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sticker-share-title"
    >
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 shadow-2xl space-y-5">
        <div className="flex items-start justify-between gap-4 pb-3 border-b border-[var(--border)]">
          <div className="min-w-0 space-y-1">
            <h2 id="sticker-share-title" className="text-lg sm:text-xl font-bold text-[var(--text)]">
              {t('sticker.modalTitle')}
            </h2>
            <p className="text-xs sm:text-sm text-[var(--text-2)]">{t('sticker.modalSubtitle')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)] hover:border-[var(--border-strong)]"
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        {error && (
          <Banner kind="bad" icon="alert">
            {error}
          </Banner>
        )}

        {/* Sticker Preview */}
        <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-2.5 sm:p-3 flex items-center justify-center min-h-[200px]">
          {loading || !previewUrl ? (
            <div className="py-16 text-sm text-[var(--text-2)]">{t('results.summaryImageBusy')}</div>
          ) : (
            <img
              src={previewUrl}
              alt={`${carName} — ${t('summary.title')}`}
              className="w-full h-auto max-h-[380px] object-contain rounded-[6px] border border-[var(--border)] bg-white"
            />
          )}
        </div>

        {/* Optional Live Passport Activation inside Share Dialog */}
        {localPassportUrl ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[color-mix(in_srgb,var(--good)_35%,transparent)] bg-[var(--good-soft)] px-3.5 py-2.5 text-xs text-[var(--text)]">
            <span className="flex items-center gap-2 font-medium">
              <Icon name="check" size={15} className="text-[var(--good)]" />
              <span>{t('sticker.passportReady')}</span>
            </span>
            <span className="mono text-[11px] text-[var(--text-2)] truncate max-w-full">{localPassportUrl}</span>
          </div>
        ) : (
          canActivatePassport &&
          onActivatePassport && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5">
              <span className="text-xs text-[var(--text-2)]">{t('share.qrHint')}</span>
              <button
                type="button"
                className="btn-base btn-secondary !min-h-[36px] !px-3 text-xs"
                onClick={() => void handleActivatePassport()}
                disabled={activatingPassport}
              >
                <Icon name="external" size={14} />
                <span>{activatingPassport ? t('share.busy') : t('sticker.activatePassport')}</span>
              </button>
            </div>
          )
        )}

        {/* Primary Image Actions */}
        <div className="flex flex-wrap items-center gap-2.5">
          {canNativeShare && (
            <button
              type="button"
              className="btn-base btn-primary !min-h-[42px] !px-4"
              onClick={() => void handleNativeShare()}
              disabled={loading || !blob || sharingNative}
            >
              <Icon name="share" size={16} />
              <span>{sharingNative ? t('sticker.shareNativeBusy') : t('sticker.shareNative')}</span>
            </button>
          )}
          <button
            type="button"
            className={`btn-base ${canNativeShare ? 'btn-secondary' : 'btn-primary'} !min-h-[42px] !px-4`}
            onClick={() => void handleDownload()}
            disabled={loading || !canvas}
          >
            <Icon name="download" size={16} />
            <span>{t('sticker.downloadPng')}</span>
          </button>
          {canCopyClipboardImage && (
            <button
              type="button"
              className="btn-base btn-secondary !min-h-[42px] !px-4"
              onClick={() => void handleCopyImage()}
              disabled={loading || !blob}
            >
              <Icon name={copiedImage ? 'check' : 'image'} size={15} />
              <span>{copiedImage ? t('sticker.copiedImage') : t('sticker.copyImage')}</span>
            </button>
          )}
          <button
            type="button"
            className="btn-base btn-secondary !min-h-[42px] !px-4"
            onClick={() => void handleCopyText()}
          >
            <Icon name={copiedText ? 'check' : 'copy'} size={15} />
            <span>{copiedText ? t('sticker.copiedText') : t('sticker.copyText')}</span>
          </button>
        </div>

        {/* Social Platform Quick Links */}
        <div className="space-y-2.5 pt-2 border-t border-[var(--border)]">
          <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-3)]">
            {t('sticker.socialHeading')}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {socialLinks.map((net) => (
              <a
                key={net.id}
                href={net.href}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-base btn-secondary !min-h-[38px] !px-3.5 text-xs"
              >
                <Icon name="external" size={13} />
                <span>{net.label}</span>
              </a>
            ))}
          </div>
          <p className="text-xs text-[var(--text-3)] leading-relaxed">{t('sticker.desktopHint')}</p>
        </div>
      </div>
    </div>,
    document.body,
  );
}
