/**
 * Details the operator adds on the results screen when the car did not report
 * them (VIN, original battery size). They are marked as operator input in the
 * report, and the assessment is recomputed from the completed report.
 */
import type { ScanReport } from './report.js';
import { teslaModelFromVin, vinModelYear } from './vin.js';

export interface OperatorInput {
  /** Already validated and normalised. */
  vin?: string;
  capacityKwh?: number;
}

export function applyOperatorInput(report: ScanReport, input: OperatorInput): ScanReport {
  if (!input.vin && !input.capacityKwh) return report;
  const vehicle = { ...report.vehicle };
  if (input.vin && !report.vehicle.vin) {
    vehicle.vin = input.vin;
    vehicle.vinSource = 'user';
    vehicle.year ??= vinModelYear(input.vin);
    const tesla = vehicle.make === 'Tesla' ? teslaModelFromVin(input.vin) : undefined;
    if (tesla) vehicle.model = tesla;
  }
  if (input.capacityKwh && report.vehicle.nominalCapacitySource !== 'car') {
    vehicle.nominalCapacityKwh = input.capacityKwh;
    vehicle.nominalCapacitySource = 'user';
  }
  return { ...report, vehicle };
}
