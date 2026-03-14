import { createContext, useContext, useState, useEffect, type ReactNode } from "react";

export type DashboardTheme = "light" | "dark" | "professional";

interface ThemeContextType {
  theme: DashboardTheme;
  setTheme: (t: DashboardTheme) => void;
}

const ThemeContext = createContext<ThemeContextType>({ theme: "light", setTheme: () => {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<DashboardTheme>(() => {
    return (localStorage.getItem("dashboard-theme") as DashboardTheme) || "light";
  });

  useEffect(() => {
    localStorage.setItem("dashboard-theme", theme);
    const root = document.documentElement;
    root.classList.remove("light", "dark", "professional");
    if (theme === "dark") {
      root.classList.add("dark");
    } else if (theme === "professional") {
      root.classList.add("professional");
    }
  }, [theme]);

  return (
    <ThemeContext.Provider value={{ theme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export const useTheme = () => useContext(ThemeContext);
