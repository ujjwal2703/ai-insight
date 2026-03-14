/**
 * Adaptive KPI Engine
 *
 * Builds ranked KPIs for a wide range of datasets by combining semantic column
 * detection, time-series analysis, ratio/percentage discovery, and
 * scale-aware aggregation. Output shape stays compatible with the existing UI.
 */

import type { ColumnStats, DatasetProfile } from "@/lib/dataset-profiler";
import { buildTimeSeries, groupNumericByCategory, trendFromSeries } from "./scalableAnalytics";

export type KPIAggregation = "sum" | "avg" | "min" | "max" | "median" | "count";

export interface AutoKPI {
  id: string;
  label: string;
  value: number;
  formattedValue: string;
  column: string;
  aggregation: KPIAggregation;
  trend?: "up" | "down" | "stable";
  trendValue?: string;
  changeLabel?: string;
  linkedChartTitle?: string;
  importanceScore: number;
}

interface KPICandidate {
  column: string;
  aggregation: KPIAggregation;
  label: string;
  value: number;
  importanceScore: number;
  trend?: AutoKPI["trend"];
  trendValue?: string;
  changeLabel?: string;
}

type DatasetKind = "financial" | "sales" | "operational" | "time_series" | "generic";

const EXCLUDE_PATTERNS = /\b(id|index|row|uuid|_id|postal|zip|code|phone|fax|pin|ssn|account_number|serial|latitude|longitude)\b/i;
const SEMANTIC_GROUPS: Record<string, string[]> = {
  revenue: ["revenue", "sales", "income", "gmv", "arr", "mrr", "bookings", "turnover", "billing"],
  profit: ["profit", "margin", "ebit", "ebitda", "net income", "gross profit"],
  cost: ["cost", "expense", "spend", "cogs", "opex", "capex"],
  quantity: ["quantity", "qty", "units", "orders", "transactions", "shipments", "tickets", "items", "volume"],
  price: ["price", "rate", "fee", "charge", "amount", "aov", "arpu", "acv"],
  product: ["product", "sku", "item", "brand", "category", "service"],
  customer: ["customer", "client", "account", "buyer", "user", "member", "subscriber", "visitor", "session"],
  time: ["date", "time", "timestamp", "created", "updated", "month", "year", "day"],
  efficiency: ["efficiency", "utilization", "throughput", "uptime", "yield", "productivity", "cycle", "lead time", "turnaround"],
  percentage: ["percent", "%", "rate", "ratio", "share", "margin"],
};

const MIN_KPIS = 4;
const MAX_KPIS = 6;

