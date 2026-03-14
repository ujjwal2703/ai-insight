import type { ChartData } from "@/components/dashboard/ChartRenderer";
import type { AnomalyDetectionResult } from "./anomalyDetectionEngine";
import type { DatasetProfile } from "./dataset-profiler";
import type { Insight } from "./insightEngine";
import type { AutoKPI } from "./kpiEngine";
import { generateRecommendations, type Recommendation } from "./recommendationEngine";
import type { SegmentationResult } from "./segmentationEngine";

export type ReportSectionKey =
  | "executive_summary"
  | "key_kpis"
  | "major_trends"
  | "anomalies"
  | "segment_analysis"
  | "recommendations";

export interface ReportStatistic {
  label: string;
  value: string;
  tone?: "default" | "positive" | "negative" | "warning";
}

export interface ReportHighlight {
  title: string;
  detail: string;
  supportingStatistics: ReportStatistic[];
  chartTitle?: string;
  severity?: string;
  actionLabel?: string;
  actionQuery?: string;
}

export interface AnalyticalReportSection {
  key: ReportSectionKey;
  title: string;
  explanation: string;
  supportingStatistics: ReportStatistic[];
  charts: ChartData[];
  highlights: ReportHighlight[];
}

export interface ReportChartCatalogEntry {
  title: string;
  type: string;
  description: string;
  points: number;
  xKey?: string;
  yKey?: string;
}

export interface AnalyticalReport {
  title: string;
  uploadId: string;
  createdAt: string;
  generatedAt: string;
  fileBaseName: string;
  isFiltered: boolean;
  filteredRowCount: number;
  totalRowCount: number;
  datasetOverview: ReportStatistic[];
  kpiSummary: AutoKPI[];
  insights: Insight[];
  recommendations: Recommendation[];
  chartCatalog: ReportChartCatalogEntry[];
  sections: AnalyticalReportSection[];
}

export interface AnalyticalReportInput {
  title: string;
  uploadId: string;
  createdAt: string;
  charts: ChartData[];
  kpis: AutoKPI[];
  insights: Insight[];
  profile?: DatasetProfile | null;
  anomalies?: AnomalyDetectionResult[];
  segmentation?: SegmentationResult | null;
  recommendations?: Recommendation[];
  isFiltered?: boolean;
  filteredRowCount?: number;
  totalRowCount?: number;
}

interface ReportExportRow {
  section: string;
  recordType: string;
  title: string;
  detail: string;
  value: string;
  charts: string;
}

const MAX_SECTION_CHARTS = 2;
const MAX_CHART_EXPORT_ROWS = 60;

