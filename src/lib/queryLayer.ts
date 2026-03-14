/**
 * Adaptive Query and Aggregation Layer
 *
 * Provides cached, scale-aware aggregation helpers for chat, analytics, and
 * interactive dashboard queries.
 */

import {
  normalizeString,
  recommendChunkSize,
  reservoirSample,
  streamChunks,
  toNumeric,
} from "./scalableAnalytics";

export type QueryDatasetMode = "full" | "optimized" | "sampled" | "aggregated";
export type QueryPurpose = "analysis" | "visualization" | "summary" | "filter";
export type AggregationOperation = "sum" | "avg" | "count" | "min" | "max" | "median" | "percentile";

export interface QueryOptions {
  purpose?: QueryPurpose;
  aggregation?: AggregationOperation;
  limit?: number;
  percentile?: number;
  percentiles?: number[];
  sortBy?: "sum" | "avg" | "count" | "min" | "max" | "median";
  descending?: boolean;
  useIndex?: boolean;
}

export interface GroupByResult {
  key: string;
  sum: number;
  count: number;
  avg: number;
  min: number;
  max: number;
  median: number;
  percentiles: Record<string, number>;
  queryMode?: QueryDatasetMode;
  approximate?: boolean;
  sampleSize?: number;
}

export interface ColumnAgg {
  sum: number;
  avg: number;
  min: number;
  max: number;
  count: number;
  median: number;
  percentiles: Record<string, number>;
  queryMode?: QueryDatasetMode;
  approximate?: boolean;
  sampleSize?: number;
}

export interface ColumnIndex {
  column: string;
  groups: Map<string, number[]>;
  cardinality: number;
  builtFromRows: number;
}

interface CacheEntry<T> {
  value: T;
  timestamp: number;
}

interface DatasetState {
  dataset: Record<string, any>[];
  rowCount: number;
  mode: QueryDatasetMode;
  chunkSize: number;
  visualizationRows: Record<string, any>[];
  summaryRows: Record<string, any>[];
  queryCache: Map<string, CacheEntry<any>>;
  indexCache: Map<string, ColumnIndex>;
  columnTouches: Map<string, number>;
}

const SMALL_DATASET_LIMIT = 10_000;
const MEDIUM_DATASET_LIMIT = 100_000;
const LARGE_DATASET_LIMIT = 1_000_000;
const VISUALIZATION_SAMPLE_SIZE = 6_000;
const SUMMARY_SAMPLE_SIZE = 24_000;
const INDEX_TOUCH_THRESHOLD = 2;
const INDEX_MAX_CARDINALITY = 5_000;
const INDEX_CARDINALITY_RATIO = 0.35;
const CACHE_TTL_MS = 60_000;

const datasetStates = new WeakMap<Record<string, any>[], DatasetState>();
const datasetRegistry = new Set<DatasetState>();
const filterResultCache = new WeakMap<Record<string, any>[], Map<string, Record<string, any>[]>>();

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function percentileFromSorted(sorted: number[], percentile: number): number {
  if (sorted.length === 0) return 0;
  if (percentile <= 0) return round(sorted[0]);
  if (percentile >= 100) return round(sorted[sorted.length - 1]);
  const index = ((sorted.length - 1) * percentile) / 100;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return round(sorted[lower]);
  const weight = index - lower;
  return round(sorted[lower] * (1 - weight) + sorted[upper] * weight);
}

function summarizeValues(values: number[], requestedPercentiles: number[] = [10, 25, 50, 75, 90, 95]): ColumnAgg {
  if (values.length === 0) {
    return {
      sum: 0,
      avg: 0,
      min: 0,
      max: 0,
      count: 0,
      median: 0,
      percentiles: {},
    };
  }

  const sorted = [...values].sort((a, b) => a - b);
  const sum = values.reduce((total, value) => total + value, 0);
  const percentiles: Record<string, number> = {};
  for (const pct of requestedPercentiles) {
    percentiles[`p${pct}`] = percentileFromSorted(sorted, pct);
  }

  return {
    sum: round(sum),
    avg: round(sum / values.length),
    min: round(sorted[0]),
    max: round(sorted[sorted.length - 1]),
    count: values.length,
    median: percentiles.p50 ?? percentileFromSorted(sorted, 50),
    percentiles,
  };
}

