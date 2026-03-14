/**
 * Dataset Quality Intelligence Engine
 *
 * Analyzes dataset for quality issues: missing values, duplicates,
 * invalid dates, low variance columns, high null columns.
 */

import type { DatasetProfile } from "./dataset-profiler";

export interface QualityIssue {
  type: "missing" | "duplicate" | "invalid_date" | "low_variance" | "high_null";
  severity: "info" | "warning" | "critical";
  column?: string;
  message: string;
  value?: string;
}

export interface DataQualityReport {
  score: number; // 0-100
  issues: QualityIssue[];
  validDateColumns: string[];
  duplicateRowCount: number;
  totalRows: number;
}

export function analyzeDataQuality(
  profile: DatasetProfile,
  dataset: Record<string, any>[]
): DataQualityReport {
  const issues: QualityIssue[] = [];
  const totalRows = dataset.length;
  let penaltyPoints = 0;

  // 1. Missing values per column
  for (const [col, stats] of Object.entries(profile.column_stats)) {
    if (stats.missing_percentage > 50) {
      issues.push({
        type: "high_null",
        severity: "critical",
        column: col,
        message: `${stats.missing_percentage.toFixed(0)}% missing values in ${col}`,
        value: `${stats.missing_percentage.toFixed(0)}%`,
      });
      penaltyPoints += 15;
    } else if (stats.missing_percentage > 10) {
      issues.push({
        type: "missing",
        severity: "warning",
        column: col,
        message: `${stats.missing_percentage.toFixed(0)}% missing values in ${col}`,
        value: `${stats.missing_percentage.toFixed(0)}%`,
      });
      penaltyPoints += 5;
    } else if (stats.missing_percentage > 0) {
      issues.push({
        type: "missing",
        severity: "info",
        column: col,
        message: `${stats.missing_percentage.toFixed(1)}% missing values in ${col}`,
        value: `${stats.missing_percentage.toFixed(1)}%`,
      });
      penaltyPoints += 1;
    }
  }

  // 2. Duplicate rows
  const seen = new Set<string>();
  let dupeCount = 0;
  for (const row of dataset) {
    const key = JSON.stringify(row);
    if (seen.has(key)) dupeCount++;
    else seen.add(key);
  }
  if (dupeCount > 0) {
    const dupePct = ((dupeCount / totalRows) * 100).toFixed(1);
    issues.push({
      type: "duplicate",
      severity: dupeCount > totalRows * 0.1 ? "critical" : "warning",
      message: `${dupeCount.toLocaleString()} duplicate rows detected (${dupePct}%)`,
      value: String(dupeCount),
    });
    penaltyPoints += dupeCount > totalRows * 0.1 ? 15 : 5;
  }

  // 3. Invalid date formats
  const validDateCols: string[] = [];
  for (const col of profile.date_columns) {
    let invalidCount = 0;
    for (const row of dataset) {
      const v = row[col];
      if (v != null && String(v).trim() !== "") {
        const d = new Date(v);
        if (isNaN(d.getTime())) invalidCount++;
      }
    }
    if (invalidCount > 0) {
      issues.push({
        type: "invalid_date",
        severity: invalidCount > totalRows * 0.1 ? "warning" : "info",
        column: col,
        message: `${invalidCount} invalid date values in ${col}`,
        value: String(invalidCount),
      });
      penaltyPoints += 3;
    } else {
      validDateCols.push(col);
    }
  }

  // 4. Low variance columns (numeric)
  for (const col of profile.numeric_columns) {
    const stats = profile.column_stats[col];
    if (!stats || stats.mean === undefined || stats.std_dev === undefined) continue;
    const cv = stats.mean !== 0 ? Math.abs(stats.std_dev / stats.mean) : 0;
    if (cv < 0.01 && stats.unique_values > 1) {
      issues.push({
        type: "low_variance",
        severity: "info",
        column: col,
        message: `${col} has extremely low variance (CV=${(cv * 100).toFixed(2)}%)`,
      });
      penaltyPoints += 2;
    }
  }

  // Add positive signals for valid date columns
  for (const col of validDateCols) {
    issues.unshift({
      type: "invalid_date",
      severity: "info",
      column: col,
      message: `Valid date column detected: ${col}`,
    });
  }

  const score = Math.max(0, Math.min(100, 100 - penaltyPoints));

  // Sort: critical first, then warning, then info
  const severityOrder = { critical: 0, warning: 1, info: 2 };
  issues.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

  return { score, issues, validDateColumns: validDateCols, duplicateRowCount: dupeCount, totalRows };
}
