export type ColumnType = "numeric" | "categorical" | "date" | "boolean" | "text";
export type DatasetScale = "small" | "medium" | "large" | "enterprise";
export type ProcessingMode = "full" | "sampled" | "aggregated" | "streaming";

export interface NumericSummary {
  count: number;
  mean: number;
  variance: number;
  stdDev: number;
  min: number;
  max: number;
  median: number;
  p10: number;
  p25: number;
  p75: number;
  p90: number;
  skewness: number;
  kurtosis: number;
  zeroCount: number;
  negativeCount: number;
  sum: number;
}

export interface CategorySummary {
  topValues: { value: string; count: number }[];
  otherCount: number;
  approxUnique: number;
  entropy: number;
}

export interface DateSummary {
  min?: string;
  max?: string;
  spanDays?: number;
  granularity: "second" | "minute" | "hour" | "day" | "week" | "month" | "quarter" | "year" | "mixed";
}

export interface RelationshipSummary {
  columnA: string;
  columnB: string;
  pearson: number;
  spearman: number;
  strength: "weak" | "moderate" | "strong";
  direction: "positive" | "negative";
  type: "numeric_numeric" | "categorical_numeric" | "date_numeric";
  sampleSize: number;
  score: number;
}

export interface SamplingMetadata {
  scale: DatasetScale;
  processingMode: ProcessingMode;
  sampleSize: number;
  rowCount: number;
  chunkSize: number;
}

const PROFILE_CACHE = new WeakMap<string[][], any>();
const SAMPLE_CACHE = new WeakMap<object[], Map<number, object[]>>();

const TYPE_SAMPLE_LIMIT = 512;
const VALUE_SAMPLE_LIMIT = 2048;
const RELATIONSHIP_SAMPLE_LIMIT = 4000;
const CATEGORY_TOP_K = 8;

const NUMERIC_PATTERN = /^[\s$€£¥?+-]*\d[\d,]*(?:\.\d+)?%?[\s]*$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/;
const BOOLEAN_VALUES = new Set(["true", "false", "yes", "no", "1", "0", "y", "n", "t", "f"]);

export function getCachedProfile<T>(rows: string[][], factory: () => T): T {
  if (PROFILE_CACHE.has(rows)) {
    return PROFILE_CACHE.get(rows) as T;
  }
  const value = factory();
  PROFILE_CACHE.set(rows, value);
  return value;
}

export function classifyDatasetScale(rowCount: number): DatasetScale {
  if (rowCount < 1_000) return "small";
  if (rowCount < 50_000) return "medium";
  if (rowCount < 1_000_000) return "large";
  return "enterprise";
}

export function chooseProcessingMode(rowCount: number): ProcessingMode {
  if (rowCount < 25_000) return "full";
  if (rowCount < 250_000) return "sampled";
  if (rowCount < 2_000_000) return "aggregated";
  return "streaming";
}

export function createSamplingMetadata(rowCount: number): SamplingMetadata {
  return {
    scale: classifyDatasetScale(rowCount),
    processingMode: chooseProcessingMode(rowCount),
    sampleSize: recommendSampleSize(rowCount),
    rowCount,
    chunkSize: recommendChunkSize(rowCount),
  };
}

export function recommendSampleSize(rowCount: number, max = VALUE_SAMPLE_LIMIT): number {
  if (rowCount <= max) return rowCount;
  if (rowCount < 50_000) return Math.min(max, 4096);
  if (rowCount < 1_000_000) return Math.min(max, 3072);
  return Math.min(max, 2048);
}

export function recommendChunkSize(rowCount: number): number {
  if (rowCount < 10_000) return 1024;
  if (rowCount < 250_000) return 4096;
  if (rowCount < 1_000_000) return 8192;
  return 16384;
}

