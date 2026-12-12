import { formatNumber } from '../../shared/i18n';
import { usePreferences } from '../app/preferences';

/** Bar chart of every cell voltage, zoomed on the populated range. */
export function CellChart({ cells }: { cells: number[] }) {
  const { locale, t } = usePreferences();
  const real = cells.filter((v) => v >= 1.5);
  if (real.length < 2) return null;
  const min = Math.min(...real);
  const max = Math.max(...real);
  const avg = real.reduce((a, b) => a + b, 0) / real.length;
  const pad = Math.max(0.01, (max - min) * 0.25);
  const lo = min - pad;
  const hi = max + pad;
  const width = 1000;
  const height = 220;
  const left = 52;
  const bottom = 22;
  const plotW = width - left - 6;
  const plotH = height - bottom - 8;
  const barW = plotW / cells.length;
  const y = (v: number) => 8 + plotH - ((v - lo) / (hi - lo)) * plotH;
  const every = cells.length > 120 ? 24 : cells.length > 60 ? 12 : 8;

  return (
    <svg className="cell-chart" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={t('results.cells')}>
      {[lo, (lo + hi) / 2, hi].map((v) => (
        <g key={v}>
          <line className="grid-line" x1={left} x2={width - 6} y1={y(v)} y2={y(v)} />
          <text x={left - 6} y={y(v) + 4} textAnchor="end">
            {formatNumber(locale, v, 3)}
          </text>
        </g>
      ))}
      {cells.map((v, i) =>
        v < 1.5 ? null : (
          <rect
            key={i}
            className={`bar-cell${v === min ? ' min' : v === max ? ' max' : ''}`}
            x={left + i * barW + barW * 0.12}
            y={y(v)}
            width={Math.max(1, barW * 0.76)}
            height={8 + plotH - y(v)}
          >
            <title>{`#${i + 1}: ${formatNumber(locale, v, 3)} V`}</title>
          </rect>
        ),
      )}
      <line className="avg-line" x1={left} x2={width - 6} y1={y(avg)} y2={y(avg)} />
      {cells.map((_, i) =>
        i % every === 0 || i === cells.length - 1 ? (
          <text key={`l${i}`} x={left + i * barW + barW / 2} y={height - 6} textAnchor="middle">
            {i + 1}
          </text>
        ) : null,
      )}
    </svg>
  );
}
