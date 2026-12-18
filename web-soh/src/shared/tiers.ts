/**
 * Who is using the scanner, and what they get. The client hides what it may
 * not show; the server refuses it as well, so the tier is never only a UI rule.
 *
 *   visitor  nobody signed in: the scan runs and the result is shown, but
 *            nothing is kept and there is no PDF
 *   user     a personal account: full report, PDF, saved history, passports
 *   code     a workshop access code: full report and PDF, shared history in
 *            the admin area rather than a personal one
 */
export type Tier = 'visitor' | 'user' | 'code';

export interface Entitlements {
  /** Download the PDF report. */
  pdf: boolean;
  /** Keep the scan on the server. */
  store: boolean;
  /** A personal list of past scans. */
  history: boolean;
  /** Share a public battery passport. */
  passport: boolean;
  /** Per-cell voltages, module temperatures and the detailed tables. */
  detail: boolean;
  /** Premium AI diagnostic interpretation for real OBD-II battery scans. */
  aiAnalysis: boolean;
}

const ENTITLEMENTS: Record<Tier, Entitlements> = {
  visitor: { pdf: false, store: false, history: false, passport: false, detail: false, aiAnalysis: false },
  user: { pdf: true, store: true, history: true, passport: true, detail: true, aiAnalysis: true },
  code: { pdf: true, store: true, history: false, passport: false, detail: true, aiAnalysis: true },
};

export function entitlements(tier: Tier): Entitlements {
  return ENTITLEMENTS[tier];
}

/** What a visitor is offered to unlock, in the order the UI should mention it. */
export const VISITOR_LOCKED: Array<keyof Entitlements> = ['pdf', 'aiAnalysis', 'store', 'history', 'passport', 'detail'];
