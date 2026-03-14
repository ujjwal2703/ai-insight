/**
 * Derived Metrics Engine
 *
 * Generates reusable derived metrics that can enrich sampled datasets and be
 * consumed by downstream KPI and visualization engines.
 */

import type { ColumnStats, DatasetProfile } from "./dataset-profiler";
import { toNumeric, toTimestamp } from "./scalableAnalytics";

export type DerivedMetricType =
  | "difference"
  | "margin"
  | "ratio"
  | "percentage"
  | "growth_rate"
  | "moving_average"
  | "month_over_month_change"
  | "year_over_year_change"
  | "rolling_average"
  | "cumulative_total";

export interface DerivedMetricMetadata {
  operation:
    | "subtract"
    | "divide"
    | "share_of_total"
    | "period_growth"
    | "moving_average"
    | "rolling_average"
    | "cumulative_total"
    | "month_over_month"
    | "year_over_year";
  granularity: "row" | "time_series";
  baseColumn?: string;
  numerator?: string;
  denominator?: string;
  dateColumn?: string;
  window?: number;
  bucket?: "row" | "month";
  compareTo?: "previous_row" | "previous_month" | "previous_year";
  semanticHint?: string;
  datasetKind?: string;
}

export interface DerivedMetric {
  name: string;
  formula: string;
  type: DerivedMetricType;
  sourceColumns: string[];
  usefulnessScore: number;
  explanation: string;
  metadata: DerivedMetricMetadata;
  compute?: (row: Record<string, any>) => number | null;
  computeColumn?: (dataset: Record<string, any>[]) => Array<number | null>;
}

interface CandidateMetric extends DerivedMetric {
  _baseScore: number;
}

interface MetricValidation {
  coverage: number;
  variance: number;
  sampleValues: number[];
}

interface TimeMetricContext {
  metricColumn: string;
  dateColumn: string;
  validRows: Array<{ index: number; timestamp: number; value: number }>;
}

const EXCLUDE_PATTERNS = /\b(id|index|row|uuid|_id|postal|zip|code|phone|fax|pin|ssn|account_number|serial|latitude|longitude)\b/i;
const MAX_DERIVED_METRICS = 12;
const VALIDATION_SAMPLE_SIZE = 400;

const SEMANTIC_GROUPS: Record<string, string[]> = {
  revenue: ["revenue", "sales", "income", "gmv", "arr", "mrr", "bookings", "turnover", "billing"],
  cost: ["cost", "expense", "spend", "cogs", "opex", "capex"],
  profit: ["profit", "gross profit", "net income", "operating income", "ebit", "ebitda"],
  quantity: ["quantity", "qty", "units", "orders", "transactions", "shipments", "tickets", "items", "volume"],
  price: ["price", "rate", "fee", "charge", "amount", "aov", "arpu", "acv"],
  people: ["customer", "client", "account", "buyer", "user", "member", "subscriber", "visitor", "session"],
  total: ["total", "overall", "grand total"],
  target: ["target", "goal", "plan", "planned", "budget", "forecast", "quota"],
  actual: ["actual", "current", "realized", "observed"],
  percentage: ["percent", "%", "rate", "ratio", "share", "margin"],
};

function getSemanticGroups(column: string): string[] {
  const lower = column.toLowerCase();
  return Object.entries(SEMANTIC_GROUPS)
    .filter(([, keywords]) => keywords.some((keyword) => lower.includes(keyword)))
    .map(([group]) => group);
}

function hasSemantic(column: string, group: keyof typeof SEMANTIC_GROUPS): boolean {
  return getSemanticGroups(column).includes(group);
}

function getStat(profile: DatasetProfile, column: string): ColumnStats | undefined {
  return profile.column_stats[column];
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function safeDivide(numerator: number, denominator: number, scale = 1): number | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) return null;
  return round((numerator / denominator) * scale);
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function variance(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = average(values);
  return average(values.map((value) => (value - mean) ** 2));
}

