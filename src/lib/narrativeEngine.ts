import type { StructuredInsight } from "./insightEngine";

export interface NarrativeInsightFields {
  title: string;
  message: string;
  observation: string;
  explanation: string;
  businessInterpretation: string;
  trendStrength: number;
  rankingScore: number;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function finiteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function firstNumber(...values: unknown[]): number | undefined {
  for (const value of values) {
    const parsed = finiteNumber(value);
    if (parsed !== undefined) return parsed;
  }
  return undefined;
}

function firstText(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function formatNumber(value: number | undefined): string {
  if (value === undefined) return "n/a";
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 10_000) return `${(value / 1_000).toFixed(1)}K`;
  return Number.isInteger(value)
    ? value.toLocaleString()
    : value.toLocaleString(undefined, { maximumFractionDigits: 1 });
}

function formatPercent(value: number | undefined, absolute = false): string {
  if (value === undefined) return "n/a";
  const shown = absolute ? Math.abs(value) : value;
  const sign = absolute ? "" : shown >= 0 ? "+" : "";
  return `${sign}${shown.toFixed(1)}%`;
}

function metricLabel(insight: StructuredInsight): string {
  return firstText(insight.metric, insight.chartTitle) || "This metric";
}

function qualifyChange(magnitude: number): string {
  if (magnitude >= 25) return "strong";
  if (magnitude >= 12) return "solid";
  if (magnitude >= 5) return "moderate";
  return "slight";
}

function strengthLabel(strength: number): string {
  if (strength >= 0.75) return "persistent";
  if (strength >= 0.45) return "meaningful";
  return "emerging";
}

export function computeTrendStrength(insight: StructuredInsight): number {
  const evidence = insight.evidence || {};
  const supporting = insight.supportingData || {};

  switch (insight.insightType) {
    case "trend": {
      const slope = Math.abs(firstNumber(evidence.normalized_slope, supporting.normalizedSlope) ?? 0);
      const changePct = Math.abs(firstNumber(evidence.change_pct, supporting.changePct) ?? 0);
      return round(clamp(Math.max(slope / 0.2, changePct / 30), 0.05, 1));
    }
    case "volatility": {
      const cv = firstNumber(evidence.coefficient_of_variation, supporting.coefficientOfVariation) ?? 0;
      const p10 = firstNumber(evidence.p10, supporting.p10);
      const p90 = firstNumber(evidence.p90, supporting.p90);
      const median = Math.abs(firstNumber(evidence.median, supporting.median) ?? 0);
      const spreadStrength = p10 !== undefined && p90 !== undefined
        ? Math.abs(p90 - p10) / Math.max(median, 1)
        : 0;
      return round(clamp(Math.max(cv / 0.8, spreadStrength / 2.2), 0.05, 1));
    }
    case "spike":
    case "drop": {
      const zScore = Math.abs(firstNumber(evidence.z_score, supporting.zScore) ?? 0);
      const value = firstNumber(evidence.value, supporting.value);
      const baseline = Math.abs(firstNumber(evidence.baseline_median, supporting.median) ?? 0);
      const deviationRatio = value !== undefined ? Math.abs(value - baseline) / Math.max(baseline, 1) : 0;
      return round(clamp(Math.max(zScore / 3.5, deviationRatio / 1.5), 0.05, 1));
    }
    case "outlier": {
      const anomalyScore = firstNumber(evidence.anomaly_score, supporting.anomalyScore) ?? 0;
      const anomalyCount = firstNumber(evidence.anomaly_count, supporting.anomalyCount) ?? 0;
      return round(clamp(Math.max(anomalyScore / 4.5, anomalyCount / 4), 0.05, 1));
    }
    case "seasonality": {
      const autocorrelation = Math.abs(firstNumber(evidence.autocorrelation, supporting.autocorrelation) ?? 0);
      return round(clamp(autocorrelation, 0.05, 1));
    }
    case "relationship": {
      const correlation = Math.abs(firstNumber(evidence.correlation, supporting.correlation) ?? 0);
      return round(clamp(correlation, 0.05, 1));
    }
    case "segmentation": {
      const share = firstNumber(evidence.leading_share_pct, supporting.leadingSharePct) ?? 0;
      const disparity = firstNumber(evidence.disparity_ratio, supporting.disparityRatio) ?? 0;
      return round(clamp(Math.max(share / 55, disparity / 5), 0.05, 1));
    }
    default:
      return round(clamp(insight.statisticalSignificance ?? 0.1, 0.05, 1));
  }
}

function computeRankingScore(insight: StructuredInsight, trendStrength: number): number {
  const impact = insight.impactScore ?? 0;
  const significance = (insight.statisticalSignificance ?? 0) * 100;
  return round(impact * 0.5 + significance * 0.3 + trendStrength * 100 * 0.2);
}

function buildTrendNarrative(insight: StructuredInsight, trendStrength: number): Omit<NarrativeInsightFields, "trendStrength" | "rankingScore"> {
  const metric = metricLabel(insight);
  const supporting = insight.supportingData || {};
  const changePct = firstNumber(insight.evidence?.change_pct, supporting.changePct) ?? 0;
  const startValue = firstNumber(insight.evidence?.previous_period, supporting.startValue);
  const endValue = firstNumber(insight.evidence?.current_period, supporting.endValue);
  const points = firstNumber(insight.evidence?.observation_count, supporting.points);
  const slope = firstNumber(insight.evidence?.normalized_slope, supporting.normalizedSlope);
  const increasing = changePct >= 0;
  const qualifier = qualifyChange(Math.abs(changePct));
  const persistence = strengthLabel(trendStrength);

  return {
    title: `${metric} shows ${qualifier} ${increasing ? "growth" : "decline"}`,
    message: `${metric} experienced ${qualifier} ${increasing ? "growth" : "decline"}, ${increasing ? "rising" : "falling"} ${formatPercent(changePct, true)} from the first to the latest observed period.`,
    observation: `${metric} ${increasing ? "increased" : "decreased"} by ${formatPercent(changePct, true)} from ${formatNumber(startValue)} to ${formatNumber(endValue)}${points ? ` across ${points} observations` : ""}.`,
    explanation: `${metric} moved from ${formatNumber(startValue)} to ${formatNumber(endValue)}${points ? ` over ${points} observed periods` : ""}, which points to ${persistence} directional movement rather than a one-period fluctuation.${slope !== undefined ? ` The normalized slope of ${slope.toFixed(2)} supports that reading.` : ""}`,
    businessInterpretation: increasing
      ? `Recent periods show stronger momentum in ${metric}, so it is worth checking whether the drivers behind the improvement are sustainable.`
      : `Recent periods show softer ${metric}, so it is worth checking whether the decline is temporary or part of a broader shift.`,
  };
}

function buildVolatilityNarrative(insight: StructuredInsight, trendStrength: number): Omit<NarrativeInsightFields, "trendStrength" | "rankingScore"> {
  const metric = metricLabel(insight);
  const supporting = insight.supportingData || {};
  const p10 = firstNumber(insight.evidence?.p10, supporting.p10);
  const p90 = firstNumber(insight.evidence?.p90, supporting.p90);
  const median = firstNumber(insight.evidence?.median, supporting.median);
  const cv = firstNumber(insight.evidence?.coefficient_of_variation, supporting.coefficientOfVariation) ?? 0;

  return {
    title: `${metric} shows elevated volatility`,
    message: `${metric} is moving within a wide operating range, which makes short-term performance less predictable.`,
    observation: `Most observed ${metric} values sit between ${formatNumber(p10)} and ${formatNumber(p90)}, while the median is ${formatNumber(median)}.`,
    explanation: `The coefficient of variation is ${(cv * 100).toFixed(1)}%, which indicates materially uneven movement around the typical level.${trendStrength >= 0.65 ? " The variability is strong enough to affect planning and forecasting reliability." : ""}`,
    businessInterpretation: `Planning around ${metric} should use ranges rather than single-point expectations until the main drivers of variation are better understood.`,
  };
}

function buildExtremeNarrative(insight: StructuredInsight, trendStrength: number): Omit<NarrativeInsightFields, "trendStrength" | "rankingScore"> {
  const metric = metricLabel(insight);
  const supporting = insight.supportingData || {};
  const isSpike = insight.insightType === "spike";
  const label = firstText(insight.evidence?.point_label, supporting.pointLabel);
  const value = firstNumber(insight.evidence?.value, supporting.value);
  const baseline = firstNumber(insight.evidence?.baseline_median, supporting.median);
  const zScore = firstNumber(insight.evidence?.z_score, supporting.zScore);

  return {
    title: `${metric} recorded a sharp ${isSpike ? "spike" : "drop"}${label ? ` at ${label}` : ""}`,
    message: `${metric} showed a pronounced ${isSpike ? "upside" : "downside"} deviation${label ? ` at ${label}` : ""}, well outside its usual level.`,
    observation: `${metric} reached ${formatNumber(value)}${label ? ` at ${label}` : ""}, compared with a typical level near ${formatNumber(baseline)}.`,
    explanation: `This point sits outside the robust IQR bounds used by the statistical engine${zScore !== undefined ? ` and carries a z-score of ${zScore.toFixed(2)}` : ""}, which makes it a grounded outlier in the observed distribution.${trendStrength >= 0.7 ? " The size of the deviation is large enough to deserve immediate review." : ""}`,
    businessInterpretation: `Review what changed around ${label || "the flagged point"} to determine whether this was a one-off event, a data-quality issue, or the start of a new level.`,
  };
}

function buildOutlierNarrative(insight: StructuredInsight, trendStrength: number): Omit<NarrativeInsightFields, "trendStrength" | "rankingScore"> {
  const metric = metricLabel(insight);
  const supporting = insight.supportingData || {};
  const anomalyCount = firstNumber(insight.evidence?.anomaly_count, supporting.anomalyCount) ?? 0;
  const strongestValue = firstNumber(insight.evidence?.strongest_value, supporting.strongestValue);
  const strongestLabel = firstText(insight.evidence?.strongest_label, supporting.strongestLabel);
  const anomalyScore = firstNumber(insight.evidence?.anomaly_score, supporting.anomalyScore);
  const signals = Array.isArray(insight.evidence?.detector_signals) ? insight.evidence?.detector_signals : supporting.detectorSignals;
  const signalCount = Array.isArray(signals) ? signals.length : 0;

  return {
    title: `${metric} contains ${anomalyCount.toFixed(0)} flagged anomal${anomalyCount === 1 ? "y" : "ies"}`,
    message: `${metric} includes statistically flagged anomalies, led by the strongest deviation${strongestLabel ? ` at ${strongestLabel}` : ""}.`,
    observation: `${anomalyCount.toFixed(0)} anomal${anomalyCount === 1 ? "y was" : "ies were"} detected in ${metric}, with the strongest reaching ${formatNumber(strongestValue)}${strongestLabel ? ` at ${strongestLabel}` : ""}.`,
    explanation: `${anomalyScore !== undefined ? `The top anomaly scored ${anomalyScore.toFixed(2)}` : "The top anomaly was supported by the detection engine"}${signalCount ? ` and was confirmed by ${signalCount} detection signal${signalCount === 1 ? "" : "s"}` : ""}, which increases confidence that the deviation is real.${trendStrength >= 0.7 ? " Exceptional values at this strength can materially distort aggregates and forecasts." : ""}`,
    businessInterpretation: `This pattern deserves targeted investigation because statistically unusual points can distort totals, averages, and forecasts.`,
  };
}

function buildSeasonalityNarrative(insight: StructuredInsight): Omit<NarrativeInsightFields, "trendStrength" | "rankingScore"> {
  const metric = metricLabel(insight);
  const supporting = insight.supportingData || {};
  const seasonalLag = firstNumber(insight.evidence?.seasonal_lag, supporting.seasonalLag) ?? 0;
  const autocorrelation = firstNumber(insight.evidence?.autocorrelation, supporting.autocorrelation);
  const points = firstNumber(insight.evidence?.observation_count, supporting.points);

  return {
    title: `${metric} follows a recurring seasonal pattern`,
    message: `${metric} repeats a similar rhythm roughly every ${seasonalLag.toFixed(0)} periods, indicating a recurring cycle in the data.`,
    observation: `${metric} repeats a similar pattern about every ${seasonalLag.toFixed(0)} periods${autocorrelation !== undefined ? ` with lagged autocorrelation of ${autocorrelation.toFixed(2)}` : ""}${points ? ` across ${points} observations` : ""}.`,
    explanation: `The repeating interval is strong enough to stand out statistically, which means this behavior is more consistent with a recurring cycle than with a one-time trend.`,
    businessInterpretation: `This cadence can inform calendar-based planning, staffing, or campaign timing if the same operating conditions continue.`,
  };
}

function buildRelationshipNarrative(insight: StructuredInsight): Omit<NarrativeInsightFields, "trendStrength" | "rankingScore"> {
  const supporting = insight.supportingData || {};
  const xColumn = firstText(insight.evidence?.x_column, supporting.xKey, insight.columns?.[0]) || "the compared variable";
  const yColumn = firstText(insight.evidence?.y_column, supporting.yKey, insight.metric) || metricLabel(insight);
  const correlation = firstNumber(insight.evidence?.correlation, supporting.correlation) ?? 0;
  const sampleSize = firstNumber(insight.evidence?.sample_size, supporting.sampleSize);
  const positive = correlation >= 0;

  return {
    title: `${yColumn} has a ${positive ? "positive" : "negative"} relationship with ${xColumn}`,
    message: `${yColumn} moves in a ${positive ? "similar" : "counter"} direction to ${xColumn}, with correlation ${correlation.toFixed(2)}.`,
    observation: `${xColumn} and ${yColumn} show a ${positive ? "positive" : "negative"} correlation of ${correlation.toFixed(2)}${sampleSize ? ` across ${sampleSize} observations` : ""}.`,
    explanation: `A correlation of ${correlation.toFixed(2)} is strong enough to treat ${xColumn} as a useful companion signal when monitoring ${yColumn}, while still avoiding any claim of direct causation.`,
    businessInterpretation: `When ${xColumn} moves materially, ${yColumn} is more likely to move in the ${positive ? "same" : "opposite"} direction as well.`,
  };
}

function buildSegmentationNarrative(insight: StructuredInsight, trendStrength: number): Omit<NarrativeInsightFields, "trendStrength" | "rankingScore"> {
  const metric = metricLabel(insight);
  const supporting = insight.supportingData || {};
  const segment = firstText(insight.evidence?.leading_segment, supporting.leadingSegment) || "The leading segment";
  const share = firstNumber(insight.evidence?.leading_share_pct, supporting.leadingSharePct) ?? 0;
  const leadingValue = firstNumber(insight.evidence?.leading_value, supporting.leadingValue);
  const disparity = firstNumber(insight.evidence?.disparity_ratio, supporting.disparityRatio);
  const segmentCount = firstNumber(insight.evidence?.segment_count, supporting.segmentCount);

  return {
    title: `${segment} is the leading contributor to ${metric}`,
    message: `${segment} contributes a disproportionate share of ${metric}, making it a primary driver of the visible total.`,
    observation: `${segment} contributes ${share.toFixed(1)}% of visible ${metric}${leadingValue !== undefined ? `, totaling ${formatNumber(leadingValue)}` : ""}${segmentCount ? ` across ${segmentCount} compared segments` : ""}.`,
    explanation: `${disparity !== undefined ? `The disparity ratio of ${disparity.toFixed(2)}` : "The concentration level"} shows that performance is not evenly distributed across segments.${trendStrength >= 0.7 ? ` With ${share.toFixed(1)}% of visible ${metric} concentrated here, this segment has outsized influence on the total.` : ""}`,
    businessInterpretation: `Changes in ${segment} will have an outsized effect on aggregate ${metric}, so segment-specific actions matter more than broad averages here.`,
  };
}

function buildFallbackNarrative(insight: StructuredInsight): Omit<NarrativeInsightFields, "trendStrength" | "rankingScore"> {
  const metric = metricLabel(insight);
  return {
    title: insight.headline || `${metric} insight`,
    message: insight.message || `${metric} stands out based on the observed statistical signal.`,
    observation: insight.observation || insight.message || `${metric} shows a measurable pattern in the current dataset.`,
    explanation: insight.explanation || `This narrative is grounded in the statistical outputs captured in the supporting data for ${metric}.`,
    businessInterpretation: insight.businessInterpretation || `Use the supporting data to validate how material this pattern is for decisions tied to ${metric}.`,
  };
}

export function applyNarrativeLayer(insights: StructuredInsight[]): StructuredInsight[] {
  const enriched = insights.map((insight) => {
    const trendStrength = computeTrendStrength(insight);
    let narrative: Omit<NarrativeInsightFields, "trendStrength" | "rankingScore">;

    switch (insight.insightType) {
      case "trend":
        narrative = buildTrendNarrative(insight, trendStrength);
        break;
      case "volatility":
        narrative = buildVolatilityNarrative(insight, trendStrength);
        break;
      case "spike":
      case "drop":
        narrative = buildExtremeNarrative(insight, trendStrength);
        break;
      case "outlier":
        narrative = buildOutlierNarrative(insight, trendStrength);
        break;
      case "seasonality":
        narrative = buildSeasonalityNarrative(insight);
        break;
      case "relationship":
        narrative = buildRelationshipNarrative(insight);
        break;
      case "segmentation":
        narrative = buildSegmentationNarrative(insight, trendStrength);
        break;
      default:
        narrative = buildFallbackNarrative(insight);
        break;
    }

    const rankingScore = computeRankingScore(insight, trendStrength);

    return {
      ...insight,
      title: narrative.title,
      headline: narrative.title,
      message: narrative.message,
      observation: narrative.observation,
      explanation: narrative.explanation,
      businessInterpretation: narrative.businessInterpretation,
      trendStrength,
      rankingScore,
    };
  });

  return enriched.sort((a, b) =>
    (b.rankingScore ?? 0) - (a.rankingScore ?? 0)
    || (b.impactScore ?? 0) - (a.impactScore ?? 0)
    || (b.statisticalSignificance ?? 0) - (a.statisticalSignificance ?? 0)
    || (b.confidenceScore ?? 0) - (a.confidenceScore ?? 0)
    || a.headline.localeCompare(b.headline)
  );
}
