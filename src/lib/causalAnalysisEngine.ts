import type { DatasetProfile } from "./dataset-profiler";
import { buildTimeSeries } from "./scalableAnalytics";

export type CausalEvidenceType = "correlation" | "lag" | "feature_importance";

export interface CausalEvidence {
  type: CausalEvidenceType;
  variable: string;
  value: number;
  description: string;
  lag?: number;
  direction?: "positive" | "negative";
}

export interface CausalInsight {
  suspectedCause: string;
  affectedMetric: string;
  explanation: string;
  confidenceScore: number;
  supportingEvidence: CausalEvidence[];
  likelyDirection: "increase" | "decrease" | "mixed";
}

export interface CausalAnalysisResult {
  affectedMetric: string;
  timeColumn?: string;
  insights: CausalInsight[];
  summary: string;
}

export interface CausalAnalysisOptions {
  timeColumn?: string;
  focusPeriod?: string;
  anomalyDescription?: string;
  maxLag?: number;
  maxCauses?: number;
}

interface RankedCause {
  variable: string;
  score: number;
  direction: "positive" | "negative";
  evidence: CausalEvidence[];
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function pearson(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return 0;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumX2 = 0;
  let sumY2 = 0;
  for (let index = 0; index < n; index++) {
    sumX += xs[index];
    sumY += ys[index];
    sumXY += xs[index] * ys[index];
    sumX2 += xs[index] * xs[index];
    sumY2 += ys[index] * ys[index];
  }
  const denominator = Math.sqrt((n * sumX2 - sumX * sumX) * (n * sumY2 - sumY * sumY));
  return denominator === 0 ? 0 : (n * sumXY - sumX * sumY) / denominator;
}

function detectTimeColumn(profile: DatasetProfile, options?: CausalAnalysisOptions): string | undefined {
  return options?.timeColumn || profile.time_series.primary_date_column || profile.date_columns[0];
}

function rankCandidateColumns(profile: DatasetProfile, metricColumn: string): string[] {
  return [...profile.numeric_columns]
    .filter((column) => column !== metricColumn)
    .sort((a, b) => {
      const featureA = profile.feature_importance.find((item) => item.column === a)?.score ?? 0;
      const featureB = profile.feature_importance.find((item) => item.column === b)?.score ?? 0;
      const corrA = Math.abs(profile.column_stats[a]?.correlation?.[metricColumn] ?? profile.column_stats[metricColumn]?.correlation?.[a] ?? 0);
      const corrB = Math.abs(profile.column_stats[b]?.correlation?.[metricColumn] ?? profile.column_stats[metricColumn]?.correlation?.[b] ?? 0);
      return featureB + corrB * 4 - (featureA + corrA * 4);
    })
    .slice(0, 10);
}

function correlationEvidence(profile: DatasetProfile, metricColumn: string, candidates: string[]): RankedCause[] {
  return candidates
    .map((candidate) => {
      const corr = profile.column_stats[candidate]?.correlation?.[metricColumn]
        ?? profile.column_stats[metricColumn]?.correlation?.[candidate]
        ?? 0;
      const absCorr = Math.abs(corr);
      if (absCorr < 0.35) return null;
      const direction = corr >= 0 ? "positive" : "negative";
      const evidence: CausalEvidence = {
        type: "correlation",
        variable: candidate,
        value: round(corr),
        direction,
        description: `${candidate} has a ${direction} correlation of ${corr.toFixed(2)} with ${metricColumn}.`,
      };
      return {
        variable: candidate,
        score: absCorr * 0.6,
        direction,
        evidence: [evidence],
      } satisfies RankedCause;
    })
    .filter((item): item is RankedCause => item !== null);
}

function lagEvidence(
  dataset: Record<string, any>[],
  profile: DatasetProfile,
  metricColumn: string,
  timeColumn: string | undefined,
  candidates: string[],
  maxLag = 4,
): RankedCause[] {
  if (!timeColumn) return [];
  const metricSeries = buildTimeSeries(dataset, timeColumn, metricColumn, 80);
  if (metricSeries.length < 6) return [];

  return candidates
    .map((candidate) => {
      const candidateSeries = buildTimeSeries(dataset, timeColumn, candidate, 80);
      if (candidateSeries.length < 6) return null;

      const candidateMap = new Map(candidateSeries.map((point) => [point.key, point.value]));
      const sharedKeys = metricSeries.map((point) => point.key).filter((key) => candidateMap.has(key));
      if (sharedKeys.length < 6) return null;

      const x = sharedKeys.map((key) => candidateMap.get(key) ?? 0);
      const y = sharedKeys.map((key) => metricSeries.find((point) => point.key === key)?.value ?? 0);

      let bestLag = 0;
      let bestCorr = 0;
      for (let lag = 1; lag <= Math.min(maxLag, Math.floor(sharedKeys.length / 3)); lag++) {
        const laggedX = x.slice(0, x.length - lag);
        const shiftedY = y.slice(lag);
        const corr = pearson(laggedX, shiftedY);
        if (Math.abs(corr) > Math.abs(bestCorr)) {
          bestCorr = corr;
          bestLag = lag;
        }
      }

      if (Math.abs(bestCorr) < 0.3 || bestLag === 0) return null;
      const direction = bestCorr >= 0 ? "positive" : "negative";
      const evidence: CausalEvidence = {
        type: "lag",
        variable: candidate,
        value: round(bestCorr),
        lag: bestLag,
        direction,
        description: `${candidate} leads ${metricColumn} by about ${bestLag} period${bestLag === 1 ? "" : "s"} with lag correlation ${bestCorr.toFixed(2)}.`,
      };
      return {
        variable: candidate,
        score: Math.abs(bestCorr) * 0.8,
        direction,
        evidence: [evidence],
      } satisfies RankedCause;
    })
    .filter((item): item is RankedCause => item !== null);
}

function featureImportanceEvidence(profile: DatasetProfile, metricColumn: string, candidates: string[]): RankedCause[] {
  const maxImportance = Math.max(...profile.feature_importance.map((item) => item.score), 1);
  return candidates
    .map((candidate) => {
      const feature = profile.feature_importance.find((item) => item.column === candidate);
      if (!feature || feature.score <= 0) return null;
      const corr = profile.column_stats[candidate]?.correlation?.[metricColumn]
        ?? profile.column_stats[metricColumn]?.correlation?.[candidate]
        ?? 0;
      const direction = corr >= 0 ? "positive" : "negative";
      const evidence: CausalEvidence = {
        type: "feature_importance",
        variable: candidate,
        value: round(feature.score),
        direction,
        description: `${candidate} is ranked as an important feature in the dataset profile (score ${feature.score.toFixed(2)}).`,
      };
      return {
        variable: candidate,
        score: (feature.score / maxImportance) * 0.4,
        direction,
        evidence: [evidence],
      } satisfies RankedCause;
    })
    .filter((item): item is RankedCause => item !== null);
}

function mergeCauses(causes: RankedCause[]): RankedCause[] {
  const merged = new Map<string, RankedCause>();
  for (const cause of causes) {
    const existing = merged.get(cause.variable);
    if (!existing) {
      merged.set(cause.variable, { ...cause, evidence: [...cause.evidence] });
      continue;
    }
    existing.score += cause.score;
    existing.evidence.push(...cause.evidence);
    if (existing.direction !== cause.direction) {
      existing.direction = "positive";
    }
  }
  return [...merged.values()].sort((a, b) => b.score - a.score);
}

function buildExplanation(
  cause: RankedCause,
  metricColumn: string,
  options?: CausalAnalysisOptions,
): string {
  const direction = cause.direction === "positive" ? "moves with" : "moves opposite to";
  const anomalyContext = options?.anomalyDescription ? ` for ${options.anomalyDescription}` : "";
  const periodContext = options?.focusPeriod ? ` around ${options.focusPeriod}` : "";
  const strongest = cause.evidence[0];
  return `${cause.variable} is a suspected cause${anomalyContext}${periodContext} because it ${direction} ${metricColumn} and is supported by ${cause.evidence.length} statistical signal${cause.evidence.length === 1 ? "" : "s"}. Strongest evidence: ${strongest.description}`;
}

function likelyDirection(cause: RankedCause): CausalInsight["likelyDirection"] {
  const hasPositive = cause.evidence.some((evidence) => evidence.direction === "positive");
  const hasNegative = cause.evidence.some((evidence) => evidence.direction === "negative");
  if (hasPositive && hasNegative) return "mixed";
  return hasPositive ? "increase" : "decrease";
}

export function analyzePotentialCauses(
  dataset: Record<string, any>[],
  profile: DatasetProfile,
  metricColumn: string,
  options: CausalAnalysisOptions = {},
): CausalAnalysisResult | null {
  if (!profile || dataset.length === 0) return null;
  if (!profile.numeric_columns.includes(metricColumn)) return null;

  const timeColumn = detectTimeColumn(profile, options);
  const candidates = rankCandidateColumns(profile, metricColumn);
  if (candidates.length === 0) {
    return {
      affectedMetric: metricColumn,
      timeColumn,
      insights: [],
      summary: `No strong candidate drivers were identified for ${metricColumn}.`,
    };
  }

  const merged = mergeCauses([
    ...correlationEvidence(profile, metricColumn, candidates),
    ...lagEvidence(dataset, profile, metricColumn, timeColumn, candidates, options.maxLag ?? 4),
    ...featureImportanceEvidence(profile, metricColumn, candidates),
  ]);

  const maxCauses = options.maxCauses ?? 5;
  const insights: CausalInsight[] = merged.slice(0, maxCauses).map((cause) => ({
    suspectedCause: cause.variable,
    affectedMetric: metricColumn,
    explanation: buildExplanation(cause, metricColumn, options),
    confidenceScore: Math.round(clamp(0.35 + cause.score / 2.2, 0.1, 0.99) * 100) / 100,
    supportingEvidence: cause.evidence.sort((a, b) => Math.abs(b.value) - Math.abs(a.value)),
    likelyDirection: likelyDirection(cause),
  }));

  const summary = insights.length === 0
    ? `No statistically supported causes were identified for ${metricColumn}.`
    : `Identified ${insights.length} likely cause${insights.length === 1 ? "" : "s"} for ${metricColumn}. Leading candidate: ${insights[0].suspectedCause}.`;

  return {
    affectedMetric: metricColumn,
    timeColumn,
    insights,
    summary,
  };
}
