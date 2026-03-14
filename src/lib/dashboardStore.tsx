/**
 * Interactive Dashboard State Manager
 *
 * Provides global state for filters, cross-filters, drill-down navigation,
 * assistant-generated charts, and computes filtered datasets for all dashboard components.
 */

import React, { createContext, useContext, useReducer, useMemo, useState, useEffect, type ReactNode } from "react";
import type { DatasetProfile } from "./dataset-profiler";
import type { ChartData } from "@/components/dashboard/ChartRenderer";

export interface CrossFilter {
  column: string;
  value: string;
}

export interface DrillDownEntry {
  column: string;
  value: string;
}

interface FilterState {
  categorical: Record<string, string[]>;
  dateRange: { column: string; start: Date; end: Date } | null;
  crossFilter: CrossFilter | null;
  drillDown: DrillDownEntry[];
  highlightedChartTitle: string | null;
  assistantCharts: ChartData[];
}

export type FilterAction =
  | { type: "SET_FILTER"; column: string; values: string[] }
  | { type: "CLEAR_FILTER"; column: string }
  | { type: "CLEAR_ALL_FILTERS" }
  | { type: "SET_DATE_RANGE"; column: string; start: Date; end: Date }
  | { type: "CLEAR_DATE_RANGE" }
  | { type: "TOGGLE_CROSS_FILTER"; column: string; value: string }
  | { type: "PUSH_DRILL_DOWN"; column: string; value: string }
  | { type: "POP_DRILL_DOWN" }
  | { type: "CLEAR_DRILL_DOWN" }
  | { type: "HIGHLIGHT_CHART"; title: string | null }
  | { type: "ADD_ASSISTANT_CHART"; chart: ChartData }
  | { type: "REMOVE_ASSISTANT_CHART"; id: string }
  | { type: "TOGGLE_PIN_ASSISTANT_CHART"; id: string };

interface DashboardContextValue {
  state: FilterState;
  dispatch: React.Dispatch<FilterAction>;
  rawDataset: Record<string, any>[];
  filteredDataset: Record<string, any>[];
  activeFilterCount: number;
  profile: DatasetProfile | null;
}

const initialState: FilterState = {
  categorical: {},
  dateRange: null,
  crossFilter: null,
  drillDown: [],
  highlightedChartTitle: null,
  assistantCharts: [],
};

function reducer(state: FilterState, action: FilterAction): FilterState {
  switch (action.type) {
    case "SET_FILTER":
      return { ...state, categorical: { ...state.categorical, [action.column]: action.values } };
    case "CLEAR_FILTER": {
      const { [action.column]: _, ...rest } = state.categorical;
      return { ...state, categorical: rest };
    }
    case "CLEAR_ALL_FILTERS":
      return { ...initialState, assistantCharts: state.assistantCharts };
    case "SET_DATE_RANGE":
      return { ...state, dateRange: { column: action.column, start: action.start, end: action.end } };
    case "CLEAR_DATE_RANGE":
      return { ...state, dateRange: null };
    case "TOGGLE_CROSS_FILTER":
      if (state.crossFilter?.column === action.column && state.crossFilter?.value === action.value) {
        return { ...state, crossFilter: null };
      }
      return { ...state, crossFilter: { column: action.column, value: action.value } };
    case "PUSH_DRILL_DOWN":
      return { ...state, drillDown: [...state.drillDown, { column: action.column, value: action.value }] };
    case "POP_DRILL_DOWN":
      return { ...state, drillDown: state.drillDown.slice(0, -1) };
    case "CLEAR_DRILL_DOWN":
      return { ...state, drillDown: [] };
    case "HIGHLIGHT_CHART":
      return { ...state, highlightedChartTitle: action.title };
    case "ADD_ASSISTANT_CHART": {
      const nextCharts = [...state.assistantCharts];
      const chartId = action.chart._assistantMeta?.id;
      const existingIndex = chartId ? nextCharts.findIndex((chart) => chart._assistantMeta?.id === chartId) : -1;
      if (existingIndex >= 0) nextCharts[existingIndex] = action.chart;
      else nextCharts.unshift(action.chart);
      return { ...state, assistantCharts: nextCharts.slice(0, 12) };
    }
    case "REMOVE_ASSISTANT_CHART":
      return { ...state, assistantCharts: state.assistantCharts.filter((chart) => chart._assistantMeta?.id !== action.id) };
    case "TOGGLE_PIN_ASSISTANT_CHART":
      return {
        ...state,
        assistantCharts: state.assistantCharts.map((chart) => chart._assistantMeta?.id === action.id
          ? { ...chart, _assistantMeta: { ...chart._assistantMeta, pinned: !chart._assistantMeta?.pinned } }
          : chart),
      };
    default:
      return state;
  }
}

