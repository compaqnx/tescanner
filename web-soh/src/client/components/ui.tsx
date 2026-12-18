import { useEffect, useState, type ReactNode } from 'react';
import type { MessageKey } from '../../shared/i18n';
import type { Row } from '../../shared/presentation';
import { useT } from '../app/preferences';

const PATHS = {
  bluetooth: 'M7 7l10 10-5 5V2l5 5L7 17',
  usb: 'M12 2v14M12 22a2 2 0 100-4 2 2 0 000 4zM12 12l-5-3V6M12 14l5-3V8M5 4h4v3H5zM15 6h4v3h-4z',
  play: 'M7 4l13 8-13 8z',
  check: 'M5 12l5 5L20 7',
  alert: 'M12 3l10 18H2zM12 10v4M12 17.5v.5',
  info: 'M12 22a10 10 0 100-20 10 10 0 000 20zM12 11v6M12 7.5v.5',
  sun: 'M12 17a5 5 0 100-10 5 5 0 000 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 1.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4',
  moon: 'M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z',
  monitor: 'M3 4h18v12H3zM8 20h8M12 16v4',
  download: 'M12 3v12M7 10l5 5 5-5M5 21h14',
  battery: 'M3 7h15v10H3zM21 10v4M7 10l-1 4M11 10l-1 4',
  globe: 'M12 22a10 10 0 100-20 10 10 0 000 20zM2 12h20M12 2a15 15 0 010 20M12 2a15 15 0 000 20',
  stop: 'M6 6h12v12H6z',
  refresh: 'M20 11a8 8 0 10-2.3 5.7M20 4v7h-7',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 018 0v4',
  car: 'M5 11l2-5h10l2 5M3 11h18v6H3zM7 17v2M17 17v2M7 14h.01M17 14h.01',
  bolt: 'M13 2L4 14h7l-1 8 9-12h-7z',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6z',
  logout: 'M15 4h4v16h-4M10 17l-5-5 5-5M5 12h11',
  chart: 'M3 3v18h18M7 15v2M11 10v7M15 12v5M19 6v11',
  key: 'M15 7a4 4 0 11-3.9 4.9L3 20v-3h2v-2h2l2.1-2.1A4 4 0 0115 7zM16 8h.01',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  gear: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z',
  trash: 'M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  pencil: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  plus: 'M12 5v14M5 12h14',
  external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  menu: 'M4 6h16M4 12h16M4 18h16',
  close: 'M18 6L6 18M6 6l12 12',
  chevronDown: 'M6 9l6 6 6-6',
  arrowRight: 'M5 12h14M13 6l6 6-6 6',
  image: 'M4 5h16a1 1 0 011 1v12a1 1 0 01-1 1H4a1 1 0 01-1-1V6a1 1 0 011-1zM8.5 10a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM21 15l-5-5L5 21',
  palette: 'M12 3a9 9 0 000 18c1.5 0 2.5-1 2.5-2.2 0-.6-.2-1.1-.5-1.5-.3-.4-.5-.9-.5-1.3 0-1 .8-1.8 1.8-1.8H17a4 4 0 004-4c0-4-4-7.2-9-7.2zM7.5 10.5h.01M10.5 7.5h.01M14.5 7.5h.01M16.5 10.5h.01',
  bag: 'M6 7h12l1 13H5L6 7zM9 7V6a3 3 0 016 0v1',
  user: 'M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2M12 11a4 4 0 100-8 4 4 0 000 8z',
  package: 'M16.5 9.4l-9-5.19M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16zM3.27 6.96L12 12.01l8.73-5.05M12 22.08V12',
  heart: 'M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z',
  flag: 'M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  share: 'M4 12v8a2 2 0 002 2h12a2 2 0 002-2v-8M16 6l-4-4-4 4M12 2v13',
  help: 'M12 22a10 10 0 100-20 10 10 0 000 20zM9.09 9a3 3 0 015.83 1c0 2-3 3-3 3M12 17h.01',
  search: 'M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.35-4.35',
  book: 'M4 19.5A2.5 2.5 0 016.5 17H20M6.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15A2.5 2.5 0 016.5 2z',
  camera: 'M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2zM12 17a4 4 0 100-8 4 4 0 000 8z',
  upload: 'M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3v12',
  file: 'M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8zM14 2v6h6M16 13H8M16 17H8',
  calculator: 'M4 3h16a1 1 0 011 1v16a1 1 0 01-1 1H4a1 1 0 01-1-1V4a1 1 0 011-1zM7 7h10M8 12h2M14 12h2M8 16h2M14 16h2',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18, className = '' }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      className={`shrink-0 ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/** Architectural brand mark + optional uploaded logo image, shared across Client, Account, and Admin headers. */
export function BrandMark({ siteName, logoDataUrl }: { siteName: string; logoDataUrl: string | null }) {
  if (logoDataUrl) {
    return (
      <img
        src={logoDataUrl}
        alt={siteName}
        referrerPolicy="no-referrer"
        className="h-7 w-auto max-w-[128px] rounded-[4px] object-contain shrink-0"
      />
    );
  }
  return (
    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] bg-[var(--accent)] text-[var(--accent-fg)]">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <rect x="2" y="2" width="3.5" height="3.5" rx="0.5" />
        <rect x="6.5" y="2" width="3.5" height="3.5" rx="0.5" opacity="0.7" />
        <rect x="11" y="2" width="3" height="3.5" rx="0.5" opacity="0.45" />
        <rect x="2" y="6.5" width="3.5" height="3.5" rx="0.5" opacity="0.7" />
        <rect x="6.5" y="6.5" width="3.5" height="3.5" rx="0.5" />
        <rect x="11" y="6.5" width="3" height="3.5" rx="0.5" opacity="0.7" />
        <rect x="2" y="11" width="3.5" height="3" rx="0.5" opacity="0.45" />
        <rect x="6.5" y="11" width="3.5" height="3" rx="0.5" opacity="0.7" />
        <rect x="11" y="11" width="3" height="3" rx="0.5" />
      </svg>
    </span>
  );
}

const AVATAR_SIZE: Record<'xs' | 'sm' | 'md' | 'lg', { box: string; icon: number }> = {
  xs: { box: 'h-[22px] w-[22px]', icon: 13 },
  sm: { box: 'h-7 w-7', icon: 15 },
  md: { box: 'h-10 w-10', icon: 18 },
  lg: { box: 'h-16 w-16', icon: 28 },
};

/** Round user thumbnail with automatic fallback to a clean generic user placeholder. */
export function UserAvatar({
  src,
  name,
  size = 'md',
  className = '',
}: {
  src?: string | null;
  name?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);

  const spec = AVATAR_SIZE[size];
  const showImage = Boolean(src) && !failed;

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-2)] ${spec.box} ${className}`}
    >
      {showImage ? (
        <img
          src={src!}
          alt={name ? `${name}` : ''}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <Icon name="user" size={spec.icon} />
      )}
    </span>
  );
}

