import type { ProfileId } from '../../shared/profiles';

export type VehicleLogoId = ProfileId | 'auto';

/**
 * Clean monochrome automotive brand / group emblem SVG marks for vehicle selectors.
 * Uses `currentColor` so emblems adapt cleanly across light and dark surfaces.
 */
export function VehicleBrandLogo({
  id,
  size = 'md',
  active = false,
}: {
  id: VehicleLogoId;
  size?: 'sm' | 'md';
  active?: boolean;
}) {
  const boxClass =
    size === 'sm'
      ? 'h-7 w-7 rounded-[5px]'
      : 'h-9 w-9 rounded-[6px]';

  const toneClass = active
    ? 'bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]'
    : 'bg-[var(--surface)] text-[var(--text)] border-[var(--border)]';

  const px = size === 'sm' ? 16 : 20;

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center border transition-colors ${boxClass} ${toneClass}`}
      aria-hidden="true"
    >
      <svg width={px} height={px} viewBox="0 0 24 24" fill="none">
        {renderGlyph(id)}
      </svg>
    </span>
  );
}

function renderGlyph(id: VehicleLogoId) {
  switch (id) {
    case 'auto':
      return (
        <>
          <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.75" strokeDasharray="3.2 2.2" />
          <path d="M12 7v2.2M12 14.8V17M7 12h2.2M14.8 12H17" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
          <circle cx="12" cy="12" r="2.2" fill="currentColor" />
        </>
      );
    case 'hyundai-kia':
      // Hyundai-inspired oval + slanted H bridge representing Hyundai / Kia EV group
      return (
        <>
          <ellipse cx="12" cy="12" rx="9.5" ry="6" stroke="currentColor" strokeWidth="1.75" />
          <path
            d="M7.6 15.2l2.1-6.4M16.4 8.8l-2.1 6.4M8.8 12.6c1.9-.9 4.5-.9 6.4-1.2"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );
    case 'nissan-leaf':
      // Nissan split ring + horizontal nameplate bar
      return (
        <>
          <path d="M5.4 9A7.5 7.5 0 0118.6 9M18.6 15A7.5 7.5 0 015.4 15" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
          <rect x="2.6" y="9.7" width="18.8" height="4.6" rx="1" stroke="currentColor" strokeWidth="1.5" />
          <path d="M7.5 12h9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </>
      );
    case 'tesla-3y':
    case 'tesla-sx':
      // Stylized Tesla 'T' crest
      return (
        <>
          <path
            d="M4.5 6.8c4.4-1.7 10.6-1.7 15 0"
            stroke="currentColor"
            strokeWidth="1.85"
            strokeLinecap="round"
          />
          <path
            d="M6.2 9.1c3.6-1 8-1 11.6 0L12 10.8 6.2 9.1z"
            fill="currentColor"
          />
          <path
            d="M12 10.4v8.8"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
        </>
      );
    case 'vw-ev':
      // VW circular monogram
      return (
        <>
          <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.75" />
          <path
            d="M7.8 5.8L10.9 12h2.2l3.1-6.2"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M7 10.2l3.6 8.2 1.4-3.1 1.4 3.1 3.6-8.2"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );
    case 'smart':
      // smart circular 'c' + forward chevron arrow
      return (
        <>
          <path
            d="M14.5 7.5a5.8 5.8 0 100 9"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M14.5 9l4.2 3-4.2 3"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );
    case 'mercedes-eq':
      // Mercedes-Benz three-pointed star inside ring
      return (
        <>
          <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.75" />
          <path
            d="M12 3.4v8.6m0 0l7.4 4.3M12 12l-7.4 4.3"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );
    case 'generic':
      // Standard 16-pin OBD-II trapezoidal connector glyph
      return (
        <>
          <path
            d="M4.2 7.5h15.6l-1.5 9H5.7l-1.5-9z"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinejoin="round"
          />
          <path
            d="M7.5 10.6h1.2M10.4 10.6h1.2M13.3 10.6h1.2M16.2 10.6h.6M8.2 13.5h1.2M11.4 13.5h1.2M14.6 13.5h1.2"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </>
      );
  }
}
