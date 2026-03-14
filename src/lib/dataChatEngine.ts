/**
 * Schema-aware analytics assistant.
 *
 * The assistant now plans analyses against a semantic schema map rather than
 * assuming sales-specific columns. Upload-time profiling classifies columns
 * into dimensions, measures, time columns, performance metrics, and potential
 * drivers, and the planner uses those semantics to build grounded queries for
 * any dataset domain.
 */

import {
  averageValues,
  columnAggregate,
  countValues,
  getDatasetQueryMode,
  groupBy,
  percentile,
  sumValues,
  type GroupByResult,
} from "./queryLayer";
import type { DatasetProfile } from "./dataset-profiler";
import type { ChartData } from "@/components/dashboard/ChartRenderer";
import {
  buildSemanticSchema,
  scoreQuestionAgainstRole,
  type MeasureSemanticRole,
  type SemanticSchemaMap,
} from "./semanticSchema";
import { buildTimeSeries, normalizeString, toNumeric, trendFromSeries } from "./scalableAnalytics";

export type AnalystIntent =
  | "profitability_analysis"
  | "performance_analysis"
  | "comparison_analysis"
  | "trend_analysis"
  | "distribution_analysis"
  | "root_cause_analysis"
  | "forecasting"
  | "anomaly_detection"
  | "correlation_analysis"
  | "summary_analysis";

export interface DatasetContextObject {
  columns: string[];
  column_types: Record<string, string>;
  summary_stats: Record<string, Record<string, unknown>>;
  correlations: Array<{ column_a: string; column_b: string; value: number }>;
  existing_charts: Array<{ title: string; type: string; xKey?: string; yKey?: string }>;
  sample_rows: Record<string, unknown>[];
  visible_rows: number;
  total_rows: number;
  filtered: boolean;
  query_mode: string;
  active_filters: Array<{ column: string; values: string[] }>;
  kpis: string[];
  semantic_schema: SemanticSchemaMap;
}

export interface AnalystInsight {
  pattern_type: string;
  key_finding: string;
  supporting_metrics: string[];
  possible_cause?: string;
  recommended_action?: string;
  confidence: number;
}

export interface DetectedPattern {
  type: string;
  label: string;
  affected_entities: string[];
  confidence: number;
}

export interface ChatChartRequest {
  chart_type: "bar" | "line" | "scatter" | "pie" | "donut" | "horizontal_bar" | "grouped_bar" | "histogram";
  x_axis: string;
  y_axis: string;
  aggregation: "sum" | "avg" | "median" | "count" | "percentile";
  secondary_y_axis?: string;
  percentile_value?: number;
  title?: string;
  reason?: string;
  breakdown_axis?: string;
}

export interface StructuredQueryUsed {
  intent: AnalystIntent;
  intents: AnalystIntent[];
  metric_column?: string;
  comparison_column?: string;
  secondary_metric_column?: string;
  secondary_dimension_column?: string;
  time_column?: string;
  driver_columns: string[];
  aggregation: "sum" | "avg" | "median" | "count" | "percentile";
  operations: string[];
  chart_type_requested?: string;
  chart_type_selected?: string;
  validated_columns: string[];
  sql_pattern: string;
}

export interface AnalystResponseEnvelope {
  explanation: string;
  query_used: StructuredQueryUsed;
  result_table: Record<string, unknown>[];
  chart_request: ChatChartRequest | null;
  confidence_score: number;
  warnings: string[];
  insights: AnalystInsight[];
  detected_patterns: DetectedPattern[];
}

export interface AnalystWorkflowResult {
  datasetContext: DatasetContextObject;
  response: AnalystResponseEnvelope;
  prompt: string;
}

const STOPWORDS = new Set([
  "what", "which", "who", "where", "when", "why", "how", "show", "me", "the", "a", "an", "is", "are", "was", "were", "did", "do", "does", "of", "in", "on", "for", "by", "to", "from", "over", "time", "with", "and", "or", "at", "my", "our", "please", "create", "make", "chart", "graph", "plot",
]);

const SUPPORTED_CHART_TYPES = new Set<ChatChartRequest["chart_type"]>(["bar", "line", "scatter", "pie", "donut", "horizontal_bar", "grouped_bar", "histogram"]);
const SYNTHETIC_COUNT_AXIS = "count";
const COMPOSITE_GROUP_KEY = "__assistant_group__";

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function fmt(value: number): string {
  if (!Number.isFinite(value)) return "0";
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (Math.abs(value) >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toFixed(2);
}

function unique<T>(values: T[]): T[] {
  return Array.from(new Set(values));
}

function singularizeToken(token: string): string {
  if (token.endsWith("ies") && token.length > 4) return `${token.slice(0, -3)}y`;
  if (token.endsWith("sses") && token.length > 5) return token.slice(0, -2);
  if (token.endsWith("ses") && token.length > 4) return token.slice(0, -2);
  if (token.endsWith("s") && !token.endsWith("ss") && token.length > 3) return token.slice(0, -1);
  return token;
}

function tokenize(text: string): string[] {
  const rawTokens = normalizeString(text)
    .toLowerCase()
    .replace(/[^a-z0-9_\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token && !STOPWORDS.has(token));

  return unique(rawTokens.flatMap((token) => {
    const singular = singularizeToken(token);
    return singular === token ? [token] : [token, singular];
  }));
}

function scoreColumnName(column: string, query: string): number {
  const col = column.toLowerCase();
  const tokens = tokenize(query);
  let score = 0;
  for (const token of tokens) {
    if (token === col) score += 5;
    if (col.includes(token) || token.includes(col)) score += 2.5;
    if (col.split(/[_\s]+/).includes(token)) score += 1.5;
  }
  return score;
}

function featureImportanceScore(profile: DatasetProfile, column?: string): number {
  if (!column) return 0;
  return profile.feature_importance.find((item) => item.column === column)?.score ?? 0;
}

function getSemanticSchema(profile: DatasetProfile): SemanticSchemaMap {
  return profile.semantic_schema ?? buildSemanticSchema(profile);
}

function validateColumn(profile: DatasetProfile, column?: string): column is string {
  return !!column && Object.prototype.hasOwnProperty.call(profile.column_stats, column);
}

function validateMetricAxis(profile: DatasetProfile, axis: string): boolean {
  return axis === SYNTHETIC_COUNT_AXIS || validateColumn(profile, axis);
}

function primaryRole(schema: SemanticSchemaMap, column?: string): string | undefined {
  return column ? schema.column_classification[column]?.primary_role : undefined;
}

function scoreColumnForQuestion(profile: DatasetProfile, schema: SemanticSchemaMap, column: string, question: string): number {
  const classification = schema.column_classification[column];
  const stats = profile.column_stats[column];
  let score = scoreColumnName(column, question);
  score += scoreQuestionAgainstRole(question, classification?.primary_role) * 1.2;
  score += featureImportanceScore(profile, column) * 0.16;

  if (classification?.axis === "dimension") {
    const uniqueValues = stats?.unique_values ?? 0;
    if (classification.should_avoid_grouping) score -= 3.2;
    else if (classification.cardinality_band === "low") score += 1.6;
    else if (classification.cardinality_band === "medium") score += 0.9;

    if (uniqueValues >= 2 && uniqueValues <= 18) score += 0.8;
    else if (uniqueValues > 35) score -= 0.8;
  }

  if (classification?.axis === "measure") {
    if (classification.is_performance_candidate) score += 0.7;
    if ((stats?.missing_percentage ?? 0) <= 10) score += 0.3;
  }

  if (classification?.is_identifier_like) score -= 3.5;
  return round(score);
}

function parseRequestedChartType(question: string): ChatChartRequest["chart_type"] | undefined {
  const lower = question.toLowerCase();
  if (lower.includes("histogram")) return "histogram";
  if (lower.includes("scatter")) return "scatter";
  if (lower.includes("pie")) return "pie";
  if (lower.includes("donut")) return "donut";
  if (lower.includes("line")) return "line";
  if (lower.includes("horizontal bar")) return "horizontal_bar";
  if (lower.includes("grouped bar")) return "grouped_bar";
  if (lower.includes("bar")) return "bar";
  return undefined;
}

function roleColumns(schema: SemanticSchemaMap, roles: MeasureSemanticRole[]): string[] {
  return unique(roles.flatMap((role) => schema.measure_roles[role] ?? []));
}

function rankColumns(profile: DatasetProfile, schema: SemanticSchemaMap, columns: string[], question: string): string[] {
  return unique(columns)
    .map((column) => ({ column, score: scoreColumnForQuestion(profile, schema, column, question) }))
    .sort((a, b) => b.score - a.score)
    .map((item) => item.column);
}

function rankedExplicitMeasureColumns(profile: DatasetProfile, schema: SemanticSchemaMap, question: string): string[] {
  return unique([...schema.measures, ...profile.numeric_columns])
    .map((column) => ({ column, score: scoreColumnForQuestion(profile, schema, column, question) }))
    .filter((item) => item.score >= 1.2)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.column);
}

function rankedExplicitDimensionColumns(profile: DatasetProfile, schema: SemanticSchemaMap, question: string): string[] {
  return unique([...schema.dimensions, ...profile.categorical_columns, ...profile.boolean_columns])
    .map((column) => ({ column, score: scoreColumnForQuestion(profile, schema, column, question) }))
    .filter((item) => item.score >= 1)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.column);
}

