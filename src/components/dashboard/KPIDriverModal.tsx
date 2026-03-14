import { memo, useMemo } from "react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from "recharts";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { analyzeKPIDrivers, type KPIDriverAnalysis } from "@/lib/kpiDriverEngine";
import type { DatasetProfile } from "@/lib/dataset-profiler";

interface KPIDriverModalProps {
  open: boolean;
  onClose: () => void;
  column: string;
  label: string;
  dataset: Record<string, any>[];
  profile: DatasetProfile | null;
}

const BAR_COLORS = [
  "hsl(217, 91%, 60%)",
  "hsl(160, 84%, 39%)",
  "hsl(25, 95%, 53%)",
  "hsl(262, 83%, 58%)",
  "hsl(38, 92%, 50%)",
  "hsl(0, 84%, 60%)",
  "hsl(190, 80%, 45%)",
  "hsl(330, 70%, 55%)",
];

const KPIDriverModal = memo(({ open, onClose, column, label, dataset, profile }: KPIDriverModalProps) => {
  const analysis = useMemo(() => {
    if (!open || !profile || dataset.length === 0) return null;
    return analyzeKPIDrivers(column, dataset, profile);
  }, [open, column, dataset, profile]);

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold flex items-center gap-2">
            What's Driving {label}?
            {analysis && (
              <Badge variant="outline" className="text-[10px] font-normal">
                by {analysis.segmentedBy}
              </Badge>
            )}
          </DialogTitle>
        </DialogHeader>

        {!analysis ? (
          <p className="text-sm text-muted-foreground py-4">
            No categorical dimensions available to segment this metric.
          </p>
        ) : (
          <div className="space-y-4">
            {/* Narrative */}
            <p className="text-sm leading-relaxed text-card-foreground">
              {analysis.narrative}
            </p>

            {/* Contribution chart */}
            <div className="h-[200px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={analysis.drivers}
                  layout="vertical"
                  margin={{ top: 4, right: 12, bottom: 4, left: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(214, 32%, 93%)" horizontal={false} vertical />
                  <XAxis type="number" tick={{ fontSize: 11, fill: "hsl(215, 16%, 57%)" }} axisLine={false} tickLine={false} />
                  <YAxis
                    dataKey="segment"
                    type="category"
                    width={90}
                    tick={{ fontSize: 11, fill: "hsl(215, 16%, 57%)" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: 8, border: "none",
                      boxShadow: "0 4px 16px rgba(0,0,0,0.08)",
                      fontSize: 12, padding: "8px 12px",
                    }}
                    formatter={(value: number) => [
                      `${value.toLocaleString()} (${((value / analysis.totalValue) * 100).toFixed(1)}%)`,
                      "Contribution",
                    ]}
                  />
                  <Bar dataKey="contribution" radius={[0, 4, 4, 0]}>
                    {analysis.drivers.map((_, i) => (
                      <Cell key={i} fill={BAR_COLORS[i % BAR_COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Driver table */}
            <div className="space-y-1">
              {analysis.drivers.map((d, i) => (
                <div
                  key={d.segment}
                  className={`flex items-center justify-between text-xs px-2 py-1.5 rounded ${
                    d.isTopContributor ? "bg-chart-2/10" : d.isBottomContributor ? "bg-destructive/5" : "bg-muted/30"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <div className="w-2 h-2 rounded-full" style={{ backgroundColor: BAR_COLORS[i % BAR_COLORS.length] }} />
                    <span className="font-medium text-card-foreground">{d.segment}</span>
                    {d.isTopContributor && (
                      <Badge variant="outline" className="text-[9px] px-1 py-0 h-3.5 text-chart-2 border-chart-2/30">
                        Top
                      </Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-muted-foreground">{d.count} records</span>
                    <span className="font-semibold text-card-foreground">{d.contributionPct.toFixed(1)}%</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
});

KPIDriverModal.displayName = "KPIDriverModal";
export default KPIDriverModal;
