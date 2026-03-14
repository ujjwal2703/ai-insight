/**
 * Rule-Based Visualization Recommendation Engine
 *
 * Applies structural chart-selection rules first, then ranks candidates with a
 * scoring layer so the dashboard automatically surfaces the best-supported
 * charts without changing the current UI renderer.
 */

import type { ColumnStats, DatasetProfile } from "@/lib/dataset-profiler";

export type AnalyticalQuestion =
  | "trend_over_time"
  | "category_comparison"
  | "distribution"
  | "relationship"
  | "composition"
  | "proportion"
  | "correlation_overview"
  | "distribution_detail";

export type VisChartType = "line" | "bar" | "horizontal_bar" | "histogram" | "scatter" | "stacked_bar" | "pie" | "donut";

export interface VisChartConfig {
  chartType: VisChartType;
  xColumn: string;
  yColumn?: string;
  aggregation?: "sum" | "mean" | "count";
  title: string;
  analyticalQuestion: AnalyticalQuestion;
  description: string;
  annotation?: string;
  colorStrategy: "neutral" | "highlight" | "categorical";
}

export interface VisualizationResult {
  primary: VisChartConfig[];
  explore: VisChartConfig[];
}

interface ScoredCandidate extends VisChartConfig {
  _score: number;
  _signatureKey: string;
}

const MIN_PRIMARY = 3;
const MAX_PRIMARY = 4;
const MAX_EXPLORE = 4;
const MAX_COLUMN_REUSE = 2;
const MAX_SCATTER_POINTS = 800;
const MAX_TIME_POINTS = 500;

function stat(profile: DatasetProfile, column: string): ColumnStats | undefined {
  return profile.column_stats[column];
}

function isUsable(stats: ColumnStats | undefined): boolean {
  return !!stats && stats.missing_percentage <= 55;
}

function signature(type: VisChartType, question: AnalyticalQuestion, columns: string[]): string {
  return `${type}|${question}|${columns.sort().join("+")}`;
}

function varianceScore(stats: ColumnStats | undefined): number {
  if (!stats || stats.std_dev === undefined || stats.mean === undefined || stats.mean === 0) return 0;
  return Math.min(Math.abs(stats.std_dev / stats.mean) * 2, 3);
}

function shapeScore(stats: ColumnStats | undefined): number {
  if (!stats) return 0;
  const skew = Math.abs(stats.skewness ?? 0);
  const kurt = Math.abs(stats.kurtosis ?? 0);
  const outliers = stats.outliers?.percentage ?? 0;
  return Math.min(skew + kurt / 2 + outliers * 4, 4);
}

function cardinalityPenalty(stats: ColumnStats | undefined, maxPreferred: number): number {
  if (!stats) return 0;
  if (stats.unique_values <= maxPreferred) return 0;
  return Math.min((stats.unique_values - maxPreferred) / maxPreferred, 3);
}

function smartTitle(question: AnalyticalQuestion, x: string, y?: string): string {
  switch (question) {
    case "trend_over_time": return `${y} Trend Over Time`;
    case "category_comparison": return `Top ${x} by ${y}`;
    case "distribution": return `Distribution of ${x}`;
    case "relationship": return `${y} vs ${x} Relationship`;
    case "composition": return `${x} Composition Breakdown`;
    case "proportion": return `${y} Share by ${x}`;
    case "correlation_overview": return `Correlation Overview for ${y}`;
    case "distribution_detail": return `Distribution Detail for ${x}`;
  }
}

function smartDescription(question: AnalyticalQuestion, x: string, y?: string): string {
  switch (question) {
    case "trend_over_time": return `Time-series data should default to a line chart, with aggregation applied for scale.`;
    case "category_comparison": return `A numeric metric grouped by category should default to a bar chart.`;
    case "distribution": return `A single numeric variable should default to a histogram.`;
    case "relationship": return `Two numeric variables should default to a scatter plot.`;
    case "composition": return `Category contribution to a metric is shown as an aggregated composition chart.`;
    case "proportion": return `Low-cardinality part-to-whole breakdown of ${y} by ${x}.`;
    case "correlation_overview": return `A heatmap is the ideal full-matrix view; this fallback surfaces the strongest pair in the current UI.`;
    case "distribution_detail": return `A boxplot is the ideal compact distribution view; this fallback keeps the current histogram renderer.`;
  }
}

