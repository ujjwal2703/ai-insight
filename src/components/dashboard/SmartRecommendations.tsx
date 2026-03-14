import { useMemo } from "react";
import { TrendingUp, BarChart3, Search, Compass } from "lucide-react";
import { generateRecommendations, type Recommendation } from "@/lib/recommendationEngine";
import type { DatasetProfile } from "@/lib/dataset-profiler";
import type { AutoKPI } from "@/lib/kpiEngine";
import type { Insight } from "@/lib/insightEngine";
import type { AnomalyDetectionResult } from "@/lib/anomalyDetectionEngine";
import type { SegmentationResult } from "@/lib/segmentationEngine";

const ICONS = {
  trend: TrendingUp,
  compare: BarChart3,
  investigate: Search,
  explore: Compass,
};

interface SmartRecommendationsProps {
  profile: DatasetProfile;
  kpis: AutoKPI[];
  insights: Insight[];
  anomalies?: AnomalyDetectionResult[];
  segmentation?: SegmentationResult | null;
  recommendations?: Recommendation[];
  onQuery: (query: string) => void;
}

export default function SmartRecommendations({
  profile,
  kpis,
  insights,
  anomalies,
  segmentation,
  recommendations,
  onQuery,
}: SmartRecommendationsProps) {
  const recs = useMemo(
    () => recommendations ?? generateRecommendations(profile, kpis, insights, 4, { anomalies, segmentation }),
    [profile, kpis, insights, anomalies, segmentation, recommendations]
  );

  if (recs.length === 0) return null;

  return (
    <section className="flex flex-wrap gap-2">
      {recs.map((rec) => {
        const Icon = ICONS[rec.icon];
        return (
          <button
            key={rec.id}
            onClick={() => onQuery(rec.query)}
            className="flex items-center gap-1.5 rounded-full border border-border bg-card/50 px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/5 hover:text-foreground"
          >
            <Icon className="h-3 w-3 text-primary/60" />
            {rec.text}
          </button>
        );
      })}
    </section>
  );
}