function applyFilters(dataset: Record<string, any>[], state: FilterState): Record<string, any>[] {
  let result = dataset;

  for (const [col, values] of Object.entries(state.categorical)) {
    if (values.length > 0) {
      result = result.filter((row) => values.includes(String(row[col] ?? "")));
    }
  }

  if (state.dateRange) {
    const { column, start, end } = state.dateRange;
    result = result.filter((row) => {
      const date = new Date(row[column]);
      return !Number.isNaN(date.getTime()) && date >= start && date <= end;
    });
  }

  if (state.crossFilter) {
    const { column, value } = state.crossFilter;
    result = result.filter((row) => String(row[column] ?? "") === value);
  }

  for (const { column, value } of state.drillDown) {
    result = result.filter((row) => String(row[column] ?? "") === value);
  }

  return result;
}

const DashboardContext = createContext<DashboardContextValue | null>(null);

interface DashboardProviderProps {
  rawDataset: Record<string, any>[];
  profile: DatasetProfile | null;
  children: ReactNode;
}

export function DashboardProvider({ rawDataset, profile, children }: DashboardProviderProps) {
  const [state, dispatch] = useReducer(reducer, initialState);

  // Cap very large datasets to prevent browser freeze during filter operations.
  // csv-processor already samples large files, but adds safety here too.
  const filteredDataset = useMemo(() => {
    const RENDER_CAP = 50_000;
    const source = rawDataset.length > RENDER_CAP ? rawDataset.slice(0, RENDER_CAP) : rawDataset;
    return applyFilters(source, state);
  }, [rawDataset, state]);

  const activeFilterCount = useMemo(() => {
    let count = Object.values(state.categorical).filter((value) => value.length > 0).length;
    if (state.dateRange) count++;
    if (state.crossFilter) count++;
    count += state.drillDown.length;
    return count;
  }, [state]);

  const value = useMemo<DashboardContextValue>(
    () => ({ state, dispatch, rawDataset, filteredDataset, activeFilterCount, profile }),
    [state, rawDataset, filteredDataset, activeFilterCount, profile]
  );

  return <DashboardContext.Provider value={value}>{children}</DashboardContext.Provider>;
}

export function useDashboardContext() {
  const context = useContext(DashboardContext);
  if (!context) throw new Error("useDashboardContext must be used within DashboardProvider");
  return context;
}

function toNum(value: any): number {
  const numeric = Number(value);
  return Number.isNaN(numeric) ? 0 : numeric;
}

