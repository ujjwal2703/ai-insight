import type { DatasetProfile } from "./dataset-profiler";
import { columnAggregate } from "./queryLayer";
import { normalizeString, toNumeric } from "./scalableAnalytics";

export interface Segment {
  id: string;
  name: string;
  category: string;
  categoryColumn: string;
  metricColumn: string;
  tier: "high" | "average" | "low";
  value: number;
  count: number;
  avg: number;
  shareOfTotal: number;
  deviation: number;
  impactScore: number;
  level: number;
  dimensions: string[];
  description: string;
}

export interface SegmentInsight {
  type: "top_performer" | "underperformer" | "contribution";
  metricColumn: string;
  categoryColumn: string;
  segmentName: string;
  explanation: string;
  impactScore: number;
}

export interface SegmentGroup {
  metricColumn: string;
  categoryColumn: string;
  segments: Segment[];
  summary: string;
  topPerformers: Segment[];
  underperformers: Segment[];
  contributionLeaders: Segment[];
  visualizationHint: {
    chartType: "bar" | "horizontal_bar";
    xColumn: string;
    yColumn: string;
  };
}

export interface SegmentationResult {
  groups: SegmentGroup[];
  topInsights: string[];
  summary: string;
  rankedSegments: Segment[];
  recommendedDimensions: string[];
  insights: SegmentInsight[];
}

const SEGMENT_PRIORITY: Record<string, string[]> = {
  region: ["region", "country", "state", "territory", "market"],
  product: ["product", "sku", "item", "category", "brand", "service"],
  customer: ["customer", "client", "account", "segment", "user", "member", "buyer", "customer type"],
  channel: ["channel", "source", "medium", "campaign", "partner", "platform", "store"],
};

const MAX_DIMENSIONS = 4;
const MAX_MULTI_LEVEL_GROUPS = 2;
const MAX_GROUPS = 8;
const MAX_SEGMENTS_PER_GROUP = 12;

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function formatNum(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(2);
}

function semanticScore(column: string): number {
  const lower = column.toLowerCase();
  let score = 0;
  for (const keywords of Object.values(SEGMENT_PRIORITY)) {
    if (keywords.some((keyword) => lower.includes(keyword))) score += 2;
  }
  return score;
}

function rankSegmentationColumns(profile: DatasetProfile): string[] {
  return [...profile.categorical_columns]
    .filter((column) => {
      const stats = profile.column_stats[column];
      return !!stats && stats.unique_values >= 2 && stats.unique_values <= 20 && stats.missing_percentage <= 50;
    })
    .sort((a, b) => {
      const featureA = profile.feature_importance.find((item) => item.column === a)?.score ?? 0;
      const featureB = profile.feature_importance.find((item) => item.column === b)?.score ?? 0;
      const entropyA = profile.column_stats[a]?.entropy ?? 0;
      const entropyB = profile.column_stats[b]?.entropy ?? 0;
      return (featureB + semanticScore(b) + entropyB) - (featureA + semanticScore(a) + entropyA);
    })
    .slice(0, MAX_DIMENSIONS);
}

function rankMetricColumns(profile: DatasetProfile): string[] {
  return [...profile.numeric_columns]
    .filter((column) => {
      const stats = profile.column_stats[column];
      return !!stats && stats.unique_values >= 3 && stats.missing_percentage <= 60;
    })
    .sort((a, b) => {
      const featureA = profile.feature_importance.find((item) => item.column === a)?.score ?? 0;
      const featureB = profile.feature_importance.find((item) => item.column === b)?.score ?? 0;
      return featureB - featureA;
    })
    .slice(0, 5);
}

function buildDimensionCombos(columns: string[]): string[][] {
  const combos = columns.map((column) => [column]);
  for (let i = 0; i < columns.length; i++) {
    for (let j = i + 1; j < columns.length && combos.length < columns.length + MAX_MULTI_LEVEL_GROUPS; j++) {
      combos.push([columns[i], columns[j]]);
    }
  }
  return combos;
}

function aggregateByDimensions(
  dataset: Record<string, any>[],
  dimensions: string[],
  metricColumn: string
): Array<{ key: string; value: number; avg: number; count: number }> {
  const groups = new Map<string, { sum: number; count: number }>();

  for (const row of dataset) {
    const metric = toNumeric(row[metricColumn]);
    if (metric === null) continue;
    const parts = dimensions.map((dimension) => normalizeString(row[dimension]) || "Unknown");
    const key = parts.join(" > ");
    const current = groups.get(key) ?? { sum: 0, count: 0 };
    current.sum += metric;
    current.count += 1;
    groups.set(key, current);
  }

  return Array.from(groups.entries())
    .map(([key, value]) => ({
      key,
      value: round(value.sum),
      avg: round(value.sum / value.count),
      count: value.count,
    }))
    .sort((a, b) => b.value - a.value)
    .slice(0, MAX_SEGMENTS_PER_GROUP);
}

function buildSegmentDescription(segment: Segment): string {
  const direction = segment.deviation > 0 ? "above" : segment.deviation < 0 ? "below" : "near";
  return `${segment.name} contributes ${segment.shareOfTotal.toFixed(1)}% of ${segment.metricColumn} with avg ${formatNum(segment.avg)}, ${Math.abs(segment.deviation).toFixed(0)}% ${direction} baseline.`;
}