function isUsefulNumericColumn(column: string, stats: ColumnStats | undefined): boolean {
  if (!stats || stats.type !== "numeric") return false;
  if (EXCLUDE_PATTERNS.test(column)) return false;
  if (stats.missing_percentage > 65) return false;
  if (stats.unique_values < 2) return false;
  if ((stats.max ?? 0) === (stats.min ?? 0) && stats.unique_values <= 2) return false;
  return true;
}

function columnImportance(profile: DatasetProfile, column: string): number {
  const featureScore = profile.feature_importance.find((item) => item.column === column)?.score ?? 0;
  const stats = getStat(profile, column);
  if (!stats) return featureScore;
  const completeness = stats.missing_percentage < 5 ? 2 : stats.missing_percentage < 20 ? 1 : 0;
  const variability = stats.std_dev && stats.mean && stats.mean !== 0
    ? Math.min(Math.abs(stats.std_dev / stats.mean) * 2, 3)
    : 0.5;
  const semantics = getSemanticGroups(column).length * 0.9;
  return round(featureScore + completeness + variability + semantics);
}

function getImportantNumericColumns(profile: DatasetProfile): string[] {
  return [...profile.numeric_columns]
    .filter((column) => isUsefulNumericColumn(column, getStat(profile, column)))
    .sort((a, b) => columnImportance(profile, b) - columnImportance(profile, a))
    .slice(0, Math.min(8, profile.numeric_columns.length));
}

function correlationStrength(profile: DatasetProfile, columnA: string, columnB: string): number {
  const direct = profile.column_stats[columnA]?.correlation?.[columnB];
  if (typeof direct === "number") return Math.abs(direct);
  const relationship = profile.relationships.find((item) =>
    item.type === "numeric_numeric"
    && ((item.columnA === columnA && item.columnB === columnB) || (item.columnA === columnB && item.columnB === columnA))
  );
  return Math.abs(relationship?.pearson ?? 0);
}

function hasStrongPositiveDenominator(dataset: Record<string, any>[], column: string): boolean {
  const sample = dataset.slice(0, Math.min(dataset.length, VALIDATION_SAMPLE_SIZE));
  if (sample.length === 0) return false;
  const valid = sample.filter((row) => {
    const value = toNumeric(row[column]);
    return value !== null && value !== 0;
  }).length;
  return valid / sample.length >= 0.75;
}

function choosePrimaryDateColumn(profile: DatasetProfile): string | null {
  return profile.time_series.primary_date_column || profile.date_columns[0] || null;
}

function metricSignature(metric: Pick<DerivedMetric, "type" | "sourceColumns" | "metadata">): string {
  const columns = [...metric.sourceColumns].sort().join("|");
  const parts = [
    metric.type,
    columns,
    metric.metadata.operation,
    metric.metadata.baseColumn ?? "",
    metric.metadata.dateColumn ?? "",
    String(metric.metadata.window ?? ""),
    metric.metadata.compareTo ?? "",
    metric.metadata.bucket ?? "",
  ];
  return parts.join("::");
}

function validateMetric(metric: DerivedMetric, dataset: Record<string, any>[]): MetricValidation {
  const limited = dataset.slice(0, Math.min(dataset.length, VALIDATION_SAMPLE_SIZE));
  const values = metric.computeColumn
    ? metric.computeColumn(limited)
    : limited.map((row) => metric.compute ? metric.compute(row) : null);
  const numericValues = values.filter((value): value is number => value !== null && Number.isFinite(value));
  const coverage = limited.length === 0 ? 0 : numericValues.length / limited.length;
  return {
    coverage: round(coverage),
    variance: round(variance(numericValues)),
    sampleValues: numericValues.slice(0, 5),
  };
}

function enrichScore(baseScore: number, validation: MetricValidation, metric: DerivedMetric): number {
  const coverageBoost = validation.coverage * 4;
  const variabilityBoost = validation.variance > 0 ? Math.min(Math.log10(validation.variance + 1), 2.5) : 0;
  const timeBoost = metric.metadata.granularity === "time_series" ? 1.2 : 0;
  return round(baseScore + coverageBoost + variabilityBoost + timeBoost);
}

