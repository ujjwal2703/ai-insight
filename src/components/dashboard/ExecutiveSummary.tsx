import { memo, useMemo } from "react";
import { Sparkles } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import type { AutoKPI } from "@/lib/kpiEngine";
import type { Insight } from "@/lib/insightEngine";

interface ExecutiveSummaryProps {
  kpis: AutoKPI[];
  insights: Insight[];
  rowCount: number;
  columnCount: number;
  isFiltered: boolean;
  filteredRowCount?: number;
}

function formatNum(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(1)}B`;
  if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
  return v.toLocaleString(undefined, { maximumFractionDigits: 1 });
}

function generateNarrative(kpis: AutoKPI[], insights: Insight[], rowCount: number, columnCount: number, isFiltered: boolean, filteredRowCount?: number): string {
  const parts: string[] = [];

  // Opening context
  const scope = isFiltered && filteredRowCount
    ? `Analyzing ${formatNum(filteredRowCount)} filtered records (from ${formatNum(rowCount)} total)`
    : `Analyzing ${formatNum(rowCount)} records across ${columnCount} dimensions`;
  parts.push(scope + ".");

  // Top KPI highlights
  const trendingUp = kpis.filter(k => k.trend === "up");
  const trendingDown = kpis.filter(k => k.trend === "down");

  if (trendingUp.length > 0) {
    const top = trendingUp[0];
    parts.push(`${top.label} stands at ${top.formattedValue}${top.trendValue ? `, growing ${top.trendValue}` : ""}.`);
  } else if (kpis.length > 0) {
    const top = kpis[0];
    parts.push(`The leading metric, ${top.label}, is ${top.formattedValue}.`);
  }

  if (trendingDown.length > 0) {
    const d = trendingDown[0];
    parts.push(`${d.label} shows a decline${d.trendValue ? ` of ${d.trendValue}` : ""}, warranting attention.`);
  }

  // High-impact insights
  const highInsights = insights.filter(i => i.severity === "high");
  if (highInsights.length > 0) {
    const first = highInsights[0];
    parts.push(first.headline + ".");
    if (highInsights.length > 1) {
      parts.push(`Additionally, ${highInsights[1].headline.toLowerCase()}.`);
    }
  }

  // Relationship insights
  const relationships = insights.filter(i => i.type === "relationship");
  if (relationships.length > 0) {
    parts.push(relationships[0].headline + ".");
  }

  return parts.join(" ");
}

const ExecutiveSummary = memo(({ kpis, insights, rowCount, columnCount, isFiltered, filteredRowCount }: ExecutiveSummaryProps) => {
  const narrative = useMemo(
    () => generateNarrative(kpis, insights, rowCount, columnCount, isFiltered, filteredRowCount),
    [kpis, insights, rowCount, columnCount, isFiltered, filteredRowCount]
  );

  return (
    <Card className="border-none shadow-sm bg-card">
      <CardContent className="p-3">
        <div className="flex items-start gap-2">
          <div className="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 shrink-0 mt-0.5">
            <Sparkles className="h-3 w-3 text-primary" />
          </div>
          <div className="space-y-0.5 min-w-0">
            <h2 className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Executive Summary</h2>
            <p className="text-xs leading-relaxed text-card-foreground">{narrative}</p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
});

ExecutiveSummary.displayName = "ExecutiveSummary";
export default ExecutiveSummary;
