/** All persistent state behind one object. */
import { CodeStore } from './codes.js';
import { openDatabase, type Db } from './db.js';
import { EventLog } from './events.js';
import { ReportLog } from './reports.js';
import { SettingsStore, type Settings } from './settings.js';
import { computeStats } from './stats.js';

export class Store {
  readonly codes: CodeStore;
  readonly events: EventLog;
  readonly reports: ReportLog;
  readonly settings: SettingsStore;

  constructor(
    readonly db: Db,
    defaults: Settings,
  ) {
    this.settings = new SettingsStore(db, defaults);
    this.codes = new CodeStore(db);
    this.events = new EventLog(db);
    this.reports = new ReportLog(db);
  }

  static open(dataDir: string, defaults: Settings): Store {
    return new Store(openDatabase(dataDir), defaults);
  }

  stats(days: number) {
    return computeStats(this.db, days);
  }

  /** Applies the retention setting; returns how many rows were removed. */
  purge(now = Date.now()): { reports: number; events: number } {
    const cutoff = now - this.settings.get().retentionDays * 86_400_000;
    return { reports: this.reports.purge(cutoff), events: this.events.purge(cutoff) };
  }

  close(): void {
    if (this.db.isOpen) this.db.close();
  }
}

export type { Settings };
