/** SVG graphics embedded in the PDF (rendered by pdfmake's SVG support). */
import { formatNumber } from '../../shared/i18n/index.js';
import type { Locale } from '../../shared/report.js';

export const COLORS = {
  ink: '#0f172a',
  muted: '#64748b',
  line: '#e2e8f0',
  panel: '#f8fafc',
  accent: '#0ea5e9',
  good: '#16a34a',
  watch: '#d97706',
  bad: '#dc2626',
  info: '#2563eb',
  unknown: '#94a3b8',
};

const esc = (text: string) => text.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Ring gauge with the SOH percentage in the middle. */
export function gaugeSvg(percent: number | null, color: string, label: string, valueText: string): string {
  const size = 150;
  const r = 60;
  const cx = size / 2;
  const cy = size / 2;
  const value = percent === null ? 0 : Math.max(0, Math.min(100, percent));
  const angle = (value / 100) * 2 * Math.PI;
  const x = cx + r * Math.sin(angle);
  const y = cy - r * Math.cos(angle);
  const largeArc = value > 50 ? 1 : 0;
  const arc =
    value >= 99.99
      ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" stroke-width="14"/>`
      : value > 0
        ? `<path d="M ${cx} ${cy - r} A ${r} ${r} 0 ${largeArc} 1 ${x.toFixed(2)} ${y.toFixed(2)}" fill="none" stroke="${color}" stroke-width="14" stroke-linecap="round"/>`
        : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${COLORS.line}" stroke-width="14"/>
  ${arc}
  <text x="${cx}" y="${cy + 6}" text-anchor="middle" font-size="26" font-weight="bold" fill="${COLORS.ink}">${esc(valueText)}</text>
  <text x="${cx}" y="${cy + 26}" text-anchor="middle" font-size="10" fill="${COLORS.muted}">${esc(label)}</text>
</svg>`;
}

/**
 * Bar chart of all cell voltages; lowest cell red, highest green, average
 * dashed. When every cell reads the same there is no lowest or highest cell,
 * so all bars keep the neutral colour (they used to be painted red).
 */
export function cellChartSvg(cells: number[], locale: Locale = 'en', width = 515, height = 170): string {
  const real = cells.filter((v) => v >= 1.5);
  if (real.length < 2) return '';
  const min = Math.min(...real);
  const max = Math.max(...real);
  const avg = real.reduce((a, b) => a + b, 0) / real.length;
  const uniform = max - min < 0.0005;
  // Zoom on the populated range so a few mV of imbalance are visible.
  const pad = Math.max(0.01, (max - min) * 0.25);
  const lo = min - pad;
  const hi = max + pad;
  const left = 38;
  const bottom = 18;
  const plotW = width - left - 4;
  const plotH = height - bottom - 6;
  const barW = plotW / cells.length;
  const yOf = (v: number) => 6 + plotH - ((v - lo) / (hi - lo)) * plotH;

  const bars = cells
    .map((v, i) => {
      if (v < 1.5) return '';
      const color = uniform ? COLORS.accent : v === min ? COLORS.bad : v === max ? COLORS.good : COLORS.accent;
      const y = yOf(v);
      return `<rect x="${(left + i * barW + barW * 0.12).toFixed(2)}" y="${y.toFixed(2)}" width="${Math.max(0.6, barW * 0.76).toFixed(2)}" height="${(6 + plotH - y).toFixed(2)}" fill="${color}"/>`;
    })
    .join('');

  const ticks = [lo, (lo + hi) / 2, hi]
    .map((v) => {
      const y = yOf(v);
      return `<line x1="${left}" x2="${width - 4}" y1="${y.toFixed(2)}" y2="${y.toFixed(2)}" stroke="${COLORS.line}" stroke-width="0.6"/>
<text x="${left - 4}" y="${(y + 3).toFixed(2)}" text-anchor="end" font-size="7" fill="${COLORS.muted}">${esc(formatNumber(locale, v, 3))}</text>`;
    })
    .join('');

  const labelEvery = cells.length > 120 ? 24 : cells.length > 60 ? 12 : 8;
  const labels = cells
    .map((_, i) =>
      (i % labelEvery === 0 && cells.length - 1 - i >= labelEvery / 2) || i === cells.length - 1
        ? `<text x="${(left + i * barW + barW / 2).toFixed(2)}" y="${height - 5}" text-anchor="middle" font-size="7" fill="${COLORS.muted}">${i + 1}</text>`
        : '',
    )
    .join('');

  const avgY = yOf(avg).toFixed(2);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
${ticks}
${bars}
<line x1="${left}" x2="${width - 4}" y1="${avgY}" y2="${avgY}" stroke="${COLORS.ink}" stroke-width="0.8" stroke-dasharray="3,2"/>
${labels}
</svg>`;
}
