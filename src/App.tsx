import { lazy, Suspense } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";

const Index          = lazy(() => import("./pages/Index"));
const Dashboard      = lazy(() => import("./pages/Dashboard"));
const Auth           = lazy(() => import("./pages/Auth"));
const MyDashboards   = lazy(() => import("./pages/MyDashboards"));
const SharedDashboard = lazy(() => import("./pages/SharedDashboard"));
const NotFound       = lazy(() => import("./pages/NotFound"));

const queryClient = new QueryClient();

function RouteFallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">
      Loading...
    </div>
  );
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/"                        element={<Index />} />
            <Route path="/dashboard/:upload_id"    element={<Dashboard />} />
            <Route path="/auth"                    element={<Auth />} />
            <Route path="/dashboards"              element={<MyDashboards />} />
            <Route path="/share/:slug"             element={<SharedDashboard />} />
            <Route path="*"                        element={<NotFound />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
