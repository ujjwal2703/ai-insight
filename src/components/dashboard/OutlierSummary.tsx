import { AlertTriangle } from "lucide-react";
import type { ChartData } from "./ChartRenderer";

interface OutlierSummaryProps {
  charts: ChartData[];
}

const OutlierSummary = ({ charts }: OutlierSummaryProps) => {
  const chartsWithOutliers = charts.filter((c) => c._outliers && c._outliers.length > 0);
  if (chartsWithOutliers.length === 0) return null;

  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-2 text-sm">
      {chartsWithOutliers.map((chart, i) => {
        const outliers = chart._outliers!;
        const largest = outliers.reduce((a, b) => (Math.abs(b.zScore) > Math.abs(a.zScore) ? b : a));
        return (
          <div key={i} className="flex items-center gap-2 text-muted-foreground">
            <AlertTriangle className="h-3.5 w-3.5 text-destructive shrink-0" />
            <span>
              <span className="font-medium text-card-foreground">
                {outliers.length} anomal{outliers.length === 1 ? "y" : "ies"}
              </span>
              {" in \""}{chart.title}{"\" — Largest spike: "}
              <span className="font-medium text-card-foreground">{largest.value.toLocaleString()}</span>
              {" on "}{String(largest.x)}
            </span>
          </div>
        );
      })}
    </div>
  );
};

export default OutlierSummary;