function isExplicitColumnReference(question: string, column: string, schema: SemanticSchemaMap): boolean {
  const nameScore = scoreColumnName(column, question);
  const roleScore = scoreQuestionAgainstRole(question, primaryRole(schema, column));
  return nameScore >= 2.4 || (nameScore >= 1.5 && roleScore >= 1.8);
}

function preferredGroupingCandidates(schema: SemanticSchemaMap): string[] {
  const safeDimensions = schema.preferred_group_dimensions.length > 0
    ? schema.preferred_group_dimensions
    : schema.dimensions.filter((column) => !schema.column_classification[column]?.should_avoid_grouping);

  return unique([
    ...safeDimensions,
    ...schema.dimensions.filter((column) => !schema.column_classification[column]?.is_identifier_like),
  ]);
}

function rankGroupingColumns(
  profile: DatasetProfile,
  schema: SemanticSchemaMap,
  columns: string[],
  question: string,
  allowHighCardinality = false
): string[] {
  return unique(columns)
    .filter((column) => {
      const classification = schema.column_classification[column];
      if (!classification || classification.axis !== "dimension") return false;
      if (!allowHighCardinality && classification.should_avoid_grouping) return false;
      return true;
    })
    .map((column) => {
      const preferredIndex = schema.preferred_group_dimensions.indexOf(column);
      let score = scoreColumnForQuestion(profile, schema, column, question);
      if (preferredIndex >= 0) score += Math.max(0.5, 3 - preferredIndex * 0.22);
      if (schema.high_cardinality_dimensions.includes(column)) score -= allowHighCardinality ? 0.8 : 3.5;
      if (schema.identifier_columns.includes(column)) score -= 4;
      return { column, score };
    })
    .sort((a, b) => b.score - a.score)
    .map((item) => item.column);
}

function wantsSecondaryBreakdown(question: string): boolean {
  return /\b(and|within|inside|split by|break down by|breakdown by|by .* and)\b/i.test(question);
}

function wantsLowerValues(question: string): boolean {
  return /\b(lowest|worst|least|low|poor|negative|underperform|lagging|weakest|decline|drop)\b/i.test(question);
}

function chooseChartGrouping(
  question: string,
  profile: DatasetProfile,
  schema: SemanticSchemaMap,
  comparison?: string,
  secondaryDimension?: string
): { xAxis?: string; breakdownAxis?: string; warning?: string } {
  if (!comparison) return { xAxis: comparison, breakdownAxis: secondaryDimension };

  const adjustedBreakdown = secondaryDimension && !isExplicitColumnReference(question, secondaryDimension, schema)
    && ((profile.column_stats[secondaryDimension]?.unique_values ?? 0) > 20 || schema.column_classification[secondaryDimension]?.should_avoid_grouping)
    ? undefined
    : secondaryDimension;

  const explicit = isExplicitColumnReference(question, comparison, schema);
  const tooGranular = (profile.column_stats[comparison]?.unique_values ?? 0) > 20 || schema.column_classification[comparison]?.should_avoid_grouping;
  if (!tooGranular || explicit) {
    return { xAxis: comparison, breakdownAxis: adjustedBreakdown };
  }

  const fallback = rankGroupingColumns(
    profile,
    schema,
    preferredGroupingCandidates(schema).filter((column) => column !== comparison && column !== adjustedBreakdown),
    question
  )[0];

  if (!fallback || fallback === comparison) {
    return { xAxis: comparison, breakdownAxis: adjustedBreakdown };
  }

  return {
    xAxis: fallback,
    breakdownAxis: adjustedBreakdown === fallback ? undefined : adjustedBreakdown,
    warning: `Switched chart grouping from ${comparison} to ${fallback} to keep the visualization readable.`,
  };
}

export function detectAnalyticalIntents(question: string, profile: DatasetProfile): AnalystIntent[] {
  const schema = getSemanticSchema(profile);
  const lower = question.toLowerCase();
  const scores = new Map<AnalystIntent, number>([
    ["profitability_analysis", 0],
    ["performance_analysis", 0],
    ["comparison_analysis", 0],
    ["trend_analysis", 0],
    ["distribution_analysis", 0],
    ["root_cause_analysis", 0],
    ["forecasting", 0],
    ["anomaly_detection", 0],
    ["correlation_analysis", 0],
    ["summary_analysis", 0.8],
  ]);

  const add = (intent: AnalystIntent, value: number) => scores.set(intent, (scores.get(intent) ?? 0) + value);

  if (/(profit|profitable|margin|revenue|cost|loss)/.test(lower) || schema.measure_roles.revenue.length > 0 || schema.measure_roles.profit.length > 0) add("profitability_analysis", 2.8);
  if (/(performance|productivity|efficiency|utilization|throughput|output|attainment|score|rating)/.test(lower)) add("performance_analysis", 2.8);
  if (/(compare|versus|vs\b|between|highest|lowest|top|bottom|best|worst|rank|across|which)/.test(lower)) add("comparison_analysis", 2.6);
  if (/(trend|over time|timeline|growth|decline|increase|decrease|monthly|weekly|daily|yoy|mom|qoq|last month)/.test(lower)) add("trend_analysis", 3.1);
  if (/(distribution|breakdown|mix|composition|share|split|spread|histogram)/.test(lower)) add("distribution_analysis", 3.1);
  if (/(why|cause|driver|reason|because|due to|root cause|explain)/.test(lower)) add("root_cause_analysis", 3.1);
  if (/(forecast|predict|projection|next month|next quarter|future|expected)/.test(lower)) add("forecasting", 3.2);
  if (/(anomaly|outlier|spike|dip|unusual|unexpected|abnormal)/.test(lower)) add("anomaly_detection", 3.2);
  if (/(correlation|correlate|relationship|associated|association|linked|impact of)/.test(lower)) add("correlation_analysis", 3);

  if (/(high .* low|low .* high|but low|but high|despite|negative|poor|underperform|lagging)/.test(lower)) {
    add("comparison_analysis", 1.2);
    add("root_cause_analysis", 1.9);
  }

  if (scores.get("profitability_analysis")! > 2 && scores.get("comparison_analysis")! > 0) add("root_cause_analysis", 0.8);
  if (scores.get("trend_analysis")! > 0 && /(spike|drop|dip|anomaly|unusual)/.test(lower)) add("anomaly_detection", 1.4);
  if ((scores.get("correlation_analysis") ?? 0) > 0 && schema.measures.length >= 2) add("root_cause_analysis", 0.4);

  const detected = Array.from(scores.entries())
    .filter(([intent, score]) => intent === "summary_analysis" ? score >= 0.8 : score >= 1.2)
    .sort((a, b) => b[1] - a[1])
    .map(([intent]) => intent);

  return detected.length > 0 ? detected : ["summary_analysis"];
}

function pickBestColumn(profile: DatasetProfile, schema: SemanticSchemaMap, candidates: string[], question: string): string | undefined {
  return rankColumns(profile, schema, candidates, question)[0];
}

function selectTimeColumn(question: string, profile: DatasetProfile, schema: SemanticSchemaMap): string | undefined {
  const ranked = unique(schema.time_columns.length > 0 ? schema.time_columns : profile.date_columns)
    .map((column) => ({ column, score: scoreColumnForQuestion(profile, schema, column, question) + (column === profile.time_series.primary_date_column ? 1.1 : 0) }))
    .sort((a, b) => b.score - a.score);
  return ranked[0]?.column;
}

function selectPrimaryMetric(question: string, profile: DatasetProfile, schema: SemanticSchemaMap, intents: AnalystIntent[]): string | undefined {
  const explicit = rankedExplicitMeasureColumns(profile, schema, question);

  if (intents.includes("profitability_analysis")) {
    const profitabilityMetric = pickBestColumn(profile, schema, [
      ...roleColumns(schema, ["revenue"]),
      ...roleColumns(schema, ["profit"]),
      ...roleColumns(schema, ["cost", "expenses"]),
      ...schema.performance_metrics,
      ...schema.measures,
    ], question);
    if (profitabilityMetric) return profitabilityMetric;
  }

  if (intents.includes("performance_analysis") || intents.includes("root_cause_analysis")) {
    const performanceMetric = pickBestColumn(profile, schema, [
      ...roleColumns(schema, ["performance_score", "output", "actual", "quantity", "transactions"]),
      ...schema.performance_metrics,
      ...schema.measures,
    ], question);
    if (performanceMetric) return performanceMetric;
  }

  if (intents.includes("distribution_analysis") && explicit.length > 0 && /(distribution|histogram|spread)\s+of/i.test(question)) {
    return explicit[0];
  }

  if (explicit.length > 0) return explicit[0];

  if (intents.includes("correlation_analysis")) {
    const pair = schema.correlation_pairs[0];
    if (pair) return pair.column_a;
  }

  return pickBestColumn(profile, schema, [...schema.performance_metrics, ...schema.measures, ...profile.numeric_columns], question);
}

