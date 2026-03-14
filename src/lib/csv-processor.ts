import { supabase } from "@/lib/supabase";
import Papa from "papaparse";
import { profileDataset } from "@/lib/dataset-profiler";
import { buildSemanticSchema } from "@/lib/semanticSchema";
import { selectVisualizations, type VisChartConfig } from "@/lib/visualizationEngine";
import { applyTimeAggregation } from "./timeAggregationEngine";
import { detectOutliers } from "./outlierDetectionEngine";
import { generateInsights } from "./insightEngine";
import { detectMetricRelationships } from "./relationshipEngine";
import { generateAutoKPIs } from "./kpiEngine";
import { generateDerivedMetrics, enrichDataset } from "./derivedMetricsEngine";
import { createSamplingMetadata } from "./scalableAnalytics";

interface ChartData {
  title: string;
  type: "bar" | "line" | "pie" | "grouped_bar" | "scatter" | "histogram" | "horizontal_bar" | "stacked_bar";
  description?: string;
  data: Record<string, any>[];
  xKey: string;
  yKey: string;
  yKeys?: string[];
  analyticalQuestion?: string;
  annotation?: string;
  colorStrategy?: string;
}

type PipelineMode = "full" | "sampled" | "aggregated";

interface ParsedCSVResult {
  headers: string[];
  rows: string[][];
  totalRows: number;
  mode: PipelineMode;
}

const LARGE_DATASET_ROW_THRESHOLD = 100_000;
const ENTERPRISE_DATASET_ROW_THRESHOLD = 1_000_000;
const LARGE_SAMPLE_LIMIT = 5_000;
const ENTERPRISE_SAMPLE_LIMIT = 2_000;
const RAW_DATASET_CAP_SMALL = 3_000;
const RAW_DATASET_CAP_LARGE = 1_000;

function normalizeRow(row: string[] | undefined, headerCount: number): string[] {
  return Array.from({ length: headerCount }, (_, index) => {
    const value = row?.[index];
    return value == null ? "" : String(value);
  });
}

function reservoirInsert(sample: string[][], row: string[], seen: number, limit: number): void {
  if (limit <= 0) return;
  if (sample.length < limit) {
    sample.push(row);
    return;
  }
  const j = Math.floor(Math.random() * seen);
  if (j < limit) {
    sample[j] = row;
  }
}

function shrinkSample(sample: string[][], target: number): string[][] {
  if (sample.length <= target) return sample;
  const next: string[][] = [];
  for (let i = 0; i < sample.length; i++) {
    reservoirInsert(next, sample[i], i + 1, target);
  }
  return next;
}

async function parseCSVAdaptive(text: string): Promise<ParsedCSVResult> {
  return new Promise((resolve, reject) => {
    let headers: string[] = [];
    let rows: string[][] = [];
    let totalRows = 0;
    let mode: PipelineMode = "full";

    Papa.parse<string[]>(text, {
      worker: true,
      skipEmptyLines: "greedy",
      step: (results) => {
        if (results.errors.length > 0) {
          reject(new Error(`CSV parse error: ${results.errors[0].message}`));
          return;
        }

        if (headers.length === 0) {
          headers = (results.data || []).map((header) => String(header ?? "").trim());
          return;
        }

        const normalized = normalizeRow(results.data, headers.length);
        if (normalized.every((cell) => cell === "")) return;

        totalRows += 1;
        if (totalRows > ENTERPRISE_DATASET_ROW_THRESHOLD && mode !== "aggregated") {
          mode = "aggregated";
          rows = shrinkSample(rows, ENTERPRISE_SAMPLE_LIMIT);
        } else if (totalRows > LARGE_DATASET_ROW_THRESHOLD && mode === "full") {
          mode = "sampled";
          rows = shrinkSample(rows, LARGE_SAMPLE_LIMIT);
        }

        if (mode === "full") {
          rows.push(normalized);
          return;
        }

        const sampleLimit = mode === "aggregated" ? ENTERPRISE_SAMPLE_LIMIT : LARGE_SAMPLE_LIMIT;
        reservoirInsert(rows, normalized, totalRows, sampleLimit);
      },
      complete: () => {
        if (headers.length === 0 || headers.every((header) => header === "")) {
          resolve({ headers: [], rows: [], totalRows: 0, mode: "full" });
          return;
        }
        resolve({ headers, rows, totalRows, mode });
      },
      error: (error) => reject(error),
    });
  });
}

