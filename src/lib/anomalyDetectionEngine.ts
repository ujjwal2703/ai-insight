import type { ChartData, OutlierPoint } from "@/components/dashboard/ChartRenderer";

export type AnomalyMethod = "z_score" | "iqr" | "rolling";
export type AnomalyKind = "spike" | "drop" | "unusual_pattern";

export interface NumericTimeSeriesPoint {
  period: string;
  value: number;
  timestamp?: number;
}

export interface CategoryMetricPoint {
  category: string;
  value: number;
  count?: number;
}

export interface KPIAggregatePoint {
  label: string;
  value: number;
  metric?: string;
  aggregation?: string;
  formattedValue?: string;
}

export interface AnomalyInsight {
  type: AnomalyKind;
  explanation: string;
  affectedMetric: string;
  timePeriod?: string;
  category?: string;
  severityScore: number;
  methods: AnomalyMethod[];
  value: number;
  baseline?: number;
  expectedRange?: { lower: number; upper: number };
}

export interface AnomalyPoint extends AnomalyInsight {
  index: number;
  zScore: number;
  rollingScore?: number;
  iqrDistance?: number;
}

export interface AnomalyDetectionResult {
  metric: string;
  anomalies: AnomalyPoint[];
  insights: AnomalyInsight[];
  strongest?: AnomalyPoint;
  summary: string;
}