function correlatedPartners(profile: DatasetProfile, metric: string): string[] {
  return (profile.relationships ?? [])
    .filter((relationship) => relationship.type === "numeric_numeric" && (relationship.columnA === metric || relationship.columnB === metric))
    .sort((a, b) => Math.abs(b.pearson) - Math.abs(a.pearson))
    .map((relationship) => relationship.columnA === metric ? relationship.columnB : relationship.columnA);
}

function driverPriorityBoost(schema: SemanticSchemaMap, column: string): number {
  const role = primaryRole(schema, column);
  let score = 0;

  if (schema.dataset_domains.includes("finance")) {
    if (role === "cost") score += 4.2;
    if (role === "discount") score += 3.8;
    if (role === "expenses") score += 3.6;
    if (role === "salary") score += 1.4;
  }

  if (schema.dataset_domains.includes("hr")) {
    if (role === "salary") score += 4;
    if (role === "hours_worked") score += 3.8;
    if (role === "headcount") score += 3.4;
  }

  if (schema.dataset_domains.includes("operations")) {
    if (role === "inventory") score += 4;
    if (role === "hours_worked") score += 3.4;
    if (role === "cost") score += 3;
    if (role === "expenses") score += 2.6;
  }

  if (schema.dataset_domains.includes("marketing")) {
    if (role === "discount") score += 3.4;
    if (role === "conversion_rate") score += 2.6;
    if (role === "transactions") score += 2.2;
  }

  if (schema.dataset_domains.includes("supply_chain")) {
    if (role === "inventory") score += 4;
    if (role === "cost") score += 3.2;
    if (role === "quantity") score += 2.4;
  }

  if (schema.column_classification[column]?.is_driver_candidate) score += 1.2;
  return score;
}

function rankDriverColumns(question: string, profile: DatasetProfile, schema: SemanticSchemaMap, columns: string[], metric?: string): string[] {
  return unique(columns)
    .filter((column) => validateColumn(profile, column))
    .map((column) => {
      const corr = metric ? Math.abs(profile.column_stats[metric]?.correlation?.[column] ?? 0) : 0;
      const score = driverPriorityBoost(schema, column)
        + (corr * 3.5)
        + (scoreColumnForQuestion(profile, schema, column, question) * 0.2)
        + (featureImportanceScore(profile, column) * 0.1);
      return { column, score };
    })
    .sort((a, b) => b.score - a.score)
    .map((item) => item.column);
}

function selectSecondaryMetric(question: string, profile: DatasetProfile, schema: SemanticSchemaMap, intents: AnalystIntent[], metric?: string): string | undefined {
  const explicit = rankedExplicitMeasureColumns(profile, schema, question).filter((column) => column !== metric);
  if ((intents.includes("correlation_analysis") || /\b(and|versus|vs|against|compared to)\b/i.test(question)) && explicit.length > 0) {
    return explicit[0];
  }

  if (intents.includes("profitability_analysis")) {
    if (roleColumns(schema, ["profit"]).length > 0 && !roleColumns(schema, ["profit"]).includes(metric ?? "")) return pickBestColumn(profile, schema, roleColumns(schema, ["profit"]), question);
    if (roleColumns(schema, ["cost", "expenses"]).length > 0 && !roleColumns(schema, ["cost", "expenses"]).includes(metric ?? "")) return pickBestColumn(profile, schema, roleColumns(schema, ["cost", "expenses"]), question);
  }

  if (intents.includes("correlation_analysis") && metric) {
    const partner = correlatedPartners(profile, metric).find((column) => column !== metric);
    if (partner) return partner;
  }

  if ((intents.includes("root_cause_analysis") || intents.includes("performance_analysis")) && metric) {
    const driver = rankDriverColumns(question, profile, schema, unique([...schema.driver_metrics, ...correlatedPartners(profile, metric)]).filter((column) => column !== metric), metric)[0];
    if (driver) return driver;
  }

  return explicit[0];
}

function selectComparisonDimension(question: string, profile: DatasetProfile, schema: SemanticSchemaMap, intents: AnalystIntent[]): string | undefined {
  if (intents.includes("trend_analysis") || intents.includes("forecasting") || intents.includes("anomaly_detection")) {
    return selectTimeColumn(question, profile, schema);
  }

  if (intents.includes("distribution_analysis") && /(distribution|histogram|spread)\s+of/i.test(question) && !/\b(by|across|per|split|breakdown|department|region|team|category|segment)\b/i.test(question)) {
    return undefined;
  }

  const explicit = rankedExplicitDimensionColumns(profile, schema, question);
  const stronglyExplicit = explicit.filter((column) => isExplicitColumnReference(question, column, schema));
  if (stronglyExplicit.length > 0) return stronglyExplicit[0];

  const preferred = unique([
    ...preferredGroupingCandidates(schema),
    ...schema.dimension_roles.category,
    ...schema.dimension_roles.department,
    ...schema.dimension_roles.region,
    ...schema.dimension_roles.segment,
    ...schema.dimension_roles.location,
    ...schema.dimension_roles.team,
    ...schema.dimension_roles.channel,
    ...schema.dimension_roles.project,
    ...schema.dimension_roles.vendor,
  ]);

  return rankGroupingColumns(profile, schema, preferred, question)[0];
}

function selectSecondaryDimension(question: string, profile: DatasetProfile, schema: SemanticSchemaMap, comparison?: string): string | undefined {
  const explicit = rankedExplicitDimensionColumns(profile, schema, question).filter((column) => column !== comparison);
  const stronglyExplicit = explicit.filter((column) => isExplicitColumnReference(question, column, schema));
  if (stronglyExplicit.length > 0) return stronglyExplicit[0];
  if (!wantsSecondaryBreakdown(question)) return undefined;

  const preferred = unique([
    ...schema.dimension_roles.region,
    ...schema.dimension_roles.department,
    ...schema.dimension_roles.segment,
    ...schema.dimension_roles.location,
    ...schema.dimension_roles.team,
    ...schema.dimension_roles.channel,
    ...schema.dimension_roles.project,
    ...schema.dimension_roles.vendor,
    ...preferredGroupingCandidates(schema),
  ]).filter((column) => column !== comparison);

  return rankGroupingColumns(profile, schema, preferred, question)[0];
}

function selectDrivers(question: string, profile: DatasetProfile, schema: SemanticSchemaMap, metric?: string, secondaryMetric?: string): string[] {
  const explicit = rankedExplicitMeasureColumns(profile, schema, question).filter((column) => column !== metric && column !== secondaryMetric);
  const correlated = metric ? correlatedPartners(profile, metric) : [];
  const driverCandidates = unique([...explicit, ...schema.driver_metrics, ...correlated])
    .filter((column) => column !== metric && column !== secondaryMetric);
  return rankDriverColumns(question, profile, schema, driverCandidates, metric).slice(0, 4);
}

function defaultAggregationForMetric(column: string | undefined, schema: SemanticSchemaMap): StructuredQueryUsed["aggregation"] {
  const role = primaryRole(schema, column);
  if (role === "salary" || role === "performance_score" || role === "conversion_rate") return "avg";
  if (role === "discount") return "avg";
  return "sum";
}

function chooseAggregation(question: string, intents: AnalystIntent[], metric: string | undefined, schema: SemanticSchemaMap): { aggregation: StructuredQueryUsed["aggregation"]; warning?: string } {
  const lower = question.toLowerCase();
  if (/(median)/.test(lower)) return { aggregation: "median" };
  if (/(percentile|p90|p95|p99)/.test(lower)) return { aggregation: "percentile" };
  if (/(average|avg|mean|typical)/.test(lower)) return { aggregation: "avg" };
  if (/(count|how many|number of)/.test(lower)) {
    if (intents.some((intent) => ["profitability_analysis", "performance_analysis", "comparison_analysis", "root_cause_analysis", "trend_analysis"].includes(intent)) && metric) {
      return {
        aggregation: defaultAggregationForMetric(metric, schema),
        warning: "Performance analysis uses summed or averaged measures instead of record counts.",
      };
    }
    return { aggregation: "count" };
  }
  if (intents.includes("distribution_analysis") && !metric) return { aggregation: "count" };
  return { aggregation: defaultAggregationForMetric(metric, schema) };
}

function chooseChartType(
  explicitType: ChatChartRequest["chart_type"] | undefined,
  intents: AnalystIntent[],
  metric?: string,
  secondaryMetric?: string,
  comparison?: string,
  timeColumn?: string,
  aggregation?: StructuredQueryUsed["aggregation"]
): ChatChartRequest["chart_type"] | null {
  if (explicitType && SUPPORTED_CHART_TYPES.has(explicitType)) return explicitType;
  if (intents.includes("correlation_analysis") && metric && secondaryMetric) return "scatter";
  if ((intents.includes("trend_analysis") || intents.includes("forecasting") || intents.includes("anomaly_detection")) && timeColumn && metric) return "line";
  if (intents.includes("distribution_analysis") && metric && !comparison) return "histogram";
  if (secondaryMetric && comparison) return "grouped_bar";
  if (comparison && aggregation === "count" && intents.includes("distribution_analysis")) return "pie";
  if (comparison && metric) return "bar";
  if (metric && secondaryMetric) return "scatter";
  return null;
}

