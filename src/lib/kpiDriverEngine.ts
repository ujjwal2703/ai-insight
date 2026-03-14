/**
 * KPI Driver Analysis Engine
 *
 * Given a KPI metric column, identifies which categorical segments
 * contribute the most to (or drag on) the metric's total value.
 * This is the "What's Driving This?" intelligence layer.
 */

import type { DatasetProfile } from "./dataset-profiler";

export interface KPIDriver {
  category: string;
  segment: string;
  contribution: number;       // absolute contribution
  contributionPct: number;    // % of total
  avgValue: number;
  count: number;
  isTopContributor: boolean;
  isBottomContributor: boolean;
}

export interface KPIDriverAnalysis {
  column: string;
  label: string;
  totalValue: number;
  segmentedBy: string;
  drivers: KPIDriver[];
  narrative: string;
}

export function analyzeKPIDrivers(
  column: string,
  dataset: Record<string, any>[],
  profile: DatasetProfile
): KPIDriverAnalysis | null {
  // Find the best categorical column to segment by
  const candidates = profile.categorical_columns.filter(cat => {
    const stats = profile.column_stats[cat];
    if (!stats) return false;
    return stats.unique_values >= 2 && stats.unique_values <= 20;
  });

  if (candidates.length === 0) return null;

  // Pick the categorical with highest information value (moderate cardinality)
  const bestCat = candidates.reduce((best, cat) => {
    const u = profile.column_stats[cat].unique_values;
    const bestU = profile.column_stats[best].unique_values;
    // Prefer 3-8 unique values
    const score = (u: number) => u >= 3 && u <= 8 ? 100 - Math.abs(u - 5) : 50 - Math.abs(u - 5);
    return score(u) > score(bestU) ? cat : best;
  });

  // Group by category
  const groups = new Map<string, number[]>();
  for (const row of dataset) {
    const cat = String(row[bestCat] ?? "Unknown");
    const val = Number(row[column]);
    if (isNaN(val)) continue;
    if (!groups.has(cat)) groups.set(cat, []);
    groups.get(cat)!.push(val);
  }

  if (groups.size < 2) return null;

  const totalValue = [...groups.values()]
    .flat()
    .reduce((a, b) => a + b, 0);

  if (totalValue === 0) return null;

  const drivers: KPIDriver[] = [];
  for (const [segment, values] of groups) {
    const contribution = values.reduce((a, b) => a + b, 0);
    drivers.push({
      category: bestCat,
      segment,
      contribution,
      contributionPct: (contribution / totalValue) * 100,
      avgValue: contribution / values.length,
      count: values.length,
      isTopContributor: false,
      isBottomContributor: false,
    });
  }

  drivers.sort((a, b) => b.contribution - a.contribution);
  if (drivers.length > 0) drivers[0].isTopContributor = true;
  if (drivers.length > 1) drivers[drivers.length - 1].isBottomContributor = true;

  // Generate narrative
  const top = drivers[0];
  const bottom = drivers[drivers.length - 1];
  const narrative = `${top.segment} is the largest contributor to ${column}, accounting for ${top.contributionPct.toFixed(1)}% of the total (${top.count} records). ${
    bottom.segment !== top.segment
      ? `${bottom.segment} contributes the least at ${bottom.contributionPct.toFixed(1)}%.`
      : ""
  }`;

  return {
    column,
    label: column,
    totalValue,
    segmentedBy: bestCat,
    drivers: drivers.slice(0, 8),
    narrative,
  };
}
