import type { ProfileId } from '../../shared/profiles';
import bydLogo from '../../assets/brands/byd.png';
import daciaLogo from '../../assets/brands/dacia.png';
import fiatLogo from '../../assets/brands/fiat.png';
import fordLogo from '../../assets/brands/ford.png';
import hyundaiLogo from '../../assets/brands/hyundai.png';
import kiaLogo from '../../assets/brands/kia.png';
import mercedesLogo from '../../assets/brands/mercedes-benz.png';
import mgLogo from '../../assets/brands/mg.png';
import nissanLogo from '../../assets/brands/nissan.png';
import opelLogo from '../../assets/brands/opel.png';
import peugeotLogo from '../../assets/brands/peugeot.png';
import renaultLogo from '../../assets/brands/renault.png';
import smartLogo from '../../assets/brands/smart.png';
import teslaLogo from '../../assets/brands/tesla.png';
import vwLogo from '../../assets/brands/volkswagen.png';

export type VehicleLogoId = ProfileId | 'auto';

/**
 * Manufacturer logos (PNG, from the MIT-licensed car-logos-dataset; the marks
 * belong to their owners and are shown only to name the supported cars).
 * They sit on a light tile in both themes so dark and silver marks stay
 * visible. "Detect automatically" and "Generic OBD-II" keep simple line icons.
 */
const BRAND_LOGOS: Partial<Record<VehicleLogoId, Array<{ src: string; alt: string }>>> = {
  'hyundai-kia': [
    { src: hyundaiLogo, alt: 'Hyundai' },
    { src: kiaLogo, alt: 'Kia' },
  ],
  'nissan-leaf': [{ src: nissanLogo, alt: 'Nissan' }],
  'tesla-3y': [{ src: teslaLogo, alt: 'Tesla' }],
  'tesla-sx': [{ src: teslaLogo, alt: 'Tesla' }],
  'vw-ev': [{ src: vwLogo, alt: 'Volkswagen' }],
  smart: [{ src: smartLogo, alt: 'smart' }],
  'mercedes-eq': [{ src: mercedesLogo, alt: 'Mercedes-Benz' }],
  'renault-ev': [
    { src: renaultLogo, alt: 'Renault' },
    { src: daciaLogo, alt: 'Dacia' },
  ],
  'stellantis-ecmp': [
    { src: peugeotLogo, alt: 'Peugeot' },
    { src: opelLogo, alt: 'Opel' },
  ],
  'mg-ev': [{ src: mgLogo, alt: 'MG' }],
  'ford-ev': [{ src: fordLogo, alt: 'Ford' }],
  'fiat-500e': [{ src: fiatLogo, alt: 'FIAT' }],
  byd: [{ src: bydLogo, alt: 'BYD' }],
};

export function VehicleBrandLogo({
  id,
  size = 'md',
  active = false,
}: {
  id: VehicleLogoId;
  size?: 'sm' | 'md';
  active?: boolean;
}) {
  const logos = BRAND_LOGOS[id];
  const height = size === 'sm' ? 'h-7' : 'h-9';
  const radius = size === 'sm' ? 'rounded-[5px]' : 'rounded-[6px]';

  if (logos) {
    const ring = active
      ? 'border-[var(--accent)] ring-2 ring-[color-mix(in_srgb,var(--accent)_30%,transparent)]'
      : 'border-[var(--border)]';
    // Two marks (Hyundai / Kia, Renault / Dacia, Peugeot / Opel) share a wider tile; one mark gets a square tile.
    const width = logos.length > 1 ? (size === 'sm' ? 'w-12' : 'w-14') : size === 'sm' ? 'w-7' : 'w-9';
    const imgClass = logos.length > 1 ? 'max-h-[42%] max-w-[44%]' : 'max-h-[64%] max-w-[72%]';
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center gap-[6%] border bg-white transition-colors ${height} ${width} ${radius} ${ring}`}
        aria-hidden="true"
      >
        {logos.map((logo) => (
          <img key={logo.alt} src={logo.src} alt="" className={`${imgClass} object-contain`} draggable={false} />
        ))}
      </span>
    );
  }

  const toneClass = active
    ? 'bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]'
    : 'bg-[var(--surface)] text-[var(--text)] border-[var(--border)]';
  const px = size === 'sm' ? 16 : 20;
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center border transition-colors ${height} ${size === 'sm' ? 'w-7' : 'w-9'} ${radius} ${toneClass}`}
      aria-hidden="true"
    >
      <svg width={px} height={px} viewBox="0 0 24 24" fill="none">
        {id === 'generic' ? (
          // 16-pin OBD-II connector
          <>
            <path d="M4.2 7.5h15.6l-1.5 9H5.7l-1.5-9z" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" />
            <path
              d="M7.5 10.6h1.2M10.4 10.6h1.2M13.3 10.6h1.2M16.2 10.6h.6M8.2 13.5h1.2M11.4 13.5h1.2M14.6 13.5h1.2"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
            />
          </>
        ) : (
          // Detect automatically: a target
          <>
            <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.75" strokeDasharray="3.2 2.2" />
            <path d="M12 7v2.2M12 14.8V17M7 12h2.2M14.8 12H17" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
            <circle cx="12" cy="12" r="2.2" fill="currentColor" />
          </>
        )}
      </svg>
    </span>
  );
}
