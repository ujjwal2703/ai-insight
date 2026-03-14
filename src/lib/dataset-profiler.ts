/**
 * Advanced Scalable Dataset Profiler
 *
 * Produces a structured, scale-aware profile object with rich column-level and
 * dataset-level statistics that the rest of the analytics stack can reuse.
 */

import {
  buildValueSample,
  computeNumericRelationships,
  createSamplingMetadata,
  getCachedProfile,
  inferColumnType,
  normalizeString,
  reservoirSample,
  summarizeCategories,
  summarizeDates,
  summarizeNumeric,
  toNumeric,
  toTimestamp,
  type ColumnType,
  type DateSummary,
  type DatasetScale,
  type NumericSummary,
  type ProcessingMode,
  type RelationshipSummary,
} from "./scalableAnalytics";
import { buildSemanticSchema, type SemanticSchemaMap } from "./semanticSchema";

export interface DistributionProfile {
  shape: "constant" | "uniform" | "normal_like" | "right_skewed" | "left_skewed" | "heavy_tailed" | "categorical" | "temporal" | "textual" | "binary";
  dominant_share?: number;
  entropy?: number;
  spread_ratio?: number;
}

export interface OutlierSummary {
  count: number;
  percentage: number;
  lower_bound?: number;
  upper_bound?: number;
  sample_values: number[];
}

export interface ColumnStats {
  type: ColumnType;
  unique_values: number;
  missing_values: number;
  missing_percentage: number;
  cardinality_ratio: number;
  sample_values: (string | number | null)[];
  mean?: number;
  variance?: number;
  std_dev?: number;
  min?: number;
  max?: number;
  median?: number;
  p10?: number;
  p25?: number;
  p75?: number;
  p90?: number;
  sum?: number;
  zero_count?: number;
  negative_count?: number;
  skewness?: number;
  kurtosis?: number;
  entropy?: number;
  top_values?: { value: string; count: number }[];
  date_range?: DateSummary;
  correlation?: Record<string, number>;
  distribution?: DistributionProfile;
  outliers?: OutlierSummary;
  recommended_encoding?: "binary" | "ordinal" | "one_hot" | "frequency" | "target" | "hashing" | "tfidf" | "embedding" | "cyclical" | "none";
}

export interface FeatureImportanceItem {
  column: string;
  score: number;
  reasons: string[];
}

export interface HierarchyRelationship {
  parent: string;
  child: string;
  confidence: number;
  type: "categorical_hierarchy" | "datetime_hierarchy";
}

export interface EncodingSuggestion {
  column: string;
  strategy: "binary" | "ordinal" | "one_hot" | "frequency" | "target" | "hashing" | "tfidf" | "embedding" | "cyclical" | "none";
  reason: string;
}

export interface CorrelationMatrix {
  columns: string[];
  matrix: number[][];
}

export interface TimeSeriesProfile {
  detected: boolean;
  primary_date_column?: string;
  granularity?: DateSummary["granularity"];
  span_days?: number;
  candidate_metrics: string[];
}

export interface DatasetSummary {
  row_count: number;
  column_count: number;
  dataset_scale: DatasetScale;
  processing_mode: ProcessingMode;
  sample_row_count: number;
  chunk_size: number;
  dataset_size_classification: string;
}

export interface DatasetProfile {
  row_count: number;
  column_count: number;
  numeric_columns: string[];
  categorical_columns: string[];
  date_columns: string[];
  boolean_columns: string[];
  text_columns: string[];
  column_stats: Record<string, ColumnStats>;
  relationships: RelationshipSummary[];
  correlation_matrix: CorrelationMatrix;
  feature_importance: FeatureImportanceItem[];
  hierarchical_relationships: HierarchyRelationship[];
  categorical_encoding_suggestions: EncodingSuggestion[];
  time_series: TimeSeriesProfile;
  dataset_summary: DatasetSummary;
  dataset_scale: DatasetScale;
  processing_mode: ProcessingMode;
  sample_row_count: number;
  chunk_size: number;
  semantic_schema: SemanticSchemaMap;
}