function buildRowDifferenceMetric(name: string, left: string, right: string, type: DerivedMetricType, explanation: string, score: number, metadata: Partial<DerivedMetricMetadata> = {}): CandidateMetric {
  return {
    name,
    formula: `${left} - ${right}`,
    type,
    sourceColumns: [left, right],
    usefulnessScore: score,
    explanation,
    metadata: {
      operation: "subtract",
      granularity: "row",
      numerator: left,
      denominator: right,
      ...metadata,
    },
    compute: (row) => {
      const a = toNumeric(row[left]);
      const b = toNumeric(row[right]);
      return a === null || b === null ? null : round(a - b);
    },
    _baseScore: score,
  };
}

function buildRatioMetric(name: string, numerator: string, denominator: string, type: DerivedMetricType, explanation: string, score: number, percentage = false, metadata: Partial<DerivedMetricMetadata> = {}): CandidateMetric {
  return {
    name,
    formula: percentage ? `(${numerator} / ${denominator}) * 100` : `${numerator} / ${denominator}`,
    type,
    sourceColumns: [numerator, denominator],
    usefulnessScore: score,
    explanation,
    metadata: {
      operation: metadata.operation ?? "divide",
      granularity: "row",
      numerator,
      denominator,
      ...metadata,
    },
    compute: (row) => {
      const left = toNumeric(row[numerator]);
      const right = toNumeric(row[denominator]);
      if (left === null || right === null) return null;
      return safeDivide(left, right, percentage ? 100 : 1);
    },
    _baseScore: score,
  };
}

function buildContributionMetric(column: string, total: number, score: number): CandidateMetric {
  return {
    name: `${column} Contribution %`,
    formula: `${column} / SUM(${column}) * 100`,
    type: "percentage",
    sourceColumns: [column],
    usefulnessScore: score,
    explanation: `${column} contribution as a percentage of the overall total helps compare each record's share of the dataset.` ,
    metadata: {
      operation: "share_of_total",
      granularity: "row",
      baseColumn: column,
      semanticHint: "contribution",
    },
    compute: (row) => {
      const value = toNumeric(row[column]);
      return value === null ? null : safeDivide(value, total, 100);
    },
    _baseScore: score,
  };
}

function buildTimeContext(dataset: Record<string, any>[], dateColumn: string, metricColumn: string): TimeMetricContext | null {
  const validRows = dataset
    .map((row, index) => ({ index, timestamp: toTimestamp(row[dateColumn]), value: toNumeric(row[metricColumn]) }))
    .filter((item): item is { index: number; timestamp: number; value: number } => item.timestamp !== null && item.value !== null)
    .sort((a, b) => a.timestamp - b.timestamp);

  if (validRows.length < 4) return null;
  return { metricColumn, dateColumn, validRows };
}

function computeSequentialMetric(context: TimeMetricContext, mode: "growth" | "moving_average" | "rolling_average" | "cumulative_total", window: number): Array<number | null> {
  const values = new Array<number | null>(context.validRows.length).fill(null);
  let runningTotal = 0;

  for (let i = 0; i < context.validRows.length; i++) {
    const current = context.validRows[i].value;
    if (mode === "cumulative_total") {
      runningTotal += current;
      values[i] = round(runningTotal);
      continue;
    }
    if (mode === "growth") {
      if (i === 0) continue;
      const previous = context.validRows[i - 1].value;
      values[i] = safeDivide(current - previous, Math.abs(previous), 100);
      continue;
    }
    const start = Math.max(0, i - window + 1);
    const slice = context.validRows.slice(start, i + 1).map((row) => row.value);
    values[i] = round(average(slice));
  }

  const result = new Array<number | null>(context.validRows.length).fill(null);
  for (let i = 0; i < context.validRows.length; i++) {
    result[i] = values[i];
  }
  return result;
}

