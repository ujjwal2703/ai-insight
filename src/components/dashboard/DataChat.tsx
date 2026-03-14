import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { Send, Loader2, Sparkles, BarChart3, MessageSquare, Trash2, Database, Filter, Table2, Bot } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useDashboardContext } from "@/lib/dashboardStore";
import { supabase } from "@/lib/supabase";
import {
  buildDataContext,
  buildDynamicAssistantChart,
  runAnalystWorkflow,
  type AnalystResponseEnvelope,
} from "@/lib/dataChatEngine";
import ChartRenderer, { type ChartData } from "./ChartRenderer";
import type { Insight } from "@/lib/insightEngine";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  charts?: ChartData[];
  structured?: AnalystResponseEnvelope;
}

interface DataChatProps {
  insights: Insight[];
  existingCharts: ChartData[];
  initialQuery?: string | null;
  onQueryConsumed?: () => void;
}

const SUGGESTION_PROMPTS = [
  "Show revenue by region",
  "Which product category has the highest sales?",
  "Show sales trend over time",
  "Compare revenue between regions",
  "Create a pie chart of product distribution",
  "What caused the drop in revenue last month?",
];

const SUPABASE_URL = "https://evdihlebwinklohdfjpk.supabase.co";
const CHAT_URL = `${SUPABASE_URL}/functions/v1/data-chat`;
const AUTH_KEY = "sb_publishable_BvexnDcwI2PB48tKu2rq-w_E8OnmUDZ";

