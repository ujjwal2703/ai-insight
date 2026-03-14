import { useState, memo } from "react";
import { Maximize2, Download, ArrowDown, Pin, Bot } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import ChartRenderer, { type ChartData } from "./ChartRenderer";
import ChartZoomModal from "./ChartZoomModal";
import LazyChart from "./LazyChart";
import { useDashboardContext, detectDrillTarget } from "@/lib/dashboardStore";

interface ChartCardProps {
  chart: ChartData;
}

/** Dynamic chart height based on chart type and data size */
function getChartHeight(chart: ChartData): number {
  const dataLen = chart.data?.length ?? 0;

  // Horizontal bar charts need more height for labels
  if (chart.type === "horizontal_bar") {
    return Math.min(Math.max(dataLen * 28 + 40, 200), 520);
  }
  // Pie / donut are usually square-ish
  if (chart.type === "pie" || chart.type === "donut") return 240;
  // Scatter plots benefit from more space
  if (chart.type === "scatter") return 280;
  // Histograms
  if (chart.type === "histogram") return 220;
  // Bar charts with many categories need height
  if ((chart.type === "bar" || chart.type === "stacked_bar") && dataLen > 12) return 280;
  // Default
  return 220;
}

const questionLabels: Record<string, string> = {
  trend_over_time: "Trend",
  category_comparison: "Comparison",
  distribution: "Distribution",
  relationship: "Relationship",
  composition: "Composition",
  proportion: "Proportion",
};

const ChartCard = memo(({ chart }: ChartCardProps) => {
  const [zoomed, setZoomed] = useState(false);
  const { state, dispatch, profile } = useDashboardContext();

  const agg         = chart._aggregation;
  const levelLabel  = agg ? agg.level.charAt(0).toUpperCase() + agg.level.slice(1) : "Raw";
  const pointCount  = agg ? agg.pointCount : chart.data?.length ?? 0;
  const isAssistant = Boolean(chart._assistantGenerated);
  const assistantMeta = chart._assistantMeta;
  const questionLabel = (chart as any).analyticalQuestion ? questionLabels[(chart as any).analyticalQuestion] : null;

  const xKey      = chart.xKey || "";
  const drillTarget = (chart.type === "bar" || chart.type === "horizontal_bar" || chart.type === "stacked_bar")
    ? detectDrillTarget(profile, xKey) : null;

  const handleCrossFilter = (column: string, value: string) =>
    dispatch({ type: "TOGGLE_CROSS_FILTER", column, value });

  const handleDrillDown = () => {
    if (!drillTarget || !state.crossFilter) return;
    dispatch({ type: "PUSH_DRILL_DOWN", column: state.crossFilter.column, value: state.crossFilter.value });
    dispatch({ type: "TOGGLE_CROSS_FILTER", column: state.crossFilter.column, value: state.crossFilter.value });
  };

  const isHighlighted = state.highlightedChartTitle === chart.title;
  const chartHeight   = getChartHeight(chart);

  return (
    <>
      <Card
        data-chart-title={chart.title}
        className={`group border-border/60 bg-card shadow-sm transition-all duration-200 hover:shadow-md ${isHighlighted ? "ring-2 ring-primary/40" : ""}`}
      >
        <CardHeader className="flex flex-row items-start justify-between px-4 pb-1 pt-3">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <CardTitle className="text-sm font-semibold leading-tight text-card-foreground">{chart.title}</CardTitle>
              <Badge variant="secondary" className="h-4 bg-muted px-1.5 text-[10px] text-muted-foreground">
                {levelLabel} · {pointCount.toLocaleString()}
              </Badge>
              {questionLabel && (
                <Badge variant="outline" className="h-4 border-primary/30 px-1.5 text-[10px] text-primary">{questionLabel}</Badge>
              )}
              {isAssistant && (
                <Badge variant="outline" className="h-4 border-emerald-500/30 bg-emerald-500/5 px-1.5 text-[10px] text-emerald-600 dark:text-emerald-300">
                  <Bot className="mr-1 h-2.5 w-2.5" />AI
                </Badge>
              )}
              {assistantMeta?.pinned && (
                <Badge variant="outline" className="h-4 border-primary/30 bg-primary/5 px-1.5 text-[10px] text-primary">Pinned</Badge>
              )}
            </div>
            {chart.description && (
              <CardDescription className="text-[11px] leading-snug">{chart.description}</CardDescription>
            )}
          </div>

          {/* Action buttons — visible on hover */}
          <div className="flex items-center gap-0 opacity-0 transition-opacity group-hover:opacity-100 ml-2 shrink-0">
            {drillTarget && state.crossFilter && (
              <Button variant="ghost" size="sm" className="h-6 gap-0.5 px-1.5 text-[10px] text-primary" onClick={handleDrillDown}>
                <ArrowDown className="h-2.5 w-2.5" /> Drill
              </Button>
            )}
            {assistantMeta?.id && (
              <Button variant="ghost" size="icon" className="h-7 w-7"
                onClick={() => dispatch({ type: "TOGGLE_PIN_ASSISTANT_CHART", id: assistantMeta.id })}>
                <Pin className={`h-3.5 w-3.5 ${assistantMeta.pinned ? "text-primary" : ""}`} />
              </Button>
            )}
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setZoomed(true)}>
              <Maximize2 className="h-3.5 w-3.5" />
            </Button>
            <Button variant="ghost" size="icon" className="h-7 w-7">
              <Download className="h-3.5 w-3.5" />
            </Button>
          </div>
        </CardHeader>

        <CardContent className="px-3 pb-3 pt-0">
          <LazyChart height={chartHeight}>
            <ChartRenderer
              chart={chart}
              height={chartHeight}
              onCrossFilter={handleCrossFilter}
              activeCrossFilter={state.crossFilter}
            />
          </LazyChart>
        </CardContent>
      </Card>

      <ChartZoomModal chart={chart} open={zoomed} onClose={() => setZoomed(false)} />
    </>
  );
});

ChartCard.displayName = "ChartCard";
export default ChartCard;