export function reservoirSample<T extends object>(rows: T[], size: number): T[] {
  if (rows.length <= size) return rows.slice();
  let cache = SAMPLE_CACHE.get(rows);
  if (!cache) {
    cache = new Map();
    SAMPLE_CACHE.set(rows, cache);
  }
  const cached = cache.get(size);
  if (cached) return cached as T[];

  const sample = rows.slice(0, size);
  let seed = rows.length * 2654435761;
  for (let i = size; i < rows.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const j = seed % (i + 1);
    if (j < size) sample[j] = rows[i];
  }
  cache.set(size, sample);
  return sample;
}

export function streamChunks<T>(items: T[], chunkSize: number, fn: (chunk: T[], start: number) => void): void {
  for (let start = 0; start < items.length; start += chunkSize) {
    fn(items.slice(start, Math.min(items.length, start + chunkSize)), start);
  }
}

export function normalizeString(value: unknown): string {
  return String(value ?? "").trim();
}

export function toNumeric(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const raw = String(value).trim();
  if (!raw) return null;
  const normalized = raw.replace(/[,$€£¥?\s]/g, "").replace(/%$/, "");
  if (!NUMERIC_PATTERN.test(raw) && isNaN(Number(normalized))) return null;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

export function isBooleanLike(value: unknown): boolean {
  const normalized = normalizeString(value).toLowerCase();
  return normalized !== "" && BOOLEAN_VALUES.has(normalized);
}

export function isDateLike(value: unknown): boolean {
  const raw = normalizeString(value);
  if (!raw) return false;
  if (ISO_DATE_PATTERN.test(raw)) return true;
  const timestamp = Date.parse(raw);
  return Number.isFinite(timestamp);
}

export function toTimestamp(value: unknown): number | null {
  const raw = normalizeString(value);
  if (!raw) return null;
  const ts = Date.parse(raw);
  return Number.isFinite(ts) ? ts : null;
}

export function inferColumnType(name: string, values: string[], totalRows: number): ColumnType {
  const nonEmpty = values.filter((value) => normalizeString(value) !== "");
  if (nonEmpty.length === 0) return "text";

  const sample = reservoirStrings(nonEmpty, Math.min(TYPE_SAMPLE_LIMIT, nonEmpty.length));
  const numericHits = sample.filter((value) => toNumeric(value) !== null).length;
  const dateHits = sample.filter((value) => isDateLike(value)).length;
  const booleanHits = sample.filter((value) => isBooleanLike(value)).length;
  const unique = new Set(nonEmpty.map((value) => normalizeString(value).toLowerCase())).size;
  const uniqueRatio = unique / nonEmpty.length;

  const lowerName = name.toLowerCase();
  const dateHint = /(date|time|timestamp|created|updated|month|year)/.test(lowerName);
  const boolHint = /^(is_|has_|can_|should_|flag|active|enabled|disabled|status$)/.test(lowerName);

  if (booleanHits / sample.length >= 0.9 || (boolHint && booleanHits / sample.length >= 0.6)) {
    return "boolean";
  }
  if (dateHits / sample.length >= 0.8 || (dateHint && dateHits / sample.length >= 0.5)) {
    return "date";
  }
  if (numericHits / sample.length >= 0.85) {
    return "numeric";
  }
  if (unique <= 24 || uniqueRatio <= 0.2 || totalRows <= 50) {
    return "categorical";
  }
  return "text";
}

function reservoirStrings(values: string[], size: number): string[] {
  if (values.length <= size) return values.slice();
  const sample = values.slice(0, size);
  let seed = values.length * 2166136261;
  for (let i = size; i < values.length; i++) {
    seed = (seed ^ values[i].length) * 16777619;
    seed >>>= 0;
    const j = seed % (i + 1);
    if (j < size) sample[j] = values[i];
  }
  return sample;
}

export function summarizeNumeric(values: number[]): NumericSummary | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const count = values.length;
  let sum = 0;
  let m2 = 0;
  let m3 = 0;
  let m4 = 0;
  let mean = 0;
  let min = Infinity;
  let max = -Infinity;
  let zeroCount = 0;
  let negativeCount = 0;

  for (let i = 0; i < values.length; i++) {
    const x = values[i];
    if (x === 0) zeroCount++;
    if (x < 0) negativeCount++;
    if (x < min) min = x;
    if (x > max) max = x;
    sum += x;

    const n1 = i + 1;
    const delta = x - mean;
    const deltaN = delta / n1;
    const deltaN2 = deltaN * deltaN;
    const term1 = delta * deltaN * i;
    mean += deltaN;
    m4 += term1 * deltaN2 * (n1 * n1 - 3 * n1 + 3) + 6 * deltaN2 * m2 - 4 * deltaN * m3;
    m3 += term1 * deltaN * (n1 - 2) - 3 * deltaN * m2;
    m2 += term1;
  }

  const variance = count > 1 ? m2 / count : 0;
  const stdDev = Math.sqrt(Math.max(variance, 0));
  const skewness = count > 2 && stdDev > 0 ? Math.sqrt(count) * m3 / Math.pow(m2, 1.5) : 0;
  const kurtosis = count > 3 && variance > 0 ? (count * m4) / (m2 * m2) - 3 : 0;

  return {
    count,
    mean: round(mean),
    variance: round(variance),
    stdDev: round(stdDev),
    min,
    max,
    median: quantile(sorted, 0.5),
    p10: quantile(sorted, 0.1),
    p25: quantile(sorted, 0.25),
    p75: quantile(sorted, 0.75),
    p90: quantile(sorted, 0.9),
    skewness: round(skewness),
    kurtosis: round(kurtosis),
    zeroCount,
    negativeCount,
    sum: round(sum),
  };
}

