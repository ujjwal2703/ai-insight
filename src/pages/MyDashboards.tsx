import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import {
  BarChart3, Plus, ExternalLink, Trash2, Share2, Clock,
  Loader2, FileSpreadsheet, LogOut, User, Copy, Check,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";

interface SavedDashboard {
  id: string;
  upload_id: string;
  file_name: string;
  created_at: string;
  row_count: number;
  column_count: number;
  is_public: boolean;
  share_slug: string | null;
}

export default function MyDashboards() {
  const navigate = useNavigate();
  const [dashboards, setDashboards] = useState<SavedDashboard[]>([]);
  const [loading, setLoading]       = useState(true);
  const [user, setUser]             = useState<any>(null);
  const [copiedId, setCopiedId]     = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      setUser(data.user);
      if (!data.user) { navigate("/auth"); return; }
      fetchDashboards(data.user.id);
    });
  }, []);

  const fetchDashboards = async (userId: string) => {
    setLoading(true);
    const { data, error } = await supabase
      .from("user_dashboards")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });
    if (!error && data) setDashboards(data as SavedDashboard[]);
    setLoading(false);
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    const { error } = await supabase.from("user_dashboards").delete().eq("id", id);
    if (error) { toast.error("Failed to delete"); }
    else { setDashboards(d => d.filter(x => x.id !== id)); toast.success("Deleted"); }
    setDeletingId(null);
  };

  const handleTogglePublic = async (dash: SavedDashboard) => {
    const slug = dash.share_slug || Math.random().toString(36).slice(2, 10);
    const { error } = await supabase
      .from("user_dashboards")
      .update({ is_public: !dash.is_public, share_slug: slug })
      .eq("id", dash.id);
    if (!error) {
      setDashboards(d => d.map(x => x.id === dash.id ? { ...x, is_public: !dash.is_public, share_slug: slug } : x));
      toast.success(!dash.is_public ? "Dashboard is now public — link copied!" : "Dashboard set to private");
      if (!dash.is_public) {
        const url = `${window.location.origin}/share/${slug}`;
        navigator.clipboard.writeText(url).catch(() => {});
      }
    }
  };

  const copyShareLink = (slug: string, id: string) => {
    const url = `${window.location.origin}/share/${slug}`;
    navigator.clipboard.writeText(url).then(() => {
      setCopiedId(id);
      toast.success("Link copied!");
      setTimeout(() => setCopiedId(null), 2000);
    });
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    navigate("/auth");
  };

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header className="sticky top-0 z-10 border-b border-border bg-card/90 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center gap-3 px-4 py-3">
          <div className="flex items-center gap-2 cursor-pointer" onClick={() => navigate("/")}>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10">
              <BarChart3 className="h-4 w-4 text-primary" />
            </div>
            <span className="text-sm font-bold text-foreground">CSV Analytics</span>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <div className="flex items-center gap-2 rounded-full border border-border bg-muted/30 px-3 py-1.5">
              <User className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="text-xs text-muted-foreground truncate max-w-[140px]">
                {user?.user_metadata?.full_name || user?.email || "You"}
              </span>
            </div>
            <Button variant="ghost" size="sm" className="h-8 px-2 text-xs text-muted-foreground" onClick={handleSignOut}>
              <LogOut className="mr-1 h-3.5 w-3.5" />Sign out
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-8">
        {/* Page title + new button */}
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-foreground">My Dashboards</h1>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {dashboards.length} saved dashboard{dashboards.length !== 1 ? "s" : ""}
            </p>
          </div>
          <Button onClick={() => navigate("/")} className="h-9 gap-2">
            <Plus className="h-4 w-4" />New dashboard
          </Button>
        </div>

        {/* Loading */}
        {loading && (
          <div className="flex items-center gap-3 py-16 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />Loading your dashboards…
          </div>
        )}

        {/* Empty state */}
        {!loading && dashboards.length === 0 && (
          <div className="flex flex-col items-center gap-4 rounded-2xl border border-dashed border-border py-20 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-muted">
              <FileSpreadsheet className="h-7 w-7 text-muted-foreground" />
            </div>
            <div>
              <p className="font-semibold text-foreground">No dashboards yet</p>
              <p className="mt-1 text-sm text-muted-foreground">Upload a CSV to create your first dashboard</p>
            </div>
            <Button onClick={() => navigate("/")} className="mt-2 gap-2">
              <Plus className="h-4 w-4" />Upload CSV
            </Button>
          </div>
        )}

        {/* Dashboard grid */}
        {!loading && dashboards.length > 0 && (
          <div className="grid gap-3 sm:grid-cols-2">
            {dashboards.map((dash) => (
              <div key={dash.id}
                className="group relative flex flex-col gap-3 rounded-xl border border-border bg-card p-4 transition-shadow hover:shadow-md">
                {/* Public badge */}
                {dash.is_public && (
                  <Badge variant="outline" className="absolute right-3 top-3 h-5 rounded-full border-green-500/30 bg-green-500/10 px-2 text-[10px] text-green-600 dark:text-green-400">
                    Public
                  </Badge>
                )}

                {/* File info */}
                <div className="flex items-start gap-3 pr-16">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10">
                    <FileSpreadsheet className="h-5 w-5 text-primary" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-foreground">
                      {dash.file_name || "Untitled dashboard"}
                    </p>
                    <div className="mt-1 flex items-center gap-3 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {new Date(dash.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                      </span>
                      {dash.row_count > 0 && <span>{dash.row_count.toLocaleString()} rows</span>}
                      {dash.column_count > 0 && <span>{dash.column_count} cols</span>}
                    </div>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex items-center gap-2">
                  <Button size="sm" className="h-8 flex-1 text-xs"
                    onClick={() => navigate(`/dashboard/${dash.upload_id}`)}>
                    <ExternalLink className="mr-1.5 h-3.5 w-3.5" />Open
                  </Button>

                  {/* Share toggle */}
                  <Button size="sm" variant="outline" className="h-8 px-2.5 text-xs"
                    onClick={() => handleTogglePublic(dash)}
                    title={dash.is_public ? "Make private" : "Share publicly"}>
                    <Share2 className="h-3.5 w-3.5" />
                  </Button>

                  {/* Copy link (only if public) */}
                  {dash.is_public && dash.share_slug && (
                    <Button size="sm" variant="outline" className="h-8 px-2.5 text-xs"
                      onClick={() => copyShareLink(dash.share_slug!, dash.id)}
                      title="Copy share link">
                      {copiedId === dash.id
                        ? <Check className="h-3.5 w-3.5 text-green-500" />
                        : <Copy className="h-3.5 w-3.5" />}
                    </Button>
                  )}

                  {/* Delete */}
                  <Button size="sm" variant="ghost"
                    className="h-8 px-2.5 text-xs text-muted-foreground hover:text-destructive"
                    onClick={() => handleDelete(dash.id)}
                    disabled={deletingId === dash.id}>
                    {deletingId === dash.id
                      ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      : <Trash2 className="h-3.5 w-3.5" />}
                  </Button>
                </div>

                {/* Share link preview */}
                {dash.is_public && dash.share_slug && (
                  <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground font-mono truncate">
                    {window.location.origin}/share/{dash.share_slug}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
