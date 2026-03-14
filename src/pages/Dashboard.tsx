import { Suspense, useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  Loader2, AlertCircle, LayoutDashboard, FlaskConical, MessageSquare,
  FileText, Table2, RefreshCw, ArrowLeft, TrendingUp, Download,
  ChevronDown, ChevronRight, BarChart3, Sparkles, Database,
} from "lucide-react";
import { ThemeProvider } from "@/lib/themeStore";
import { supabase } from "@/lib/supabase";
import {
  DashboardProvider, useDashboardContext, rebuildChartData,
  buildDrillDownChart, detectDrillTarget,
} from "@/lib/dashboardStore";
import { generateAutoKPIs } from "@/lib/kpiEngine";
import { generateInsights } from "@/lib/insightEngine";
import { buildAnalyticalReport, downloadReportCSV, downloadReportExcel } from "@/lib/reportGenerator";
import { generateRecommendations } from "@/lib/recommendationEngine";
import KPICard from "@/components/dashboard/KPICard";
import ChartCard from "@/components/dashboard/ChartCard";
import FilterBar from "@/components/dashboard/FilterBar";
import DataChat from "@/components/dashboard/DataChat";
import DataTableView from "@/components/dashboard/DataTableView";
import AdvancedAnalytics from "@/components/analytics/AdvancedAnalytics";
import AnomalyTimeline from "@/components/dashboard/AnomalyTimeline";
import ExecutiveSummary from "@/components/dashboard/ExecutiveSummary";
import SmartRecommendations from "@/components/dashboard/SmartRecommendations";
import ReportPanel from "@/components/dashboard/ReportPanel";
import ThemeSwitcher from "@/components/dashboard/ThemeSwitcher";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import type { ChartData } from "@/components/dashboard/ChartRenderer";
import type { Insight } from "@/lib/insightEngine";
import type { AutoKPI } from "@/lib/kpiEngine";
import type { DatasetProfile } from "@/lib/dataset-profiler";
import { discoverSegments, type SegmentationResult } from "@/lib/segmentationEngine";
import { detectKPIAnomalies, type AnomalyDetectionResult } from "@/lib/anomalyDetectionEngine";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface DashboardRecord {
  id: string; upload_id: string; kpis: AutoKPI[];
  charts: ChartData[]; insights?: string; created_at: string;
}

type ViewKey = "dashboard" | "analytics" | "chat" | "report" | "data";

const MAX_POLL = 30;

// ── Tableau/Power BI export helpers ──────────────────────────────────────────

function exportForTableau(dataset: Record<string, any>[], fileName: string) {
  if (!dataset.length) { toast.error("No data to export"); return; }
  const headers = Object.keys(dataset[0]);
  const escape = (v: any) => {
    const s = String(v ?? "");
    return s.includes(",") || s.includes('"') || s.includes("\n")
      ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers.join(","), ...dataset.map(row => headers.map(h => escape(row[h])).join(","))].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement("a"); a.href = url;
  a.download = `${fileName}-tableau.csv`; a.click();
  URL.revokeObjectURL(url);
  toast.success("Tableau CSV downloaded! Open Tableau → Connect → Text File → select this file.");
}

function exportForPowerBI(dataset: Record<string, any>[], fileName: string) {
  if (!dataset.length) { toast.error("No data to export"); return; }
  const headers = Object.keys(dataset[0]);
  const escape  = (v: any) => {
    const s = String(v ?? "");
    return s.includes(",") || s.includes('"') || s.includes("\n")
      ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers.join(","), ...dataset.map(row => headers.map(h => escape(row[h])).join(","))].join("\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" }); // BOM for Power BI
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement("a"); a.href = url;
  a.download = `${fileName}-powerbi.csv`; a.click();
  URL.revokeObjectURL(url);
  toast.success("Power BI CSV downloaded! Open Power BI → Get Data → Text/CSV → select this file.");
}

// ── Loading / Error screens ───────────────────────────────────────────────────