function monthKey(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function previousMonthKey(key: string): string {
  const [yearText, monthText] = key.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  if (month === 1) return `${year - 1}-12`;
  return `${year}-${String(month - 1).padStart(2, "0")}`;
}

function previousYearMonthKey(key: string): string {
  const [yearText, monthText] = key.split("-");
  return `${Number(yearText) - 1}-${monthText}`;
}

function computeBucketChangeMetric(context: TimeMetricContext, compareTo: "previous_month" | "previous_year"): Array<number | null> {
  const bucketTotals = new Map<string, number>();
  const bucketKeysByPosition: string[] = [];

  for (const row of context.validRows) {
    const key = monthKey(row.timestamp);
    bucketKeysByPosition.push(key);
    bucketTotals.set(key, (bucketTotals.get(key) ?? 0) + row.value);
  }

  const changeByBucket = new Map<string, number | null>();
  const orderedBuckets = [...bucketTotals.keys()].sort();
  for (const key of orderedBuckets) {
    const baselineKey = compareTo === "previous_month" ? previousMonthKey(key) : previousYearMonthKey(key);
    const current = bucketTotals.get(key) ?? 0;
    const baseline = bucketTotals.get(baselineKey);
    changeByBucket.set(key, baseline === undefined ? null : safeDivide(current - baseline, Math.abs(baseline), 100));
  }

  return bucketKeysByPosition.map((key) => changeByBucket.get(key) ?? null);
}

function makeDatasetValueComputer(context: TimeMetricContext, values: Array<number | null>): (dataset: Record<string, any>[]) => Array<number | null> {
  return (dataset) => {
    const result = new Array<number | null>(dataset.length).fill(null);
    for (let i = 0; i < context.validRows.length; i++) {
      const row = context.validRows[i];
      if (row.index < result.length) {
        result[row.index] = values[i] ?? null;
      }
    }
    return result;
  };
}

function detectProfitAndMarginMetrics(profile: DatasetProfile, dataset: Record<string, any>[]): CandidateMetric[] {
  const metrics: CandidateMetric[] = [];
  const numericColumns = getImportantNumericColumns(profile);
  const revenueColumn = numericColumns.find((column) => hasSemantic(column, "revenue"));
  const costColumn = numericColumns.find((column) => hasSemantic(column, "cost"));
  const profitColumn = numericColumns.find((column) => hasSemantic(column, "profit"));

  if (revenueColumn && costColumn) {
    metrics.push(
      buildRowDifferenceMetric(
        "Profit",
        revenueColumn,
        costColumn,
        "difference",
        `Subtracting ${costColumn} from ${revenueColumn} creates a reusable profit metric for margin, KPI, and trend analysis.`,
        9.8,
        { semanticHint: "profit", datasetKind: "financial" }
      )
    );

    if (hasStrongPositiveDenominator(dataset, revenueColumn)) {
      metrics.push(
        buildRatioMetric(
          "Margin %",
          revenueColumn,
          revenueColumn,
          "margin",
          `Margin percentage measures retained value after accounting for ${costColumn} against ${revenueColumn}.`,
          9.2,
          true,
          {
            operation: "divide",
            granularity: "row",
            numerator: `(${revenueColumn} - ${costColumn})`,
            denominator: revenueColumn,
            semanticHint: "margin",
            datasetKind: "financial",
          }
        )
      );
      metrics[metrics.length - 1].compute = (row) => {
        const revenue = toNumeric(row[revenueColumn]);
        const cost = toNumeric(row[costColumn]);
        if (revenue === null || cost === null) return null;
        return safeDivide(revenue - cost, revenue, 100);
      };
      metrics[metrics.length - 1].formula = `(${revenueColumn} - ${costColumn}) / ${revenueColumn} * 100`;
      metrics[metrics.length - 1].sourceColumns = [revenueColumn, costColumn];
    }
  }

  if (profitColumn && revenueColumn && hasStrongPositiveDenominator(dataset, revenueColumn)) {
    metrics.push(
      buildRatioMetric(
        `${profitColumn} Margin %`,
        profitColumn,
        revenueColumn,
        "margin",
        `Profit margin pairs ${profitColumn} with ${revenueColumn} to show retained share of revenue.`,
        8.7,
        true,
        { semanticHint: "margin", datasetKind: "financial" }
      )
    );
  }

  return metrics;
}

function detectRatioMetrics(profile: DatasetProfile, dataset: Record<string, any>[]): CandidateMetric[] {
  const metrics: CandidateMetric[] = [];
  const numericColumns = getImportantNumericColumns(profile);

  for (const numerator of numericColumns) {
    for (const denominator of numericColumns) {
      if (numerator === denominator) continue;
      if (!hasStrongPositiveDenominator(dataset, denominator)) continue;
      const correlation = correlationStrength(profile, numerator, denominator);
      const semanticPair =
        (hasSemantic(numerator, "revenue") && hasSemantic(denominator, "quantity"))
        || (hasSemantic(numerator, "revenue") && hasSemantic(denominator, "people"))
        || (hasSemantic(numerator, "quantity") && hasSemantic(denominator, "people"))
        || (hasSemantic(numerator, "actual") && hasSemantic(denominator, "target"));

      if (!semanticPair && correlation < 0.45) continue;

      let name = `${numerator} / ${denominator}`;
      let explanation = `Ratio between ${numerator} and ${denominator} normalizes two related measures for easier comparison.`;
      let score = 6.2 + correlation * 2;

      if (hasSemantic(numerator, "revenue") && hasSemantic(denominator, "quantity")) {
        name = `Avg ${numerator} per ${denominator}`;
        explanation = `${numerator} per ${denominator} captures unit economics like average order value or revenue per unit.`;
        score = 8.8;
      } else if (hasSemantic(numerator, "revenue") && hasSemantic(denominator, "people")) {
        name = `${numerator} per ${denominator}`;
        explanation = `${numerator} per ${denominator} highlights monetization efficiency per customer or account.`;
        score = 8.5;
      } else if (hasSemantic(numerator, "quantity") && hasSemantic(denominator, "people")) {
        name = `${numerator} per ${denominator}`;
        explanation = `${numerator} per ${denominator} acts as a conversion or activity rate.`;
        score = 8.1;
      } else if (hasSemantic(numerator, "actual") && hasSemantic(denominator, "target")) {
        name = `${numerator} Achievement %`;
        explanation = `${numerator} against ${denominator} shows attainment versus plan.`;
        score = 8.4;
        metrics.push(buildRatioMetric(name, numerator, denominator, "percentage", explanation, score, true, { semanticHint: "achievement" }));
        continue;
      }

      metrics.push(buildRatioMetric(name, numerator, denominator, "ratio", explanation, score));
    }
  }

  return metrics;
}

function detectVarianceMetrics(profile: DatasetProfile): CandidateMetric[] {
  const metrics: CandidateMetric[] = [];
  const numericColumns = getImportantNumericColumns(profile);
  const actuals = numericColumns.filter((column) => hasSemantic(column, "actual"));
  const targets = numericColumns.filter((column) => hasSemantic(column, "target"));

  for (const actual of actuals) {
    const bestTarget = targets.find((target) => correlationStrength(profile, actual, target) >= 0.25) ?? targets[0];
    if (!bestTarget) continue;
    metrics.push(
      buildRowDifferenceMetric(
        `${actual} Variance`,
        actual,
        bestTarget,
        "difference",
        `Variance between ${actual} and ${bestTarget} shows over- or under-performance against plan.`,
        8.2,
        { semanticHint: "variance", datasetKind: "operational" }
      )
    );
  }

  return metrics;
}

function detectContributionMetrics(profile: DatasetProfile): CandidateMetric[] {
  const metrics: CandidateMetric[] = [];
  const numericColumns = getImportantNumericColumns(profile);

  for (const column of numericColumns.slice(0, 4)) {
    const stats = getStat(profile, column);
    const total = stats?.sum ?? 0;
    if (!stats || total === 0) continue;
    if ((stats.min ?? 0) < 0) continue;
    metrics.push(buildContributionMetric(column, total, 5.8 + columnImportance(profile, column) * 0.15));
  }

  return metrics;
}

function detectTimeSeriesMetrics(profile: DatasetProfile, dataset: Record<string, any>[]): CandidateMetric[] {
  const dateColumn = choosePrimaryDateColumn(profile);
  if (!dateColumn) return [];

  const metrics: CandidateMetric[] = [];
  const numericColumns = getImportantNumericColumns(profile).slice(0, 4);
  const granularity = profile.time_series.granularity;
  const movingWindow = granularity === "day" ? 7 : granularity === "week" ? 4 : 3;
  const rollingWindow = granularity === "day" ? 30 : granularity === "week" ? 8 : 6;

  for (const column of numericColumns) {
    const context = buildTimeContext(dataset, dateColumn, column);
    if (!context) continue;

    const growthValues = computeSequentialMetric(context, "growth", 2);
    metrics.push({
      name: `${column} Growth %`,
      formula: `(${column}(t) - ${column}(t-1)) / ABS(${column}(t-1)) * 100`,
      type: "growth_rate",
      sourceColumns: [dateColumn, column],
      usefulnessScore: 8 + columnImportance(profile, column) * 0.12,
      explanation: `Period-over-period growth for ${column} helps the KPI engine surface acceleration and deceleration trends over time.`,
      metadata: {
        operation: "period_growth",
        granularity: "time_series",
        baseColumn: column,
        dateColumn,
        compareTo: "previous_row",
        datasetKind: "time_series",
      },
      computeColumn: makeDatasetValueComputer(context, growthValues),
      _baseScore: 8 + columnImportance(profile, column) * 0.12,
    });

    const movingAverageValues = computeSequentialMetric(context, "moving_average", movingWindow);
    metrics.push({
      name: `${column} Moving Avg (${movingWindow})`,
      formula: `AVG(${column}, last ${movingWindow} periods)`,
      type: "moving_average",
      sourceColumns: [dateColumn, column],
      usefulnessScore: 7.4 + columnImportance(profile, column) * 0.1,
      explanation: `A ${movingWindow}-period moving average smooths short-term noise in ${column} while keeping the trend direction readable.`,
      metadata: {
        operation: "moving_average",
        granularity: "time_series",
        baseColumn: column,
        dateColumn,
        window: movingWindow,
        compareTo: "previous_row",
        datasetKind: "time_series",
      },
      computeColumn: makeDatasetValueComputer(context, movingAverageValues),
      _baseScore: 7.4 + columnImportance(profile, column) * 0.1,
    });

    const rollingAverageValues = computeSequentialMetric(context, "rolling_average", rollingWindow);
    metrics.push({
      name: `${column} Rolling Avg (${rollingWindow})`,
      formula: `AVG(${column}, last ${rollingWindow} periods)`,
      type: "rolling_average",
      sourceColumns: [dateColumn, column],
      usefulnessScore: 7 + columnImportance(profile, column) * 0.08,
      explanation: `A longer rolling average on ${column} gives downstream charts a stable baseline for volatility and trend comparisons.`,
      metadata: {
        operation: "rolling_average",
        granularity: "time_series",
        baseColumn: column,
        dateColumn,
        window: rollingWindow,
        compareTo: "previous_row",
        datasetKind: "time_series",
      },
      computeColumn: makeDatasetValueComputer(context, rollingAverageValues),
      _baseScore: 7 + columnImportance(profile, column) * 0.08,
    });

    const cumulativeValues = computeSequentialMetric(context, "cumulative_total", rollingWindow);
    metrics.push({
      name: `${column} Cumulative Total`,
      formula: `RUNNING_SUM(${column})`,
      type: "cumulative_total",
      sourceColumns: [dateColumn, column],
      usefulnessScore: 7.8 + columnImportance(profile, column) * 0.08,
      explanation: `Cumulative totals for ${column} help quantify progress over time and support milestone-style KPIs.`,
      metadata: {
        operation: "cumulative_total",
        granularity: "time_series",
        baseColumn: column,
        dateColumn,
        datasetKind: "time_series",
      },
      computeColumn: makeDatasetValueComputer(context, cumulativeValues),
      _baseScore: 7.8 + columnImportance(profile, column) * 0.08,
    });

    const monthBuckets = new Set(context.validRows.map((row) => monthKey(row.timestamp)));
    if (monthBuckets.size >= 3) {
      const momValues = computeBucketChangeMetric(context, "previous_month");
      metrics.push({
        name: `${column} MoM %`,
        formula: `(${column}(month) - ${column}(previous month)) / ABS(${column}(previous month)) * 100`,
        type: "month_over_month_change",
        sourceColumns: [dateColumn, column],
        usefulnessScore: 8.5 + columnImportance(profile, column) * 0.1,
        explanation: `Month-over-month change for ${column} captures short-cycle movement at a business reporting cadence.`,
        metadata: {
          operation: "month_over_month",
          granularity: "time_series",
          baseColumn: column,
          dateColumn,
          bucket: "month",
          compareTo: "previous_month",
          datasetKind: "time_series",
        },
        computeColumn: makeDatasetValueComputer(context, momValues),
        _baseScore: 8.5 + columnImportance(profile, column) * 0.1,
      });
    }

    if (monthBuckets.size >= 13) {
      const yoyValues = computeBucketChangeMetric(context, "previous_year");
      metrics.push({
        name: `${column} YoY %`,
        formula: `(${column}(month) - ${column}(same month last year)) / ABS(${column}(same month last year)) * 100`,
        type: "year_over_year_change",
        sourceColumns: [dateColumn, column],
        usefulnessScore: 8.9 + columnImportance(profile, column) * 0.1,
        explanation: `Year-over-year change for ${column} helps separate structural growth from seasonal movement.`,
        metadata: {
          operation: "year_over_year",
          granularity: "time_series",
          baseColumn: column,
          dateColumn,
          bucket: "month",
          compareTo: "previous_year",
          datasetKind: "time_series",
        },
        computeColumn: makeDatasetValueComputer(context, yoyValues),
        _baseScore: 8.9 + columnImportance(profile, column) * 0.1,
      });
    }
  }

  return metrics;
}

function dedupeMetrics(metrics: CandidateMetric[]): CandidateMetric[] {
  const bestBySignature = new Map<string, CandidateMetric>();
  for (const metric of metrics) {
    const signature = metricSignature(metric);
    const existing = bestBySignature.get(signature);
    if (!existing || metric._baseScore > existing._baseScore) {
      bestBySignature.set(signature, metric);
    }
  }
  return [...bestBySignature.values()];
}

function rankMetrics(metrics: CandidateMetric[], dataset: Record<string, any>[]): DerivedMetric[] {
  return metrics
    .map((metric) => {
      const validation = validateMetric(metric, dataset);
      return {
        metric,
        validation,
        score: enrichScore(metric._baseScore, validation, metric),
      };
    })
    .filter(({ validation }) => validation.coverage >= 0.45)
    .sort((a, b) => b.score - a.score)
    .map(({ metric, score }) => ({
      ...metric,
      usefulnessScore: score,
    }))
    .slice(0, MAX_DERIVED_METRICS)
    .map(({ _baseScore, ...metric }) => metric);
}

export function generateDerivedMetrics(
  profile: DatasetProfile,
  dataset: Record<string, any>[]
): DerivedMetric[] {
  if (dataset.length === 0) return [];

  const candidates = dedupeMetrics([
    ...detectProfitAndMarginMetrics(profile, dataset),
    ...detectVarianceMetrics(profile),
    ...detectRatioMetrics(profile, dataset),
    ...detectContributionMetrics(profile),
    ...(profile.time_series.detected ? detectTimeSeriesMetrics(profile, dataset) : []),
  ]);

  const ranked = rankMetrics(candidates, dataset);

  console.log(
    `[DerivedMetrics] Generated ${ranked.length} metrics:`,
    ranked.map((metric) => `${metric.name} (${metric.formula}) score=${metric.usefulnessScore}`)
  );

  return ranked;
}

export function enrichDataset(
  dataset: Record<string, any>[],
  metrics: DerivedMetric[]
): Record<string, any>[] {
  if (metrics.length === 0 || dataset.length === 0) return dataset;

  const enriched = dataset.map((row) => ({ ...row }));
  for (const metric of metrics) {
    const values = metric.computeColumn
      ? metric.computeColumn(dataset)
      : dataset.map((row) => metric.compute ? metric.compute(row) : null);

    for (let index = 0; index < enriched.length; index++) {
      const value = values[index] ?? null;
      if (value !== null && Number.isFinite(value)) {
        enriched[index][metric.name] = round(value);
      }
    }
  }

  return enriched;
}

