import {
  BarChart, Bar, LineChart, Line, PieChart, Pie, Cell,
  ScatterChart, Scatter,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
  ReferenceLine,
} from "recharts";
import { useTheme } from "@/lib/themeStore";
import type { CrossFilter } from "@/lib/dashboardStore";

export interface AggregationMeta {
  level: 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly';
  pointCount: number;
  originalRowCount: number;
  sampled?: boolean;
  sampleRate?: number;
  dateColumn: string;
  skippedRows: number;
  datasetHash: string;
}

export interface OutlierPoint {
  index: number;
  x: any;
  value: number;
  zScore: number;
  score?: number;
  signals?: string[];
}

export interface ChartData {
  title: string;
  type: "bar" | "line" | "pie" | "donut" | "grouped_bar" | "scatter" | "histogram" | "horizontal_bar" | "stacked_bar";
  description?: string;
  data: Record<string, any>[];
  xKey?: string;
  yKey?: string;
  yKeys?: string[];
  dataKey?: string;
  nameKey?: string;
  _aggregation?: AggregationMeta;
  _outliers?: OutlierPoint[];
  analyticalQuestion?: string;
  annotation?: string;
  colorStrategy?: string;
}

/* ── Theme-aware palettes ── */
function useChartColors() {
  const { theme } = useTheme();

  const palettes: Record<string, { neutral: string; primary: string; highlight: string; grid: string; axis: string; muted: string; bg: string; tooltipBg: string; cat: string[] }> = {
    light: {
      neutral: "hsl(215, 16%, 72%)", primary: "hsl(217, 91%, 60%)", highlight: "hsl(25, 95%, 53%)",
      grid: "hsl(214, 32%, 93%)", axis: "hsl(215, 16%, 57%)", muted: "hsl(215, 16%, 88%)",
      bg: "hsl(0, 0%, 100%)", tooltipBg: "hsl(0, 0%, 100%)",
      cat: ["hsl(217,91%,60%)", "hsl(160,84%,39%)", "hsl(25,95%,53%)", "hsl(262,83%,58%)", "hsl(38,92%,50%)", "hsl(0,84%,60%)", "hsl(190,80%,45%)", "hsl(330,70%,55%)"],
    },
    dark: {
      neutral: "hsl(215, 16%, 45%)", primary: "hsl(217, 91%, 65%)", highlight: "hsl(25, 95%, 58%)",
      grid: "hsl(222, 14%, 20%)", axis: "hsl(215, 16%, 55%)", muted: "hsl(222, 14%, 28%)",
      bg: "hsl(222, 18%, 11%)", tooltipBg: "hsl(222, 18%, 15%)",
      cat: ["hsl(217,91%,65%)", "hsl(160,84%,50%)", "hsl(25,95%,58%)", "hsl(262,83%,65%)", "hsl(38,92%,58%)", "hsl(0,84%,62%)", "hsl(190,80%,50%)", "hsl(330,70%,60%)"],
    },
    professional: {
      neutral: "hsl(220, 10%, 42%)", primary: "hsl(199, 89%, 48%)", highlight: "hsl(45, 93%, 58%)",
      grid: "hsl(220, 12%, 20%)", axis: "hsl(220, 10%, 50%)", muted: "hsl(220, 12%, 28%)",
      bg: "hsl(220, 16%, 13%)", tooltipBg: "hsl(220, 16%, 16%)",
      cat: ["hsl(199,89%,48%)", "hsl(172,66%,50%)", "hsl(45,93%,58%)", "hsl(280,68%,60%)", "hsl(0,84%,60%)", "hsl(140,60%,45%)", "hsl(30,85%,55%)", "hsl(320,60%,55%)"],
    },
  };

  return palettes[theme] || palettes.light;
}

interface ChartRendererProps {
  chart: ChartData;
  height?: number;
  onCrossFilter?: (column: string, value: string) => void;
  activeCrossFilter?: CrossFilter | null;
}

