/**
 * Chart Selection Engine
 *
 * Analyzes a DatasetProfile and returns the optimal set of charts
 * for the dashboard. Pure functions, no side effects.
 */

import type { DatasetProfile, ColumnStats } from "@/lib/dataset-profiler";

/* ───────── Output types ───────── */

export interface ChartConfigOutput {
  type: "bar" | "line" | "scatter" | "donut" | "histogram";
  x: string;
  y?: string;
  title: string;
  description: string;
  aggregation?: "sum" | "mean" | "count";
}

interface ScoredChart extends ChartConfigOutput {
  _score: number;
}

const MAX_CHARTS = 4;
const MAX_COLUMN_REUSE = 2;

/* ───────── Helpers ───────── */

function stat(profile: DatasetProfile, col: string): ColumnStats | undefined {
  return profile.column_stats[col];
}

function isUsable(s: ColumnStats | undefined): boolean {
  return !!s && s.missing_percentage <= 50;
}

function varianceBoost(s: ColumnStats | undefined): number {
  if (!s || s.variance === undefined || s.variance === 0) return 0;
  if (s.std_dev !== undefined && s.mean !== undefined && s.mean !== 0) {
    const cv = Math.abs(s.std_dev / s.mean);
    return Math.min(cv * 2, 3); // cap at 3
  }
  return 1;
}

/* ───────── Selectors ───────── */

function selectLineCharts(profile: DatasetProfile): ScoredChart[] {
  if (profile.row_count <= 20) return [];
  const results: ScoredChart[] = [];

  for (const dateCol of profile.date_columns) {
    const ds = stat(profile, dateCol);
    if (!isUsable(ds)) continue;

    for (const numCol of profile.numeric_columns) {
      const ns = stat(profile, numCol);
      if (!isUsable(ns)) continue;

      let score = 10 + varianceBoost(ns);
      if (profile.row_count > 100) score += 2;

      results.push({
        type: "line",
        x: dateCol,
        y: numCol,
        title: `${numCol} over Time`,
        description: `Trend of ${numCol} across ${dateCol}`,
        _score: score,
      });
    }
  }
  return results;
}

function selectBarCharts(profile: DatasetProfile): ScoredChart[] {
  const results: ScoredChart[] = [];

  for (const catCol of profile.categorical_columns) {
    const cs = stat(profile, catCol);
    if (!isUsable(cs)) continue;
    if (cs!.unique_values < 2 || cs!.unique_values > 20) continue;

    for (const numCol of profile.numeric_columns) {
      const ns = stat(profile, numCol);
      if (!isUsable(ns)) continue;

      // Prefer lower cardinality
      let score = 8 + (20 - cs!.unique_values) * 0.2 + varianceBoost(ns);

      results.push({
        type: "bar",
        x: catCol,
        y: numCol,
        title: `${numCol} by ${catCol}`,
        description: `Aggregated ${numCol} grouped by ${catCol}`,
        aggregation: "sum",
        _score: score,
      });
    }
  }
  return results;
}

function selectScatterCharts(profile: DatasetProfile): ScoredChart[] {
  if (profile.row_count < 10) return [];
  if (profile.numeric_columns.length < 2) return [];

  const results: ScoredChart[] = [];
  const numCols = profile.numeric_columns;

  for (let i = 0; i < numCols.length; i++) {
    for (let j = i + 1; j < numCols.length; j++) {
      const a = numCols[i], b = numCols[j];
      const sa = stat(profile, a), sb = stat(profile, b);
      if (!isUsable(sa) || !isUsable(sb)) continue;

      const corr = sa?.correlation?.[b] ?? 0;
      const absCorr = Math.abs(corr);
      let score = 5 + absCorr * 8;
      if (absCorr >= 0.4) score += 3;

      results.push({
        type: "scatter",
        x: a,
        y: b,
        title: `${b} vs ${a}`,
        description: `Relationship between ${a} and ${b} (r=${corr})`,
        _score: score,
      });
    }
  }
  return results;
}

function selectHistogramCharts(profile: DatasetProfile): ScoredChart[] {
  if (profile.row_count < 50) return [];
  const results: ScoredChart[] = [];

  for (const numCol of profile.numeric_columns) {
    const ns = stat(profile, numCol);
    if (!isUsable(ns)) continue;
    if (ns!.variance === undefined || ns!.variance === 0) continue;

    let score = 4 + varianceBoost(ns);

    results.push({
      type: "histogram",
      x: numCol,
      title: `${numCol} Distribution`,
      description: `Distribution of values in ${numCol}`,
      _score: score,
    });
  }
  return results;
}

function selectDonutCharts(profile: DatasetProfile): ScoredChart[] {
  const results: ScoredChart[] = [];

  for (const catCol of profile.categorical_columns) {
    const cs = stat(profile, catCol);
    if (!isUsable(cs)) continue;
    if (cs!.unique_values < 2 || cs!.unique_values > 5) continue;

    results.push({
      type: "donut",
      x: catCol,
      title: `${catCol} Distribution`,
      description: `Proportion of values in ${catCol}`,
      aggregation: "count",
      _score: 7 + (5 - cs!.unique_values) * 0.5,
    });
  }
  return results;
}

/* ───────── Diversity pass ───────── */

function applyDiversity(charts: ScoredChart[]): ScoredChart[] {
  const columnUse: Record<string, number> = {};
  const result: ScoredChart[] = [];

  for (const chart of charts) {
    const cols = [chart.x, chart.y].filter(Boolean) as string[];
    const wouldExceed = cols.some((c) => (columnUse[c] || 0) >= MAX_COLUMN_REUSE);
    if (wouldExceed) continue;

    cols.forEach((c) => (columnUse[c] = (columnUse[c] || 0) + 1));
    result.push(chart);
    if (result.length >= MAX_CHARTS) break;
  }

  return result;
}

/* ───────── Main entry point ───────── */

export function selectCharts(profile: DatasetProfile): ChartConfigOutput[] {
  const candidates: ScoredChart[] = [
    ...selectLineCharts(profile),
    ...selectBarCharts(profile),
    ...selectScatterCharts(profile),
    ...selectHistogramCharts(profile),
    ...selectDonutCharts(profile),
  ];

  // Sort by score descending
  candidates.sort((a, b) => b._score - a._score);

  // Apply diversity filter
  const selected = applyDiversity(candidates);

  // Strip internal score
  return selected.map(({ _score, ...rest }) => rest);
}
