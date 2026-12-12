import type { ReactNode } from 'react';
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
  sun: 'M12 17a5 5 0 100-10 5 5 0 000 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4',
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
} as const;
export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

export function Card({ title, icon, children, actions }: { title?: string; icon?: IconName; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="card">
      {title && (
        <div className="card-title">
          {icon && <Icon name={icon} />}
          <h2>{title}</h2>
          <span className="spacer" />
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function Banner({ kind, icon, title, children }: { kind: 'info' | 'warn' | 'bad'; icon: IconName; title?: string; children: ReactNode }) {
  return (
    <div className={`banner banner-${kind}`} role={kind === 'info' ? 'note' : 'alert'}>
      <Icon name={icon} />
      <div>
        {title && <strong>{title}. </strong>}
        {children}
      </div>
    </div>
  );
}

export function KvList({ rows }: { rows: Row[] }) {
  const t = useT();
  if (rows.length === 0) return <p className="faint">{t('report.none')}</p>;
  return (
    <dl className="kv">
      {rows.map((row) => (
        <Pair key={row.key} label={t(row.key as MessageKey)} value={row.value} />
      ))}
    </dl>
  );
}

function Pair({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
  );
}
