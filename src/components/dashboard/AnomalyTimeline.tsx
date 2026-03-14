import { memo, useMemo } from "react";
import { AlertTriangle } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { ChartData, OutlierPoint } from "@/components/dashboard/ChartRenderer";

interface AnomalyTimelineProps {
  charts: ChartData[];
}

interface TimelineAnomaly {
  chartTitle: string;
  outlier: OutlierPoint;
  xLabel: string;
  position: number; // 0-1 normalized
  severity: number;
}

const AnomalyTimeline = memo(({ charts }: AnomalyTimelineProps) => {
  const anomalies = useMemo(() => {
    const items: TimelineAnomaly[] = [];

    for (const chart of charts) {
      if (!chart._outliers || chart._outliers.length === 0) continue;
      const dataLen = chart.data?.length || 1;

      for (const outlier of chart._outliers) {
        items.push({
          chartTitle: chart.title,
          outlier,
          xLabel: String(outlier.x ?? `Point ${outlier.index}`),
          position: dataLen > 1 ? outlier.index / (dataLen - 1) : 0.5,
          severity: outlier.score ?? 1,
        });
      }
    }

    items.sort((a, b) => a.position - b.position);
    return items;
  }, [charts]);

  if (anomalies.length === 0) return null;

  const maxSeverity = Math.max(...anomalies.map(a => a.severity));

  return (
    <Card className="border-none shadow-sm bg-card">
      <CardContent className="p-4">
        <div className="flex items-center gap-2 mb-3">
          <AlertTriangle className="h-3.5 w-3.5 text-chart-3" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Anomaly Timeline
          </h3>
          <span className="text-[10px] text-muted-foreground ml-auto">
            {anomalies.length} anomal{anomalies.length === 1 ? "y" : "ies"} across {new Set(anomalies.map(a => a.chartTitle)).size} metric{new Set(anomalies.map(a => a.chartTitle)).size > 1 ? "s" : ""}
          </span>
        </div>

        {/* Timeline bar */}
        <TooltipProvider>
          <div className="relative h-10 bg-muted/40 rounded-lg border border-border/50 overflow-hidden">
            {/* Baseline */}
            <div className="absolute top-1/2 left-3 right-3 h-px bg-border" />

            {/* Anomaly markers */}
            {anomalies.map((anomaly, i) => {
              const size = anomaly.severity === 3 ? 14 : anomaly.severity === 2 ? 11 : 8;
              const opacity = 0.5 + (anomaly.severity / maxSeverity) * 0.5;

              return (
                <Tooltip key={i}>
                  <TooltipTrigger asChild>
                    <button
                      className="absolute top-1/2 -translate-y-1/2 rounded-full bg-chart-3 border-2 border-card transition-transform hover:scale-150 cursor-pointer z-10"
                      style={{
                        left: `calc(12px + ${anomaly.position * (100 - 24 / 4)}%)`,
                        width: size,
                        height: size,
                        opacity,
                      }}
                      onClick={() => {
                        const cards = document.querySelectorAll("[data-chart-title]");
                        for (const card of cards) {
                          if (card.getAttribute("data-chart-title") === anomaly.chartTitle) {
                            card.scrollIntoView({ behavior: "smooth", block: "center" });
                            card.classList.add("ring-2", "ring-chart-3/40");
                            setTimeout(() => card.classList.remove("ring-2", "ring-chart-3/40"), 2000);
                            return;
                          }
                        }
                      }}
                    />
                  </TooltipTrigger>
                  <TooltipContent side="top" className="text-xs max-w-[220px]">
                    <p className="font-semibold">{anomaly.chartTitle}</p>
                    <p className="text-muted-foreground">
                      at {anomaly.xLabel} → {anomaly.outlier.value.toLocaleString()}
                    </p>
                    <p className="text-muted-foreground">
                      Confidence: {anomaly.severity}/3
                      {anomaly.outlier.signals ? ` (${anomaly.outlier.signals.join(", ")})` : ""}
                    </p>
                  </TooltipContent>
                </Tooltip>
              );
            })}

            {/* Start/End labels */}
            <span className="absolute bottom-0.5 left-3 text-[9px] text-muted-foreground">Start</span>
            <span className="absolute bottom-0.5 right-3 text-[9px] text-muted-foreground">End</span>
          </div>
        </TooltipProvider>
      </CardContent>
    </Card>
  );
});

AnomalyTimeline.displayName = "AnomalyTimeline";
export default AnomalyTimeline;
