import { trendFromSeries } from "./scalableAnalytics";
import { applyNarrativeLayer } from "./narrativeEngine";

interface OutlierPoint {
  index: number;
  x: any;
  value: number;
  score: number;
  signals: string[];
}

export interface ChartConfig {
  title: string;
  type: string;
  data?: Record<string, any>[];
  xKey?: string;
  yKey?: string;
  _outliers?: OutlierPoint[];
}

export type InsightType = "trend" | "spike" | "drop" | "outlier" | "volatility" | "relationship" | "seasonality" | "segmentation";
export type InsightSeverity = "low" | "medium" | "high";
export type InsightEvidenceSource = "statistical_insight" | "kpi" | "anomaly" | "segmentation" | "correlation" | "forecast";

export interface InsightSourceReference {
  sourceType: InsightEvidenceSource;
  referenceId: string;
  metric: string;
  columns: string[];
  evidence: Record<string, any>;
}

export interface StructuredInsight {
  id: string;
  metric: string;
  insightType: InsightType;
  chartTitle: string;
  chartType: string;
  title?: string;
  headline: string;
  message: string;
  observation: string;
  evidence: Record<string, any>;
  explanation: string;
  businessInterpretation?: string;
  cause?: string;
  severity: InsightSeverity;
  confidenceScore: number;
  impactScore: number;
  noveltyScore: number;
  statisticalSignificance: number;
  trendStrength?: number;
  rankingScore?: number;
  supportingData: Record<string, any>;
  sourceReferences: InsightSourceReference[];
  columns: string[];
}

export interface Insight {
  type: InsightType;
  chartTitle: string;
  title?: string;
  headline: string;
  message: string;
  cause?: string;
  severity: InsightSeverity;
  explanation?: string;
  supportingData?: Record<string, any>;
  confidenceScore?: number;
  metric?: string;
  observation?: string;
  evidence?: Record<string, any>;
  sourceReferences?: InsightSourceReference[];
  impactScore?: number;
  noveltyScore?: number;
  statisticalSignificance?: number;
  trendStrength?: number;
  rankingScore?: number;
  businessInterpretation?: string;
  followUpQuestions?: string[];
  verified?: boolean;
}

interface Stats {
  mean: number;
  median: number;
  stddev: number;
  min: number;
  max: number;
  p10: number;
  p25: number;
  p75: number;
  p90: number;
  iqr: number;
  cv: number;
}

interface StatEvent {
  id: string;
  chartTitle: string;
  chartType: string;
  metric: string;
  significance: number;
  headline: string;
  observation: string;
  message: string;
  explanation: string;
  evidence: Record<string, any>;
  supportingData: Record<string, any>;
  type: InsightType;
  index: number | null;
  columns: string[];
}

const STRUCTURED_INSIGHT_CACHE = new WeakMap<ChartConfig[], StructuredInsight[]>();
const INSIGHT_CACHE = new WeakMap<ChartConfig[], Insight[]>();

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function normalizeIdPart(value: string): string {
  return String(value || "item")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "item";
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const index = (sorted.length - 1) * q;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return sorted[lower];
  const weight = index - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

function computeStats(values: number[]): Stats {
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  const stddev = Math.sqrt(Math.max(variance, 0));
  const median = quantile(sorted, 0.5);
  const p25 = quantile(sorted, 0.25);
  const p75 = quantile(sorted, 0.75);
  return {
    mean,
    median,
    stddev,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    p10: quantile(sorted, 0.1),
    p25,
    p75,
    p90: quantile(sorted, 0.9),
    iqr: p75 - p25,
    cv: mean === 0 ? 0 : Math.abs(stddev / mean),
  };
}

function getSeries(chart: ChartConfig): { values: number[]; labels: string[] } {
  if (!chart.data?.length || !chart.yKey) return { values: [], labels: [] };
  const xKey = chart.xKey || Object.keys(chart.data[0])[0];
  const values: number[] = [];
  const labels: string[] = [];
  for (const row of chart.data) {
    const value = Number(row[chart.yKey]);
    if (Number.isFinite(value)) {
      values.push(value);
      labels.push(String(row[xKey] ?? ""));
    }
  }
  return { values, labels };
}

function getScatterPairs(chart: ChartConfig): { xs: number[]; ys: number[] } {
  if (!chart.data?.length || !chart.xKey || !chart.yKey) return { xs: [], ys: [] };
  const xs: number[] = [];
  const ys: number[] = [];
  for (const row of chart.data) {
    const x = Number(row[chart.xKey]);
    const y = Number(row[chart.yKey]);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      xs.push(x);
      ys.push(y);
    }
  }
  return { xs, ys };
}