function emptyCorrelationMap(columns: string[]): Record<string, Record<string, number>> {
  const map: Record<string, Record<string, number>> = {};
  for (const column of columns) {
    map[column] = {};
  }
  return map;
}

export function profileDataset(headers: string[], rows: string[][]): DatasetProfile {
  return getCachedProfile(rows, () => {
    const rowCount = rows.length;
    const meta = createSamplingMetadata(rowCount);
    const columnStats: Record<string, ColumnStats> = {};
    const buckets: Record<ColumnType, string[]> = {
      numeric: [],
      categorical: [],
      date: [],
      boolean: [],
      text: [],
    };

    for (let index = 0; index < headers.length; index++) {
      const name = headers[index];
      const values = rows.map((row) => row[index] ?? "");
      const nonEmpty = values.filter((value) => normalizeString(value) !== "");
      const missingValues = rowCount - nonEmpty.length;
      const missingPercentage = rowCount === 0 ? 0 : Math.round((missingValues / rowCount) * 10000) / 100;
      const type = inferColumnType(name, values, rowCount);
      const valueSample = buildValueSample(values, rowCount);
      const lowerUnique = new Set(nonEmpty.map((value) => normalizeString(value).toLowerCase())).size;
      const cardinalityRatio = nonEmpty.length === 0 ? 0 : round(lowerUnique / nonEmpty.length);

      const stats: ColumnStats = {
        type,
        unique_values: lowerUnique,
        missing_values: missingValues,
        missing_percentage: missingPercentage,
        cardinality_ratio: cardinalityRatio,
        sample_values: valueSample.slice(0, 5),
      };

      if (type === "numeric") {
        const numericValues = valueSample.map((value) => toNumeric(value)).filter((value): value is number => value !== null);
        const summary = summarizeNumeric(numericValues);
        if (summary) {
          applyNumericSummary(stats, summary);
          stats.sample_values = numericValues.slice(0, 5);
          stats.outliers = detectNumericOutliers(numericValues);
          stats.distribution = describeNumericDistribution(summary, stats.outliers);
        }
      } else if (type === "categorical" || type === "boolean") {
        const categorySummary = summarizeCategories(valueSample);
        stats.top_values = categorySummary.topValues;
        stats.entropy = categorySummary.entropy;
        stats.unique_values = Math.max(stats.unique_values, categorySummary.approxUnique);
        stats.sample_values = categorySummary.topValues.slice(0, 5).map((entry) => entry.value);
        stats.distribution = {
          shape: type === "boolean" ? "binary" : "categorical",
          dominant_share: categorySummary.topValues[0]?.count
            ? round(categorySummary.topValues[0].count / Math.max(1, valueSample.length))
            : 0,
          entropy: categorySummary.entropy,
        };
      } else if (type === "date") {
        const dateSummary = summarizeDates(valueSample);
        stats.date_range = dateSummary;
        stats.distribution = { shape: "temporal" };
        if (dateSummary.min) stats.min = Date.parse(dateSummary.min);
        if (dateSummary.max) stats.max = Date.parse(dateSummary.max);
      } else {
        stats.distribution = { shape: "textual" };
      }

      stats.recommended_encoding = recommendEncoding(type, stats);
      columnStats[name] = stats;
      buckets[type].push(name);
    }

    const relationshipRows = reservoirSample(rows, Math.min(rowCount, Math.max(512, meta.sampleSize)));
    const relationshipDataset = relationshipRows.map((row) => {
      const record: Record<string, any> = {};
      headers.forEach((header, index) => {
        record[header] = row[index] ?? null;
      });
      return record;
    });

    const relationships = computeNumericRelationships(relationshipDataset, buckets.numeric, buckets.date);
    const correlationMap = emptyCorrelationMap(buckets.numeric);
    for (const relationship of relationships) {
      if (relationship.type !== "numeric_numeric") continue;
      correlationMap[relationship.columnA][relationship.columnB] = relationship.pearson;
      correlationMap[relationship.columnB][relationship.columnA] = relationship.pearson;
    }
    for (const column of buckets.numeric) {
      columnStats[column].correlation = correlationMap[column];
    }

    const profile: DatasetProfile = {
      row_count: rowCount,
      column_count: headers.length,
      numeric_columns: buckets.numeric,
      categorical_columns: buckets.categorical,
      date_columns: buckets.date,
      boolean_columns: buckets.boolean,
      text_columns: buckets.text,
      column_stats: columnStats,
      relationships,
      correlation_matrix: buildCorrelationMatrix(buckets.numeric, correlationMap),
      feature_importance: [],
      hierarchical_relationships: buildHierarchies(headers, rows, buckets),
      categorical_encoding_suggestions: [],
      time_series: buildTimeSeriesProfile(buckets.date, buckets.numeric, columnStats),
      dataset_summary: {
        row_count: rowCount,
        column_count: headers.length,
        dataset_scale: meta.scale,
        processing_mode: meta.processingMode,
        sample_row_count: meta.sampleSize,
        chunk_size: meta.chunkSize,
        dataset_size_classification: describeDatasetSize(meta.scale, rowCount),
      },
      dataset_scale: meta.scale,
      processing_mode: meta.processingMode,
      sample_row_count: meta.sampleSize,
      chunk_size: meta.chunkSize,
      semantic_schema: {} as SemanticSchemaMap,
    };

    profile.feature_importance = buildFeatureImportance(profile);
    profile.categorical_encoding_suggestions = buildEncodingSuggestions(profile);
    profile.semantic_schema = buildSemanticSchema(profile);

    return profile;
  });
}

