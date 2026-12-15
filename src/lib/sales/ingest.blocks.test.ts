// D1·D2 회귀 방지: ERP 시트 아래에 다른 조회 표가 덧붙은 파일, 조회기간에서 일수 인식.
// 실제 사례(2026-12 당월 파일)의 구조를 축소 재현한 합성 워크북으로 검증 — 실데이터 불필요.
import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import { buildOfflineRows } from "./ingest";
import { rangeDays, daysInMonth, cumDays } from "./periods";

type Row = (string | number | null)[];
const HEAD_MAIN: Row[] = [
  ["일매출2기간비교분석"],
  ["조회1(일)", "2026-12-01 - 2026-12-06", "조회2(일)", "2025-12-02 - 2025-12-07"],
  [],
  ["", "", "", "", "", "", "총 매출액", "총 매출액", "", "매출 총 이익", "매출 총 이익"],
  ["", "", "", "", "", "구조", "2026-12-01", "2025-12-02", "", "2026-12-01", "2025-12-02"],
  ["구매그룹(Now:손익센터)", null, "브랜드(Now)", null, "지점(Now)", "", "KRW", "KRW", "%", "KRW", "KRW"],
];
const mh = (code: string, store: string, s: number, ps: number): Row =>
  ["FAA", "모던 특정", "B845", "모던하우스공통(MODERN HOUSE", code, store, s, ps, 0, s / 10, ps / 10];

function workbook(opts: { extraBlock: boolean; brokenTotal?: boolean }): ArrayBuffer {
  const main: Row[] = [
    ...HEAD_MAIN,
    ["전체 결과", null, null, null, null, null, opts.brokenTotal ? 5_000_000 : 250, 230],
    ["FAA", "모던 특정", "결과", null, null, null, 250, 230],
    ["FAA", "모던 특정", "B845", "모던하우스공통(MODERN HOUSE", "결과", null, 250, 230],
    mh("R001/8227", "강서점", 150, 140),
    mh("R001/8222", "부천점", 100, 90),
  ];
  if (opts.extraBlock) {
    // 덧붙은 다른 기간 표 — 같은 그룹 '결과'가 다시 등장
    main.push(
      ["FAA", "모던 특정", "결과", null, null, null, 650, 600],
      ["FAA", "모던 특정", "B845", "모던하우스공통(MODERN HOUSE", "결과", null, 650, 600],
      mh("R001/8227", "강서점", 500, 450),
      mh("R001/8222", "부천점", 150, 150),
    );
  }
  const pyHead: Row[] = [
    ["평당매출분석(전용면적)"], ["조회(일)", "2026-12-01 - 2026-12-06"], [],
    ["", "", "", "", "", "", "총매출액", "전용면적", "영업일수", "일평당매출", "일평당이익", "매장수"],
    ["플랜트", null, "구매그룹(Now:손익센터)", null, "브랜드", "", "KRW", "", "", "KRW", "KRW", ""],
  ];
  const py = (yy: string): Row[] => {
    const rows: Row[] = [
      ...pyHead,
      ["8227", "강서점", "결과", null, null, null, 150, 930, 6, 0, 0, 1],
      ["8227", "강서점", "FAA", "모던 특정", "B845", "모던하우스공통(MODERN HOUSE", 150, 930, 6, 0, 0, 1],
      ["8222", "부천점", "결과", null, null, null, 100, 540, 6, 0, 0, 1],
      ["8222", "부천점", "FAA", "모던 특정", "B845", "모던하우스공통(MODERN HOUSE", 100, 540, 4, 0, 0, 3],
    ];
    if (opts.extraBlock) rows.push(
      // 실제 파일처럼 '결과' 행 없이 지점 중간부터, 영업일수 열이 빠져 한 칸씩 밀린 모양 (매장수 위치가 빔)
      ["8227", "강서점", "FAA", "모던 특정", "B845", "모던하우스공통(MODERN HOUSE", 500, 930, 26987, 2527, 1, null],
      ["8222", "부천점", "FAA", "모던 특정", "B845", "모던하우스공통(MODERN HOUSE", 150, 540, 27000, 2500, 1, null],
    );
    void yy;
    return rows;
  };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(main), "당월매출비교(브랜드)");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(py("26")), "26년 당월평당(지점)");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(py("25")), "25년 당월평당(지점)");
  const out = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  return out;
}

const cur = (rows: ReturnType<typeof buildOfflineRows>) => rows.filter((r) => r.period === "2026-12");