function chartColumns(chart: ChartConfig): string[] {
  return Array.from(new Set([chart.xKey, chart.yKey].filter((value): value is string => !!value)));
}

function formatNumber(value: number): string {
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 10_000) return `${(value / 1_000).toFixed(1)}K`;
  return Number.isInteger(value) ? value.toLocaleString() : value.toLocaleString(undefined, { maximumFractionDigits: 1 });
}

function severity(score: number): InsightSeverity {
  if (score >= 5) return "high";
  if (score >= 2.5) return "medium";
  return "low";
}

function confidence(score: number): number {
  return clamp(Math.round((0.45 + score / 12) * 100) / 100, 0.1, 0.99);
}

function statisticalSignificance(score: number): number {
  return clamp(Math.round((0.18 + score / 7.5) * 100) / 100, 0.05, 0.99);
}

function pearson(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return 0;
  let sx = 0, sy = 0, sxy = 0, sx2 = 0, sy2 = 0;
  for (let i = 0; i < n; i++) {
    sx += xs[i];
    sy += ys[i];
    sxy += xs[i] * ys[i];
    sx2 += xs[i] * xs[i];
    sy2 += ys[i] * ys[i];
  }
  const denom = Math.sqrt((n * sx2 - sx * sx) * (n * sy2 - sy * sy));
  return denom === 0 ? 0 : (n * sxy - sx * sy) / denom;
}

function autocorrelation(values: number[], lag: number): number {
  if (values.length <= lag + 2) return 0;
  const a = values.slice(0, values.length - lag);
  const b = values.slice(lag);
  return pearson(a, b);
}

function buildEventId(chart: ChartConfig, type: InsightType, index: number | null): string {
  return `${normalizeIdPart(type)}-${normalizeIdPart(chart.title)}-${index ?? "summary"}`;
}

function detectTrendEvent(chart: ChartConfig, values: number[]): StatEvent | null {
  if (values.length < 4) return null;
  const trend = trendFromSeries(values);
  const intensity = Math.max(Math.abs(trend.normalizedSlope), Math.abs(trend.changePct) / 25);
  if (intensity < 0.2) return null;
  const direction = trend.normalizedSlope >= 0 ? "upward" : "downward";
  const startValue = values[0];
  const endValue = values[values.length - 1];
  const metric = chart.yKey || "value";
  return {
    id: buildEventId(chart, "trend", null),
    chartTitle: chart.title,
    chartType: chart.type,
    metric,
    significance: intensity * 2.2,
    type: "trend",
    index: null,
    columns: chartColumns(chart),
    headline: `${direction.charAt(0).toUpperCase() + direction.slice(1)} trend in ${metric}`,
    observation: `${metric} ${trend.changePct >= 0 ? "increased" : "decreased"} by ${Math.abs(trend.changePct).toFixed(1)}% from ${formatNumber(startValue)} to ${formatNumber(endValue)}.`,
    message: `${metric} moved from ${formatNumber(startValue)} to ${formatNumber(endValue)} (${trend.changePct >= 0 ? "+" : ""}${trend.changePct.toFixed(1)}%).`,
    explanation: `A fitted trend line shows sustained ${direction} movement across ${values.length} observations, which is more consistent than random fluctuation alone.`,
    evidence: {
      previous_period: round(startValue),
      current_period: round(endValue),
      change_pct: round(trend.changePct),
      normalized_slope: round(trend.normalizedSlope),
      observation_count: values.length,
    },
    supportingData: {
      startValue: round(startValue),
      endValue: round(endValue),
      changePct: trend.changePct,
      normalizedSlope: trend.normalizedSlope,
      points: values.length,
    },
  };
}

