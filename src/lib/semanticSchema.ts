import { normalizeString } from "./scalableAnalytics";

export type SemanticAxis = "dimension" | "measure" | "time" | "identifier" | "unknown";
export type DatasetDomain =
  | "finance"
  | "hr"
  | "operations"
  | "marketing"
  | "supply_chain"
  | "sales"
  | "customer_analytics"
  | "generic";

export type DimensionSemanticRole =
  | "category"
  | "department"
  | "region"
  | "employee"
  | "product"
  | "segment"
  | "location"
  | "customer"
  | "channel"
  | "campaign"
  | "team"
  | "project"
  | "vendor"
  | "time_date"
  | "generic_dimension";

export type MeasureSemanticRole =
  | "revenue"
  | "profit"
  | "cost"
  | "salary"
  | "headcount"
  | "performance_score"
  | "transactions"
  | "expenses"
  | "discount"
  | "quantity"
  | "hours_worked"
  | "inventory"
  | "output"
  | "actual"
  | "target"
  | "conversion_rate"
  | "generic_measure";

export type SemanticRole = DimensionSemanticRole | MeasureSemanticRole;
export type SemanticColumnType = "numeric" | "categorical" | "date" | "boolean" | "text";
export type CardinalityBand = "low" | "medium" | "high";

export interface SemanticColumnStatsLike {
  type: SemanticColumnType;
  unique_values: number;
  missing_percentage: number;
  cardinality_ratio: number;
  min?: number;
  max?: number;
  mean?: number;
  std_dev?: number;
  negative_count?: number;
  date_range?: {
    min?: string;
    max?: string;
    granularity?: string;
    spanDays?: number;
  };
}

export interface SemanticRelationshipLike {
  type: string;
  columnA: string;
  columnB: string;
  pearson: number;
}

export interface SemanticFeatureImportanceLike {
  column: string;
  score: number;
}

export interface SemanticProfileInput {
  numeric_columns: string[];
  categorical_columns: string[];
  date_columns: string[];
  boolean_columns: string[];
  text_columns: string[];
  column_stats: Record<string, SemanticColumnStatsLike>;
  relationships?: SemanticRelationshipLike[];
  feature_importance?: SemanticFeatureImportanceLike[];
  time_series?: {
    primary_date_column?: string;
  };
}

export interface SemanticRoleScore {
  role: SemanticRole;
  score: number;
  reasons: string[];
}

export interface SemanticColumnClassification {
  column: string;
  axis: SemanticAxis;
  type: SemanticColumnType;
  primary_role?: SemanticRole;
  secondary_roles: SemanticRole[];
  confidence: number;
  role_scores: SemanticRoleScore[];
  is_identifier_like: boolean;
  is_driver_candidate: boolean;
  is_performance_candidate: boolean;
  cardinality_band: CardinalityBand;
  should_avoid_grouping: boolean;
}

export interface SemanticSchemaMap {
  dimensions: string[];
  measures: string[];
  time_columns: string[];
  dimension_roles: Record<DimensionSemanticRole, string[]>;
  measure_roles: Record<MeasureSemanticRole, string[]>;
  column_classification: Record<string, SemanticColumnClassification>;
  performance_metrics: string[];
  driver_metrics: string[];
  correlation_pairs: Array<{ column_a: string; column_b: string; value: number }>;
  dataset_domains: DatasetDomain[];
  preferred_group_dimensions: string[];
  high_cardinality_dimensions: string[];
  identifier_columns: string[];
}

type RoleKeywordMap<T extends string> = Record<T, string[]>;