function LoadingScreen() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <div className="flex flex-col items-center gap-4 text-center">
        <div className="relative">
          <div className="h-12 w-12 rounded-full border-2 border-muted" />
          <Loader2 className="absolute inset-0 h-12 w-12 animate-spin text-primary" />
        </div>
        <div>
          <p className="font-semibold text-foreground">Building your dashboard…</p>
          <p className="mt-1 text-sm text-muted-foreground">Analysing columns and generating charts</p>
        </div>
      </div>
    </div>
  );
}

function ErrorScreen({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <div className="flex flex-col items-center gap-4 text-center max-w-sm px-4">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10">
          <AlertCircle className="h-6 w-6 text-destructive" />
        </div>
        <div>
          <p className="font-semibold text-foreground">Still processing…</p>
          <p className="mt-1 text-sm text-muted-foreground">Large datasets can take a moment.</p>
        </div>
        <Button onClick={onRetry} variant="outline">Try again</Button>
      </div>
    </div>
  );
}

// ── Root ─────────────────────────────────────────────────────────────────────

export default function Dashboard() {
  const { upload_id } = useParams<{ upload_id: string }>();
  const [dashboard, setDashboard]     = useState<DashboardRecord | null>(null);
  const [loading, setLoading]         = useState(true);
  const [timedOut, setTimedOut]       = useState(false);
  const [rawDataset, setRawDataset]   = useState<Record<string, unknown>[]>([]);
  const [profile, setProfile]         = useState<DatasetProfile | null>(null);
  const [origInsights, setOrigInsights] = useState<Insight[]>([]);
  const pollRef = useRef(0);

  const fetchDashboard = useCallback(async () => {
    if (!upload_id) return false;
    const { data } = await supabase
      .from("dashboards").select("id,upload_id,kpis,charts,insights,created_at")
      .eq("upload_id", upload_id).maybeSingle();
    if (!data) return false;
    setDashboard(data as DashboardRecord);
    try {
      const p = data.insights ? JSON.parse(data.insights as string) : {};
      setRawDataset(Array.isArray(p.raw_dataset) ? p.raw_dataset : []);
      setProfile(p.dataset_profile || null);
      setOrigInsights(Array.isArray(p.engine_insights) ? p.engine_insights : []);
    } catch { /**/ }
    setLoading(false); return true;
  }, [upload_id]);

  useEffect(() => {
    let interval: ReturnType<typeof setInterval>; let cancelled = false; pollRef.current = 0;
    const poll = async () => {
      const found = await fetchDashboard();
      if (!found && !cancelled) {
        interval = setInterval(async () => {
          pollRef.current++;
          if (pollRef.current >= MAX_POLL) { clearInterval(interval); setTimedOut(true); setLoading(false); return; }
          const ok = await fetchDashboard();
          if (ok || cancelled) clearInterval(interval);
        }, 2000);
      }
    };
    poll();
    return () => { cancelled = true; clearInterval(interval); };
  }, [fetchDashboard]);

  const handleRetry = () => { setLoading(true); setTimedOut(false); pollRef.current = 0; fetchDashboard().finally(() => setLoading(false)); };

  if (timedOut)           return <ErrorScreen onRetry={handleRetry} />;
  if (loading || !dashboard) return <LoadingScreen />;

  return (
    <ThemeProvider>
      <DashboardProvider rawDataset={rawDataset} profile={profile}>
        <DashboardShell dashboard={dashboard} uploadId={upload_id || ""} origInsights={origInsights} onRefresh={handleRetry} />
      </DashboardProvider>
    </ThemeProvider>
  );
}

// ── Shell with sidebar ────────────────────────────────────────────────────────

interface ShellProps { dashboard: DashboardRecord; uploadId: string; origInsights: Insight[]; onRefresh: () => void; }