function classifyQueryMode(rowCount: number): QueryDatasetMode {
  if (rowCount < SMALL_DATASET_LIMIT) return "full";
  if (rowCount <= MEDIUM_DATASET_LIMIT) return "optimized";
  if (rowCount <= LARGE_DATASET_LIMIT) return "sampled";
  return "aggregated";
}

function cacheGet<T>(state: DatasetState, key: string): T | null {
  const entry = state.queryCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    state.queryCache.delete(key);
    return null;
  }
  return entry.value as T;
}

function cacheSet<T>(state: DatasetState, key: string, value: T): T {
  state.queryCache.set(key, { value, timestamp: Date.now() });
  return value;
}

function getDatasetState(dataset: Record<string, any>[]): DatasetState {
  const existing = datasetStates.get(dataset);
  if (existing) return existing;

  const rowCount = dataset.length;
  const mode = classifyQueryMode(rowCount);
  const visualizationRows =
    rowCount > MEDIUM_DATASET_LIMIT
      ? reservoirSample(dataset, Math.min(VISUALIZATION_SAMPLE_SIZE, rowCount))
      : dataset;
  const summaryRows =
    rowCount > LARGE_DATASET_LIMIT
      ? reservoirSample(dataset, Math.min(SUMMARY_SAMPLE_SIZE, rowCount))
      : rowCount > MEDIUM_DATASET_LIMIT
        ? reservoirSample(dataset, Math.min(SUMMARY_SAMPLE_SIZE, rowCount))
        : dataset;

  const state: DatasetState = {
    dataset,
    rowCount,
    mode,
    chunkSize: recommendChunkSize(Math.max(1, rowCount)),
    visualizationRows,
    summaryRows,
    queryCache: new Map(),
    indexCache: new Map(),
    columnTouches: new Map(),
  };

  datasetStates.set(dataset, state);
  datasetRegistry.add(state);
  return state;
}

function touchColumn(state: DatasetState, column: string): number {
  const next = (state.columnTouches.get(column) ?? 0) + 1;
  state.columnTouches.set(column, next);
  return next;
}

function selectRowsForQuery(state: DatasetState, purpose: QueryPurpose): Record<string, any>[] {
  if (state.mode === "aggregated") {
    return state.summaryRows;
  }
  if (state.mode === "sampled" && purpose === "visualization") {
    return state.visualizationRows;
  }
  if (state.mode === "sampled" && purpose === "summary") {
    return state.summaryRows;
  }
  return state.dataset;
}

function shouldIndexColumn(rows: Record<string, any>[], column: string, touches: number): boolean {
  if (rows.length < SMALL_DATASET_LIMIT) return false;
  if (touches < INDEX_TOUCH_THRESHOLD) return false;

  const sample = rows.length > 20_000 ? reservoirSample(rows, 8_000) : rows;
  const values = new Set<string>();
  for (const row of sample) {
    values.add(normalizeString(row[column]) || "Unknown");
    if (values.size > INDEX_MAX_CARDINALITY) return false;
  }

  return values.size > 1 && values.size <= INDEX_MAX_CARDINALITY && values.size / Math.max(1, sample.length) <= INDEX_CARDINALITY_RATIO;
}

export function createColumnIndex(dataset: Record<string, any>[], column: string): ColumnIndex | null {
  const state = getDatasetState(dataset);
  const cached = state.indexCache.get(column);
  if (cached) return cached;

  const touches = touchColumn(state, column);
  if (!shouldIndexColumn(state.dataset, column, touches)) return null;

  const groups = new Map<string, number[]>();
  for (let index = 0; index < state.dataset.length; index++) {
    const key = normalizeString(state.dataset[index]?.[column]) || "Unknown";
    const bucket = groups.get(key);
    if (bucket) bucket.push(index);
    else groups.set(key, [index]);
  }

  const result: ColumnIndex = {
    column,
    groups,
    cardinality: groups.size,
    builtFromRows: state.dataset.length,
  };
  state.indexCache.set(column, result);
  return result;
}

