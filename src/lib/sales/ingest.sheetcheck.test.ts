// R7: 매출비교 시트 vs 평당 시트 대조 — 같은 매장·브랜드만, 평당 매출 빈 행 제외, 1% 초과만 경고
import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import { buildOfflineRowsWithMeta } from "./ingest";

type Row = (string | number | null)[];
const mh = (code: string, store: string, s: number, ps: number): Row =>
  ["FAA", "모던 특정", "B845", "모던하우스공통(MODERN HOUSE", code, store, s, ps, 0, s / 10, ps / 10];

function wb(py: { gs: number; bc: number; extra?: boolean }, q = "2026-12-01 - 2026-12-06"): ArrayBuffer {
  const main: Row[] = [
    ["일매출2기간비교분석"], ["조회1(일)", q, "조회2(일)", "2025-12-02 - 2025-12-07"], [],
    ["", "", "", "", "", "", "총 매출액", "총 매출액", "", "매출 총 이익", "매출 총 이익"],
    ["", "", "", "", "", "구조", "2026-12-01", "2025-12-02", "", "2026-12-01", "2025-12-02"],
    ["구매그룹(Now:손익센터)", null, "브랜드(Now)", null, "지점(Now)", "", "KRW", "KRW", "%", "KRW", "KRW"],
    ["전체 결과", null, null, null, null, null, 3000, 2000],
    ["FAA", "모던 특정", "결과", null, null, null, 3000, 2000],
    mh("R001/8227", "강서점", 1000, 1000),
    mh("R001/8222", "부천점", 1000, 1000),
    mh("R001/9999", "온라인점", 1000, 0),          // 평당 시트에 없는 매장(커버리지 차이) — 비교 제외
  ];
  const pyRows = (s1: number, s2: number): Row[] => [
    ["평당매출분석(전용면적)"], ["조회(일)", "2026-12-01 - 2026-12-06"], [],
    ["", "", "", "", "", "", "총매출액", "전용면적", "영업일수", "일평당매출", "일평당이익", "매장수"],
    ["플랜트", null, "구매그룹(Now:손익센터)", null, "브랜드", "", "KRW", "", "", "KRW", "KRW", ""],
    ["8227", "강서점", "FAA", "모던 특정", "B845", "모던하우스공통(MODERN HOUSE", s1, 100, 6, 0, 0, 1],
    ["8222", "부천점", "FAA", "모던 특정", "B845", "모던하우스공통(MODERN HOUSE", s2, 100, 6, 0, 0, 1],
  ];
  const w = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet(main), "당월매출비교(브랜드)");
  XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet(pyRows(py.gs, py.bc)), "26년 당월평당(지점)");
  XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet(pyRows(1000, 1000)), "25년 당월평당(지점)");
  return XLSX.write(w, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
}

describe("시트 대조 (R7)", () => {
  it("같으면 0% · 경고 없음 (평당 시트에 없는 매장은 비교에서 제외)", () => {
    const { meta } = buildOfflineRowsWithMeta(wb({ gs: 1000, bc: 1000 }), "2026-12", "2025-12");
    const cur = meta.salesCheck.find((c) => c.label === "당기")!;
    expect(cur.main).toBe(2000);
    expect(cur.gapPct).toBe(0);
    expect(meta.warnings).toHaveLength(0);
  });

  it("평소 수준(±0.2%)은 정보만, 경고 없음", () => {
    const { meta } = buildOfflineRowsWithMeta(wb({ gs: 998, bc: 998 }), "2026-12", "2025-12");
    expect(meta.salesCheck.find((c) => c.label === "당기")!.gapPct).toBe(-0.2);
    expect(meta.warnings).toHaveLength(0);
  });

  it("1% 넘게 다르면 경고", () => {
    const { meta } = buildOfflineRowsWithMeta(wb({ gs: 950, bc: 1000 }), "2026-12", "2025-12");
    expect(meta.salesCheck.find((c) => c.label === "당기")!.gapPct).toBe(-2.5);
    expect(meta.warnings.some((w) => w.startsWith("당기"))).toBe(true);
  });

  it("평당 시트 매출이 비어 있는 행(면적만 있는 매장)은 비교에서 뺀다", () => {
    const { meta } = buildOfflineRowsWithMeta(wb({ gs: 1000, bc: 0 }), "2026-12", "2025-12");
    const cur = meta.salesCheck.find((c) => c.label === "당기")!;
    expect(cur.main).toBe(1000);
    expect(cur.gapPct).toBe(0);
  });
});

describe("누적 파일 마감월 인식 (through_ym)", () => {
  it("조회기간 끝 월을 마감월로 — 1~11월 누적이면 11", () => {
    const { meta } = buildOfflineRowsWithMeta(wb({ gs: 1000, bc: 1000 }, "2026-01-01 - 2026-11-30"), "2026", "2025");
    expect(meta.throughMm).toBe("11");
  });
  it("조회기간이 없으면 null (화면 기준월로 저장 + 경고)", () => {
    const { meta } = buildOfflineRowsWithMeta(wb({ gs: 1000, bc: 1000 }, ""), "2026", "2025");
    expect(meta.throughMm).toBeNull();
  });
  it("당월 파일에는 적용하지 않는다", () => {
    const { meta } = buildOfflineRowsWithMeta(wb({ gs: 1000, bc: 1000 }), "2026-12", "2025-12");
    expect(meta.throughMm).toBeNull();
  });
});