describe("buildOfflineRows — 덧붙은 표 무시 (D1)", () => {
  it("아래에 붙은 다른 조회 표는 합산하지 않는다", () => {
    const rows = cur(buildOfflineRows(workbook({ extraBlock: true }), "2026-12", "2025-12"));
    const gs = rows.find((r) => r.store === "강서점")!;
    expect(rows.reduce((t, r) => t + r.sales, 0)).toBe(250);   // 예전엔 900(=250+650)
    expect(gs.sales).toBe(150);
    expect(gs.area_raw).toBe(930);                              // 예전엔 1860(면적 중복)
  });

  it("열이 밀린 덧붙은 표('결과' 행 없음)의 면적도 합산하지 않는다", () => {
    const rows = cur(buildOfflineRows(workbook({ extraBlock: true }), "2026-12", "2025-12"));
    expect(rows.find((r) => r.store === "부천점")!.area_raw).toBe(540);   // 예전엔 1080
  });

  it("매장수는 머리행 '매장수' 열에서 읽는다 (당월은 일평당이익 열이 아님)", () => {
    const rows = cur(buildOfflineRows(workbook({ extraBlock: false }), "2026-12", "2025-12"));
    expect(rows.find((r) => r.store === "부천점")!.store_cnt).toBe(3);
  });

  it("덧붙은 표가 없어도 결과는 같다", () => {
    const rows = cur(buildOfflineRows(workbook({ extraBlock: false }), "2026-12", "2025-12"));
    expect(rows.reduce((t, r) => t + r.sales, 0)).toBe(250);
  });

  it("'전체 결과'와 그룹 소계 합이 다르면 업로드를 막는다", () => {
    expect(() => buildOfflineRows(workbook({ extraBlock: false, brokenTotal: true }), "2026-12", "2025-12"))
      .toThrow(/합계가 맞지 않습니다/);
  });
});

describe("일수 인식 (D2)", () => {
  it("'N일누적' 표기가 없어도 조회기간에서 6일을 읽는다", () => {
    const rows = buildOfflineRows(workbook({ extraBlock: false }), "2026-12", "2025-12");
    expect(rows.find((r) => r.store === "강서점")!.days).toBe(6);
  });

  it("행별 영업일수: 평당 시트의 영업일수(4일)를 쓰고, 파일 일수(6)를 넘지 않는다", () => {
    const rows = buildOfflineRows(workbook({ extraBlock: false }), "2026-12", "2025-12");
    expect(rows.find((r) => r.store === "부천점" && r.period === "2026-12")!.days).toBe(4);
  });

  it("rangeDays: 양끝 포함, 형식 아니면 null", () => {
    expect(rangeDays("2026-12-01 - 2026-12-06")).toBe(6);
    expect(rangeDays("2026-06-01 - 2026-06-30")).toBe(30);
    expect(rangeDays("조회")).toBeNull();
  });

  it("daysInMonth / cumDays (periods 단일 소스, C3)", () => {
    expect(daysInMonth("2026-02")).toBe(28);
    expect(daysInMonth("202612")).toBe(31);
    expect(cumDays("2026", "2026-06")).toBe(181);
  });
});

describe("일수 역산 (조회기간·영업일수 열이 없는 파일, 2026-12 13일 파일 형식)", () => {
  function wb13(): ArrayBuffer {
    const main: Row[] = [
      ["일매출2기간비교분석"], ["조회1(일)", "", "조회2(일)", ""], [],
      ["", "", "", "", "", "", "총 매출액", "총 매출액", "", "매출 총 이익", "매출 총 이익"],
      ["", "", "", "", "", "구조", "2026-12-01", "2025-12-02", "", "2026-12-01", "2025-12-02"],
      ["구매그룹(Now:손익센터)", null, "브랜드(Now)", null, "지점(Now)", "", "KRW", "KRW", "%", "KRW", "KRW"],
      ["전체 결과", null, null, null, null, null, 2_600_000, 2_000_000],
      ["FAA", "모던 특정", "결과", null, null, null, 2_600_000, 2_000_000],
      mh("R001/8227", "강서점", 1_300_000, 1_000_000),
      mh("R001/8222", "부천점", 1_300_000, 1_000_000),
    ];
    // 영업일수 열 없음: 총매출액, 전용면적, 일평당매출, 일평당이익, 매장수
    const py = (s1: number, s2: number): Row[] => [
      ["평당매출분석(전용면적)"], ["조회(일)", ""], [],
      ["", "", "", "", "", "", "총매출액", "전용면적", "일평당매출", "일평당이익", "매장수"],
      ["플랜트", null, "구매그룹(Now:손익센터)", null, "브랜드", "", "KRW", "", "KRW", "KRW", ""],
      ["8227", "강서점", "FAA", "모던 특정", "B845", "모던하우스공통(MODERN HOUSE", s1, 100, s1 / (100 * 13), 0, 1],
      ["8222", "부천점", "FAA", "모던 특정", "B845", "모던하우스공통(MODERN HOUSE", s2, 100, s2 / (100 * 7), 0, 1],   // 7일만 영업
    ];
    const w = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet(main), "당월매출비교(브랜드)");
    XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet(py(1_300_000, 1_300_000)), "26년 당월평당(지점)");
    XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet(py(1_000_000, 1_000_000)), "25년 당월평당(지점)");
    return XLSX.write(w, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  }

  it("총매출 ÷ (면적 × 일평당매출)로 파일 일수(최빈값)·행별 일수를 얻는다", async () => {
    const { buildOfflineRowsWithMeta } = await import("./ingest");
    const { rows, meta } = buildOfflineRowsWithMeta(wb13(), "2026-12", "2025-12");
    expect(meta.source).toBe("ERP 일평당 역산");
    expect(meta.days).toBe(13);
    expect(meta.partialRows).toBe(1);
    expect(rows.find((r) => r.store === "강서점" && r.period === "2026-12")!.days).toBe(13);
    expect(rows.find((r) => r.store === "부천점" && r.period === "2026-12")!.days).toBe(7);
  });
});
