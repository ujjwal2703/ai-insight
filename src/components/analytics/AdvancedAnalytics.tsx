import { useMemo, useState } from "react";
import { TrendingUp, Search, Users, Sparkles, ChevronRight, Activity, Radar, Layers3 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Separator } from "@/components/ui/separator";
import ForecastModule from "@/components/analytics/ForecastModule";
import RootCauseModule from "@/components/analytics/RootCauseModule";
import SegmentModule from "@/components/analytics/SegmentModule";
import type { DatasetProfile } from "@/lib/dataset-profiler";
import type { Insight } from "@/lib/insightEngine";
import { detectForecastTimeColumn, getForecastableMetrics } from "@/lib/forecastingEngine";
import { cn } from "@/lib/utils";

interface AdvancedAnalyticsProps {
  dataset: Record<string, any>[];
  profile: DatasetProfile;
  insights: Insight[];
  onBack?: () => void;
}

const MODULES = [
  {
    value: "forecast",
    title: "Forecasting",
    subtitle: "Time-series projections, diagnostics, and confidence bands",
    icon: TrendingUp,
    tint: "from-sky-500/12 via-transparent to-transparent",
  },
  {
    value: "rootcause",
    title: "Root Cause Analysis",
    subtitle: "Rank evidence-backed drivers behind KPI movement",
    icon: Search,
    tint: "from-amber-500/12 via-transparent to-transparent",
  },
  {
    value: "segments",
    title: "Segmentation",
    subtitle: "Compare high-impact groups and contribution leaders",
    icon: Users,
    tint: "from-emerald-500/12 via-transparent to-transparent",
  },
] as const;

