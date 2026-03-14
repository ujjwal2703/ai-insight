import { useEffect, useMemo, useState } from "react";
import {
  TrendingUp, TrendingDown, Minus, Activity, BrainCircuit, Gauge, CalendarRange,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Line, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Area, ComposedChart, Legend,
} from "recharts";
import { useTheme } from "@/lib/themeStore";
import {
  detectForecastTimeColumn,
  getForecastableMetrics,
  runForecast,
  type ForecastModel,
  type ForecastResult,
} from "@/lib/forecastingEngine";
import type { DatasetProfile } from "@/lib/dataset-profiler";

interface ForecastModuleProps {
  dataset: Record<string, any>[];
  profile: DatasetProfile;
}

const MODEL_OPTIONS: Array<{ value: ForecastModel; label: string }> = [
  { value: "auto", label: "Auto select" },
  { value: "moving_average", label: "Moving average" },
  { value: "exponential_smoothing", label: "Exponential smoothing" },
  { value: "arima_style", label: "ARIMA-style" },
  { value: "trend_extrapolation", label: "Trend extrapolation" },
];

function formatNumber(value: number): string {
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (Math.abs(value) >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toFixed(2);
}

export default function ForecastModule({ dataset, profile }: ForecastModuleProps) {
  const { theme } = useTheme();
  const [selectedMetric, setSelectedMetric] = useState<string>("");
  const [horizon, setHorizon] = useState<number>(6);
  const [selectedModel, setSelectedModel] = useState<ForecastModel>("auto");

  const numericCols = useMemo(() => getForecastableMetrics(profile), [profile]);
  const dateCol = useMemo(() => detectForecastTimeColumn(profile, dataset), [profile, dataset]);

  useEffect(() => {
    if (!selectedMetric && numericCols.length > 0) {
      setSelectedMetric(numericCols[0]);
    }
  }, [numericCols, selectedMetric]);

  const result = useMemo<ForecastResult | null>(() => {
    if (!selectedMetric || !dateCol) return null;
    return runForecast(dataset, profile, selectedMetric, horizon, selectedModel);
  }, [dataset, profile, dateCol, selectedMetric, horizon, selectedModel]);

  const projectedFinal = result?.confidenceIntervals[result.confidenceIntervals.length - 1];
  const lastActual = result?.data.filter((point) => point.actual !== undefined).at(-1)?.actual ?? null;
  const projectedDelta = projectedFinal && lastActual !== null && lastActual !== 0
    ? ((projectedFinal.forecast - lastActual) / Math.abs(lastActual)) * 100
    : null;

  const isDark = theme === "dark" || theme === "professional";
  const gridColor = isDark ? "hsl(222, 14%, 20%)" : "hsl(214, 32%, 93%)";
  const axisColor = isDark ? "hsl(215, 16%, 55%)" : "hsl(215, 16%, 57%)";

  if (!dateCol) {
    return (
      <Card className="border-border bg-card">
        <CardContent className="py-12 text-center">
          <Activity className="mx-auto mb-3 h-10 w-10 text-muted-foreground/40" />
          <p className="text-sm text-muted-foreground">Forecasting requires a date column in your dataset.</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 lg:grid-cols-[1.2fr_1fr_1fr_auto]">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">Metric</label>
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
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">Model</label>
          <Select value={selectedModel} onValueChange={(value) => setSelectedModel(value as ForecastModel)}>
            <SelectTrigger className="h-9 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MODEL_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value} className="text-xs">{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">Horizon</label>
          <Select value={String(horizon)} onValueChange={(value) => setHorizon(Number(value))}>
            <SelectTrigger className="h-9 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="3" className="text-xs">3 periods</SelectItem>
              <SelectItem value="6" className="text-xs">6 periods</SelectItem>
              <SelectItem value="12" className="text-xs">12 periods</SelectItem>
              <SelectItem value="18" className="text-xs">18 periods</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Card className="border-border/60 bg-muted/30 shadow-none">
          <CardContent className="flex h-full items-center gap-2 p-3">
            <CalendarRange className="h-4 w-4 text-primary" />
            <div>
              <p className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground">Time index</p>
              <p className="text-sm font-medium text-foreground">{dateCol}</p>
            </div>
          </CardContent>
        </Card>
      </div>

      {selectedMetric && result ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <MetricCard label="Trend" value={result.trend} icon={result.trend === "up" ? TrendingUp : result.trend === "down" ? TrendingDown : Minus} accent={result.trend === "up" ? "text-emerald-500" : result.trend === "down" ? "text-destructive" : "text-muted-foreground"} />
            <MetricCard label="Growth rate" value={`${result.growthRate > 0 ? "+" : ""}${result.growthRate}%`} icon={Gauge} accent="text-primary" />
            <MetricCard label="Confidence" value={`${result.confidence}%`} icon={BrainCircuit} accent="text-primary" />
            <MetricCard label="Model" value={result.model.replace(/_/g, " ")} icon={Activity} accent="text-primary" />
            <MetricCard label="Projected end" value={projectedFinal ? formatNumber(projectedFinal.forecast) : "n/a"} icon={TrendingUp} accent="text-chart-2" hint={projectedDelta !== null ? `${projectedDelta > 0 ? "+" : ""}${projectedDelta.toFixed(1)}% vs latest actual` : undefined} />
          </div>

          <Card className="border-border bg-card">
            <CardHeader className="flex flex-col gap-2 pb-2 pt-4 md:flex-row md:items-start md:justify-between">
              <div>
                <CardTitle className="text-sm font-medium">{result.metric} forecast trajectory</CardTitle>
                <p className="mt-1 text-xs text-muted-foreground">Historical points: {result.historicalPoints} | Grain: {result.grain} | Time column: {result.timeColumn}</p>
              </div>
              <Badge variant="outline" className="w-fit border-primary/20 bg-primary/5 text-[11px] text-primary">{selectedModel === "auto" ? "Auto-picked model" : "Manual model"}</Badge>
            </CardHeader>
            <CardContent className="px-2 pb-3">
              <ResponsiveContainer width="100%" height={320}>
                <ComposedChart data={result.data} margin={{ top: 10, right: 20, bottom: 20, left: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                  <XAxis dataKey="period" tick={{ fontSize: 10, fill: axisColor }} tickLine={false} axisLine={{ stroke: gridColor }} />
                  <YAxis tick={{ fontSize: 10, fill: axisColor }} tickLine={false} axisLine={false} tickFormatter={(value) => value >= 1000 ? `${(value / 1000).toFixed(0)}K` : String(value)} />
                  <Tooltip contentStyle={{ backgroundColor: isDark ? "hsl(222, 18%, 13%)" : "hsl(0, 0%, 100%)", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 11 }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Area dataKey="upper" stroke="none" fill="hsl(var(--primary))" fillOpacity={0.08} name="Upper bound" dot={false} connectNulls={false} />
                  <Area dataKey="lower" stroke="none" fill="hsl(0, 0%, 100%)" fillOpacity={0} name="Lower bound" dot={false} connectNulls={false} />
                  <Line dataKey="actual" stroke="hsl(var(--primary))" strokeWidth={2} dot={{ r: 2.5, fill: "hsl(var(--primary))" }} name="Actual" connectNulls={false} />
                  <Line dataKey="forecast" stroke="hsl(var(--chart-2))" strokeWidth={2} strokeDasharray="6 3" dot={{ r: 2.5, fill: "hsl(var(--chart-2))" }} name="Forecast" connectNulls={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          <div className="grid gap-3 xl:grid-cols-[1.2fr_0.8fr]">
            <Card className="border-border bg-card">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">Forecast interpretation</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm leading-relaxed text-foreground">{result.summary}</p>
                {projectedFinal && (
                  <div className="grid gap-2 sm:grid-cols-3">
                    <MiniStat label="Lower band" value={formatNumber(projectedFinal.lower)} />
                    <MiniStat label="Expected" value={formatNumber(projectedFinal.forecast)} />
                    <MiniStat label="Upper band" value={formatNumber(projectedFinal.upper)} />
                  </div>
                )}
              </CardContent>
            </Card>

            <Card className="border-border bg-card">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">Model diagnostics</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {result.diagnostics.slice().sort((a, b) => a.rmse - b.rmse).map((diagnostic) => (
                  <div key={diagnostic.model} className="rounded-2xl border border-border/60 bg-muted/20 p-3">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-semibold capitalize text-foreground">{diagnostic.model.replace(/_/g, " ")}</p>
                        <p className="mt-1 text-[11px] text-muted-foreground">MAE {diagnostic.mae} | RMSE {diagnostic.rmse} | MAPE {diagnostic.mape}%</p>
                      </div>
                      {diagnostic.model === result.model && <Badge variant="outline" className="border-primary/20 bg-primary/5 text-[10px] text-primary">Selected</Badge>}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </>
      ) : (
        <Card className="border-border bg-card">
          <CardContent className="py-12 text-center">
            <TrendingUp className="mx-auto mb-3 h-10 w-10 text-muted-foreground/40" />
            <p className="text-sm text-muted-foreground">{selectedMetric ? "Not enough time-series data to generate a forecast. At least 3 periods are required." : "Select a metric to generate a forecast."}</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function MetricCard({ label, value, icon: Icon, accent, hint }: { label: string; value: string; icon: typeof Activity; accent: string; hint?: string }) {
  return (
    <Card className="border-border bg-card">
      <CardContent className="p-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground">{label}</p>
            <p className="mt-1 text-sm font-semibold capitalize text-foreground">{value}</p>
            {hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}
          </div>
          <Icon className={`h-4 w-4 ${accent}`} />
        </div>
      </CardContent>
    </Card>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-border/60 bg-muted/20 p-3">
      <p className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground">{label}</p>
      <p className="mt-1 text-sm font-semibold text-foreground">{value}</p>
    </div>
  );
}
