import { useState, useMemo } from "react";
import { Filter, X, Calendar as CalendarIcon, ChevronDown } from "lucide-react";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { useDashboardContext } from "@/lib/dashboardStore";
import type { DatasetProfile } from "@/lib/dataset-profiler";

interface FilterBarProps {
  profile: DatasetProfile;
}

const FilterBar = ({ profile }: FilterBarProps) => {
  const { state, dispatch, activeFilterCount, rawDataset } = useDashboardContext();

  const filterableColumns = useMemo(() => {
    const cols: { name: string; type: "categorical" | "date"; values?: string[] }[] = [];

    for (const col of profile.categorical_columns) {
      const stats = profile.column_stats[col];
      if (!stats || stats.unique_values < 2 || stats.unique_values > 30) continue;
      const uniqueVals = [...new Set(rawDataset.map(r => String(r[col] ?? "")).filter(v => v !== ""))];
      uniqueVals.sort();
      cols.push({ name: col, type: "categorical", values: uniqueVals.slice(0, 30) });
    }

    for (const col of profile.date_columns) {
      cols.push({ name: col, type: "date" });
    }

    return cols;
  }, [profile, rawDataset]);

  if (filterableColumns.length === 0) return null;

  return (
    <div className="flex items-center gap-2 flex-wrap rounded-lg border border-border bg-card px-3 py-2">
      <div className="flex items-center gap-1.5 text-muted-foreground mr-1">
        <Filter className="h-3.5 w-3.5" />
        <span className="text-xs font-medium">Filters</span>
        {activeFilterCount > 0 && (
          <Badge className="h-4 min-w-[16px] p-0 flex items-center justify-center text-[9px] bg-primary text-primary-foreground rounded-full">
            {activeFilterCount}
          </Badge>
        )}
      </div>

      {filterableColumns.map(col =>
        col.type === "categorical" ? (
          <CategoricalFilter
            key={col.name}
            column={col.name}
            values={col.values || []}
            selected={state.categorical[col.name] || []}
            onSelect={values => dispatch({ type: "SET_FILTER", column: col.name, values })}
          />
        ) : (
          <DateRangeFilter
            key={col.name}
            column={col.name}
            dateRange={state.dateRange?.column === col.name ? state.dateRange : null}
            onSelect={(start, end) => dispatch({ type: "SET_DATE_RANGE", column: col.name, start, end })}
            onClear={() => dispatch({ type: "CLEAR_DATE_RANGE" })}
          />
        )
      )}

      {state.crossFilter && (
        <Badge
          variant="secondary"
          className="gap-1 text-xs h-7 px-2 bg-primary/10 text-primary border border-primary/20"
        >
          {state.crossFilter.column}: {state.crossFilter.value}
          <button
            onClick={() =>
              dispatch({
                type: "TOGGLE_CROSS_FILTER",
                column: state.crossFilter!.column,
                value: state.crossFilter!.value,
              })
            }
            className="ml-0.5 hover:text-destructive"
          >
            <X className="h-3 w-3" />
          </button>
        </Badge>
      )}

      {activeFilterCount > 0 && (
        <Button
          variant="ghost"
          size="sm"
          className="h-7 text-xs text-muted-foreground hover:text-destructive ml-auto"
          onClick={() => dispatch({ type: "CLEAR_ALL_FILTERS" })}
        >
          <X className="h-3 w-3 mr-1" />
          Clear all
        </Button>
      )}
    </div>
  );
};

/* ── Categorical Multi-Select Filter ── */

function CategoricalFilter({
  column,
  values,
  selected,
  onSelect,
}: {
  column: string;
  values: string[];
  selected: string[];
  onSelect: (values: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const hasSelection = selected.length > 0;

  const toggle = (value: string) => {
    if (selected.includes(value)) {
      onSelect(selected.filter(v => v !== value));
    } else {
      onSelect([...selected, value]);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={cn(
            "h-7 text-xs gap-1 border-border",
            hasSelection && "border-primary/40 bg-primary/5 text-primary"
          )}
        >
          {column}
          {hasSelection && (
            <Badge className="h-4 min-w-[16px] p-0 flex items-center justify-center text-[9px] bg-primary text-primary-foreground rounded-full">
              {selected.length}
            </Badge>
          )}
          <ChevronDown className="h-3 w-3 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-52 p-2" align="start">
        <div className="max-h-52 overflow-y-auto space-y-0.5">
          {values.map(val => (
            <label
              key={val}
              className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-muted cursor-pointer text-xs"
            >
              <Checkbox
                checked={selected.includes(val)}
                onCheckedChange={() => toggle(val)}
                className="h-3.5 w-3.5"
              />
              <span className="truncate">{val}</span>
            </label>
          ))}
        </div>
        {hasSelection && (
          <Button
            variant="ghost"
            size="sm"
            className="w-full h-6 text-[10px] mt-1 text-muted-foreground"
            onClick={() => onSelect([])}
          >
            Clear selection
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}

/* ── Date Range Filter ── */

function DateRangeFilter({
  column,
  dateRange,
  onSelect,
  onClear,
}: {
  column: string;
  dateRange: { start: Date; end: Date } | null;
  onSelect: (start: Date, end: Date) => void;
  onClear: () => void;
}) {
  const [startDate, setStartDate] = useState<Date | undefined>(dateRange?.start);
  const [endDate, setEndDate] = useState<Date | undefined>(dateRange?.end);
  const [open, setOpen] = useState(false);
  const hasRange = !!dateRange;

  const apply = () => {
    if (startDate && endDate) {
      onSelect(startDate, endDate);
      setOpen(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={cn(
            "h-7 text-xs gap-1 border-border",
            hasRange && "border-primary/40 bg-primary/5 text-primary"
          )}
        >
          <CalendarIcon className="h-3 w-3" />
          {hasRange
            ? `${format(dateRange.start, "MMM d, yy")} – ${format(dateRange.end, "MMM d, yy")}`
            : column}
          {hasRange && (
            <button
              onClick={e => {
                e.stopPropagation();
                onClear();
              }}
              className="ml-0.5 hover:text-destructive"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-3" align="start">
        <div className="flex gap-4">
          <div className="space-y-1">
            <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider">
              Start Date
            </p>
            <Calendar
              mode="single"
              selected={startDate}
              onSelect={setStartDate}
              className={cn("p-2 pointer-events-auto")}
            />
          </div>
          <div className="space-y-1">
            <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider">
              End Date
            </p>
            <Calendar
              mode="single"
              selected={endDate}
              onSelect={setEndDate}
              className={cn("p-2 pointer-events-auto")}
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-2 pt-2 border-t border-border">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs"
            onClick={() => setOpen(false)}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            className="h-7 text-xs"
            onClick={apply}
            disabled={!startDate || !endDate}
          >
            Apply
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export default FilterBar;
