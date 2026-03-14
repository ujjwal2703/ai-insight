import {
  AlertTriangle,
  BarChart3,
  ClipboardList,
  FileText,
  Layers3,
  LineChart,
  Lightbulb,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import ChartRenderer from "./ChartRenderer";
import type { AnalyticalReport, AnalyticalReportSection, ReportHighlight, ReportStatistic } from "@/lib/reportGenerator";
import { cn } from "@/lib/utils";

const SECTION_META: Record<AnalyticalReportSection["key"], { icon: typeof FileText; tint: string; accent: string }> = {
  executive_summary: { icon: FileText, tint: "bg-sky-500/10", accent: "text-sky-600 dark:text-sky-300" },
  key_kpis: { icon: BarChart3, tint: "bg-emerald-500/10", accent: "text-emerald-600 dark:text-emerald-300" },
  major_trends: { icon: LineChart, tint: "bg-violet-500/10", accent: "text-violet-600 dark:text-violet-300" },
  anomalies: { icon: AlertTriangle, tint: "bg-amber-500/10", accent: "text-amber-600 dark:text-amber-300" },
  segment_analysis: { icon: Layers3, tint: "bg-cyan-500/10", accent: "text-cyan-600 dark:text-cyan-300" },
  recommendations: { icon: Lightbulb, tint: "bg-rose-500/10", accent: "text-rose-600 dark:text-rose-300" },
};

const toneClass: Record<NonNullable<ReportStatistic["tone"]>, string> = {
  default: "border-border/60 bg-background/70 text-foreground",
  positive: "border-emerald-500/20 bg-emerald-500/8 text-emerald-700 dark:text-emerald-300",
  negative: "border-rose-500/20 bg-rose-500/8 text-rose-700 dark:text-rose-300",
  warning: "border-amber-500/20 bg-amber-500/8 text-amber-700 dark:text-amber-300",
};

interface ReportPanelProps {
  report: AnalyticalReport;
  onRecommendationQuery?: (query: string) => void;
}

function StatPill({ stat }: { stat: ReportStatistic }) {
  return (
    <div className={cn("rounded-2xl border px-3 py-3", toneClass[stat.tone || "default"])}>
      <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{stat.label}</div>
      <div className="mt-1 text-sm font-semibold">{stat.value}</div>
    </div>
  );
}

function HighlightCard({ highlight, onRecommendationQuery }: { highlight: ReportHighlight; onRecommendationQuery?: (query: string) => void }) {
  return (
    <div className="rounded-2xl border border-border/60 bg-background/80 p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-foreground">{highlight.title}</div>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{highlight.detail}</p>
        </div>
        {highlight.severity && (
          <Badge variant="outline" className="rounded-full px-2.5 text-[10px] uppercase tracking-[0.14em]">
            {highlight.severity}
          </Badge>
        )}
      </div>

      {highlight.supportingStatistics.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {highlight.supportingStatistics.map((stat, index) => (
            <Badge key={`${highlight.title}-${stat.label}-${index}`} variant="secondary" className="rounded-full px-3 py-1 text-[11px] font-medium">
              {stat.label}: {stat.value}
            </Badge>
          ))}
        </div>
      )}

      {highlight.actionQuery && onRecommendationQuery && (
        <div className="mt-4">
          <Button
            variant="outline"
            size="sm"
            className="h-8 rounded-full px-3 text-xs"
            onClick={() => onRecommendationQuery(highlight.actionQuery!)}
          >
            {highlight.actionLabel || "Ask AI"}
          </Button>
        </div>
      )}
    </div>
  );
}