function formatValue(value: number, column?: string, label?: string): string {
  const lower = `${column || ""} ${label || ""}`.toLowerCase();
  if (/(percent|margin|rate|share|ratio|growth|yield)/.test(lower) && Math.abs(value) <= 1000) {
    return `${value.toFixed(Math.abs(value) < 10 ? 2 : 1)}%`;
  }
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`;
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `${(value / 1_000).toFixed(1)}K`;
  if (Number.isInteger(value)) return value.toLocaleString();
  return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function semanticScore(column: string, group: keyof typeof SEMANTIC_GROUPS): number {
  const lower = column.toLowerCase();
  return SEMANTIC_GROUPS[group].some((keyword) => lower.includes(keyword)) ? 1 : 0;
}

function inferDatasetKinds(profile: DatasetProfile): Set<DatasetKind> {
  const kinds = new Set<DatasetKind>();
  const columns = Object.keys(profile.column_stats);
  const hasRevenue = columns.some((column) => semanticScore(column, "revenue"));
  const hasProfit = columns.some((column) => semanticScore(column, "profit"));
  const hasCost = columns.some((column) => semanticScore(column, "cost"));
  const hasQuantity = columns.some((column) => semanticScore(column, "quantity"));
  const hasProduct = columns.some((column) => semanticScore(column, "product"));
  const hasEfficiency = columns.some((column) => semanticScore(column, "efficiency"));

  if ((hasRevenue && hasCost) || hasProfit) kinds.add("financial");
  if (hasRevenue && (hasQuantity || hasProduct)) kinds.add("sales");
  if (hasEfficiency || columns.some((column) => /utilization|throughput|uptime|cycle|sla|latency/i.test(column))) kinds.add("operational");
  if (profile.time_series.detected) kinds.add("time_series");
  if (kinds.size === 0) kinds.add("generic");
  return kinds;
}

function scoreNumericColumn(column: string, stats: ColumnStats, profile: DatasetProfile): number {
  const feature = profile.feature_importance.find((item) => item.column === column)?.score ?? 0;
  const completeness = stats.missing_percentage < 5 ? 2 : stats.missing_percentage < 20 ? 1 : 0;
  const variability = stats.std_dev && stats.mean && stats.mean !== 0
    ? Math.min(Math.abs(stats.std_dev / stats.mean) * 2.5, 4)
    : 0;
  const distribution = stats.p90 !== undefined && stats.p10 !== undefined && stats.mean !== undefined
    ? Math.min(Math.abs((stats.p90 - stats.p10) / (Math.abs(stats.mean) || 1)), 3)
    : 0;
  const correlation = stats.correlation
    ? Math.min(Math.max(...Object.values(stats.correlation).map((value) => Math.abs(value)), 0) * 4, 3)
    : 0;
  const semantic = Object.keys(SEMANTIC_GROUPS).reduce((sum, group) => sum + semanticScore(column, group as keyof typeof SEMANTIC_GROUPS), 0) * 0.8;
  const outlierSignal = (stats.outliers?.count ?? 0) > 0 ? 0.5 : 0;
  return feature + completeness + variability + distribution + correlation + semantic + outlierSignal;
}

function isUsefulNumericColumn(column: string, stats: ColumnStats): boolean {
  if (EXCLUDE_PATTERNS.test(column)) return false;
  if (stats.missing_percentage > 70) return false;
  if ((stats.unique_values ?? 0) < 2) return false;
  if ((stats.max ?? 0) === (stats.min ?? 0) && (stats.max ?? 0) !== 0) return false;
  return true;
}

function getImportantNumericColumns(profile: DatasetProfile): string[] {
  return [...profile.numeric_columns]
    .filter((column) => {
      const stats = profile.column_stats[column];
      return stats ? isUsefulNumericColumn(column, stats) : false;
    })
    .sort((a, b) => scoreNumericColumn(b, profile.column_stats[b], profile) - scoreNumericColumn(a, profile.column_stats[a], profile))
    .slice(0, Math.min(8, profile.numeric_columns.length));
}

function primaryDateColumn(profile: DatasetProfile): string | null {
  return profile.time_series.primary_date_column || profile.date_columns[0] || null;
}

function buildSeries(profile: DatasetProfile, dataset: Record<string, any>[], column: string) {
  const dateColumn = primaryDateColumn(profile);
  if (!dateColumn) return [];
  return buildTimeSeries(dataset, dateColumn, column, 60);
}

function seriesTrend(profile: DatasetProfile, dataset: Record<string, any>[], column: string) {
  const series = buildSeries(profile, dataset, column).map((point) => point.value);
  if (series.length < 4) return null;
  const trend = trendFromSeries(series);
  const direction: AutoKPI["trend"] = trend.normalizedSlope > 0.08 && trend.changePct > 2
    ? "up"
    : trend.normalizedSlope < -0.08 && trend.changePct < -2
      ? "down"
      : "stable";
  return {
    trend: direction,
    trendValue: `${trend.changePct >= 0 ? "+" : ""}${trend.changePct.toFixed(1)}%`,
    changeLabel: Math.abs(trend.changePct) > 0.5 ? "vs prior period" : "",
    normalizedSlope: trend.normalizedSlope,
    changePct: trend.changePct,
    series,
  };
}

function addBaselineCandidates(profile: DatasetProfile, columns: string[], candidates: KPICandidate[]): void {
  for (const column of columns) {
    const stats = profile.column_stats[column];
    const score = scoreNumericColumn(column, stats, profile);
    const mean = stats.mean ?? 0;
    const observedCount = profile.row_count - stats.missing_values;
    const total = stats.sum ?? mean * observedCount;

    candidates.push({
      column,
      aggregation: "sum",
      label: `Total ${column}`,
      value: round(total),
      importanceScore: score + (semanticScore(column, "revenue") ? 2 : 0),
    });

    candidates.push({
      column,
      aggregation: "avg",
      label: `Avg ${column}`,
      value: round(mean),
      importanceScore: score * 0.88,
    });

    if (stats.median !== undefined && Math.abs((stats.median - mean) / (Math.abs(mean) || 1)) > 0.12) {
      candidates.push({
        column,
        aggregation: "median",
        label: `Median ${column}`,
        value: round(stats.median),
        importanceScore: score * 0.78,
      });
    }
  }
}

function addTrendCandidates(profile: DatasetProfile, dataset: Record<string, any>[], columns: string[], candidates: KPICandidate[]): void {
  if (!primaryDateColumn(profile)) return;

  for (const column of columns.slice(0, 5)) {
    const trend = seriesTrend(profile, dataset, column);
    if (!trend) continue;
    const latest = trend.series[trend.series.length - 1];
    const previous = trend.series.slice(0, -1);
    const window = Math.max(2, Math.min(6, Math.floor(trend.series.length / 4)));
    const movingAverage = trend.series.slice(-window).reduce((sum, value) => sum + value, 0) / window;
    const volatility = coefficientOfVariation(trend.series);

    candidates.push({
      column,
      aggregation: "avg",
      label: `${column} Growth Rate`,
      value: round(trend.changePct),
      importanceScore: scoreNumericColumn(column, profile.column_stats[column], profile) + Math.abs(trend.changePct) / 12 + 1.5,
      trend: trend.trend,
      trendValue: `${trend.changePct >= 0 ? "+" : ""}${trend.changePct.toFixed(1)}%`,
      changeLabel: "period-over-period",
    });

    candidates.push({
      column,
      aggregation: "avg",
      label: `${column} Moving Avg`,
      value: round(movingAverage),
      importanceScore: scoreNumericColumn(column, profile.column_stats[column], profile) + 0.9,
      trend: trend.trend,
      trendValue: `${trend.changePct >= 0 ? "+" : ""}${trend.changePct.toFixed(1)}%`,
      changeLabel: `${window}-period average`,
    });

    candidates.push({
      column,
      aggregation: "avg",
      label: `${column} Volatility`,
      value: round(volatility * 100),
      importanceScore: scoreNumericColumn(column, profile.column_stats[column], profile) + Math.min(volatility * 4, 2.5),
      trend: volatility > 0.4 ? "up" : "stable",
      trendValue: `${(volatility * 100).toFixed(1)}%`,
      changeLabel: "coefficient of variation",
    });

    if (latest !== undefined && previous.length > 0) {
      candidates.push({
        column,
        aggregation: "avg",
        label: `${column} Trend Level`,
        value: round(latest),
        importanceScore: scoreNumericColumn(column, profile.column_stats[column], profile) + Math.abs(trend.normalizedSlope) * 2,
        trend: trend.trend,
        trendValue: trend.trendValue,
        changeLabel: trend.changeLabel,
      });
    }
  }
}

function addRatioAndPercentageCandidates(profile: DatasetProfile, columns: string[], candidates: KPICandidate[]): void {
  for (const column of columns) {
    const stats = profile.column_stats[column];
    const score = scoreNumericColumn(column, stats, profile);
    const lower = column.toLowerCase();
    const mean = stats.mean ?? 0;

    if (/(margin|rate|ratio|percent|percentage|share|yield|conversion)/.test(lower)) {
      candidates.push({
        column,
        aggregation: "avg",
        label: /margin/.test(lower) ? `${column} Margin` : `Avg ${column}`,
        value: round(mean),
        importanceScore: score + 1.5,
      });
    }

    if ((stats.max ?? 0) <= 1.5 && (stats.min ?? 0) >= 0 && !/(id|code)/.test(lower)) {
      candidates.push({
        column,
        aggregation: "avg",
        label: `${column} %`,
        value: round(mean * 100),
        importanceScore: score + 1,
      });
    }
  }
}

function addFinancialCandidates(profile: DatasetProfile, dataset: Record<string, any>[], columns: string[], candidates: KPICandidate[]): void {
  const revenueCol = columns.find((column) => semanticScore(column, "revenue"));
  const profitCol = columns.find((column) => semanticScore(column, "profit"));
  const costCol = columns.find((column) => semanticScore(column, "cost"));

  if (revenueCol) {
    const revenueStats = profile.column_stats[revenueCol];
    candidates.push({
      column: revenueCol,
      aggregation: "sum",
      label: `Revenue`,
      value: round(revenueStats.sum ?? (revenueStats.mean ?? 0) * (profile.row_count - revenueStats.missing_values)),
      importanceScore: scoreNumericColumn(revenueCol, revenueStats, profile) + 3,
    });

    const growth = seriesTrend(profile, dataset, revenueCol);
    if (growth) {
      candidates.push({
        column: revenueCol,
        aggregation: "avg",
        label: `Revenue Growth`,
        value: round(growth.changePct),
        importanceScore: scoreNumericColumn(revenueCol, revenueStats, profile) + 3.5,
        trend: growth.trend,
        trendValue: `${growth.changePct >= 0 ? "+" : ""}${growth.changePct.toFixed(1)}%`,
        changeLabel: "period-over-period",
      });
    }
  }

  if (profitCol) {
    const profitStats = profile.column_stats[profitCol];
    candidates.push({
      column: profitCol,
      aggregation: "sum",
      label: `Profit`,
      value: round(profitStats.sum ?? (profitStats.mean ?? 0) * (profile.row_count - profitStats.missing_values)),
      importanceScore: scoreNumericColumn(profitCol, profitStats, profile) + 2.5,
    });
  }

  if (revenueCol && costCol) {
    const revenueMean = profile.column_stats[revenueCol].mean ?? 0;
    const costMean = profile.column_stats[costCol].mean ?? 0;
    if (revenueMean !== 0) {
      const marginPct = ((revenueMean - costMean) / Math.abs(revenueMean)) * 100;
      candidates.push({
        column: revenueCol,
        aggregation: "avg",
        label: `Margin %`,
        value: round(marginPct),
        importanceScore: scoreNumericColumn(revenueCol, profile.column_stats[revenueCol], profile) + 3,
      });
    }
  }
}

function addSalesCandidates(profile: DatasetProfile, dataset: Record<string, any>[], columns: string[], candidates: KPICandidate[]): void {
  const salesCol = columns.find((column) => semanticScore(column, "revenue")) || columns.find((column) => semanticScore(column, "quantity"));
  const productColumn = profile.categorical_columns.find((column) => semanticScore(column, "product")) || profile.categorical_columns.find((column) => /product|sku|item|brand|category/i.test(column));

  if (salesCol) {
    const growth = seriesTrend(profile, dataset, salesCol);
    if (growth) {
      candidates.push({
        column: salesCol,
        aggregation: "avg",
        label: `Sales Growth`,
        value: round(growth.changePct),
        importanceScore: scoreNumericColumn(salesCol, profile.column_stats[salesCol], profile) + 2.8,
        trend: growth.trend,
        trendValue: `${growth.changePct >= 0 ? "+" : ""}${growth.changePct.toFixed(1)}%`,
        changeLabel: "period-over-period",
      });
    }
  }

  if (salesCol && productColumn) {
    const grouped = groupNumericByCategory(dataset, productColumn, salesCol, 5);
    if (grouped.length > 0) {
      const top = grouped[0];
      candidates.push({
        column: salesCol,
        aggregation: "max",
        label: `Top ${productColumn}`,
        value: round(top.sum),
        importanceScore: scoreNumericColumn(salesCol, profile.column_stats[salesCol], profile) + 2.4,
        changeLabel: top.key,
      });
    }
  }
}

function addOperationalCandidates(profile: DatasetProfile, columns: string[], candidates: KPICandidate[]): void {
  for (const column of columns.filter((item) => semanticScore(item, "efficiency") || /(utilization|throughput|uptime|cycle|latency|efficiency|yield)/i.test(item)).slice(0, 3)) {
    const stats = profile.column_stats[column];
    const efficiencyValue = stats.mean ?? 0;
    const volatility = stats.std_dev && stats.mean ? Math.abs(stats.std_dev / (Math.abs(stats.mean) || 1)) * 100 : 0;
    candidates.push({
      column,
      aggregation: "avg",
      label: `${column} Efficiency`,
      value: round(efficiencyValue),
      importanceScore: scoreNumericColumn(column, stats, profile) + 2.2,
    });
    candidates.push({
      column,
      aggregation: "avg",
      label: `${column} Stability`,
      value: round(Math.max(0, 100 - volatility)),
      importanceScore: scoreNumericColumn(column, stats, profile) + 1.4,
      changeLabel: "inverse volatility",
    });
  }
}

function selectTopKPIs(candidates: KPICandidate[]): KPICandidate[] {
  const deduped = new Map<string, KPICandidate>();
  for (const candidate of candidates) {
    const key = `${candidate.label}|${candidate.column}`;
    const existing = deduped.get(key);
    if (!existing || candidate.importanceScore > existing.importanceScore) {
      deduped.set(key, candidate);
    }
  }

  const selected: KPICandidate[] = [];
  const perColumn = new Map<string, number>();
  for (const candidate of Array.from(deduped.values()).sort((a, b) => b.importanceScore - a.importanceScore)) {
    const used = perColumn.get(candidate.column) ?? 0;
    if (used >= 1 && selected.length >= MIN_KPIS) continue;
    if (used >= 2) continue;
    selected.push(candidate);
    perColumn.set(candidate.column, used + 1);
    if (selected.length >= MAX_KPIS) break;
  }
  return selected;
}

function linkToChart(candidate: KPICandidate, chartTitles: string[]): string | undefined {
  const target = candidate.column.toLowerCase();
  return chartTitles.find((title) => title.toLowerCase().includes(target) || candidate.label.toLowerCase().includes(title.toLowerCase()));
}

export function generateAutoKPIs(
  profile: DatasetProfile,
  dataset: Record<string, any>[],
  chartTitles: string[] = []
): AutoKPI[] {
  const importantColumns = getImportantNumericColumns(profile);
  if (importantColumns.length === 0) return [];

  const candidates: KPICandidate[] = [];
  const kinds = inferDatasetKinds(profile);

  addBaselineCandidates(profile, importantColumns, candidates);
  addRatioAndPercentageCandidates(profile, importantColumns, candidates);
  addTrendCandidates(profile, dataset, importantColumns, candidates);

  if (kinds.has("financial")) addFinancialCandidates(profile, dataset, importantColumns, candidates);
  if (kinds.has("sales")) addSalesCandidates(profile, dataset, importantColumns, candidates);
  if (kinds.has("operational")) addOperationalCandidates(profile, importantColumns, candidates);
  if (kinds.has("time_series") && !kinds.has("financial") && !kinds.has("sales")) {
    addTrendCandidates(profile, dataset, importantColumns.slice(0, 3), candidates);
  }

  const selected = selectTopKPIs(candidates);
  const results = selected.map((candidate, index) => ({
    id: `kpi-${index}`,
    label: candidate.label,
    value: candidate.value,
    formattedValue: formatValue(candidate.value, candidate.column, candidate.label),
    column: candidate.column,
    aggregation: candidate.aggregation,
    trend: candidate.trend,
    trendValue: candidate.trendValue,
    changeLabel: candidate.changeLabel,
    linkedChartTitle: linkToChart(candidate, chartTitles),
    importanceScore: round(candidate.importanceScore),
  }));

  console.log("[KPIEngine] Generated", results.length, "KPIs for", Array.from(kinds).join(", "), "dataset");
  return results;
}

function coefficientOfVariation(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  if (mean === 0) return 0;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  return Math.sqrt(Math.max(variance, 0)) / Math.abs(mean);
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
