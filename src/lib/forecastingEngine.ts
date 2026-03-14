/**
 * Forecasting Engine
 *
 * Provides scale-friendly time-series forecasting with automatic time-column
 * detection, multiple simple models, confidence intervals, and chart-ready
 * output for dashboard visualizations.
 */

import type { DatasetProfile } from "./dataset-profiler";
import { normalizeString, toNumeric, toTimestamp, type DateSummary } from "./scalableAnalytics";
import type { ChartData } from "@/components/dashboard/ChartRenderer";

export type ForecastModel =
  | "auto"
  | "moving_average"
  | "exponential_smoothing"
  | "arima_style"
  | "trend_extrapolation";

export type TimeGrain = "day" | "week" | "month" | "quarter" | "year";

export interface ForecastPoint {
  period: string;
  timestamp: number;
  actual?: number;
  forecast?: number;
  upper?: number;
  lower?: number;
  isForecast: boolean;
}

export interface ForecastDiagnostics {
  model: Exclude<ForecastModel, "auto">;
  mae: number;
  rmse: number;
  mape: number;
  residualStd: number;
  fitPoints: number;
}

export interface ForecastSeriesPoint {
  period: string;
  timestamp: number;
  value: number;
  count: number;
}

export interface ForecastResult {
  metric: string;
  timeColumn: string;
  grain: TimeGrain;
  model: Exclude<ForecastModel, "auto">;
  horizon: number;
  historicalPoints: number;
  data: ForecastPoint[];
  chartData: ChartData;
  trend: "up" | "down" | "stable";
  growthRate: number;
  confidence: number;
  confidenceIntervals: Array<{ period: string; forecast: number; lower: number; upper: number }>;
  diagnostics: ForecastDiagnostics[];
  summary: string;
}

interface ModelOutput {
  model: Exclude<ForecastModel, "auto">;
  fitted: Array<number | null>;
  forecasts: number[];
}

