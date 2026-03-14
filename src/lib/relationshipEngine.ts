/**
 * Relationship Intelligence Engine
 *
 * Uses the scalable profile relationships when available and falls back to
 * sampled relationship detection for compatibility with the rest of the app.
 */

import type { DatasetProfile } from "./dataset-profiler";
import type { Insight } from "./insightEngine";
import { computeNumericRelationships, reservoirSample, toNumeric } from "./scalableAnalytics";

export function detectMetricRelationships(
  dataset: Record<string, any>[],
  profile: DatasetProfile
): Insight[] {
  const relationships = profile.relationships?.length > 0
    ? profile.relationships
    : computeNumericRelationships(
        reservoirSample(dataset, Math.min(dataset.length, Math.max(512, profile.sample_row_count || 2048))),
        profile.numeric_columns,
        profile.date_columns,
      );

  if (relationships.length === 0) return [];

  return relationships.slice(0, 3).map((relationship) => {
    if (relationship.type === "date_numeric") {
      return {
        type: "relationship",
        chartTitle: `${relationship.columnB} over ${relationship.columnA}`,
        headline: `${relationship.columnB} shows a ${relationship.direction} time relationship`,
        message: `${relationship.columnB} has a ${relationship.strength} ${relationship.direction} association with ${relationship.columnA} (r=${Math.abs(relationship.pearson).toFixed(2)}).`,
        cause: "This signal comes from a sampled time-aware relationship pass, so it is stable enough for recommendation but still worth segment-level follow-up.",
        severity: severityFromStrength(relationship.strength),
      };
    }

    const dominant = Math.abs(relationship.spearman) > Math.abs(relationship.pearson) ? relationship.spearman : relationship.pearson;
    return {
      type: "relationship",
      chartTitle: `${relationship.columnA} ? ${relationship.columnB}`,
      headline: relationship.direction === "positive"
        ? `${relationship.columnA} and ${relationship.columnB} move together`
        : `${relationship.columnA} and ${relationship.columnB} move in opposite directions`,
      message: `${relationship.columnA} and ${relationship.columnB} show a ${relationship.strength} ${relationship.direction} relationship (r=${Math.abs(dominant).toFixed(2)}) across ${relationship.sampleSize.toLocaleString()} sampled rows.`,
      cause: relationship.strength === "strong"
        ? "The effect is strong enough that the metrics likely share a common driver or directly influence one another."
        : "The relationship is directional but not absolute, which usually means other factors contribute alongside it.",
      severity: severityFromStrength(relationship.strength),
    };
  });
}

function severityFromStrength(strength: "weak" | "moderate" | "strong"): Insight["severity"] {
  if (strength === "strong") return "high";
  if (strength === "moderate") return "medium";
  return "low";
}
