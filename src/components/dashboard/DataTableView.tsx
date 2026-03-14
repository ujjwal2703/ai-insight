import { useState, useMemo, memo } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ChevronLeft, ChevronRight, Search, TableIcon, Columns3 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

interface DataTableViewProps {
  data: Record<string, any>[];
  columns: string[];
}

const PAGE_SIZE = 25;

const DataTableView = memo(({ data, columns }: DataTableViewProps) => {
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState("");
  const [columnSearch, setColumnSearch] = useState("");

  const displayCols = useMemo(() => {
    const q = columnSearch.trim().toLowerCase();
    const matched = q
      ? columns.filter((column) => column.toLowerCase().includes(q))
      : columns;
    return matched.slice(0, 12);
  }, [columns, columnSearch]);

  const filtered = useMemo(() => {
    if (!search.trim()) return data;
    const q = search.toLowerCase();
    return data.filter((row) =>
      displayCols.some((column) => String(row[column] ?? "").toLowerCase().includes(q))
    );
  }, [data, search, displayCols]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageData = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  return (
    <Card className="overflow-hidden border-border/60 bg-card shadow-sm">
      <CardHeader className="border-b border-border/60 bg-[linear-gradient(180deg,hsl(var(--card)),color-mix(in_srgb,hsl(var(--muted))_42%,transparent))] pb-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <TableIcon className="h-4 w-4" />
              </div>
              <div>
                <CardTitle className="text-base font-semibold text-card-foreground">Data Explorer</CardTitle>
                <p className="text-xs text-muted-foreground">Readable table view with sticky headers and column filtering</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Badge variant="outline" className="h-7 rounded-full border-primary/20 bg-background/70 px-3 text-[11px] text-primary">
                {filtered.length.toLocaleString()} visible rows
              </Badge>
              <Badge variant="outline" className="h-7 rounded-full border-border/70 bg-background/70 px-3 text-[11px] text-muted-foreground">
                {displayCols.length} columns shown
              </Badge>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2 lg:w-[460px]">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search table rows"
                placeholder="Search visible values"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
                className="h-10 rounded-xl border-border/70 bg-background/80 pl-9 text-sm"
              />
            </div>
            <div className="relative">
              <Columns3 className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search table columns"
                placeholder="Search column names"
                value={columnSearch}
                onChange={(e) => {
                  setColumnSearch(e.target.value);
                  setPage(0);
                }}
                className="h-10 rounded-xl border-border/70 bg-background/80 pl-9 text-sm"
              />
            </div>
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-0">
        <div className="max-h-[560px] overflow-auto">
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/85">
              <TableRow className="border-b border-border/70 hover:bg-transparent">
                {displayCols.map((column) => (
                  <TableHead
                    key={column}
                    className="whitespace-nowrap px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground"
                  >
                    {column}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageData.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={Math.max(displayCols.length, 1)} className="px-4 py-10 text-center text-sm text-muted-foreground">
                    No rows match the current search.
                  </TableCell>
                </TableRow>
              ) : (
                pageData.map((row, rowIndex) => (
                  <TableRow key={rowIndex} className="border-b border-border/40 odd:bg-muted/[0.18] hover:bg-muted/45">
                    {displayCols.map((column) => (
                      <TableCell key={column} className="max-w-[240px] px-4 py-3 align-top text-sm text-foreground">
                        <div className="truncate" title={row[column] != null ? String(row[column]) : "--"}>
                          {row[column] != null ? String(row[column]) : "--"}
                        </div>
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        <div className="flex flex-col gap-3 border-t border-border/60 bg-muted/20 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-xs text-muted-foreground">
            Showing rows {(safePage * PAGE_SIZE + 1).toLocaleString()}-{Math.min((safePage + 1) * PAGE_SIZE, filtered.length).toLocaleString()} of {filtered.length.toLocaleString()}
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="h-8 rounded-full px-3 text-xs"
              disabled={safePage === 0}
              onClick={() => setPage((prev) => Math.max(prev - 1, 0))}
            >
              <ChevronLeft className="mr-1 h-3.5 w-3.5" />
              Previous
            </Button>
            <Badge variant="secondary" className="h-8 rounded-full px-3 text-[11px] font-medium text-muted-foreground">
              Page {safePage + 1} of {totalPages}
            </Badge>
            <Button
              variant="outline"
              size="sm"
              className="h-8 rounded-full px-3 text-xs"
              disabled={safePage >= totalPages - 1}
              onClick={() => setPage((prev) => Math.min(prev + 1, totalPages - 1))}
            >
              Next
              <ChevronRight className="ml-1 h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
});

DataTableView.displayName = "DataTableView";
export default DataTableView;
