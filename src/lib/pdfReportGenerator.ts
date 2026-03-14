import jsPDF from "jspdf";
import html2canvas from "html2canvas";
import type { AnalyticalReport, AnalyticalReportSection, ReportHighlight, ReportStatistic } from "@/lib/reportGenerator";

type RGB = [number, number, number];

const PAGE_W = 210;
const PAGE_H = 297;
const MARGIN = 16;
const CONTENT_W = PAGE_W - MARGIN * 2;
const DARK: RGB = [15, 23, 42];
const GRAY: RGB = [100, 116, 139];
const LIGHT: RGB = [226, 232, 240];
const PRIMARY: RGB = [37, 99, 235];
const WHITE: RGB = [255, 255, 255];

function addPage(doc: jsPDF): number {
  doc.addPage();
  return MARGIN;
}

function checkPageBreak(doc: jsPDF, y: number, needed: number): number {
  if (y + needed > PAGE_H - MARGIN) {
    return addPage(doc);
  }
  return y;
}

function safeText(value: unknown): string {
  return String(value ?? "").trim();
}

function sectionTitle(doc: jsPDF, y: number, title: string): number {
  y = checkPageBreak(doc, y, 16);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(...DARK);
  doc.text(title, MARGIN, y);
  doc.setDrawColor(...PRIMARY);
  doc.setLineWidth(0.4);
  doc.line(MARGIN, y + 3, PAGE_W - MARGIN, y + 3);
  return y + 10;
}

async function captureChartImagesByTitle(chartTitles: string[]): Promise<Record<string, string>> {
  const images: Record<string, string> = {};
  const uniqueTitles = Array.from(new Set(chartTitles.filter(Boolean)));

  for (const title of uniqueTitles) {
    const nodes = Array.from(document.querySelectorAll("[data-chart-title]")) as HTMLElement[];
    const match = nodes.find((node) => safeText(node.getAttribute("data-chart-title")).toLowerCase() === title.toLowerCase());
    if (!match) continue;

    try {
      const canvas = await html2canvas(match, {
        backgroundColor: "#ffffff",
        scale: 2,
        logging: false,
        useCORS: true,
      });
      images[title] = canvas.toDataURL("image/png");
    } catch (error) {
      console.warn("[PDF] Failed to capture chart", title, error);
    }
  }

  return images;
}

function renderParagraph(doc: jsPDF, y: number, text: string, fontSize = 9, color: RGB = DARK): number {
  doc.setFont("helvetica", "normal");
  doc.setFontSize(fontSize);
  doc.setTextColor(...color);
  const wrapped = doc.splitTextToSize(text, CONTENT_W);
  doc.text(wrapped, MARGIN, y);
  return y + wrapped.length * (fontSize * 0.48 + 0.9);
}

