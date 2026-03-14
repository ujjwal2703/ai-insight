/**
 * Root Cause Detection Engine
 *
 * Analyzes anomalies and metric changes to identify contributing factors
 * by examining correlations across categorical segments and numeric variables.
 */

import { groupBy, columnAggregate } from "./queryLayer";
import type { DatasetProfile } from "./dataset-profiler";
import type { Insight } from "./insightEngine";

export interface RootCause {
  factor: string;
  factorType: "categorical" | "numeric";
  impact: "high" | "medium" | "low";
  direction: "increase" | "decrease";
  description: string;
  segment?: string;
  correlation?: number;
  contributionPct: number;
  avgMetric?: number;
  baselineDelta?: number;
  evidenceCount: number;
  score: number;
}

export interface RootCauseResult {
  metric: string;
  anomalyDescription: string;
  causes: RootCause[];
  summary: string;
  baselineValue: number;
  analyzedRows: number;
  relatedInsightCount: number;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function scoreCause(cause: Omit<RootCause, "score">): number {
  const impactWeight = cause.impact === "high" ? 35 : cause.impact === "medium" ? 22 : 12;
  const contributionWeight = Math.min(cause.contributionPct, 100) * 0.45;
  const deltaWeight = Math.min(Math.abs(cause.baselineDelta ?? 0), 100) * 0.3;
  const evidenceWeight = Math.min(cause.evidenceCount, 25) * 1.1;
  const correlationWeight = Math.abs(cause.correlation ?? 0) * 18;
  return round(impactWeight + contributionWeight + deltaWeight + evidenceWeight + correlationWeight);
}

/**
 * Detect root causes for anomalies in a given metric.
 */
export function detectRootCauses(
  dataset: Record<string, any>[],
  profile: DatasetProfile,
  metricCol: string,
  insights: Insight[]
): RootCauseResult | null {
  if (dataset.length === 0 || !profile) return null;

  const metricAgg = columnAggregate(dataset, metricCol);
  if (metricAgg.count === 0) return null;

  const baselineValue = metricAgg.avg;

  const relatedInsights = insights.filter(
    (insight) =>
      (insight.type === "spike" || insight.type === "drop" || insight.type === "outlier") &&
      insight.chartTitle.toLowerCase().includes(metricCol.toLowerCase())
  );

  const anomalyDesc = relatedInsights.length > 0
    ? relatedInsights[0].headline
    : `Analyzing factors affecting ${metricCol}`;

  const causes: RootCause[] = [];

  for (const catCol of profile.categorical_columns.slice(0, 6)) {
    const groups = groupBy(dataset, catCol, metricCol);
    if (groups.length < 2 || groups.length > 20) continue;

    const sorted = [...groups].sort((a, b) => b.sum - a.sum);
    const total = sorted.reduce((sum, group) => sum + group.sum, 0);
    if (total === 0) continue;

    const avgShare = 100 / sorted.length;
    const top = sorted[0];
    const bottom = sorted[sorted.length - 1];
    const topPct = (top.sum / total) * 100;
    const topDelta = baselineValue === 0 ? 0 : ((top.avg - baselineValue) / Math.abs(baselineValue)) * 100;
    const bottomPct = (bottom.sum / total) * 100;
    const bottomDelta = baselineValue === 0 ? 0 : ((bottom.avg - baselineValue) / Math.abs(baselineValue)) * 100;

    if (topPct > 30 || Math.abs(topDelta) > 18) {
      const cause = {
        factor: catCol,
        factorType: "categorical" as const,
        impact: topPct > 50 || Math.abs(topDelta) > 35 ? "high" as const : "medium" as const,
        direction: topDelta >= 0 ? "increase" as const : "decrease" as const,
        description: `"${top.key}" in ${catCol} contributes ${topPct.toFixed(1)}% of total ${metricCol} with an average ${Math.abs(topDelta).toFixed(1)}% ${topDelta >= 0 ? "above" : "below"} baseline.`,
        segment: top.key,
        contributionPct: Math.round(topPct),
        avgMetric: round(top.avg),
        baselineDelta: round(topDelta),
        evidenceCount: top.count,
      };
      causes.push({ ...cause, score: scoreCause(cause) });
    }

    for (const segment of sorted) {
      const share = (segment.sum / total) * 100;
      const segmentDelta = baselineValue === 0 ? 0 : ((segment.avg - baselineValue) / Math.abs(baselineValue)) * 100;
      if (share > avgShare * 2.5 && share > 15) {
        const existing = causes.find((cause) => cause.factor === catCol && cause.segment === segment.key);
        if (!existing) {
          const cause = {
            factor: catCol,
            factorType: "categorical" as const,
            impact: share > avgShare * 4 || Math.abs(segmentDelta) > 30 ? "high" as const : "medium" as const,
            direction: segmentDelta >= 0 ? "increase" as const : "decrease" as const,
            description: `"${segment.key}" has ${(share / avgShare).toFixed(1)}x its expected share of ${metricCol} and runs ${Math.abs(segmentDelta).toFixed(1)}% ${segmentDelta >= 0 ? "above" : "below"} baseline.`,
            segment: segment.key,
            contributionPct: Math.round(share),
            avgMetric: round(segment.avg),
            baselineDelta: round(segmentDelta),
            evidenceCount: segment.count,
          };
          causes.push({ ...cause, score: scoreCause(cause) });
        }
      }
    }

    if (bottomPct < avgShare * 0.3 && sorted.length >= 3) {
      const cause = {
        factor: catCol,
        factorType: "categorical" as const,
        impact: Math.abs(bottomDelta) > 25 ? "medium" as const : "low" as const,
        direction: "decrease" as const,
        description: `"${bottom.key}" underperforms in ${metricCol} at ${Math.abs(bottomDelta).toFixed(1)}% below baseline and only ${bottomPct.toFixed(1)}% of total contribution.`,
        segment: bottom.key,
        contributionPct: Math.round(bottomPct),
        avgMetric: round(bottom.avg),
        baselineDelta: round(bottomDelta),
        evidenceCount: bottom.count,
      };
      causes.push({ ...cause, score: scoreCause(cause) });
    }
  }

  for (const numCol of profile.numeric_columns) {
    if (numCol === metricCol) continue;

    const stats = profile.column_stats[numCol];
    const metricStats = profile.column_stats[metricCol];
    if (!stats?.correlation || !metricStats) continue;

    const corr = stats.correlation?.[metricCol] ?? metricStats.correlation?.[numCol];
    if (corr === undefined) continue;

    const absCorr = Math.abs(corr);
    if (absCorr > 0.5) {
      const cause = {
        factor: numCol,
        factorType: "numeric" as const,
        impact: absCorr > 0.8 ? "high" as const : absCorr > 0.65 ? "medium" as const : "low" as const,
        direction: corr > 0 ? "increase" as const : "decrease" as const,
        description: `${numCol} has a ${corr > 0 ? "positive" : "negative"} correlation of ${corr.toFixed(2)} with ${metricCol}.`,
        correlation: round(corr),
        contributionPct: Math.round(absCorr * 100),
        evidenceCount: metricAgg.count,
      };
      causes.push({ ...cause, score: scoreCause(cause) });
    }
  }

  const impactOrder = { high: 3, medium: 2, low: 1 };
  const dedupedCauses = causes.filter((cause, index, list) =>
    list.findIndex((candidate) => candidate.factor === cause.factor && candidate.segment === cause.segment) === index
  );
  dedupedCauses.sort((a, b) =>
    impactOrder[b.impact] - impactOrder[a.impact] ||
    b.score - a.score ||
    b.contributionPct - a.contributionPct
  );

  const topCauses = dedupedCauses.slice(0, 8);
  const highImpact = topCauses.filter((cause) => cause.impact === "high");
  const summary = topCauses.length === 0
    ? `No significant contributing factors found for ${metricCol}.`
    : `Found ${topCauses.length} contributing factor${topCauses.length > 1 ? "s" : ""} for ${metricCol}. ` +
      (highImpact.length > 0
        ? `Key driver${highImpact.length > 1 ? "s" : ""}: ${highImpact.map((cause) => cause.factor + (cause.segment ? ` (${cause.segment})` : "")).join(", ")}.`
        : `Strongest factor: ${topCauses[0].factor}.`);

  return {
    metric: metricCol,
    anomalyDescription: anomalyDesc,
    causes: topCauses,
    summary,
    baselineValue: round(baselineValue),
    analyzedRows: metricAgg.count,
    relatedInsightCount: relatedInsights.length,
  };
}