const METRIC_EXCLUDE = /\b(id|index|row|uuid|_id|postal|zip|code|phone|fax|pin|ssn|serial|latitude|longitude)\b/i;

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function average(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function variance(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = average(values);
  return values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
}

function formatNumber(value: number): string {
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (Math.abs(value) >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toFixed(2);
}

function inferTimeColumnFromProfile(profile: DatasetProfile): string | null {
  if (profile.time_series.primary_date_column) return profile.time_series.primary_date_column;
  if (profile.date_columns.length === 0) return null;
  return [...profile.date_columns].sort((a, b) => {
    const spanA = profile.column_stats[a]?.date_range?.spanDays ?? 0;
    const spanB = profile.column_stats[b]?.date_range?.spanDays ?? 0;
    return spanB - spanA;
  })[0] ?? null;
}

function inferTimeColumnFromDataset(dataset: Record<string, any>[]): string | null {
  if (dataset.length === 0) return null;
  const columns = Object.keys(dataset[0]);
  const scored = columns.map((column) => {
    const sample = dataset.slice(0, Math.min(dataset.length, 200));
    const hits = sample.filter((row) => toTimestamp(row[column]) !== null).length;
    const hint = /(date|time|timestamp|created|updated|month|year)/i.test(column) ? 0.2 : 0;
    return { column, score: hits / Math.max(1, sample.length) + hint };
  }).sort((a, b) => b.score - a.score);
  return scored[0] && scored[0].score >= 0.7 ? scored[0].column : null;
}

export function detectForecastTimeColumn(profile?: DatasetProfile | null, dataset?: Record<string, any>[]): string | null {
  if (profile) {
    const fromProfile = inferTimeColumnFromProfile(profile);
    if (fromProfile) return fromProfile;
  }
  return dataset ? inferTimeColumnFromDataset(dataset) : null;
}

export function getForecastableMetrics(profile: DatasetProfile): string[] {
  return profile.numeric_columns.filter((column) => {
    const stats = profile.column_stats[column];
    if (!stats || stats.type !== "numeric") return false;
    if (METRIC_EXCLUDE.test(column)) return false;
    if (stats.missing_percentage > 70) return false;
    if (stats.unique_values < 3) return false;
    return true;
  });
}

function detectGrainFromProfile(dateRange?: DateSummary): TimeGrain | null {
  if (!dateRange) return null;
  switch (dateRange.granularity) {
    case "day": return "day";
    case "week": return "week";
    case "month": return "month";
    case "quarter": return "quarter";
    case "year": return "year";
    default: return null;
  }
}

function detectGrain(timestamps: number[], profile?: DatasetProfile | null, timeColumn?: string): TimeGrain {
  const fromProfile = profile && timeColumn ? detectGrainFromProfile(profile.column_stats[timeColumn]?.date_range) : null;
  if (fromProfile) return fromProfile;
  if (timestamps.length < 2) return "month";
  const diffs: number[] = [];
  for (let index = 1; index < timestamps.length; index++) {
    const diffDays = (timestamps[index] - timestamps[index - 1]) / 86400000;
    if (diffDays > 0) diffs.push(diffDays);
  }
  const medianDiff = diffs.sort((a, b) => a - b)[Math.floor(diffs.length / 2)] ?? 30;
  if (medianDiff <= 2) return "day";
  if (medianDiff <= 10) return "week";
  if (medianDiff <= 45) return "month";
  if (medianDiff <= 120) return "quarter";
  return "year";
}

function bucketTimestamp(timestamp: number, grain: TimeGrain): { key: string; start: number } {
  const date = new Date(timestamp);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();

  if (grain === "year") {
    const start = Date.UTC(year, 0, 1);
    return { key: `${year}`, start };
  }
  if (grain === "quarter") {
    const quarterIndex = Math.floor(month / 3);
    const start = Date.UTC(year, quarterIndex * 3, 1);
    return { key: `${year}-Q${quarterIndex + 1}`, start };
  }
  if (grain === "month") {
    const start = Date.UTC(year, month, 1);
    return { key: `${year}-${String(month + 1).padStart(2, "0")}`, start };
  }
  if (grain === "week") {
    const jan1 = Date.UTC(year, 0, 1);
    const week = Math.floor((timestamp - jan1) / (7 * 86400000)) + 1;
    const start = jan1 + (week - 1) * 7 * 86400000;
    return { key: `${year}-W${String(week).padStart(2, "0")}`, start };
  }
  const start = Date.UTC(year, month, day);
  return { key: `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`, start };
}

function advanceTimestamp(timestamp: number, grain: TimeGrain, step = 1): number {
  const date = new Date(timestamp);
  if (grain === "year") return Date.UTC(date.getUTCFullYear() + step, 0, 1);
  if (grain === "quarter") return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + step * 3, 1);
  if (grain === "month") return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + step, 1);
  if (grain === "week") return timestamp + step * 7 * 86400000;
  return timestamp + step * 86400000;
}

function extractTimeSeries(
  dataset: Record<string, any>[],
  timeColumn: string,
  metricColumn: string,
  profile?: DatasetProfile | null
): { grain: TimeGrain; points: ForecastSeriesPoint[] } {
  const raw = dataset
    .map((row) => ({ timestamp: toTimestamp(row[timeColumn]), value: toNumeric(row[metricColumn]) }))
    .filter((entry): entry is { timestamp: number; value: number } => entry.timestamp !== null && entry.value !== null)
    .sort((a, b) => a.timestamp - b.timestamp);

  if (raw.length === 0) {
    return { grain: "month", points: [] };
  }

  const grain = detectGrain(raw.map((entry) => entry.timestamp), profile, timeColumn);
  const buckets = new Map<string, { timestamp: number; sum: number; count: number }>();
  for (const entry of raw) {
    const bucket = bucketTimestamp(entry.timestamp, grain);
    const current = buckets.get(bucket.key) ?? { timestamp: bucket.start, sum: 0, count: 0 };
    current.sum += entry.value;
    current.count += 1;
    buckets.set(bucket.key, current);
  }

  const points = Array.from(buckets.entries())
    .map(([period, value]) => ({
      period,
      timestamp: value.timestamp,
      value: round(value.sum),
      count: value.count,
    }))
    .sort((a, b) => a.timestamp - b.timestamp);

  return { grain, points };
}

