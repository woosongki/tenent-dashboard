import { describe, it, expect } from "vitest";
import { computeLifestyleReport, computeLifestyleTrend, type LifestyleInput, type NRow } from "./lifestyleReportCore";
import { renderLifestyleHtml, lifestyleExportFilename } from "./export-lifestyle-html";

const C = "2026-12", P = "2025-12";
const row = (store: string, brand: string, p: string, sales: number, area: number): NRow => ({ store, brand, p, sales, area });
const L: LifestyleInput = {
  scope: "month", cur: C, prev: P, daysCur: 6, daysPrev: 6, curLabel: C, prevLabel: P, days: 6, dayNoun: "영업일",
  periodNote: "12월 1~6일 누적 (월 중간)",
  rows: [
    row("강서점", "모던하우스", C, 150e6, 930), row("강서점", "모던하우스", P, 140e6, 553),
    row('<img src=x onerror="alert(1)">', "키즈랜드", C, 50e6, 100),
  ],
};
const report = computeLifestyleReport(L);
const trend = computeLifestyleTrend(
  [{ brand: "모던하우스", ym: "2026-01", sales: 100, areaDays: 10 }, { brand: "모던하우스", ym: "2025-01", sales: 80, areaDays: 10 },
   { brand: "미매칭", ym: "2026-01", sales: 50, areaDays: 0 }],
  "2026", "2025",
);

describe("computeLifestyleTrend (U6)", () => {
  it("월별 매출·일평당(매칭 매출 ÷ 평·일), 없는 달은 null", () => {
    expect(trend.months[0]).toEqual({ m: 1, s1: 150, s0: 80, dpp1: 10, dpp0: 8 });
    expect(trend.months[1].s1).toBeNull();
    expect(trend.months).toHaveLength(12);
  });
});

describe("renderLifestyleHtml (U8)", () => {
  const html = renderLifestyleHtml({ report, trend, variant: "전체", generatedAt: "2026-12-13T01:00:00.000Z" });

  it("외부 리소스를 로드하지 않는다", () => {
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+stylesheet/i);
    expect(html).not.toMatch(/https?:\/\//);
  });

  it("지점명이 날 HTML로 새지 않는다", () => {
    expect(html).not.toContain('<img src=x');
    expect(html).toContain("\\u003cimg src=x");
  });

  it("서버 계산 결과(브랜드·추이·기간 표기)를 그대로 담는다", () => {
    expect(html).toContain('"periodNote":"12월 1~6일 누적 (월 중간)"');
    expect(html).toContain('"brands":[');
    expect(html).toContain('"months":[');
  });

  it("파일명에 기간·보기가 들어간다", () => {
    expect(lifestyleExportFilename(report, "전체")).toBe("라이프스타일_실적리포트_2026-12.html");
    expect(lifestyleExportFilename(report, "모던하우스 제외")).toBe("라이프스타일_실적리포트_2026-12_모던하우스제외.html");
  });
});
