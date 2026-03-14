import { columnAggregate, groupBy, type ColumnAgg, type GroupByResult } from "./queryLayer";
import type { DatasetProfile } from "./dataset-profiler";
import type { AutoKPI } from "./kpiEngine";
import type { AnomalyDetectionResult, AnomalyInsight } from "./anomalyDetectionEngine";
import type { SegmentationResult, SegmentInsight } from "./segmentationEngine";
import type { ForecastResult } from "./forecastingEngine";
import type { Insight, InsightSourceReference, InsightType, StructuredInsight } from "./insightEngine";
import type { RelationshipSummary } from "./scalableAnalytics";

export interface AIInsightEngineInput {
  profile: DatasetProfile;
  statisticalInsights: Array<StructuredInsight | Insight>;
  kpis: AutoKPI[];
  anomalies?: AnomalyDetectionResult[];
  segmentation?: SegmentationResult | null;
  correlations?: RelationshipSummary[];
  forecasts?: ForecastResult[];
  dataset?: Record<string, any>[];
  maxInsights?: number;
}

export interface AIInsight {
  id: string;
  metric: string;
  insight_type: InsightType;
  observation: string;
  evidence: {
    statistical_insight: Record<string, any>;
    kpi?: {
      label: string;
      value: number;
      formattedValue: string;
      importanceScore: number;
    };
    anomalies?: Array<{
      type: string;
      severity_score: number;
      time_period?: string;
      category?: string;
      explanation: string;
    }>;
    segmentation?: Array<{
      type: string;
      category_column: string;
      segment_name: string;
      impact_score: number;
      explanation: string;
    }>;
    correlations?: Array<{
      column_a: string;
      column_b: string;
      pearson: number;
      strength: string;
      direction: string;
    }>;
    forecast?: {
      model: string;
      trend: string;
      growth_rate: number;
      confidence: number;
      next_periods: Array<{ period: string; forecast: number; lower: number; upper: number }>;
    };
    query_summary?: {
      aggregate: ColumnAgg;
      top_groups?: GroupByResult[];
    };
  };
  explanation: string;
  business_interpretation: string;
  confidence: number;
  follow_up_questions: string[];
  impact_score: number;
  novelty_score: number;
  statistical_significance: number;
  referenced_columns: string[];
  referenced_metrics: string[];
  source_references: InsightSourceReference[];
  verified: boolean;
  validation_errors: string[];
}