function detectVolatilityEvent(chart: ChartConfig, stats: Stats): StatEvent | null {
  if (stats.cv < 0.35 && stats.iqr <= Math.abs(stats.median || 0)) return null;
  const qualifier = stats.cv > 1.2 ? "Highly" : stats.cv > 0.7 ? "Notably" : "Moderately";
  const metric = chart.yKey || "value";
  return {
    id: buildEventId(chart, "volatility", null),
    chartTitle: chart.title,
    chartType: chart.type,
    metric,
    significance: Math.max(stats.cv * 2.4, stats.iqr > 0 ? (stats.p90 - stats.p10) / (Math.abs(stats.median) || 1) : 0),
    type: "volatility",
    index: null,
    columns: chartColumns(chart),
    headline: `${qualifier} volatile ${metric}`,
    observation: `${metric} varies widely, with most values landing between ${formatNumber(stats.p10)} and ${formatNumber(stats.p90)}.`,
    message: `Most values fall between ${formatNumber(stats.p10)} and ${formatNumber(stats.p90)}, with a wide spread relative to the baseline.`,
    explanation: `The coefficient of variation and interquartile spread indicate this metric changes meaningfully from point to point, which makes planning and forecasting harder.`,
    evidence: {
      p10: round(stats.p10),
      p90: round(stats.p90),
      median: round(stats.median),
      coefficient_of_variation: round(stats.cv),
      iqr: round(stats.iqr),
    },
    supportingData: {
      p10: round(stats.p10),
      p90: round(stats.p90),
      coefficientOfVariation: round(stats.cv),
      iqr: round(stats.iqr),
    },
  };
}

function detectExtremeEvents(chart: ChartConfig, values: number[], labels: string[], stats: Stats): StatEvent[] {
  const events: StatEvent[] = [];
  const metric = chart.yKey || "value";
  for (let index = 0; index < values.length; index++) {
    const value = values[index];
    const label = labels[index] ? ` on ${labels[index]}` : "";
    const robustHigh = stats.iqr > 0 && value > stats.p75 + 1.75 * stats.iqr;
    const robustLow = stats.iqr > 0 && value < stats.p25 - 1.75 * stats.iqr;
    const z = stats.stddev > 0 ? Math.abs((value - stats.mean) / stats.stddev) : 0;
    if (!robustHigh && !robustLow && z < 2.8) continue;
    const type: InsightType = robustHigh ? "spike" : "drop";
    events.push({
      id: buildEventId(chart, type, index),
      chartTitle: chart.title,
      chartType: chart.type,
      metric,
      significance: Math.max(z, stats.median !== 0 ? (Math.abs(value - stats.median) / Math.abs(stats.median)) * 2.2 : 0),
      type,
      index,
      columns: chartColumns(chart),
      headline: `${metric} ${robustHigh ? "spiked" : "dropped"}${label}`,
      observation: `${metric} hit ${formatNumber(value)}${label}, well outside its typical level near ${formatNumber(stats.median)}.`,
      message: `${metric} reached ${formatNumber(value)}, far from the typical level near ${formatNumber(stats.median)}.`,
      explanation: `This point breaches robust distribution bounds based on IQR${z ? ` and has a z-score of ${z.toFixed(2)}` : ""}, so it is statistically unusual rather than a small fluctuation.`,
      evidence: {
        point_label: labels[index] || null,
        value: round(value),
        baseline_median: round(stats.median),
        z_score: round(z),
        iqr_lower: round(stats.p25 - 1.75 * stats.iqr),
        iqr_upper: round(stats.p75 + 1.75 * stats.iqr),
      },
      supportingData: {
        pointLabel: labels[index] || null,
        value: round(value),
        median: round(stats.median),
        zScore: round(z),
        iqrLower: round(stats.p25 - 1.75 * stats.iqr),
        iqrUpper: round(stats.p75 + 1.75 * stats.iqr),
      },
    });
  }
  return events;
}