function buildSqlPattern(query: StructuredQueryUsed): string {
  if (query.intent === "correlation_analysis" && query.metric_column && query.secondary_metric_column) {
    return `SELECT ${query.metric_column}, ${query.secondary_metric_column} FROM dataset WHERE ${query.metric_column} IS NOT NULL AND ${query.secondary_metric_column} IS NOT NULL`;
  }

  if ((query.intent === "trend_analysis" || query.intent === "forecasting" || query.intent === "anomaly_detection") && query.metric_column && query.time_column) {
    const metricAlias = query.aggregation === "avg" ? `avg_${query.metric_column}` : `total_${query.metric_column}`;
    return `SELECT ${query.time_column}, ${query.aggregation.toUpperCase()}(${query.metric_column}) AS ${metricAlias} FROM dataset GROUP BY ${query.time_column} ORDER BY ${query.time_column}`;
  }

  if (query.intent === "distribution_analysis" && query.metric_column && !query.comparison_column) {
    return `SELECT ${query.metric_column} FROM dataset WHERE ${query.metric_column} IS NOT NULL`;
  }

  const groupColumns = [query.comparison_column, query.secondary_dimension_column].filter(Boolean);
  const selectParts = [...groupColumns];
  if (query.metric_column) selectParts.push(`${query.aggregation.toUpperCase()}(${query.metric_column}) AS metric_1`);
  if (query.secondary_metric_column) selectParts.push(`${query.aggregation.toUpperCase()}(${query.secondary_metric_column}) AS metric_2`);
  const orderColumn = query.secondary_metric_column ? "metric_2" : "metric_1";
  return `SELECT ${selectParts.join(", ")} FROM dataset${groupColumns.length > 0 ? ` GROUP BY ${groupColumns.join(", ")}` : ""}${query.metric_column ? ` ORDER BY ${orderColumn} DESC` : ""}`;
}

function queryUsedAggregationName(aggregation: StructuredQueryUsed["aggregation"]): string {
  if (aggregation === "avg") return "aggregate_avg";
  if (aggregation === "median") return "aggregate_median";
  if (aggregation === "percentile") return "aggregate_percentile";
  if (aggregation === "count") return "aggregate_count";
  return "aggregate_sum";
}

export function planAnalystQuery(question: string, profile: DatasetProfile): { queryUsed: StructuredQueryUsed; warnings: string[]; explicitChart?: ChatChartRequest["chart_type"] } {
  const schema = getSemanticSchema(profile);
  const intents = detectAnalyticalIntents(question, profile);
  const explicitChart = parseRequestedChartType(question);
  const metric = selectPrimaryMetric(question, profile, schema, intents);
  const secondaryMetric = selectSecondaryMetric(question, profile, schema, intents, metric);
  const comparison = selectComparisonDimension(question, profile, schema, intents);
  const secondaryDimension = comparison ? selectSecondaryDimension(question, profile, schema, comparison) : undefined;
  const timeColumn = selectTimeColumn(question, profile, schema);
  const drivers = selectDrivers(question, profile, schema, metric, secondaryMetric);
  const aggregationChoice = chooseAggregation(question, intents, metric, schema);
  const selectedChart = chooseChartType(explicitChart, intents, metric, secondaryMetric, comparison, timeColumn, aggregationChoice.aggregation);

  const warnings: string[] = [];
  if (aggregationChoice.warning) warnings.push(aggregationChoice.warning);
  if ((intents.includes("trend_analysis") || intents.includes("forecasting") || intents.includes("anomaly_detection")) && !timeColumn) {
    warnings.push("No time column was detected, so time-series analysis may be limited.");
  }
  if (intents.includes("correlation_analysis") && !secondaryMetric) {
    warnings.push("Correlation analysis needs at least two numeric measures, so the assistant fell back to the closest available pair.");
  }
  if ((intents.includes("comparison_analysis") || intents.includes("profitability_analysis") || intents.includes("performance_analysis")) && !comparison && !timeColumn) {
    warnings.push("No strong grouping dimension was detected, so the analysis may fall back to overall summary metrics.");
  }
  if (comparison && schema.high_cardinality_dimensions.includes(comparison) && isExplicitColumnReference(question, comparison, schema)) {
    warnings.push(`${comparison} is a high-cardinality grouping, so the assistant may summarize only the most informative segments.`);
  }

  const validatedColumns = unique([
    metric,
    secondaryMetric,
    comparison,
    secondaryDimension,
    timeColumn,
    ...drivers,
  ].filter((column): column is string => validateColumn(profile, column)));

  const queryUsed: StructuredQueryUsed = {
    intent: intents[0] ?? "summary_analysis",
    intents,
    metric_column: metric,
    comparison_column: intents.includes("trend_analysis") || intents.includes("forecasting") || intents.includes("anomaly_detection") ? comparison ?? timeColumn : comparison,
    secondary_metric_column: secondaryMetric,
    secondary_dimension_column: secondaryDimension,
    time_column: timeColumn,
    driver_columns: drivers,
    aggregation: aggregationChoice.aggregation,
    operations: unique([
      comparison ? "group_by_primary_dimension" : "single_metric_scan",
      secondaryDimension ? "group_by_secondary_dimension" : "",
      queryUsedAggregationName(aggregationChoice.aggregation),
      intents.includes("root_cause_analysis") ? "driver_evaluation" : "",
      intents.includes("correlation_analysis") ? "correlation_scan" : "",
      intents.includes("anomaly_detection") ? "anomaly_scan" : "",
      intents.includes("forecasting") ? "forecast_projection" : "",
      secondaryMetric ? "multi_metric_comparison" : "",
    ].filter(Boolean)),
    chart_type_requested: explicitChart,
    chart_type_selected: selectedChart ?? undefined,
    validated_columns: validatedColumns,
    sql_pattern: "",
  };

  queryUsed.sql_pattern = buildSqlPattern(queryUsed);
  return { queryUsed, warnings, explicitChart };
}

function aggregateGroupedValue(group: GroupByResult, aggregation: StructuredQueryUsed["aggregation"], percentileValue = 90): number {
  if (aggregation === "avg") return group.avg;
  if (aggregation === "count") return group.count;
  if (aggregation === "median") return group.median;
  if (aggregation === "percentile") return group.percentiles[`p${percentileValue}`] ?? group.median;
  return group.sum;
}

function buildGroupingDataset(dataset: Record<string, unknown>[], dimensions: string[]): { rows: Record<string, unknown>[]; groupColumn: string; labels: Map<string, Record<string, string>> } {
  if (dimensions.length <= 1) {
    return { rows: dataset, groupColumn: dimensions[0], labels: new Map() };
  }

  const labels = new Map<string, Record<string, string>>();
  const rows = dataset.map((row) => {
    const labelMap = Object.fromEntries(dimensions.map((dimension) => [dimension, normalizeString(row[dimension]) || "Unknown"]));
    const key = dimensions.map((dimension) => labelMap[dimension]).join(" / ");
    labels.set(key, labelMap);
    return { ...row, [COMPOSITE_GROUP_KEY]: key };
  });

  return { rows, groupColumn: COMPOSITE_GROUP_KEY, labels };
}

function groupByDimensions(
  dataset: Record<string, unknown>[],
  dimensions: string[],
  valueColumn: string,
  aggregation: StructuredQueryUsed["aggregation"],
  limit: number,
  purpose: "analysis" | "visualization" | "summary",
  descending = true,
  sortBy?: "sum" | "avg" | "count" | "median"
): Array<{ key: string; labels: Record<string, string>; stats: GroupByResult }> {
  const validDimensions = dimensions.filter(Boolean);
  if (validDimensions.length === 0) return [];

  const grouped = buildGroupingDataset(dataset, validDimensions);
  const results = groupBy(grouped.rows, grouped.groupColumn, valueColumn, {
    purpose,
    aggregation: aggregation === "percentile" ? "sum" : aggregation,
    sortBy: sortBy ?? (aggregation === "avg" ? "avg" : aggregation === "count" ? "count" : aggregation === "median" ? "median" : "sum"),
    percentiles: aggregation === "percentile" ? [90] : undefined,
    descending,
    limit,
  });

  return results.map((stats) => ({
    key: stats.key,
    labels: grouped.labels.get(stats.key) ?? { [validDimensions[0]]: stats.key },
    stats,
  }));
}

function buildHistogramBins(dataset: Record<string, unknown>[], column: string): Array<{ range: string; count: number }> {
  const values = dataset.map((row) => toNumeric(row[column])).filter((value): value is number => value !== null);
  if (values.length < 5) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (min === max) return [{ range: `${round(min)}`, count: values.length }];
  const binCount = Math.min(12, Math.max(6, Math.ceil(Math.sqrt(values.length))));
  const width = (max - min) / binCount;
  return Array.from({ length: binCount }, (_, index) => {
    const start = min + index * width;
    const end = index === binCount - 1 ? max : start + width;
    const count = values.filter((value) => index === binCount - 1 ? value >= start && value <= end : value >= start && value < end).length;
    return { range: `${round(start)}-${round(end)}`, count };
  });
}

function percentileFromValues(values: number[], percentileValue: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = ((sorted.length - 1) * percentileValue) / 100;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return round(sorted[lower]);
  const weight = index - lower;
  return round(sorted[lower] * (1 - weight) + sorted[upper] * weight);
}

