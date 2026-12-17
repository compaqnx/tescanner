import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePreferences } from '../app/preferences';
import { usePwaInstall } from '../app/usePwaInstall';
import { Icon } from './ui';

export function MobileShortcutButton() {
  const { t, branding } = usePreferences();
  const { isInstalled, isIos, canNativePrompt, triggerInstall } = usePwaInstall();
  const [guideOpen, setGuideOpen] = useState(false);

  useEffect(() => {
    if (!guideOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setGuideOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [guideOpen]);

  if (isInstalled) return null;

  const siteTitle = branding.siteName || t('app.name');

  const handlePress = async () => {
    if (canNativePrompt) {
      const outcome = await triggerInstall();
      if (outcome === 'accepted') return;
    }
    setGuideOpen(true);
  };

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
                    void triggerInstall().then((res) => {
                      if (res === 'accepted') setGuideOpen(false);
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
      <button
        type="button"
        onClick={() => void handlePress()}
        aria-label={t('pwa.shortcutAria')}
        title={t('pwa.shortcutAria')}
        className="inline-flex h-10 items-center gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 text-xs font-semibold text-[var(--text)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors"
      >
        <svg
          width="15"
          height="15"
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
        <span className="hidden min-[410px]:inline whitespace-nowrap">{t('pwa.shortcutAction')}</span>
      </button>
      {modal}
    </>
  );
}