function buildSegmentGroup(
  dataset: Record<string, any>[],
  dimensions: string[],
  metricColumn: string
): SegmentGroup | null {
  const grouped = aggregateByDimensions(dataset, dimensions, metricColumn);
  if (grouped.length < 2) return null;

  const total = grouped.reduce((sum, group) => sum + group.value, 0);
  const overallAgg = columnAggregate(dataset, metricColumn, { purpose: "summary" });
  if (total === 0 || overallAgg.avg === 0) return null;

  const categoryColumn = dimensions.join(" > ");
  const segments: Segment[] = grouped.map((group, index) => {
    const deviation = ((group.avg - overallAgg.avg) / Math.abs(overallAgg.avg || 1)) * 100;
    const shareOfTotal = (group.value / total) * 100;
    const impactScore = Math.abs(deviation) * 0.55 + shareOfTotal * 0.45;
    let tier: Segment["tier"] = "average";
    if (deviation >= 18) tier = "high";
    else if (deviation <= -18) tier = "low";

    const segment: Segment = {
      id: `${categoryColumn}-${metricColumn}-${index}`,
      name: group.key,
      category: group.key,
      categoryColumn,
      metricColumn,
      tier,
      value: group.value,
      count: group.count,
      avg: group.avg,
      shareOfTotal: round(shareOfTotal),
      deviation: round(deviation),
      impactScore: round(impactScore),
      level: dimensions.length,
      dimensions,
      description: "",
    };
    segment.description = buildSegmentDescription(segment);
    return segment;
  }).sort((a, b) => b.impactScore - a.impactScore || b.value - a.value);

  const topPerformers = segments.filter((segment) => segment.tier === "high").slice(0, 3);
  const underperformers = segments.filter((segment) => segment.tier === "low").slice(0, 3);
  const contributionLeaders = [...segments].sort((a, b) => b.shareOfTotal - a.shareOfTotal).slice(0, 3);

  const summaryParts = [`${metricColumn} by ${categoryColumn}: ${segments.length} segments ranked by impact.`];
  if (topPerformers.length > 0) summaryParts.push(`Top performer: ${topPerformers[0].name} (${topPerformers[0].deviation.toFixed(0)}% above baseline).`);
  if (underperformers.length > 0) summaryParts.push(`Underperformer: ${underperformers[0].name} (${Math.abs(underperformers[0].deviation).toFixed(0)}% below baseline).`);
  if (contributionLeaders.length > 0) summaryParts.push(`Largest contribution: ${contributionLeaders[0].name} at ${contributionLeaders[0].shareOfTotal.toFixed(1)}% of visible total.`);

  return {
    metricColumn,
    categoryColumn,
    segments,
    summary: summaryParts.join(" "),
    topPerformers,
    underperformers,
    contributionLeaders,
    visualizationHint: {
      chartType: dimensions.length > 1 || segments.length > 8 ? "horizontal_bar" : "bar",
      xColumn: categoryColumn,
      yColumn: metricColumn,
    },
  };
}

function buildInsights(groups: SegmentGroup[]): SegmentInsight[] {
  const insights: SegmentInsight[] = [];
  for (const group of groups) {
    for (const segment of group.topPerformers) {
      insights.push({
        type: "top_performer",
        metricColumn: group.metricColumn,
        categoryColumn: group.categoryColumn,
        segmentName: segment.name,
        explanation: `${segment.name} is a top-performing segment for ${group.metricColumn}, running ${segment.deviation.toFixed(0)}% above baseline with ${segment.shareOfTotal.toFixed(1)}% contribution.`,
        impactScore: segment.impactScore,
      });
    }
    for (const segment of group.underperformers) {
      insights.push({
        type: "underperformer",
        metricColumn: group.metricColumn,
        categoryColumn: group.categoryColumn,
        segmentName: segment.name,
        explanation: `${segment.name} underperforms for ${group.metricColumn}, landing ${Math.abs(segment.deviation).toFixed(0)}% below baseline.`,
        impactScore: segment.impactScore,
      });
    }
    for (const segment of group.contributionLeaders) {
      insights.push({
        type: "contribution",
        metricColumn: group.metricColumn,
        categoryColumn: group.categoryColumn,
        segmentName: segment.name,
        explanation: `${segment.name} contributes ${segment.shareOfTotal.toFixed(1)}% of ${group.metricColumn}, making it a major KPI driver.`,
        impactScore: segment.impactScore,
      });
    }
  }

  return insights.sort((a, b) => b.impactScore - a.impactScore).slice(0, 12);
}

export function discoverSegments(
  dataset: Record<string, any>[],
  profile: DatasetProfile
): SegmentationResult | null {
  if (!profile || dataset.length === 0) return null;

  const recommendedDimensions = rankSegmentationColumns(profile);
  const metricColumns = rankMetricColumns(profile);
  if (recommendedDimensions.length === 0 || metricColumns.length === 0) return null;

  const groups: SegmentGroup[] = [];
  const combos = buildDimensionCombos(recommendedDimensions);
  for (const dimensions of combos) {
    for (const metricColumn of metricColumns) {
      const group = buildSegmentGroup(dataset, dimensions, metricColumn);
      if (group) groups.push(group);
    }
  }

  if (groups.length === 0) return null;

  groups.sort((a, b) => {
    const impactA = Math.max(...a.segments.map((segment) => segment.impactScore));
    const impactB = Math.max(...b.segments.map((segment) => segment.impactScore));
    return impactB - impactA;
  });

  const rankedSegments = groups.flatMap((group) => group.segments).sort((a, b) => b.impactScore - a.impactScore);
  const insights = buildInsights(groups);
  const topInsights = insights.slice(0, 6).map((insight) => insight.explanation);

  return {
    groups: groups.slice(0, MAX_GROUPS),
    topInsights,
    summary: `Detected ${groups.length} meaningful segment view${groups.length === 1 ? "" : "s"} across ${recommendedDimensions.length} key dimensions and ${metricColumns.length} KPI candidates. Highest-impact segment: ${rankedSegments[0]?.name ?? "n/a"}.`,
    rankedSegments,
    recommendedDimensions,
    insights,
  };
}