function calculateCorrelation(dataset: Record<string, unknown>[], columnA: string, columnB: string): number {
  const pairs = dataset
    .map((row) => ({ a: toNumeric(row[columnA]), b: toNumeric(row[columnB]) }))
    .filter((row): row is { a: number; b: number } => row.a !== null && row.b !== null);

  if (pairs.length < 5) return 0;
  const meanA = pairs.reduce((sum, pair) => sum + pair.a, 0) / pairs.length;
  const meanB = pairs.reduce((sum, pair) => sum + pair.b, 0) / pairs.length;
  const numerator = pairs.reduce((sum, pair) => sum + ((pair.a - meanA) * (pair.b - meanB)), 0);
  const denominatorA = Math.sqrt(pairs.reduce((sum, pair) => sum + ((pair.a - meanA) ** 2), 0));
  const denominatorB = Math.sqrt(pairs.reduce((sum, pair) => sum + ((pair.b - meanB) ** 2), 0));
  if (denominatorA === 0 || denominatorB === 0) return 0;
  return round(numerator / (denominatorA * denominatorB));
}

function explainDriverVariance(role: string | undefined, deltaPct: number, targetMetric: string): string {
  const roleLabel = role?.replace(/_/g, " ") ?? "driver";
  if (role === "cost" || role === "expenses") {
    return deltaPct >= 0
      ? `Higher ${roleLabel} than peers can suppress ${targetMetric}, even when demand or volume is healthy.`
      : `Lower ${roleLabel} than peers suggests the issue is more likely tied to pricing, mix, or execution than direct spend.`;
  }
  if (role === "discount") {
    return deltaPct >= 0
      ? `Above-average discounting can erode ${targetMetric} even when topline activity is strong.`
      : `Discounting is not elevated here, so margins may be pressured by other cost or mix issues.`;
  }
  if (role === "salary" || role === "headcount" || role === "hours_worked") {
    return deltaPct >= 0
      ? `Higher ${roleLabel} than peers points to lower efficiency or staffing utilization in the weak-performing segment.`
      : `Lower ${roleLabel} than peers suggests output or quality may be lagging more than labor input.`;
  }
  if (role === "inventory") {
    return deltaPct >= 0
      ? `Higher inventory relative to peers can signal working-capital drag or bottlenecks that weigh on ${targetMetric}.`
      : `Inventory is not elevated, so delays, cost, or process execution may matter more here.`;
  }
  if (role === "target") {
    return deltaPct >= 0
      ? `Targets or plan assumptions look more aggressive than stronger peers, which can widen the apparent gap.`
      : `Targets are not elevated, so the shortfall looks more execution-driven than planning-driven.`;
  }
  return deltaPct >= 0
    ? `${roleLabel} is materially above better-performing peers, so it is a plausible contributor to weaker ${targetMetric}.`
    : `${roleLabel} differs materially from better-performing peers, which makes it a plausible contributor to weaker ${targetMetric}.`;
}

function insight(patternType: string, keyFinding: string, supportingMetrics: string[], possibleCause?: string, recommendedAction?: string, confidence = 0.72): AnalystInsight {
  return {
    pattern_type: patternType,
    key_finding: keyFinding,
    supporting_metrics: supportingMetrics,
    possible_cause: possibleCause,
    recommended_action: recommendedAction,
    confidence,
  };
}

function actionForDriver(role: string | undefined): string {
  if (role === "cost" || role === "expenses") return "Review cost structure, process waste, and supplier or operating spend in the affected segment.";
  if (role === "discount") return "Review discounting, pricing exceptions, and promotion strategy in the affected segment.";
  if (role === "salary" || role === "headcount" || role === "hours_worked") return "Check workload balance, staffing mix, and productivity expectations for the affected segment.";
  if (role === "inventory") return "Inspect inventory levels, replenishment timing, and operational bottlenecks for the affected segment.";
  if (role === "target") return "Compare results with plan assumptions and adjust targets or execution levers where needed.";
  return "Inspect the underlying operational driver in the affected segment and compare it with better-performing peers.";
}
function detectGroupedPatterns(
  query: StructuredQueryUsed,
  schema: SemanticSchemaMap,
  rows: Record<string, unknown>[]
): { patterns: DetectedPattern[]; insights: AnalystInsight[]; focusGroupKey?: string } {
  const patterns: DetectedPattern[] = [];
  const insights: AnalystInsight[] = [];
  const metric = query.metric_column;
  const secondaryMetric = query.secondary_metric_column;
  const comparison = query.secondary_dimension_column ? "group_label" : query.comparison_column;
  if (!metric || !comparison || rows.length === 0) return { patterns, insights };

  const metricValues = rows.map((row) => Number(row[metric] ?? row.value ?? 0)).filter(Number.isFinite);
  const metricP90 = percentileFromValues(metricValues, 90);
  const metricP75 = percentileFromValues(metricValues, 75);
  const metricP25 = percentileFromValues(metricValues, 25);

  if (secondaryMetric) {
    const secondaryValues = rows.map((row) => Number(row[secondaryMetric] ?? 0)).filter(Number.isFinite);
    const secondaryP25 = percentileFromValues(secondaryValues, 25);
    const role = primaryRole(schema, secondaryMetric);
    const impacted = rows.filter((row) => Number(row[metric] ?? 0) >= metricP75 && Number(row[secondaryMetric] ?? 0) <= secondaryP25);

    if (impacted.length > 0 && (query.intents.includes("profitability_analysis") || query.intents.includes("performance_analysis") || query.intents.includes("comparison_analysis"))) {
      const top = impacted[0];
      const entity = String(top[comparison]);
      patterns.push({
        type: "high_value_low_performance",
        label: "High value but poor performance",
        affected_entities: impacted.map((row) => String(row[comparison])),
        confidence: 0.82,
      });
      insights.push(insight(
        "high_value_low_performance",
        `${entity} delivers high ${metric} but weak ${secondaryMetric}.`,
        [`${metric}: ${fmt(Number(top[metric]))}`, `${secondaryMetric}: ${fmt(Number(top[secondaryMetric]))}`],
        role === "profit" ? `${secondaryMetric} is lagging despite strong ${metric}, which often points to cost, discount, or operational inefficiency.` : undefined,
        role === "profit" ? "Investigate cost, discount, and operating drivers in this segment before scaling it further." : undefined,
        0.82,
      ));
      return { patterns, insights, focusGroupKey: String(top.group_key ?? top[comparison]) };
    }

    const negativeRows = rows.filter((row) => Number(row[secondaryMetric] ?? 0) < 0);
    if (negativeRows.length > 0) {
      patterns.push({
        type: "negative_performance_metric",
        label: "Negative performance metric",
        affected_entities: negativeRows.map((row) => String(row[comparison])),
        confidence: 0.86,
      });
      const worst = negativeRows.sort((a, b) => Number(a[secondaryMetric] ?? 0) - Number(b[secondaryMetric] ?? 0))[0];
      insights.push(insight(
        "negative_performance_metric",
        `${String(worst[comparison])} has a negative ${secondaryMetric}.`,
        [`${secondaryMetric}: ${fmt(Number(worst[secondaryMetric]))}`, `${metric}: ${fmt(Number(worst[metric]))}`],
        "Negative profitability or performance usually indicates a cost, pricing, discount, or process-control issue.",
        "Prioritize root-cause checks on the affected segment before expanding volume there.",
        0.86,
      ));
      return { patterns, insights, focusGroupKey: String(worst.group_key ?? worst[comparison]) };
    }
  }

  const outlierRows = rows.filter((row) => Number(row[metric] ?? 0) >= metricP90 || Number(row[metric] ?? 0) <= metricP25);
  if (outlierRows.length > 0) {
    const top = outlierRows.sort((a, b) => Math.abs(Number(b[metric] ?? 0)) - Math.abs(Number(a[metric] ?? 0)))[0];
    patterns.push({
      type: "group_outlier",
      label: "Outlier group",
      affected_entities: [String(top[comparison])],
      confidence: 0.68,
    });
    insights.push(insight(
      "group_outlier",
      `${String(top[comparison])} stands out on ${metric}.`,
      [`${metric}: ${fmt(Number(top[metric]))}`, `Typical range: ${fmt(metricP25)} to ${fmt(metricP90)}`],
      undefined,
      "Compare this segment with the median group to confirm whether the difference is structural or temporary.",
      0.68,
    ));
  }

  return { patterns, insights };
}