export function Card({
  title,
  subtitle,
  icon,
  children,
  actions,
  className = '',
  collapsed = false,
}: {
  title?: string;
  subtitle?: string;
  icon?: IconName;
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
  collapsed?: boolean;
}) {
  return (
    <section className={`surface-card p-5 sm:p-6 ${className}`}>
      {title && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 ${
            collapsed ? '' : 'pb-4 mb-4 border-b border-[var(--border)]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {icon && (
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-[var(--accent-soft)] text-[var(--accent)]">
                <Icon name={icon} size={16} />
              </span>
            )}
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[var(--text)] leading-snug truncate">{title}</h2>
              {subtitle && <p className="text-xs text-[var(--text-3)] mt-0.5 truncate">{subtitle}</p>}
            </div>
          </div>
          {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
        </div>
      )}
      {!collapsed && children}
    </section>
  );
}

export function Banner({
  kind,
  icon,
  title,
  children,
  className = '',
}: {
  kind: 'info' | 'warn' | 'bad';
  icon: IconName;
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  const styles =
    kind === 'info'
      ? 'bg-[var(--info-soft)] border-[color-mix(in_srgb,var(--info)_28%,transparent)] text-[var(--text)]'
      : kind === 'warn'
        ? 'bg-[var(--watch-soft)] border-[color-mix(in_srgb,var(--watch)_32%,transparent)] text-[var(--text)]'
        : 'bg-[var(--bad-soft)] border-[color-mix(in_srgb,var(--bad)_32%,transparent)] text-[var(--text)]';

  const iconColor = kind === 'info' ? 'text-[var(--info)]' : kind === 'warn' ? 'text-[var(--watch)]' : 'text-[var(--bad)]';

  return (
    <div
      className={`flex items-start gap-3 rounded-[6px] border px-4 py-3 text-sm leading-relaxed ${styles} ${className}`}
      role={kind === 'info' ? 'note' : 'alert'}
    >
      <span className={`mt-0.5 shrink-0 ${iconColor}`}>
        <Icon name={icon} size={18} />
      </span>
      <div className="min-w-0 flex-1">
        {title && <strong className="font-semibold text-[var(--text)]">{title}. </strong>}
        {children}
      </div>
    </div>
  );
}

export function StatusText({
  tone,
  children,
}: {
  tone: 'good' | 'watch' | 'bad' | 'info' | 'unknown';
  children: ReactNode;
}) {
  const color =
    tone === 'good'
      ? 'text-[var(--good)]'
      : tone === 'watch'
        ? 'text-[var(--watch)]'
        : tone === 'bad'
          ? 'text-[var(--bad)]'
          : tone === 'info'
            ? 'text-[var(--info)]'
            : 'text-[var(--text-3)]';
  const glyph = tone === 'good' ? '●' : tone === 'watch' ? '▲' : tone === 'bad' ? '■' : tone === 'info' ? '◆' : '○';

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${color}`}>
      <span aria-hidden="true" className="text-[10px] leading-none">
        {glyph}
      </span>
      <span>{children}</span>
    </span>
  );
}

export function KvList({ rows }: { rows: Row[] }) {
  const t = useT();
  if (rows.length === 0) return <p className="text-sm text-[var(--text-3)]">{t('report.none')}</p>;
  return (
    <dl className="divide-y divide-[var(--border)]">
      {rows.map((row) => (
        <div key={row.key} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5 text-sm">
          <dt className="text-[var(--text-2)]">{t(row.key as MessageKey)}</dt>
          <dd className="font-semibold text-[var(--text)] mono text-right break-all">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}