function detectOutlierEvent(chart: ChartConfig): StatEvent | null {
  if (!chart._outliers || chart._outliers.length === 0) return null;
  const strongest = chart._outliers.reduce((best, point) => (point.score > best.score ? point : best));
  const metric = chart.yKey || "value";
  return {
    id: buildEventId(chart, "outlier", strongest.index),
    chartTitle: chart.title,
    chartType: chart.type,
    metric,
    significance: strongest.score + chart._outliers.length / 2,
    type: "outlier",
    index: strongest.index,
    columns: chartColumns(chart),
    headline: `${chart._outliers.length} anomaly${chart._outliers.length === 1 ? "" : "ies"} detected in ${metric}`,
    observation: `${metric} shows ${chart._outliers.length} flagged anomaly${chart._outliers.length === 1 ? "" : "ies"}, with the strongest at ${strongest.x ?? `point ${strongest.index + 1}`}.`,
    message: `The strongest anomaly hits ${formatNumber(strongest.value)}${strongest.x ? ` at ${strongest.x}` : ""}.`,
    explanation: `The anomaly detector flagged this point using multiple signals (${strongest.signals.join(", ")}), which raises confidence that it is a real deviation worth investigating.`,
    evidence: {
      anomaly_count: chart._outliers.length,
      strongest_value: round(strongest.value),
      strongest_label: strongest.x ?? null,
      detector_signals: strongest.signals,
      anomaly_score: strongest.score,
    },
    supportingData: {
      anomalyCount: chart._outliers.length,
      strongestValue: round(strongest.value),
      strongestLabel: strongest.x ?? null,
      detectorSignals: strongest.signals,
      anomalyScore: strongest.score,
    },
  };
}

function detectSeasonalityEvent(chart: ChartConfig, values: number[]): StatEvent | null {
  if (chart.type !== "line" || values.length < 12) return null;
  const candidateLags = [4, 6, 7, 12].filter((lag) => lag < values.length / 2);
  let bestLag = 0;
  let bestCorr = 0;
  for (const lag of candidateLags) {
    const corr = Math.abs(autocorrelation(values, lag));
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }
  if (bestCorr < 0.55 || bestLag === 0) return null;
  const metric = chart.yKey || "value";
  return {
    id: buildEventId(chart, "seasonality", null),
    chartTitle: chart.title,
    chartType: chart.type,
    metric,
    significance: bestCorr * 4,
    type: "seasonality",
    index: null,
    columns: chartColumns(chart),
    headline: `Seasonal pattern detected in ${metric}`,
    observation: `${metric} repeats a similar pattern roughly every ${bestLag} periods.`,
    message: `${metric} repeats a similar pattern roughly every ${bestLag} periods.`,
    explanation: `Lagged autocorrelation is strong enough to suggest a repeating cycle rather than a one-off trend, which often points to weekly, monthly, or quarterly behavior.`,
    evidence: {
      seasonal_lag: bestLag,
      autocorrelation: round(bestCorr),
      observation_count: values.length,
    },
    supportingData: {
      seasonalLag: bestLag,
      autocorrelation: round(bestCorr),
      points: values.length,
    },
  };
}

function detectRelationshipEvent(chart: ChartConfig): StatEvent | null {
  if (chart.type !== "scatter") return null;
  const { xs, ys } = getScatterPairs(chart);
  if (xs.length < 8) return null;
  const corr = pearson(xs, ys);
  const absCorr = Math.abs(corr);
  if (absCorr < 0.4) return null;
  const direction = corr >= 0 ? "positive" : "negative";
  const metric = chart.yKey || "value";
  return {
    id: buildEventId(chart, "relationship", null),
    chartTitle: chart.title,
    chartType: chart.type,
    metric,
    significance: absCorr * 5,
    type: "relationship",
    index: null,
    columns: chartColumns(chart),
    headline: `${chart.xKey} and ${chart.yKey} show a ${direction} relationship`,
    observation: `${chart.xKey} and ${chart.yKey} move in a statistically meaningful ${direction} pattern with correlation ${corr.toFixed(2)}.`,
    message: `The relationship between ${chart.xKey} and ${chart.yKey} is ${direction} with correlation ${corr.toFixed(2)}.`,
    explanation: `As one variable changes, the other tends to move ${direction === "positive" ? "in the same" : "in the opposite"} direction often enough to stand out statistically.`,
    evidence: {
      x_column: chart.xKey,
      y_column: chart.yKey,
      correlation: round(corr),
      sample_size: xs.length,
    },
    supportingData: {
      xKey: chart.xKey,
      yKey: chart.yKey,
      correlation: round(corr),
      sampleSize: xs.length,
    },
  };
}