function analyzeRootCauses(
  dataset: Record<string, unknown>[],
  profile: DatasetProfile,
  schema: SemanticSchemaMap,
  query: StructuredQueryUsed,
  focusGroupKey?: string
): AnalystInsight[] {
  if (!query.comparison_column || !focusGroupKey || query.driver_columns.length === 0) return [];
  const dimensions = [query.comparison_column, query.secondary_dimension_column].filter((value): value is string => Boolean(value));
  const targetMetric = query.secondary_metric_column ?? query.metric_column;
  if (!targetMetric) return [];

  const issueGroups = groupByDimensions(dataset, dimensions, targetMetric, query.aggregation === "count" ? defaultAggregationForMetric(targetMetric, schema) : query.aggregation, 50, "summary", false);
  const focusGroup = issueGroups.find((row) => row.key === focusGroupKey);
  const bestGroup = [...issueGroups].sort((a, b) => aggregateGroupedValue(b.stats, query.aggregation) - aggregateGroupedValue(a.stats, query.aggregation))[0];
  if (!focusGroup || !bestGroup) return [];

  const causes = query.driver_columns
    .map((driver) => {
      const aggregation = defaultAggregationForMetric(driver, schema);
      const grouped = groupByDimensions(dataset, dimensions, driver, aggregation, 50, "summary", true);
      const focusDriver = grouped.find((row) => row.key === focusGroupKey);
      const bestDriver = grouped.find((row) => row.key === bestGroup.key);
      const overall = aggregation === "avg"
        ? averageValues(dataset, driver, { purpose: "summary" })
        : aggregation === "count"
          ? countValues(dataset, driver, { purpose: "summary" })
          : sumValues(dataset, driver, { purpose: "summary" });
      const focusValue = focusDriver ? aggregateGroupedValue(focusDriver.stats, aggregation) : 0;
      const benchmark = bestDriver ? aggregateGroupedValue(bestDriver.stats, aggregation) : overall;
      const deltaPct = benchmark === 0 ? 0 : ((focusValue - benchmark) / Math.abs(benchmark)) * 100;
      const corrValue = profile.column_stats[targetMetric]?.correlation?.[driver] ?? calculateCorrelation(dataset, targetMetric, driver);
      const corr = Math.abs(corrValue);
      return {
        driver,
        focusValue,
        benchmark,
        deltaPct,
        corr,
        corrValue,
        role: primaryRole(schema, driver),
      };
    })
    .filter((item) => Math.abs(item.deltaPct) >= 15 || item.corr >= 0.35)
    .sort((a, b) => (Math.abs(b.deltaPct) + b.corr * 25) - (Math.abs(a.deltaPct) + a.corr * 25))
    .slice(0, 2);

  return causes.map((cause) => insight(
    "root_cause_driver",
    `${cause.driver} stands out in ${focusGroupKey} relative to stronger peers.`,
    [
      `${cause.driver}: ${fmt(cause.focusValue)} in ${focusGroupKey}`,
      `Benchmark: ${fmt(cause.benchmark)}`,
      `Delta: ${cause.deltaPct >= 0 ? "+" : ""}${cause.deltaPct.toFixed(1)}%`,
      ...(cause.corr >= 0.35 ? [`Correlation: ${cause.corrValue >= 0 ? "+" : ""}${cause.corrValue.toFixed(2)}`] : []),
    ],
    cause.corr >= 0.35
      ? `${explainDriverVariance(cause.role, cause.deltaPct, targetMetric)} ${cause.driver} also moves with ${targetMetric} in the row-level data.`
      : explainDriverVariance(cause.role, cause.deltaPct, targetMetric),
    actionForDriver(cause.role),
    clamp(0.62 + Math.min(Math.abs(cause.deltaPct) / 100, 0.2) + Math.min(cause.corr / 2, 0.15), 0.62, 0.9),
  ));
}

function findSeriesAnomalies(values: number[]): number[] {
  if (values.length < 6) return [];
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + ((value - mean) ** 2), 0) / values.length;
  const std = Math.sqrt(variance);
  if (std === 0) return [];
  return values
    .map((value, index) => ({ index, z: Math.abs((value - mean) / std) }))
    .filter((item) => item.z >= 2.1)
    .map((item) => item.index);
}

function forecastNextValue(values: number[]): number | null {
  if (values.length < 4) return null;
  const deltas = values.slice(1).map((value, index) => value - values[index]);
  const window = deltas.slice(Math.max(0, deltas.length - 4));
  if (window.length === 0) return null;
  const avgDelta = window.reduce((sum, value) => sum + value, 0) / window.length;
  return round(values[values.length - 1] + avgDelta);
}

function detectTrendInsights(metric: string, series: Array<{ key: string; value: number; count: number }>, includeForecast: boolean): { patterns: DetectedPattern[]; insights: AnalystInsight[]; forecast?: number } {
  const values = series.map((point) => point.value);
  const trend = trendFromSeries(values);
  const patterns: DetectedPattern[] = [];
  const insights: AnalystInsight[] = [];

  if (Math.abs(trend.changePct) >= 8) {
    patterns.push({
      type: "rapid_trend_change",
      label: trend.changePct >= 0 ? "Rapid growth" : "Rapid decline",
      affected_entities: [series[0]?.key ?? "period"],
      confidence: 0.79,
    });
    insights.push(insight(
      "rapid_trend_change",
      `${metric} is ${trend.changePct >= 0 ? "rising" : "falling"} quickly over time.`,
      [`Overall change: ${trend.changePct >= 0 ? "+" : ""}${trend.changePct.toFixed(1)}%`, `Latest value: ${fmt(values[values.length - 1] ?? 0)}`],
      undefined,
      trend.changePct < 0 ? "Review recent drivers and the segments contributing most to the decline." : "Validate whether the current trajectory is sustainable and which segments are driving it.",
      0.79,
    ));
  }

  const anomalyIndexes = findSeriesAnomalies(values);
  if (anomalyIndexes.length > 0) {
    const point = series[anomalyIndexes[0]];
    patterns.push({
      type: "series_anomaly",
      label: "Anomalous period",
      affected_entities: [point?.key ?? "period"],
      confidence: 0.81,
    });
    insights.push(insight(
      "series_anomaly",
      `${metric} has an unusual spike or dip around ${point?.key}.`,
      [`Observed value: ${fmt(point?.value ?? 0)}`, `Points in series: ${series.length}`],
      "Unusual shifts often reflect a one-off event, data issue, or a sudden change in an underlying driver.",
      "Check the affected period against segment, driver, and filter breakdowns to isolate the cause.",
      0.81,
    ));
  }

  const forecast = includeForecast ? forecastNextValue(values) : null;
  if (forecast !== null) {
    insights.push(insight(
      "forecast_projection",
      `${metric} is projected to land near ${fmt(forecast)} in the next period if the recent trend continues.`,
      [`Latest actual: ${fmt(values[values.length - 1] ?? 0)}`, `Projected next value: ${fmt(forecast)}`],
      "This is a simple local trend projection, so it should be treated as directional rather than a full forecasting model.",
      "Use this as an early planning signal and validate it against business context before committing to targets.",
      0.67,
    ));
  }

  return { patterns, insights, forecast: forecast ?? undefined };
}

function buildExplanation(insights: AnalystInsight[], fallback: string): string {
  if (insights.length === 0) return fallback;
  const primary = insights[0];
  const support = primary.supporting_metrics.slice(0, 2).join("; ");
  return [
    primary.key_finding,
    support ? `Supporting metrics: ${support}.` : "",
    primary.possible_cause ? `Possible cause: ${primary.possible_cause}` : "",
    primary.recommended_action ? `Recommended action: ${primary.recommended_action}` : "",
  ].filter(Boolean).join(" ");
}