export default function DataChat({ insights, existingCharts, initialQuery, onQueryConsumed }: DataChatProps) {
  const { filteredDataset, rawDataset, profile, state, activeFilterCount, dispatch } = useDashboardContext();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const messagesRef = useRef<ChatMessage[]>([]);

  useEffect(() => {
    messagesRef.current = messages;
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  useEffect(() => {
    const timeout = window.setTimeout(() => inputRef.current?.focus(), 100);
    return () => window.clearTimeout(timeout);
  }, []);

  const baseDataContext = useMemo(() => buildDataContext(
    profile,
    filteredDataset,
    state.categorical,
    activeFilterCount > 0,
    rawDataset.length,
    existingCharts
  ), [profile, filteredDataset, state.categorical, activeFilterCount, rawDataset.length, existingCharts]);

  const filterEntries = useMemo(() => Object.entries(state.categorical).filter(([, values]) => values.length > 0), [state.categorical]);

  const contextCards = useMemo(() => [
    { label: "Visible rows", value: filteredDataset.length.toLocaleString(), icon: Table2, tone: "bg-sky-500/10 text-sky-600 dark:text-sky-300" },
    { label: "Dataset columns", value: String(profile?.column_count || 0), icon: Database, tone: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300" },
    { label: "Active filters", value: String(activeFilterCount), icon: Filter, tone: "bg-amber-500/10 text-amber-600 dark:text-amber-300" },
  ], [filteredDataset.length, profile?.column_count, activeFilterCount]);

  const sendMessage = useCallback(async (text: string) => {
    if (!text.trim() || isLoading || !profile) return;

    const trimmed = text.trim();
    const userMsg: ChatMessage = { role: "user", content: trimmed };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setIsLoading(true);

    const workflow = runAnalystWorkflow(
      trimmed,
      profile,
      filteredDataset,
      state.categorical,
      activeFilterCount > 0,
      rawDataset.length,
      existingCharts
    );

    if (!workflow) {
      setMessages((prev) => [...prev, { role: "assistant", content: "I could not analyze the dataset because no profile is available." }]);
      setIsLoading(false);
      return;
    }

    const charts: ChartData[] = [];
    if (workflow.response.chart_request) {
      const built = buildDynamicAssistantChart(workflow.response.chart_request, filteredDataset, profile, trimmed, workflow.response);
      if (built) {
        charts.push(built);
        dispatch({ type: "ADD_ASSISTANT_CHART", chart: built });
      }
    }

    setMessages((prev) => [...prev, {
      role: "assistant",
      content: workflow.response.explanation,
      charts,
      structured: workflow.response,
    }]);

    try {
      const history = [...messagesRef.current, userMsg].slice(-8).map((message) => ({ role: message.role, content: message.content }));
      let response: Response;
      try {
        response = await fetch(CHAT_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${AUTH_KEY}`,
            apikey: AUTH_KEY,
          },
          body: JSON.stringify({ messages: history, dataContext: workflow.prompt, structuredResponse: workflow.response }),
        });
      } catch {
        const fallback = await supabase.functions.invoke("data-chat", { body: { messages: history, dataContext: workflow.prompt, structuredResponse: workflow.response } });
        if (!fallback.error && fallback.data?.answer) {
          setMessages((prev) => {
            const next = [...prev];
            const lastIndex = next.length - 1;
            if (next[lastIndex]?.role === "assistant") {
              next[lastIndex] = { ...next[lastIndex], content: fallback.data.answer, structured: workflow.response, charts };
            }
            return next;
          });
        }
        setIsLoading(false);
        return;
      }

      if (response.ok) {
        const json = await response.json().catch(() => null);
        if (json?.answer) {
          setMessages((prev) => {
            const next = [...prev];
            const lastIndex = next.length - 1;
            if (next[lastIndex]?.role === "assistant") {
              next[lastIndex] = { ...next[lastIndex], content: json.answer, structured: workflow.response, charts };
            }
            return next;
          });
        }
      }
    } catch {
      // Keep the grounded local response if LLM refinement fails.
    } finally {
      setIsLoading(false);
    }
  }, [isLoading, profile, filteredDataset, state.categorical, activeFilterCount, rawDataset.length, existingCharts, dispatch]);

  useEffect(() => {
    if (initialQuery && !isLoading) {
      sendMessage(initialQuery);
      onQueryConsumed?.();
    }
  }, [initialQuery, isLoading, sendMessage, onQueryConsumed]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    sendMessage(input);
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendMessage(input);
    }
  };

  return (
    <div className="grid h-full min-h-0 gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
      <Card className="flex min-h-0 flex-col overflow-hidden border-border/60 bg-card shadow-sm">
        <CardHeader className="border-b border-border/60 bg-[radial-gradient(circle_at_top_left,hsl(var(--primary)/0.16),transparent_40%),linear-gradient(180deg,hsl(var(--card)),color-mix(in_srgb,hsl(var(--card))_90%,hsl(var(--primary))_10%))] px-5 py-4 md:px-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-background/70 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-primary">
                <Sparkles className="h-3.5 w-3.5" />
                AI Assistant
              </div>
              <div>
                <CardTitle className="text-xl font-semibold tracking-tight text-card-foreground">Ask grounded questions about your data</CardTitle>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">The assistant uses the visible dataset, schema, summary stats, correlations, KPIs, and existing charts to answer questions and generate charts.</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {contextCards.map((card) => {
                const Icon = card.icon;
                return (
                  <div key={card.label} className="rounded-2xl border border-border/60 bg-background/80 px-3 py-2 shadow-sm">
                    <div className="flex items-center gap-2">
                      <div className={`flex h-8 w-8 items-center justify-center rounded-xl ${card.tone}`}><Icon className="h-4 w-4" /></div>
                      <div>
                        <div className="text-[11px] font-medium text-muted-foreground">{card.label}</div>
                        <div className="text-sm font-semibold text-foreground">{card.value}</div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </CardHeader>

        <ScrollArea className="flex-1 bg-[linear-gradient(180deg,transparent,rgba(0,0,0,0.015))] px-4 py-5 md:px-6" ref={scrollRef as React.RefObject<HTMLDivElement>}>
          {messages.length === 0 ? (
            <div className="mx-auto flex max-w-4xl flex-col items-center justify-center py-10">
              <div className="flex h-20 w-20 items-center justify-center rounded-[28px] bg-primary/10 text-primary"><MessageSquare className="h-9 w-9" /></div>
              <div className="mt-5 max-w-2xl text-center">
                <p className="text-xl font-semibold text-foreground">Start a conversation with your dataset</p>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">Ask about trends, comparisons, anomalies, and custom charts. Responses are structured so the UI can render tables and visualizations automatically.</p>
              </div>
              <div className="mt-6 grid w-full max-w-3xl gap-3 md:grid-cols-2 xl:grid-cols-3">
                {SUGGESTION_PROMPTS.map((prompt) => (
                  <button key={prompt} type="button" onClick={() => sendMessage(prompt)} className="rounded-2xl border border-border/60 bg-card p-4 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-md">
                    <div className="text-sm font-medium text-foreground">{prompt}</div>
                    <div className="mt-2 text-xs leading-relaxed text-muted-foreground">Run a grounded dataset-aware analysis.</div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto flex max-w-4xl flex-col gap-4">
              {messages.map((message, index) => (
                <div key={index} className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}>
                  <div className={`w-full max-w-[92%] md:max-w-[82%] ${message.role === "user" ? "items-end" : "items-start"}`}>
                    <div className="mb-1 px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{message.role === "user" ? "You" : "AI Analyst"}</div>
                    <div className={`rounded-[24px] px-5 py-4 text-sm shadow-sm ${message.role === "user" ? "bg-primary text-primary-foreground" : "border border-border/60 bg-muted/35 text-foreground"}`}>
                      {message.role === "assistant" && message.structured ? (
                        <div className="space-y-4">
                          <p className="leading-relaxed">{message.content}</p>

                          <div className="flex flex-wrap gap-2">
                            <Badge variant="outline" className="border-primary/20 bg-primary/5 text-[10px] text-primary">confidence {(message.structured.confidence_score * 100).toFixed(0)}%</Badge>
                            <Badge variant="outline" className="text-[10px]">intent {message.structured.query_used.intent}</Badge>
                            <Badge variant="outline" className="text-[10px]">aggregation {message.structured.query_used.aggregation}</Badge>
                            {message.structured.query_used.chart_type_selected && <Badge variant="outline" className="text-[10px]">chart {message.structured.query_used.chart_type_selected}</Badge>}
                            {message.structured.query_used.intents.slice(1, 3).map((intent) => <Badge key={intent} variant="outline" className="text-[10px]">also {intent}</Badge>)}
                          </div>

                          {message.structured.query_used.validated_columns.length > 0 && (
                            <div>
                              <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Query used</div>
                              <div className="flex flex-wrap gap-2">
                                {message.structured.query_used.validated_columns.map((column) => (
                                  <Badge key={column} variant="outline" className="rounded-full border-primary/20 bg-background/80 px-2.5 py-1 text-[11px] text-primary">{column}</Badge>
                                ))}
                              </div>
                            </div>
                          )}

                          {message.structured.result_table.length > 0 && (
                            <div className="overflow-hidden rounded-2xl border border-border/60 bg-background/95">
                              <div className="border-b border-border/60 px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Result table</div>
                              <div className="overflow-x-auto">
                                <table className="w-full text-left text-xs">
                                  <thead>
                                    <tr className="border-b border-border/50 bg-muted/30">
                                      {Object.keys(message.structured.result_table[0]).map((key) => <th key={key} className="px-4 py-2 font-medium text-foreground">{key}</th>)}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {message.structured.result_table.slice(0, 8).map((row, rowIndex) => (
                                      <tr key={rowIndex} className="border-b border-border/30 last:border-0">
                                        {Object.entries(row).map(([key, value]) => <td key={key} className="px-4 py-2 text-muted-foreground">{String(value)}</td>)}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          )}

                          {message.structured.warnings.length > 0 && (
                            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-xs text-amber-700 dark:text-amber-300">{message.structured.warnings.join(" ")}</div>
                          )}

                          {message.charts && message.charts.length > 0 && (
                            <div className="space-y-3">
                              {message.charts.map((chart, chartIndex) => (
                                <div key={chartIndex} className="overflow-hidden rounded-2xl border border-border/60 bg-background/95 p-4">
                                  <div className="mb-3 flex items-center gap-2 text-xs font-medium text-foreground"><BarChart3 className="h-3.5 w-3.5 text-primary" />{chart.title}</div>
                                  <ChartRenderer chart={chart} height={220} />
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ) : (
                        <p className="leading-relaxed">{message.content}</p>
                      )}
                    </div>
                  </div>
                </div>
              ))}
              {isLoading && messages[messages.length - 1]?.role === "user" && (
                <div className="flex justify-start">
                  <div className="w-full max-w-[92%] md:max-w-[82%]">
                    <div className="mb-1 px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">AI Analyst</div>
                    <div className="rounded-[24px] border border-border/60 bg-muted/35 px-5 py-4 shadow-sm">
                      <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin text-primary" />Analyzing your data and preparing a grounded response...</div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </ScrollArea>

        <form onSubmit={handleSubmit} className="border-t border-border/60 bg-background/90 px-4 py-4 md:px-6">
          <div className="mx-auto flex max-w-4xl gap-3">
            <Textarea ref={inputRef} value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={handleKeyDown} placeholder="Ask a question about this dataset or request a chart..." className="min-h-[64px] max-h-[140px] resize-none rounded-2xl border-border/70 bg-background/95 px-4 py-3 text-sm" disabled={isLoading} rows={2} />
            <div className="flex flex-col gap-2">
              <Button type="submit" size="icon" className="h-12 w-12 rounded-2xl" disabled={isLoading || !input.trim()}><Send className="h-4 w-4" /></Button>
              {messages.length > 0 && <Button type="button" variant="outline" size="icon" className="h-12 w-12 rounded-2xl" onClick={() => setMessages([])} aria-label="Clear chat"><Trash2 className="h-4 w-4" /></Button>}
            </div>
          </div>
        </form>
      </Card>

      <div className="space-y-4 xl:sticky xl:top-4 xl:h-fit">
        <Card className="border-border/60 bg-card shadow-sm">
          <CardHeader className="pb-3"><CardTitle className="text-sm font-semibold text-card-foreground">Current context</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="rounded-2xl border border-border/60 bg-muted/25 p-3">
              <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Dataset summary</div>
              <div className="mt-2 grid gap-2 text-sm text-foreground">
                <div className="flex items-center justify-between"><span>Rows in view</span><span className="font-semibold">{filteredDataset.length.toLocaleString()}</span></div>
                <div className="flex items-center justify-between"><span>Total rows</span><span className="font-semibold">{rawDataset.length.toLocaleString()}</span></div>
                <div className="flex items-center justify-between"><span>Columns</span><span className="font-semibold">{profile?.column_count || 0}</span></div>
                <div className="flex items-center justify-between"><span>Known charts</span><span className="font-semibold">{existingCharts.length}</span></div>
              </div>
            </div>

            <div className="rounded-2xl border border-border/60 bg-muted/25 p-3">
              <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Active filters</div>
              {filterEntries.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {filterEntries.map(([column, values]) => <Badge key={column} variant="outline" className="rounded-full border-primary/20 bg-background/80 px-2.5 py-1 text-[11px] text-primary">{column}: {values.slice(0, 2).join(", ")}{values.length > 2 ? "..." : ""}</Badge>)}
                </div>
              ) : (
                <p className="mt-2 text-xs text-muted-foreground">No filters are active. Responses use the full visible dataset.</p>
              )}
            </div>

            <div className="rounded-2xl border border-border/60 bg-muted/25 p-3">
              <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Prompt context</div>
              <p className="mt-2 line-clamp-6 text-xs leading-relaxed text-muted-foreground">{baseDataContext}</p>
            </div>
          </CardContent>
        </Card>

        <Card className="border-border/60 bg-card shadow-sm">
          <CardHeader className="pb-3"><CardTitle className="text-sm font-semibold text-card-foreground">Recent insight context</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {insights.slice(0, 3).map((insight, index) => (
              <div key={index} className="rounded-2xl border border-border/60 bg-muted/20 p-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-foreground"><Bot className="h-3.5 w-3.5 text-primary" />{insight.headline}</div>
                <div className="mt-1 text-xs leading-relaxed text-muted-foreground">{insight.explanation || insight.message}</div>
              </div>
            ))}
            {insights.length === 0 && <p className="text-xs text-muted-foreground">No dashboard insights available yet.</p>}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

