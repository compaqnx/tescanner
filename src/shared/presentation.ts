/**
 * Turns a report into labelled, formatted rows. Both the results screen and the
 * PDF render these, so wording, units and rounding are identical everywhere.
 */
import { nonAcChargedKwh, type Assessment, type Factor } from './health.js';
import { formatDateTime, formatNumber, translator, type MessageKey } from './i18n/index.js';
import { getProfileInfo } from './profiles.js';
import type { Locale, ScanReport } from './report.js';

export interface Row {
  key: MessageKey;
  value: string;
}

export interface Sections {
  vehicle: Row[];
  battery: Row[];
  charging: Row[];
  cellStats: Row[];
  /** Key measurements this car did not provide (listed so their absence is explicit). */
  missing: MessageKey[];
}

export function formatFactorValue(factor: Factor, locale: Locale): string {
  const t = translator(locale);
  const n = (value: number, digits: number) => formatNumber(locale, value, digits);
  const cell = factor.cellNo ? ` · ${t('field.cellNo', { no: factor.cellNo })}` : '';
  switch (factor.unit) {
    case '%':
      return `${n(factor.value, 1)} %${cell}`;
    case 'mV':
      return `${n(factor.value, 0)} mV${cell}`;
    case '°C':
      return `${n(factor.value, 1)} °C`;
    case 'kΩ':
      return `${n(factor.value, 0)} kΩ`;
    case 'cycles':
      return `~${n(factor.value, 0)}`;
  }
}