export function summarizeCategories(values: string[], maxTop = CATEGORY_TOP_K): CategorySummary {
  const counts = new Map<string, number>();
  for (const value of values) {
    const normalized = normalizeString(value);
    if (!normalized) continue;
    counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
  }
  const entries = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((sum, [, count]) => sum + count, 0) || 1;
  const topValues = entries.slice(0, maxTop).map(([value, count]) => ({ value, count }));
  const otherCount = entries.slice(maxTop).reduce((sum, [, count]) => sum + count, 0);
  let entropy = 0;
  for (const [, count] of entries) {
    const p = count / total;
    entropy += -p * Math.log2(p);
  }
  return {
    topValues,
    otherCount,
    approxUnique: counts.size,
    entropy: round(entropy),
  };
}

export function summarizeDates(values: string[]): DateSummary {
  const timestamps = values.map(toTimestamp).filter((value): value is number => value !== null).sort((a, b) => a - b);
  if (timestamps.length === 0) {
    return { granularity: "mixed" };
  }
  const diffs: number[] = [];
  for (let i = 1; i < timestamps.length; i++) {
    const diff = timestamps[i] - timestamps[i - 1];
    if (diff > 0) diffs.push(diff);
  }
  const minDiff = diffs.length > 0 ? Math.min(...diffs) : 0;
  return {
    min: new Date(timestamps[0]).toISOString(),
    max: new Date(timestamps[timestamps.length - 1]).toISOString(),
    spanDays: round((timestamps[timestamps.length - 1] - timestamps[0]) / 86400000),
    granularity: inferGranularity(minDiff),
  };
}

function inferGranularity(minDiff: number): DateSummary["granularity"] {
  if (!minDiff) return "mixed";
  if (minDiff < 60_000) return "second";
  if (minDiff < 3_600_000) return "minute";
  if (minDiff < 86_400_000) return "hour";
  if (minDiff < 7 * 86_400_000) return "day";
  if (minDiff < 30 * 86_400_000) return "week";
  if (minDiff < 90 * 86_400_000) return "month";
  if (minDiff < 365 * 86_400_000) return "quarter";
  return "year";
}

export function buildValueSample(values: string[], rowCount: number): string[] {
  return reservoirStrings(values.filter((value) => normalizeString(value) !== ""), Math.min(recommendSampleSize(rowCount), values.length));
}