function safeText(value: unknown): string {
  return String(value ?? "").trim();
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function finiteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function formatCompactNumber(value: number | undefined): string {
  if (value === undefined) return "n/a";
  if (Math.abs(value) >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`;
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 10_000) return `${(value / 1_000).toFixed(1)}K`;
  return Number.isInteger(value)
    ? value.toLocaleString()
    : value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function formatPercent(value: number | undefined, absolute = false): string {
  if (value === undefined) return "n/a";
  const shown = absolute ? Math.abs(value) : value;
  const sign = absolute ? "" : shown > 0 ? "+" : "";
  return `${sign}${shown.toFixed(1)}%`;
}

function toLabel(label: string, value: string, tone: ReportStatistic["tone"] = "default"): ReportStatistic {
  return { label, value, tone };
}

function safeFileName(title: string): string {
  return (title || "analytics_report")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "") || "analytics_report";
}

function uniqueCharts(charts: ChartData[]): ChartData[] {
  const seen = new Set<string>();
  const unique: ChartData[] = [];
  for (const chart of charts) {
    const key = safeText(chart.title).toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(chart);
  }
  return unique;
}

function primaryCharts(charts: ChartData[]): ChartData[] {
  const unique = uniqueCharts(charts);
  const primary = unique.filter((chart: any) => chart._isPrimary !== false);
  return primary.length > 0 ? primary : unique;
}

function chartMatchesMetric(chart: ChartData, metric: string | undefined): boolean {
  const target = safeText(metric).toLowerCase();
  if (!target) return false;
  const fields = [chart.title, chart.description, chart.yKey, chart.xKey, ...(chart.yKeys || [])]
    .map((value) => safeText(value).toLowerCase())
    .filter(Boolean);
  return fields.some((field) => field === target || field.includes(target) || target.includes(field));
}

function chartMatchesCategory(chart: ChartData, category: string | undefined): boolean {
  const target = safeText(category).toLowerCase();
  if (!target) return false;
  const fields = [chart.title, chart.description, chart.xKey]
    .map((value) => safeText(value).toLowerCase())
    .filter(Boolean);
  return fields.some((field) => field === target || field.includes(target) || target.includes(field));
}

function findChartByTitle(charts: ChartData[], title: string | undefined): ChartData | undefined {
  const normalized = safeText(title).toLowerCase();
  if (!normalized) return undefined;
  return charts.find((chart) => safeText(chart.title).toLowerCase() === normalized);
}

function collectCharts(charts: ChartData[], picks: Array<ChartData | undefined>, limit = MAX_SECTION_CHARTS): ChartData[] {
  const selected: ChartData[] = [];
  const seen = new Set<string>();

  for (const chart of picks) {
    if (!chart) continue;
    const key = safeText(chart.title).toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    selected.push(chart);
    if (selected.length >= limit) return selected;
  }

  for (const chart of primaryCharts(charts)) {
    const key = safeText(chart.title).toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    selected.push(chart);
    if (selected.length >= limit) return selected;
  }

  return selected;
}

function insightStats(insight: Insight): ReportStatistic[] {
  const stats: ReportStatistic[] = [];
  const evidence = insight.evidence || insight.supportingData || {};

  if (typeof insight.confidenceScore === "number") {
    stats.push(toLabel("Confidence", `${Math.round(insight.confidenceScore * 100)}%`));
  }
  if (typeof insight.impactScore === "number") {
    stats.push(toLabel("Impact", `${Math.round(insight.impactScore)}`));
  }
  if (typeof insight.statisticalSignificance === "number") {
    stats.push(toLabel("Significance", `${Math.round(insight.statisticalSignificance * 100)}%`));
  }

  const changePct = finiteNumber((evidence as any).change_pct ?? (evidence as any).changePct);
  if (changePct !== undefined) {
    stats.push(toLabel("Change", formatPercent(changePct), changePct >= 0 ? "positive" : "negative"));
  }

  const correlation = finiteNumber((evidence as any).correlation);
  if (correlation !== undefined) {
    stats.push(toLabel("Correlation", correlation.toFixed(2), correlation >= 0 ? "positive" : "warning"));
  }

  const anomalyCount = finiteNumber((evidence as any).anomaly_count ?? (evidence as any).anomalyCount);
  if (anomalyCount !== undefined) {
    stats.push(toLabel("Anomalies", anomalyCount.toFixed(0), anomalyCount > 0 ? "warning" : "default"));
  }

  const leadingShare = finiteNumber((evidence as any).leading_share_pct ?? (evidence as any).leadingSharePct);
  if (leadingShare !== undefined) {
    stats.push(toLabel("Leading Share", `${leadingShare.toFixed(1)}%`, leadingShare >= 35 ? "positive" : "default"));
  }

  return stats.slice(0, 4);
}

function buildDatasetOverview(input: AnalyticalReportInput): ReportStatistic[] {
  const profile = input.profile;
  const totalRows = input.totalRowCount ?? profile?.row_count ?? input.filteredRowCount ?? 0;
  const visibleRows = input.filteredRowCount ?? totalRows;
  const stats: ReportStatistic[] = [
    toLabel("Rows", totalRows.toLocaleString()),
    toLabel("Visible Rows", visibleRows.toLocaleString()),
    toLabel("Columns", String(profile?.column_count ?? 0)),
    toLabel("Charts", String(uniqueCharts(input.charts).length)),
    toLabel("Insights", String(input.insights.length)),
    toLabel("KPIs", String(input.kpis.length)),
  ];

  if (profile) {
    stats.push(toLabel("Numeric Columns", String(profile.numeric_columns.length)));
    stats.push(toLabel("Categorical Columns", String(profile.categorical_columns.length)));
    stats.push(toLabel("Date Columns", String(profile.date_columns.length)));
    stats.push(toLabel("Scale", safeText(profile.dataset_scale || profile.dataset_summary?.dataset_scale || "n/a")));
    stats.push(toLabel("Mode", safeText(profile.processing_mode || profile.dataset_summary?.processing_mode || "n/a")));
  }

  if (input.isFiltered) {
    const coverage = totalRows > 0 ? Math.round((visibleRows / totalRows) * 100) : 0;
    stats.push(toLabel("View Coverage", `${coverage}%`, coverage < 100 ? "warning" : "default"));
  }

  return stats;
}
function buildExecutiveSummary(input: AnalyticalReportInput, recommendations: Recommendation[]): AnalyticalReportSection {
  const topKpi = input.kpis[0];
  const topInsight = input.insights[0];
  const topRecommendation = recommendations[0];
  const totalRows = input.totalRowCount ?? input.profile?.row_count ?? 0;
  const visibleRows = input.filteredRowCount ?? totalRows;
  const filteredText = input.isFiltered
    ? `The current view includes ${visibleRows.toLocaleString()} of ${totalRows.toLocaleString()} rows after filters.`
    : `The report reflects the full dataset of ${totalRows.toLocaleString()} rows.`;
  const kpiText = topKpi
    ? `${topKpi.label} is the leading KPI at ${topKpi.formattedValue}${topKpi.trendValue ? ` (${topKpi.trendValue})` : ""}.`
    : "No KPI summary is available for the current view.";
  const insightText = topInsight
    ? topInsight.explanation || topInsight.observation || topInsight.message
    : "The report organizes KPI, trend, anomaly, segmentation, and recommendation findings into one executive narrative.";
  const recommendationText = topRecommendation
    ? `Top recommendation: ${topRecommendation.text}.`
    : "Recommendations are limited because the current view does not expose enough ranked signals.";

  const charts = collectCharts(input.charts, [
    topInsight ? findChartByTitle(input.charts, topInsight.chartTitle) : undefined,
    topKpi ? input.charts.find((chart) => chartMatchesMetric(chart, topKpi.column)) : undefined,
    ...primaryCharts(input.charts).slice(0, MAX_SECTION_CHARTS),
  ]);

  return {
    key: "executive_summary",
    title: "Executive Summary",
    explanation: `${filteredText} ${kpiText} ${insightText} ${recommendationText}`,
    supportingStatistics: [
      toLabel("Dataset Rows", totalRows.toLocaleString()),
      toLabel("Visible Rows", visibleRows.toLocaleString(), input.isFiltered ? "warning" : "default"),
      toLabel("Key KPIs", String(input.kpis.length)),
      toLabel("Insights", String(input.insights.length)),
      toLabel("Recommendations", String(recommendations.length)),
      toLabel("Charts", String(uniqueCharts(input.charts).length)),
    ],
    charts,
    highlights: [
      ...(topInsight ? [{
        title: topInsight.title || topInsight.headline,
        detail: topInsight.explanation || topInsight.message,
        supportingStatistics: insightStats(topInsight),
        chartTitle: topInsight.chartTitle,
        severity: topInsight.severity,
      }] : []),
      ...(topRecommendation ? [{
        title: topRecommendation.text,
        detail: topRecommendation.reason,
        supportingStatistics: [
          toLabel("Priority", topRecommendation.priority.toUpperCase()),
          toLabel("Impact", `${Math.round(topRecommendation.impactScore)}`),
          toLabel("Source", topRecommendation.source),
        ],
        actionLabel: "Ask AI",
        actionQuery: topRecommendation.query,
      }] : []),
    ],
  };
}

function buildKPISection(input: AnalyticalReportInput): AnalyticalReportSection {
  const topKpis = input.kpis.slice(0, 6);
  const leading = topKpis.slice(0, 3).map((kpi) => `${kpi.label} (${kpi.formattedValue})`);
  const explanation = topKpis.length > 0
    ? `The KPI stack is led by ${leading.join(", ")}. Trend badges show which metrics are improving, weakening, or staying stable in the current view.`
    : "No KPI metrics were generated for the current dataset view.";

  const charts = collectCharts(input.charts, topKpis.map((kpi) =>
    input.charts.find((chart) => chartMatchesMetric(chart, kpi.column) || safeText(chart.title).toLowerCase() === safeText(kpi.linkedChartTitle).toLowerCase())
  ));

  return {
    key: "key_kpis",
    title: "Key KPIs",
    explanation,
    supportingStatistics: topKpis.slice(0, 6).map((kpi) =>
      toLabel(kpi.label, `${kpi.formattedValue}${kpi.trendValue ? ` (${kpi.trendValue})` : ""}`, kpi.trend === "up" ? "positive" : kpi.trend === "down" ? "negative" : "default")
    ),
    charts,
    highlights: topKpis.map((kpi) => ({
      title: kpi.label,
      detail: `${kpi.label} is currently ${kpi.formattedValue}${kpi.changeLabel ? ` ${kpi.changeLabel}` : ""}.`,
      supportingStatistics: [
        toLabel("Aggregation", kpi.aggregation.toUpperCase()),
        toLabel("Importance", `${round(kpi.importanceScore)}`),
        ...(kpi.trendValue ? [toLabel("Trend", kpi.trendValue, kpi.trend === "up" ? "positive" : kpi.trend === "down" ? "negative" : "default")] : []),
      ],
      chartTitle: kpi.linkedChartTitle || charts.find((chart) => chartMatchesMetric(chart, kpi.column))?.title,
    })),
  };
}

function buildTrendSection(input: AnalyticalReportInput): AnalyticalReportSection {
  const trendInsights = input.insights.filter((insight) => ["trend", "seasonality", "volatility", "relationship"].includes(insight.type));
  const explanation = trendInsights.length > 0
    ? trendInsights.slice(0, 3).map((insight) => insight.explanation || insight.message).join(" ")
    : "Trend-specific statistical signals are limited in the current view, so this section falls back to the strongest time-aware charts and KPI movement.";

  const charts = collectCharts(input.charts, [
    ...trendInsights.map((insight) => findChartByTitle(input.charts, insight.chartTitle)),
    ...primaryCharts(input.charts).filter((chart) => chart.type === "line" || chart.type === "scatter").slice(0, MAX_SECTION_CHARTS),
  ]);

  return {
    key: "major_trends",
    title: "Major Trends",
    explanation,
    supportingStatistics: trendInsights.slice(0, 4).flatMap((insight) => insightStats(insight).slice(0, 2)).slice(0, 6),
    charts,
    highlights: (trendInsights.length > 0 ? trendInsights : input.insights.slice(0, 3)).slice(0, 4).map((insight) => ({
      title: insight.title || insight.headline,
      detail: insight.explanation || insight.message,
      supportingStatistics: insightStats(insight),
      chartTitle: insight.chartTitle,
      severity: insight.severity,
    })),
  };
}

function buildAnomalySection(input: AnalyticalReportInput): AnalyticalReportSection {
  const anomalyInsights = input.insights.filter((insight) => ["spike", "drop", "outlier"].includes(insight.type));
  const anomalyCount = (input.anomalies || []).reduce((sum, result) => sum + result.insights.length, 0) || anomalyInsights.length;
  const strongest = (input.anomalies || [])
    .map((result) => result.strongest)
    .filter((item): item is NonNullable<AnomalyDetectionResult["strongest"]> => !!item)
    .sort((a, b) => b.severityScore - a.severityScore)[0];

  const explanation = strongest
    ? `${strongest.affectedMetric} has the strongest anomaly signal in the current view, with severity ${Math.round(strongest.severityScore)}/100.${strongest.timePeriod ? ` The most pronounced period is ${strongest.timePeriod}.` : ""}`
    : anomalyInsights.length > 0
      ? anomalyInsights.slice(0, 2).map((insight) => insight.explanation || insight.message).join(" ")
      : "No major anomalies were detected by the current insight and anomaly passes.";

  const charts = collectCharts(input.charts, [
    ...anomalyInsights.map((insight) => findChartByTitle(input.charts, insight.chartTitle)),
    ...primaryCharts(input.charts).filter((chart) => (chart._outliers || []).length > 0).slice(0, MAX_SECTION_CHARTS),
  ]);

  const supportingStatistics: ReportStatistic[] = [
    toLabel("Flagged Signals", String(anomalyCount), anomalyCount > 0 ? "warning" : "default"),
  ];
  if (strongest) {
    supportingStatistics.push(
      toLabel("Strongest Metric", strongest.affectedMetric),
      toLabel("Severity", `${Math.round(strongest.severityScore)}/100`, "warning"),
      toLabel("Observed Value", formatCompactNumber(strongest.value)),
    );
  }

  const highlights: ReportHighlight[] = [];
  anomalyInsights.slice(0, 3).forEach((insight) => {
    highlights.push({
      title: insight.title || insight.headline,
      detail: insight.explanation || insight.message,
      supportingStatistics: insightStats(insight),
      chartTitle: insight.chartTitle,
      severity: insight.severity,
    });
  });

  if (strongest) {
    highlights.push({
      title: `${strongest.affectedMetric} anomaly`,
      detail: strongest.explanation,
      supportingStatistics: [
        toLabel("Severity", `${Math.round(strongest.severityScore)}/100`, "warning"),
        toLabel("Methods", strongest.methods.join(", ")),
        ...(strongest.baseline !== undefined ? [toLabel("Baseline", formatCompactNumber(strongest.baseline))] : []),
      ],
    });
  }

  return {
    key: "anomalies",
    title: "Anomalies",
    explanation,
    supportingStatistics,
    charts,
    highlights: highlights.slice(0, 4),
  };
}
function buildSegmentSection(input: AnalyticalReportInput): AnalyticalReportSection {
  const segmentation = input.segmentation;
  const topSegments = segmentation?.insights.slice(0, 4) || [];
  const topGroup = segmentation?.groups[0];
  const explanation = segmentation
    ? `${segmentation.summary} ${topGroup ? topGroup.summary : ""}`.trim()
    : "Segment analysis is limited because the current view does not expose a strong categorical breakdown with enough coverage.";

  const charts = collectCharts(input.charts, [
    ...(segmentation?.groups || []).flatMap((group) => input.charts.filter((chart) =>
      chartMatchesMetric(chart, group.metricColumn) || chartMatchesCategory(chart, group.categoryColumn)
    )),
    ...primaryCharts(input.charts).filter((chart) => ["bar", "horizontal_bar", "stacked_bar", "pie", "donut"].includes(chart.type)).slice(0, MAX_SECTION_CHARTS),
  ]);

  const supportingStatistics: ReportStatistic[] = segmentation
    ? [
        toLabel("Segment Views", String(segmentation.groups.length)),
        toLabel("Recommended Dimensions", String(segmentation.recommendedDimensions.length)),
        toLabel("Top Segment", segmentation.rankedSegments[0]?.name || "n/a"),
        toLabel("Top Impact", segmentation.rankedSegments[0] ? `${Math.round(segmentation.rankedSegments[0].impactScore)}` : "n/a"),
      ]
    : [toLabel("Segment Views", "0")];

  const highlights = topSegments.map((segment) => ({
    title: `${segment.segmentName} - ${segment.metricColumn}`,
    detail: segment.explanation,
    supportingStatistics: [
      toLabel("Impact", `${Math.round(segment.impactScore)}`),
      toLabel("Dimension", segment.categoryColumn),
      toLabel("Type", segment.type.replace(/_/g, " ")),
    ],
    chartTitle: charts.find((chart) => chartMatchesMetric(chart, segment.metricColumn) || chartMatchesCategory(chart, segment.categoryColumn))?.title,
  }));

  return {
    key: "segment_analysis",
    title: "Segment Analysis",
    explanation,
    supportingStatistics,
    charts,
    highlights,
  };
}

function buildRecommendationSection(input: AnalyticalReportInput, recommendations: Recommendation[]): AnalyticalReportSection {
  const highPriority = recommendations.filter((recommendation) => recommendation.priority === "high").length;
  const explanation = recommendations.length > 0
    ? `Recommendations are ranked using impact, supporting evidence, and actionability. ${highPriority > 0 ? `${highPriority} recommendation${highPriority === 1 ? " is" : "s are"} marked high priority.` : "No recommendation is currently in the high-priority band."}`
    : "No recommendations were generated for the current view.";

  const charts = collectCharts(input.charts, [
    ...recommendations.map((recommendation) => input.charts.find((chart) => chartMatchesMetric(chart, recommendation.affectedMetric))),
    ...primaryCharts(input.charts).slice(0, MAX_SECTION_CHARTS),
  ]);

  const supportingStatistics: ReportStatistic[] = [
    toLabel("Total Recommendations", String(recommendations.length)),
    toLabel("High Priority", String(highPriority), highPriority > 0 ? "warning" : "default"),
    toLabel("Medium Priority", String(recommendations.filter((recommendation) => recommendation.priority === "medium").length)),
    toLabel("Low Priority", String(recommendations.filter((recommendation) => recommendation.priority === "low").length)),
  ];

  const highlights = recommendations.slice(0, 4).map((recommendation) => ({
    title: recommendation.text,
    detail: recommendation.reason,
    supportingStatistics: [
      toLabel("Priority", recommendation.priority.toUpperCase(), recommendation.priority === "high" ? "warning" : recommendation.priority === "medium" ? "positive" : "default"),
      toLabel("Impact", `${Math.round(recommendation.impactScore)}`),
      toLabel("Source", recommendation.source),
    ],
    chartTitle: charts.find((chart) => chartMatchesMetric(chart, recommendation.affectedMetric))?.title,
    actionLabel: "Ask AI",
    actionQuery: recommendation.query,
  }));

  return {
    key: "recommendations",
    title: "Recommendations",
    explanation,
    supportingStatistics,
    charts,
    highlights,
  };
}

function buildChartCatalog(charts: ChartData[]): ReportChartCatalogEntry[] {
  return uniqueCharts(charts).map((chart) => ({
    title: chart.title,
    type: chart.type,
    description: chart.description || chart.annotation || "",
    points: chart.data?.length ?? 0,
    xKey: chart.xKey,
    yKey: chart.yKey,
  }));
}

function ensureNonEmptyStats(stats: ReportStatistic[], fallbackLabel: string, fallbackValue: string): ReportStatistic[] {
  return stats.length > 0 ? stats : [toLabel(fallbackLabel, fallbackValue)];
}

export function buildAnalyticalReport(input: AnalyticalReportInput): AnalyticalReport {
  const recommendations = input.recommendations || (
    input.profile
      ? generateRecommendations(input.profile, input.kpis, input.insights, 4, {
          anomalies: input.anomalies,
          segmentation: input.segmentation,
        })
      : []
  );

  const sections = [
    buildExecutiveSummary(input, recommendations),
    buildKPISection(input),
    buildTrendSection(input),
    buildAnomalySection(input),
    buildSegmentSection(input),
    buildRecommendationSection(input, recommendations),
  ].map((section) => ({
    ...section,
    supportingStatistics: ensureNonEmptyStats(section.supportingStatistics, "Status", "Available"),
    charts: section.charts.length > 0 ? section.charts : primaryCharts(input.charts).slice(0, MAX_SECTION_CHARTS),
  }));

  return {
    title: input.title,
    uploadId: input.uploadId,
    createdAt: input.createdAt,
    generatedAt: new Date().toISOString(),
    fileBaseName: safeFileName(input.title),
    isFiltered: Boolean(input.isFiltered),
    filteredRowCount: input.filteredRowCount ?? input.totalRowCount ?? input.profile?.row_count ?? 0,
    totalRowCount: input.totalRowCount ?? input.profile?.row_count ?? input.filteredRowCount ?? 0,
    datasetOverview: buildDatasetOverview(input),
    kpiSummary: input.kpis,
    insights: input.insights,
    recommendations,
    chartCatalog: buildChartCatalog(input.charts),
    sections,
  };
}

function buildExportRows(report: AnalyticalReport): ReportExportRow[] {
  const rows: ReportExportRow[] = [];

  report.datasetOverview.forEach((stat) => {
    rows.push({
      section: "Dataset Overview",
      recordType: "overview_stat",
      title: stat.label,
      detail: "Dataset profile",
      value: stat.value,
      charts: "",
    });
  });

  report.kpiSummary.forEach((kpi) => {
    rows.push({
      section: "Key KPIs",
      recordType: "kpi",
      title: kpi.label,
      detail: `${kpi.aggregation.toUpperCase()}${kpi.trendValue ? ` | ${kpi.trendValue}` : ""}`,
      value: kpi.formattedValue,
      charts: kpi.linkedChartTitle || "",
    });
  });

  report.insights.forEach((insight) => {
    rows.push({
      section: insight.type,
      recordType: "insight",
      title: insight.title || insight.headline,
      detail: insight.explanation || insight.message,
      value: `${insight.severity}${typeof insight.confidenceScore === "number" ? ` | ${Math.round(insight.confidenceScore * 100)}% confidence` : ""}`,
      charts: insight.chartTitle || "",
    });
  });

  report.recommendations.forEach((recommendation) => {
    rows.push({
      section: "Recommendations",
      recordType: "recommendation",
      title: recommendation.text,
      detail: recommendation.reason,
      value: `${recommendation.priority.toUpperCase()} | ${Math.round(recommendation.impactScore)}`,
      charts: recommendation.affectedMetric || "",
    });
  });

  report.sections.forEach((section) => {
    rows.push({
      section: section.title,
      recordType: "section_summary",
      title: section.title,
      detail: section.explanation,
      value: `${section.highlights.length} highlight${section.highlights.length === 1 ? "" : "s"}`,
      charts: section.charts.map((chart) => chart.title).join(" | "),
    });

    section.supportingStatistics.forEach((stat) => {
      rows.push({
        section: section.title,
        recordType: "section_stat",
        title: stat.label,
        detail: section.explanation,
        value: stat.value,
        charts: section.charts.map((chart) => chart.title).join(" | "),
      });
    });

    section.highlights.forEach((highlight) => {
      rows.push({
        section: section.title,
        recordType: "section_highlight",
        title: highlight.title,
        detail: highlight.detail,
        value: highlight.supportingStatistics.map((stat) => `${stat.label}: ${stat.value}`).join(" | "),
        charts: highlight.chartTitle || section.charts.map((chart) => chart.title).join(" | "),
      });
    });
  });

  report.chartCatalog.forEach((chart) => {
    rows.push({
      section: "Charts",
      recordType: "chart",
      title: chart.title,
      detail: chart.description || chart.type,
      value: `${chart.points} points`,
      charts: `${chart.xKey || "x"} -> ${chart.yKey || "value"}`,
    });
  });

  return rows;
}

function csvEscape(value: string): string {
  const text = safeText(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function xmlEscape(value: string): string {
  return safeText(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function downloadBlob(content: BlobPart, fileName: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
export function downloadReportCSV(report: AnalyticalReport): void {
  const rows = buildExportRows(report);
  const headers = ["Section", "Record Type", "Title", "Detail", "Value", "Charts"];
  const csv = [
    headers.join(","),
    ...rows.map((row) => [row.section, row.recordType, row.title, row.detail, row.value, row.charts].map(csvEscape).join(",")),
  ].join("\n");

  downloadBlob(`\ufeff${csv}`, `${report.fileBaseName}_summary.csv`, "text/csv;charset=utf-8");
}

function buildWorksheet(name: string, rows: string[][]): string {
  const safeName = xmlEscape(name).slice(0, 31);
  const body = rows.map((row, rowIndex) => {
    const styleId = rowIndex === 0 ? "Header" : "Body";
    const cells = row.map((value) => `<Cell ss:StyleID="${styleId}"><Data ss:Type="String">${xmlEscape(value)}</Data></Cell>`).join("");
    return `<Row>${cells}</Row>`;
  }).join("");

  return `<Worksheet ss:Name="${safeName}"><Table>${body}</Table></Worksheet>`;
}

export function downloadReportExcel(report: AnalyticalReport): void {
  const exportRows = buildExportRows(report);
  const overviewRows = [
    ["Title", report.title],
    ["Upload ID", report.uploadId],
    ["Created At", report.createdAt],
    ["Generated At", report.generatedAt],
    ["Filtered View", report.isFiltered ? "Yes" : "No"],
    ["Visible Rows", report.filteredRowCount.toLocaleString()],
    ["Total Rows", report.totalRowCount.toLocaleString()],
    ["", ""],
    ["Dataset Overview", "Value"],
    ...report.datasetOverview.map((stat) => [stat.label, stat.value]),
  ];

  const kpiRows = [
    ["Label", "Value", "Trend", "Aggregation", "Importance", "Linked Chart"],
    ...report.kpiSummary.map((kpi) => [
      kpi.label,
      kpi.formattedValue,
      kpi.trendValue || kpi.trend || "stable",
      kpi.aggregation.toUpperCase(),
      `${round(kpi.importanceScore)}`,
      kpi.linkedChartTitle || "",
    ]),
  ];

  const insightRows = [
    ["Title", "Type", "Severity", "Confidence", "Explanation", "Chart"],
    ...report.insights.map((insight) => [
      insight.title || insight.headline,
      insight.type,
      insight.severity,
      typeof insight.confidenceScore === "number" ? `${Math.round(insight.confidenceScore * 100)}%` : "n/a",
      insight.explanation || insight.message,
      insight.chartTitle || "",
    ]),
  ];

  const recommendationRows = [
    ["Recommendation", "Priority", "Impact", "Reason", "Query", "Affected Metric"],
    ...report.recommendations.map((recommendation) => [
      recommendation.text,
      recommendation.priority,
      `${Math.round(recommendation.impactScore)}`,
      recommendation.reason,
      recommendation.query,
      recommendation.affectedMetric || "",
    ]),
  ];

  const sectionRows = [
    ["Section", "Explanation", "Supporting Statistics", "Charts", "Highlights"],
    ...report.sections.map((section) => [
      section.title,
      section.explanation,
      section.supportingStatistics.map((stat) => `${stat.label}: ${stat.value}`).join(" | "),
      section.charts.map((chart) => chart.title).join(" | "),
      section.highlights.map((highlight) => highlight.title).join(" | "),
    ]),
  ];

  const chartRows = [
    ["Chart Title", "Type", "Description", "X Key", "Y Key", "Points"],
    ...report.chartCatalog.map((chart) => [
      chart.title,
      chart.type,
      chart.description,
      chart.xKey || "",
      chart.yKey || "",
      String(chart.points),
    ]),
  ];

  const chartDataRows = [["Chart Title", "Point", "X", "Y", "Raw"]];
  report.sections
    .flatMap((section) => section.charts)
    .reduce((all, chart) => {
      const key = safeText(chart.title).toLowerCase();
      if (all.some((existing) => safeText(existing.title).toLowerCase() === key)) return all;
      all.push(chart);
      return all;
    }, [] as ChartData[])
    .forEach((chart) => {
      chart.data.slice(0, MAX_CHART_EXPORT_ROWS).forEach((row, index) => {
        const xValue = chart.xKey ? safeText(row[chart.xKey]) : String(index + 1);
        const yValue = chart.yKey ? safeText(row[chart.yKey]) : chart.yKeys?.map((key) => `${key}: ${safeText(row[key])}`).join(" | ") || "";
        chartDataRows.push([
          chart.title,
          String(index + 1),
          xValue,
          yValue,
          JSON.stringify(row),
        ]);
      });
    });

  const workbook = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:html="http://www.w3.org/TR/REC-html40">
  <Styles>
    <Style ss:ID="Header">
      <Font ss:Bold="1"/>
      <Interior ss:Color="#E2E8F0" ss:Pattern="Solid"/>
    </Style>
    <Style ss:ID="Body">
      <Alignment ss:Vertical="Top" ss:WrapText="1"/>
    </Style>
  </Styles>
  ${buildWorksheet("Overview", overviewRows)}
  ${buildWorksheet("KPIs", kpiRows)}
  ${buildWorksheet("Insights", insightRows)}
  ${buildWorksheet("Recommendations", recommendationRows)}
  ${buildWorksheet("Sections", sectionRows)}
  ${buildWorksheet("Charts", chartRows)}
  ${buildWorksheet("Chart Data", chartDataRows)}
  ${buildWorksheet("Export Rows", [["Section", "Record Type", "Title", "Detail", "Value", "Charts"], ...exportRows.map((row) => [row.section, row.recordType, row.title, row.detail, row.value, row.charts])])}
</Workbook>`;

  downloadBlob(workbook, `${report.fileBaseName}_report.xls`, "application/vnd.ms-excel;charset=utf-8");
}
