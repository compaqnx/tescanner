import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePreferences } from '../app/preferences';
import { usePwaInstall } from '../app/usePwaInstall';
import { Icon } from './ui';

type ToastState = 'installing' | 'installed' | null;

export function MobileShortcutButton() {
  const { t, branding } = usePreferences();
  const { isInstalled, isIos, canNativePrompt, triggerInstall } = usePwaInstall();
  const [guideOpen, setGuideOpen] = useState(false);
  const [toast, setToast] = useState<ToastState>(null);
  const timerRef = useRef<number | null>(null);

  const showToast = (next: ToastState, durationMs = 4500) => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    setToast(next);
    if (next) {
      timerRef.current = window.setTimeout(() => {
        setToast(null);
        timerRef.current = null;
      }, durationMs);
    }
  };

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!guideOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setGuideOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [guideOpen]);

  if (isInstalled && toast !== 'installed') return null;

  const siteTitle = branding.siteName || t('app.name');

  const handlePress = () => {
    showToast('installing', 5000);
    if (canNativePrompt) {
      // Trigger the browser native install prompt synchronously in the tap handler
      void triggerInstall().then((outcome) => {
        if (outcome === 'accepted') {
          showToast('installed', 5000);
        } else if (outcome === 'unavailable') {
          setToast(null);
          setGuideOpen(true);
        } else {
          setToast(null);
        }
      });
      return;
    }
    setGuideOpen(true);
  };

  const notification =
    toast && typeof document !== 'undefined'
      ? createPortal(
          <div
            role="status"
            aria-live="polite"
            className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-6 sm:max-w-sm z-[95] flex items-center gap-3 rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-3 shadow-2xl"
          >
            <img
              src="/pwa-192x192.png"
              alt={siteTitle}
              width={36}
              height={36}
              className="h-9 w-9 shrink-0 rounded-[8px] border border-[var(--border)]"
            />
            <div className="min-w-0 flex-1 text-xs font-semibold text-[var(--text)] leading-snug">
              {toast === 'installed' ? t('pwa.installedNotice') : t('pwa.installingNotice')}
            </div>
            <Icon
              name={toast === 'installed' ? 'check' : 'download'}
              size={16}
              className={toast === 'installed' ? 'text-[var(--good)] shrink-0' : 'text-[var(--accent)] shrink-0'}
            />
          </div>,
          document.body,
        )
      : null;

  const modal =
    guideOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center p-0 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label={t('pwa.modalTitle')}
          >
            <div
              className="fixed inset-0 bg-black/55 backdrop-blur-[2px]"
              onClick={() => setGuideOpen(false)}
              aria-hidden="true"
            />
            <div className="relative z-10 w-full sm:max-w-md rounded-t-[12px] sm:rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-2xl space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src="/pwa-192x192.png"
                    alt={siteTitle}
                    width={48}
                    height={48}
                    className="h-12 w-12 shrink-0 rounded-[10px] border border-[var(--border)] shadow-xs"
                  />
                  <div className="min-w-0">
                    <h3 className="text-base font-bold text-[var(--text)] leading-snug">{t('pwa.modalTitle')}</h3>
                    <p className="text-xs text-[var(--text-2)] mt-0.5 leading-relaxed">{t('pwa.modalSubtitle')}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setGuideOpen(false)}
                  aria-label={t('common.close')}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-2)] hover:text-[var(--text)]"
                >
                  <Icon name="close" size={16} />
                </button>
              </div>

              {canNativePrompt && (
                <button
                  type="button"
                  onClick={() => {
                    showToast('installing', 5000);
                    void triggerInstall().then((res) => {
                      if (res === 'accepted') {
                        showToast('installed', 5000);
                        setGuideOpen(false);
                      } else {
                        setToast(null);
                      }
                    });
                  }}
                  className="btn-base btn-primary w-full"
                >
                  <Icon name="download" size={16} />
                  <span>{t('pwa.installNow')}</span>
                </button>
              )}

              <div className="space-y-2.5 text-xs text-[var(--text-2)]">
                {(!isIos || !canNativePrompt) && (
                  <div
                    className={`rounded-[6px] border p-3 space-y-1.5 ${
                      isIos
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                        : 'border-[var(--border)] bg-[var(--surface-2)]'
                    }`}
                  >
                    <div className="font-semibold text-[var(--text)] flex items-center gap-1.5">
                      <Icon name="share" size={14} className="text-[var(--accent)]" />
                      <span>{t('pwa.iosStepsTitle')}</span>
                    </div>
                    <p>{t('pwa.iosStep1')}</p>
                    <p>{t('pwa.iosStep2')}</p>
                    <p>{t('pwa.iosStep3')}</p>
                  </div>
                )}

                {!isIos && (
                  <div className="rounded-[6px] border border-[var(--accent)] bg-[var(--accent-soft)] p-3 space-y-1.5">
                    <div className="font-semibold text-[var(--text)] flex items-center gap-1.5">
                      <Icon name="plus" size={14} className="text-[var(--accent)]" />
                      <span>{t('pwa.androidStepsTitle')}</span>
                    </div>
                    <p>{t('pwa.androidStep1')}</p>
                    <p>{t('pwa.androidStep2')}</p>
                    <p>{t('pwa.androidStep3')}</p>
                  </div>
                )}

                {isIos && (
                  <p className="text-[11px] leading-relaxed text-[var(--text-3)]">{t('pwa.bluefyNote')}</p>
                )}
              </div>

              <div className="flex justify-end">
                <button type="button" onClick={() => setGuideOpen(false)} className="btn-base btn-secondary !min-h-[36px] !text-xs">
                  {t('common.close')}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      {!isInstalled && (
        <button
          type="button"
          onClick={handlePress}
          aria-label={t('pwa.shortcutAria')}
          title={t('pwa.shortcutAria')}
          className="inline-flex h-9 sm:h-10 items-center gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-2 sm:px-2.5 text-[11px] sm:text-xs font-semibold text-[var(--text)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.9}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="text-[var(--accent)] shrink-0"
            aria-hidden="true"
          >
            <rect x="6" y="2" width="12" height="20" rx="2.5" />
            <path d="M12 8v6M9 11h6" />
            <path d="M11 18.5h2" />
          </svg>
          <span className="hidden min-[360px]:inline whitespace-nowrap">{t('pwa.shortcutAction')}</span>
        </button>
      )}
      {notification}
      {modal}
    </>
  );
}