function scoreBase(profile: DatasetProfile, stats: ColumnStats | undefined): number {
  if (!stats) return 0;
  return (profile.dataset_scale === "enterprise" ? 1.5 : profile.dataset_scale === "large" ? 1 : 0.5)
    + varianceScore(stats)
    + shapeScore(stats);
}

function generateHistogramCandidates(profile: DatasetProfile): ScoredCandidate[] {
  return profile.numeric_columns
    .map((column) => {
      const stats = stat(profile, column);
      if (!isUsable(stats)) return null;
      const distributionScore = scoreBase(profile, stats);
      const outlierRate = stats?.outliers?.percentage ?? 0;
      return {
        chartType: "histogram" as const,
        xColumn: column,
        title: smartTitle("distribution", column),
        analyticalQuestion: "distribution" as const,
        description: smartDescription("distribution", column),
        annotation: outlierRate > 0.05 || Math.abs(stats?.skewness ?? 0) > 0.75
          ? "Boxplot would be ideal for compact outlier/skew analysis; histogram is used as the current UI fallback."
          : undefined,
        colorStrategy: "neutral" as const,
        _score: 8 + distributionScore + outlierRate * 10,
        _signatureKey: signature("histogram", "distribution", [column]),
      };
    })
    .filter((candidate): candidate is ScoredCandidate => candidate !== null);
}

function generateScatterCandidates(profile: DatasetProfile): ScoredCandidate[] {
  return profile.relationships
    .filter((relationship) => relationship.type === "numeric_numeric" && relationship.sampleSize >= 8)
    .map((relationship) => ({
      chartType: "scatter" as const,
      xColumn: relationship.columnA,
      yColumn: relationship.columnB,
      title: smartTitle("relationship", relationship.columnA, relationship.columnB),
      analyticalQuestion: "relationship" as const,
      description: smartDescription("relationship", relationship.columnA, relationship.columnB),
      annotation: `${relationship.strength} ${relationship.direction} correlation (r=${relationship.pearson.toFixed(2)})`,
      colorStrategy: relationship.strength === "strong" ? "highlight" as const : "neutral" as const,
      _score: 9 + relationship.score,
      _signatureKey: signature("scatter", "relationship", [relationship.columnA, relationship.columnB]),
    }));
}

function generateCorrelationOverviewCandidates(profile: DatasetProfile): ScoredCandidate[] {
  if (profile.correlation_matrix.columns.length < 3) return [];
  const strongest = profile.relationships.find((relationship) => relationship.type === "numeric_numeric");
  if (!strongest) return [];
  return [{
    chartType: "scatter" as const,
    xColumn: strongest.columnA,
    yColumn: strongest.columnB,
    title: smartTitle("correlation_overview", strongest.columnA, strongest.columnB),
    analyticalQuestion: "correlation_overview" as const,
    description: smartDescription("correlation_overview", strongest.columnA, strongest.columnB),
    annotation: `Heatmap recommended for the full ${profile.correlation_matrix.columns.length}x${profile.correlation_matrix.columns.length} correlation matrix; current UI shows the strongest pair instead.`,
    colorStrategy: "highlight" as const,
    _score: 6 + strongest.score,
    _signatureKey: signature("scatter", "correlation_overview", [strongest.columnA, strongest.columnB]),
  }];
}