export function buildDatasetContextObject(
  profile: DatasetProfile | null,
  dataset: Record<string, unknown>[],
  activeFilters: Record<string, string[]>,
  isFiltered: boolean,
  totalRows: number,
  existingCharts: ChartData[] = []
): DatasetContextObject | null {
  if (!profile) return null;

  const schema = getSemanticSchema(profile);
  const columns = Object.keys(profile.column_stats);
  const columnTypes = Object.fromEntries(columns.map((column) => [column, profile.column_stats[column].type]));

  const summaryStats = Object.fromEntries(columns.map((column) => {
    const stats = profile.column_stats[column];
    if (stats.type === "numeric") {
      const aggregate = columnAggregate(dataset, column, { purpose: "summary", percentiles: [25, 50, 75, 90] });
      return [column, {
        sum: round(sumValues(dataset, column, { purpose: "summary" })),
        avg: round(averageValues(dataset, column, { purpose: "summary" })),
        median: aggregate.median,
        count: countValues(dataset, column, { purpose: "summary" }),
        p90: percentile(dataset, column, 90, { purpose: "summary" }),
        min: aggregate.min,
        max: aggregate.max,
      }];
    }
    if (stats.type === "categorical" || stats.type === "boolean") {
      return [column, {
        count: dataset.length,
        unique_values: stats.unique_values,
        top_values: stats.top_values?.slice(0, 5) ?? [],
      }];
    }
    if (stats.type === "date") {
      return [column, {
        min: stats.date_range?.min,
        max: stats.date_range?.max,
        granularity: stats.date_range?.granularity,
        span_days: stats.date_range?.spanDays,
      }];
    }
    return [column, { sample_values: stats.sample_values }];
  }));

  return {
    columns,
    column_types: columnTypes,
    summary_stats: summaryStats,
    correlations: schema.correlation_pairs,
    existing_charts: existingCharts.map((chart) => ({ title: chart.title, type: chart.type, xKey: chart.xKey, yKey: chart.yKey })),
    sample_rows: dataset.slice(0, 5),
    visible_rows: dataset.length,
    total_rows: totalRows,
    filtered: isFiltered,
    query_mode: getDatasetQueryMode(dataset),
    active_filters: Object.entries(activeFilters).filter(([, values]) => values.length > 0).map(([column, values]) => ({ column, values })),
    kpis: profile.feature_importance.filter((item) => profile.numeric_columns.includes(item.column)).slice(0, 8).map((item) => item.column),
    semantic_schema: schema,
  };
}
export function runAnalystWorkflow(
  question: string,
  profile: DatasetProfile | null,
  dataset: Record<string, unknown>[],
  activeFilters: Record<string, string[]>,
  isFiltered: boolean,
  totalRows: number,
  existingCharts: ChartData[] = []
): AnalystWorkflowResult | null {
  if (!profile || dataset.length === 0) return null;

  const schema = getSemanticSchema(profile);
  const datasetContext = buildDatasetContextObject(profile, dataset, activeFilters, isFiltered, totalRows, existingCharts);
  if (!datasetContext) return null;

  const { queryUsed, warnings, explicitChart } = planAnalystQuery(question, profile);
  let resultTable: Record<string, unknown>[] = [];
  let chartRequest: ChatChartRequest | null = null;
  let insights: AnalystInsight[] = [];
  let patterns: DetectedPattern[] = [];
  let explanation = "";

  const metric = queryUsed.metric_column;
  const secondaryMetric = queryUsed.secondary_metric_column;
  const comparison = queryUsed.comparison_column;
  const timeColumn = queryUsed.time_column;
  const dimensions = [comparison, queryUsed.secondary_dimension_column].filter((value): value is string => Boolean(value));

  if (queryUsed.intent === "correlation_analysis" && metric && secondaryMetric && validateColumn(profile, metric) && validateColumn(profile, secondaryMetric)) {
    const correlation = profile.column_stats[metric]?.correlation?.[secondaryMetric] ?? calculateCorrelation(dataset, metric, secondaryMetric);
    const direction = correlation >= 0 ? "positive" : "negative";
    const strength = Math.abs(correlation) >= 0.7 ? "strong" : Math.abs(correlation) >= 0.45 ? "moderate" : "weak";
    resultTable = [{ metric_1: metric, metric_2: secondaryMetric, correlation, direction, strength }];
    patterns.push({ type: "correlation", label: `${strength} ${direction} correlation`, affected_entities: [metric, secondaryMetric], confidence: 0.8 });
    insights.push(insight(
      "correlation",
      `${metric} and ${secondaryMetric} show a ${strength} ${direction} relationship.`,
      [`Correlation coefficient: ${correlation.toFixed(2)}`],
      Math.abs(correlation) >= 0.45 ? `${secondaryMetric} moves with ${metric}, so it is a plausible driver or companion metric.` : undefined,
      "Use a scatter plot and segment-level drilldowns to confirm whether the relationship is consistent across groups.",
      Math.abs(correlation) >= 0.45 ? 0.8 : 0.64,
    ));
    chartRequest = {
      chart_type: explicitChart || "scatter",
      x_axis: metric,
      y_axis: secondaryMetric,
      aggregation: "avg",
      title: `${secondaryMetric} vs ${metric}`,
      reason: "metric-vs-metric questions default to scatter plots",
    };
    explanation = buildExplanation(insights, `${metric} and ${secondaryMetric} show a ${direction} relationship.`);
  } else if ((queryUsed.intent === "trend_analysis" || queryUsed.intent === "forecasting" || queryUsed.intent === "anomaly_detection") && metric && timeColumn && validateColumn(profile, metric) && validateColumn(profile, timeColumn)) {
    const series = buildTimeSeries(dataset, timeColumn, metric, 48);
    const trendInfo = detectTrendInsights(metric, series, queryUsed.intent === "forecasting");
    patterns = trendInfo.patterns;
    insights = trendInfo.insights;
    resultTable = series.slice(-12).map((point) => ({ [timeColumn]: point.key, [metric]: round(point.value), count: point.count }));
    if (trendInfo.forecast !== undefined) {
      resultTable = [...resultTable, { [timeColumn]: "Forecast (next)", [metric]: trendInfo.forecast, count: null }];
    }
    chartRequest = {
      chart_type: explicitChart === "scatter" ? "line" : (explicitChart || "line"),
      x_axis: timeColumn,
      y_axis: metric,
      aggregation: queryUsed.aggregation === "count" ? defaultAggregationForMetric(metric, schema) : queryUsed.aggregation,
      title: `${metric} over time`,
      reason: "time-series analysis defaults to a line chart",
    };
    explanation = buildExplanation(insights, `${metric} trend analyzed over ${timeColumn}.`);
  } else if (queryUsed.intent === "distribution_analysis" && metric && validateColumn(profile, metric) && (!comparison || comparison === timeColumn)) {
    const bins = buildHistogramBins(dataset, metric);
    resultTable = bins.map((bin) => ({ range: bin.range, count: bin.count }));
    const stats = profile.column_stats[metric];
    if ((stats.outliers?.count ?? 0) > 0) {
      patterns.push({ type: "distribution_outliers", label: "Outlier-heavy distribution", affected_entities: [metric], confidence: 0.74 });
      insights.push(insight(
        "distribution_outliers",
        `${metric} has a spread with visible outliers.`,
        [`Outlier count: ${stats.outliers?.count ?? 0}`, `P90: ${fmt(stats.p90 ?? 0)}`, `Median: ${fmt(stats.median ?? 0)}`],
        stats.distribution?.shape ? `The column looks ${stats.distribution.shape.replace(/_/g, " ")}, which suggests the distribution is not symmetric.` : undefined,
        "Use median and percentile views alongside the histogram before setting thresholds or targets.",
        0.74,
      ));
    }
    chartRequest = {
      chart_type: explicitChart || "histogram",
      x_axis: metric,
      y_axis: SYNTHETIC_COUNT_AXIS,
      aggregation: "count",
      title: `${metric} distribution`,
      reason: "distribution analysis defaults to a histogram for numeric measures",
    };
    explanation = buildExplanation(insights, `${metric} distribution computed across the visible dataset.`);
  } else if ((comparison && validateColumn(profile, comparison)) || dimensions.length > 0) {
    const groupDimensions = dimensions.length > 0 ? dimensions : [comparison!];
    const valueColumn = metric && validateColumn(profile, metric) ? metric : comparison!;
    const aggregation = queryUsed.aggregation === "count" && metric ? defaultAggregationForMetric(metric, schema) : queryUsed.aggregation;
    const groupedPrimary = groupByDimensions(dataset, groupDimensions, valueColumn, aggregation, 15, queryUsed.intent === "root_cause_analysis" ? "summary" : "visualization", !wantsLowerValues(question));
    const groupedSecondary = secondaryMetric && validateColumn(profile, secondaryMetric)
      ? groupByDimensions(dataset, groupDimensions, secondaryMetric, queryUsed.aggregation === "count" ? defaultAggregationForMetric(secondaryMetric, schema) : queryUsed.aggregation, 15, "summary", !wantsLowerValues(question))
      : [];
    const secondaryLookup = new Map(groupedSecondary.map((row) => [row.key, row]));

    resultTable = groupedPrimary.map((group) => {
      const row: Record<string, unknown> = {
        ...group.labels,
        group_key: group.key,
        group_label: group.key,
        [metric ?? "value"]: round(aggregateGroupedValue(group.stats, aggregation)),
        avg: round(group.stats.avg),
        count: group.stats.count,
      };
      if (secondaryMetric) {
        const secondary = secondaryLookup.get(group.key);
        row[secondaryMetric] = round(aggregateGroupedValue(secondary?.stats ?? group.stats, queryUsed.aggregation));
      }
      return row;
    });

    const detected = detectGroupedPatterns(queryUsed, schema, resultTable);
    patterns = detected.patterns;
    insights = detected.insights;
    if (detected.focusGroupKey) {
      insights = [...insights, ...analyzeRootCauses(dataset, profile, schema, queryUsed, detected.focusGroupKey)];
    } else if (queryUsed.intents.includes("root_cause_analysis")) {
      const weakest = resultTable[0]?.group_key ? String(resultTable[0].group_key) : undefined;
      insights = [...insights, ...analyzeRootCauses(dataset, profile, schema, queryUsed, weakest)];
    }

    const chartGrouping = chooseChartGrouping(question, profile, schema, comparison ?? groupDimensions[0], groupDimensions[1]);
    if (chartGrouping.warning) warnings.push(chartGrouping.warning);
    const chartType = chooseChartType(explicitChart, queryUsed.intents, metric, secondaryMetric, chartGrouping.xAxis ?? comparison, timeColumn, queryUsed.aggregation) || "bar";
    const chartDimensions = [chartGrouping.xAxis ?? comparison ?? groupDimensions[0], chartGrouping.breakdownAxis].filter((value): value is string => Boolean(value));
    chartRequest = chartType ? {
      chart_type: chartType,
      x_axis: chartGrouping.xAxis ?? comparison ?? groupDimensions[0],
      y_axis: chartType === "pie" && !metric ? SYNTHETIC_COUNT_AXIS : (metric ?? valueColumn),
      secondary_y_axis: secondaryMetric,
      aggregation: aggregation,
      title: secondaryMetric ? `${metric} and ${secondaryMetric} by ${chartDimensions.join(" / ")}` : `${metric ?? valueColumn} by ${chartDimensions.join(" / ")}`,
      reason: secondaryMetric ? "comparison analysis uses multi-metric grouped views" : "metric by category defaults to a bar-style comparison",
      breakdown_axis: chartGrouping.breakdownAxis,
    } : null;

    explanation = buildExplanation(
      insights,
      resultTable[0]
        ? `${String(resultTable[0][comparison ?? groupDimensions[0]])} is currently the leading group in the visible data.`
        : `No grouped results were found for ${metric ?? valueColumn}.`
    );
  } else if (metric && validateColumn(profile, metric)) {
    const aggregate = columnAggregate(dataset, metric, { purpose: "summary", percentiles: [90] });
    resultTable = [{ metric, sum: round(sumValues(dataset, metric, { purpose: "summary" })), avg: round(averageValues(dataset, metric, { purpose: "summary" })), median: round(aggregate.median), count: countValues(dataset, metric, { purpose: "summary" }), p90: percentile(dataset, metric, 90, { purpose: "summary" }) }];
    insights.push(insight(
      "summary_metric",
      `${metric} summarizes to ${fmt(aggregate.sum)} in the visible data.`,
      [`Average: ${fmt(aggregate.avg)}`, `Median: ${fmt(aggregate.median)}`, `P90: ${fmt(aggregate.percentiles.p90 ?? 0)}`],
      undefined,
      "Break this metric down by a business dimension if you want to see where the biggest contributions or issues come from.",
      0.68,
    ));
    explanation = buildExplanation(insights, `${metric} totals ${fmt(aggregate.sum)} with an average of ${fmt(aggregate.avg)}.`);
  } else {
    explanation = `I could not map that question to a strong metric or grouping in this dataset. Available measures include ${schema.measures.slice(0, 6).join(", ") || profile.numeric_columns.slice(0, 6).join(", ")}.`;
    warnings.push("The assistant could not confidently map the question to the current schema.");
  }

  resultTable = resultTable.map((row) => {
    const next = { ...row };
    if (!(queryUsed.secondary_dimension_column || queryUsed.intents.includes("root_cause_analysis"))) {
      delete next.group_key;
      delete next.group_label;
    }
    return next;
  });

  if (chartRequest && !validateChartRequest(profile, chartRequest)) {
    warnings.push("Generated chart request failed validation and was removed.");
    chartRequest = null;
  }

  const confidence = clamp(
    0.28
      + (queryUsed.intents.length * 0.07)
      + (queryUsed.validated_columns.length * 0.06)
      + (insights.length > 0 ? 0.16 : 0.04)
      + (chartRequest ? 0.12 : 0)
      - (warnings.length * 0.08),
    0.22,
    0.97
  );

  const response: AnalystResponseEnvelope = {
    explanation: isFiltered ? `${explanation} This answer reflects the currently filtered dataset view.` : explanation,
    query_used: queryUsed,
    result_table: resultTable,
    chart_request: chartRequest,
    confidence_score: round(confidence),
    warnings,
    insights,
    detected_patterns: patterns,
  };

  const prompt = [
    "DATASET CONTEXT OBJECT:",
    JSON.stringify(datasetContext, null, 2),
    "",
    "LOCAL STRUCTURED RESPONSE OBJECT:",
    JSON.stringify(response, null, 2),
    "",
    "RULES:",
    "- Use only real columns listed in dataset context.",
    "- The semantic schema map is the source of truth for dimensions, measures, time columns, drivers, and performance metrics.",
    "- Do not invent filters, metrics, or unsupported chart types.",
    "- Prefer the local structured response when answering.",
  ].join("\n");

  return { datasetContext, response, prompt };
}