function movingAverageModel(values: number[], horizon: number): ModelOutput {
  const window = Math.max(2, Math.min(6, Math.floor(values.length / 3) || 2));
  const fitted: Array<number | null> = Array(values.length).fill(null);
  for (let index = window; index < values.length; index++) {
    fitted[index] = round(average(values.slice(index - window, index)));
  }
  const rolling = values.slice();
  const forecasts: number[] = [];
  for (let step = 0; step < horizon; step++) {
    const forecast = round(average(rolling.slice(-window)));
    forecasts.push(forecast);
    rolling.push(forecast);
  }
  return { model: "moving_average", fitted, forecasts };
}

function exponentialSmoothingModel(values: number[], horizon: number, alpha = 0.35, beta = 0.15): ModelOutput {
  if (values.length === 1) {
    return { model: "exponential_smoothing", fitted: [values[0]], forecasts: Array(horizon).fill(values[0]) };
  }
  let level = values[0];
  let trend = values[1] - values[0];
  const fitted: Array<number | null> = [null];

  for (let index = 1; index < values.length; index++) {
    const prediction = level + trend;
    fitted.push(round(prediction));
    const previousLevel = level;
    level = alpha * values[index] + (1 - alpha) * (level + trend);
    trend = beta * (level - previousLevel) + (1 - beta) * trend;
  }

  const forecasts: number[] = [];
  for (let step = 1; step <= horizon; step++) {
    forecasts.push(round(level + trend * step));
  }
  return { model: "exponential_smoothing", fitted, forecasts };
}

function trendExtrapolationModel(values: number[], horizon: number): ModelOutput {
  const n = values.length;
  if (n < 2) return { model: "trend_extrapolation", fitted: [values[0] ?? 0], forecasts: Array(horizon).fill(values[0] ?? 0) };

  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumX2 = 0;
  for (let index = 0; index < n; index++) {
    sumX += index;
    sumY += values[index];
    sumXY += index * values[index];
    sumX2 += index * index;
  }
  const denominator = n * sumX2 - sumX * sumX;
  const slope = denominator === 0 ? 0 : (n * sumXY - sumX * sumY) / denominator;
  const intercept = (sumY - slope * sumX) / n;
  const fitted = values.map((_, index) => round(intercept + slope * index));
  const forecasts: number[] = [];
  for (let step = 0; step < horizon; step++) {
    forecasts.push(round(intercept + slope * (n + step)));
  }
  return { model: "trend_extrapolation", fitted, forecasts };
}

function arimaStyleModel(values: number[], horizon: number): ModelOutput {
  if (values.length < 3) return trendExtrapolationModel(values, horizon);
  const diffs = values.slice(1).map((value, index) => value - values[index]);
  const meanDiff = average(diffs);
  let numerator = 0;
  let denominator = 0;
  for (let index = 1; index < diffs.length; index++) {
    numerator += (diffs[index] - meanDiff) * (diffs[index - 1] - meanDiff);
    denominator += (diffs[index - 1] - meanDiff) ** 2;
  }
  const phi = denominator === 0 ? 0 : clamp(numerator / denominator, -0.9, 0.9);
  const fitted: Array<number | null> = [null, null];
  for (let index = 2; index < values.length; index++) {
    const previousDiff = values[index - 1] - values[index - 2];
    const predictedDiff = meanDiff + phi * (previousDiff - meanDiff);
    fitted.push(round(values[index - 1] + predictedDiff));
  }

  const forecasts: number[] = [];
  let lastValue = values[values.length - 1];
  let lastDiff = values[values.length - 1] - values[values.length - 2];
  for (let step = 0; step < horizon; step++) {
    const predictedDiff = meanDiff + phi * (lastDiff - meanDiff);
    lastValue = round(lastValue + predictedDiff);
    lastDiff = predictedDiff;
    forecasts.push(lastValue);
  }

  return { model: "arima_style", fitted, forecasts };
}