export const DIMENSION_ROLE_KEYWORDS: RoleKeywordMap<DimensionSemanticRole> = {
  category: ["category", "sub category", "subcategory", "type", "class", "group", "family", "product group", "line"],
  department: ["department", "dept", "division", "business unit", "function"],
  region: ["region", "territory", "market", "country", "state", "province", "zone"],
  employee: ["employee", "staff", "associate", "agent", "owner", "manager", "rep"],
  product: ["product", "sku", "item", "brand", "service", "plan", "product name"],
  segment: ["segment", "cohort", "tier", "persona", "audience"],
  location: ["location", "site", "store", "warehouse", "branch", "city", "facility"],
  customer: ["customer", "client", "account", "user", "member", "subscriber", "visitor"],
  channel: ["channel", "source", "medium", "platform", "referrer"],
  campaign: ["campaign", "ad group", "ad", "creative", "promotion"],
  team: ["team", "squad", "crew", "pod"],
  project: ["project", "initiative", "program", "workstream"],
  vendor: ["vendor", "supplier", "partner"],
  time_date: ["date", "time", "day", "week", "month", "quarter", "year", "period"],
  generic_dimension: [],
};

export const MEASURE_ROLE_KEYWORDS: RoleKeywordMap<MeasureSemanticRole> = {
  revenue: ["revenue", "sales", "income", "gmv", "mrr", "arr", "bookings", "turnover", "billing"],
  profit: ["profit", "margin", "net income", "gross profit", "ebit", "ebitda", "return"],
  cost: ["cost", "cogs", "cost of goods", "opex", "capex"],
  salary: ["salary", "wage", "compensation", "payroll", "bonus"],
  headcount: ["headcount", "fte", "employees", "staff count", "workforce"],
  performance_score: ["performance", "productivity", "score", "rating", "quality", "sla", "utilization", "efficiency", "nps", "csat"],
  transactions: ["transactions", "orders", "bookings count", "purchases", "visits"],
  expenses: ["expense", "spend", "expenses", "spending"],
  discount: ["discount", "markdown", "rebate", "coupon", "promotion"],
  quantity: ["quantity", "qty", "units", "volume", "tickets", "shipments", "items"],
  hours_worked: ["hours", "hours worked", "work hours", "labor hours", "overtime"],
  inventory: ["inventory", "stock", "on hand", "backlog", "fill rate"],
  output: ["output", "throughput", "yield", "production", "deliveries", "resolved", "completed"],
  actual: ["actual", "realized", "observed", "attained"],
  target: ["target", "goal", "plan", "planned", "budget", "quota", "forecast"],
  conversion_rate: ["conversion", "ctr", "cvr", "rate", "ratio", "share", "percentage", "percent"],
  generic_measure: [],
};

const PERFORMANCE_ROLES = new Set<MeasureSemanticRole>([
  "revenue",
  "profit",
  "performance_score",
  "transactions",
  "quantity",
  "output",
  "actual",
  "conversion_rate",
]);

const DRIVER_ROLES = new Set<MeasureSemanticRole>([
  "cost",
  "salary",
  "headcount",
  "expenses",
  "discount",
  "hours_worked",
  "inventory",
  "target",
]);

const IDENTIFIER_PATTERN = /\b(id|uuid|guid|serial|account number|phone|postal|zip|code|latitude|longitude|lat|lon)\b/i;
const HIGH_CARDINALITY_UNIQUE_THRESHOLD = 100;
const HIGH_CARDINALITY_RATIO_THRESHOLD = 0.35;
const MEDIUM_CARDINALITY_UNIQUE_THRESHOLD = 20;
const MEDIUM_CARDINALITY_RATIO_THRESHOLD = 0.08;
const GROUPING_ROLE_PRIORITY: Record<DimensionSemanticRole, number> = {
  category: 0,
  department: 1,
  region: 2,
  segment: 3,
  location: 4,
  team: 5,
  project: 6,
  channel: 7,
  campaign: 8,
  vendor: 9,
  generic_dimension: 10,
  product: 11,
  customer: 12,
  employee: 13,
  time_date: 14,
};

function emptyDimensionRoleMap(): Record<DimensionSemanticRole, string[]> {
  return {
    category: [],
    department: [],
    region: [],
    employee: [],
    product: [],
    segment: [],
    location: [],
    customer: [],
    channel: [],
    campaign: [],
    team: [],
    project: [],
    vendor: [],
    time_date: [],
    generic_dimension: [],
  };
}

