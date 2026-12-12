/** SOH ring gauge (SVG, themed via CSS variables). */
export function Gauge({ value, label, color, text }: { value: number | null; label: string; color: string; text: string }) {
  const size = 180;
  const r = 74;
  const c = 2 * Math.PI * r;
  const fraction = value === null ? 0 : Math.max(0, Math.min(1, value / 100));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${label} ${text}`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--border)" strokeWidth={16} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={color}
        strokeWidth={16}
        strokeLinecap="round"
        strokeDasharray={`${c * fraction} ${c}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text x="50%" y="50%" textAnchor="middle" dy="6" className="gauge-value">
        {text}
      </text>
      <text x="50%" y="50%" textAnchor="middle" dy="30" className="gauge-label">
        {label}
      </text>
    </svg>
  );
}