function applyNumericSummary(target: ColumnStats, summary: NumericSummary): void {
  target.mean = summary.mean;
  target.variance = summary.variance;
  target.std_dev = summary.stdDev;
  target.min = summary.min;
  target.max = summary.max;
  target.median = summary.median;
  target.p10 = summary.p10;
  target.p25 = summary.p25;
  target.p75 = summary.p75;
  target.p90 = summary.p90;
  target.sum = summary.sum;
  target.zero_count = summary.zeroCount;
  target.negative_count = summary.negativeCount;
  target.skewness = summary.skewness;
  target.kurtosis = summary.kurtosis;
}

function detectNumericOutliers(values: number[]): OutlierSummary {
  if (values.length < 8) {
    return { count: 0, percentage: 0, sample_values: [] };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const q1 = quantile(sorted, 0.25);
  const q3 = quantile(sorted, 0.75);
  const iqr = q3 - q1;
  const lower = q1 - 1.5 * iqr;
  const upper = q3 + 1.5 * iqr;
  const outliers = values.filter((value) => value < lower || value > upper);
  return {
    count: outliers.length,
    percentage: round(outliers.length / values.length),
    lower_bound: round(lower),
    upper_bound: round(upper),
    sample_values: outliers.slice(0, 5).map((value) => round(value)),
  };
}

function describeNumericDistribution(summary: NumericSummary, outliers: OutlierSummary): DistributionProfile {
  if (summary.min === summary.max) return { shape: "constant" };
  if (Math.abs(summary.skewness) < 0.5 && Math.abs(summary.kurtosis) < 1) {
    return {
      shape: "normal_like",
      spread_ratio: round((summary.p90 - summary.p10) / (Math.abs(summary.mean) || 1)),
    };
  }
  if (Math.abs(summary.kurtosis) > 2 || outliers.percentage > 0.08) {
    return {
      shape: "heavy_tailed",
      spread_ratio: round((summary.p90 - summary.p10) / (Math.abs(summary.mean) || 1)),
    };
  }
  if (summary.skewness > 0.5) {
    return {
      shape: "right_skewed",
      spread_ratio: round((summary.p90 - summary.p10) / (Math.abs(summary.mean) || 1)),
    };
  }
  if (summary.skewness < -0.5) {
    return {
      shape: "left_skewed",
      spread_ratio: round((summary.p90 - summary.p10) / (Math.abs(summary.mean) || 1)),
    };
  }
  return {
    shape: "uniform",
    spread_ratio: round((summary.max - summary.min) / (Math.abs(summary.mean) || 1)),
  };
}

function buildCorrelationMatrix(columns: string[], map: Record<string, Record<string, number>>): CorrelationMatrix {
  return {
    columns,
    matrix: columns.map((rowColumn) =>
      columns.map((column) => {
        if (rowColumn === column) return 1;
        return round(map[rowColumn]?.[column] ?? 0);
      })
    ),
  };
}

function buildFeatureImportance(profile: DatasetProfile): FeatureImportanceItem[] {
  const items: FeatureImportanceItem[] = [];
  for (const [column, stats] of Object.entries(profile.column_stats)) {
    const reasons: string[] = [];
    let score = 0;

    if (stats.type === "numeric") {
      score += 3;
      reasons.push("numeric feature");
      if ((stats.std_dev ?? 0) > 0) {
        score += Math.min(Math.abs((stats.std_dev ?? 0) / ((stats.mean ?? 0) || 1)) * 2, 3);
        reasons.push("high variance");
      }
      const maxCorrelation = stats.correlation ? Math.max(...Object.values(stats.correlation).map(Math.abs), 0) : 0;
      if (maxCorrelation > 0.45) {
        score += maxCorrelation * 2;
        reasons.push("connected to other numeric features");
      }
      if ((stats.outliers?.count ?? 0) > 0) {
        score += 0.8;
        reasons.push("contains informative extremes");
      }
    } else if (stats.type === "categorical") {
      score += 2;
      reasons.push("segmenting feature");
      if (stats.unique_values >= 2 && stats.unique_values <= 20) {
        score += 1.5;
        reasons.push("usable category granularity");
      }
      if ((stats.entropy ?? 0) > 1) {
        score += 0.8;
        reasons.push("balanced category mix");
      }
    } else if (stats.type === "date") {
      score += 2.5;
      reasons.push("time index candidate");
      if ((stats.date_range?.spanDays ?? 0) > 30) {
        score += 1;
        reasons.push("long enough time span");
      }
    } else if (stats.type === "boolean") {
      score += 1.5;
      reasons.push("binary flag");
    }

    if (stats.missing_percentage < 10) {
      score += 1;
      reasons.push("low missingness");
    } else if (stats.missing_percentage > 40) {
      score -= 1;
    }

    items.push({ column, score: round(score), reasons });
  }

  return items.sort((a, b) => b.score - a.score).slice(0, Math.min(12, items.length));
}

function buildTimeSeriesProfile(dateColumns: string[], numericColumns: string[], columnStats: Record<string, ColumnStats>): TimeSeriesProfile {
  if (dateColumns.length === 0 || numericColumns.length === 0) {
    return { detected: false, candidate_metrics: [] };
  }

  const primaryDateColumn = [...dateColumns].sort((a, b) => (columnStats[b].date_range?.spanDays ?? 0) - (columnStats[a].date_range?.spanDays ?? 0))[0];
  return {
    detected: true,
    primary_date_column: primaryDateColumn,
    granularity: columnStats[primaryDateColumn].date_range?.granularity,
    span_days: columnStats[primaryDateColumn].date_range?.spanDays,
    candidate_metrics: numericColumns.slice(0, 8),
  };
}

function buildHierarchies(headers: string[], rows: string[][], buckets: Record<ColumnType, string[]>): HierarchyRelationship[] {
  const results: HierarchyRelationship[] = [];
  const categoricalColumns = buckets.categorical;
  const sampledRows = reservoirSample(rows, Math.min(rows.length, 4096));

  for (let i = 0; i < categoricalColumns.length; i++) {
    for (let j = 0; j < categoricalColumns.length; j++) {
      if (i === j) continue;
      const parent = categoricalColumns[i];
      const child = categoricalColumns[j];
      const parentIndex = headers.indexOf(parent);
      const childIndex = headers.indexOf(child);
      if (parentIndex === -1 || childIndex === -1) continue;
      const childToParent = new Map<string, Set<string>>();
      const parentToChild = new Map<string, Set<string>>();

      for (const row of sampledRows) {
        const parentValue = normalizeString(row[parentIndex]);
        const childValue = normalizeString(row[childIndex]);
        if (!parentValue || !childValue) continue;
        if (!childToParent.has(childValue)) childToParent.set(childValue, new Set());
        if (!parentToChild.has(parentValue)) parentToChild.set(parentValue, new Set());
        childToParent.get(childValue)!.add(parentValue);
        parentToChild.get(parentValue)!.add(childValue);
      }

      if (childToParent.size < 3 || parentToChild.size < 2) continue;
      const pureChildren = Array.from(childToParent.values()).filter((set) => set.size === 1).length;
      const branchingParents = Array.from(parentToChild.values()).filter((set) => set.size > 1).length;
      const confidence = pureChildren / childToParent.size;
      if (confidence >= 0.9 && branchingParents >= 2) {
        results.push({
          parent,
          child,
          confidence: round(confidence),
          type: "categorical_hierarchy",
        });
      }
    }
  }

  if (buckets.date.length > 0) {
    for (const dateColumn of buckets.date) {
      results.push({
        parent: `${dateColumn}:year`,
        child: `${dateColumn}:month`,
        confidence: 1,
        type: "datetime_hierarchy",
      });
    }
  }

  return dedupeHierarchies(results).slice(0, 12);
}

function dedupeHierarchies(items: HierarchyRelationship[]): HierarchyRelationship[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = `${item.parent}->${item.child}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function buildEncodingSuggestions(profile: DatasetProfile): EncodingSuggestion[] {
  const suggestions: EncodingSuggestion[] = [];
  for (const [column, stats] of Object.entries(profile.column_stats)) {
    const strategy = recommendEncoding(stats.type, stats);
    if (strategy === "none") continue;
    suggestions.push({
      column,
      strategy,
      reason: encodingReason(strategy, stats),
    });
  }
  return suggestions;
}

function recommendEncoding(type: ColumnType, stats: Pick<ColumnStats, "unique_values" | "entropy" | "distribution" | "date_range">): EncodingSuggestion["strategy"] {
  if (type === "boolean") return "binary";
  if (type === "date") return "cyclical";
  if (type === "text") return "embedding";
  if (type !== "categorical") return "none";
  if (stats.unique_values <= 2) return "binary";
  if (stats.unique_values <= 12) return "one_hot";
  if (stats.unique_values <= 40) return "frequency";
  return "hashing";
}

function encodingReason(strategy: EncodingSuggestion["strategy"], stats: Pick<ColumnStats, "unique_values" | "entropy">): string {
  switch (strategy) {
    case "binary": return "Low-cardinality binary-style feature.";
    case "one_hot": return `Manageable cardinality (${stats.unique_values} unique values) makes one-hot encoding practical.`;
    case "frequency": return `Moderate cardinality (${stats.unique_values} unique values) is better handled with compact frequency-style encoding.`;
    case "hashing": return `High cardinality (${stats.unique_values} unique values) suggests hashing to avoid feature explosion.`;
    case "embedding": return "Free-form text is better represented with semantic embeddings or TF-IDF style vectors.";
    case "cyclical": return "Datetime values benefit from derived cyclical features such as month, weekday, or hour.";
    case "ordinal": return "Ordinal semantics are implied by the category ordering.";
    case "target": return "Target-based encoding can preserve information when cardinality is high.";
    default: return "No encoding needed.";
  }
}

function describeDatasetSize(scale: DatasetScale, rowCount: number): string {
  switch (scale) {
    case "small": return `Small dataset (${rowCount.toLocaleString()} rows)`;
    case "medium": return `Medium dataset (${rowCount.toLocaleString()} rows)`;
    case "large": return `Large dataset (${rowCount.toLocaleString()} rows)`;
    case "enterprise": return `Enterprise-scale dataset (${rowCount.toLocaleString()} rows)`;
  }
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

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}




