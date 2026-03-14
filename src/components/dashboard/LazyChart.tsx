/**
 * Lazy Chart Wrapper
 *
 * Uses IntersectionObserver to defer chart rendering until
 * the chart card scrolls into view. Shows a placeholder skeleton.
 */

import { useState, useRef, useEffect, type ReactNode } from "react";

interface LazyChartProps {
  children: ReactNode;
  height: number;
  /** Root margin for preloading before fully in view */
  rootMargin?: string;
}

const LazyChart = ({ children, height, rootMargin = "200px" }: LazyChartProps) => {
  const [isVisible, setIsVisible] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [rootMargin]);

  return (
    <div ref={ref} style={{ minHeight: height }}>
      {isVisible ? (
        children
      ) : (
        <div
          className="w-full rounded-lg bg-muted/30 animate-pulse flex items-center justify-center"
          style={{ height }}
        >
          <div className="flex flex-col items-center gap-2">
            <div className="h-3 w-24 rounded bg-muted/50" />
            <div className="h-2 w-16 rounded bg-muted/30" />
          </div>
        </div>
      )}
    </div>
  );
};

export default LazyChart;
