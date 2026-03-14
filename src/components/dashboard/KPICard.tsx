import { useState, memo, useMemo } from "react";
import { TrendingUp, TrendingDown, Minus, HelpCircle, ArrowRight } from "lucide-react";
import { LineChart, Line, ResponsiveContainer } from "recharts";
import type { AutoKPI } from "@/lib/kpiEngine";
import KPIDriverModal from "./KPIDriverModal";
import { useDashboardContext } from "@/lib/dashboardStore";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface KPICardProps {
  kpi: AutoKPI;
  sparklineData?: number[];
  variant?: "hero" | "default";
}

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

/** Build a short contextual description from KPI data instead of hardcoded strings */
function buildDescription(kpi: AutoKPI, isHero: boolean): string {
  const parts: string[] = [];

  if (kpi.aggregation) {
    const agg = kpi.aggregation.charAt(0).toUpperCase() + kpi.aggregation.slice(1);
    parts.push(`${agg} of ${kpi.column}.`);
  }

  if (kpi.trend === "up" && kpi.trendValue) {
    parts.push(`Up ${kpi.trendValue}${kpi.changeLabel ? " " + kpi.changeLabel : ""}.`);
  } else if (kpi.trend === "down" && kpi.trendValue) {
    parts.push(`Down ${kpi.trendValue}${kpi.changeLabel ? " " + kpi.changeLabel : ""} — worth investigating.`);
  } else if (kpi.trend === "stable") {
    parts.push("Holding steady.");
  }

  if (isHero && parts.length === 0) {
    parts.push("Top-ranked metric in the current view.");
  }

  return parts.join(" ") || `${kpi.column} metric.`;
}

const SPARK_UP      = "hsl(160, 84%, 39%)";
const SPARK_DOWN    = "hsl(0, 84%, 60%)";
const SPARK_NEUTRAL = "hsl(215, 16%, 72%)";

const KPICard = memo(({ kpi, sparklineData, variant = "default" }: KPICardProps) => {
  const [driverOpen, setDriverOpen] = useState(false);
  const { filteredDataset, profile } = useDashboardContext();

  const TrendIcon =
    kpi.trend === "up" ? TrendingUp : kpi.trend === "down" ? TrendingDown : Minus;

  const trendColor =
    kpi.trend === "up"   ? "text-emerald-700 dark:text-emerald-400"
    : kpi.trend === "down" ? "text-rose-700 dark:text-rose-400"
    : "text-muted-foreground";

  const trendBg =
    kpi.trend === "up"   ? "bg-emerald-500/12"
    : kpi.trend === "down" ? "bg-rose-500/12"
    : "bg-muted/80";

  const sparkColor = kpi.trend === "up" ? SPARK_UP : kpi.trend === "down" ? SPARK_DOWN : SPARK_NEUTRAL;

  const sparkData = useMemo(() => {
    if (sparklineData && sparklineData.length > 2) return sparklineData.map((v, i) => ({ i, v }));
    return null;
  }, [sparklineData]);

  const isClickable   = !!kpi.linkedChartTitle;
  const hasCategoricals = profile && profile.categorical_columns.length > 0;
  const isHero        = variant === "hero";
  const description   = useMemo(() => buildDescription(kpi, isHero), [kpi, isHero]);

  return (
    <>
      <div
        className={cn(
          "group relative overflow-hidden rounded-2xl border transition-all duration-200",
          isClickable ? "cursor-pointer hover:-translate-y-0.5" : "",
          isHero
            ? "border-primary/20 bg-gradient-to-br from-primary/5 to-card p-5 shadow-sm"
            : "border-border/60 bg-card p-4 shadow-sm hover:border-border hover:shadow-md"
        )}
        onClick={() => isClickable && scrollToChart(kpi.linkedChartTitle!)}
      >
        {/* Sparkline background */}
        {sparkData && (
          <div className={cn(
            "pointer-events-none absolute bottom-0 right-0",
            isHero ? "h-[56%] w-[58%] opacity-[0.18]" : "h-[48%] w-[56%] opacity-[0.12]"
          )}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={sparkData}>
                <Line type="monotone" dataKey="v" stroke={sparkColor} strokeWidth={isHero ? 2 : 1.5} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}

        {/* Driver button */}
        {hasCategoricals && (
          <button
            aria-label={`Explain drivers for ${kpi.label}`}
            className="absolute right-2.5 top-2.5 z-10 rounded-lg p-1.5 text-muted-foreground opacity-0 transition-all hover:bg-muted hover:text-primary group-hover:opacity-100"
            onClick={(e) => { e.stopPropagation(); setDriverOpen(true); }}
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </button>
        )}

        <div className="relative z-[1] flex h-full flex-col gap-2.5">
          {/* Label + value */}
          <div>
            <div className="flex items-center gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
                {kpi.label}
              </p>
              {isHero && (
                <Badge variant="outline" className="h-4 rounded-full border-primary/20 bg-background/70 px-1.5 text-[10px] text-primary">
                  Key
                </Badge>
              )}
            </div>
            <p className={cn(
              "mt-0.5 font-bold tracking-tight text-foreground",
              isHero ? "text-3xl" : "text-xl"
            )}>
              {kpi.formattedValue}
            </p>
          </div>

          {/* Trend badge */}
          {kpi.trend && (
            <div className={cn("inline-flex w-fit items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", trendColor, trendBg)}>
              <TrendIcon className="h-3 w-3" />
              <span>{kpi.trend === "stable" ? "Stable" : kpi.trendValue || kpi.trend}</span>
              {kpi.changeLabel && kpi.trend !== "stable" && (
                <span className="font-normal opacity-70">{kpi.changeLabel}</span>
              )}
            </div>
          )}

          {/* Description — dynamic, not hardcoded */}
          <p className="mt-auto text-xs leading-relaxed text-muted-foreground">{description}</p>

          {isClickable && (
            <div className="flex items-center gap-1 text-xs font-medium text-primary/80">
              View chart <ArrowRight className="h-3 w-3" />
            </div>
          )}
        </div>
      </div>

      <KPIDriverModal
        open={driverOpen}
        onClose={() => setDriverOpen(false)}
        column={kpi.column}
        label={kpi.label}
        dataset={filteredDataset}
        profile={profile}
      />
    </>
  );
});

KPICard.displayName = "KPICard";
export default KPICard;
