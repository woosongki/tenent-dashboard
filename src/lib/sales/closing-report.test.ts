// 누적 마감 피드백 — 연도 키 코멘트 · 분기/반기 집계 · 마감 보고서 렌더
import { describe, it, expect } from "vitest";
import { computeLifestyleReport, isValidCommentPeriod, COMMENT_SCOPE, trendPeriods, type LifestyleInput, type LifestyleTrend, type NRow } from "./lifestyleReportCore";
import { renderWeeklyReportHtml, reportTitle, weeklyReportFilename } from "./weekly-report-html";
import { rangeEndYm } from "./periods";

const row = (store: string, brand: string, p: string, sales: number, area: number): NRow => ({ store, brand, p, sales, area });
const cum = (through: string): LifestyleInput => ({
  scope: "cum", cur: "2026", prev: "2025", daysCur: 334, daysPrev: 334, curLabel: "2026 누적", prevLabel: "2025 누적",
  days: 334, dayNoun: "누적일", periodNote: through.endsWith("-12") ? "연간 마감 1~12월 (365일)" : "1~11월 누적 (334일)", through,
  rows: [
    row("강서점", "모던하우스", "2026", 1200e6, 900), row("강서점", "모던하우스", "2025", 1000e6, 900),
    row("부천점", "니토리", "2026", 300e6, 100),
  ],
});

const trend: LifestyleTrend = {
  year: "2026", prevYear: "2025",
  months: Array.from({ length: 12 }, (_, i) => ({
    m: i + 1,
    s1: i < 11 ? 110 : null,      // 1~11월만 당년 실적
    s0: 100,
    dpp1: null, dpp0: null,
  })),
};

describe("코멘트 기간 키", () => {
  it("당월은 YYYY-MM, 누적은 YYYY (연도 단위라 1~11월 → 1~12월 갱신 후에도 유지)", () => {
    expect(isValidCommentPeriod("month", "2026-12")).toBe(true);
    expect(isValidCommentPeriod("month", "2026")).toBe(false);
    expect(isValidCommentPeriod("cum", "2026")).toBe(true);
    expect(isValidCommentPeriod("cum", "2026 누적")).toBe(false);
    expect(COMMENT_SCOPE.cum).not.toBe(COMMENT_SCOPE.month);
  });

  it("누적 리포트의 period 는 연도, through 는 마감월", () => {
    const r = computeLifestyleReport(cum("2026-11"));
    expect(r.period).toBe("2026");
    expect(r.through).toBe("2026-11");
  });
});

describe("trendPeriods — 분기·반기·연간", () => {
  const rows = trendPeriods(trend);
  const get = (l: string) => rows.find((x) => x.label === l)!;

  it("1~11월이면 4분기·하반기·연간은 같은 달끼리만 비교 (전년 12월 제외)", () => {
    expect(get("4분기").months).toEqual([10, 11]);
    expect(get("4분기").s0).toBe(200);
    expect(get("4분기").partial).toBe(true);
    expect(get("연간").s1).toBe(1210);
    expect(get("연간").s0).toBe(1100);
    expect(get("연간").growthPct).toBe(10);
  });

  it("완전한 분기는 partial 아님", () => {
    expect(get("1분기").partial).toBe(false);
    expect(get("상반기").s1).toBe(660);
  });
});

describe("마감 보고서 (누적)", () => {
  const r = computeLifestyleReport(cum("2026-11"));
  r.comments = [
    { targetType: "summary", targetKey: "", body: "26년 총평 <i>x</i>", authorName: "기획", updatedAt: "2026-12-18T00:00:00Z" },
    { targetType: "store", targetKey: "부천점", body: "니토리 신규 입점", authorName: "기획", updatedAt: "2026-12-18T00:00:00Z" },
  ];
  const html = renderWeeklyReportHtml({ report: r, trend, variant: "전체", generatedAt: "2026-12-18T00:00:00Z" });

  it("제목·파일명: 11월까지면 '누적', 12월이면 '연간 마감'", () => {
    expect(reportTitle(r)).toBe("라이프스타일 부문 2026년 누적 실적 보고");
    expect(weeklyReportFilename(r, "전체")).toBe("라이프스타일_누적보고_2026_1-11월.html");
    const closed = computeLifestyleReport(cum("2026-12"));
    expect(reportTitle(closed)).toBe("라이프스타일 부문 2026년 연간 마감 실적 보고");
    expect(weeklyReportFilename(closed, "모던하우스 제외")).toBe("라이프스타일_연간마감보고_2026_모던하우스제외.html");
  });

  it("주간 비교·월말 예상 대신 분기·반기 실적, 지난주 대비 열 없음", () => {
    expect(html).toContain("마감 보고서 미리보기");
    expect(html).toContain("분기·반기 실적");
    expect(html).toContain("4분기");
    expect(html).not.toContain("지난주 대비");
    expect(html).not.toContain("월말 예상");
    expect(html.match(/<section class="page">/g)).toHaveLength(5);
  });

  it("연도 총평·지점 코멘트가 실리고 HTML 은 이스케이프", () => {
    expect(html).toContain("26년 총평 &lt;i&gt;x&lt;/i&gt;");
    expect(html).toContain("니토리 신규 입점");
    expect(html).not.toContain("<i>x</i>");
  });
});

describe("rangeEndYm — 조회기간 끝 월", () => {
  it("여러 표기 형식", () => {
    expect(rangeEndYm("2026-01-01 - 2026-11-30")).toBe("2026-11");
    expect(rangeEndYm("2026.01 - 2026.11")).toBe("2026-11");
    expect(rangeEndYm("2026-1 ~ 2026-12")).toBe("2026-12");
    expect(rangeEndYm("2026년 1~11월 누적")).toBe("2026-11");
    expect(rangeEndYm("조회")).toBeNull();
  });
});
