/** QR codes for passport links: drawn on a canvas or shown as an SVG path. */
import qrcode from 'qrcode-generator';

export interface QrMatrix {
  size: number;
  isDark(row: number, col: number): boolean;
}

export function qrMatrix(text: string): QrMatrix {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  return { size: qr.getModuleCount(), isDark: (row, col) => qr.isDark(row, col) };
}

/** One SVG path for every dark module, in module units (viewBox 0 0 size size). */
export function qrPath(matrix: QrMatrix): string {
  const parts: string[] = [];
  for (let row = 0; row < matrix.size; row++) {
    for (let col = 0; col < matrix.size; col++) {
      if (matrix.isDark(row, col)) parts.push(`M${col} ${row}h1v1h-1z`);
    }
  }
  return parts.join('');
}

/** Draws the code with its quiet zone into the square (x, y, side). */
export function drawQr(context: CanvasRenderingContext2D, matrix: QrMatrix, x: number, y: number, side: number, color = '#000000'): void {
  const quiet = 4;
  const cell = side / (matrix.size + quiet * 2);
  context.fillStyle = '#ffffff';
  context.fillRect(x, y, side, side);
  context.fillStyle = color;
  for (let row = 0; row < matrix.size; row++) {
    for (let col = 0; col < matrix.size; col++) {
      if (!matrix.isDark(row, col)) continue;
      // Snapped to whole pixels edge to edge, so no seams show between modules.
      const left = Math.round(x + (col + quiet) * cell);
      const top = Math.round(y + (row + quiet) * cell);
      context.fillRect(left, top, Math.round(x + (col + quiet + 1) * cell) - left, Math.round(y + (row + quiet + 1) * cell) - top);
    }
  }
}

/** The page a printed code opens: the passport when the owner shares it, a notice otherwise. */
export const verifyUrl = (reportId: string, origin = window.location.origin): string => `${origin}/v/${encodeURIComponent(reportId)}`;

/** Saves a canvas as a PNG file. */
export async function downloadCanvas(canvas: HTMLCanvasElement, filename: string): Promise<void> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('canvas export failed');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** A standalone QR code image (with a short caption) for printing or a listing. */
export async function downloadQrPng(url: string, caption: string, filename: string): Promise<void> {
  const canvas = document.createElement('canvas');
  const side = 900;
  canvas.width = side;
  canvas.height = side + 110;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  drawQr(context, qrMatrix(url), 0, 0, side);
  context.fillStyle = '#111827';
  context.font = `600 38px ${fontFamily()}`;
  context.textAlign = 'center';
  context.fillText(caption, side / 2, side + 60, side - 60);
  await downloadCanvas(canvas, filename);
}

export const fontFamily = (): string =>
  (typeof document !== 'undefined' && getComputedStyle(document.body).fontFamily) || 'system-ui, sans-serif';
