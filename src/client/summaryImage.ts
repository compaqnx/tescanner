/**
 * The summary image: one 1600 × 1200 PNG with the headline numbers and a QR
 * code, made for a car's sale listing. Drawn in the browser from the scan on
 * screen; nothing is sent anywhere.
 */
import type { Branding } from '../shared/branding';
import type { Assessment, Verdict } from '../shared/health';
import { formatDateTime, formatNumber, type MessageKey, type Translate } from '../shared/i18n';
import type { Locale, ScanReport } from '../shared/report';
import { drawQr, fontFamily, qrMatrix } from './qr';

const WIDTH = 1600;
const HEIGHT = 1200;

const VERDICT_HEX: Record<Verdict, string> = {
  excellent: '#059669',
  good: '#059669',
  fair: '#d97706',
  poor: '#dc2626',
  check: '#dc2626',
  unknown: '#6b7280',
};

const INK = '#0a0a0c';
const MUTED = '#6b7280';
const TEXT_2 = '#374151';
const LINE = '#e5e7eb';
const INSET = '#f4f5f7';

export interface SummaryInput {
  report: ScanReport;
  health: Assessment;
  t: Translate;
  locale: Locale;
  branding: Branding;
  /** Where the QR code leads; no code is drawn without one. */
  qrUrl?: string;
  reportId?: string;
}

/** Splits text into lines no wider than maxWidth (at the context's current font). */
function wrap(context: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (context.measureText(next).width <= maxWidth || !line) {
      line = next;
      continue;
    }
    lines.push(line);
    line = word;
    if (lines.length === maxLines) break;
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines && words.join(' ') !== lines.join(' ')) {
    let last = lines[maxLines - 1]!;
    while (last.length > 1 && context.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
    lines[maxLines - 1] = `${last.trimEnd()}…`;
  }
  return lines;
}