export function computeNumericRelationships(dataset: Record<string, any>[], numericColumns: string[], dateColumns: string[] = []): RelationshipSummary[] {
  if (numericColumns.length < 2 || dataset.length === 0) return [];
  const sampled = reservoirSample(dataset, Math.min(dataset.length, RELATIONSHIP_SAMPLE_LIMIT));
  const results: RelationshipSummary[] = [];

  for (let i = 0; i < numericColumns.length; i++) {
    for (let j = i + 1; j < numericColumns.length; j++) {
      const columnA = numericColumns[i];
      const columnB = numericColumns[j];
      const pairs = sampled
        .map((row) => [toNumeric(row[columnA]), toNumeric(row[columnB])] as const)
        .filter((pair): pair is [number, number] => pair[0] !== null && pair[1] !== null);
      if (pairs.length < 8) continue;
      const xs = pairs.map(([x]) => x);
      const ys = pairs.map(([, y]) => y);
      const pearson = round(pearsonCorrelation(xs, ys));
      const spearman = round(pearsonCorrelation(rank(xs), rank(ys)));
      const magnitude = Math.max(Math.abs(pearson), Math.abs(spearman));
      if (magnitude < 0.25) continue;
      results.push({
        columnA,
        columnB,
        pearson,
        spearman,
        strength: magnitude >= 0.7 ? "strong" : magnitude >= 0.45 ? "moderate" : "weak",
        direction: (Math.abs(spearman) > Math.abs(pearson) ? spearman : pearson) >= 0 ? "positive" : "negative",
        type: "numeric_numeric",
        sampleSize: pairs.length,
        score: round(magnitude * Math.log2(pairs.length + 1)),
      });
    }
  }

  if (dateColumns.length > 0) {
    const dateCol = dateColumns[0];
    for (const column of numericColumns) {
      const pairs = sampled
        .map((row) => [toTimestamp(row[dateCol]), toNumeric(row[column])] as const)
        .filter((pair): pair is [number, number] => pair[0] !== null && pair[1] !== null)
        .sort((a, b) => a[0] - b[0]);
      if (pairs.length < 8) continue;
      const xs = pairs.map(([x]) => x);
      const ys = pairs.map(([, y]) => y);
      const pearson = round(pearsonCorrelation(xs, ys));
      const magnitude = Math.abs(pearson);
      if (magnitude < 0.25) continue;
      results.push({
        columnA: dateCol,
        columnB: column,
        pearson,
        spearman: pearson,
        strength: magnitude >= 0.7 ? "strong" : magnitude >= 0.45 ? "moderate" : "weak",
        direction: pearson >= 0 ? "positive" : "negative",
        type: "date_numeric",
        sampleSize: pairs.length,
        score: round(magnitude * Math.log2(pairs.length + 1) + 0.5),
      });
    }
  }

  return results.sort((a, b) => b.score - a.score).slice(0, 12);
}

export function pearsonCorrelation(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return 0;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  let sumYY = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i];
    const y = ys[i];
    sumX += x;
    sumY += y;
    sumXY += x * y;
    sumXX += x * x;
    sumYY += y * y;
  }
  const numerator = n * sumXY - sumX * sumY;
  const denominator = Math.sqrt((n * sumXX - sumX * sumX) * (n * sumYY - sumY * sumY));
  return denominator === 0 ? 0 : numerator / denominator;
}

export function rank(values: number[]): number[] {
  const ordered = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const ranks = new Array(values.length);
  let start = 0;
  while (start < ordered.length) {
    let end = start;
    while (end < ordered.length && ordered[end].value === ordered[start].value) end++;
    const avg = (start + end - 1) / 2 + 1;
    for (let i = start; i < end; i++) {
      ranks[ordered[i].index] = avg;
    }
    start = end;
  }
  return ranks;
}

export function trendFromSeries(series: number[]): { slope: number; normalizedSlope: number; changePct: number } {
  if (series.length < 2) return { slope: 0, normalizedSlope: 0, changePct: 0 };
  const slope = linearSlope(series);
  const mean = series.reduce((sum, value) => sum + value, 0) / series.length;
  const normalizedSlope = mean === 0 ? 0 : (slope * series.length) / Math.abs(mean);
  const start = average(series.slice(0, Math.max(1, Math.floor(series.length / 3))));
  const end = average(series.slice(-Math.max(1, Math.floor(series.length / 3))));
  const changePct = start === 0 ? 0 : ((end - start) / Math.abs(start)) * 100;
  return { slope: round(slope), normalizedSlope: round(normalizedSlope), changePct: round(changePct) };
}

