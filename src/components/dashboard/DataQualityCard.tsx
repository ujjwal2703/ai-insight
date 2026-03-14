import { useMemo } from "react";
import { Shield, ShieldCheck, ShieldAlert, AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { analyzeDataQuality, type DataQualityReport, type QualityIssue } from "@/lib/dataQualityEngine";
import type { DatasetProfile } from "@/lib/dataset-profiler";

interface DataQualityCardProps {
  profile: DatasetProfile;
  dataset: Record<string, any>[];
}

function IssueIcon({ severity }: { severity: QualityIssue["severity"] }) {
  if (severity === "critical") return <AlertTriangle className="h-3 w-3 text-destructive shrink-0" />;
  if (severity === "warning") return <AlertTriangle className="h-3 w-3 text-yellow-500 shrink-0" />;
  return <CheckCircle2 className="h-3 w-3 text-emerald-500 shrink-0" />;
}

export default function DataQualityCard({ profile, dataset }: DataQualityCardProps) {
  const report = useMemo(() => analyzeDataQuality(profile, dataset), [profile, dataset]);

  const ScoreIcon = report.score >= 80 ? ShieldCheck : report.score >= 50 ? Shield : ShieldAlert;
  const scoreColor = report.score >= 80 ? "text-emerald-500" : report.score >= 50 ? "text-yellow-500" : "text-destructive";

  // Show max 5 issues to keep compact
  const visibleIssues = report.issues.slice(0, 5);
  const hiddenCount = report.issues.length - visibleIssues.length;

  return (
    <Card className="border-border/60 bg-card/50">
      <CardContent className="py-3 px-4">
        <div className="flex items-start gap-3">
          <div className="flex items-center gap-2 shrink-0">
            <ScoreIcon className={`h-4 w-4 ${scoreColor}`} />
            <div>
              <p className="text-xs font-semibold text-foreground">Dataset Health</p>
              <div className="flex items-center gap-1.5">
                <span className={`text-lg font-bold ${scoreColor}`}>{report.score}</span>
                <span className="text-[10px] text-muted-foreground">/100</span>
              </div>
            </div>
          </div>

          <div className="h-8 w-px bg-border shrink-0" />

          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {visibleIssues.map((issue, i) => (
                <div key={i} className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <IssueIcon severity={issue.severity} />
                  <span className="truncate max-w-[220px]">{issue.message}</span>
                </div>
              ))}
              {hiddenCount > 0 && (
                <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                  <Info className="h-3 w-3 shrink-0" />
                  <span>+{hiddenCount} more</span>
                </div>
              )}
            </div>
          </div>

          {report.duplicateRowCount === 0 && report.issues.filter(i => i.severity !== "info").length === 0 && (
            <Badge variant="outline" className="text-[9px] h-4 px-1.5 border-emerald-500/30 text-emerald-500 shrink-0">
              Clean
            </Badge>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