function getColumnIndex(dataset: Record<string, any>[], column: string, useIndex = true): ColumnIndex | null {
  if (!useIndex) return null;
  const state = getDatasetState(dataset);
  const existing = state.indexCache.get(column);
  if (existing) return existing;
  return createColumnIndex(dataset, column);
}

function buildGroupStats(rows: Record<string, any>[], groupCol: string, valueCol: string, percentiles: number[], state: DatasetState, useIndex: boolean, aggregation: AggregationOperation): GroupByResult[] {
  const index = rows === state.dataset ? getColumnIndex(state.dataset, groupCol, useIndex) : null;
  const groups = new Map<string, number[]>();

  const consumeRow = (row: Record<string, any>) => {
    const key = normalizeString(row[groupCol]) || "Unknown";
    const metric = aggregation === "count" ? 1 : toNumeric(row[valueCol]);
    if (metric === null) return;
    const bucket = groups.get(key);
    if (bucket) bucket.push(metric);
    else groups.set(key, [metric]);
  };

  if (index && rows === state.dataset) {
    for (const [key, rowIndexes] of index.groups.entries()) {
      const values: number[] = [];
      for (const rowIndex of rowIndexes) {
        const metric = aggregation === "count" ? 1 : toNumeric(state.dataset[rowIndex]?.[valueCol]);
        if (metric !== null) values.push(metric);
      }
      if (values.length > 0) groups.set(key, values);
    }
  } else if (state.mode === "optimized") {
    streamChunks(rows, state.chunkSize, (chunk) => {
      for (const row of chunk) consumeRow(row);
    });
  } else {
    for (const row of rows) consumeRow(row);
  }

  return Array.from(groups.entries()).map(([key, values]) => {
    const stats = summarizeValues(values, percentiles);
    return {
      key,
      sum: stats.sum,
      count: stats.count,
      avg: stats.avg,
      min: stats.min,
      max: stats.max,
      median: stats.median,
      percentiles: stats.percentiles,
      queryMode: state.mode,
      approximate: rows !== state.dataset,
      sampleSize: rows.length,
    };
  });
}

function sortGroups(results: GroupByResult[], options: QueryOptions): GroupByResult[] {
  const sortBy = options.sortBy ?? (options.aggregation === "count" ? "count" : options.aggregation === "avg" ? "avg" : "sum");
  const descending = options.descending ?? true;
  const sorted = [...results].sort((a, b) => {
    const delta = (a[sortBy] ?? 0) - (b[sortBy] ?? 0);
    return descending ? -delta : delta;
  });
  return typeof options.limit === "number" ? sorted.slice(0, options.limit) : sorted;
}

export function groupBy(
  dataset: Record<string, any>[],
  groupCol: string,
  valueCol: string,
  options: QueryOptions = {}
): GroupByResult[] {
  const state = getDatasetState(dataset);
  const purpose = options.purpose ?? "analysis";
  const percentiles = Array.from(new Set([10, 25, 50, 75, 90, ...(options.percentiles ?? []), options.percentile ?? 0].filter((value) => value > 0 && value < 100))).sort((a, b) => a - b);
  const cacheKey = JSON.stringify({
    type: "groupBy",
    groupCol,
    valueCol,
    purpose,
    limit: options.limit ?? null,
    aggregation: options.aggregation ?? "sum",
    percentile: options.percentile ?? null,
    percentiles,
    sortBy: options.sortBy ?? null,
    descending: options.descending ?? true,
    useIndex: options.useIndex ?? true,
  });
  const cached = cacheGet<GroupByResult[]>(state, cacheKey);
  if (cached) return cached;

  const rows = selectRowsForQuery(state, purpose);
  const results = buildGroupStats(rows, groupCol, valueCol, percentiles, state, options.useIndex ?? true, options.aggregation ?? "sum");
  return cacheSet(state, cacheKey, sortGroups(results, options));
}