export function groupNumericByCategory(dataset: Record<string, any>[], categoryCol: string, metricCol: string, limit = 12) {
  const groups = new Map<string, { sum: number; count: number }>();
  streamChunks(dataset, recommendChunkSize(dataset.length), (chunk) => {
    for (const row of chunk) {
      const category = normalizeString(row[categoryCol]) || "Unknown";
      const metric = toNumeric(row[metricCol]);
      if (metric === null) continue;
      const current = groups.get(category) ?? { sum: 0, count: 0 };
      current.sum += metric;
      current.count += 1;
      groups.set(category, current);
    }
  });
  return Array.from(groups.entries())
    .map(([key, value]) => ({ key, sum: round(value.sum), count: value.count, avg: round(value.sum / value.count) }))
    .sort((a, b) => b.sum - a.sum)
    .slice(0, limit);
}

export function buildTimeSeries(dataset: Record<string, any>[], dateCol: string, metricCol: string, maxPoints = 120): { key: string; value: number; count: number }[] {
  const buckets = new Map<string, { sum: number; count: number }>();
  const sampled = dataset.length > 200_000 ? reservoirSample(dataset, 50_000) : dataset;
  const timestamps = sampled
    .map((row) => toTimestamp(row[dateCol]))
    .filter((value): value is number => value !== null)
    .sort((a, b) => a - b);
  if (timestamps.length === 0) return [];
  const spanDays = (timestamps[timestamps.length - 1] - timestamps[0]) / 86400000;
  const grain = chooseTimeGrain(spanDays, sampled.length, maxPoints);

  for (const row of sampled) {
    const timestamp = toTimestamp(row[dateCol]);
    const metric = toNumeric(row[metricCol]);
    if (timestamp === null || metric === null) continue;
    const key = bucketDate(timestamp, grain);
    const current = buckets.get(key) ?? { sum: 0, count: 0 };
    current.sum += metric;
    current.count += 1;
    buckets.set(key, current);
  }

  return Array.from(buckets.entries())
    .map(([key, value]) => ({ key, value: round(value.sum / value.count), count: value.count }))
    .sort((a, b) => a.key.localeCompare(b.key))
    .slice(-maxPoints);
}

function chooseTimeGrain(spanDays: number, rowCount: number, maxPoints: number): "day" | "week" | "month" | "quarter" | "year" {
  if (spanDays > maxPoints * 90 || rowCount > 500_000) return "year";
  if (spanDays > maxPoints * 30 || rowCount > 100_000) return "quarter";
  if (spanDays > maxPoints * 7 || rowCount > 25_000) return "month";
  if (spanDays > maxPoints) return "week";
  return "day";
}

function bucketDate(timestamp: number, grain: "day" | "week" | "month" | "quarter" | "year"): string {
  const date = new Date(timestamp);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  if (grain === "year") return `${year}`;
  if (grain === "quarter") return `${year}-Q${Math.floor((month - 1) / 3) + 1}`;
  if (grain === "month") return `${year}-${String(month).padStart(2, "0")}`;
  if (grain === "week") {
    const start = new Date(Date.UTC(year, 0, 1));
    const diffDays = Math.floor((timestamp - start.getTime()) / 86400000);
    return `${year}-W${String(Math.floor(diffDays / 7) + 1).padStart(2, "0")}`;
  }
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const index = (sorted.length - 1) * q;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return round(sorted[lower]);
  const weight = index - lower;
  return round(sorted[lower] * (1 - weight) + sorted[upper] * weight);
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function linearSlope(values: number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumX2 = 0;
  for (let i = 0; i < n; i++) {
    sumX += i;
    sumY += values[i];
    sumXY += i * values[i];
    sumX2 += i * i;
  }
  const denominator = n * sumX2 - sumX * sumX;
  return denominator === 0 ? 0 : (n * sumXY - sumX * sumY) / denominator;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
