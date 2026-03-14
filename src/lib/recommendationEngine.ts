import type { DatasetProfile } from "./dataset-profiler";
import type { AutoKPI } from "./kpiEngine";
import type { Insight } from "./insightEngine";
import type { AnomalyDetectionResult } from "./anomalyDetectionEngine";
import type { SegmentationResult } from "./segmentationEngine";

export type RecommendationIcon = "trend" | "compare" | "investigate" | "explore";
export type RecommendationPriority = "high" | "medium" | "low";
export type RecommendationSource = "insight" | "anomaly" | "segmentation" | "kpi" | "profile";
export type RecommendationAction = "investigate" | "optimize" | "expand" | "protect" | "monitor";

export interface Recommendation {
  id: string;
  text: string;
  query: string;
  icon: RecommendationIcon;
  impactScore: number;
  priority: RecommendationPriority;
  source: RecommendationSource;
  action: RecommendationAction;
  reason: string;
  affectedMetric?: string;
  evidence: string[];
}

export interface RecommendationContext {
  anomalies?: AnomalyDetectionResult[];
  segmentation?: SegmentationResult | null;
}

interface RecommendationCandidate extends Recommendation {
  dedupeKey: string;
}

const DIMENSION_KEYWORDS: Record<string, string[]> = {
  region: ["region", "country", "state", "territory", "market", "geo"],
  product: ["product", "category", "sku", "item", "brand", "service"],
  customer: ["customer", "client", "account", "segment", "buyer", "user"],
  channel: ["channel", "source", "campaign", "medium", "platform", "store", "partner"],
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function normalize(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function capitalize(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

function semanticDimension(column: string): string {
  const lower = column.toLowerCase();
  for (const [dimension, keywords] of Object.entries(DIMENSION_KEYWORDS)) {
    if (keywords.some((keyword) => lower.includes(keyword))) return dimension;
  }
  return "segment";
}

function metricImportance(metric: string | undefined, kpis: AutoKPI[]): number {
  if (!metric) return 0;
  const index = kpis.findIndex((kpi) => normalize(kpi.column) === normalize(metric) || normalize(kpi.label) === normalize(metric));
  if (index === -1) return 0;
  const importance = kpis[index].importanceScore || 0;
  return Math.min(18, 8 + importance + Math.max(0, 8 - index * 2));
}

function inferPrimaryCategory(profile: DatasetProfile, segmentation?: SegmentationResult | null): string | null {
  return segmentation?.recommendedDimensions?.[0] || profile.categorical_columns[0] || null;
}

function inferPrimaryMetric(profile: DatasetProfile, kpis: AutoKPI[]): string | null {
  return kpis[0]?.column || profile.numeric_columns[0] || null;
}

function inferTimeColumn(profile: DatasetProfile): string | null {
  return profile.time_series.primary_date_column || profile.date_columns[0] || null;
}

function buildPriority(score: number): RecommendationPriority {
  if (score >= 78) return "high";
  if (score >= 48) return "medium";
  return "low";
}

function candidateId(prefix: string, value: string): string {
  return `${prefix}-${normalize(value).replace(/\s+/g, "-") || "item"}`;
}

function createCandidate(input: Omit<RecommendationCandidate, "priority" | "dedupeKey">): RecommendationCandidate {
  const impactScore = clamp(Math.round(input.impactScore), 1, 100);
  return {
    ...input,
    impactScore,
    priority: buildPriority(impactScore),
    dedupeKey: normalize(`${input.text} ${input.query} ${input.affectedMetric || ""}`),
  };
}

function insightSeverityScore(severity: Insight["severity"]): number {
  switch (severity) {
    case "high": return 70;
    case "medium": return 52;
    default: return 34;
  }
}

function inferInsightMetric(insight: Insight): string {
  const supportingMetric = insight.supportingData?.metric;
  if (typeof supportingMetric === "string" && supportingMetric.trim()) return supportingMetric;
  return insight.chartTitle || "key metric";
}

function buildInsightRecommendations(
  profile: DatasetProfile,
  kpis: AutoKPI[],
  insights: Insight[],
  segmentation?: SegmentationResult | null
): RecommendationCandidate[] {
  const category = inferPrimaryCategory(profile, segmentation);
  const timeColumn = inferTimeColumn(profile);

  return insights.slice(0, 10).map((insight, index) => {
    const metric = inferInsightMetric(insight);
    const confidence = typeof insight.confidenceScore === "number" ? insight.confidenceScore : 0.55;
    const baseScore = insightSeverityScore(insight.severity) + confidence * 18 + metricImportance(metric, kpis);
    const evidence = [insight.headline, insight.message];
    if (insight.explanation) evidence.push(insight.explanation);

    if (insight.type === "drop") {
      return createCandidate({
        id: candidateId("insight-drop", `${metric}-${index}`),
        text: `Investigate ${metric} decline${timeColumn ? ` over ${timeColumn}` : ""}`,
        query: category
          ? `Why did ${metric} drop? Break it down by ${category}.`
          : `Why did ${metric} drop?`,
        icon: "investigate",
        impactScore: baseScore + 12,
        source: "insight",
        action: "investigate",
        reason: insight.explanation || insight.message,
        affectedMetric: metric,
        evidence,
      });
    }

    if (insight.type === "spike" || insight.type === "outlier") {
      return createCandidate({
        id: candidateId("insight-spike", `${metric}-${index}`),
        text: `Validate unusual movement in ${metric}`,
        query: category
          ? `What caused the unusual change in ${metric}? Compare it by ${category}.`
          : `What caused the unusual change in ${metric}?`,
        icon: "investigate",
        impactScore: baseScore + 8,
        source: "insight",
        action: "investigate",
        reason: insight.explanation || insight.message,
        affectedMetric: metric,
        evidence,
      });
    }

    if (insight.type === "trend") {
      const direction = /down|declin/i.test(`${insight.headline} ${insight.message}`) ? "down" : "up";
      return createCandidate({
        id: candidateId("insight-trend", `${metric}-${index}`),
        text: direction === "down" ? `Address weakening ${metric} trend` : `Build on the ${metric} trend`,
        query: timeColumn
          ? `Show ${metric} trend over ${timeColumn} and identify the key drivers.`
          : `Show the trend for ${metric} and identify the key drivers.`,
        icon: "trend",
        impactScore: baseScore + (direction === "down" ? 10 : 6),
        source: "insight",
        action: direction === "down" ? "investigate" : "expand",
        reason: insight.explanation || insight.message,
        affectedMetric: metric,
        evidence,
      });
    }

    if (insight.type === "relationship") {
      return createCandidate({
        id: candidateId("insight-relationship", `${metric}-${index}`),
        text: `Use driver relationships to improve ${metric}`,
        query: `Which variables most strongly influence ${metric}, and how can we act on them?`,
        icon: "compare",
        impactScore: baseScore + 6,
        source: "insight",
        action: "optimize",
        reason: insight.explanation || insight.message,
        affectedMetric: metric,
        evidence,
      });
    }

    if (insight.type === "seasonality") {
      return createCandidate({
        id: candidateId("insight-seasonality", `${metric}-${index}`),
        text: `Plan around recurring swings in ${metric}`,
        query: `Show seasonal patterns in ${metric} and highlight peak and weak periods.`,
        icon: "trend",
        impactScore: baseScore + 5,
        source: "insight",
        action: "monitor",
        reason: insight.explanation || insight.message,
        affectedMetric: metric,
        evidence,
      });
    }

    return createCandidate({
      id: candidateId("insight-generic", `${metric}-${index}`),
      text: `Explore the main drivers behind ${metric}`,
      query: category
        ? `Explain what is driving ${metric}, including differences by ${category}.`
        : `Explain what is driving ${metric}.`,
      icon: insight.type === "segmentation" ? "compare" : "explore",
      impactScore: baseScore,
      source: "insight",
      action: insight.type === "segmentation" ? "optimize" : "monitor",
      reason: insight.explanation || insight.message,
      affectedMetric: metric,
      evidence,
    });
  });
}

function buildAnomalyRecommendations(
  anomalies: AnomalyDetectionResult[] | undefined,
  profile: DatasetProfile,
  kpis: AutoKPI[]
): RecommendationCandidate[] {
  if (!anomalies?.length) return [];
  const category = inferPrimaryCategory(profile);

  return anomalies
    .filter((result) => result.strongest)
    .slice(0, 6)
    .map((result, index) => {
      const anomaly = result.strongest!;
      const location = anomaly.timePeriod || anomaly.category;
      const locationText = location ? ` in ${location}` : "";
      const changeWord = anomaly.type === "drop" ? "drop" : anomaly.type === "spike" ? "spike" : "pattern";
      const followUp = anomaly.type === "drop" && category
        ? ` Break it down by ${category}.`
        : "";

      return createCandidate({
        id: candidateId("anomaly", `${result.metric}-${index}`),
        text: `Investigate ${changeWord} in ${anomaly.affectedMetric}${locationText}`,
        query: `Why did ${anomaly.affectedMetric} ${changeWord}${locationText}?${followUp}`.trim(),
        icon: "investigate",
        impactScore: anomaly.severityScore + metricImportance(anomaly.affectedMetric, kpis) + 8,
        source: "anomaly",
        action: "investigate",
        reason: anomaly.explanation,
        affectedMetric: anomaly.affectedMetric,
        evidence: [result.summary, `Severity ${anomaly.severityScore}/100`, `Detected via ${anomaly.methods.join(", ")}`],
      });
    });
}

function buildSegmentationRecommendations(
  segmentation: SegmentationResult | null | undefined,
  kpis: AutoKPI[]
): RecommendationCandidate[] {
  if (!segmentation) return [];

  return segmentation.insights.slice(0, 8).map((insight, index) => {
    const dimensionKind = semanticDimension(insight.categoryColumn);
    const metricLower = insight.metricColumn.toLowerCase();
    const focusVerb = dimensionKind === "channel" || dimensionKind === "region" ? "Increase focus on" : "Focus on";
    const valueDescriptor = /margin|profit|ratio|share/.test(metricLower) ? "high-margin" : "top-performing";

    if (insight.type === "top_performer") {
      return createCandidate({
        id: candidateId("segment-top", `${insight.segmentName}-${index}`),
        text: `${focusVerb} ${insight.segmentName}, a ${valueDescriptor} segment`,
        query: `Compare ${insight.metricColumn} across ${insight.categoryColumn} and show why ${insight.segmentName} is outperforming.`,
        icon: "compare",
        impactScore: insight.impactScore + metricImportance(insight.metricColumn, kpis) + 10,
        source: "segmentation",
        action: "expand",
        reason: insight.explanation,
        affectedMetric: insight.metricColumn,
        evidence: [insight.explanation, `${capitalize(dimensionKind)} segment impact score ${Math.round(insight.impactScore)}`],
      });
    }

    if (insight.type === "underperformer") {
      return createCandidate({
        id: candidateId("segment-under", `${insight.segmentName}-${index}`),
        text: `Investigate ${insight.segmentName} due to weak ${insight.metricColumn}`,
        query: `Why is ${insight.segmentName} underperforming on ${insight.metricColumn} compared with other ${insight.categoryColumn} segments?`,
        icon: "investigate",
        impactScore: insight.impactScore + metricImportance(insight.metricColumn, kpis) + 8,
        source: "segmentation",
        action: "investigate",
        reason: insight.explanation,
        affectedMetric: insight.metricColumn,
        evidence: [insight.explanation, `${capitalize(dimensionKind)} segment impact score ${Math.round(insight.impactScore)}`],
      });
    }

    return createCandidate({
      id: candidateId("segment-contribution", `${insight.segmentName}-${index}`),
      text: `Protect ${insight.segmentName}, a major ${insight.metricColumn} driver`,
      query: `Show the contribution of ${insight.segmentName} to ${insight.metricColumn} versus other ${insight.categoryColumn} segments.`,
      icon: "compare",
      impactScore: insight.impactScore + metricImportance(insight.metricColumn, kpis) + 6,
      source: "segmentation",
      action: "protect",
      reason: insight.explanation,
      affectedMetric: insight.metricColumn,
      evidence: [insight.explanation, `${capitalize(dimensionKind)} contribution impact ${Math.round(insight.impactScore)}`],
    });
  });
}

function buildFallbackRecommendations(profile: DatasetProfile, kpis: AutoKPI[]): RecommendationCandidate[] {
  const recommendations: RecommendationCandidate[] = [];
  const primaryMetric = inferPrimaryMetric(profile, kpis);
  const category = inferPrimaryCategory(profile);
  const timeColumn = inferTimeColumn(profile);

  if (primaryMetric && category) {
    recommendations.push(createCandidate({
      id: candidateId("fallback-category", `${primaryMetric}-${category}`),
      text: `Compare ${primaryMetric} across ${category}`,
      query: `Which ${category} has the highest ${primaryMetric}?`,
      icon: "compare",
      impactScore: 44 + metricImportance(primaryMetric, kpis),
      source: "kpi",
      action: "optimize",
      reason: `The leading KPI can usually be explained by segment mix across ${category}.`,
      affectedMetric: primaryMetric,
      evidence: [`Primary metric: ${primaryMetric}`, `Primary category: ${category}`],
    }));
  }

  if (primaryMetric && timeColumn) {
    recommendations.push(createCandidate({
      id: candidateId("fallback-trend", `${primaryMetric}-${timeColumn}`),
      text: `Review ${primaryMetric} trend over time`,
      query: `Show ${primaryMetric} trend over ${timeColumn}.`,
      icon: "trend",
      impactScore: 42 + metricImportance(primaryMetric, kpis),
      source: "profile",
      action: "monitor",
      reason: `Time-series review is a reliable baseline analysis when a date column is available.`,
      affectedMetric: primaryMetric,
      evidence: [`Time column detected: ${timeColumn}`],
    }));
  }

  const relationship = profile.relationships.find((item) => item.type === "numeric_numeric" && Math.abs(item.pearson) >= 0.45);
  if (relationship) {
    recommendations.push(createCandidate({
      id: candidateId("fallback-relationship", `${relationship.columnA}-${relationship.columnB}`),
      text: `Explore the link between ${relationship.columnA} and ${relationship.columnB}`,
      query: `What is the relationship between ${relationship.columnA} and ${relationship.columnB}?`,
      icon: "investigate",
      impactScore: 48 + Math.abs(relationship.pearson) * 18,
      source: "profile",
      action: "optimize",
      reason: `A meaningful statistical relationship was detected between these variables.`,
      affectedMetric: relationship.columnB,
      evidence: [`Correlation ${relationship.pearson.toFixed(2)}`, `${relationship.columnA} vs ${relationship.columnB}`],
    }));
  }

  if (primaryMetric) {
    recommendations.push(createCandidate({
      id: candidateId("fallback-distribution", primaryMetric),
      text: `Explore the distribution of ${primaryMetric}`,
      query: `Show the distribution of ${primaryMetric}.`,
      icon: "explore",
      impactScore: 32 + metricImportance(primaryMetric, kpis),
      source: "profile",
      action: "monitor",
      reason: `Distribution checks help validate whether KPI swings come from a few extreme values or broad movement.`,
      affectedMetric: primaryMetric,
      evidence: [`Numeric metric detected: ${primaryMetric}`],
    }));
  }

  return recommendations;
}

function dedupeAndRank(candidates: RecommendationCandidate[], maxCount: number): Recommendation[] {
  const deduped = new Map<string, RecommendationCandidate>();

  for (const candidate of candidates) {
    const existing = deduped.get(candidate.dedupeKey);
    if (!existing || candidate.impactScore > existing.impactScore) {
      deduped.set(candidate.dedupeKey, candidate);
    }
  }

  return Array.from(deduped.values())
    .sort((a, b) => b.impactScore - a.impactScore || a.text.localeCompare(b.text))
    .slice(0, maxCount)
    .map(({ dedupeKey, ...recommendation }) => recommendation);
}

export function generateRecommendations(
  profile: DatasetProfile,
  kpis: AutoKPI[],
  insights: Insight[],
  maxCount = 4,
  context: RecommendationContext = {}
): Recommendation[] {
  const candidates: RecommendationCandidate[] = [
    ...buildInsightRecommendations(profile, kpis, insights, context.segmentation),
    ...buildAnomalyRecommendations(context.anomalies, profile, kpis),
    ...buildSegmentationRecommendations(context.segmentation, kpis),
    ...buildFallbackRecommendations(profile, kpis),
  ];

  return dedupeAndRank(candidates, Math.max(1, maxCount));
}

export const generateStructuredRecommendations = generateRecommendations;
