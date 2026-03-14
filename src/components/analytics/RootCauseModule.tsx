import { useEffect, useMemo, useState } from "react";
import { Search, AlertTriangle, ArrowUp, ArrowDown, Minus, Database, Radar } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Progress } from "@/components/ui/progress";
import { detectRootCauses, type RootCauseResult } from "@/lib/rootCauseEngine";
import type { DatasetProfile } from "@/lib/dataset-profiler";
import type { Insight } from "@/lib/insightEngine";

interface RootCauseModuleProps {
  dataset: Record<string, unknown>[];
  profile: DatasetProfile;
  insights: Insight[];
}

export default function RootCauseModule({ dataset, profile, insights }: RootCauseModuleProps) {
  const [selectedMetric, setSelectedMetric] = useState<string>("");
  const numericCols = profile.numeric_columns;

  useEffect(() => {
    if (!selectedMetric && numericCols.length > 0) {
      setSelectedMetric(numericCols[0]);
    }
  }, [numericCols, selectedMetric]);

  const result = useMemo<RootCauseResult | null>(() => {
    if (!selectedMetric) return null;
    return detectRootCauses(dataset, profile, selectedMetric, insights);
  }, [dataset, profile, selectedMetric, insights]);

  const impactColors = {
    high: "text-destructive border-destructive/30 bg-destructive/5",
    medium: "text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/5",
    low: "text-muted-foreground border-border bg-muted/30",
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 lg:grid-cols-[1.1fr_0.9fr]">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">Analyze metric</label>
          <Select value={selectedMetric} onValueChange={setSelectedMetric}>
            <SelectTrigger className="h-9 text-xs">
              <SelectValue placeholder="Select metric" />
            </SelectTrigger>
            <SelectContent>
              {numericCols.map((col) => (
                <SelectItem key={col} value={col} className="text-xs">{col}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {result && (
          <Card className="border-border/60 bg-muted/20 shadow-none">
            <CardContent className="grid h-full gap-3 p-3 sm:grid-cols-3">
              <Stat label="Baseline avg" value={String(result.baselineValue)} icon={Database} />
              <Stat label="Rows analyzed" value={result.analyzedRows.toLocaleString()} icon={Search} />
              <Stat label="Related insights" value={String(result.relatedInsightCount)} icon={Radar} />
            </CardContent>
          </Card>
        )}
      </div>

      {selectedMetric && result ? (
        <>
          <Card className="border-border bg-card">
            <CardContent className="p-4">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                <div>
                  <p className="text-sm font-medium text-foreground">{result.anomalyDescription}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{result.summary}</p>
                </div>
              </div>
            </CardContent>
          </Card>

          {result.causes.length === 0 ? (
            <Card className="border-border bg-card">
              <CardContent className="py-8 text-center">
                <p className="text-sm text-muted-foreground">No significant contributing factors identified.</p>
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-3 xl:grid-cols-[1.1fr_0.9fr]">
              <div className="space-y-3">
                {result.causes.map((cause, index) => (
                  <Card key={`${cause.factor}-${cause.segment ?? index}`} className="border-border bg-card">
                    <CardContent className="p-4">
                      <div className="min-w-0 flex-1">
                        <div className="mb-1.5 flex flex-wrap items-center gap-2">
                          <Badge variant="outline" className={`h-5 px-2 text-[9px] ${impactColors[cause.impact]}`}>{cause.impact}</Badge>
                          <span className="text-xs font-semibold text-foreground">{cause.factor}</span>
                          {cause.segment && <span className="text-xs text-muted-foreground">{"->"} {cause.segment}</span>}
                          {cause.direction === "increase" ? <ArrowUp className="h-3 w-3 text-emerald-500" /> : cause.direction === "decrease" ? <ArrowDown className="h-3 w-3 text-destructive" /> : <Minus className="h-3 w-3 text-muted-foreground" />}
                        </div>
                        <p className="text-xs leading-relaxed text-muted-foreground">{cause.description}</p>
                        <div className="mt-3 grid gap-2 sm:grid-cols-3">
                          <InlineMetric label="Contribution" value={`${cause.contributionPct}%`} />
                          <InlineMetric label="Evidence rows" value={cause.evidenceCount.toLocaleString()} />
                          <InlineMetric label="Baseline delta" value={cause.baselineDelta === undefined ? "n/a" : `${cause.baselineDelta > 0 ? "+" : ""}${cause.baselineDelta}%`} />
                        </div>
                        <div className="mt-3">
                          <div className="mb-1 flex items-center justify-between">
                            <span className="text-[10px] text-muted-foreground">Driver score</span>
                            <span className="text-[10px] font-medium text-foreground">{cause.score}</span>
                          </div>
                          <Progress value={Math.min(cause.score, 100)} className="h-1.5" />
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>

              <Card className="border-border bg-card">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium">Driver ranking</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {result.causes.map((cause, index) => (
                    <div key={`rank-${cause.factor}-${cause.segment ?? index}`} className="rounded-2xl border border-border/60 bg-muted/20 p-3">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <p className="text-xs font-semibold text-foreground">#{index + 1} {cause.factor}{cause.segment ? `: ${cause.segment}` : ""}</p>
                          <p className="mt-1 text-[11px] text-muted-foreground">{cause.factorType} factor{cause.correlation !== undefined ? ` | corr ${cause.correlation}` : ""}</p>
                        </div>
                        <Badge variant="outline" className="border-primary/20 bg-primary/5 text-[10px] text-primary">{cause.score}</Badge>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>
          )}
        </>
      ) : (
        <Card className="border-border bg-card">
          <CardContent className="py-12 text-center">
            <Search className="mx-auto mb-3 h-10 w-10 text-muted-foreground/40" />
            <p className="text-sm text-muted-foreground">{selectedMetric ? "Unable to analyze this metric. Ensure there is sufficient data." : "Select a metric to analyze its contributing factors."}</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Stat({ label, value, icon: Icon }: { label: string; value: string; icon: typeof Search }) {
  return (
    <div>
      <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
        <Icon className="h-3.5 w-3.5" />
        {label}
      </div>
      <p className="mt-1 text-sm font-semibold text-foreground">{value}</p>
    </div>
  );
}

function InlineMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border/50 bg-background/60 px-2.5 py-2">
      <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">{label}</p>
      <p className="mt-1 text-xs font-semibold text-foreground">{value}</p>
    </div>
  );
}


