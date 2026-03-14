/**
 * Time Aggregation Engine
 *
 * Analyzes dataset size and date ranges to determine optimal time aggregation
 * for line/area charts. Supports sampling for large datasets, confidence bands,
 * and re-aggregation prevention.
 */

type Row = Record<string, string | number | null>;

interface DataProfile {
  rowCount: number;
  dateColumns?: string[];
  numericColumns?: string[];
}

type AggLevel = "daily" | "weekly" | "monthly" | "quarterly" | "yearly";

interface AggregationMeta {
  level: AggLevel;
  pointCount: number;
  originalRowCount: number;
  sampled?: boolean;
  sampleRate?: number;
  dateColumn: string;
  skippedRows: number;
  datasetHash: string;
}

interface ChartConfig {
  type: string;
  x?: string;
  y?: string;
  data?: any[];
  _aggregation?: AggregationMeta;
}

/* ───────── Constants ───────── */

const LEVEL_ORDER: AggLevel[] = ["daily", "weekly", "monthly", "quarterly", "yearly"];
const MAX_POINTS = 500;
const SAMPLING_THRESHOLD = 1_000_000;
const DATE_NAME_BONUS = ["date", "time", "created", "timestamp"];

/* ───────── Helpers ───────── */

function levelIndex(l: AggLevel): number {
  return LEVEL_ORDER.indexOf(l);
}

function maxLevel(a: AggLevel, b: AggLevel): AggLevel {
  return levelIndex(a) >= levelIndex(b) ? a : b;
}

function stepUp(l: AggLevel): AggLevel {
  const i = levelIndex(l);
  return i < LEVEL_ORDER.length - 1 ? LEVEL_ORDER[i + 1] : l;
}

function computeHash(rowCount: number, columns: string[]): string {
  const raw = `${rowCount}:${columns.sort().join(",")}`;
  let h = 0;
  for (let i = 0; i < raw.length; i++) {
    h = ((h << 5) - h + raw.charCodeAt(i)) | 0;
  }
  return h.toString(36);
}

