/**
 * Renders a validated ScanReport into a PDF (pdfmake, server-side).
 *
 * Security: pdfmake is configured to never fetch URLs and to read only the
 * bundled font files, so report content cannot make the server load anything.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import pdfmake from 'pdfmake';
import type { Content, TableCell } from 'pdfmake';

type TDocumentDefinitions = Parameters<typeof pdfmake.createPdf>[0];
import { assess, type FactorState, type Verdict } from '../../shared/health.js';
import { formatNumber, translator, type MessageKey } from '../../shared/i18n/index.js';
import { buildSections, formatFactorValue, type Row } from '../../shared/presentation.js';
import { getProfileInfo } from '../../shared/profiles.js';
import type { ScanReport } from '../../shared/report.js';
import { cellChartSvg, COLORS, gaugeSvg } from './charts.js';

const require = createRequire(import.meta.url);
const FONT_DIR = path.join(path.dirname(require.resolve('pdfmake/package.json')), 'fonts', 'Roboto');

pdfmake.setFonts({
  Roboto: {
    normal: path.join(FONT_DIR, 'Roboto-Regular.ttf'),
    bold: path.join(FONT_DIR, 'Roboto-Medium.ttf'),
    italics: path.join(FONT_DIR, 'Roboto-Italic.ttf'),
    bolditalics: path.join(FONT_DIR, 'Roboto-MediumItalic.ttf'),
  },
});
pdfmake.setUrlAccessPolicy(() => false);
pdfmake.setLocalAccessPolicy((file) => path.resolve(file).startsWith(FONT_DIR));

const VERDICT_COLOR: Record<Verdict, string> = {
  excellent: COLORS.good,
  good: COLORS.good,
  fair: COLORS.watch,
  poor: COLORS.bad,
  check: COLORS.bad,
  unknown: COLORS.unknown,
};
const STATE_COLOR: Record<FactorState, string> = {
  good: COLORS.good,
  watch: COLORS.watch,
  bad: COLORS.bad,
  info: COLORS.info,
};

/** Stable fingerprint of the report data (key order independent). */
export function fingerprint(report: ScanReport): string {
  const canonical = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(canonical)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.keys(value as object)
              .sort()
              .map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
          )
        : value;
  const hash = createHash('sha256').update(JSON.stringify(canonical(report))).digest('hex');
  return hash.slice(0, 32).match(/.{4}/g)!.join(' ').toUpperCase();
}

export interface RenderOptions {
  companyName?: string;
  /** Reuse an existing report id (re-download from the history). */
  id?: string;
  /**
   * Where the printed QR code points, with {id} standing for the report id:
   * the owner's battery passport when it is shared, a short notice otherwise.
   */
  verifyUrl?: string;
}

export interface RenderedReport {
  id: string;
  fingerprint: string;
  pdf: Buffer;
}

