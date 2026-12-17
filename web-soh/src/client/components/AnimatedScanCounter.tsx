import { useEffect, useMemo, useRef, useState } from 'react';
import { formatNumber } from '../../shared/i18n';
import type { Locale } from '../../shared/report';
import type { PublicModelStat } from '../api';
import { useT } from '../app/preferences';
import { Icon } from './ui';

interface AnimatedScanCounterProps {
  value: number;
  label: string;
  locale: Locale;
  topModels?: PublicModelStat[];
}

function formatModelName(item: PublicModelStat): string {
  const make = item.make.trim();
  const model = item.model.trim();
  if (!make) return model;
  if (model.toLowerCase().startsWith(make.toLowerCase())) return model;
  return `${make} ${model}`;
}

export function AnimatedScanCounter({ value, label, locale, topModels = [] }: AnimatedScanCounterProps) {
  const t = useT();
  const sectionRef = useRef<HTMLElement | null>(null);
  const [displayValue, setDisplayValue] = useState(0);
  const displayRef = useRef(0);
  const inViewRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const prevTargetRef = useRef(value);
  const [allOpen, setAllOpen] = useState(false);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    const cancelAnim = () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };

    const startAnimation = (fromVal: number, toVal: number) => {
      cancelAnim();
      const reducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (reducedMotion || toVal <= 0 || fromVal === toVal) {
        displayRef.current = toVal;
        setDisplayValue(toVal);
        return;
      }

      const durationMs = 1150;
      const startTime = performance.now();

      const tick = (now: number) => {
        const elapsed = now - startTime;
        const progress = Math.min(1, Math.max(0, elapsed / durationMs));
        const eased = 1 - Math.pow(1 - progress, 3);
        const current = Math.round(fromVal + (toVal - fromVal) * eased);

        if (current !== displayRef.current) {
          displayRef.current = current;
          setDisplayValue(current);
        }

        if (progress < 1) {
          rafRef.current = requestAnimationFrame(tick);
        } else {
          displayRef.current = toVal;
          setDisplayValue(toVal);
          rafRef.current = null;
        }
      };

      rafRef.current = requestAnimationFrame(tick);
    };

    // If value changed while already focused/visible in viewport, count smoothly from current display.
    if (inViewRef.current && prevTargetRef.current !== value) {
      prevTargetRef.current = value;
      startAnimation(displayRef.current, value);
    } else {
      prevTargetRef.current = value;
    }

    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      displayRef.current = value;
      setDisplayValue(value);
      return cancelAnim;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && !inViewRef.current) {
            inViewRef.current = true;
            startAnimation(0, value);
          } else if (!entry.isIntersecting && inViewRef.current) {
            inViewRef.current = false;
            cancelAnim();
          }
        }
      },
      { threshold: 0.25 },
    );

    observer.observe(el);

    const onFocus = () => {
      if (inViewRef.current) {
        startAnimation(0, value);
      }
    };
    window.addEventListener('focus', onFocus);

    return () => {
      observer.disconnect();
      window.removeEventListener('focus', onFocus);
      cancelAnim();
    };
  }, [value]);

  useEffect(() => {
    if (!allOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAllOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [allOpen]);

  const previewModels = topModels.slice(0, 3);
  const filteredModels = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return topModels;
    return topModels.filter((m) => formatModelName(m).toLowerCase().includes(q));
  }, [topModels, filter]);

  return (
    <section
      ref={sectionRef}
      aria-label={label}
      className="border-t border-[var(--border)] bg-[var(--surface-2)]/60 px-4 sm:px-8 py-8 sm:py-10"
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-5 flex flex-col items-start text-left gap-2">
          <div
            className="mono tabular-nums text-5xl sm:text-6xl lg:text-[4.25rem] font-bold tracking-[-0.03em] leading-none text-[var(--text)]"
            aria-live="polite"
          >
            {displayValue.toLocaleString(locale)}
          </div>
          <div className="text-base sm:text-xl font-semibold tracking-tight text-[var(--text-2)]">{label}</div>
        </div>

        <div className="lg:col-span-7 surface-card p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3 pb-3 mb-2 border-b border-[var(--border)]">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] bg-[var(--accent-soft)] text-[var(--accent)]">
                <Icon name="car" size={15} />
              </span>
              <h2 className="text-sm sm:text-base font-semibold text-[var(--text)] truncate">
                {t('stats.mostScannedTitle')}
              </h2>
            </div>

            {topModels.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setFilter('');
                  setAllOpen(true);
                }}
                className="text-xs font-semibold text-[var(--accent)] hover:underline underline-offset-4 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <span>{t('stats.seeAllModels')}</span>
                <Icon name="arrowRight" size={12} />
              </button>
            )}
          </div>

          {previewModels.length === 0 ? (
            <p className="text-xs sm:text-sm text-[var(--text-3)] py-2">{t('stats.noModelsYet')}</p>
          ) : (
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wider text-[var(--text-3)] border-b border-[var(--border)]">
                  <th className="py-1.5 pr-3 font-semibold">{t('stats.modelCol')}</th>
                  <th className="py-1.5 pl-3 text-right font-semibold">{t('stats.avgSohCol')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {previewModels.map((m) => (
                  <tr key={`${m.make}::${m.model}`}>
                    <td className="py-2.5 pr-3 font-medium text-[var(--text)]">{formatModelName(m)}</td>
                    <td className="py-2.5 pl-3 text-right mono tabular-nums font-semibold text-[var(--text)] whitespace-nowrap">
                      {m.avgSoh === null ? '—' : `${formatNumber(locale, m.avgSoh, 1)} %`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {allOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="all-scanned-models-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAllOpen(false);
          }}
        >
          <div className="surface-card w-full max-w-lg max-h-[82vh] flex flex-col overflow-hidden">
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[var(--border)]">
              <div className="min-w-0">
                <h3 id="all-scanned-models-title" className="text-base font-bold text-[var(--text)]">
                  {t('stats.allModelsTitle')}
                </h3>
                <p className="text-xs text-[var(--text-3)] mt-0.5">{t('stats.allModelsSubtitle')}</p>
              </div>
              <button
                type="button"
                aria-label={t('stats.close')}
                onClick={() => setAllOpen(false)}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border)] text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--surface-2)]"
              >
                <Icon name="close" size={15} />
              </button>
            </div>

            {topModels.length > 5 && (
              <div className="px-5 pt-3">
                <input
                  type="search"
                  className="input-control !min-h-[36px] text-sm"
                  placeholder={t('stats.modelsSearchPlaceholder')}
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
              </div>
            )}

            <div className="flex-1 overflow-y-auto px-5 py-3">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wider text-[var(--text-3)] border-b border-[var(--border)]">
                    <th className="py-2 pr-3 font-semibold">{t('stats.modelCol')}</th>
                    <th className="py-2 pl-3 text-right font-semibold">{t('stats.avgSohCol')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {filteredModels.map((m) => (
                    <tr key={`${m.make}::${m.model}`}>
                      <td className="py-2.5 pr-3 font-medium text-[var(--text)]">{formatModelName(m)}</td>
                      <td className="py-2.5 pl-3 text-right mono tabular-nums font-semibold text-[var(--text)] whitespace-nowrap">
                        {m.avgSoh === null ? '—' : `${formatNumber(locale, m.avgSoh, 1)} %`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="px-5 py-3 border-t border-[var(--border)] flex justify-end">
              <button
                type="button"
                className="btn-base btn-secondary !min-h-[36px] text-xs"
                onClick={() => setAllOpen(false)}
              >
                {t('stats.close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