function detectSegmentationEvent(chart: ChartConfig, values: number[], labels: string[]): StatEvent | null {
  if (!["bar", "horizontal_bar", "stacked_bar"].includes(chart.type) || values.length < 3) return null;
  const total = values.reduce((sum, value) => sum + value, 0);
  if (total === 0) return null;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const topIndex = values.indexOf(max);
  const topShare = max / total;
  const disparity = min === 0 ? max : max / Math.max(Math.abs(min), 1e-9);
  if (topShare < 0.35 && disparity < 2.5) return null;
  const metric = chart.yKey || "value";
  return {
    id: buildEventId(chart, "segmentation", topIndex),
    chartTitle: chart.title,
    chartType: chart.type,
    metric,
    significance: Math.max(topShare * 6, Math.min(disparity, 6) / 2),
    type: "segmentation",
    index: topIndex,
    columns: chartColumns(chart),
    headline: `${labels[topIndex] || "Top segment"} leads ${metric}`,
    observation: `${labels[topIndex] || "The leading segment"} contributes ${(topShare * 100).toFixed(1)}% of visible ${metric}.`,
    message: `${labels[topIndex] || "The leading segment"} contributes ${formatNumber(max)} of ${metric}, about ${(topShare * 100).toFixed(1)}% of the visible total.`,
    explanation: `Segment concentration this high suggests the metric is not evenly distributed, so the leading category is likely a major driver of overall performance.`,
    evidence: {
      leading_segment: labels[topIndex] || null,
      leading_value: round(max),
      leading_share_pct: round(topShare * 100),
      disparity_ratio: round(disparity),
      segment_count: values.length,
    },
    supportingData: {
      leadingSegment: labels[topIndex] || null,
      leadingValue: round(max),
      leadingSharePct: round(topShare * 100),
      disparityRatio: round(disparity),
      segmentCount: values.length,
    },
  };
}

function deduplicate(events: StatEvent[]): StatEvent[] {
  const kept: StatEvent[] = [];
  for (const event of events.sort((a, b) => b.significance - a.significance)) {
    const duplicate = kept.find((existing) => existing.chartTitle === event.chartTitle && existing.type === event.type && existing.index === event.index);
    if (!duplicate) kept.push(event);
  }
  return kept;
}

function causeFor(event: StatEvent, stats: Stats): string | undefined {
  if (event.type === "trend") {
    return stats.cv < 0.3
      ? "The movement is steady enough to suggest a structural shift rather than random noise."
      : "The direction is sustained, but variability suggests multiple contributing factors are still in play.";
  }
  if (event.type === "volatility") {
    return "Root-cause work should focus on the periods contributing most to the interquartile spread and tail behavior.";
  }
  if (event.type === "spike" || event.type === "drop" || event.type === "outlier") {
    return "Likely root causes include a one-off event, data latency, a segment mix shift, or an operational incident around the flagged point.";
  }
  if (event.type === "seasonality") {
    return "Recurring demand cycles, reporting cadences, or operational schedules are common causes of this kind of repeated pattern.";
  }
  if (event.type === "relationship") {
    return "A shared driver or partial causal dependency is likely, though this does not prove causation on its own.";
  }
  if (event.type === "segmentation") {
    return "The leading segment is a strong root-cause candidate because a concentrated share of total performance sits there.";
  }
  return undefined;
}

function impactScoreFor(event: StatEvent): number {
  let score = event.significance * 14;
  const evidence = event.evidence;
  if (typeof evidence.change_pct === "number") score += Math.min(Math.abs(evidence.change_pct) / 2.5, 22);
  if (typeof evidence.leading_share_pct === "number") score += Math.min(evidence.leading_share_pct / 3, 18);
  if (typeof evidence.correlation === "number") score += Math.abs(evidence.correlation) * 22;
  if (typeof evidence.coefficient_of_variation === "number") score += Math.min(evidence.coefficient_of_variation * 20, 18);
  if (typeof evidence.anomaly_count === "number") score += Math.min(evidence.anomaly_count * 4, 12);
  if (typeof evidence.z_score === "number") score += Math.min(Math.abs(evidence.z_score) * 5, 15);
  return clamp(Math.round(score), 1, 100);
}

