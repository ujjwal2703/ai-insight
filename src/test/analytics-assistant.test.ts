import { describe, expect, it } from "vitest";
import { profileDataset } from "@/lib/dataset-profiler";
import { runAnalystWorkflow } from "@/lib/dataChatEngine";

function buildDataset(headers: string[], rows: string[][]): Record<string, string>[] {
  return rows.map((row) => Object.fromEntries(headers.map((header, index) => [header, row[index] ?? ""])));
}

describe("schema-aware analytics assistant", () => {
  it("builds a semantic schema map for non-sales datasets", () => {
    const headers = ["Department", "Employee", "Salary", "Performance Score", "Hours Worked", "Review Date"];
    const rows = [
      ["Support", "Asha", "72000", "82", "168", "2025-01-31"],
      ["Support", "Ravi", "69000", "77", "174", "2025-02-28"],
      ["Engineering", "Maya", "118000", "91", "182", "2025-01-31"],
      ["Engineering", "Neel", "115000", "89", "180", "2025-02-28"],
      ["HR", "Priya", "65000", "86", "160", "2025-01-31"],
    ];

    const profile = profileDataset(headers, rows);

    expect(profile.semantic_schema.dimension_roles.department).toContain("Department");
    expect(profile.semantic_schema.measure_roles.salary).toContain("Salary");
    expect(profile.semantic_schema.measure_roles.performance_score).toContain("Performance Score");
    expect(profile.semantic_schema.measure_roles.hours_worked).toContain("Hours Worked");
    expect(profile.semantic_schema.time_columns).toContain("Review Date");
    expect(profile.semantic_schema.driver_metrics).toContain("Hours Worked");
  });

  it("detects multi-intent profitability analysis and plans grouped comparisons", () => {
    const headers = ["Department", "Revenue", "Profit", "Cost", "Discount"];
    const rows = [
      ["North", "1500", "320", "1180", "5"],
      ["South", "1800", "60", "1740", "22"],
      ["East", "900", "210", "690", "4"],
      ["West", "1700", "-40", "1740", "28"],
      ["Central", "1400", "300", "1100", "6"],
    ];
    const profile = profileDataset(headers, rows);
    const dataset = buildDataset(headers, rows);

    const workflow = runAnalystWorkflow(
      "Which departments generate high revenue but low profit?",
      profile,
      dataset,
      {},
      false,
      dataset.length,
      []
    );

    expect(workflow).not.toBeNull();
    expect(workflow?.response.query_used.intents).toContain("profitability_analysis");
    expect(workflow?.response.query_used.intents).toContain("comparison_analysis");
    expect(workflow?.response.query_used.intents).toContain("root_cause_analysis");
    expect(workflow?.response.query_used.metric_column).toBe("Revenue");
    expect(workflow?.response.query_used.secondary_metric_column).toBe("Profit");
    expect(workflow?.response.query_used.comparison_column).toBe("Department");
    expect(workflow?.response.chart_request?.chart_type).toBe("grouped_bar");
    expect(workflow?.response.insights.length).toBeGreaterThan(0);
  });

  it("switches to histogram planning for generic numeric distribution questions", () => {
    const headers = ["Department", "Salary", "Performance Score"];
    const rows = [
      ["Support", "52000", "73"],
      ["Support", "54000", "75"],
      ["Engineering", "118000", "92"],
      ["Engineering", "121000", "90"],
      ["HR", "68000", "85"],
      ["Finance", "88000", "87"],
      ["Operations", "76000", "78"],
      ["Sales", "97000", "81"],
    ];
    const profile = profileDataset(headers, rows);
    const dataset = buildDataset(headers, rows);

    const workflow = runAnalystWorkflow(
      "Show the distribution of salary",
      profile,
      dataset,
      {},
      false,
      dataset.length,
      []
    );

    expect(workflow).not.toBeNull();
    expect(workflow?.response.query_used.intent).toBe("distribution_analysis");
    expect(workflow?.response.chart_request?.chart_type).toBe("histogram");
    expect(workflow?.response.result_table.length).toBeGreaterThan(0);
  });

  it("prefers category-level grouping over high-cardinality product names", () => {
    const headers = ["Category", "Product Name", "Region", "Revenue", "Profit", "Discount"];
    const categories = ["Furniture", "Technology", "Office Supplies", "Services"];
    const regions = ["North", "South", "East", "West"];
    const rows = Array.from({ length: 160 }, (_, index) => {
      const category = categories[index % categories.length];
      const region = regions[index % regions.length];
      const revenueBase = category === "Furniture" ? 1280 : category === "Technology" ? 1225 : category === "Services" ? 980 : 860;
      const profitBase = category === "Furniture" ? 48 : category === "Technology" ? 255 : category === "Services" ? 170 : 135;
      const discountBase = category === "Furniture" ? 28 : category === "Technology" ? 6 : category === "Services" ? 9 : 11;
      return [
        category,
        `Product ${index + 1}`,
        region,
        String(revenueBase + (index % 9) * 12),
        String(profitBase + (index % 5) * 4),
        String(discountBase + (index % 3)),
      ];
    });

    const profile = profileDataset(headers, rows);
    const dataset = buildDataset(headers, rows);
    const workflow = runAnalystWorkflow(
      "Which categories generate high revenue but low profit?",
      profile,
      dataset,
      {},
      false,
      dataset.length,
      []
    );

    expect(workflow).not.toBeNull();
    expect(profile.semantic_schema.high_cardinality_dimensions).toContain("Product Name");
    expect(profile.semantic_schema.preferred_group_dimensions[0]).toBe("Category");
    expect(workflow?.response.query_used.comparison_column).toBe("Category");
    expect(workflow?.response.query_used.comparison_column).not.toBe("Product Name");
    expect(workflow?.response.chart_request?.x_axis).toBe("Category");
    expect(workflow?.response.query_used.driver_columns).toContain("Discount");
  });

  it("avoids employee-level grouping for broad performance analysis", () => {
    const headers = ["Department", "Employee Name", "Performance Score", "Hours Worked", "Salary"];
    const departments = ["Support", "Engineering", "HR", "Finance"];
    const rows = Array.from({ length: 160 }, (_, index) => {
      const department = departments[index % departments.length];
      const performanceBase = department === "Support" ? 68 : department === "Engineering" ? 91 : department === "HR" ? 84 : 82;
      const hoursBase = department === "Support" ? 188 : department === "Engineering" ? 174 : department === "HR" ? 168 : 171;
      const salaryBase = department === "Support" ? 62000 : department === "Engineering" ? 114000 : department === "HR" ? 72000 : 87000;
      return [
        department,
        `${department} Employee ${index + 1}`,
        String(performanceBase + (index % 4)),
        String(hoursBase + (index % 5)),
        String(salaryBase + (index % 6) * 900),
      ];
    });

    const profile = profileDataset(headers, rows);
    const dataset = buildDataset(headers, rows);
    const workflow = runAnalystWorkflow(
      "Which areas have low performance scores and why?",
      profile,
      dataset,
      {},
      false,
      dataset.length,
      []
    );

    expect(workflow).not.toBeNull();
    expect(profile.semantic_schema.high_cardinality_dimensions).toContain("Employee Name");
    expect(profile.semantic_schema.preferred_group_dimensions).toContain("Department");
    expect(workflow?.response.query_used.intents).toContain("root_cause_analysis");
    expect(workflow?.response.query_used.comparison_column).toBe("Department");
    expect(workflow?.response.query_used.comparison_column).not.toBe("Employee Name");
    expect(["Salary", "Hours Worked"]).toContain(workflow?.response.query_used.secondary_metric_column ?? "");
    expect(workflow?.response.chart_request?.x_axis).toBe("Department");
    expect(workflow?.response.query_used.driver_columns.some((column) => ["Salary", "Hours Worked"].includes(column))).toBe(true);
    expect(workflow?.response.insights.some((item) => item.pattern_type === "root_cause_driver")).toBe(true);
  });
});