export function buildDataContext(
  profile: DatasetProfile | null,
  dataset: Record<string, unknown>[],
  activeFilters: Record<string, string[]>,
  isFiltered: boolean,
  totalRows: number,
  existingCharts: ChartData[] = []
): string {
  const context = buildDatasetContextObject(profile, dataset, activeFilters, isFiltered, totalRows, existingCharts);
  return context ? JSON.stringify(context, null, 2) : "No dataset loaded.";
}

function validateChartRequest(profile: DatasetProfile, request: ChatChartRequest): boolean {
  if (!SUPPORTED_CHART_TYPES.has(request.chart_type)) return false;
  if (request.chart_type === "histogram") return validateColumn(profile, request.x_axis);
  if (request.breakdown_axis && !validateColumn(profile, request.breakdown_axis)) return false;
  return validateColumn(profile, request.x_axis) && validateMetricAxis(profile, request.y_axis) && (!request.secondary_y_axis || validateColumn(profile, request.secondary_y_axis));
}

function stableAssistantChartId(prompt: string, request: ChatChartRequest): string {
  const seed = `${prompt}|${request.chart_type}|${request.x_axis}|${request.y_axis}|${request.secondary_y_axis ?? ""}|${request.breakdown_axis ?? ""}|${request.aggregation}`;
  let hash = 0;
  for (let index = 0; index < seed.length; index++) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  }
  return `ai-${hash.toString(36)}`;
}

export function buildDynamicAssistantChart(
  request: ChatChartRequest,
  dataset: Record<string, unknown>[],
  profile: DatasetProfile | null,
  prompt: string,
  response: AnalystResponseEnvelope
): ChartData | null {
  if (!profile || dataset.length === 0 || !validateChartRequest(profile, request)) return null;

  const assistantMeta = {
    id: stableAssistantChartId(prompt, request),
    prompt,
    pinned: false,
    generatedAt: new Date().toISOString(),
  };

  if (request.chart_type === "line") {
    const series = buildTimeSeries(dataset, request.x_axis, request.y_axis, 48);
    return {
      title: request.title || `${request.y_axis} by ${request.x_axis}`,
      type: "line",
      data: series.map((point) => ({ [request.x_axis]: point.key, [request.y_axis]: round(point.value), count: point.count })),
      xKey: request.x_axis,
      yKey: request.y_axis,
      description: response.explanation,
      _assistantGenerated: true,
      _assistantMeta: assistantMeta,
    };
  }

  if (request.chart_type === "scatter") {
    const data = dataset
      .map((row) => ({ [request.x_axis]: toNumeric(row[request.x_axis]), [request.y_axis]: toNumeric(row[request.y_axis]) }))
      .filter((row) => row[request.x_axis] !== null && row[request.y_axis] !== null)
      .slice(0, 600)
      .map((row) => ({ [request.x_axis]: row[request.x_axis], [request.y_axis]: row[request.y_axis] }));
    return {
      title: request.title || `${request.y_axis} vs ${request.x_axis}`,
      type: "scatter",
      data,
      xKey: request.x_axis,
      yKey: request.y_axis,
      description: response.explanation,
      _assistantGenerated: true,
      _assistantMeta: assistantMeta,
    };
  }

  if (request.chart_type === "histogram") {
    const bins = buildHistogramBins(dataset, request.x_axis);
    return {
      title: request.title || `${request.x_axis} distribution`,
      type: "histogram",
      data: bins.map((bin) => ({ range: bin.range, count: bin.count })),
      xKey: "range",
      yKey: "count",
      description: response.explanation,
      _assistantGenerated: true,
      _assistantMeta: assistantMeta,
    };
  }

  const dimensions = [request.x_axis, request.breakdown_axis].filter((value): value is string => Boolean(value));
  const baseMetric = request.y_axis === SYNTHETIC_COUNT_AXIS ? dimensions[0] : request.y_axis;
  const groupedPrimary = groupByDimensions(dataset, dimensions, baseMetric, request.aggregation, request.chart_type === "pie" || request.chart_type === "donut" ? 10 : 12, "visualization");

  if (request.chart_type === "grouped_bar" && request.secondary_y_axis && validateColumn(profile, request.secondary_y_axis)) {
    const groupedSecondary = groupByDimensions(dataset, dimensions, request.secondary_y_axis, request.aggregation, 12, "visualization");
    const secondaryLookup = new Map(groupedSecondary.map((row) => [row.key, row]));
    const xKey = request.breakdown_axis ? COMPOSITE_GROUP_KEY : request.x_axis;
    return {
      title: request.title || `${request.y_axis} and ${request.secondary_y_axis} by ${request.x_axis}`,
      type: "grouped_bar",
      data: groupedPrimary.map((row) => ({
        [xKey]: row.key,
        [request.y_axis]: round(aggregateGroupedValue(row.stats, request.aggregation)),
        [request.secondary_y_axis!]: round(aggregateGroupedValue(secondaryLookup.get(row.key)?.stats ?? row.stats, request.aggregation)),
      })),
      xKey,
      yKeys: [request.y_axis, request.secondary_y_axis],
      description: response.explanation,
      _assistantGenerated: true,
      _assistantMeta: assistantMeta,
    };
  }

  const xKey = request.breakdown_axis ? COMPOSITE_GROUP_KEY : request.x_axis;
  return {
    title: request.title || `${request.y_axis} by ${request.x_axis}`,
    type: request.chart_type as ChartData["type"],
    data: groupedPrimary.map((row) => ({
      [xKey]: row.key,
      [request.y_axis]: round(aggregateGroupedValue(row.stats, request.aggregation, request.percentile_value ?? 90)),
    })),
    xKey,
    yKey: request.y_axis,
    description: response.explanation,
    _assistantGenerated: true,
    _assistantMeta: assistantMeta,
  };
}