function noveltyScoreFor(event: StatEvent): number {
  let score = event.significance * 11;
  if (["spike", "drop", "outlier"].includes(event.type)) score += 18;
  if (event.type === "seasonality") score += 12;
  if (event.type === "relationship") score += 10;
  const evidence = event.evidence;
  if (typeof evidence.disparity_ratio === "number") score += Math.min(evidence.disparity_ratio * 4, 16);
  if (typeof evidence.autocorrelation === "number") score += Math.min(evidence.autocorrelation * 15, 14);
  if (typeof evidence.change_pct === "number") score += Math.min(Math.abs(evidence.change_pct) / 4, 12);
  return clamp(Math.round(score), 1, 100);
}

function toStructuredInsight(event: StatEvent, stats: Stats | null): StructuredInsight {
  const cause = stats ? causeFor(event, stats) : undefined;
  const significance = statisticalSignificance(event.significance);
  return {
    id: event.id,
    metric: event.metric,
    insightType: event.type,
    chartTitle: event.chartTitle,
    chartType: event.chartType,
    headline: event.headline,
    message: event.message,
    observation: event.observation,
    evidence: event.evidence,
    explanation: event.explanation,
    cause,
    severity: severity(event.significance),
    confidenceScore: confidence(event.significance),
    impactScore: impactScoreFor(event),
    noveltyScore: noveltyScoreFor(event),
    statisticalSignificance: significance,
    supportingData: event.supportingData,
    sourceReferences: [{
      sourceType: "statistical_insight",
      referenceId: event.id,
      metric: event.metric,
      columns: event.columns,
      evidence: event.evidence,
    }],
    columns: event.columns,
  };
}

function toDisplayInsight(insight: StructuredInsight): Insight {
  return {
    type: insight.insightType,
    chartTitle: insight.chartTitle,
    title: insight.title || insight.headline,
    headline: insight.headline,
    message: insight.message,
    cause: insight.cause,
    severity: insight.severity,
    explanation: insight.explanation,
    supportingData: insight.supportingData,
    confidenceScore: insight.confidenceScore,
    metric: insight.metric,
    observation: insight.observation,
    evidence: insight.evidence,
    sourceReferences: insight.sourceReferences,
    impactScore: insight.impactScore,
    noveltyScore: insight.noveltyScore,
    statisticalSignificance: insight.statisticalSignificance,
    trendStrength: insight.trendStrength,
    rankingScore: insight.rankingScore,
    businessInterpretation: insight.businessInterpretation,
    verified: true,
  };
}

export function generateStructuredInsights(charts: ChartConfig[]): StructuredInsight[] {
  const cached = STRUCTURED_INSIGHT_CACHE.get(charts);
  if (cached) return cached;

  const events: StatEvent[] = [];
  for (const chart of charts) {
    if (!["line", "area", "bar", "horizontal_bar", "scatter", "stacked_bar"].includes(chart.type)) continue;
    const { values, labels } = getSeries(chart);
    if (values.length < 3) continue;
    const stats = computeStats(values);

    const trendEvent = detectTrendEvent(chart, values);
    const volatilityEvent = detectVolatilityEvent(chart, stats);
    const outlierEvent = detectOutlierEvent(chart);
    const seasonalityEvent = detectSeasonalityEvent(chart, values);
    const relationshipEvent = detectRelationshipEvent(chart);
    const segmentationEvent = detectSegmentationEvent(chart, values, labels);

    if (trendEvent) events.push(trendEvent);
    if (volatilityEvent) events.push(volatilityEvent);
    if (outlierEvent) events.push(outlierEvent);
    if (seasonalityEvent) events.push(seasonalityEvent);
    if (relationshipEvent) events.push(relationshipEvent);
    if (segmentationEvent) events.push(segmentationEvent);
    events.push(...detectExtremeEvents(chart, values, labels, stats));
  }

  const insights = applyNarrativeLayer(
    deduplicate(events)
      .map((event) => {
        const chart = charts.find((candidate) => candidate.title === event.chartTitle);
        const values = chart ? getSeries(chart).values : [];
        const stats = values.length >= 3 ? computeStats(values) : null;
        return toStructuredInsight(event, stats);
      })
  ).slice(0, 8);

  STRUCTURED_INSIGHT_CACHE.set(charts, insights);
  return insights;
}

export function generateInsights(charts: ChartConfig[]): Insight[] {
  const cached = INSIGHT_CACHE.get(charts);
  if (cached) return cached;

  const insights = generateStructuredInsights(charts).map(toDisplayInsight);
  INSIGHT_CACHE.set(charts, insights);
  return insights;
}