function DashboardShell({ dashboard, uploadId, origInsights, onRefresh }: ShellProps) {
  const navigate = useNavigate();
  const { state, dispatch, filteredDataset, activeFilterCount, rawDataset, profile } = useDashboardContext();
  const [activeView, setActiveView] = useState<ViewKey>("dashboard");
  const [pendingQuery, setPendingQuery] = useState<string | null>(null);
  const [showMoreCharts, setShowMoreCharts] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const allCharts     = useMemo<ChartData[]>(() => Array.isArray(dashboard.charts) ? dashboard.charts : [], [dashboard.charts]);
  const origKPIs      = useMemo<AutoKPI[]>(() => Array.isArray(dashboard.kpis) ? dashboard.kpis : [], [dashboard.kpis]);
  const isFiltered    = activeFilterCount > 0;
  const hasRawData    = rawDataset.length > 0;
  const primaryCharts = useMemo(() => allCharts.filter(c => c._isPrimary !== false), [allCharts]);
  const exploreCharts = useMemo(() => allCharts.filter(c => c._isPrimary === false), [allCharts]);

  const filteredPrimary = useMemo(() => {
    if (!isFiltered || !hasRawData) return primaryCharts;
    return primaryCharts.map(c => rebuildChartData(c, filteredDataset));
  }, [primaryCharts, filteredDataset, isFiltered, hasRawData]);

  const filteredExplore = useMemo(() => {
    if (!isFiltered || !hasRawData) return exploreCharts;
    return exploreCharts.map(c => rebuildChartData(c, filteredDataset));
  }, [exploreCharts, filteredDataset, isFiltered, hasRawData]);

  const kpis = useMemo(() => {
    if (!isFiltered || !hasRawData || !profile) return origKPIs;
    return generateAutoKPIs(profile, filteredDataset, allCharts.map(c => c.title || ""));
  }, [origKPIs, filteredDataset, isFiltered, hasRawData, profile, allCharts]);

  const insights = useMemo(() => {
    if (!isFiltered || !hasRawData) return origInsights;
    const n = generateInsights([...filteredPrimary, ...filteredExplore] as ChartData[]);
    return n.length > 0 ? n : origInsights;
  }, [origInsights, filteredPrimary, filteredExplore, isFiltered, hasRawData]);

  const segmentation = useMemo<SegmentationResult | null>(() => {
    if (!hasRawData || !profile || filteredDataset.length < 3) return null;
    return discoverSegments(filteredDataset, profile);
  }, [filteredDataset, hasRawData, profile]);

  const anomalies = useMemo<AnomalyDetectionResult[]>(() => {
    if (kpis.length < 3) return [];
    return detectKPIAnomalies(kpis.map(k => ({ label: k.label, value: k.value, metric: k.column, aggregation: k.aggregation, formattedValue: k.formattedValue })));
  }, [kpis]);

  const recommendations = useMemo(() => {
    if (!profile || kpis.length === 0) return [];
    return generateRecommendations(profile, kpis, insights, 4, { anomalies, segmentation });
  }, [profile, kpis, insights, anomalies, segmentation]);

  const sparklineMap = useMemo(() => {
    if (!hasRawData || !profile || profile.date_columns.length === 0) return {};
    const dateCol = profile.date_columns[0];
    const map: Record<string, number[]> = {};
    const sorted = [...filteredDataset].sort((a, b) => new Date(a[dateCol] as string).getTime() - new Date(b[dateCol] as string).getTime());
    const step = Math.max(1, Math.floor(sorted.length / 30));
    for (const kpi of kpis) {
      const vals: number[] = [];
      for (let i = 0; i < sorted.length; i += step) { const v = Number(sorted[i][kpi.column]); if (!Number.isNaN(v)) vals.push(v); }
      if (vals.length > 2) map[kpi.column] = vals;
    }
    return map;
  }, [filteredDataset, kpis, hasRawData, profile]);

  const analyticalReport = useMemo(() => buildAnalyticalReport({
    title: "CSV Analytics Dashboard", uploadId, createdAt: dashboard.created_at,
    charts: [...filteredPrimary, ...filteredExplore], kpis, insights, profile,
    anomalies, segmentation, recommendations, isFiltered,
    filteredRowCount: filteredDataset.length, totalRowCount: rawDataset.length,
  }), [uploadId, dashboard.created_at, filteredPrimary, filteredExplore, kpis, insights, profile,
    anomalies, segmentation, recommendations, isFiltered, filteredDataset.length, rawDataset.length]);

  const handleExportPDF = useCallback(async () => {
    if (exporting) return; setExporting(true);
    toast.info("Generating PDF…");
    try { const { generatePDFReport } = await import("@/lib/pdfReportGenerator"); await generatePDFReport(analyticalReport); toast.success("PDF downloaded!"); }
    catch { toast.error("PDF export failed"); } finally { setExporting(false); }
  }, [analyticalReport, exporting]);

  const top4KPIs   = kpis.slice(0, 4);
  const top4Charts = filteredPrimary.slice(0, 4);
  const extraCharts = [...filteredPrimary.slice(4), ...filteredExplore];
  const allColumns  = hasRawData && filteredDataset.length ? Object.keys(filteredDataset[0]) : [];
  const fileName    = `dashboard-${uploadId.slice(0, 8)}`;

  const NAV = [
    { key: "dashboard" as ViewKey, label: "Dashboard",  icon: LayoutDashboard },
    { key: "analytics" as ViewKey, label: "Analytics",  icon: FlaskConical },
    { key: "chat"      as ViewKey, label: "AI Chat",    icon: MessageSquare },
    { key: "report"    as ViewKey, label: "Reports",    icon: FileText },
    { key: "data"      as ViewKey, label: "Raw Data",   icon: Table2 },
  ];

  return (
    <div className="flex h-screen overflow-hidden bg-background">

      {/* ── Sidebar ── */}
      <aside className={cn(
        "flex h-full shrink-0 flex-col border-r border-border bg-card transition-all duration-300",
        sidebarOpen ? "w-56" : "w-14"
      )}>
        {/* Logo */}
        <div className="flex h-14 items-center gap-2.5 border-b border-border px-4">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <BarChart3 className="h-4 w-4" />
          </div>
          {sidebarOpen && <span className="text-sm font-bold text-foreground">CSV Analytics</span>}
        </div>

        {/* Nav items */}
        <nav className="flex flex-1 flex-col gap-1 p-2">
          {NAV.map(({ key, label, icon: Icon }) => (
            <button key={key} onClick={() => setActiveView(key)}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                activeView === key
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              )}>
              <Icon className="h-4 w-4 shrink-0" />
              {sidebarOpen && <span>{label}</span>}
            </button>
          ))}
        </nav>

        {/* Dataset info */}
        {sidebarOpen && (
          <div className="border-t border-border p-3 space-y-1">
            <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">Dataset</p>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Database className="h-3 w-3" />
              <span>{rawDataset.length.toLocaleString()} rows</span>
            </div>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Table2 className="h-3 w-3" />
              <span>{profile?.column_count || 0} columns</span>
            </div>
            {isFiltered && (
              <Badge variant="outline" className="h-5 rounded-full border-primary/30 px-2 text-[10px] text-primary">
                {filteredDataset.length.toLocaleString()} filtered
              </Badge>
            )}
          </div>
        )}

        {/* Export to BI tools */}
        {sidebarOpen && (
          <div className="border-t border-border p-3 space-y-1.5">
            <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">Export to</p>
            <button onClick={() => exportForTableau(filteredDataset, fileName)}
              className="flex w-full items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted transition-colors">
              <span className="text-[#E97627] font-bold text-[10px]">T</span>
              Tableau
            </button>
            <button onClick={() => exportForPowerBI(filteredDataset, fileName)}
              className="flex w-full items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted transition-colors">
              <span className="text-[#F2C811] font-bold text-[10px]">⚡</span>
              Power BI
            </button>
          </div>
        )}

        {/* Collapse toggle */}
        <button onClick={() => setSidebarOpen(p => !p)}
          className="flex items-center justify-center border-t border-border py-3 text-muted-foreground hover:text-foreground transition-colors">
          <ChevronRight className={cn("h-4 w-4 transition-transform", sidebarOpen && "rotate-180")} />
        </button>
      </aside>

      {/* ── Main area ── */}
      <div className="flex flex-1 flex-col overflow-hidden">

        {/* Top bar */}
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border bg-card px-4">
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => navigate("/")} title="New upload">
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div className="flex-1">
            <h1 className="text-sm font-semibold text-foreground">
              {NAV.find(n => n.key === activeView)?.label}
            </h1>
            <p className="text-[11px] text-muted-foreground">
              {new Date(dashboard.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <ThemeSwitcher />
            <Button variant="outline" size="sm" className="h-7 px-2 text-[11px]" onClick={onRefresh}>
              <RefreshCw className="mr-1 h-3 w-3" />Refresh
            </Button>
            <Button variant="outline" size="sm" className="h-7 px-2 text-[11px]" onClick={() => downloadReportCSV(analyticalReport)}>
              <Download className="mr-1 h-3 w-3" />CSV
            </Button>
            <Button variant="default" size="sm" className="h-7 px-2 text-[11px]" disabled={exporting} onClick={handleExportPDF}>
              {exporting ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <FileText className="mr-1 h-3 w-3" />}
              {exporting ? "Generating…" : "PDF"}
            </Button>
          </div>
        </header>

        {/* Scrollable content */}
        <main className="flex-1 overflow-y-auto bg-muted/20">
          <div className="mx-auto max-w-[1400px] px-5 py-5">

            {/* ══ DASHBOARD ══ */}
            {activeView === "dashboard" && (
              <div className="space-y-5">

                {/* Welcome strip */}
                <div>
                  <h2 className="text-xl font-bold text-foreground">Welcome back. Here's what's happening.</h2>
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    {rawDataset.length.toLocaleString()} records · {profile?.column_count || 0} dimensions
                    {isFiltered && <span className="ml-2 text-primary">· {filteredDataset.length.toLocaleString()} filtered</span>}
                  </p>
                </div>

                {/* Filters */}
                {profile && hasRawData && <FilterBar profile={profile} />}

                {/* Executive summary */}
                <ExecutiveSummary kpis={kpis} insights={insights}
                  rowCount={rawDataset.length} columnCount={profile?.column_count || 0}
                  isFiltered={isFiltered} filteredRowCount={isFiltered ? filteredDataset.length : undefined} />

                {/* 4 KPI cards */}
                {top4KPIs.length > 0 && (
                  <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                    {top4KPIs.map((kpi, i) => (
                      <KPICard key={kpi.id || i} kpi={kpi} sparklineData={sparklineMap[kpi.column]} variant={i < 2 ? "hero" : "default"} />
                    ))}
                  </div>
                )}

                {/* Smart recommendations */}
                {profile && hasRawData && kpis.length > 0 && (
                  <SmartRecommendations profile={profile} kpis={kpis} insights={insights}
                    anomalies={anomalies} segmentation={segmentation} recommendations={recommendations}
                    onQuery={q => { setPendingQuery(q); setActiveView("chat"); }} />
                )}

                {/* Anomaly timeline */}
                {allCharts.some(c => c._outliers && c._outliers.length > 0) && (
                  <AnomalyTimeline charts={allCharts} />
                )}

                {/* Drill-down breadcrumb */}
                {state.drillDown.length > 0 && (
                  <Card className="border-border/60">
                    <CardContent className="flex flex-wrap items-center gap-2 p-3 text-xs">
                      <button className="font-medium text-primary hover:underline" onClick={() => dispatch({ type: "CLEAR_DRILL_DOWN" })}>All Data</button>
                      {state.drillDown.map((entry, i) => (
                        <span key={i} className="flex items-center gap-1">
                          <ChevronRight className="h-3 w-3 text-muted-foreground" />
                          <button className="font-medium text-primary hover:underline"
                            onClick={() => { for (let s = state.drillDown.length - 1; s > i; s--) dispatch({ type: "POP_DRILL_DOWN" }); }}>
                            {entry.column}: {entry.value}
                          </button>
                        </span>
                      ))}
                    </CardContent>
                  </Card>
                )}

                {/* 4 charts — 2x2 grid */}
                {top4Charts.length > 0 && (
                  <>
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-foreground">Charts Overview</h3>
                      {extraCharts.length > 0 && (
                        <span className="text-xs text-muted-foreground">{extraCharts.length} more available below</span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      {top4Charts.map((chart, i) => <ChartCard key={i} chart={chart} />)}
                    </div>
                  </>
                )}

                {/* Extra charts collapsed */}
                {extraCharts.length > 0 && (
                  <Collapsible open={showMoreCharts} onOpenChange={setShowMoreCharts}>
                    <CollapsibleTrigger className="flex w-full items-center justify-between rounded-xl border border-border bg-card px-4 py-3 text-sm font-medium text-foreground hover:bg-muted/40 transition-colors">
                      <span>More charts ({extraCharts.length})</span>
                      <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", showMoreCharts && "rotate-180")} />
                    </CollapsibleTrigger>
                    <CollapsibleContent className="pt-4">
                      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        {extraCharts.map((chart, i) => <ChartCard key={i} chart={chart} />)}
                      </div>
                    </CollapsibleContent>
                  </Collapsible>
                )}

                {/* AI charts */}
                {state.assistantCharts.length > 0 && (
                  <div className="space-y-3">
                    <h3 className="text-sm font-semibold text-foreground">AI Generated Charts</h3>
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      {state.assistantCharts.slice(0, 4).map(chart => (
                        <ChartCard key={chart._assistantMeta?.id || chart.title} chart={chart} />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ══ ANALYTICS ══ */}
            {activeView === "analytics" && (
              hasRawData && profile
                ? <Suspense fallback={<TabLoader label="Loading analytics" />}>
                    <AdvancedAnalytics dataset={filteredDataset} profile={profile} insights={insights} onBack={() => setActiveView("dashboard")} />
                  </Suspense>
                : <EmptyState icon={FlaskConical} message="Upload a CSV to use advanced analytics" />
            )}

            {/* ══ AI CHAT ══ */}
            {activeView === "chat" && (
              <Suspense fallback={<TabLoader label="Loading AI assistant" />}>
                <DataChat insights={insights}
                  existingCharts={[...filteredPrimary, ...filteredExplore, ...state.assistantCharts]}
                  initialQuery={pendingQuery} onQueryConsumed={() => setPendingQuery(null)} />
              </Suspense>
            )}

            {/* ══ REPORT ══ */}
            {activeView === "report" && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-foreground">Analytical Report</h3>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => downloadReportCSV(analyticalReport)}>
                      <Download className="mr-1 h-3 w-3" />CSV
                    </Button>
                    <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => downloadReportExcel(analyticalReport)}>
                      <Download className="mr-1 h-3 w-3" />Excel
                    </Button>
                    <Button variant="default" size="sm" className="h-7 text-xs" disabled={exporting} onClick={handleExportPDF}>
                      {exporting ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <FileText className="mr-1 h-3 w-3" />}
                      {exporting ? "Generating…" : "PDF"}
                    </Button>
                  </div>
                </div>
                <ReportPanel report={analyticalReport} onRecommendationQuery={q => { setPendingQuery(q); setActiveView("chat"); }} />
              </div>
            )}

            {/* ══ DATA TABLE ══ */}
            {activeView === "data" && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">Raw Data</h3>
                    <p className="text-xs text-muted-foreground">{filteredDataset.length.toLocaleString()} rows · {allColumns.length} columns</p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => exportForTableau(filteredDataset, fileName)}>
                      Export for Tableau
                    </Button>
                    <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => exportForPowerBI(filteredDataset, fileName)}>
                      Export for Power BI
                    </Button>
                  </div>
                </div>
                {hasRawData ? <DataTableView data={filteredDataset} columns={allColumns} /> : <EmptyState icon={Table2} message="No data loaded" />}
              </div>
            )}

          </div>
        </main>
      </div>
    </div>
  );
}

function TabLoader({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 py-16 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin text-primary" />{label}…
    </div>
  );
}

function EmptyState({ icon: Icon, message }: { icon: typeof LayoutDashboard; message: string }) {
  return (
    <div className="flex flex-col items-center gap-3 py-20 text-center text-muted-foreground">
      <Icon className="h-10 w-10 opacity-20" />
      <p className="text-sm">{message}</p>
    </div>
  );
}