export interface AIInsightPromptPayload {
  schema: {
    columns: string[];
    numeric_columns: string[];
    categorical_columns: string[];
    date_columns: string[];
  };
  grounded_insights: Array<{
    metric: string;
    insight_type: InsightType;
    observation: string;
    evidence: AIInsight["evidence"];
    source_references: InsightSourceReference[];
    allowed_columns: string[];
    allowed_metrics: string[];
  }>;
  instructions: string;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function normalize(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function metricMatches(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const left = normalize(a);
  const right = normalize(b);
  return left === right || left.includes(right) || right.includes(left);
}

function unique<T>(values: T[]): T[] {
  return Array.from(new Set(values));
}

function normalizeStructuredInsight(insight: StructuredInsight | Insight, index: number): StructuredInsight {
  if ("insightType" in insight) {
    return insight;
  }

  const metric = insight.metric || insight.chartTitle || "metric";
  const referenceId = insight.sourceReferences?.[0]?.referenceId || `legacy-insight-${index}`;
  const evidence = insight.evidence || insight.supportingData || {};
  const columns = insight.sourceReferences?.flatMap((reference) => reference.columns) || [];

  return {
    id: referenceId,
    metric,
    insightType: insight.type,
    chartTitle: insight.chartTitle,
    chartType: "derived",
    headline: insight.headline,
    message: insight.message,
    observation: insight.observation || insight.message,
    evidence,
    explanation: insight.explanation || insight.message,
    cause: insight.cause,
    severity: insight.severity,
    confidenceScore: insight.confidenceScore ?? 0.5,
    impactScore: insight.impactScore ?? 50,
    noveltyScore: insight.noveltyScore ?? 40,
    statisticalSignificance: insight.statisticalSignificance ?? 0.5,
    supportingData: insight.supportingData || {},
    sourceReferences: insight.sourceReferences || [{
      sourceType: "statistical_insight",
      referenceId,
      metric,
      columns,
      evidence,
    }],
    columns: unique(columns),
  };
}

function findRelatedKPI(metric: string, kpis: AutoKPI[]): AutoKPI | undefined {
  return kpis.find((kpi) => metricMatches(kpi.column, metric) || metricMatches(kpi.label, metric));
}

function findRelatedAnomalies(metric: string, anomalies: AnomalyDetectionResult[] | undefined): AnomalyInsight[] {
  if (!anomalies?.length) return [];
  return anomalies
    .flatMap((result) => result.insights)
    .filter((insight) => metricMatches(insight.affectedMetric, metric) || metricMatches(insight.timePeriod, metric));
}

function findRelatedSegmentation(metric: string, segmentation: SegmentationResult | null | undefined): SegmentInsight[] {
  if (!segmentation) return [];
  return segmentation.insights.filter((insight) => metricMatches(insight.metricColumn, metric));
}

function findRelatedCorrelations(metric: string, correlations: RelationshipSummary[] | undefined): RelationshipSummary[] {
  if (!correlations?.length) return [];
  return correlations.filter((relationship) => metricMatches(relationship.columnA, metric) || metricMatches(relationship.columnB, metric));
}

function findRelatedForecast(metric: string, forecasts: ForecastResult[] | undefined): ForecastResult | undefined {
  return forecasts?.find((forecast) => metricMatches(forecast.metric, metric));
}

function buildQueryEvidence(
  dataset: Record<string, any>[] | undefined,
  profile: DatasetProfile,
  metric: string,
  segmentation: SegmentationResult | null | undefined
): AIInsight["evidence"]["query_summary"] | undefined {
  if (!dataset?.length || !profile.numeric_columns.some((column) => metricMatches(column, metric))) return undefined;

  const aggregate = columnAggregate(dataset, metric, { purpose: "summary", percentiles: [10, 25, 75, 90] });
  const topDimension = segmentation?.recommendedDimensions?.[0] || profile.categorical_columns[0];
  if (!topDimension) {
    return { aggregate };
  }

  const topGroups = groupBy(dataset, topDimension, metric, {
    purpose: "summary",
    limit: 3,
    sortBy: "sum",
    descending: true,
  }).slice(0, 3);

  return { aggregate, top_groups: topGroups };
}

function buildSourceReferences(
  insight: StructuredInsight,
  kpi: AutoKPI | undefined,
  anomalies: AnomalyInsight[],
  segmentation: SegmentInsight[],
  correlations: RelationshipSummary[],
  forecast: ForecastResult | undefined
): InsightSourceReference[] {
  const refs: InsightSourceReference[] = [...insight.sourceReferences];

  if (kpi) {
    refs.push({
      sourceType: "kpi",
      referenceId: `kpi-${normalize(kpi.id || kpi.label).replace(/\s+/g, "-")}`,
      metric: kpi.column,
      columns: [kpi.column],
      evidence: {
        label: kpi.label,
        value: kpi.value,
        formatted_value: kpi.formattedValue,
        importance_score: kpi.importanceScore,
      },
    });
  }

  anomalies.slice(0, 2).forEach((anomaly, index) => {
    refs.push({
      sourceType: "anomaly",
      referenceId: `anomaly-${normalize(anomaly.affectedMetric).replace(/\s+/g, "-")}-${index}`,
      metric: anomaly.affectedMetric,
      columns: unique([anomaly.affectedMetric, anomaly.category, anomaly.timePeriod].filter((value): value is string => !!value)),
      evidence: {
        type: anomaly.type,
        severity_score: anomaly.severityScore,
        time_period: anomaly.timePeriod,
        category: anomaly.category,
      },
    });
  });

  segmentation.slice(0, 2).forEach((segment, index) => {
    refs.push({
      sourceType: "segmentation",
      referenceId: `segment-${normalize(segment.segmentName).replace(/\s+/g, "-")}-${index}`,
      metric: segment.metricColumn,
      columns: [segment.metricColumn, segment.categoryColumn],
      evidence: {
        type: segment.type,
        segment_name: segment.segmentName,
        impact_score: segment.impactScore,
      },
    });
  });

  correlations.slice(0, 2).forEach((relationship, index) => {
    refs.push({
      sourceType: "correlation",
      referenceId: `corr-${normalize(relationship.columnA).replace(/\s+/g, "-")}-${normalize(relationship.columnB).replace(/\s+/g, "-")}-${index}`,
      metric: metricMatches(relationship.columnA, insight.metric) ? relationship.columnA : relationship.columnB,
      columns: [relationship.columnA, relationship.columnB],
      evidence: {
        pearson: relationship.pearson,
        strength: relationship.strength,
        direction: relationship.direction,
      },
    });
  });

  if (forecast) {
    refs.push({
      sourceType: "forecast",
      referenceId: `forecast-${normalize(forecast.metric).replace(/\s+/g, "-")}`,
      metric: forecast.metric,
      columns: [forecast.metric, forecast.timeColumn],
      evidence: {
        model: forecast.model,
        trend: forecast.trend,
        growth_rate: forecast.growthRate,
        confidence: forecast.confidence,
      },
    });
  }

  return refs;
}

function buildExplanation(
  insight: StructuredInsight,
  anomalies: AnomalyInsight[],
  segments: SegmentInsight[],
  correlations: RelationshipSummary[],
  forecast: ForecastResult | undefined
): string {
  const parts = [insight.explanation || insight.observation];

  const topSegment = segments[0];
  if (topSegment) {
    if (topSegment.type === "top_performer") {
      parts.push(`${topSegment.segmentName} stands out in ${topSegment.categoryColumn}, which supports the observed movement in ${insight.metric}.`);
    } else if (topSegment.type === "underperformer") {
      parts.push(`${topSegment.segmentName} is underperforming within ${topSegment.categoryColumn}, making it a likely contributor to the change in ${insight.metric}.`);
    } else {
      parts.push(`${topSegment.segmentName} contributes materially to ${insight.metric}, so segment mix is likely part of the story.`);
    }
  }

  const strongestAnomaly = anomalies[0];
  if (strongestAnomaly) {
    const location = strongestAnomaly.timePeriod || strongestAnomaly.category;
    parts.push(`The anomaly detector also flagged ${insight.metric}${location ? ` at ${location}` : ""}, reinforcing that the pattern is statistically meaningful.`);
  }

  const strongestCorrelation = correlations[0];
  if (strongestCorrelation) {
    const driver = metricMatches(strongestCorrelation.columnA, insight.metric) ? strongestCorrelation.columnB : strongestCorrelation.columnA;
    parts.push(`${driver} has a ${strongestCorrelation.strength} ${strongestCorrelation.direction} relationship with ${insight.metric}, so it is a plausible driver to inspect next.`);
  }

  if (forecast && (insight.insightType === "trend" || insight.insightType === "seasonality")) {
    parts.push(`The forecast remains ${forecast.trend} with ${Math.round(forecast.confidence * 100)}% confidence, suggesting the pattern may continue if conditions stay similar.`);
  }

  return parts.join(" ");
}

function buildBusinessInterpretation(
  insight: StructuredInsight,
  segments: SegmentInsight[],
  correlations: RelationshipSummary[],
  forecast: ForecastResult | undefined
): string {
  if (insight.insightType === "drop" || insight.insightType === "outlier") {
    if (segments[0]) {
      return `Performance risk appears concentrated in ${segments[0].segmentName}, so remediation should start there before it spreads into the broader metric.`;
    }
    return `This movement is material enough to affect planning, so it should be treated as an operational or commercial risk until explained.`;
  }

  if (insight.insightType === "trend") {
    if (segments[0]?.type === "top_performer") {
      return `The current trend appears to be amplified by ${segments[0].segmentName}, which is a strong candidate for scaling or targeted investment.`;
    }
    if (forecast) {
      return `Because the forecast remains ${forecast.trend}, teams can use this signal for near-term planning instead of treating it as a one-period anomaly.`;
    }
    return `The trend is persistent enough to inform planning, not just retrospective reporting.`;
  }

  if (insight.insightType === "relationship" && correlations[0]) {
    const relation = correlations[0];
    const driver = metricMatches(relation.columnA, insight.metric) ? relation.columnB : relation.columnA;
    return `${driver} should be monitored alongside ${insight.metric}, because changes in one are likely to show up in the other.`;
  }

  if (insight.insightType === "seasonality") {
    return `This looks like a recurring cycle, so staffing, inventory, or campaign timing can be planned around the expected peaks and troughs.`;
  }

  if (insight.insightType === "segmentation" && segments[0]) {
    return `A relatively small segment appears to drive an outsized share of performance, so segment-level strategy will matter more than broad averages.`;
  }

  return `This signal is strong enough to guide follow-up analysis and prioritize where teams should investigate next.`;
}

function buildFollowUpQuestions(
  insight: StructuredInsight,
  profile: DatasetProfile,
  anomalies: AnomalyInsight[],
  segments: SegmentInsight[],
  correlations: RelationshipSummary[],
  forecast: ForecastResult | undefined
): string[] {
  const questions: string[] = [];
  const topSegment = segments[0];
  const topAnomaly = anomalies[0];
  const topCorrelation = correlations[0];

  if (topSegment) {
    questions.push(`How does ${insight.metric} compare across ${topSegment.categoryColumn}, and what makes ${topSegment.segmentName} different?`);
  }

  if (topAnomaly) {
    const location = topAnomaly.timePeriod || topAnomaly.category;
    questions.push(`What changed around ${location || "the flagged period"} to explain the ${topAnomaly.type} in ${insight.metric}?`);
  }

  if (topCorrelation) {
    const driver = metricMatches(topCorrelation.columnA, insight.metric) ? topCorrelation.columnB : topCorrelation.columnA;
    questions.push(`How does ${driver} move with ${insight.metric} across time and segments?`);
  }

  if (forecast) {
    questions.push(`How do actuals compare with the next forecast periods for ${insight.metric}?`);
  }

  if (questions.length === 0 && profile.time_series.primary_date_column) {
    questions.push(`How has ${insight.metric} evolved over ${profile.time_series.primary_date_column}?`);
  }

  if (questions.length === 0 && profile.categorical_columns[0]) {
    questions.push(`Which ${profile.categorical_columns[0]} groups drive most of ${insight.metric}?`);
  }

  return unique(questions).slice(0, 3);
}

function validateAIInsightOutput(insight: AIInsight, profile: DatasetProfile): string[] {
  const schemaColumns = new Set(Object.keys(profile.column_stats).map((column) => normalize(column)));
  const schemaMetrics = new Set([...profile.numeric_columns, ...profile.categorical_columns, ...profile.date_columns, ...profile.boolean_columns].map((column) => normalize(column)));
  const errors: string[] = [];

  if (!schemaMetrics.has(normalize(insight.metric))) {
    errors.push(`Unknown metric: ${insight.metric}`);
  }

  for (const column of insight.referenced_columns) {
    if (!schemaColumns.has(normalize(column))) {
      errors.push(`Unknown referenced column: ${column}`);
    }
  }

  for (const metric of insight.referenced_metrics) {
    if (!schemaMetrics.has(normalize(metric))) {
      errors.push(`Unknown referenced metric: ${metric}`);
    }
  }

  if (!insight.source_references.some((reference) => reference.sourceType === "statistical_insight")) {
    errors.push("Missing underlying statistical insight reference.");
  }

  if (!insight.follow_up_questions.length) {
    errors.push("Missing follow-up questions.");
  }

  return unique(errors);
}

function confidenceFor(
  insight: StructuredInsight,
  kpi: AutoKPI | undefined,
  anomalies: AnomalyInsight[],
  segments: SegmentInsight[],
  correlations: RelationshipSummary[],
  forecast: ForecastResult | undefined,
  validationErrors: string[]
): number {
  let score = insight.confidenceScore;
  if (kpi) score += 0.03;
  if (anomalies.length > 0) score += 0.05;
  if (segments.length > 0) score += 0.06;
  if (correlations.length > 0) score += 0.05;
  if (forecast) score += 0.04;
  if (validationErrors.length > 0) score -= 0.08 * validationErrors.length;
  return clamp(Math.round(score * 100) / 100, 0.1, 0.99);
}

function rankInsights(insights: AIInsight[]): AIInsight[] {
  return [...insights].sort((a, b) => {
    const scoreA = a.impact_score * 0.45 + a.novelty_score * 0.25 + a.statistical_significance * 100 * 0.2 + a.confidence * 100 * 0.1;
    const scoreB = b.impact_score * 0.45 + b.novelty_score * 0.25 + b.statistical_significance * 100 * 0.2 + b.confidence * 100 * 0.1;
    return scoreB - scoreA;
  });
}

export function generateAIInsights(input: AIInsightEngineInput): AIInsight[] {
  const structuredInsights = input.statisticalInsights.map((insight, index) => normalizeStructuredInsight(insight, index));
  const correlations = input.correlations || input.profile.relationships || [];
  const results: AIInsight[] = [];

  for (const insight of structuredInsights) {
    const kpi = findRelatedKPI(insight.metric, input.kpis);
    const anomalies = findRelatedAnomalies(insight.metric, input.anomalies);
    const segments = findRelatedSegmentation(insight.metric, input.segmentation);
    const relatedCorrelations = findRelatedCorrelations(insight.metric, correlations);
    const forecast = findRelatedForecast(insight.metric, input.forecasts);
    const sourceReferences = buildSourceReferences(insight, kpi, anomalies, segments, relatedCorrelations, forecast);
    const referencedColumns = unique(sourceReferences.flatMap((reference) => reference.columns).filter(Boolean));
    const referencedMetrics = unique([insight.metric, ...sourceReferences.map((reference) => reference.metric)].filter(Boolean));
    const querySummary = buildQueryEvidence(input.dataset, input.profile, insight.metric, input.segmentation);

    const draft: AIInsight = {
      id: `ai-${insight.id}`,
      metric: insight.metric,
      insight_type: insight.insightType,
      observation: insight.observation,
      evidence: {
        statistical_insight: insight.evidence,
        kpi: kpi ? {
          label: kpi.label,
          value: round(kpi.value),
          formattedValue: kpi.formattedValue,
          importanceScore: round(kpi.importanceScore),
        } : undefined,
        anomalies: anomalies.slice(0, 2).map((anomaly) => ({
          type: anomaly.type,
          severity_score: anomaly.severityScore,
          time_period: anomaly.timePeriod,
          category: anomaly.category,
          explanation: anomaly.explanation,
        })),
        segmentation: segments.slice(0, 2).map((segment) => ({
          type: segment.type,
          category_column: segment.categoryColumn,
          segment_name: segment.segmentName,
          impact_score: round(segment.impactScore),
          explanation: segment.explanation,
        })),
        correlations: relatedCorrelations.slice(0, 2).map((relationship) => ({
          column_a: relationship.columnA,
          column_b: relationship.columnB,
          pearson: round(relationship.pearson),
          strength: relationship.strength,
          direction: relationship.direction,
        })),
        forecast: forecast ? {
          model: forecast.model,
          trend: forecast.trend,
          growth_rate: round(forecast.growthRate),
          confidence: round(forecast.confidence),
          next_periods: forecast.confidenceIntervals.slice(0, 3).map((point) => ({
            period: point.period,
            forecast: round(point.forecast),
            lower: round(point.lower),
            upper: round(point.upper),
          })),
        } : undefined,
        query_summary: querySummary,
      },
      explanation: buildExplanation(insight, anomalies, segments, relatedCorrelations, forecast),
      business_interpretation: buildBusinessInterpretation(insight, segments, relatedCorrelations, forecast),
      confidence: insight.confidenceScore,
      follow_up_questions: buildFollowUpQuestions(insight, input.profile, anomalies, segments, relatedCorrelations, forecast),
      impact_score: insight.impactScore,
      novelty_score: insight.noveltyScore,
      statistical_significance: insight.statisticalSignificance,
      referenced_columns: referencedColumns,
      referenced_metrics: referencedMetrics,
      source_references: sourceReferences,
      verified: false,
      validation_errors: [],
    };

    draft.validation_errors = validateAIInsightOutput(draft, input.profile);
    draft.confidence = confidenceFor(insight, kpi, anomalies, segments, relatedCorrelations, forecast, draft.validation_errors);
    draft.verified = draft.validation_errors.length === 0;
    results.push(draft);
  }

  return rankInsights(results).slice(0, input.maxInsights || 8);
}

export function buildAIInsightPromptPayload(input: AIInsightEngineInput): AIInsightPromptPayload {
  const insights = generateAIInsights(input).filter((insight) => insight.verified);
  return {
    schema: {
      columns: Object.keys(input.profile.column_stats),
      numeric_columns: input.profile.numeric_columns,
      categorical_columns: input.profile.categorical_columns,
      date_columns: input.profile.date_columns,
    },
    grounded_insights: insights.map((insight) => ({
      metric: insight.metric,
      insight_type: insight.insight_type,
      observation: insight.observation,
      evidence: insight.evidence,
      source_references: insight.source_references,
      allowed_columns: insight.referenced_columns,
      allowed_metrics: insight.referenced_metrics,
    })),
    instructions: "Explain and expand only the grounded insights provided here. Do not invent new metrics, columns, segments, drivers, or causal claims. Every explanation must stay within the cited evidence and allowed schema.",
  };
}

export function validateAIInsight(insight: AIInsight, profile: DatasetProfile): { valid: boolean; errors: string[] } {
  const errors = validateAIInsightOutput(insight, profile);
  return { valid: errors.length === 0, errors };
}