function periodKey(ts: number, level: AggLevel): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = d.getMonth();
  switch (level) {
    case "daily":
      return `${y}-${String(m + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    case "weekly": {
      const jan1 = new Date(y, 0, 1).getTime();
      const week = Math.ceil(((ts - jan1) / 86400000 + 1) / 7);
      return `${y}-W${String(week).padStart(2, "0")}`;
    }
    case "monthly":
      return `${y}-${String(m + 1).padStart(2, "0")}`;
    case "quarterly":
      return `${y}-Q${Math.floor(m / 3) + 1}`;
    case "yearly":
      return `${y}`;
  }
}

function periodMs(level: AggLevel): number {
  switch (level) {
    case "daily": return 86400000;
    case "weekly": return 7 * 86400000;
    case "monthly": return 30 * 86400000;
    case "quarterly": return 91 * 86400000;
    case "yearly": return 365 * 86400000;
  }
}

/* ───────── Date column scoring ───────── */

function scoreDateColumn(col: string, rows: Row[]): number {
  const unique = new Set<string | number | null>();
  for (const r of rows) {
    unique.add(r[col]);
  }
  let score = unique.size;
  const lower = col.toLowerCase();
  for (const bonus of DATE_NAME_BONUS) {
    if (lower.includes(bonus)) {
      score += 1000;
      break;
    }
  }
  return score;
}

function selectDateColumn(dateColumns: string[], rows: Row[]): string {
  if (dateColumns.length === 1) return dateColumns[0];
  let best = dateColumns[0];
  let bestScore = -1;
  for (const col of dateColumns) {
    const s = scoreDateColumn(col, rows);
    if (s > bestScore) {
      bestScore = s;
      best = col;
    }
  }
  return best;
}

/* ───────── Level detection ───────── */

function detectLevel(rowCount: number, minTs: number, maxTs: number, uniqueDates: number): AggLevel | null {
  if (uniqueDates < 30) return null;

  // Row count signal
  let rowLevel: AggLevel = "daily";
  if (rowCount > 1_000_000) rowLevel = "yearly";
  else if (rowCount > 100_000) rowLevel = "quarterly";
  else if (rowCount > 20_000) rowLevel = "monthly";
  else if (rowCount > 2_000) rowLevel = "weekly";

  // Date range signal
  const rangeDays = (maxTs - minTs) / 86400000;
  let rangeLevel: AggLevel = "daily";
  if (rangeDays > 5 * 365) rangeLevel = "quarterly";
  else if (rangeDays > 2 * 365) rangeLevel = "monthly";
  else if (rangeDays > 90) rangeLevel = "weekly";

  let level = maxLevel(rowLevel, rangeLevel);

  // Estimated groups safeguard
  const estGroups = (maxTs - minTs) / periodMs(level);
  if (estGroups > MAX_POINTS) {
    level = stepUp(level);
  }

  return level;
}

/* ───────── Aggregation core ───────── */

interface GroupAccum {
  key: string;
  count: number;
  sums: Record<string, number>;
  sumSq: Record<string, number>;
  mins: Record<string, number>;
  maxs: Record<string, number>;
}

function aggregateRows(
  rows: Row[],
  timestamps: number[],
  level: AggLevel,
  dateCol: string,
  numericCols: string[]
): { points: any[]; skippedRows: number } {
  const groups = new Map<string, GroupAccum>();
  let skippedRows = 0;

  for (let i = 0; i < rows.length; i++) {
    const ts = timestamps[i];
    if (isNaN(ts)) {
      skippedRows++;
      continue;
    }
    const key = periodKey(ts, level);
    let g = groups.get(key);
    if (!g) {
      g = { key, count: 0, sums: {}, sumSq: {}, mins: {}, maxs: {} };
      for (const c of numericCols) {
        g.sums[c] = 0;
        g.sumSq[c] = 0;
        g.mins[c] = Infinity;
        g.maxs[c] = -Infinity;
      }
      groups.set(key, g);
    }
    g.count++;
    for (const c of numericCols) {
      const raw = rows[i][c];
      const v = typeof raw === "number" ? raw : Number(raw);
      if (!isNaN(v)) {
        g.sums[c] += v;
        g.sumSq[c] += v * v;
        if (v < g.mins[c]) g.mins[c] = v;
        if (v > g.maxs[c]) g.maxs[c] = v;
      }
    }
  }

  const points: any[] = [];
  for (const [key, g] of groups) {
    const point: any = { [dateCol]: key, _count: g.count };
    for (const c of numericCols) {
      const mean = g.sums[c] / g.count;
      const variance = g.sumSq[c] / g.count - mean * mean;
      const stddev = Math.sqrt(Math.max(0, variance));
      point[c] = Math.round(mean * 100) / 100;
      point[`${c}_min`] = g.mins[c] === Infinity ? 0 : g.mins[c];
      point[`${c}_max`] = g.maxs[c] === -Infinity ? 0 : g.maxs[c];
      point[`${c}_stddev`] = Math.round(stddev * 100) / 100;
      point[`${c}_upper`] = Math.round((mean + 2 * stddev) * 100) / 100;
      point[`${c}_lower`] = Math.round((mean - 2 * stddev) * 100) / 100;
    }
    points.push(point);
  }

  points.sort((a, b) => (a[dateCol] < b[dateCol] ? -1 : 1));
  return { points, skippedRows };
}

/* ───────── Main export ───────── */

export function applyTimeAggregation(
  dataset: Row[],
  profile: DataProfile,
  charts: ChartConfig[]
): ChartConfig[] {
  if (!profile.dateColumns || profile.dateColumns.length === 0) return charts;
  if (!profile.numericColumns || profile.numericColumns.length === 0) return charts;

  const allColumns = [
    ...(profile.dateColumns ?? []),
    ...(profile.numericColumns ?? []),
  ];
  const datasetHash = computeHash(profile.rowCount, allColumns);

  // Sampling
  let workingRows = dataset;
  let sampled = false;
  let sampleRate = 1;
  if (profile.rowCount > SAMPLING_THRESHOLD) {
    const n = Math.floor(profile.rowCount / 100_000);
    sampleRate = 1 / n;
    sampled = true;
    const sampled_rows: Row[] = [];
    for (let i = 0; i < dataset.length; i += n) {
      sampled_rows.push(dataset[i]);
    }
    workingRows = sampled_rows;
  }

  // Select date column
  const dateCol = selectDateColumn(profile.dateColumns, workingRows);

  // Build timestamp cache once
  const timestampCache: number[] = new Array(workingRows.length);
  let minTs = Infinity;
  let maxTs = -Infinity;
  const uniqueDates = new Set<number>();
  for (let i = 0; i < workingRows.length; i++) {
    const raw = workingRows[i][dateCol];
    const ts = raw != null ? Date.parse(String(raw)) : NaN;
    timestampCache[i] = ts;
    if (!isNaN(ts)) {
      if (ts < minTs) minTs = ts;
      if (ts > maxTs) maxTs = ts;
      uniqueDates.add(ts);
    }
  }

  if (minTs === Infinity || maxTs === -Infinity) return charts;

  const level = detectLevel(profile.rowCount, minTs, maxTs, uniqueDates.size);
  if (level === null) return charts;

  return charts.map((chart) => {
    if (chart.type !== "line" && chart.type !== "area") return chart;

    // Prevent re-aggregation
    if (chart._aggregation && chart._aggregation.datasetHash === datasetHash) {
      return chart;
    }

    const yCol = chart.y;
    if (!yCol || !profile.numericColumns!.includes(yCol)) return chart;

    // Determine numeric columns relevant to this chart
    const numCols = [yCol];

    let currentLevel = level;
    let result = aggregateRows(workingRows, timestampCache, currentLevel, dateCol, numCols);

    // Post-aggregation safeguard
    while (result.points.length > MAX_POINTS && currentLevel !== "yearly") {
      currentLevel = stepUp(currentLevel);
      result = aggregateRows(workingRows, timestampCache, currentLevel, dateCol, numCols);
    }

    const meta: AggregationMeta = {
      level: currentLevel,
      pointCount: result.points.length,
      originalRowCount: profile.rowCount,
      dateColumn: dateCol,
      skippedRows: result.skippedRows,
      datasetHash,
      ...(sampled ? { sampled: true, sampleRate } : {}),
    };
    Object.freeze(meta);

    return {
      ...chart,
      data: result.points,
      x: dateCol,
      _aggregation: meta,
    };
  });
}