export function rebuildChartData(chart: ChartData, filteredDataset: Record<string, any>[]): ChartData {
  const xKey = chart.xKey || "";
  const yKey = chart.yKey || "";

  if (filteredDataset.length === 0) {
    return { ...chart, data: [] };
  }

  switch (chart.type) {
    case "bar":
    case "horizontal_bar": {
      const aggregate = new Map<string, number>();
      for (const row of filteredDataset) {
        const key = String(row[xKey] ?? "Unknown");
        aggregate.set(key, (aggregate.get(key) || 0) + toNum(row[yKey]));
      }
      return {
        ...chart,
        data: Array.from(aggregate.entries()).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([key, value]) => ({ [xKey]: key, [yKey]: value })),
        _outliers: undefined,
      };
    }
    case "line": {
      const sorted = [...filteredDataset]
        .filter((row) => row[xKey] != null && row[yKey] != null)
        .sort((a, b) => new Date(a[xKey]).getTime() - new Date(b[xKey]).getTime())
        .map((row) => ({ [xKey]: row[xKey], [yKey]: toNum(row[yKey]) }));
      if (sorted.length > 200) {
        const step = Math.ceil(sorted.length / 200);
        return { ...chart, data: sorted.filter((_, index) => index % step === 0), _aggregation: undefined, _outliers: undefined };
      }
      return { ...chart, data: sorted, _aggregation: undefined, _outliers: undefined };
    }
    case "scatter": {
      const data = filteredDataset
        .filter((row) => !Number.isNaN(toNum(row[xKey])) && !Number.isNaN(toNum(row[yKey])))
        .slice(0, 500)
        .map((row) => ({ [xKey]: toNum(row[xKey]), [yKey]: toNum(row[yKey]) }));
      return { ...chart, data };
    }
    case "histogram": {
      const values = filteredDataset.map((row) => toNum(row[xKey])).filter((value) => !Number.isNaN(value));
      if (values.length < 2) return { ...chart, data: [] };
      const min = Math.min(...values);
      const max = Math.max(...values);
      if (min === max) return { ...chart, data: [{ range: String(min), count: values.length }] };
      const binCount = Math.min(15, Math.ceil(Math.sqrt(values.length)));
      const binWidth = (max - min) / binCount;
      const bins = [];
      for (let index = 0; index < binCount; index++) {
        const low = min + index * binWidth;
        const high = low + binWidth;
        bins.push({
          range: `${Math.round(low)}-${Math.round(high)}`,
          count: values.filter((value) => index === binCount - 1 ? value >= low && value <= high : value >= low && value < high).length,
        });
      }
      return { ...chart, data: bins, xKey: "range", yKey: "count" };
    }
    case "stacked_bar": {
      const aggregate = new Map<string, number>();
      for (const row of filteredDataset) {
        const key = String(row[xKey] ?? "Unknown");
        aggregate.set(key, (aggregate.get(key) || 0) + toNum(row[yKey]));
      }
      return {
        ...chart,
        data: Array.from(aggregate.entries()).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([key, value]) => ({ [xKey]: key, [yKey]: value })),
      };
    }
    default:
      return chart;
  }
}

export function detectDrillTarget(profile: DatasetProfile | null, currentColumn: string): string | null {
  if (!profile) return null;

  const categoricalByCardinality = profile.categorical_columns
    .map((column) => ({ column, cardinality: profile.column_stats[column]?.unique_values || 0 }))
    .sort((a, b) => a.cardinality - b.cardinality);

  const currentIndex = categoricalByCardinality.findIndex((item) => item.column === currentColumn);
  if (currentIndex === -1 || currentIndex >= categoricalByCardinality.length - 1) return null;

  const next = categoricalByCardinality[currentIndex + 1];
  if (next.cardinality <= categoricalByCardinality[currentIndex].cardinality) return null;
  return next.column;
}

export function buildDrillDownChart(originalChart: ChartData, drillColumn: string, filteredDataset: Record<string, any>[]): ChartData {
  const yKey = originalChart.yKey || "";
  const aggregate = new Map<string, number>();
  for (const row of filteredDataset) {
    const key = String(row[drillColumn] ?? "Unknown");
    aggregate.set(key, (aggregate.get(key) || 0) + toNum(row[yKey]));
  }
  return {
    ...originalChart,
    title: `${yKey} by ${drillColumn}`,
    xKey: drillColumn,
    data: Array.from(aggregate.entries()).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([key, value]) => ({ [drillColumn]: key, [yKey]: value })),
    type: originalChart.type === "horizontal_bar" ? "horizontal_bar" : "bar",
    _outliers: undefined,
    _aggregation: undefined,
  };
}
