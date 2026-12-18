/** All persistent state behind one object. */
import { BackupStore } from './backup.js';
import { CanDebugStore } from './canDebug.js';
import { CodeStore } from './codes.js';
import { openDatabase, type Db } from './db.js';
import { EventLog } from './events.js';
import { FeedbackStore } from './feedback.js';
import { ManualEstimateStore } from './manualEstimates.js';
import { ReportLog } from './reports.js';
import { PassportStore } from './passports.js';
import { SettingsStore, type Settings } from './settings.js';
import { ShopStore } from './shop.js';
import { UserStore } from './users.js';
import { VisitLog, visitorDay } from './visits.js';
import { computePublicModels, computeStats, countFinishedScans } from './stats.js';

export class Store {
  readonly backups: BackupStore;
  readonly canDebug: CanDebugStore;
  readonly codes: CodeStore;
  readonly events: EventLog;
  readonly feedback: FeedbackStore;
  readonly manualEstimates: ManualEstimateStore;
  readonly reports: ReportLog;
  readonly settings: SettingsStore;
  readonly shop: ShopStore;
  readonly users: UserStore;
  readonly passports: PassportStore;
  readonly visits: VisitLog;

  constructor(
    readonly db: Db,
    defaults: Settings,
    dataDir = ':memory:',
  ) {
    this.settings = new SettingsStore(db, defaults);
    this.backups = new BackupStore(db, dataDir, () => {
      this.settings.reload();
    });
    this.canDebug = new CanDebugStore(dataDir);
    this.codes = new CodeStore(db);
    this.events = new EventLog(db);
    this.feedback = new FeedbackStore(db);
    this.manualEstimates = new ManualEstimateStore(db);
    this.reports = new ReportLog(db);
    this.shop = new ShopStore(db);
    this.users = new UserStore(db);
    this.passports = new PassportStore(db);
    this.visits = new VisitLog(db);
  }

  static open(dataDir: string, defaults: Settings): Store {
    return new Store(openDatabase(dataDir), defaults, dataDir);
  }

  stats(days: number) {
    return computeStats(this.db, days);
  }

  finishedScansCount(): number {
    return countFinishedScans(this.db);
  }

  publicModels(limit = 50) {
    return computePublicModels(this.db, limit);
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
    this.canDebug.close();
    if (this.db.isOpen) this.db.close();
  }
}

export type { Settings };