function toNum(value: string): number {
  return Number(String(value).trim().replace(/%$/, "")) || 0;
}

function buildChartFromVis(
  config: VisChartConfig,
  headers: string[],
  rows: string[][]
): ChartData | null {
  const xi = headers.indexOf(config.xColumn);
  if (xi === -1) return null;
  const yi = config.yColumn ? headers.indexOf(config.yColumn) : -1;

  const mapType = (ct: VisChartConfig["chartType"]): ChartData["type"] => {
    switch (ct) {
      case "line": return "line";
      case "bar": return "bar";
      case "horizontal_bar": return "horizontal_bar";
      case "histogram": return "histogram";
      case "scatter": return "scatter";
      case "stacked_bar": return "stacked_bar";
      case "pie": return "pie";
      case "donut": return "pie";
    }
  };

  switch (config.chartType) {
    case "line": {
      if (yi === -1) return null;
      const data = rows.map((row) => ({
        [config.xColumn]: row[xi],
        [config.yColumn!]: toNum(row[yi]),
      }));
      return {
        title: config.title,
        type: "line",
        description: config.description,
        data,
        xKey: config.xColumn,
        yKey: config.yColumn!,
        analyticalQuestion: config.analyticalQuestion,
        annotation: config.annotation,
        colorStrategy: config.colorStrategy,
      };
    }

    case "bar":
    case "horizontal_bar":
    case "pie":
    case "donut": {
      if (yi === -1) return null;
      const agg = new Map<string, number>();
      const counts = new Map<string, number>();
      rows.forEach((row) => {
        const key = row[xi] || "Unknown";
        const value = toNum(row[yi]);
        agg.set(key, (agg.get(key) || 0) + value);
        counts.set(key, (counts.get(key) || 0) + 1);
      });
      let entries = Array.from(agg.entries());
      if (config.aggregation === "mean") {
        entries = entries.map(([key, value]) => [key, Math.round((value / (counts.get(key) || 1)) * 100) / 100] as [string, number]);
      }
      const data = entries
        .sort((a, b) => b[1] - a[1])
        .slice(0, config.chartType === "pie" || config.chartType === "donut" ? 8 : 15)
        .map(([key, value]) => ({ [config.xColumn]: key, [config.yColumn!]: value }));
      if (data.length === 0) return null;
      return {
        title: config.title,
        type: mapType(config.chartType),
        description: config.description,
        data,
        xKey: config.xColumn,
        yKey: config.yColumn!,
        analyticalQuestion: config.analyticalQuestion,
        annotation: config.annotation,
        colorStrategy: config.colorStrategy,
      };
    }

    case "scatter": {
      if (yi === -1) return null;
      const sampleSize = Math.min(rows.length, 500);
      const step = Math.max(1, Math.floor(rows.length / sampleSize));
      const data: Record<string, any>[] = [];
      for (let i = 0; i < rows.length && data.length < sampleSize; i += step) {
        const x = toNum(rows[i][xi]);
        const y = toNum(rows[i][yi]);
        if (!isNaN(x) && !isNaN(y)) {
          data.push({ [config.xColumn]: x, [config.yColumn!]: y });
        }
      }
      if (data.length < 5) return null;
      return {
        title: config.title,
        type: "scatter",
        description: config.description,
        data,
        xKey: config.xColumn,
        yKey: config.yColumn!,
        analyticalQuestion: config.analyticalQuestion,
        annotation: config.annotation,
        colorStrategy: config.colorStrategy,
      };
    }

    case "histogram": {
      const values = rows.map((row) => toNum(row[xi])).filter((value) => !isNaN(value));
      if (values.length < 10) return null;
      const min = Math.min(...values);
      const max = Math.max(...values);
      if (min === max) return null;
      const binCount = Math.min(15, Math.ceil(Math.sqrt(values.length)));
      const binWidth = (max - min) / binCount;
      const bins: { range: string; count: number }[] = [];
      for (let bin = 0; bin < binCount; bin++) {
        const lo = min + bin * binWidth;
        const hi = lo + binWidth;
        bins.push({
          range: `${Math.round(lo)}-${Math.round(hi)}`,
          count: values.filter((value) => (bin === binCount - 1 ? value >= lo && value <= hi : value >= lo && value < hi)).length,
        });
      }
      return {
        title: config.title,
        type: "histogram",
        description: config.description,
        data: bins,
        xKey: "range",
        yKey: "count",
        analyticalQuestion: config.analyticalQuestion,
        annotation: config.annotation,
        colorStrategy: config.colorStrategy,
      };
    }

    case "stacked_bar": {
      if (yi === -1) return null;
      const agg = new Map<string, number>();
      rows.forEach((row) => {
        const key = row[xi] || "Unknown";
        const value = toNum(row[yi]);
        agg.set(key, (agg.get(key) || 0) + value);
      });
      const data = Array.from(agg.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([key, value]) => ({ [config.xColumn]: key, [config.yColumn!]: value }));
      if (data.length < 2) return null;
      return {
        title: config.title,
        type: "stacked_bar",
        description: config.description,
        data,
        xKey: config.xColumn,
        yKey: config.yColumn!,
        analyticalQuestion: config.analyticalQuestion,
        annotation: config.annotation,
        colorStrategy: config.colorStrategy,
      };
    }
  }
}

