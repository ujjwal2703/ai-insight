import { Sun, Moon, Briefcase } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTheme, type DashboardTheme } from "@/lib/themeStore";

const themes: { value: DashboardTheme; icon: typeof Sun; label: string }[] = [
  { value: "light", icon: Sun, label: "Light" },
  { value: "dark", icon: Moon, label: "Dark" },
  { value: "professional", icon: Briefcase, label: "Pro" },
];

export default function ThemeSwitcher() {
  const { theme, setTheme } = useTheme();

  return (
    <div className="flex items-center rounded-lg border border-border bg-muted/50 p-0.5">
      {themes.map(({ value, icon: Icon, label }) => (
        <Button
          key={value}
          variant="ghost"
          size="sm"
          className={`h-7 px-2 text-[11px] gap-1 rounded-md transition-all ${
            theme === value
              ? "bg-card text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
          onClick={() => setTheme(value)}
        >
          <Icon className="h-3 w-3" />
          {label}
        </Button>
      ))}
    </div>
  );
}