export function percentile(
  dataset: Record<string, any>[],
  column: string,
  percentileValue: number,
  options: QueryOptions = {}
): number {
  return columnAggregate(dataset, column, { ...options, percentile: percentileValue }).percentiles[`p${percentileValue}`] ?? 0;
}

export function columnAggregate(
  dataset: Record<string, any>[],
  col: string,
  options: QueryOptions = {}
): ColumnAgg {
  const state = getDatasetState(dataset);
  const purpose = options.purpose ?? "analysis";
  const percentiles = Array.from(new Set([10, 25, 50, 75, 90, options.percentile ?? 0, ...(options.percentiles ?? [])].filter((value) => value > 0 && value < 100))).sort((a, b) => a - b);
  const cacheKey = JSON.stringify({
    type: "columnAggregate",
    col,
    purpose,
    percentile: options.percentile ?? null,
    percentiles,
  });
  const cached = cacheGet<ColumnAgg>(state, cacheKey);
  if (cached) return cached;

  const rows = selectRowsForQuery(state, purpose);
  const values: number[] = [];
  if (state.mode === "optimized" && rows === state.dataset) {
    streamChunks(rows, state.chunkSize, (chunk) => {
      for (const row of chunk) {
        const value = toNumeric(row[col]);
        if (value !== null) values.push(value);
      }
    });
  } else {
    for (const row of rows) {
      const value = toNumeric(row[col]);
      if (value !== null) values.push(value);
    }
  }

  const result = summarizeValues(values, percentiles);
  result.queryMode = state.mode;
  result.approximate = rows !== state.dataset;
  result.sampleSize = rows.length;
  return cacheSet(state, cacheKey, result);
}

export function sumValues(dataset: Record<string, any>[], col: string, options: QueryOptions = {}): number {
  return columnAggregate(dataset, col, options).sum;
}

export function averageValues(dataset: Record<string, any>[], col: string, options: QueryOptions = {}): number {
  return columnAggregate(dataset, col, options).avg;
}

export function countValues(dataset: Record<string, any>[], col: string, options: QueryOptions = {}): number {
  return columnAggregate(dataset, col, options).count;
}

export function minMaxValues(dataset: Record<string, any>[], col: string, options: QueryOptions = {}): { min: number; max: number } {
  const agg = columnAggregate(dataset, col, options);
  return { min: agg.min, max: agg.max };
}

export function getDatasetQueryMode(dataset: Record<string, any>[]): QueryDatasetMode {
  return getDatasetState(dataset).mode;
}

export function filterByColumnValues(
  dataset: Record<string, any>[],
  column: string,
  values: string[]
): Record<string, any>[] {
  if (values.length === 0) return dataset;
  const state = getDatasetState(dataset);
  const filterKey = JSON.stringify({ type: "valueFilter", column, values: [...values].sort() });
  return getCachedFilter(dataset, filterKey, () => {
    const index = getColumnIndex(dataset, column, true);
    if (!index) {
      return dataset.filter((row) => values.includes(String(row[column] ?? "")));
    }

    const matchedIndexes = new Set<number>();
    for (const value of values) {
      const rows = index.groups.get(normalizeString(value) || "Unknown") ?? [];
      for (const rowIndex of rows) matchedIndexes.add(rowIndex);
    }
    return Array.from(matchedIndexes)
      .sort((a, b) => a - b)
      .map((rowIndex) => state.dataset[rowIndex]);
  });
}

export function clearQueryCache(): void {
  for (const state of datasetRegistry) {
    state.queryCache.clear();
    state.indexCache.clear();
    state.columnTouches.clear();
  }
}

export function getCachedFilter(
  dataset: Record<string, any>[],
  filterKey: string,
  filterFn: () => Record<string, any>[]
): Record<string, any>[] {
  let map = filterResultCache.get(dataset);
  if (!map) {
    map = new Map();
    filterResultCache.set(dataset, map);
  }

  if (map.has(filterKey)) return map.get(filterKey)!;

  const result = filterFn();
  map.set(filterKey, result);
  return result;
}