export default function AdvancedAnalytics({ dataset, profile, insights }: AdvancedAnalyticsProps) {
  const [openModule, setOpenModule] = useState("forecast");

  const moduleReadiness = useMemo(() => {
    const forecastMetricCount = getForecastableMetrics(profile).length;
    const hasDateColumn = Boolean(detectForecastTimeColumn(profile, dataset));
    const anomalyInsightCount = insights.filter((insight) => ["spike", "drop", "outlier"].includes(insight.type)).length;
    const segmentDimensionCount = profile.categorical_columns.filter((column) => {
      const stats = profile.column_stats[column];
      return stats && stats.unique_values >= 2 && stats.unique_values <= 20;
    }).length;

    return {
      forecast: {
        status: hasDateColumn && forecastMetricCount > 0 ? "Ready" : "Limited",
        detail: hasDateColumn ? `${forecastMetricCount} forecastable metrics` : "No reliable date column detected",
      },
      rootcause: {
        status: anomalyInsightCount > 0 ? "Primed" : "Exploratory",
        detail: `${anomalyInsightCount} anomaly-linked insight${anomalyInsightCount === 1 ? "" : "s"}`,
      },
      segments: {
        status: segmentDimensionCount > 0 ? "Ready" : "Limited",
        detail: `${segmentDimensionCount} usable segment dimension${segmentDimensionCount === 1 ? "" : "s"}`,
      },
      summaryStats: [
        { label: "Rows", value: dataset.length.toLocaleString(), icon: Activity },
        { label: "Signals", value: insights.length.toString(), icon: Radar },
        { label: "Dimensions", value: profile.categorical_columns.length.toString(), icon: Layers3 },
      ],
    };
  }, [dataset, profile, insights]);

  return (
    <div className="space-y-6">
      <section className="overflow-hidden rounded-[28px] border border-border/60 bg-[radial-gradient(circle_at_top_left,hsl(var(--primary)/0.16),transparent_40%),linear-gradient(180deg,hsl(var(--card)),color-mix(in_srgb,hsl(var(--card))_90%,hsl(var(--primary))_10%))] p-5 shadow-[0_20px_60px_-36px_hsl(var(--primary)/0.45)] md:p-6">
        <div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-background/70 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-primary">
              <Sparkles className="h-3.5 w-3.5" />
              Advanced Analytics
            </div>
            <div>
              <h2 className="text-2xl font-semibold tracking-tight text-foreground">Predictive and diagnostic workbench</h2>
              <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">Explore forecasting, root-cause signals, and segment intelligence with clearer readiness checks, richer diagnostics, and more actionable comparisons.</p>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {moduleReadiness.summaryStats.map((stat) => {
              const Icon = stat.icon;
              return (
                <div key={stat.label} className="rounded-2xl border border-border/60 bg-background/70 px-4 py-3">
                  <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
                    <Icon className="h-3.5 w-3.5" />
                    {stat.label}
                  </div>
                  <p className="mt-1 text-lg font-semibold text-foreground">{stat.value}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <div className="grid gap-3 md:grid-cols-3">
        {MODULES.map((module) => {
          const Icon = module.icon;
          const active = openModule === module.value;
          const readiness = moduleReadiness[module.value as keyof typeof moduleReadiness] as { status: string; detail: string };
          return (
            <button
              key={module.value}
              type="button"
              onClick={() => setOpenModule(module.value)}
              className={cn(
                "relative overflow-hidden rounded-2xl border p-4 text-left transition-all duration-200",
                active
                  ? "border-primary/30 bg-card shadow-[0_16px_36px_-28px_hsl(var(--primary)/0.6)]"
                  : "border-border/60 bg-card/90 hover:border-border hover:shadow-sm"
              )}
            >
              <div className={cn("absolute inset-0 bg-gradient-to-br", module.tint, active ? "opacity-100" : "opacity-60")} />
              <div className="relative z-[1] space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-background/80 text-primary shadow-sm">
                    <Icon className="h-4 w-4" />
                  </div>
                  <ChevronRight className={cn("h-4 w-4 text-muted-foreground transition-transform", active && "translate-x-0.5 text-primary")} />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-foreground">{module.title}</h3>
                    <Badge variant="outline" className="h-5 rounded-full border-primary/20 bg-background/70 px-2 text-[9px] text-primary">{readiness.status}</Badge>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{module.subtitle}</p>
                  <p className="mt-2 text-[11px] text-muted-foreground">{readiness.detail}</p>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Modules</div>
          <Separator className="flex-1" />
        </div>

        <Accordion type="single" collapsible value={openModule} onValueChange={(value) => value && setOpenModule(value)} className="space-y-4">
          <AccordionItem value="forecast" className="overflow-hidden rounded-3xl border border-border/60 bg-card px-0 shadow-sm">
            <AccordionTrigger className="px-5 py-5 text-left hover:no-underline md:px-6">
              <div className="flex items-start gap-4">
                <div className="mt-0.5 flex h-11 w-11 items-center justify-center rounded-2xl bg-sky-500/10 text-sky-600 dark:text-sky-300"><TrendingUp className="h-4 w-4" /></div>
                <div>
                  <div className="text-base font-semibold text-foreground">Forecasting</div>
                  <div className="mt-1 text-sm text-muted-foreground">Project future values for time-series metrics with confidence intervals, model selection, and diagnostic comparison.</div>
                </div>
              </div>
            </AccordionTrigger>
            <AccordionContent className="px-5 pb-5 md:px-6"><ForecastModule dataset={dataset} profile={profile} /></AccordionContent>
          </AccordionItem>

          <AccordionItem value="rootcause" className="overflow-hidden rounded-3xl border border-border/60 bg-card px-0 shadow-sm">
            <AccordionTrigger className="px-5 py-5 text-left hover:no-underline md:px-6">
              <div className="flex items-start gap-4">
                <div className="mt-0.5 flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-300"><Search className="h-4 w-4" /></div>
                <div>
                  <div className="text-base font-semibold text-foreground">Root Cause Analysis</div>
                  <div className="mt-1 text-sm text-muted-foreground">Trace anomalies and KPI shifts back to likely factors, ranked evidence, segment performance, and directional contributors.</div>
                </div>
              </div>
            </AccordionTrigger>
            <AccordionContent className="px-5 pb-5 md:px-6"><RootCauseModule dataset={dataset} profile={profile} insights={insights} /></AccordionContent>
          </AccordionItem>

          <AccordionItem value="segments" className="overflow-hidden rounded-3xl border border-border/60 bg-card px-0 shadow-sm">
            <AccordionTrigger className="px-5 py-5 text-left hover:no-underline md:px-6">
              <div className="flex items-start gap-4">
                <div className="mt-0.5 flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"><Users className="h-4 w-4" /></div>
                <div>
                  <div className="text-base font-semibold text-foreground">Segmentation</div>
                  <div className="mt-1 text-sm text-muted-foreground">Reveal meaningful customer, product, region, and channel groups ranked by KPI impact with filtered comparison views.</div>
                </div>
              </div>
            </AccordionTrigger>
            <AccordionContent className="px-5 pb-5 md:px-6"><SegmentModule dataset={dataset} profile={profile} /></AccordionContent>
          </AccordionItem>
        </Accordion>
      </div>
    </div>
  );
}
