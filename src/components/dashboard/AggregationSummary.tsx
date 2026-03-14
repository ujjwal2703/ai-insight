import { Database } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { ChartData } from "./ChartRenderer";

interface AggregationSummaryProps {
  charts: ChartData[];
}

const AggregationSummary = ({ charts }: AggregationSummaryProps) => {
  const aggChart = charts.find((c) => c._aggregation);
  if (!aggChart) return null;

  const agg = aggChart._aggregation!;
  const level = agg.level.charAt(0).toUpperCase() + agg.level.slice(1);

  return (
    <div className="flex items-center gap-3 rounded-lg border border-border bg-card px-4 py-2 text-sm">
      <Database className="h-4 w-4 text-muted-foreground shrink-0" />
      <div className="flex items-center gap-3 flex-wrap text-muted-foreground">
        <span>
          Aggregation: <Badge variant="secondary" className="ml-1 text-[10px] px-1.5 py-0 h-4">{level}</Badge>
        </span>
        <span className="text-border">•</span>
        <span>Original Rows: <span className="font-medium text-card-foreground">{agg.originalRowCount.toLocaleString()}</span></span>
        <span className="text-border">•</span>
        <span>Rendered Points: <span className="font-medium text-card-foreground">{agg.pointCount.toLocaleString()}</span></span>
      </div>
    </div>
  );
};

export default AggregationSummary;
