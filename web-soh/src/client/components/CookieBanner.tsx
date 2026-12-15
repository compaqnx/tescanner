import { useState, useEffect } from 'react';
import { usePreferences } from '../app/preferences';
import { Icon } from './ui';

export function CookieBanner() {
  const { t } = usePreferences();
  const [accepted, setAccepted] = useState(true);

  useEffect(() => {
    const stored = localStorage.getItem('cookie_consent');
    if (!stored) {
      setAccepted(false);
    }
  }, []);

  const handleAccept = () => {
    localStorage.setItem('cookie_consent', 'true');
    setAccepted(true);
  };

  if (accepted) return null;

  return (
    <aside
      data-bottom-overlay
      aria-label={t('cookie.title')}
      className="fixed bottom-0 left-0 right-0 z-40 p-4 sm:p-5 bg-[var(--surface)] border-t border-[var(--border)] shadow-[0_-4px_20px_rgba(0,0,0,0.08)] backdrop-blur-md transition-all duration-300 animate-slide-up"
    >
      <div className="mx-auto max-w-6xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] bg-[var(--accent-soft)] text-[var(--accent)]">
            <Icon name="info" size={18} />
          </span>
          <div className="space-y-1 min-w-0">
            <h2 className="text-sm font-semibold text-[var(--text)]">{t('cookie.title')}</h2>
            <p className="text-xs text-[var(--text-2)] leading-relaxed max-w-3xl">{t('cookie.body')}</p>
          </div>
        </div>
        <div className="flex items-center gap-2.5 shrink-0 w-full sm:w-auto justify-end">
          <button
            type="button"
            onClick={handleAccept}
            className="btn-base btn-ink !min-h-[38px] !px-4 !text-xs w-full sm:w-auto"
          >
            <Icon name="check" size={14} />
            <span>{t('cookie.accept')}</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
