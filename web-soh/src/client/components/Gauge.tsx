/** Calibrated SVG radial SOH gauge with hairline scale marks. */
export function Gauge({ value, label, color, text }: { value: number | null; label: string; color: string; text: string }) {
  const size = 188;
  const cx = size / 2;
  const cy = size / 2;
  const r = 74;
  const c = 2 * Math.PI * r;
  const fraction = value === null ? 0 : Math.max(0, Math.min(1, value / 100));

  return (
    <div className="relative inline-flex items-center justify-center shrink-0">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${label} ${text}`}>
        {/* Outer reference ring */}
        <circle cx={cx} cy={cy} r={r + 12} fill="none" stroke="var(--border)" strokeWidth={1} strokeDasharray="2 6" />
        {/* Base track */}
        <circle cx={cx} cy={cy} r={r} fill="none" stroke="var(--surface-3)" strokeWidth={14} />
        {/* Active arc */}
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={14}
          strokeLinecap="round"
          strokeDasharray={`${c * fraction} ${c}`}
          transform={`rotate(-90 ${cx} ${cy})`}
          style={{ transition: 'stroke-dasharray 500ms cubic-bezier(0.16, 1, 0.3, 1)' }}
        />
        <text
          x="50%"
          y="48%"
          textAnchor="middle"
          dominantBaseline="central"
          className="mono"
          style={{ fontSize: 32, fontWeight: 700, fill: 'var(--text)' }}
        >
          {text}
        </text>
        <text
          x="50%"
          y="65%"
          textAnchor="middle"
          style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.1em', fill: 'var(--text-3)' }}
        >
          {label}
        </text>
      </svg>
    </div>
  );
}