function filterVisualizationConfigs(configs: VisChartConfig[], mode: PipelineMode): VisChartConfig[] {
  if (mode !== "aggregated") return configs;
  return configs.filter((config) => ["line", "bar", "horizontal_bar", "stacked_bar", "pie", "donut"].includes(config.chartType));
}

function buildDataset(headers: string[], rows: string[][]): Record<string, string | number | null>[] {
  return rows.map((row) => {
    const record: Record<string, string | number | null> = {};
    headers.forEach((header, index) => {
      record[header] = row[index] ?? null;
    });
    return record;
  });
}

function buildSummaryTables(charts: ChartData[]): Array<{ title: string; type: string; rows: number; preview: Record<string, any>[] }> {
  return charts.slice(0, 8).map((chart) => ({
    title: chart.title,
    type: chart.type,
    rows: chart.data.length,
    preview: chart.data.slice(0, 8),
  }));
}

export async function processCSVUpload(uploadId: string, fileUrl: string): Promise<void> {
  const { data: existing } = await supabase
    .from("dashboards")
    .select("id")
    .eq("upload_id", uploadId)
    .maybeSingle();

  if (existing) {
    console.log("Dashboard already exists for upload:", uploadId);
    return;
  }

  const response = await fetch(fileUrl);
  if (!response.ok) throw new Error(`Failed to download CSV: ${response.statusText}`);

  const csvText = await response.text();
  const parsed = await parseCSVAdaptive(csvText);
  const { headers, rows, totalRows, mode } = parsed;
  if (headers.length === 0 || rows.length === 0) {
    throw new Error("CSV file is empty or invalid");
  }

  const profile = profileDataset(headers, rows);
  const scaleMeta = createSamplingMetadata(totalRows);
  profile.row_count = totalRows;
  profile.dataset_scale = scaleMeta.scale;
  profile.processing_mode = mode === "full" ? scaleMeta.processingMode : mode === "sampled" ? "sampled" : "streaming";
  profile.sample_row_count = rows.length;
  profile.chunk_size = scaleMeta.chunkSize;
  profile.dataset_summary.row_count = totalRows;
  profile.dataset_summary.dataset_scale = scaleMeta.scale;
  profile.dataset_summary.processing_mode = profile.processing_mode;
  profile.dataset_summary.sample_row_count = rows.length;
  profile.dataset_summary.chunk_size = scaleMeta.chunkSize;
  profile.dataset_summary.dataset_size_classification =
    mode === "aggregated"
      ? `Enterprise-scale aggregated dataset (${totalRows.toLocaleString()} rows)`
      : mode === "sampled"
        ? `Large sampled dataset (${totalRows.toLocaleString()} rows)`
        : profile.dataset_summary.dataset_size_classification;

  console.log("[Pipeline] Dataset profile:", {
    rows: totalRows,
    sampledRows: rows.length,
    mode,
    cols: profile.column_count,
    types: {
      numeric: profile.numeric_columns.length,
      categorical: profile.categorical_columns.length,
      date: profile.date_columns.length,
    },
  });

  let dataset = buildDataset(headers, rows);

  const derivedMetrics = generateDerivedMetrics(profile, dataset);
  if (derivedMetrics.length > 0) {
    dataset = enrichDataset(dataset, derivedMetrics);
    for (const metric of derivedMetrics) {
      const values = dataset.map((row) => Number(row[metric.name])).filter((value) => !isNaN(value));
      if (values.length > 0) {
        const mean = values.reduce((a, b) => a + b, 0) / values.length;
        const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
        if (!profile.numeric_columns.includes(metric.name)) {
          profile.numeric_columns.push(metric.name);
        }
        profile.column_stats[metric.name] = {
          type: "numeric",
          unique_values: new Set(values).size,
          missing_values: dataset.length - values.length,
          missing_percentage: Math.round(((dataset.length - values.length) / dataset.length) * 100),
          cardinality_ratio: values.length === 0 ? 0 : Math.round((new Set(values).size / values.length) * 1000) / 1000,
          sample_values: values.slice(0, 5),
          mean: Math.round(mean * 100) / 100,
          variance: Math.round(variance * 100) / 100,
          std_dev: Math.round(Math.sqrt(variance) * 100) / 100,
          min: Math.min(...values),
          max: Math.max(...values),
          sum: Math.round(values.reduce((a, b) => a + b, 0) * 100) / 100,
          recommended_encoding: "none",
        };
        profile.column_count = Object.keys(profile.column_stats).length;
      }
    }
    console.log(`[Pipeline] Enriched sampled dataset with ${derivedMetrics.length} derived metrics`);
  }

  if (profile.time_series.detected) {
    profile.time_series.candidate_metrics = Array.from(new Set([
      ...profile.time_series.candidate_metrics,
      ...profile.numeric_columns,
    ])).slice(0, 12);
  }
  profile.semantic_schema = buildSemanticSchema(profile);

  const visResult = selectVisualizations(profile);
  const allVisConfigs = filterVisualizationConfigs([...visResult.primary, ...visResult.explore], mode);
  const primaryCount = Math.min(visResult.primary.length, allVisConfigs.length);

  const builtCharts = allVisConfigs
    .map((config) => buildChartFromVis(config, headers, rows))
    .filter((chart): chart is ChartData => chart !== null)
    .map((chart) => ({
      ...chart,
      annotation: [chart.annotation, mode === "sampled" ? "Built from a representative sample for responsiveness." : mode === "aggregated" ? "Enterprise mode: aggregated dashboard built from sampled summaries." : null]
        .filter(Boolean)
        .join(" "),
    }));

  const aggregatedCharts = applyTimeAggregation(
    dataset,
    { rowCount: totalRows, dateColumns: profile.date_columns, numericColumns: profile.numeric_columns },
    builtCharts
  );

  const chartsWithOutliers = detectOutliers(aggregatedCharts);
  const charts = chartsWithOutliers.map((chart, index) => ({ ...chart, _isPrimary: index < primaryCount }));

  const chartTitles = charts.map((chart: any) => chart.title || "");
  const kpis = generateAutoKPIs(profile, dataset, chartTitles);

  const chartInsights = generateInsights(charts as any);
  const relationshipInsights = detectMetricRelationships(dataset, profile);
  const usedHeadlines = new Set(chartInsights.map((insight) => insight.headline));
  const dedupedRelInsights = relationshipInsights.filter((insight) => !usedHeadlines.has(insight.headline));
  const relCount = Math.min(dedupedRelInsights.length, 2);
  const chartCount = Math.min(chartInsights.length, 4 - relCount);
  const engineInsights = [...chartInsights.slice(0, chartCount), ...dedupedRelInsights.slice(0, relCount)];

  const rawDatasetCapped =
    mode === "aggregated"
      ? []
      : dataset.slice(0, mode === "sampled" ? RAW_DATASET_CAP_LARGE : RAW_DATASET_CAP_SMALL);

  const summaryTables = buildSummaryTables(charts as any);

  const { error } = await supabase.from("dashboards").insert({
    upload_id: uploadId,
    kpis,
    charts,
    insights: JSON.stringify({
      summary: "AI generated dashboard",
      pipeline_mode: mode,
      dataset_profile: profile,
      engine_insights: engineInsights,
      raw_dataset: rawDatasetCapped,
      summary_tables: summaryTables,
      derived_metrics: derivedMetrics.map((metric) => ({
        name: metric.name,
        formula: metric.formula,
        type: metric.type,
        sourceColumns: metric.sourceColumns,
        usefulnessScore: metric.usefulnessScore,
        explanation: metric.explanation,
        metadata: metric.metadata,
      })),
    }),
  });

  if (error) throw new Error(`Failed to create dashboard: ${error.message}`);

  console.log("[Pipeline] Dashboard created for upload:", uploadId, { mode, totalRows, storedRows: rows.length });
}