interface BasicStats {
  mean: number;
  stdDev: number;
  median: number;
  q1: number;
  q3: number;
  iqr: number;
  p10: number;
  p90: number;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function average(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function variance(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = average(values);
  return values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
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

function computeStats(values: number[]): BasicStats {
  const sorted = [...values].sort((a, b) => a - b);
  const mean = average(values);
  const stdDev = Math.sqrt(Math.max(variance(values), 0));
  const q1 = quantile(sorted, 0.25);
  const median = quantile(sorted, 0.5);
  const q3 = quantile(sorted, 0.75);
  return {
    mean,
    stdDev,
    median,
    q1,
    q3,
    iqr: q3 - q1,
    p10: quantile(sorted, 0.1),
    p90: quantile(sorted, 0.9),
  };
}

function classifyAnomaly(value: number, baseline: number, rollingScore: number | null): AnomalyKind {
  if (rollingScore !== null) {
    if (rollingScore >= 2.5 || value > baseline) return "spike";
    if (rollingScore <= -2.5 || value < baseline) return "drop";
  }
  if (value > baseline) return "spike";
  if (value < baseline) return "drop";
  return "unusual_pattern";
}

function severityFromSignals(signalStrength: number, signalCount: number): number {
  return Math.max(1, Math.min(100, Math.round(signalStrength * 16 + signalCount * 12)));
}

function uiSeverity(severityScore: number): number {
  if (severityScore >= 75) return 3;
  if (severityScore >= 40) return 2;
  return 1;
}

function buildExplanation(
  kind: AnomalyKind,
  metric: string,
  label: string | undefined,
  value: number,
  baseline: number,
  methods: AnomalyMethod[]
): string {
  const descriptor = kind === "spike" ? "spiked" : kind === "drop" ? "dropped" : "behaved unusually";
  const where = label ? ` at ${label}` : "";
  return `${metric} ${descriptor}${where} to ${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}, versus a baseline near ${baseline.toLocaleString(undefined, { maximumFractionDigits: 2 })}. Detected via ${methods.join(", ")}.`;
}

function buildSummary(metric: string, anomalies: AnomalyPoint[]): string {
  if (anomalies.length === 0) return `No statistically significant anomalies detected in ${metric}.`;
  const strongest = anomalies[0];
  return `${anomalies.length} anomaly${anomalies.length === 1 ? "" : "ies"} detected in ${metric}. Strongest ${strongest.type} at ${strongest.timePeriod ?? strongest.category ?? `point ${strongest.index + 1}`} with severity ${strongest.severityScore}/100.`;
}

function detectGlobalSignals(value: number, stats: BasicStats): { methods: AnomalyMethod[]; zScore: number; iqrDistance: number; expectedRange: { lower: number; upper: number } } {
  const methods: AnomalyMethod[] = [];
  const zScore = stats.stdDev === 0 ? 0 : (value - stats.mean) / stats.stdDev;
  if (Math.abs(zScore) >= 2.6) methods.push("z_score");

  const lower = stats.q1 - 1.5 * stats.iqr;
  const upper = stats.q3 + 1.5 * stats.iqr;
  const iqrDistance = stats.iqr === 0
    ? 0
    : value < lower
      ? (lower - value) / (stats.iqr || 1)
      : value > upper
        ? (value - upper) / (stats.iqr || 1)
        : 0;
  if (value < lower || value > upper) methods.push("iqr");

  return {
    methods,
    zScore: round(zScore),
    iqrDistance: round(iqrDistance),
    expectedRange: { lower: round(lower), upper: round(upper) },
  };
}

function detectRollingSignal(values: number[], index: number, window: number): { method?: AnomalyMethod; rollingScore: number | null; baseline: number } {
  if (index < 2) {
    return { rollingScore: null, baseline: values[index > 0 ? index - 1 : 0] ?? values[0] ?? 0 };
  }

  const start = Math.max(0, index - window);
  const baselineValues = values.slice(start, index);
  const baseline = average(baselineValues);
  const stdDev = Math.sqrt(Math.max(variance(baselineValues), 0));
  if (baselineValues.length < 3) {
    return { rollingScore: null, baseline };
  }

  if (stdDev === 0) {
    const deltaRatio = baseline === 0 ? 0 : Math.abs((values[index] - baseline) / Math.abs(baseline));
    if (deltaRatio >= 0.3) {
      return { method: "rolling", rollingScore: values[index] >= baseline ? 3 : -3, baseline };
    }
    return { rollingScore: 0, baseline };
  }

  const rollingScore = (values[index] - baseline) / stdDev;
  return {
    method: Math.abs(rollingScore) >= 2.5 ? "rolling" : undefined,
    rollingScore: round(rollingScore),
    baseline: round(baseline),
  };
}

export function detectTimeSeriesAnomalies(
  series: NumericTimeSeriesPoint[],
  metric: string
): AnomalyDetectionResult {
  if (series.length < 5) {
    return { metric, anomalies: [], insights: [], summary: `Not enough observations to detect anomalies in ${metric}.` };
  }

  const values = series.map((point) => point.value);
  const stats = computeStats(values);
  const anomalies: AnomalyPoint[] = [];
  const window = Math.max(3, Math.min(8, Math.floor(series.length / 4)));

  for (let index = 0; index < series.length; index++) {
    const point = series[index];
    const global = detectGlobalSignals(point.value, stats);
    const rolling = detectRollingSignal(values, index, window);
    const methods = [...global.methods];
    if (rolling.method && !methods.includes(rolling.method)) methods.push(rolling.method);
    if (methods.length === 0) continue;

    const baseline = rolling.baseline || stats.median;
    const rollingScore = rolling.rollingScore;
    const kind = classifyAnomaly(point.value, baseline, rollingScore);
    const signalStrength = Math.max(Math.abs(global.zScore), Math.abs(rollingScore ?? 0), Math.abs(global.iqrDistance) * 2);
    const severityScore = severityFromSignals(signalStrength, methods.length);
    const explanation = buildExplanation(kind, metric, point.period, point.value, baseline, methods);

    anomalies.push({
      index,
      type: kind,
      explanation,
      affectedMetric: metric,
      timePeriod: point.period,
      severityScore,
      methods,
      value: round(point.value),
      baseline: round(baseline),
      expectedRange: global.expectedRange,
      zScore: global.zScore,
      rollingScore: rollingScore ?? undefined,
      iqrDistance: global.iqrDistance,
    });
  }

  anomalies.sort((a, b) => b.severityScore - a.severityScore || Math.abs(b.zScore) - Math.abs(a.zScore));

  return {
    metric,
    anomalies,
    insights: anomalies.map(({ index, zScore, rollingScore, iqrDistance, ...insight }) => insight),
    strongest: anomalies[0],
    summary: buildSummary(metric, anomalies),
  };
}

export function detectCategoryMetricAnomalies(
  points: CategoryMetricPoint[],
  metric: string
): AnomalyDetectionResult {
  if (points.length < 4) {
    return { metric, anomalies: [], insights: [], summary: `Not enough category groups to detect anomalies in ${metric}.` };
  }

  const values = points.map((point) => point.value);
  const stats = computeStats(values);
  const anomalies: AnomalyPoint[] = [];

  points.forEach((point, index) => {
    const global = detectGlobalSignals(point.value, stats);
    if (global.methods.length === 0) return;
    const kind = classifyAnomaly(point.value, stats.median, null);
    const severityScore = severityFromSignals(Math.max(Math.abs(global.zScore), Math.abs(global.iqrDistance) * 2), global.methods.length);
    anomalies.push({
      index,
      type: kind,
      explanation: buildExplanation(kind, metric, point.category, point.value, stats.median, global.methods),
      affectedMetric: metric,
      category: point.category,
      severityScore,
      methods: global.methods,
      value: round(point.value),
      baseline: round(stats.median),
      expectedRange: global.expectedRange,
      zScore: global.zScore,
      iqrDistance: global.iqrDistance,
    });
  });

  anomalies.sort((a, b) => b.severityScore - a.severityScore || Math.abs(b.zScore) - Math.abs(a.zScore));
  return {
    metric,
    anomalies,
    insights: anomalies.map(({ index, zScore, rollingScore, iqrDistance, ...insight }) => insight),
    strongest: anomalies[0],
    summary: buildSummary(metric, anomalies),
  };
}

function groupComparableKPIs(kpis: KPIAggregatePoint[]): KPIAggregatePoint[][] {
  const percentage: KPIAggregatePoint[] = [];
  const absolute: KPIAggregatePoint[] = [];

  for (const kpi of kpis) {
    const lower = `${kpi.label} ${kpi.metric ?? ""} ${kpi.formattedValue ?? ""}`.toLowerCase();
    if (/%|rate|margin|ratio|share|growth/.test(lower) || Math.abs(kpi.value) <= 100 && lower.includes("%")) {
      percentage.push(kpi);
    } else {
      absolute.push(kpi);
    }
  }

  return [absolute, percentage].filter((group) => group.length >= 3);
}

export function detectKPIAnomalies(kpis: KPIAggregatePoint[]): AnomalyDetectionResult[] {
  const groups = groupComparableKPIs(kpis);
  return groups.map((group, groupIndex) => {
    const metric = groupIndex === 0 ? "aggregated_kpis" : "ratio_kpis";
    const values = group.map((point) => point.value);
    const stats = computeStats(values);
    const anomalies: AnomalyPoint[] = [];

    group.forEach((point, index) => {
      const global = detectGlobalSignals(point.value, stats);
      if (global.methods.length === 0) return;
      const kind = classifyAnomaly(point.value, stats.median, null);
      anomalies.push({
        index,
        type: kind,
        explanation: buildExplanation(kind, point.label, point.label, point.value, stats.median, global.methods),
        affectedMetric: point.metric ?? point.label,
        severityScore: severityFromSignals(Math.max(Math.abs(global.zScore), Math.abs(global.iqrDistance) * 2), global.methods.length),
        methods: global.methods,
        value: round(point.value),
        baseline: round(stats.median),
        expectedRange: global.expectedRange,
        zScore: global.zScore,
        iqrDistance: global.iqrDistance,
      });
    });

    anomalies.sort((a, b) => b.severityScore - a.severityScore || Math.abs(b.zScore) - Math.abs(a.zScore));
    return {
      metric,
      anomalies,
      insights: anomalies.map(({ index, zScore, rollingScore, iqrDistance, ...insight }) => insight),
      strongest: anomalies[0],
      summary: buildSummary(metric, anomalies),
    };
  });
}

function toChartOutlier(point: AnomalyPoint): OutlierPoint {
  return {
    index: point.index,
    x: point.timePeriod ?? point.category ?? point.index,
    value: point.value,
    zScore: point.zScore,
    score: uiSeverity(point.severityScore),
    signals: point.methods.map((method) => method.replace("_", "-")),
  };
}

function chartSeries(chart: ChartData): { metric: string; points: NumericTimeSeriesPoint[] } | null {
  if (!chart.data?.length) return null;
  const xKey = chart.xKey || Object.keys(chart.data[0])[0];
  const yKey = chart.yKey || chart.yKeys?.[0] || Object.keys(chart.data[0])[1];
  if (!xKey || !yKey) return null;

  const points = chart.data
    .map((row, index) => ({
      period: String(row[xKey] ?? `Point ${index + 1}`),
      value: Number(row[yKey]),
    }))
    .filter((point) => Number.isFinite(point.value));

  if (points.length === 0) return null;
  return { metric: yKey, points };
}

function chartCategories(chart: ChartData): { metric: string; points: CategoryMetricPoint[] } | null {
  if (!chart.data?.length) return null;
  const xKey = chart.xKey || Object.keys(chart.data[0])[0];
  const yKey = chart.yKey || chart.yKeys?.[0] || Object.keys(chart.data[0])[1];
  if (!xKey || !yKey) return null;

  const points = chart.data
    .map((row) => ({
      category: String(row[xKey] ?? "Unknown"),
      value: Number(row[yKey]),
    }))
    .filter((point) => Number.isFinite(point.value));

  if (points.length === 0) return null;
  return { metric: yKey, points };
}

export function detectOutliers(charts: ChartData[]): ChartData[] {
  return charts.map((chart) => {
    let anomalies: AnomalyPoint[] = [];

    if (chart.type === "line") {
      const extracted = chartSeries(chart);
      if (!extracted) return chart;
      anomalies = detectTimeSeriesAnomalies(extracted.points, extracted.metric).anomalies;
    } else if (chart.type === "bar" || chart.type === "horizontal_bar" || chart.type === "stacked_bar") {
      const extracted = chartCategories(chart);
      if (!extracted) return chart;
      anomalies = detectCategoryMetricAnomalies(extracted.points, extracted.metric).anomalies;
    } else {
      return chart;
    }

    if (anomalies.length === 0) {
      return { ...chart, _outliers: undefined };
    }

    const outliers = anomalies.slice(0, 12).map(toChartOutlier);
    return { ...chart, _outliers: outliers };
  });
}
