/**
 * One scan, from an open transport to a finished report.
 *
 *   init → (identify, when auto-detecting) → vehicle driver steps → analyse
 *
 * Framework-free: the UI subscribes to state snapshots, tests drive it
 * directly with the simulator.
 */
import { getProfileInfo, profileForVin, type ProfileId } from '../../shared/profiles';
import { emptyReport, type Locale, type ScanReport } from '../../shared/report';
import { Elm327, ObdError, type CanDebugTraceEntry } from '../obd/elm327';
import type { Transport } from '../obd/transport/types';
import { readVin } from '../vehicles/obd2';
import { DRIVERS } from '../vehicles/registry';
import type { ScanContext, StepId } from '../vehicles/types';

export type StepStatus = 'pending' | 'active' | 'done';
export type Phase = 'running' | 'done' | 'error' | 'stopped';

export interface LogEntry {
  at: number;
  text: string;
}

export interface SessionState {
  phase: Phase;
  profileId: ProfileId | null;
  steps: Array<{ id: StepId; status: StepStatus }>;
  report: ScanReport;
  log: LogEntry[];
  error?: string;
  /** Message key when the error has a translated explanation. */
  errorKey?: 'scan.noProfile';
}

export interface SessionOptions {
  locale: Locale;
  profile: ProfileId | 'auto';
  userCapacityKwh?: number;
  debugCan?: boolean;
}

const MAX_LOG = 400;
const MAX_CAN_TRACE = 2000;

export class ScanSession {
  private state: SessionState;
  private readonly listeners = new Set<(state: SessionState) => void>();
  private readonly abort = new AbortController();
  private readonly startedAt = Date.now();
  private readonly canTrace: CanDebugTraceEntry[] = [];
  private readonly debugCanActive: boolean;
  private elm: Elm327 | null = null;
  /** The live report the drivers write into; snapshots are copied from it. */
  private readonly report: ScanReport;

  constructor(
    private readonly transport: Transport,
    private readonly options: SessionOptions,
  ) {
    this.debugCanActive = Boolean(options.debugCan) && transport.kind !== 'simulator';
    const profileId = options.profile === 'auto' ? null : options.profile;
    const report = emptyReport(options.locale, profileId ?? 'generic', transport.kind);
    report.meta.adapter.name = transport.name;
    this.report = report;
    this.state = {
      phase: 'running',
      profileId,
      steps: this.planSteps(profileId),
      report,
      log: [],
    };
  }

