import { useMemo, useState } from "react";
import { Users, ArrowUpRight, ArrowDownRight, Minus, Trophy, SlidersHorizontal, LayoutGrid } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Cell,
} from "recharts";
import { useTheme } from "@/lib/themeStore";
import { discoverSegments, type SegmentDiscoveryResult, type SegmentGroup } from "@/lib/segmentDiscoveryEngine";
import type { DatasetProfile } from "@/lib/dataset-profiler";

interface SegmentModuleProps {
  dataset: Record<string, any>[];
  profile: DatasetProfile;
}

function formatNumber(value: number): string {
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (Math.abs(value) >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toFixed(2);
}

export default function SegmentModule({ dataset, profile }: SegmentModuleProps) {
  const { theme } = useTheme();
  const [expandedGroup, setExpandedGroup] = useState<number | null>(0);
  const [selectedMetric, setSelectedMetric] = useState<string>("all");
  const [selectedDimension, setSelectedDimension] = useState<string>("all");

  const result = useMemo<SegmentDiscoveryResult | null>(() => discoverSegments(dataset, profile), [dataset, profile]);

  const isDark = theme === "dark" || theme === "professional";
  const gridColor = isDark ? "hsl(222, 14%, 20%)" : "hsl(214, 32%, 93%)";
  const axisColor = isDark ? "hsl(215, 16%, 55%)" : "hsl(215, 16%, 57%)";

  const tierColors = {
    high: "hsl(var(--chart-2))",
    average: "hsl(var(--primary))",
    low: "hsl(var(--destructive))",
  };

  const tierBadgeStyles = {
    high: "text-emerald-600 dark:text-emerald-400 border-emerald-500/30 bg-emerald-500/5",
    average: "text-primary border-primary/30 bg-primary/5",
    low: "text-destructive border-destructive/30 bg-destructive/5",
  };

  const availableMetrics = useMemo(() => Array.from(new Set(result?.groups.map((group) => group.metricColumn) ?? [])), [result]);
  const availableDimensions = useMemo(() => Array.from(new Set(result?.groups.map((group) => group.categoryColumn) ?? [])), [result]);

  const filteredGroups = useMemo(() => {
    if (!result) return [];
    return result.groups.filter((group) =>
      (selectedMetric === "all" || group.metricColumn === selectedMetric) &&
      (selectedDimension === "all" || group.categoryColumn === selectedDimension)
    );
  }, [result, selectedMetric, selectedDimension]);

  const rankedVisibleSegments = useMemo(
    () => filteredGroups.flatMap((group) => group.segments).sort((a, b) => b.impactScore - a.impactScore).slice(0, 6),
    [filteredGroups]
  );

  if (!result) {
    return (
      <Card className="border-border bg-card">
        <CardContent className="py-12 text-center">
          <Users className="mx-auto mb-3 h-10 w-10 text-muted-foreground/40" />
          <p className="text-sm text-muted-foreground">Not enough categorical data to discover segments.</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card className="border-border bg-card">
        <CardContent className="space-y-4 p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="text-sm leading-relaxed text-foreground">{result.summary}</p>
              {result.topInsights.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {result.topInsights.slice(0, 4).map((insight, index) => (
                    <Badge key={index} variant="outline" className="h-5 border-primary/20 px-2 text-[10px] text-muted-foreground">{insight}</Badge>
                  ))}
                </div>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <TopStat label="Views" value={String(filteredGroups.length)} icon={LayoutGrid} />
              <TopStat label="Dimensions" value={String(result.recommendedDimensions.length)} icon={SlidersHorizontal} />
              <TopStat label="Insights" value={String(result.insights.length)} icon={Trophy} />
              <TopStat label="Top segment" value={rankedVisibleSegments[0]?.name ?? "n/a"} icon={Users} />
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Metric focus</label>
              <Select value={selectedMetric} onValueChange={setSelectedMetric}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="text-xs">All metrics</SelectItem>
                  {availableMetrics.map((metric) => (
                    <SelectItem key={metric} value={metric} className="text-xs">{metric}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Dimension focus</label>
              <Select value={selectedDimension} onValueChange={setSelectedDimension}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="text-xs">All dimensions</SelectItem>
                  {availableDimensions.map((dimension) => (
                    <SelectItem key={dimension} value={dimension} className="text-xs">{dimension}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {rankedVisibleSegments.length > 0 && (
        <Card className="border-border bg-card">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Highest-impact visible segments</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {rankedVisibleSegments.map((segment) => (
              <div key={segment.id} className="rounded-2xl border border-border/60 bg-muted/20 p-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-foreground">{segment.name}</p>
                    <p className="mt-1 text-[11px] text-muted-foreground">{segment.metricColumn} by {segment.categoryColumn}</p>
                  </div>
                  <Badge variant="outline" className={`h-5 px-2 text-[9px] ${tierBadgeStyles[segment.tier]}`}>{segment.tier}</Badge>
                </div>
                <div className="mt-3 grid gap-2 sm:grid-cols-3">
                  <SmallValue label="Avg" value={formatNumber(segment.avg)} />
                  <SmallValue label="Share" value={`${segment.shareOfTotal}%`} />
                  <SmallValue label="Impact" value={String(segment.impactScore)} />
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {filteredGroups.map((group, index) => (
        <SegmentGroupCard
          key={`${group.metricColumn}-${group.categoryColumn}`}
          group={group}
          index={index}
          isExpanded={expandedGroup === index}
          onToggle={() => setExpandedGroup(expandedGroup === index ? null : index)}
          isDark={isDark}
          gridColor={gridColor}
          axisColor={axisColor}
          tierColors={tierColors}
          tierBadgeStyles={tierBadgeStyles}
        />
      ))}
    </div>
  );
}

interface SegmentGroupCardProps {
  group: SegmentGroup;
  index: number;
  isExpanded: boolean;
  onToggle: () => void;
  isDark: boolean;
  gridColor: string;
  axisColor: string;
  tierColors: Record<string, string>;
  tierBadgeStyles: Record<string, string>;
}

function SegmentGroupCard({ group, index, isExpanded, onToggle, isDark, gridColor, axisColor, tierColors, tierBadgeStyles }: SegmentGroupCardProps) {
  const chartData = group.segments.map((segment) => ({
    name: segment.name.length > 12 ? `${segment.name.slice(0, 12)}...` : segment.name,
    value: segment.avg,
    tier: segment.tier,
    fullName: segment.name,
    deviation: segment.deviation,
  }));

  return (
    <Collapsible open={isExpanded} onOpenChange={onToggle}>
      <Card className="border-border bg-card">
        <CollapsibleTrigger className="w-full">
          <CardHeader className="cursor-pointer px-4 pb-2 pt-3 transition-colors hover:bg-muted/20">
            <div className="flex items-center justify-between gap-3">
              <div className="text-left">
                <CardTitle className="text-sm font-medium">{group.metricColumn} by {group.categoryColumn}</CardTitle>
                <p className="mt-1 text-xs text-muted-foreground">{group.summary}</p>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant="outline" className="h-5 px-2 text-[9px]">{group.segments.length} segments</Badge>
                <Badge variant="outline" className="h-5 px-2 text-[9px]">View {index + 1}</Badge>
              </div>
            </div>
          </CardHeader>
        </CollapsibleTrigger>

        <CollapsibleContent>
          <CardContent className="space-y-4 px-2 pb-3">
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={chartData} margin={{ top: 5, right: 10, bottom: 20, left: 10 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 9, fill: axisColor }} tickLine={false} axisLine={{ stroke: gridColor }} angle={-35} textAnchor="end" height={50} />
                <YAxis tick={{ fontSize: 9, fill: axisColor }} tickLine={false} axisLine={false} tickFormatter={(value) => value >= 1000 ? `${(value / 1000).toFixed(0)}K` : String(value)} />
                <Tooltip
                  contentStyle={{ backgroundColor: isDark ? "hsl(222, 18%, 13%)" : "hsl(0, 0%, 100%)", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 11 }}
                  formatter={(value: number, _name: string, props: any) => [`${Number(value).toLocaleString()} (${props.payload.deviation > 0 ? "+" : ""}${props.payload.deviation}% vs avg)`, props.payload.fullName]}
                />
                <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                  {chartData.map((entry, chartIndex) => <Cell key={chartIndex} fill={tierColors[entry.tier]} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>

            <div className="grid gap-2 px-2 md:grid-cols-2">
              {group.segments.map((segment) => (
                <div key={segment.id} className="rounded-2xl border border-border/60 bg-muted/20 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className={`h-4 px-1.5 text-[8px] ${tierBadgeStyles[segment.tier]}`}>{segment.tier}</Badge>
                        <span className="truncate text-xs font-medium text-foreground">{segment.name}</span>
                      </div>
                      <p className="mt-2 text-[11px] text-muted-foreground">{segment.count} records | {segment.shareOfTotal}% share</p>
                    </div>
                    <span className={`flex items-center gap-0.5 text-xs ${segment.deviation > 0 ? "text-emerald-600 dark:text-emerald-400" : segment.deviation < 0 ? "text-destructive" : "text-muted-foreground"}`}>
                      {segment.deviation > 0 ? <ArrowUpRight className="h-3 w-3" /> : segment.deviation < 0 ? <ArrowDownRight className="h-3 w-3" /> : <Minus className="h-3 w-3" />}
                      {Math.abs(segment.deviation)}%
                    </span>
                  </div>
                  <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{segment.description}</p>
                </div>
              ))}
            </div>
          </CardContent>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
}

function TopStat({ label, value, icon: Icon }: { label: string; value: string; icon: typeof Users }) {
  return (
    <div className="rounded-2xl border border-border/60 bg-muted/20 p-3">
      <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
        <Icon className="h-3.5 w-3.5" />
        {label}
      </div>
      <p className="mt-1 text-sm font-semibold text-foreground">{value}</p>
    </div>
  );
}

function SmallValue({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">{label}</p>
      <p className="mt-1 text-xs font-semibold text-foreground">{value}</p>
    </div>
  );
}