const ChartRenderer = ({ chart, height = 140, onCrossFilter, activeCrossFilter }: ChartRendererProps) => {
  const colors = useChartColors();
  const xKey = chart.xKey || (chart.data[0] ? Object.keys(chart.data[0])[0] : "name");
  const yKey = chart.yKey || chart.dataKey || (chart.data[0] ? Object.keys(chart.data[0])[1] : "value");
  const nameKey = chart.nameKey || xKey;

  const isCrossFilterActive = !!activeCrossFilter;
  const crossFilterColumn = activeCrossFilter?.column;
  const crossFilterValue = activeCrossFilter?.value;

  function isSelected(entry: Record<string, any>): boolean {
    if (!crossFilterColumn || !crossFilterValue) return false;
    return String(entry[crossFilterColumn]) === crossFilterValue;
  }

  function getBarFill(entry: Record<string, any>, defaultFill: string, highlightFill: string): string {
    if (!isCrossFilterActive) return defaultFill;
    return isSelected(entry) ? highlightFill : colors.muted;
  }

  function handleBarClick(entry: Record<string, any>, column: string) {
    if (onCrossFilter) onCrossFilter(column, String(entry[column]));
  }

  const axisProps = { tick: { fontSize: 10, fill: colors.axis }, axisLine: false, tickLine: false };
  const gridProps = { strokeDasharray: "3 3" as const, stroke: colors.grid, vertical: false };
  const tooltipStyle = {
    contentStyle: {
      borderRadius: "8px", border: "none", boxShadow: "0 4px 16px rgba(0,0,0,0.12)",
      fontSize: "11px", padding: "6px 10px", background: colors.tooltipBg, color: colors.axis,
    },
  };

  /* ── Pie / Donut ── */
  if (chart.type === "pie" || chart.type === "donut") {
    const isDonut = chart.type === "donut";
    const outerR = Math.min(height * 0.38, 65);
    const innerR = isDonut ? outerR * 0.55 : 0;
    return (
      <ResponsiveContainer width="100%" height={height}>
        <PieChart>
          <Pie data={chart.data} dataKey={yKey} nameKey={nameKey} cx="50%" cy="50%"
            outerRadius={outerR} innerRadius={innerR}
            strokeWidth={2} stroke={colors.bg}
            paddingAngle={isDonut ? 2 : 0}>
            {chart.data.map((_, i) => <Cell key={i} fill={colors.cat[i % colors.cat.length]} />)}
          </Pie>
          <Tooltip {...tooltipStyle} />
          <Legend iconSize={6} wrapperStyle={{ fontSize: "10px" }} />
        </PieChart>
      </ResponsiveContainer>
    );
  }

  /* ── Scatter ── */
  if (chart.type === "scatter") {
    return (
      <ResponsiveContainer width="100%" height={height}>
        <ScatterChart margin={{ top: 4, right: 4, bottom: 4, left: 0 }}>
          <CartesianGrid {...gridProps} vertical />
          <XAxis dataKey={xKey} type="number" {...axisProps} name={xKey} />
          <YAxis dataKey={yKey} type="number" {...axisProps} name={yKey} />
          <Tooltip {...tooltipStyle} cursor={{ strokeDasharray: "3 3" }} />
          <Scatter data={chart.data} fill={colors.primary} fillOpacity={0.55} r={2.5} />
        </ScatterChart>
      </ResponsiveContainer>
    );
  }

  /* ── Histogram ── */
  if (chart.type === "histogram") {
    const binCount = chart.data.length;
    const shouldRotate = binCount > 8;
    return (
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={chart.data} margin={{ top: 4, right: 4, bottom: shouldRotate ? 16 : 4, left: 0 }}>
          <CartesianGrid {...gridProps} />
          <XAxis dataKey={xKey} {...axisProps} interval={binCount > 12 ? Math.floor(binCount / 6) : 0}
            angle={shouldRotate ? -35 : 0} textAnchor={shouldRotate ? "end" : "middle"}
            height={shouldRotate ? 40 : 24} tick={{ fontSize: 8, fill: colors.axis }} />
          <YAxis {...axisProps} />
          <Tooltip {...tooltipStyle} />
          <Bar dataKey={yKey} radius={[2, 2, 0, 0]}>
            {chart.data.map((_, i) => <Cell key={i} fill={colors.cat[i % colors.cat.length]} fillOpacity={0.8} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    );
  }

  /* ── Horizontal bar ── */
  if (chart.type === "horizontal_bar") {
    const sorted = [...chart.data].sort((a, b) => (b[yKey] || 0) - (a[yKey] || 0));
    const maxVal = sorted.length > 0 ? sorted[0][yKey] : 0;
    return (
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={sorted} layout="vertical" margin={{ top: 4, right: 8, bottom: 4, left: 4 }}>
          <CartesianGrid {...gridProps} horizontal={false} vertical />
          <XAxis type="number" {...axisProps} />
          <YAxis dataKey={xKey} type="category" {...axisProps} width={70} tick={{ fontSize: 9, fill: colors.axis }} />
          <Tooltip {...tooltipStyle} />
          <Bar dataKey={yKey} radius={[0, 3, 3, 0]} cursor={onCrossFilter ? "pointer" : undefined}
            onClick={(data) => handleBarClick(data, xKey)}>
            {sorted.map((entry, i) => (
              <Cell key={i} fill={getBarFill(entry, entry[yKey] === maxVal ? colors.primary : colors.neutral, colors.primary)} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    );
  }

  /* ── Stacked bar ── */
  if (chart.type === "stacked_bar") {
    return (
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={chart.data} margin={{ top: 4, right: 4, bottom: 4, left: 0 }}>
          <CartesianGrid {...gridProps} />
          <XAxis dataKey={xKey} {...axisProps} />
          <YAxis {...axisProps} />
          <Tooltip {...tooltipStyle} />
          <Bar dataKey={yKey} fill={colors.primary} radius={[3, 3, 0, 0]}
            cursor={onCrossFilter ? "pointer" : undefined} onClick={(data) => handleBarClick(data, xKey)}>
            {chart.data.map((entry, i) => (
              <Cell key={i} fill={getBarFill(entry, colors.cat[i % colors.cat.length], colors.primary)} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    );
  }

  /* ── Line chart with outlier annotations ── */
  if (chart.type === "line") {
    const hasAgg = !!chart._aggregation;
    const outliers = chart._outliers || [];

    let renderData = chart.data;
    if (outliers.length > 0) {
      const presentIndices = new Set(chart.data.map((_, i) => i));
      const missing = outliers.filter((o) => !presentIndices.has(o.index) && o.index < (chart._aggregation?.originalRowCount ?? Infinity));
      if (missing.length > 0) {
        const injected = [...chart.data];
        for (const o of missing) injected.push({ [xKey]: o.x, [yKey]: o.value, __outlierInjected: true });
        renderData = injected;
      }
    }

    const outlierByOrigIdx = new Map(outliers.map((o) => [o.index, o]));
    const outlierByRenderedIdx = new Map<number, typeof outliers[0]>();
    renderData.forEach((d, ri) => {
      if ((d as any).__outlierInjected) {
        const match = outliers.find((o) => o.x === d[xKey]);
        if (match) outlierByRenderedIdx.set(ri, match);
      } else {
        const orig = outlierByOrigIdx.get(ri);
        if (orig) outlierByRenderedIdx.set(ri, orig);
      }
    });

    const topOutlier = outliers.length > 0
      ? outliers.reduce((a, b) => ((b.score ?? 0) > (a.score ?? 0) ? b : a))
      : null;

    const customTooltip = ({ active, payload, label }: any) => {
      if (!active || !payload?.length) return null;
      const d = payload[0]?.payload;
      const ri = renderData.indexOf(d);
      const outlier = outlierByRenderedIdx.get(ri);
      return (
        <div style={{ borderRadius: 8, border: "none", boxShadow: "0 4px 16px rgba(0,0,0,0.12)", fontSize: 11, background: colors.tooltipBg, color: colors.axis, padding: "6px 10px" }}>
          {outlier && <p style={{ color: colors.highlight, fontWeight: 700, marginBottom: 2 }}>⚠ Anomaly</p>}
          <p style={{ fontWeight: 600, marginBottom: 2 }}>{label}</p>
          {hasAgg && d?._mean != null && <p>Mean: {Number(d._mean).toLocaleString(undefined, { maximumFractionDigits: 2 })}</p>}
          {hasAgg && d?._count != null && <p>Count: {Number(d._count).toLocaleString()}</p>}
          {outlier && <p>Value: {outlier.value.toLocaleString()}</p>}
          {outlier && <p>Confidence: {outlier.score ?? 1}/3</p>}
          {outlier?.signals && <p>Signals: {outlier.signals.join(", ")}</p>}
        </div>
      );
    };

    const renderDot = (props: any) => {
      const { cx, cy, index } = props;
      const outlier = outlierByRenderedIdx.get(index);
      if (outlier) {
        const s = outlier.score ?? 1;
        const r = s === 3 ? 6 : s === 2 ? 4.5 : 3;
        return (
          <g key={`outlier-${index}`}>
            <circle cx={cx} cy={cy} r={r + 3} fill={colors.highlight} fillOpacity={s === 3 ? 0.2 : 0.1} />
            <circle cx={cx} cy={cy} r={r} fill={colors.highlight} stroke={colors.bg} strokeWidth={1.5} />
          </g>
        );
      }
      return <circle key={`dot-${index}`} cx={cx} cy={cy} r={0} fill="transparent" />;
    };

    return (
      <ResponsiveContainer width="100%" height={height}>
        <LineChart data={renderData} margin={{ top: 8, right: 4, bottom: 4, left: 0 }}>
          <CartesianGrid {...gridProps} />
          <XAxis dataKey={xKey} {...axisProps} />
          <YAxis {...axisProps} />
          <Tooltip {...tooltipStyle} content={customTooltip} />
          <Line type="monotone" dataKey={yKey} stroke={colors.primary} strokeWidth={1.5} dot={renderDot} activeDot={{ r: 4, fill: colors.primary }} />
          {topOutlier && (
            <ReferenceLine y={topOutlier.value} stroke={colors.highlight} strokeDasharray="4 4" strokeOpacity={0.4} />
          )}
        </LineChart>
      </ResponsiveContainer>
    );
  }

  /* ── Grouped bar ── */
  if (chart.type === "grouped_bar" && chart.yKeys) {
    return (
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={chart.data} margin={{ top: 4, right: 4, bottom: 4, left: 0 }}>
          <CartesianGrid {...gridProps} />
          <XAxis dataKey={xKey} {...axisProps} />
          <YAxis {...axisProps} />
          <Tooltip {...tooltipStyle} />
          <Legend iconSize={6} wrapperStyle={{ fontSize: "10px" }} />
          {chart.yKeys.map((key, i) => (
            <Bar key={key} dataKey={key} fill={colors.cat[i % colors.cat.length]} radius={[3, 3, 0, 0]} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    );
  }

  /* ── Default: vertical bar ── */
  const maxVal = Math.max(...chart.data.map(d => Number(d[yKey]) || 0));
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={chart.data} margin={{ top: 4, right: 4, bottom: 4, left: 0 }}>
        <CartesianGrid {...gridProps} />
        <XAxis dataKey={xKey} {...axisProps} />
        <YAxis {...axisProps} />
        <Tooltip {...tooltipStyle} />
        <Bar dataKey={yKey} radius={[3, 3, 0, 0]} cursor={onCrossFilter ? "pointer" : undefined}
          onClick={(data) => handleBarClick(data, xKey)}>
          {chart.data.map((entry, i) => (
            <Cell key={i} fill={getBarFill(entry, Number(entry[yKey]) === maxVal ? colors.primary : colors.neutral, colors.primary)} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
};

export default ChartRenderer;