export function buildSections(report: ScanReport, assessment: Assessment, locale: Locale): Sections {
  const t = translator(locale);
  const n = (value: number, digits = 1) => formatNumber(locale, value, digits);
  const rows: Sections = { vehicle: [], battery: [], charging: [], cellStats: [], missing: [] };

  const push = (list: Row[], key: MessageKey, value: string | undefined | null) => {
    if (value !== undefined && value !== null && value !== '') list.push({ key, value });
  };
  const fmt = (value: number | undefined, unit: string, digits = 1) =>
    value === undefined ? undefined : `${n(value, digits)} ${unit}`.trim();

  const { vehicle, battery, counters, meta } = report;
  const profile = getProfileInfo(meta.profileId);

  // Vehicle
  push(rows.vehicle, 'field.vin', vehicle.vin && (vehicle.vinSource === 'user' ? `${vehicle.vin} · ${t('field.vin.user')}` : vehicle.vin));
  push(rows.vehicle, 'field.make', vehicle.make ?? profile?.make);
  push(rows.vehicle, 'field.model', vehicle.model);
  push(rows.vehicle, 'field.year', vehicle.year?.toString());
  push(rows.vehicle, 'field.profile', profile ? `${profile.make} — ${profile.name}` : meta.profileId);
  push(rows.vehicle, 'field.odometer', fmt(vehicle.odometerKm, 'km', 0));
  push(
    rows.vehicle,
    'field.nominalCapacity',
    vehicle.nominalCapacityKwh === undefined
      ? undefined
      : `${n(vehicle.nominalCapacityKwh)} kWh${vehicle.nominalCapacitySource ? ` · ${t(`field.capacitySource.${vehicle.nominalCapacitySource}`)}` : ''}`,
  );
  push(rows.vehicle, 'field.chemistry', vehicle.chemistry);
  push(
    rows.vehicle,
    'field.adapter',
    [meta.adapter.name, meta.adapter.firmware].filter(Boolean).join(' · ') || meta.adapter.transport,
  );
  push(rows.vehicle, 'field.protocol', meta.protocol);
  push(rows.vehicle, 'field.date', formatDateTime(locale, meta.createdAt));
  if (meta.durationMs !== undefined) push(rows.vehicle, 'field.duration', `${Math.round(meta.durationMs / 1000)} s`);

  // Battery
  if (assessment.sohPct !== null) push(rows.battery, 'field.sohPct', `${n(assessment.sohPct)} %`);
  push(rows.battery, 'field.socBmsPct', fmt(battery.socBmsPct, '%'));
  push(rows.battery, 'field.socDisplayPct', fmt(battery.socDisplayPct, '%'));
  push(rows.battery, 'field.packVoltageV', fmt(battery.packVoltageV, 'V'));
  push(rows.battery, 'field.packCurrentA', fmt(battery.packCurrentA, 'A'));
  const powerKw =
    battery.packVoltageV !== undefined && battery.packCurrentA !== undefined ? (battery.packVoltageV * battery.packCurrentA) / 1000 : undefined;
  if (powerKw !== undefined) push(rows.battery, 'field.powerKw', `${n(powerKw, 2)} kW`);
  if (battery.charging) {
    // AC on-board chargers top out around 22 kW; above that it is a DC charger.
    const kw = Math.abs(powerKw ?? 0);
    push(
      rows.battery,
      'field.chargingNow',
      battery.charging === 'idle' ? t('charging.idle') : t(kw > 22 ? 'charging.dc' : 'charging.ac', { kw: n(kw, 1) }),
    );
  }
  push(rows.battery, 'field.nominalFullKwh', fmt(battery.nominalFullKwh, 'kWh'));
  push(rows.battery, 'field.energyRemainingKwh', fmt(battery.energyRemainingKwh, 'kWh'));
  push(rows.battery, 'field.energyBufferKwh', fmt(battery.energyBufferKwh, 'kWh'));
  push(rows.battery, 'field.capacityAh', fmt(battery.capacityAh, 'Ah', 2));
  push(rows.battery, 'field.hxPct', fmt(battery.hxPct, '%', 2));
  const cells = assessment.cells;
  push(
    rows.battery,
    'field.cellVoltageMaxV',
    battery.cellVoltageMaxV === undefined || cells
      ? undefined
      : `${n(battery.cellVoltageMaxV, 3)} V${battery.cellVoltageMaxNo ? ` · ${t('field.cellNo', { no: battery.cellVoltageMaxNo })}` : ''}`,
  );
  push(
    rows.battery,
    'field.cellVoltageMinV',
    battery.cellVoltageMinV === undefined || cells
      ? undefined
      : `${n(battery.cellVoltageMinV, 3)} V${battery.cellVoltageMinNo ? ` · ${t('field.cellNo', { no: battery.cellVoltageMinNo })}` : ''}`,
  );
  push(
    rows.battery,
    'field.deteriorationMaxPct',
    battery.deteriorationMaxPct === undefined
      ? undefined
      : `${n(battery.deteriorationMaxPct)} %${battery.deteriorationMaxCellNo ? ` · ${t('field.cellNo', { no: battery.deteriorationMaxCellNo })}` : ''}`,
  );
  // Some BMSs name the most deteriorated cell without a figure (Hyundai / Kia 0105).
  if (battery.deteriorationMaxPct === undefined && battery.deteriorationMaxCellNo) {
    push(rows.battery, 'field.mostDeterioratedCell', t('field.cellNo', { no: battery.deteriorationMaxCellNo }));
  }
  push(
    rows.battery,
    'field.deteriorationMinPct',
    battery.deteriorationMinPct === undefined
      ? undefined
      : `${n(battery.deteriorationMinPct)} %${battery.deteriorationMinCellNo ? ` · ${t('field.cellNo', { no: battery.deteriorationMinCellNo })}` : ''}`,
  );
  // The per-module list, when present, is finer than the BMS summary (0.5 °C steps).
  const temps = report.moduleTempsC;
  push(rows.battery, 'field.tempMaxC', fmt(temps.length >= 2 ? Math.max(...temps) : battery.tempMaxC, '°C'));
  push(rows.battery, 'field.tempMinC', fmt(temps.length >= 2 ? Math.min(...temps) : battery.tempMinC, '°C'));
  push(rows.battery, 'field.tempInletC', fmt(battery.tempInletC, '°C'));
  push(rows.battery, 'field.isolationKohm', fmt(battery.isolationKohm, 'kΩ', 0));
  if (battery.hvilFault !== undefined) push(rows.battery, 'field.hvilFault', t(battery.hvilFault ? 'common.yes' : 'common.no'));
  push(rows.battery, 'field.auxBatteryV', fmt(battery.auxBatteryV, 'V'));
  push(rows.battery, 'field.maxChargePowerKw', fmt(battery.maxChargePowerKw, 'kW'));
  push(rows.battery, 'field.maxDischargePowerKw', fmt(battery.maxDischargePowerKw, 'kW'));

  // Charging & usage
  push(rows.charging, 'field.acChargeCount', counters.acChargeCount?.toLocaleString(locale));
  push(rows.charging, 'field.dcChargeCount', counters.dcChargeCount?.toLocaleString(locale));
  push(rows.charging, 'field.chargedKwh', fmt(counters.chargedKwh, 'kWh', 0));
  push(rows.charging, 'field.dischargedKwh', fmt(counters.dischargedKwh, 'kWh', 0));
  push(rows.charging, 'field.acChargedKwh', fmt(counters.acChargedKwh, 'kWh', 0));
  push(rows.charging, 'field.dcChargedKwh', fmt(counters.dcChargedKwh, 'kWh', 0));
  const nonAc = nonAcChargedKwh(report);
  push(rows.charging, 'field.nonAcChargedKwh', nonAc === null ? undefined : fmt(nonAc, 'kWh', 0));
  push(rows.charging, 'field.chargedAh', fmt(counters.chargedAh, 'Ah', 0));
  push(rows.charging, 'field.dischargedAh', fmt(counters.dischargedAh, 'Ah', 0));
  if (assessment.equivalentCycles !== null) {
    push(rows.charging, 'field.equivalentCycles', `~${n(assessment.equivalentCycles, 0)}`);
  }
  push(rows.charging, 'field.operatingHours', fmt(counters.operatingHours, 'h', 0));
  push(rows.charging, 'field.batteryOdometerKm', fmt(counters.batteryOdometerKm, 'km', 0));

  // Cells
  if (cells) {
    push(
      rows.cellStats,
      'field.cellsRead',
      battery.cellCountExpected ? `${cells.count} / ${battery.cellCountExpected}` : String(cells.count),
    );
    // When every cell reads the same, no cell is "the" highest or lowest.
    const which = (no: number) => (cells.uniform ? t('field.allCells') : t('field.cellNo', { no }));
    push(rows.cellStats, 'field.cellVoltageMaxV', `${n(cells.maxV, 3)} V · ${which(cells.maxNo)}`);
    push(rows.cellStats, 'field.cellVoltageMinV', `${n(cells.minV, 3)} V · ${which(cells.minNo)}`);
    push(rows.cellStats, 'field.cellAvgV', `${n(cells.avgV, 3)} V`);
    push(rows.cellStats, 'field.cellDeltaMv', `${n(cells.deltaMv, 0)} mV`);
    push(rows.cellStats, 'field.cellStdMv', `${n(cells.stdMv, 1)} mV`);
    if (cells.uniform) push(rows.cellStats, 'field.cellUniform', t('field.cellUniformValue'));
  }

  // Key measurements the car did not provide: listed so the reader knows they were looked for.
  const has = (...values: unknown[]) => values.some((value) => value !== undefined && value !== null);
  const missing: Array<[MessageKey, boolean]> = [
    ['field.vin', has(vehicle.vin)],
    ['field.sohPct', assessment.sohPct !== null],
    ['field.isolationKohm', has(battery.isolationKohm)],
    ['field.dcChargedKwh', has(counters.dcChargedKwh, counters.dcChargeCount)],
    ['field.odometer', has(vehicle.odometerKm, counters.batteryOdometerKm)],
  ];
  rows.missing = missing.filter(([, present]) => !present).map(([key]) => key);

  return rows;
}
