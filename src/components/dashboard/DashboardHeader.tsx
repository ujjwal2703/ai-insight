import { useState } from "react";
import { Check, FileSpreadsheet, FileText, Pencil, RefreshCw, Table2, Loader2, ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import ThemeSwitcher from "./ThemeSwitcher";

interface DashboardHeaderProps {
  uploadId: string;
  createdAt: string;
  onRefresh: () => void;
  onBack?: () => void;
  onExportPDF?: () => Promise<void> | void;
  onExportCSV?: () => Promise<void> | void;
  onExportExcel?: () => Promise<void> | void;
  title?: string;
  onTitleChange?: (title: string) => void;
}

type ExportKind = "pdf" | "csv" | "excel" | null;

const DashboardHeader = ({
  uploadId,
  createdAt,
  onRefresh,
  onBack,
  onExportPDF,
  onExportCSV,
  onExportExcel,
  title: controlledTitle,
  onTitleChange,
}: DashboardHeaderProps) => {
  const [internalTitle, setInternalTitle] = useState("CSV Analytics Dashboard");
  const [editing, setEditing]   = useState(false);
  const [exporting, setExporting] = useState<ExportKind>(null);

  const title    = controlledTitle ?? internalTitle;
  const setTitle = (value: string) => { setInternalTitle(value); onTitleChange?.(value); };

  const runExport = async (kind: Exclude<ExportKind, null>, handler?: () => Promise<void> | void) => {
    if (!handler || exporting) return;
    setExporting(kind);
    try { await Promise.resolve(handler()); } finally { setExporting(null); }
  };

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-card/90 backdrop-blur-sm">
      <div className="mx-auto max-w-[1400px] px-4 py-2">
        <div className="flex items-center gap-2">
          {/* Back button */}
          {onBack && (
            <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground" onClick={onBack} title="Back to upload">
              <ArrowLeft className="h-4 w-4" />
            </Button>
          )}

          {/* Title */}
          <div className="min-w-0 flex-1">
            {editing ? (
              <div className="flex items-center gap-1.5">
                <Input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="h-6 border-none bg-transparent p-0 text-sm font-semibold tracking-tight shadow-none focus-visible:ring-0"
                  autoFocus
                  onKeyDown={(e) => e.key === "Enter" && setEditing(false)}
                />
                <Button size="icon" variant="ghost" className="h-5 w-5" onClick={() => setEditing(false)}>
                  <Check className="h-3 w-3" />
                </Button>
              </div>
            ) : (
              <div className="group flex cursor-pointer items-center gap-1.5" onClick={() => setEditing(true)}>
                <h1 className="truncate text-sm font-semibold tracking-tight text-card-foreground">{title}</h1>
                <Pencil className="h-3 w-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
              </div>
            )}
            <p className="text-[10px] text-muted-foreground">
              {new Date(createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
              {" · "}ID {uploadId.slice(0, 8)}…
            </p>
          </div>

          {/* Actions */}
          <div className="flex shrink-0 items-center gap-1.5">
            <ThemeSwitcher />
            <Button variant="outline" size="sm" onClick={onRefresh} disabled={!!exporting} className="h-7 px-2 text-[11px]">
              <RefreshCw className="mr-1 h-3 w-3" />Refresh
            </Button>
            {onExportCSV && (
              <Button variant="outline" size="sm" disabled={!!exporting} className="h-7 px-2 text-[11px]" onClick={() => runExport("csv", onExportCSV)}>
                {exporting === "csv" ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Table2 className="mr-1 h-3 w-3" />}CSV
              </Button>
            )}
            {onExportExcel && (
              <Button variant="outline" size="sm" disabled={!!exporting} className="h-7 px-2 text-[11px]" onClick={() => runExport("excel", onExportExcel)}>
                {exporting === "excel" ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <FileSpreadsheet className="mr-1 h-3 w-3" />}Excel
              </Button>
            )}
            {onExportPDF && (
              <Button variant="default" size="sm" disabled={!!exporting} className="h-7 px-2 text-[11px]" onClick={() => runExport("pdf", onExportPDF)}>
                {exporting === "pdf" ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <FileText className="mr-1 h-3 w-3" />}PDF
              </Button>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};

export default DashboardHeader;