export async function renderReportPdf(report: ScanReport, options: RenderOptions = {}): Promise<RenderedReport> {
  const locale = report.meta.locale;
  const t = translator(locale);
  const num = (value: number, digits: number) => formatNumber(locale, value, digits);
  const health = assess(report);
  const sections = buildSections(report, health, locale);
  const profile = getProfileInfo(report.meta.profileId);
  const id = options.id ?? randomUUID();
  const print = fingerprint(report);
  const demo = report.meta.adapter.transport === 'simulator';

  const heading = (key: MessageKey): Content => ({ text: t(key), style: 'h2', margin: [0, 16, 0, 6] });
  const kvTable = (rows: Row[]): Content =>
    rows.length === 0
      ? { text: t('report.none'), style: 'muted' }
      : {
          table: {
            widths: ['45%', '*'],
            body: rows.map((row) => [
              { text: t(row.key), style: 'label' },
              { text: row.value, style: 'value' },
            ]),
          },
          layout: 'zebra',
        };

  const verdictColor = VERDICT_COLOR[health.verdict];
  const verifyLink = options.verifyUrl?.replace('{id}', encodeURIComponent(id));
  const qrColumn: Content[] = verifyLink
    ? [
        {
          width: 92,
          margin: [8, 10, 0, 0],
          stack: [
            { qr: verifyLink, fit: 84, eccLevel: 'M', alignment: 'center' },
            { text: t('report.qrCaption'), fontSize: 6.5, color: COLORS.muted, alignment: 'center', margin: [0, 4, 0, 0] },
          ],
        } as Content,
      ]
    : [];
  const summary: Content = {
    columns: [
      { svg: gaugeSvg(health.sohPct, verdictColor, 'SOH', health.sohPct === null ? '—' : `${num(health.sohPct, 1)}%`), width: 150 },
      {
        width: '*',
        margin: [16, 18, 0, 0],
        stack: [
          { text: t('results.soh'), style: 'muted' },
          { text: t(`verdict.${health.verdict}` as MessageKey), fontSize: 22, bold: true, color: verdictColor, margin: [0, 2, 0, 4] },
          { text: t(`verdict.${health.verdict}.desc` as MessageKey), margin: [0, 0, 0, 6] },
          ...(health.verdictReason ? [{ text: t(health.verdictReason), italics: true, color: COLORS.watch, margin: [0, 0, 0, 6] } as Content] : []),
          ...(health.sohSource
            ? [{ text: t(`results.sohSource.${health.sohSource}` as MessageKey), style: 'muted' } as Content]
            : []),
          {
            text: [profile ? `${profile.make} — ${profile.name}` : '', report.vehicle.vin ? `  ·  VIN ${report.vehicle.vin}` : ''].join(''),
            style: 'muted',
            margin: [0, 6, 0, 0],
          },
        ],
      },
      ...qrColumn,
    ],
  };

  const factorTable: Content =
    health.factors.length === 0
      ? { text: t('report.none'), style: 'muted' }
      : {
          table: {
            widths: ['*', 'auto', 70],
            body: health.factors.map((factor) => [
              {
                stack: [
                  { text: t(`factor.${factor.id}` as MessageKey), style: 'value' },
                  { text: t(`factor.detail.${factor.id}` as MessageKey), style: 'muted', fontSize: 7.5 },
                ],
              },
              { text: formatFactorValue(factor, locale), style: 'value', alignment: 'right', margin: [0, 4, 0, 0] },
              {
                text: t(`factor.state.${factor.state}` as MessageKey),
                color: '#ffffff',
                fillColor: STATE_COLOR[factor.state],
                bold: true,
                alignment: 'center',
                fontSize: 8,
                margin: [0, 5, 0, 0],
              },
            ]),
          },
          layout: 'lines',
        };

  const cellContent: Content[] = [];
  if (report.cellVoltages.length > 0) {
    cellContent.push(heading('results.cells'));
    const chart = cellChartSvg(report.cellVoltages, locale);
    if (chart) cellContent.push({ svg: chart, width: 515, margin: [0, 0, 0, 8] });
    cellContent.push({
      unbreakable: true,
      stack: [{ text: t('report.cellStats'), style: 'h3' }, kvTable(sections.cellStats)],
    });
    const perRow = 8;
    const body: TableCell[][] = [];
    for (let i = 0; i < report.cellVoltages.length; i += perRow) {
      const row: TableCell[] = [];
      for (let j = 0; j < perRow; j += 1) {
        const v = report.cellVoltages[i + j];
        const marked = health.cells && !health.cells.uniform;
        const isMin = marked && i + j + 1 === health.cells!.minNo;
        const isMax = marked && i + j + 1 === health.cells!.maxNo;
        row.push(
          v === undefined
            ? ''
            : {
                text: [{ text: `${i + j + 1}  `, color: COLORS.muted, fontSize: 6.5 }, { text: num(v, 3) }],
                color: isMin ? COLORS.bad : isMax ? COLORS.good : COLORS.ink,
                bold: Boolean(isMin || isMax),
                fontSize: 7.5,
              },
        );
      }
      body.push(row);
    }
    const cellTableStack: Content[] = [
      { text: t('report.cellTable'), style: 'h3', pageBreak: report.cellVoltages.length > 120 ? 'before' : undefined },
      { table: { widths: Array(perRow).fill('*'), body }, layout: 'zebra' },
    ];
    if (report.cellVoltages.length <= 160) {
      cellContent.push({ unbreakable: true, stack: cellTableStack });
    } else {
      cellContent.push(...cellTableStack);
    }
  }

  const temps: Content[] =
    report.moduleTempsC.length > 0
      ? [
          {
            unbreakable: true,
            stack: [
              { text: t('report.moduleTemps'), style: 'h3' },
              {
                text: report.moduleTempsC.map((v, i) => `#${i + 1}: ${num(v, 1)}`).join('    '),
                fontSize: 8,
              },
            ],
          },
        ]
      : [];

  const dtcs: Content =
    report.dtcs.length === 0
      ? { text: t('results.dtcs.none'), style: 'muted' }
      : {
          table: {
            widths: [60, '*'],
            body: report.dtcs.map((dtc) => [{ text: dtc.code, bold: true }, { text: t(`dtc.${dtc.status}` as MessageKey) }]),
          },
          layout: 'zebra',
        };

  const formatNote = (note: string): string => {
    const missingMatch = /^Cells read: (\d+) of (\d+)\. No value for (.+) \(reported as not available by the BMS or not received\)\.$/.exec(note);
    if (missingMatch) {
      return t('tesla.note.missingCells', { read: missingMatch[1], expected: missingMatch[2], cells: missingMatch[3] });
    }
    if (note === 'The BMS energy message (0x352) gave no usable full-pack energy, so SOH cannot be calculated. Wake the car (open the app or a door) and scan again.') {
      return t('tesla.note.noEnergy');
    }
    if (note === 'Isolation resistance is measured only with the high-voltage system on; the car reported it as not measured (HV off), so it is not rated.') {
      return t('tesla.note.isolationHvOff');
    }
    return note;
  };

  const doc: TDocumentDefinitions = {
    pageSize: 'A4',
    pageMargins: [40, 64, 40, 48],
    pageBreakBefore: (currentNode, { getFollowingNodesOnPage }) =>
      (currentNode.style === 'h2' || currentNode.style === 'h3') && getFollowingNodesOnPage().length === 0,
    info: { title: t('report.title'), creator: t('app.name'), subject: report.vehicle.vin ?? '' },
    ...(demo ? { watermark: { text: 'DEMO', color: COLORS.unknown, opacity: 0.12, bold: true } } : {}),
    defaultStyle: { font: 'Roboto', fontSize: 9, color: COLORS.ink, lineHeight: 1.2 },
    styles: {
      title: { fontSize: 20, bold: true },
      h2: { fontSize: 13, bold: true, color: COLORS.ink },
      h3: { fontSize: 10, bold: true, margin: [0, 8, 0, 4] },
      label: { color: COLORS.muted },
      value: { bold: true },
      muted: { color: COLORS.muted, fontSize: 8 },
    },
    header: () => ({
      margin: [40, 22, 40, 0],
      columns: [
        { text: [{ text: '■ ', color: COLORS.accent }, { text: t('app.name'), bold: true }], fontSize: 10 },
        { text: options.companyName ?? '', alignment: 'right', color: COLORS.muted, fontSize: 9 },
      ],
    }),
    footer: (page, pages) => ({
      margin: [40, 12, 40, 0],
      columns: [
        { text: `${t('report.id')}: ${id}\n${t('report.fingerprint')}: ${print}`, fontSize: 6.5, color: COLORS.muted },
        { text: t('report.page', { page, pages }), alignment: 'right', fontSize: 8, color: COLORS.muted },
      ],
    }),
    content: [
      { text: t('report.title'), style: 'title' },
      { text: t('report.subtitle'), style: 'muted', fontSize: 10, margin: [0, 2, 0, 12] },
      {
        canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 1, lineColor: COLORS.line }],
        margin: [0, 0, 0, 10],
      },
      summary,
      ...(report.meta.experimental
        ? [{ text: t('report.experimental'), style: 'muted', italics: true, margin: [0, 8, 0, 0] } as Content]
        : []),
      ...(report.battery.charging === 'charging'
        ? [{ text: t('results.chargingNote'), style: 'muted', italics: true, margin: [0, 6, 0, 0] } as Content]
        : []),
      heading('results.factors'),
      factorTable,
      heading('results.vehicle'),
      kvTable(sections.vehicle),
      heading('results.battery'),
      kvTable(sections.battery),
      ...temps,
      ...cellContent,
      heading('results.charging'),
      kvTable(sections.charging),
      heading('results.dtcs'),
      dtcs,
      ...(sections.missing.length
        ? [heading('results.missing'), { text: sections.missing.map((key) => t(key)).join(' · '), fontSize: 8.5, color: COLORS.muted } as Content]
        : []),
      ...(report.notes.length
        ? [heading('results.notes'), { ul: report.notes.map(formatNote), fontSize: 8, color: COLORS.muted } as Content]
        : []),
      heading('report.methodology'),
      { text: t('report.methodology.body'), style: 'muted', fontSize: 8.5, alignment: 'justify' },
    ],
  };

  const pdf = await pdfmake.createPdf(doc).getBuffer();
  return { id, fingerprint: print, pdf };
}

const TABLE_LAYOUTS = {
  zebra: {
    fillColor: (row: number) => (row % 2 === 0 ? COLORS.panel : null),
    hLineWidth: () => 0,
    vLineWidth: () => 0,
    paddingTop: () => 3,
    paddingBottom: () => 3,
  },
  lines: {
    hLineWidth: (i: number, node: { table: { body: unknown[] } }) => (i === 0 || i === node.table.body.length ? 0 : 0.5),
    hLineColor: () => COLORS.line,
    vLineWidth: () => 0,
    paddingTop: () => 5,
    paddingBottom: () => 5,
  },
};

pdfmake.addTableLayouts(TABLE_LAYOUTS);