function computeDiagnostics(values: number[], output: ModelOutput): ForecastDiagnostics {
  const pairs = values
    .map((actual, index) => ({ actual, fitted: output.fitted[index] }))
    .filter((item): item is { actual: number; fitted: number } => item.fitted !== null && Number.isFinite(item.fitted));

  if (pairs.length === 0) {
    return { model: output.model, mae: 0, rmse: 0, mape: 0, residualStd: 0, fitPoints: 0 };
  }

  const errors = pairs.map((pair) => pair.actual - pair.fitted);
  const mae = average(errors.map((error) => Math.abs(error)));
  const rmse = Math.sqrt(average(errors.map((error) => error ** 2)));
  const mape = average(pairs.map((pair) => pair.actual === 0 ? 0 : Math.abs((pair.actual - pair.fitted) / pair.actual) * 100));
  const residualStd = Math.sqrt(variance(errors));
  return {
    model: output.model,
    mae: round(mae),
    rmse: round(rmse),
    mape: round(mape),
    residualStd: round(residualStd),
    fitPoints: pairs.length,
  };
}

function selectBestModel(values: number[], horizon: number, preferred: ForecastModel): { output: ModelOutput; diagnostics: ForecastDiagnostics[] } {
  const models: ModelOutput[] = [
    movingAverageModel(values, horizon),
    exponentialSmoothingModel(values, horizon),
    arimaStyleModel(values, horizon),
    trendExtrapolationModel(values, horizon),
  ];
  const diagnostics = models.map((model) => computeDiagnostics(values, model));

  if (preferred !== "auto") {
    const explicit = models.find((model) => model.model === preferred);
    return { output: explicit ?? models[0], diagnostics };
  }

  const ranked = diagnostics
    .map((diagnostic, index) => ({
      index,
      score: diagnostic.fitPoints === 0 ? Number.POSITIVE_INFINITY : diagnostic.rmse * 0.7 + diagnostic.mape * 0.3,
    }))
    .sort((a, b) => a.score - b.score);

  return { output: models[ranked[0]?.index ?? 0], diagnostics };
}

function classifyTrend(values: number[]): { trend: "up" | "down" | "stable"; growthRate: number } {
  if (values.length < 2) return { trend: "stable", growthRate: 0 };
  const start = average(values.slice(0, Math.max(1, Math.floor(values.length / 3))));
  const end = average(values.slice(-Math.max(1, Math.floor(values.length / 3))));
  const growthRate = start === 0 ? 0 : ((end - start) / Math.abs(start)) * 100;
  const trend = growthRate > 2 ? "up" : growthRate < -2 ? "down" : "stable";
  return { trend, growthRate: round(growthRate) };
}

function buildConfidenceScore(diagnostic: ForecastDiagnostics, meanValue: number): number {
  if (diagnostic.fitPoints === 0) return 0;
  const scale = Math.abs(meanValue) || 1;
  const relativeRmse = diagnostic.rmse / scale;
  const relativeMape = diagnostic.mape / 100;
  return Math.round(clamp(100 - (relativeRmse * 65 + relativeMape * 35) * 100, 5, 98));
}

