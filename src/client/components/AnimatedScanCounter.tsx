import { useEffect, useRef, useState } from 'react';
import type { Locale } from '../../shared/report';

interface AnimatedScanCounterProps {
  value: number;
  label: string;
  locale: Locale;
}

export function AnimatedScanCounter({ value, label, locale }: AnimatedScanCounterProps) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const [displayValue, setDisplayValue] = useState(0);
  const displayRef = useRef(0);
  const inViewRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const prevTargetRef = useRef(value);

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

  return (
    <section
      ref={sectionRef}
      aria-label={label}
      className="border-t border-[var(--border)] bg-[var(--surface-2)]/60 px-4 sm:px-8 py-8 sm:py-10"
    >
      <div className="flex flex-col items-start text-left gap-2">
        <div
          className="mono tabular-nums text-5xl sm:text-6xl lg:text-[4.25rem] font-bold tracking-[-0.03em] leading-none text-[var(--text)]"
          aria-live="polite"
        >
          {displayValue.toLocaleString(locale)}
        </div>
        <div className="text-base sm:text-xl font-semibold tracking-tight text-[var(--text-2)]">
          {label}
        </div>
      </div>
    </section>
  );
}