  subscribe(listener: (state: SessionState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  getState(): SessionState {
    return this.state;
  }

  getCanTrace(): CanDebugTraceEntry[] {
    return this.canTrace.slice();
  }

  private pushTrace = (entry: CanDebugTraceEntry): void => {
    if (!this.debugCanActive || this.canTrace.length >= MAX_CAN_TRACE) return;
    this.canTrace.push({
      ...entry,
      at: entry.at ?? Math.max(0, Date.now() - this.startedAt),
    });
  };

  private planSteps(profileId: ProfileId | null): SessionState['steps'] {
    const driverSteps = profileId ? DRIVERS[profileId].steps : (['battery', 'cells', 'dtc'] as StepId[]);
    const ids: StepId[] = ['init', ...(profileId ? [] : (['identify'] as StepId[])), ...driverSteps, 'analyse'];
    return Array.from(new Set(ids)).map((id) => ({ id, status: 'pending' as StepStatus }));
  }

  private emit(patch: Partial<SessionState> = {}): void {
    // Fresh snapshot of the live report (new identities so React re-renders).
    const live = this.report;
    this.state = {
      ...this.state,
      ...patch,
      report: {
        ...live,
        meta: { ...live.meta, adapter: { ...live.meta.adapter } },
        vehicle: { ...live.vehicle },
        battery: { ...live.battery },
        counters: { ...live.counters },
        cellVoltages: [...live.cellVoltages],
        moduleTempsC: [...live.moduleTempsC],
        dtcs: [...live.dtcs],
        notes: [...live.notes],
      },
    };
    for (const listener of this.listeners) listener(this.state);
  }

  private log = (text: string): void => {
    if (this.debugCanActive) {
      this.pushTrace({ kind: 'log', text: text.slice(0, 480) });
    }
    const log = [...this.state.log, { at: Date.now() - this.startedAt, text }];
    this.state.log = log.length > MAX_LOG ? log.slice(-MAX_LOG) : log;
    this.emit();
  };

  private setStep(id: StepId): void {
    let seen = false;
    const steps = this.state.steps.map((step) => {
      if (step.id === id) {
        seen = true;
        return { ...step, status: 'active' as StepStatus };
      }
      // Everything before the active step is done; keeps the list monotonic.
      return { ...step, status: seen ? step.status : ('done' as StepStatus) };
    });
    this.emit({ steps: seen ? steps : [...steps, { id, status: 'active' }] });
  }

  stop(): void {
    this.abort.abort();
  }

  async run(): Promise<ScanReport> {
    const report = this.report;
    const ctx: ScanContext = {
      elm: null as unknown as Elm327,
      report,
      options: { userCapacityKwh: this.options.userCapacityKwh },
      log: this.log,
      step: (id) => this.setStep(id),
      update: () => this.emit(),
      note: (message) => {
        if (report.notes.length < 50) report.notes.push(message.slice(0, 200));
      },
    };

    try {
      this.setStep('init');
      this.elm = new Elm327(
        this.transport,
        this.log,
        this.abort.signal,
        this.debugCanActive ? this.pushTrace : undefined,
      );
      ctx.elm = this.elm;
      const info = await this.elm.initialize();
      report.meta.adapter.firmware = [info.version, info.stn].filter(Boolean).join(' / ') || undefined;

      let profileId = this.state.profileId;
      if (!profileId) {
        this.setStep('identify');
        profileId = await this.identify(ctx);
        if (!profileId) {
          this.emit({ phase: 'error', errorKey: 'scan.noProfile', error: 'Vehicle not identified' });
          return report;
        }
        // Now that the driver is known, show its steps after init + identify.
        this.emit({
          profileId,
          steps: [
            { id: 'init', status: 'done' },
            { id: 'identify', status: 'active' },
            ...this.planSteps(profileId).filter((s) => s.id !== 'init' && s.id !== 'identify'),
          ],
        });
      } else if (getProfileInfo(profileId)?.acquisition === 'request') {
        // The user chose the car; still detect the protocol and read the VIN first.
        await this.identify(ctx);
      }
      report.meta.profileId = profileId;
      this.log(`Profile: ${getProfileInfo(profileId)?.name ?? profileId}`);

      await DRIVERS[profileId].run(ctx);

      this.setStep('analyse');
      report.meta.durationMs = Date.now() - this.startedAt;
      report.meta.createdAt = new Date().toISOString();
      this.emit({ phase: 'done', steps: this.state.steps.map((s) => ({ ...s, status: 'done' })) });
      return report;
    } catch (error) {
      const aborted = error instanceof ObdError && error.code === 'aborted';
      const message = error instanceof Error ? error.message : String(error);
      this.log(aborted ? 'Stopped by user.' : `Error: ${message}`);
      this.emit({ phase: aborted ? 'stopped' : 'error', error: aborted ? undefined : message });
      return report;
    } finally {
      await this.elm?.close().catch(() => undefined);
    }
  }

  /**
   * Finds the protocol (ATSP0 auto search), reads the VIN and maps it to a
   * profile. Returns null when nothing answered (e.g. a Tesla harness, where
   * the car never replies to OBD requests — the user must pick the model).
   */
  private async identify(ctx: ScanContext): Promise<ProfileId | null> {
    const elm = ctx.elm;
    await elm.setProtocol('0');
    try {
      await elm.obdRequest('0100', 12_000);
    } catch (error) {
      if (error instanceof ObdError && (error.code === 'aborted' || error.code === 'disconnected')) throw error;
      ctx.log(`No OBD-II answer: ${(error as Error).message}`);
      return null;
    }
    const protocol = await elm.describeProtocol();
    if (protocol) ctx.report.meta.protocol = protocol;
    // Pin the protocol that answered so later commands skip the search.
    await elm.setProtocol(/29/.test(protocol ?? '') ? '7' : '6');
    const vin = await readVin(ctx);
    ctx.update();
    const profile = profileForVin(vin);
    ctx.log(vin ? `VIN ${vin} → ${profile ?? 'generic'}` : 'VIN not available');
    return profile ?? (vin ? 'generic' : null);
  }
}