function renderStatisticGrid(doc: jsPDF, y: number, stats: ReportStatistic[]): number {
  if (stats.length === 0) return y;
  const columns = Math.min(2, stats.length);
  const cardW = (CONTENT_W - (columns - 1) * 4) / columns;
  const cardH = 18;

  stats.forEach((stat, index) => {
    const row = Math.floor(index / columns);
    const col = index % columns;
    const cardY = y + row * (cardH + 4);
    const x = MARGIN + col * (cardW + 4);

    doc.setFillColor(248, 250, 252);
    doc.roundedRect(x, cardY, cardW, cardH, 2, 2, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(...GRAY);
    doc.text(stat.label.toUpperCase(), x + 3, cardY + 5);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(...DARK);
    const value = doc.splitTextToSize(stat.value, cardW - 6);
    doc.text(value, x + 3, cardY + 10);
  });

  return y + Math.ceil(stats.length / columns) * (cardH + 4);
}

function renderHighlights(doc: jsPDF, y: number, highlights: ReportHighlight[]): number {
  let cursor = y;
  highlights.slice(0, 4).forEach((highlight) => {
    cursor = checkPageBreak(doc, cursor, 24);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(MARGIN, cursor, CONTENT_W, 20, 2, 2, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(...DARK);
    doc.text(doc.splitTextToSize(highlight.title, CONTENT_W - 6), MARGIN + 3, cursor + 5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(...GRAY);
    const detail = doc.splitTextToSize(highlight.detail, CONTENT_W - 6);
    doc.text(detail.slice(0, 3), MARGIN + 3, cursor + 10);

    if (highlight.supportingStatistics.length > 0) {
      const footer = highlight.supportingStatistics.map((stat) => `${stat.label}: ${stat.value}`).join("  |  ");
      doc.text(doc.splitTextToSize(footer, CONTENT_W - 6).slice(0, 2), MARGIN + 3, cursor + 18);
    }

    cursor += 24;
  });
  return cursor;
}

function renderCharts(doc: jsPDF, y: number, section: AnalyticalReportSection, images: Record<string, string>): number {
  let cursor = y;
  section.charts.slice(0, 2).forEach((chart) => {
    cursor = checkPageBreak(doc, cursor, 78);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(...DARK);
    doc.text(chart.title, MARGIN, cursor);
    cursor += 4;

    const image = images[chart.title];
    if (image) {
      try {
        doc.addImage(image, "PNG", MARGIN, cursor, CONTENT_W, 65);
        cursor += 69;
      } catch (error) {
        console.warn("[PDF] Failed to add chart image", chart.title, error);
        cursor = renderParagraph(doc, cursor + 2, `${chart.type} chart with ${chart.data.length} points.`, 8, GRAY) + 2;
      }
    } else {
      cursor = renderParagraph(doc, cursor + 2, `${chart.type} chart with ${chart.data.length} points.`, 8, GRAY) + 2;
    }
  });
  return cursor;
}

function renderSection(doc: jsPDF, startY: number, section: AnalyticalReportSection, images: Record<string, string>): number {
  let y = sectionTitle(doc, startY, section.title);
  y = renderParagraph(doc, y, section.explanation, 9, DARK) + 2;
  y = renderStatisticGrid(doc, y, section.supportingStatistics) + 2;

  if (section.highlights.length > 0) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(...DARK);
    doc.text("Highlights", MARGIN, y + 2);
    y = renderHighlights(doc, y + 6, section.highlights);
  }

  if (section.charts.length > 0) {
    y += 2;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(...DARK);
    doc.text("Charts", MARGIN, y + 2);
    y = renderCharts(doc, y + 6, section, images);
  }

  return y + 4;
}

export async function generatePDFReport(report: AnalyticalReport): Promise<void> {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const chartTitles = report.sections.flatMap((section) => section.charts.map((chart) => chart.title));
  const images = await captureChartImagesByTitle(chartTitles);
  let y = MARGIN;

  doc.setFillColor(248, 250, 252);
  doc.rect(0, 0, PAGE_W, 62, "F");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(22);
  doc.setTextColor(...DARK);
  doc.text(report.title, MARGIN, y + 14);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(...GRAY);
  doc.text("Structured Analytical Report", MARGIN, y + 22);
  doc.text(`Generated: ${new Date(report.generatedAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}`, MARGIN, y + 29);
  doc.text(`Dataset ID: ${report.uploadId.slice(0, 8)}...`, MARGIN, y + 35);
  doc.text(`Rows in view: ${report.filteredRowCount.toLocaleString()} of ${report.totalRowCount.toLocaleString()}`, MARGIN, y + 41);

  y = 70;
  y = sectionTitle(doc, y, "Dataset Overview");
  y = renderStatisticGrid(doc, y, report.datasetOverview.slice(0, 10)) + 4;

  report.sections.forEach((section, index) => {
    y = checkPageBreak(doc, y, 42);
    y = renderSection(doc, y, section, images);
    if (index < report.sections.length - 1) {
      y = checkPageBreak(doc, y, 8);
    }
  });

  const totalPages = doc.getNumberOfPages();
  for (let page = 1; page <= totalPages; page += 1) {
    doc.setPage(page);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(...GRAY);
    doc.text(`${report.title} | Structured Analytical Report`, MARGIN, PAGE_H - 8);
    doc.text(`Page ${page} of ${totalPages}`, PAGE_W - MARGIN - 16, PAGE_H - 8);
  }

  doc.save(`${report.fileBaseName}_report.pdf`);
}

