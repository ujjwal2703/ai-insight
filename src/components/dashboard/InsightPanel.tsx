import { useState, useCallback } from "react";
import {
  AlertTriangle,
  TrendingUp,
  TrendingDown,
  Activity,
  Link2,
  Lightbulb,
  ChevronRight,
  Sparkles,
  BarChart3,
  CalendarRange,
  Layers3,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { Insight } from "@/lib/insightEngine";
import { cn } from "@/lib/utils";

const typeConfig: Record<string, { icon: typeof TrendingUp; label: string; color: string; tint: string }> = {
  spike: { icon: TrendingUp, label: "Spike", color: "text-emerald-600 dark:text-emerald-400", tint: "bg-emerald-500/10" },
  drop: { icon: TrendingDown, label: "Drop", color: "text-rose-600 dark:text-rose-400", tint: "bg-rose-500/10" },
  trend: { icon: TrendingUp, label: "Trend", color: "text-sky-600 dark:text-sky-400", tint: "bg-sky-500/10" },
  outlier: { icon: AlertTriangle, label: "Anomaly", color: "text-amber-600 dark:text-amber-300", tint: "bg-amber-500/10" },
  volatility: { icon: Activity, label: "Volatility", color: "text-orange-600 dark:text-orange-300", tint: "bg-orange-500/10" },
  relationship: { icon: Link2, label: "Relationship", color: "text-violet-600 dark:text-violet-300", tint: "bg-violet-500/10" },
  seasonality: { icon: CalendarRange, label: "Seasonality", color: "text-cyan-600 dark:text-cyan-300", tint: "bg-cyan-500/10" },
  segmentation: { icon: Layers3, label: "Segmentation", color: "text-emerald-700 dark:text-emerald-300", tint: "bg-emerald-500/10" },
};

const severityConfig = {
  high: "border-rose-500/20 bg-rose-500/6 text-rose-700 dark:text-rose-300",
  medium: "border-amber-500/20 bg-amber-500/6 text-amber-700 dark:text-amber-300",
  low: "border-border bg-muted/40 text-muted-foreground",
};

function scrollToChart(chartTitle: string) {
  const cards = document.querySelectorAll("[data-chart-title]");
  for (const card of cards) {
    if (card.getAttribute("data-chart-title") === chartTitle) {
      card.scrollIntoView({ behavior: "smooth", block: "center" });
      card.classList.add("ring-2", "ring-primary/40");
      setTimeout(() => card.classList.remove("ring-2", "ring-primary/40"), 2000);
      return;
    }
  }
}

function supportingEntries(insight: Insight): Array<{ key: string; value: string }> {
  const source = insight.evidence || insight.supportingData || {};
  return Object.entries(source)
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .slice(0, 4)
    .map(([key, value]) => ({
      key: key.replace(/_/g, " "),
      value: typeof value === "number" ? value.toLocaleString() : Array.isArray(value) ? value.join(", ") : String(value),
    }));
}

function buildSections(insight: Insight) {
  const sections: Array<{ title: string; body: string }> = [];

  if (insight.explanation) {
    sections.push({ title: "Explanation", body: insight.explanation });
  }

  if (insight.cause) {
    sections.push({ title: "Interpretation", body: insight.cause });
  }

  if (insight.observation && insight.observation !== insight.message) {
    sections.push({ title: "Observation", body: insight.observation });
  }

  return sections;
}

interface InsightPanelProps {
  insights: Insight[];
}

const InsightPanel = ({ insights }: InsightPanelProps) => {
  const [expandedIndex, setExpandedIndex] = useState<number | null>(0);

  const toggle = useCallback((index: number) => {
    setExpandedIndex((prev) => (prev === index ? null : index));
  }, []);

  return (
    <Card className="flex h-full flex-col overflow-hidden border-border/60 bg-card shadow-sm">
      <CardContent className="flex flex-1 flex-col p-4 md:p-5">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-card-foreground">Insights</h2>
              <p className="text-xs text-muted-foreground">Evidence-backed findings with explanation and supporting data</p>
            </div>
          </div>
          <Badge variant="outline" className="h-7 rounded-full border-primary/20 bg-background/70 px-3 text-[11px] text-primary">
            {insights.length} findings
          </Badge>
        </div>

        {insights.length > 0 ? (
          <div className="flex flex-1 flex-col gap-3 overflow-y-auto pr-1">
            {insights.slice(0, 6).map((insight, index) => (
              <InsightCard
                key={`${insight.headline}-${index}`}
                insight={insight}
                isExpanded={expandedIndex === index}
                onToggle={() => toggle(index)}
              />
            ))}
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-muted/20 px-6 py-10 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Lightbulb className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-medium text-foreground">No insights yet</p>
              <p className="mt-1 text-xs text-muted-foreground">Insights will appear after analysis detects trends, anomalies, or relationships.</p>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

interface InsightCardProps {
  insight: Insight;
  isExpanded: boolean;
  onToggle: () => void;
}

function InsightCard({ insight, isExpanded, onToggle }: InsightCardProps) {
  const type = typeConfig[insight.type] || typeConfig.trend;
  const Icon = type.icon;
  const evidence = supportingEntries(insight);
  const sections = buildSections(insight);

  return (
    <button
      type="button"
      onClick={onToggle}
      className={cn(
        "w-full overflow-hidden rounded-2xl border p-4 text-left transition-all duration-200",
        isExpanded
          ? "border-primary/20 bg-[linear-gradient(180deg,hsl(var(--card)),color-mix(in_srgb,hsl(var(--card))_88%,hsl(var(--primary))_12%))] shadow-[0_16px_36px_-28px_hsl(var(--primary)/0.55)]"
          : "border-border/60 bg-card hover:border-border hover:shadow-sm"
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className={cn("mt-0.5 flex h-10 w-10 items-center justify-center rounded-2xl", type.tint, type.color)}>
            <Icon className="h-4 w-4" />
          </div>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className={cn("h-6 rounded-full border-transparent px-2.5 text-[10px] font-semibold uppercase tracking-[0.14em]", type.tint, type.color)}>
                {type.label}
              </Badge>
              <Badge variant="outline" className={cn("h-6 rounded-full px-2.5 text-[10px] font-medium", severityConfig[insight.severity])}>
                {insight.severity} impact
              </Badge>
            </div>
            <div>
              <h3 className="text-sm font-semibold leading-snug text-card-foreground md:text-[15px]">{insight.headline}</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{insight.explanation || insight.observation || insight.message}</p>
            </div>
          </div>
        </div>
        <ChevronRight className={cn("mt-1 h-4 w-4 shrink-0 text-muted-foreground transition-transform", isExpanded && "rotate-90 text-primary")} />
      </div>

      {evidence.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {evidence.map((item) => (
            <div key={item.key} className="rounded-xl border border-border/70 bg-background/70 px-3 py-2 text-left">
              <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{item.key}</div>
              <div className="mt-1 text-xs font-medium text-foreground">{item.value}</div>
            </div>
          ))}
        </div>
      )}

      <div className={cn("grid overflow-hidden transition-all duration-300", isExpanded ? "grid-rows-[1fr] pt-4" : "grid-rows-[0fr]")}>
        <div className="min-h-0">
          <div className="space-y-3 border-t border-border/60 pt-4">
            {sections.map((section, index) => (
              <div key={index} className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{section.title}</p>
                <p className="text-sm leading-relaxed text-card-foreground/80">{section.body}</p>
              </div>
            ))}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              {typeof insight.confidenceScore === "number" && (
                <Badge variant="secondary" className="h-7 rounded-full px-3 text-[11px] font-medium text-muted-foreground">
                  Confidence {Math.round(insight.confidenceScore * 100)}%
                </Badge>
              )}
              {insight.chartTitle && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-full border border-border/70 px-3 py-1.5 text-xs font-medium text-primary transition-colors hover:border-primary/30 hover:bg-primary/5"
                  onClick={(event) => {
                    event.stopPropagation();
                    scrollToChart(insight.chartTitle);
                  }}
                >
                  <BarChart3 className="h-3.5 w-3.5" />
                  Show related chart
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </button>
  );
}

export default InsightPanel;