function emptyMeasureRoleMap(): Record<MeasureSemanticRole, string[]> {
  return {
    revenue: [],
    profit: [],
    cost: [],
    salary: [],
    headcount: [],
    performance_score: [],
    transactions: [],
    expenses: [],
    discount: [],
    quantity: [],
    hours_worked: [],
    inventory: [],
    output: [],
    actual: [],
    target: [],
    conversion_rate: [],
    generic_measure: [],
  };
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizedText(value: string): string {
  return normalizeString(value)
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function keywordVariants(keyword: string): string[] {
  if (!keyword) return [];
  if (keyword.endsWith("y")) return [keyword, `${keyword.slice(0, -1)}ies`];
  return [keyword, `${keyword}s`, `${keyword}es`];
}

function keywordMentionScore(text: string, keyword: string): number {
  const normalizedKeyword = normalizedText(keyword);
  if (!normalizedKeyword) return 0;

  const pattern = normalizedKeyword.endsWith("y")
    ? `${escapeRegex(normalizedKeyword.slice(0, -1))}(y|ies)`
    : `${escapeRegex(normalizedKeyword)}(s|es)?`;
  const exact = new RegExp(`(^|\\s)${pattern}($|\\s)`, "i");
  if (exact.test(text)) return normalizedKeyword.includes(" ") ? 3.4 : 3;

  if (keywordVariants(normalizedKeyword).some((variant) => text.includes(variant))) {
    return normalizedKeyword.includes(" ") ? 2.2 : 1.8;
  }

  return 0;
}

function featureBoost(profile: SemanticProfileInput, column: string): number {
  const item = profile.feature_importance?.find((entry) => entry.column === column);
  return item ? Math.min(item.score / 4, 2.2) : 0;
}

function isIdentifierLike(column: string, stats: SemanticColumnStatsLike): boolean {
  const name = normalizedText(column);
  if (IDENTIFIER_PATTERN.test(name)) return true;
  if (stats.type === "numeric" && stats.cardinality_ratio > 0.95 && stats.unique_values > 20) return true;
  if ((stats.type === "categorical" || stats.type === "text") && stats.cardinality_ratio > 0.98 && stats.unique_values > 50) return true;
  return false;
}

function classifyCardinalityBand(stats: SemanticColumnStatsLike, identifierLike: boolean): CardinalityBand {
  if (identifierLike) return "high";
  if (stats.unique_values > HIGH_CARDINALITY_UNIQUE_THRESHOLD) return "high";
  if (stats.cardinality_ratio >= HIGH_CARDINALITY_RATIO_THRESHOLD && stats.unique_values > 25) return "high";
  if (stats.unique_values > MEDIUM_CARDINALITY_UNIQUE_THRESHOLD || stats.cardinality_ratio >= MEDIUM_CARDINALITY_RATIO_THRESHOLD) return "medium";
  return "low";
}

function scoreRoles<T extends SemanticRole>(
  profile: SemanticProfileInput,
  column: string,
  stats: SemanticColumnStatsLike,
  keywords: RoleKeywordMap<T>
): SemanticRoleScore[] {
  const text = normalizedText(column);
  return Object.entries(keywords)
    .map(([role, roleKeywords]) => {
      const reasons: string[] = [];
      let score = 0;

      for (const keyword of roleKeywords) {
        const matchScore = keywordMentionScore(text, keyword);
        if (matchScore > 0) {
          score += matchScore;
          reasons.push(`matched "${keyword}"`);
        }
      }

      if (stats.type === "numeric" && role in MEASURE_ROLE_KEYWORDS) {
        score += 0.6;
        reasons.push("numeric column");
      }

      if ((stats.type === "categorical" || stats.type === "boolean" || stats.type === "text") && role in DIMENSION_ROLE_KEYWORDS) {
        score += 0.5;
        reasons.push("dimension-like type");
      }

      if (role === "conversion_rate" && (stats.max ?? 0) <= 100 && (stats.min ?? 0) >= 0) {
        score += 0.8;
        reasons.push("percentage-shaped values");
      }

      if (role === "headcount" && stats.type === "numeric" && (stats.min ?? 0) >= 0) {
        score += 0.4;
        reasons.push("non-negative count-like values");
      }

      if (role === "time_date" && stats.type === "date") {
        score += 5;
        reasons.push("date column");
      }

      if (role === "generic_dimension" && (stats.type === "categorical" || stats.type === "boolean")) {
        score += 1.2;
      }

      if (role === "generic_measure" && stats.type === "numeric") {
        score += 1.4;
      }

      score += featureBoost(profile, column) * 0.2;

      return {
        role: role as T,
        score: round(score),
        reasons,
      };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);
}

function topRoles(scores: SemanticRoleScore[]): { primary?: SemanticRole; secondary: SemanticRole[]; confidence: number } {
  const primary = scores[0];
  if (!primary) return { secondary: [], confidence: 0 };
  const secondary = scores
    .slice(1)
    .filter((score) => score.score >= Math.max(1.2, primary.score * 0.45))
    .map((score) => score.role);
  const confidence = Math.max(0.25, Math.min(0.98, round(primary.score / 5.5)));
  return { primary: primary.role, secondary, confidence };
}

function classifyColumn(profile: SemanticProfileInput, column: string): SemanticColumnClassification {
  const stats = profile.column_stats[column];
  const identifierLike = isIdentifierLike(column, stats);
  const cardinalityBand = classifyCardinalityBand(stats, identifierLike);
  const dimensionScores = scoreRoles(profile, column, stats, DIMENSION_ROLE_KEYWORDS);
  const measureScores = scoreRoles(profile, column, { ...stats, type: "numeric" }, MEASURE_ROLE_KEYWORDS);
  const hasExplicitTimeName = /\b(date|time|day|week|month|quarter|year|period|timestamp)\b/i.test(normalizedText(column));
  const shouldForceDimension = stats.type === "date"
    && !hasExplicitTimeName
    && (dimensionScores[0]?.score ?? 0) >= 2.4
    && (dimensionScores[0]?.score ?? 0) >= (measureScores[0]?.score ?? 0) + 0.4;

  if (stats.type === "date" && !shouldForceDimension && (hasExplicitTimeName || (measureScores[0]?.score ?? 0) < 3.2)) {
    return {
      column,
      axis: "time",
      type: stats.type,
      primary_role: "time_date",
      secondary_roles: [],
      confidence: 0.98,
      role_scores: [{
        role: "time_date",
        score: 5,
        reasons: ["date column"],
      }],
      is_identifier_like: false,
      is_driver_candidate: false,
      is_performance_candidate: false,
      cardinality_band: cardinalityBand,
      should_avoid_grouping: false,
    };
  }

  const shouldBehaveLikeMeasure = stats.type === "numeric"
    || (stats.type === "date" && !hasExplicitTimeName && (measureScores[0]?.score ?? 0) >= 3.2)
    || (!identifierLike && (measureScores[0]?.score ?? 0) >= 3.2 && (measureScores[0]?.score ?? 0) > (dimensionScores[0]?.score ?? 0) + 0.8);

  if (shouldBehaveLikeMeasure) {
    const { primary, secondary, confidence } = topRoles(measureScores);
    const primaryRole = primary && primary in MEASURE_ROLE_KEYWORDS ? primary as MeasureSemanticRole : "generic_measure";
    return {
      column,
      axis: identifierLike && (measureScores[0]?.score ?? 0) < 2 ? "identifier" : "measure",
      type: stats.type,
      primary_role: identifierLike && (measureScores[0]?.score ?? 0) < 2 ? undefined : primaryRole,
      secondary_roles: identifierLike && (measureScores[0]?.score ?? 0) < 2 ? [] : secondary,
      confidence: identifierLike && (measureScores[0]?.score ?? 0) < 2 ? 0.85 : confidence,
      role_scores: measureScores,
      is_identifier_like: identifierLike,
      is_driver_candidate: DRIVER_ROLES.has(primaryRole) || primaryRole === "generic_measure",
      is_performance_candidate: PERFORMANCE_ROLES.has(primaryRole),
      cardinality_band: cardinalityBand,
      should_avoid_grouping: identifierLike && (measureScores[0]?.score ?? 0) < 2,
    };
  }

  const { primary, secondary, confidence } = topRoles(dimensionScores);
  const primaryRole = primary && primary in DIMENSION_ROLE_KEYWORDS ? primary as DimensionSemanticRole : "generic_dimension";
  const avoidGrouping = identifierLike || cardinalityBand === "high";
  return {
    column,
    axis: identifierLike && (dimensionScores[0]?.score ?? 0) < 2 ? "identifier" : "dimension",
    type: stats.type,
    primary_role: identifierLike && (dimensionScores[0]?.score ?? 0) < 2 ? undefined : primaryRole,
    secondary_roles: identifierLike && (dimensionScores[0]?.score ?? 0) < 2 ? [] : secondary,
    confidence: identifierLike && (dimensionScores[0]?.score ?? 0) < 2 ? 0.85 : confidence,
    role_scores: dimensionScores,
    is_identifier_like: identifierLike,
    is_driver_candidate: false,
    is_performance_candidate: false,
    cardinality_band: cardinalityBand,
    should_avoid_grouping: avoidGrouping,
  };
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values));
}

function detectDatasetDomains(schema: SemanticSchemaMap): DatasetDomain[] {
  const domains: DatasetDomain[] = [];
  const hasMeasure = (role: MeasureSemanticRole) => schema.measure_roles[role].length > 0;
  const hasDimension = (role: DimensionSemanticRole) => schema.dimension_roles[role].length > 0;

  if (hasMeasure("revenue") || hasMeasure("profit") || hasMeasure("cost") || hasMeasure("expenses")) {
    domains.push("finance");
  }
  if (hasMeasure("salary") || hasMeasure("headcount") || hasDimension("employee") || hasMeasure("performance_score")) {
    domains.push("hr");
  }
  if (hasMeasure("hours_worked") || hasMeasure("output") || hasMeasure("inventory") || hasDimension("location")) {
    domains.push("operations");
  }
  if (hasDimension("campaign") || hasDimension("channel") || hasMeasure("conversion_rate") || hasMeasure("discount")) {
    domains.push("marketing");
  }
  if (hasMeasure("inventory") || hasMeasure("quantity") || hasDimension("vendor") || hasDimension("location")) {
    domains.push("supply_chain");
  }
  if (hasMeasure("revenue") && (hasDimension("product") || hasDimension("customer") || hasMeasure("transactions"))) {
    domains.push("sales");
  }
  if (hasDimension("customer") || hasMeasure("conversion_rate") || hasMeasure("transactions")) {
    domains.push("customer_analytics");
  }

  return domains.length > 0 ? unique(domains) : ["generic"];
}

function groupingPriorityScore(profile: SemanticProfileInput, classification: SemanticColumnClassification): number {
  const stats = profile.column_stats[classification.column];
  const role = classification.primary_role as DimensionSemanticRole | undefined;
  let score = GROUPING_ROLE_PRIORITY[role ?? "generic_dimension"] ?? GROUPING_ROLE_PRIORITY.generic_dimension;

  if (classification.should_avoid_grouping) score += 20;
  if (classification.cardinality_band === "medium") score += 2;
  if (classification.cardinality_band === "high") score += 8;

  const uniqueValues = stats?.unique_values ?? 0;
  if (uniqueValues < 2) score += 6;
  else if (uniqueValues >= 3 && uniqueValues <= 15) score -= 1.2;
  else if (uniqueValues <= 35) score -= 0.5;

  score -= featureBoost(profile, classification.column) * 0.35;
  return round(score);
}

export function buildSemanticSchema(profile: SemanticProfileInput): SemanticSchemaMap {
  const dimensionRoles = emptyDimensionRoleMap();
  const measureRoles = emptyMeasureRoleMap();
  const columnClassification: Record<string, SemanticColumnClassification> = {};
  const dimensions: string[] = [];
  const measures: string[] = [];
  const timeColumns: string[] = [];

  for (const column of Object.keys(profile.column_stats)) {
    const classification = classifyColumn(profile, column);
    columnClassification[column] = classification;

    if (classification.axis === "time") {
      timeColumns.push(column);
      dimensionRoles.time_date.push(column);
      continue;
    }

    if (classification.axis === "dimension" && classification.primary_role) {
      dimensions.push(column);
      dimensionRoles[classification.primary_role as DimensionSemanticRole].push(column);
    }

    if (classification.axis === "measure" && classification.primary_role) {
      measures.push(column);
      measureRoles[classification.primary_role as MeasureSemanticRole].push(column);
    }
  }

  const correlations = (profile.relationships ?? [])
    .filter((relationship) => relationship.type === "numeric_numeric")
    .sort((a, b) => Math.abs(b.pearson) - Math.abs(a.pearson))
    .slice(0, 12)
    .map((relationship) => ({
      column_a: relationship.columnA,
      column_b: relationship.columnB,
      value: round(relationship.pearson),
    }));

  const performanceMetrics = unique(measures.filter((column) => {
    const classification = columnClassification[column];
    return classification.is_performance_candidate || classification.primary_role === "generic_measure";
  }));

  const driverMetrics = unique(measures.filter((column) => {
    const classification = columnClassification[column];
    return classification.is_driver_candidate || correlations.some((pair) =>
      (pair.column_a === column && performanceMetrics.includes(pair.column_b))
      || (pair.column_b === column && performanceMetrics.includes(pair.column_a))
    );
  }));

  const uniqueDimensions = unique(dimensions);
  const identifierColumns = unique(Object.keys(columnClassification).filter((column) => {
    const classification = columnClassification[column];
    return classification.axis === "identifier" || classification.is_identifier_like;
  }));
  const highCardinalityDimensions = unique(Object.keys(columnClassification).filter((column) => {
    const classification = columnClassification[column];
    return (classification.axis === "dimension" || classification.axis === "identifier" || classification.is_identifier_like)
      && (classification.cardinality_band === "high" || classification.should_avoid_grouping);
  }));

  const preferredGroupDimensions = uniqueDimensions
    .filter((column) => {
      const classification = columnClassification[column];
      const stats = profile.column_stats[column];
      return !classification.should_avoid_grouping && (stats?.unique_values ?? 0) >= 2;
    })
    .sort((a, b) => groupingPriorityScore(profile, columnClassification[a]) - groupingPriorityScore(profile, columnClassification[b]));

  const fallbackGroupDimensions = uniqueDimensions
    .filter((column) => !identifierColumns.includes(column) && (profile.column_stats[column]?.unique_values ?? 0) >= 2)
    .sort((a, b) => groupingPriorityScore(profile, columnClassification[a]) - groupingPriorityScore(profile, columnClassification[b]));

  const schema: SemanticSchemaMap = {
    dimensions: uniqueDimensions,
    measures: unique(measures),
    time_columns: unique(timeColumns.length > 0 ? timeColumns : profile.date_columns),
    dimension_roles: Object.fromEntries(
      Object.entries(dimensionRoles).map(([role, columns]) => [role, unique(columns)])
    ) as Record<DimensionSemanticRole, string[]>,
    measure_roles: Object.fromEntries(
      Object.entries(measureRoles).map(([role, columns]) => [role, unique(columns)])
    ) as Record<MeasureSemanticRole, string[]>,
    column_classification: columnClassification,
    performance_metrics: performanceMetrics,
    driver_metrics: driverMetrics,
    correlation_pairs: correlations,
    dataset_domains: ["generic"],
    preferred_group_dimensions: unique(preferredGroupDimensions.length > 0 ? preferredGroupDimensions : fallbackGroupDimensions),
    high_cardinality_dimensions: highCardinalityDimensions,
    identifier_columns: identifierColumns,
  };

  schema.dataset_domains = detectDatasetDomains(schema);
  return schema;
}

export function semanticKeywordsForRole(role: SemanticRole): string[] {
  if (role in DIMENSION_ROLE_KEYWORDS) return DIMENSION_ROLE_KEYWORDS[role as DimensionSemanticRole];
  return MEASURE_ROLE_KEYWORDS[role as MeasureSemanticRole];
}

export function scoreQuestionAgainstRole(question: string, role: SemanticRole | undefined): number {
  if (!role) return 0;
  const text = normalizedText(question);
  return semanticKeywordsForRole(role).reduce((score, keyword) => score + keywordMentionScore(text, keyword), 0);
}


