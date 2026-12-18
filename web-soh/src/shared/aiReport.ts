/** Shared types for Premium AI Battery Report Analysis. */
import type { Verdict } from './health.js';

export type AiAnalysisSource = 'predefined' | 'gemini' | 'cache';

export interface AiReportAnalysis {
  /** 'predefined' (99-100% healthy pack, 0 tokens), 'gemini' (fresh LLM analysis), or 'cache' (reused compact digest). */
  source: AiAnalysisSource;
  /** Gemini model used when source === 'gemini' | 'cache', or null when locally pre-defined. */
  model: string | null;
  /** Whether an external AI API request was avoided (predefined 99-100% or cache hit). */
  zeroApiTokens: boolean;
  locale: 'en' | 'ro';
  verdict: Verdict;
  sohPct: number | null;
  headline: string;
  summary: string;
  strengths: string[];
  watchouts: string[];
  recommendations: string[];
  resaleNote: string;
  generatedAt: string;
}