function fit(context: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (context.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && context.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

function roundRect(context: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  context.beginPath();
  context.moveTo(x + r, y);
  context.arcTo(x + w, y, x + w, y + h, r);
  context.arcTo(x + w, y + h, x, y + h, r);
  context.arcTo(x, y + h, x, y, r);
  context.arcTo(x, y, x + w, y, r);
  context.closePath();
}

/** The tiles under the gauge: whatever the scan measured, up to four. */
function tiles(input: SummaryInput): Array<{ label: string; value: string }> {
  const { report, health, t, locale } = input;
  const out: Array<{ label: string; value: string }> = [];
  const { battery, vehicle } = report;
  if (battery.nominalFullKwh !== undefined) out.push({ label: t('summary.capacity'), value: `${formatNumber(locale, battery.nominalFullKwh, 1)} kWh` });
  if (vehicle.odometerKm !== undefined) out.push({ label: t('field.odometer'), value: `${formatNumber(locale, vehicle.odometerKm, 0)} km` });
  if (health.cells) out.push({ label: t('summary.cells'), value: `${formatNumber(locale, health.cells.deltaMv, 0)} mV` });
  if (battery.packVoltageV !== undefined) out.push({ label: t('field.packVoltageV'), value: `${formatNumber(locale, battery.packVoltageV, 1)} V` });
  return out.slice(0, 4);
}

export async function renderSummaryImage(input: SummaryInput): Promise<HTMLCanvasElement> {
  const { report, health, t, locale, branding } = input;
  await document.fonts?.ready;
  const font = fontFamily();
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('canvas unavailable');
  const accent = /^#[0-9a-f]{6}$/i.test(branding.brandColor) ? branding.brandColor : '#1e50ff';
  const verdictColor = VERDICT_HEX[health.verdict];
  const setFont = (weight: number, size: number, mono = false) => {
    context.font = `${weight} ${size}px ${mono ? '"JetBrains Mono", ui-monospace, monospace' : font}`;
  };

  // Page and header band.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, WIDTH, HEIGHT);
  context.fillStyle = '#0b1220';
  context.fillRect(0, 0, WIDTH, 130);
  context.fillStyle = accent;
  context.fillRect(0, 126, WIDTH, 4);
  roundRect(context, 70, 41, 48, 48, 10);
  context.fill();
  context.fillStyle = '#ffffff';
  setFont(800, 28);
  context.textAlign = 'center';
  context.fillText('⚡', 94, 76);
  context.textAlign = 'left';
  setFont(700, 38);
  context.fillText(fit(context, branding.siteName, 820), 140, 79);
  setFont(500, 30);
  context.fillStyle = '#cbd5e1';
  context.textAlign = 'right';
  context.fillText(t('summary.title'), WIDTH - 70, 78);
  context.textAlign = 'left';

  // The car.
  const car = [report.vehicle.make, report.vehicle.model, report.vehicle.year].filter(Boolean).join(' ') || t('results.vehicle');
  const hasQr = Boolean(input.qrUrl);
  const textRight = hasQr ? 1110 : WIDTH - 70;
  context.fillStyle = INK;
  setFont(800, 64);
  context.fillText(fit(context, car, textRight - 70), 70, 240);
  const sub = [
    report.vehicle.vin ? `VIN ${report.vehicle.vin}` : null,
    t('summary.measured', { date: formatDateTime(locale, report.meta.createdAt) }),
  ]
    .filter(Boolean)
    .join('  ·  ');
  setFont(500, 30);
  context.fillStyle = MUTED;
  context.fillText(fit(context, sub, textRight - 70), 70, 296);

  // Gauge: a 270° arc.
  const cx = 290;
  const cy = 590;
  const radius = 190;
  const start = (135 * Math.PI) / 180;
  const sweep = (270 * Math.PI) / 180;
  context.lineCap = 'round';
  context.lineWidth = 34;
  context.strokeStyle = LINE;
  context.beginPath();
  context.arc(cx, cy, radius, start, start + sweep);
  context.stroke();
  if (health.sohPct !== null) {
    const share = Math.max(0.01, Math.min(1, health.sohPct / 100));
    context.strokeStyle = verdictColor;
    context.beginPath();
    context.arc(cx, cy, radius, start, start + sweep * share);
    context.stroke();
  }
  context.textAlign = 'center';
  context.fillStyle = health.sohPct === null ? MUTED : verdictColor;
  setFont(800, 92, true);
  context.fillText(health.sohPct === null ? '—' : `${formatNumber(locale, health.sohPct, 1)}%`, cx, cy + 22);
  setFont(600, 30);
  context.fillStyle = MUTED;
  context.fillText('SOH', cx, cy + 78);
  context.textAlign = 'left';

  // Verdict.
  const vx = 560;
  const vWidth = textRight - vx;
  setFont(600, 28);
  context.fillStyle = MUTED;
  context.fillText(t('results.soh'), vx, 470);
  setFont(800, 76);
  context.fillStyle = verdictColor;
  context.fillText(fit(context, t(`verdict.${health.verdict}` as MessageKey), vWidth), vx, 552);
  setFont(500, 32);
  context.fillStyle = TEXT_2;
  wrap(context, t(`verdict.${health.verdict}.desc` as MessageKey), vWidth, 4).forEach((line, index) => {
    context.fillText(line, vx, 612 + index * 46);
  });
  if (health.sohSource) {
    setFont(500, 24);
    context.fillStyle = MUTED;
    context.fillText(fit(context, t(`results.sohSource.${health.sohSource}` as MessageKey), vWidth), vx, 812);
  }

  // QR code.
  if (input.qrUrl) {
    const side = 360;
    const qx = WIDTH - 70 - side;
    const qy = 190;
    context.fillStyle = '#ffffff';
    context.strokeStyle = LINE;
    context.lineWidth = 2;
    roundRect(context, qx - 12, qy - 12, side + 24, side + 24, 18);
    context.fill();
    context.stroke();
    drawQr(context, qrMatrix(input.qrUrl), qx, qy, side, '#000000');
    setFont(600, 26);
    context.fillStyle = TEXT_2;
    context.textAlign = 'center';
    wrap(context, t('report.qrCaption'), side + 20, 2).forEach((line, index) => {
      context.fillText(line, qx + side / 2, qy + side + 58 + index * 36);
    });
    context.textAlign = 'left';
  }

  // Tiles.
  const list = tiles(input);
  if (list.length) {
    const gap = 24;
    const top = 870;
    const height = 170;
    const width = (WIDTH - 140 - gap * (list.length - 1)) / list.length;
    list.forEach((tile, index) => {
      const x = 70 + index * (width + gap);
      context.fillStyle = INSET;
      roundRect(context, x, top, width, height, 18);
      context.fill();
      setFont(600, 26);
      context.fillStyle = MUTED;
      context.fillText(fit(context, tile.label, width - 56), x + 28, top + 58);
      setFont(800, 52, true);
      context.fillStyle = INK;
      context.fillText(fit(context, tile.value, width - 56), x + 28, top + 130);
    });
  }

  // Footer.
  context.fillStyle = LINE;
  context.fillRect(70, 1085, WIDTH - 140, 2);
  setFont(500, 24);
  context.fillStyle = MUTED;
  const footer = [branding.siteName, input.reportId ? t('summary.reportId', { id: input.reportId.slice(0, 8).toUpperCase() }) : null]
    .filter(Boolean)
    .join('  ·  ');
  context.fillText(fit(context, footer, 900), 70, 1135);
  if (report.meta.adapter.transport === 'simulator') {
    context.textAlign = 'right';
    setFont(800, 24);
    context.fillStyle = '#dc2626';
    context.fillText('DEMO', WIDTH - 70, 1135);
    context.textAlign = 'left';
  }
  return canvas;
}

export function summaryFilename(report: ScanReport): string {
  const vinPart = report.vehicle.vin ? report.vehicle.vin.slice(-6) : report.meta.profileId;
  return `battery-summary-${vinPart}-${report.meta.createdAt.slice(0, 10)}.png`;
}
