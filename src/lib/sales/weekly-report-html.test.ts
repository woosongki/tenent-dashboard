import { describe, it, expect } from "vitest";
import { compareSnapshots, computeLifestyleReport, snapshotPoint, type LifestyleInput, type NRow } from "./lifestyleReportCore";
import { autoSummary, renderWeeklyReportHtml, weeklyReportFilename } from "./weekly-report-html";

const C = "2026-12", P = "2025-12";
const row = (store: string, brand: string, p: string, sales: number, area: number): NRow => ({ store, brand, p, sales, area });
const L = (days: number, f: number): LifestyleInput => ({
  scope: "month", cur: C, prev: P, daysCur: days, daysPrev: days, curLabel: C, prevLabel: P, days, dayNoun: "영업일",
  periodNote: `12월 1~${days}일 누적 (월 중간)`,
  rows: [
    row("강서점", "모던하우스", C, 100e6 * f, 900), row("강서점", "모던하우스", P, 100e6, 900),
    row("부천점", "<script>x</script>", C, 20e6, 100), row("부천점", "<script>x</script>", P, 30e6, 100),
  ],
});
const w1 = computeLifestyleReport(L(6, 0.9));
const now = computeLifestyleReport(L(13, 2.3));
now.week = compareSnapshots(now, w1, 13, 6);
now.series = [snapshotPoint(w1, 6), snapshotPoint(now, 13)];
now.comments = [{ targetType: "brand", targetKey: "모던하우스", body: "<b>입고 지연</b>", authorName: "담당", updatedAt: "2026-12-14T00:00:00Z" }];

describe("주간 보고서 (V5)", () => {
  const html = renderWeeklyReportHtml({ report: now, trend: null, variant: "전체", generatedAt: "2026-12-14T00:00:00Z" });

  it("5페이지 · A4 가로 · PDF 버튼(필요할 때만, 인쇄 시 숨김)", () => {
    expect(html.match(/<section class="page">/g)).toHaveLength(5);
    expect(html).toContain("size:A4 landscape");
    expect(html).toContain("window.print()");
    expect(html).toContain("@media print{body{background:#fff} .bar0{display:none}");
  });

  it("외부 리소스 0 · 브랜드명·코멘트 HTML 주입 차단", () => {
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toContain("<script>x</script>");
    expect(html).not.toContain("<b>입고 지연</b>");
    expect(html).toContain("&lt;b&gt;입고 지연&lt;/b&gt;");
  });

  it("총평이 없으면 자동 문장(주간 변화·상승/하락 주도 포함)", () => {
    const s = autoSummary(now);
    expect(s).toContain("이번 주(7~13일)");
    expect(s).toContain("상승 주도: 모던하우스");
    expect(html).toContain("자동 작성");
  });

  it("파일명", () => {
    expect(weeklyReportFilename(now, "모던하우스 제외")).toBe("라이프스타일_주간보고_2026-12_13일_모던하우스제외.html");
  });
});