function generateCategoryBarCandidates(profile: DatasetProfile): ScoredCandidate[] {
  const results: ScoredCandidate[] = [];
  for (const categoryColumn of profile.categorical_columns) {
    const categoryStats = stat(profile, categoryColumn);
    if (!isUsable(categoryStats) || categoryStats!.unique_values < 2) continue;
    for (const numericColumn of profile.numeric_columns) {
      const numericStats = stat(profile, numericColumn);
      if (!isUsable(numericStats)) continue;
      const isHighCardinality = categoryStats!.unique_values > 12;
      const chartType: VisChartType = isHighCardinality ? "horizontal_bar" : "bar";
      const score = 8 + scoreBase(profile, numericStats) - cardinalityPenalty(categoryStats, 18) + (isHighCardinality ? 0.8 : 0);
      results.push({
        chartType,
        xColumn: categoryColumn,
        yColumn: numericColumn,
        aggregation: "sum",
        title: smartTitle("category_comparison", categoryColumn, numericColumn),
        analyticalQuestion: "category_comparison",
        description: smartDescription("category_comparison", categoryColumn, numericColumn),
        annotation: isHighCardinality ? "High-cardinality category detected; aggregated top categories are preferred." : undefined,
        colorStrategy: "highlight",
        _score: score,
        _signatureKey: signature(chartType, "category_comparison", [categoryColumn, numericColumn]),
      });
    }
  }
  return results;
}

function generateTimeSeriesCandidates(profile: DatasetProfile): ScoredCandidate[] {
  if (!profile.time_series.detected) return [];
  const dateColumn = profile.time_series.primary_date_column;
  if (!dateColumn) return [];
  const dateStats = stat(profile, dateColumn);
  if (!isUsable(dateStats)) return [];
  return profile.time_series.candidate_metrics
    .filter((metric) => isUsable(stat(profile, metric)))
    .map((metric) => ({
      chartType: "line" as const,
      xColumn: dateColumn,
      yColumn: metric,
      title: smartTitle("trend_over_time", dateColumn, metric),
      analyticalQuestion: "trend_over_time" as const,
      description: smartDescription("trend_over_time", dateColumn, metric),
      annotation: profile.dataset_scale === "large" || profile.dataset_scale === "enterprise"
        ? `Scale-aware aggregation recommended (${profile.processing_mode} mode).`
        : undefined,
      colorStrategy: "highlight" as const,
      _score: 10 + scoreBase(profile, stat(profile, metric)) + ((dateStats.date_range?.spanDays ?? 0) > 30 ? 1 : 0),
      _signatureKey: signature("line", "trend_over_time", [dateColumn, metric]),
    }));
}

function generateDistributionDetailCandidates(profile: DatasetProfile): ScoredCandidate[] {
  return profile.numeric_columns
    .map((column) => {
      const stats = stat(profile, column);
      if (!isUsable(stats)) return null;
      const outlierRate = stats?.outliers?.percentage ?? 0;
      if (outlierRate === 0 && Math.abs(stats?.skewness ?? 0) < 0.5) return null;
      return {
        chartType: "histogram" as const,
        xColumn: column,
        title: smartTitle("distribution_detail", column),
        analyticalQuestion: "distribution_detail" as const,
        description: smartDescription("distribution_detail", column),
        annotation: "Boxplot recommended for outlier-heavy distributions; histogram fallback is used in the current renderer.",
        colorStrategy: "neutral" as const,
        _score: 5 + scoreBase(profile, stats) + outlierRate * 12,
        _signatureKey: signature("histogram", "distribution_detail", [column]),
      };
    })
    .filter((candidate): candidate is ScoredCandidate => candidate !== null);
}

function generateCompositionCandidates(profile: DatasetProfile): ScoredCandidate[] {
  const results: ScoredCandidate[] = [];
  for (const categoryColumn of profile.categorical_columns) {
    const categoryStats = stat(profile, categoryColumn);
    if (!isUsable(categoryStats) || categoryStats!.unique_values < 2 || categoryStats!.unique_values > 8) continue;
    for (const numericColumn of profile.numeric_columns) {
      const numericStats = stat(profile, numericColumn);
      if (!isUsable(numericStats)) continue;
      results.push({
        chartType: "stacked_bar",
        xColumn: categoryColumn,
        yColumn: numericColumn,
        aggregation: "sum",
        title: smartTitle("composition", categoryColumn, numericColumn),
        analyticalQuestion: "composition",
        description: smartDescription("composition", categoryColumn, numericColumn),
        colorStrategy: "categorical",
        _score: 5 + scoreBase(profile, numericStats) - cardinalityPenalty(categoryStats, 6),
        _signatureKey: signature("stacked_bar", "composition", [categoryColumn, numericColumn]),
      });
    }
  }
  return results;
}