function SectionCard({ section, onRecommendationQuery }: { section: AnalyticalReportSection; onRecommendationQuery?: (query: string) => void }) {
  const meta = SECTION_META[section.key];
  const Icon = meta.icon;

  return (
    <Card className="border-border/60 bg-card shadow-sm">
      <CardHeader className="space-y-4 pb-0">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="flex items-start gap-3">
            <div className={cn("mt-0.5 flex h-11 w-11 items-center justify-center rounded-2xl", meta.tint, meta.accent)}>
              <Icon className="h-5 w-5" />
            </div>
            <div>
              <CardTitle className="text-lg tracking-tight">{section.title}</CardTitle>
              <CardDescription className="mt-1 max-w-3xl text-sm leading-relaxed">{section.explanation}</CardDescription>
            </div>
          </div>
          <Badge variant="outline" className="h-8 rounded-full px-3 text-[11px] text-muted-foreground">
            {section.charts.length} chart{section.charts.length === 1 ? "" : "s"}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-5 pt-5">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {section.supportingStatistics.map((stat, index) => (
            <StatPill key={`${section.key}-${stat.label}-${index}`} stat={stat} />
          ))}
        </div>

        {section.highlights.length > 0 && (
          <div className="grid gap-3 xl:grid-cols-2">
            {section.highlights.map((highlight, index) => (
              <HighlightCard
                key={`${section.key}-${highlight.title}-${index}`}
                highlight={highlight}
                onRecommendationQuery={onRecommendationQuery}
              />
            ))}
          </div>
        )}

        <div className="grid gap-4 xl:grid-cols-2">
          {section.charts.map((chart, index) => (
            <div key={`${section.key}-${chart.title}-${index}`} className="rounded-[24px] border border-border/60 bg-background/80 p-4 shadow-sm">
              <div className="mb-3 flex items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-foreground">{chart.title}</div>
                  {chart.description && <div className="mt-1 text-xs leading-relaxed text-muted-foreground">{chart.description}</div>}
                </div>
                <Badge variant="secondary" className="rounded-full px-2.5 text-[10px] uppercase tracking-[0.14em]">
                  {chart.type}
                </Badge>
              </div>
              <ChartRenderer chart={chart} height={220} />
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

export default function ReportPanel({ report, onRecommendationQuery }: ReportPanelProps) {
  return (
    <Card className="overflow-hidden border-border/60 bg-card shadow-sm">
      <CardContent className="space-y-6 p-4 md:p-5">
        <div className="flex flex-col gap-4 rounded-[28px] border border-primary/15 bg-[radial-gradient(circle_at_top_left,hsl(var(--primary)/0.16),transparent_42%),linear-gradient(180deg,hsl(var(--card)),color-mix(in_srgb,hsl(var(--card))_90%,hsl(var(--primary))_10%))] p-5 shadow-[0_18px_40px_-30px_hsl(var(--primary)/0.45)] md:flex-row md:items-end md:justify-between">
          <div className="space-y-3">
            <div className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-background/75 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-primary">
              <Sparkles className="h-3.5 w-3.5" />
              Structured Report
            </div>
            <div>
              <h2 className="text-2xl font-semibold tracking-tight text-foreground">Analytical report view</h2>
              <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted-foreground">
                A structured report built from the current dashboard state, organized for executive review and aligned with the export formats.
              </p>
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {report.datasetOverview.slice(0, 6).map((stat, index) => (
              <div key={`${stat.label}-${index}`} className="rounded-2xl border border-border/60 bg-background/75 px-3 py-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{stat.label}</div>
                <div className="mt-1 text-sm font-semibold text-foreground">{stat.value}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {report.sections.map((section) => (
            <Badge key={section.key} variant="outline" className="rounded-full px-3 py-1.5 text-[11px] font-medium text-muted-foreground">
              {section.title}
            </Badge>
          ))}
        </div>

        <div className="space-y-5">
          {report.sections.map((section) => (
            <SectionCard key={section.key} section={section} onRecommendationQuery={onRecommendationQuery} />
          ))}
        </div>

        {report.chartCatalog.length > 0 && (
          <Card className="border-border/60 bg-background/70 shadow-none">
            <CardHeader className="pb-0">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                  <ClipboardList className="h-4 w-4" />
                </div>
                <div>
                  <CardTitle className="text-base">Chart Catalog</CardTitle>
                  <CardDescription>Reference list of the charts included in the current dashboard and export bundle.</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-4">
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {report.chartCatalog.map((chart) => (
                  <div key={chart.title} className="rounded-2xl border border-border/60 bg-card px-4 py-3">
                    <div className="text-sm font-semibold text-foreground">{chart.title}</div>
                    <div className="mt-1 text-xs leading-relaxed text-muted-foreground">{chart.description || `${chart.type} chart with ${chart.points} points`}</div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Badge variant="secondary" className="rounded-full px-2.5 text-[10px] uppercase tracking-[0.14em]">{chart.type}</Badge>
                      <Badge variant="outline" className="rounded-full px-2.5 text-[10px]">{chart.points} points</Badge>
                      {(chart.xKey || chart.yKey) && (
                        <Badge variant="outline" className="rounded-full px-2.5 text-[10px] text-muted-foreground">
                          {chart.xKey || "x"}{" -> "}{chart.yKey || "value"}
                        </Badge>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}
      </CardContent>
    </Card>
  );
}

