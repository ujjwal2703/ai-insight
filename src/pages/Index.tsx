import { useState, useRef, useCallback, useEffect } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import {
  Upload, FileUp, Loader2, History, ArrowRight, BarChart3,
  Sparkles, Brain, Shield, LayoutDashboard, User, LogIn,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { processCSVUpload } from "@/lib/csv-processor";
import { cn } from "@/lib/utils";

interface StoredUploadState {
  uploadId: string; fileName: string; fileUrl: string; uploadedAt: string;
}

const LAST_UPLOAD_KEY = "csv-dashboard:last-upload";

function readLastUpload(): StoredUploadState | null {
  try { const v = window.sessionStorage.getItem(LAST_UPLOAD_KEY); return v ? JSON.parse(v) : null; }
  catch { return null; }
}

function persistLastUpload(u: StoredUploadState | null) {
  if (!u) { window.sessionStorage.removeItem(LAST_UPLOAD_KEY); return; }
  window.sessionStorage.setItem(LAST_UPLOAD_KEY, JSON.stringify(u));
}

const FEATURES = [
  { icon: BarChart3, label: "Auto charts",  desc: "Smart visualizations generated instantly" },
  { icon: Brain,     label: "AI insights",  desc: "Anomaly detection & pattern analysis" },
  { icon: Sparkles,  label: "AI Chat",      desc: "Ask questions about your data naturally" },
  { icon: Shield,    label: "Data quality", desc: "Health scoring & issue detection" },
];

export default function Index() {
  const [file, setFile]             = useState<File | null>(null);
  const [uploading, setUploading]   = useState(false);
  const [dragging, setDragging]     = useState(false);
  const [lastUpload, setLastUpload] = useState<StoredUploadState | null>(() => readLastUpload());
  const [user, setUser]             = useState<any>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    // Get current user
    supabase.auth.getUser().then(({ data }) => setUser(data.user));
    const { data: listener } = supabase.auth.onAuthStateChange((_e, session) => setUser(session?.user ?? null));
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const stateUpload = (location.state as any)?.lastUpload;
    if (stateUpload) { setLastUpload(stateUpload); persistLastUpload(stateUpload); }
  }, [location.state]);

  const pickFile = (f: File | null) => {
    if (!f) return;
    if (!f.name.endsWith(".csv")) { toast.error("Please select a .csv file"); return; }
    setFile(f);
  };

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault(); setDragging(false);
    pickFile(e.dataTransfer.files[0] ?? null);
  }, []);

  const handleUpload = async () => {
    if (!file) return;
    setUploading(true);
    try {
      const filePath = `${Date.now()}-${file.name}`;
      const { error: uploadError } = await supabase.storage.from("csv-uploads").upload(filePath, file);
      if (uploadError) throw uploadError;

      const { data: urlData } = supabase.storage.from("csv-uploads").getPublicUrl(filePath);

      const { data: insertData, error: insertError } = await supabase
        .from("uploads")
        .insert({ file_url: urlData.publicUrl, status: "pending", created_at: new Date().toISOString() })
        .select().single();
      if (insertError) throw insertError;

      // If logged in, save to user_dashboards
      if (user) {
        await supabase.from("user_dashboards").insert({
          user_id: user.id,
          upload_id: insertData.id,
          file_name: file.name,
          created_at: new Date().toISOString(),
          is_public: false,
        });
      }

      const uploadState: StoredUploadState = {
        uploadId: insertData.id, fileName: file.name,
        fileUrl: urlData.publicUrl, uploadedAt: new Date().toISOString(),
      };
      persistLastUpload(uploadState);
      setLastUpload(uploadState);
      toast.success("Uploaded! Building your dashboard…");
      setFile(null);
      if (inputRef.current) inputRef.current.value = "";
      navigate(`/dashboard/${insertData.id}`, { state: { lastUpload: uploadState } });
      processCSVUpload(insertData.id, urlData.publicUrl).catch(console.error);
    } catch (error: any) {
      toast.error(error.message || "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-12">

      {/* Top right auth bar */}
      <div className="fixed top-4 right-4 flex items-center gap-2">
        {user ? (
          <>
            <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs"
              onClick={() => navigate("/dashboards")}>
              <LayoutDashboard className="h-3.5 w-3.5" />My Dashboards
            </Button>
            <div className="flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground">
              <User className="h-3.5 w-3.5" />
              <span className="max-w-[100px] truncate">
                {user.user_metadata?.full_name || user.email?.split("@")[0]}
              </span>
            </div>
          </>
        ) : (
          <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs"
            onClick={() => navigate("/auth")}>
            <LogIn className="h-3.5 w-3.5" />Sign in
          </Button>
        )}
      </div>

      {/* Brand header */}
      <div className="mb-8 text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 ring-1 ring-primary/20">
          <BarChart3 className="h-7 w-7 text-primary" />
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">CSV Analytics</h1>
        <p className="mt-1.5 max-w-xs mx-auto text-sm text-muted-foreground">
          Upload a CSV and get an instant AI-powered dashboard — charts, KPIs, insights and more.
        </p>
      </div>

      {/* Feature pills */}
      <div className="mb-8 flex flex-wrap justify-center gap-2">
        {FEATURES.map(({ icon: Icon, label, desc }) => (
          <span key={label} title={desc}
            className="flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground">
            <Icon className="h-3.5 w-3.5 text-primary/70" />{label}
          </span>
        ))}
      </div>

      <div className="w-full max-w-md space-y-3">

        {/* Sign-in nudge for guests */}
        {!user && (
          <button onClick={() => navigate("/auth")}
            className="flex w-full items-center gap-3 rounded-xl border border-dashed border-primary/30 bg-primary/5 px-4 py-3 text-left transition-colors hover:bg-primary/10">
            <Sparkles className="h-4 w-4 shrink-0 text-primary" />
            <div>
              <p className="text-xs font-medium text-foreground">Sign in to save dashboards</p>
              <p className="text-[11px] text-muted-foreground">Access from anywhere, share with anyone</p>
            </div>
            <ArrowRight className="ml-auto h-4 w-4 shrink-0 text-primary/60" />
          </button>
        )}

        {/* Recent upload card */}
        {lastUpload && (
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <History className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">{lastUpload.fileName}</p>
                <p className="text-xs text-muted-foreground">{new Date(lastUpload.uploadedAt).toLocaleString()}</p>
              </div>
              <Button size="sm" variant="outline" className="shrink-0 rounded-full h-8 px-3 text-xs"
                onClick={() => navigate(`/dashboard/${lastUpload.uploadId}`, { state: { lastUpload } })}>
                Open <ArrowRight className="ml-1 h-3 w-3" />
              </Button>
            </div>
          </div>
        )}

        {/* Drop zone */}
        <div
          onDrop={handleDrop}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={(e) => { e.preventDefault(); setDragging(false); }}
          onClick={() => !uploading && inputRef.current?.click()}
          className={cn(
            "flex cursor-pointer flex-col items-center gap-3 rounded-xl border-2 border-dashed p-10 transition-all duration-200 select-none",
            dragging ? "border-primary bg-primary/5 scale-[1.01]"
            : file   ? "border-primary/50 bg-primary/5"
            :          "border-muted-foreground/20 bg-card hover:border-primary/40 hover:bg-muted/20"
          )}
        >
          <div className={cn("flex h-12 w-12 items-center justify-center rounded-2xl transition-colors",
            file ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground")}>
            {uploading
              ? <Loader2 className="h-6 w-6 animate-spin text-primary" />
              : <FileUp className="h-6 w-6" />}
          </div>
          <div className="text-center">
            {file ? (
              <>
                <p className="text-sm font-medium text-foreground">{file.name}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{(file.size / 1024).toFixed(1)} KB — ready to upload</p>
              </>
            ) : (
              <>
                <p className="text-sm font-medium text-foreground">
                  {dragging ? "Drop your CSV here" : "Drag & drop or click to browse"}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">Only .csv files are supported</p>
              </>
            )}
          </div>
          <input ref={inputRef} type="file" accept=".csv" className="hidden"
            onChange={(e) => pickFile(e.target.files?.[0] ?? null)} disabled={uploading} />
        </div>

        <Button onClick={handleUpload} disabled={!file || uploading} className="w-full h-10">
          {uploading
            ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Uploading…</>
            : <><Upload className="mr-2 h-4 w-4" />{lastUpload ? "Upload new CSV" : "Upload & analyse"}</>
          }
        </Button>
      </div>
    </div>
  );
}