function generateProportionCandidates(profile: DatasetProfile): ScoredCandidate[] {
  const results: ScoredCandidate[] = [];
  for (const categoryColumn of profile.categorical_columns) {
    const categoryStats = stat(profile, categoryColumn);
    if (!isUsable(categoryStats) || categoryStats!.unique_values < 2 || categoryStats!.unique_values > 6) continue;
    for (const numericColumn of profile.numeric_columns) {
      const numericStats = stat(profile, numericColumn);
      if (!isUsable(numericStats) || (numericStats?.negative_count ?? 0) > 0) continue;
      const chartType: VisChartType = categoryStats!.unique_values >= 4 ? "donut" : "pie";
      results.push({
        chartType,
        xColumn: categoryColumn,
        yColumn: numericColumn,
        aggregation: "sum",
        title: smartTitle("proportion", categoryColumn, numericColumn),
        analyticalQuestion: "proportion",
        description: smartDescription("proportion", categoryColumn, numericColumn),
        colorStrategy: "categorical",
        _score: 4 + scoreBase(profile, numericStats) - cardinalityPenalty(categoryStats, 5),
        _signatureKey: signature(chartType, "proportion", [categoryColumn, numericColumn]),
      });
    }
  }
  return results;
}

function removeRedundancy(candidates: ScoredCandidate[]): ScoredCandidate[] {
  const selected = new Map<string, ScoredCandidate>();
  for (const candidate of candidates) {
    const key = `${candidate.analyticalQuestion}|${candidate.yColumn || candidate.xColumn}`;
    const current = selected.get(key);
    if (!current || candidate._score > current._score) {
      selected.set(key, candidate);
    }
  }
  return Array.from(selected.values());
}

function prioritize(candidates: ScoredCandidate[]): { primary: ScoredCandidate[]; explore: ScoredCandidate[] } {
  const primary: ScoredCandidate[] = [];
  const explore: ScoredCandidate[] = [];
  const claimed = new Set<AnalyticalQuestion>();
  const columnUsage = new Map<string, number>();

  for (const candidate of candidates) {
    if (primary.length >= MAX_PRIMARY) break;
    if (claimed.has(candidate.analyticalQuestion)) continue;
    const columns = [candidate.xColumn, candidate.yColumn].filter(Boolean) as string[];
    const exceedsUsage = columns.some((column) => (columnUsage.get(column) ?? 0) >= MAX_COLUMN_REUSE);
    if (exceedsUsage && primary.length >= MIN_PRIMARY) continue;
    primary.push(candidate);
    claimed.add(candidate.analyticalQuestion);
    for (const column of columns) {
      columnUsage.set(column, (columnUsage.get(column) ?? 0) + 1);
    }
  }

  const primaryKeys = new Set(primary.map((candidate) => candidate._signatureKey));
  for (const candidate of candidates) {
    if (primaryKeys.has(candidate._signatureKey)) continue;
    if (explore.length >= MAX_EXPLORE) break;
    explore.push(candidate);
  }

  return { primary, explore };
}

export function selectVisualizations(profile: DatasetProfile): VisualizationResult {
  const candidates: ScoredCandidate[] = [
    ...generateTimeSeriesCandidates(profile),
    ...generateHistogramCandidates(profile),
    ...generateScatterCandidates(profile),
    ...generateCategoryBarCandidates(profile),
    ...generateCorrelationOverviewCandidates(profile),
    ...generateDistributionDetailCandidates(profile),
    ...generateCompositionCandidates(profile),
    ...generateProportionCandidates(profile),
  ].sort((a, b) => b._score - a._score);

  const deduped = removeRedundancy(candidates);
  const { primary, explore } = prioritize(deduped);
  const strip = ({ _score, _signatureKey, ...rest }: ScoredCandidate): VisChartConfig => rest;

  console.log("[VisEngine] Recommended", primary.length, "primary and", explore.length, "explore charts for", profile.dataset_scale, "dataset");
  return {
    primary: primary.map(strip),
    explore: explore.map(strip),
  };
}

export { MAX_SCATTER_POINTS, MAX_TIME_POINTS };
