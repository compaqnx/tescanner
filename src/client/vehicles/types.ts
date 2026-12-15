import type { ProfileId } from '../../shared/profiles';
import type { ScanReport } from '../../shared/report';
import type { Elm327 } from '../obd/elm327';

export type StepId = 'init' | 'identify' | 'obd' | 'battery' | 'cells' | 'counters' | 'dtc' | 'analyse';

export interface ScanOptions {
  /** Original pack capacity chosen by the user, in kWh. */
  userCapacityKwh?: number;
}

/** What a vehicle driver gets to work with during a scan. */
export interface ScanContext {
  elm: Elm327;
  /** Mutable accumulator; drivers fill it in as data arrives. */
  report: ScanReport;
  options: ScanOptions;
  log(message: string): void;
  /** Marks the step the driver is working on (drives the progress UI). */
  step(id: StepId): void;
  /** Tells the UI the report changed (live values). */
  update(): void;
  /** Adds a note to the report (shown in results and PDF). */
  note(message: string): void;
}

export interface VehicleDriver {
  id: ProfileId;
  /** Steps this driver goes through, in order, for the progress list. */
  steps: StepId[];
  run(ctx: ScanContext): Promise<void>;
}
