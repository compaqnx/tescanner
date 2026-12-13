/** All persistent state behind one object. */
import { CodeStore } from './codes.js';
import { openDatabase, type Db } from './db.js';
import { EventLog } from './events.js';
import { ReportLog } from './reports.js';
import { PassportStore } from './passports.js';
import { SettingsStore, type Settings } from './settings.js';
import { UserStore } from './users.js';
import { VisitLog, visitorDay } from './visits.js';
import { computeStats } from './stats.js';

export class Store {
  readonly codes: CodeStore;
  readonly events: EventLog;
  readonly reports: ReportLog;
  readonly settings: SettingsStore;
  readonly users: UserStore;
  readonly passports: PassportStore;
  readonly visits: VisitLog;

  constructor(
    readonly db: Db,
    defaults: Settings,
  ) {
    this.settings = new SettingsStore(db, defaults);
    this.codes = new CodeStore(db);
    this.events = new EventLog(db);
    this.reports = new ReportLog(db);
    this.users = new UserStore(db);
    this.passports = new PassportStore(db);
    this.visits = new VisitLog(db);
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
    this.users.purgeTokens(now);
    // Visitor counts are kept for two years at most: they hold no personal data.
    this.visits.purge(visitorDay(now - 730 * 86_400_000));
    // A scan that belongs to an account is that person's own record: it stays
    // until they delete it or close the account.
    return { reports: this.reports.purge(cutoff), events: this.events.purge(cutoff) };
  }

  close(): void {
    if (this.db.isOpen) this.db.close();
  }
}

export type { Settings };
