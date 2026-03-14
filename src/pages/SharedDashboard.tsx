import { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { Loader2, AlertCircle, BarChart3, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";

export default function SharedDashboard() {
  const { slug } = useParams<{ slug: string }>();
  const navigate  = useNavigate();
  const [status, setStatus] = useState<"loading" | "found" | "private" | "notfound">("loading");

  useEffect(() => {
    if (!slug) { setStatus("notfound"); return; }
    supabase
      .from("user_dashboards")
      .select("upload_id, is_public")
      .eq("share_slug", slug)
      .maybeSingle()
      .then(({ data }) => {
        if (!data) { setStatus("notfound"); return; }
        if (!data.is_public) { setStatus("private"); return; }
        setStatus("found");
        navigate(`/dashboard/${data.upload_id}?shared=1`);
      });
  }, [slug]);

  if (status === "loading") return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <Loader2 className="h-8 w-8 animate-spin text-primary" />
    </div>
  );

  if (status === "private") return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background text-center px-4">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-muted">
        <Lock className="h-7 w-7 text-muted-foreground" />
      </div>
      <h2 className="text-lg font-semibold text-foreground">This dashboard is private</h2>
      <p className="text-sm text-muted-foreground">The owner has not made this dashboard public.</p>
      <Button variant="outline" onClick={() => navigate("/")}>Go home</Button>
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background text-center px-4">
      <AlertCircle className="h-10 w-10 text-muted-foreground opacity-30" />
      <p className="text-sm text-muted-foreground">Dashboard not found.</p>
      <Button variant="outline" onClick={() => navigate("/")}>Go home</Button>
    </div>
  );
}