function buildSummary(
  metricColumn: string,
  model: Exclude<ForecastModel, "auto">,
  trend: "up" | "down" | "stable",
  growthRate: number,
  horizon: number,
  intervals: Array<{ period: string; forecast: number; lower: number; upper: number }>,
  confidence: number
): string {
  const final = intervals[intervals.length - 1];
  if (!final) {
    return `${metricColumn} has insufficient forecast output to summarize.`;
  }
  return `${metricColumn} shows a ${trend} trajectory with ${Math.abs(growthRate).toFixed(1)}% change across the observed history. ` +
    `The ${model.replace(/_/g, " ")} model forecasts ${formatNumber(final.forecast)} by ${final.period}, ` +
    `with a ${confidence}% confidence score and an interval of ${formatNumber(final.lower)} to ${formatNumber(final.upper)}.`;
}

export function runForecast(
  dataset: Record<string, any>[],
  dateColumnOrProfile: string | DatasetProfile,
  metricColumn: string,
  horizon = 6,
  preferredModel: ForecastModel = "auto"
): ForecastResult | null {
  const profile = typeof dateColumnOrProfile === "string" ? null : dateColumnOrProfile;
  const timeColumn = typeof dateColumnOrProfile === "string"
    ? dateColumnOrProfile
    : detectForecastTimeColumn(profile, dataset);

  if (!timeColumn) return null;

  const { grain, points } = extractTimeSeries(dataset, timeColumn, metricColumn, profile);
  if (points.length < 3) return null;

  const values = points.map((point) => point.value);
  const { output, diagnostics } = selectBestModel(values, horizon, preferredModel);
  const selectedDiagnostic = diagnostics.find((diagnostic) => diagnostic.model === output.model) ?? diagnostics[0];
  const { trend, growthRate } = classifyTrend(values);
  const meanValue = average(values);
  const confidence = buildConfidenceScore(selectedDiagnostic, meanValue);
  const residualStd = selectedDiagnostic?.residualStd ?? Math.sqrt(variance(values)) * 0.1;

  const historicalData: ForecastPoint[] = points.map((point) => ({
    period: point.period,
    timestamp: point.timestamp,
    actual: point.value,
    forecast: undefined,
    isForecast: false,
  }));
  if (historicalData.length > 0) {
    historicalData[historicalData.length - 1].forecast = historicalData[historicalData.length - 1].actual;
  }

  const lastTimestamp = points[points.length - 1].timestamp;
  const forecastData: ForecastPoint[] = output.forecasts.map((forecast, index) => {
    const timestamp = advanceTimestamp(lastTimestamp, grain, index + 1);
    const period = bucketTimestamp(timestamp, grain).key;
    const intervalRadius = 1.96 * (residualStd || Math.sqrt(variance(values)) * 0.15) * Math.sqrt(index + 1);
    return {
      period,
      timestamp,
      forecast,
      lower: round(forecast - intervalRadius),
      upper: round(forecast + intervalRadius),
      isForecast: true,
    };
  });

  const data = [...historicalData, ...forecastData];
  const confidenceIntervals = forecastData.map((point) => ({
    period: point.period,
    forecast: point.forecast ?? 0,
    lower: point.lower ?? point.forecast ?? 0,
    upper: point.upper ?? point.forecast ?? 0,
  }));

  const chartData: ChartData = {
    title: `${metricColumn} Forecast`,
    type: "line",
    description: `Historical ${metricColumn} with ${output.model.replace(/_/g, " ")} forecast and confidence interval.`,
    data,
    xKey: "period",
    yKey: "forecast",
    yKeys: ["actual", "forecast", "upper", "lower"],
    analyticalQuestion: "trend_over_time",
    annotation: `${output.model.replace(/_/g, " ")} selected automatically from ${diagnostics.length} candidate models.`,
    colorStrategy: "highlight",
  };

  return {
    metric: metricColumn,
    timeColumn,
    grain,
    model: output.model,
    horizon,
    historicalPoints: points.length,
    data,
    chartData,
    trend,
    growthRate,
    confidence,
    confidenceIntervals,
    diagnostics,
    summary: buildSummary(metricColumn, output.model, trend, growthRate, horizon, confidenceIntervals, confidence),
  };
}
