// 매출 ERP 익스포트(xlsx) → Supabase 적재용 행 변환 (서버 전용).
//
// 구 로컬 파이프라인(convert-offline/online-xlsx + import-sales, 현재 제거됨)의
// 파싱 로직을 이관. 이제 앱 업로드 화면(/dashboard/admin/sales)이 이 함수로
// 직접 파싱해 Supabase에 반영한다.
//
// 파일 ↔ 테이블 대응:
//   5.특정(누적)   → buildOfflineRows → sales_offline_cum   (period=year)
//   6.특정(당월)   → buildOfflineRows → sales_offline_month (period=ym)
//   8.온라인(누적) → buildOnlineRows("cum")   → sales_online_cum   (label=year)
//   9.온라인(당월) → buildOnlineRows("month") → sales_online_monthly(label=ym)

import * as XLSX from "xlsx";
import { daysInMonth, rangeDays, rangeEndYm } from "./periods";

type Cell = string | number | boolean | null | undefined;
type Grid = Cell[][];

export interface OfflineRow {
  division: string; cat: string; brand: string; store: string;
  period: string;                       // year('2026') 또는 ym('2026-06')
  sales: number; gp: number; area_raw: number; store_cnt: number;
  days?: number;                        // 당월: 행별 영업일수(평당 시트) → 없으면 파일 일수. 누적파일=undefined
}
export interface OnlineRow {
  division: string; cat: string; brand: string; store: string;
  channel: string; label: string;       // year('2026') 또는 ym('2026-06')
  sales: number;
}

/** 소수 둘째 자리 반올림 — 면적(area_raw numeric, V8) */
const round2 = (n: number) => Math.round(n * 100) / 100;

function toGrid(ws: XLSX.WorkSheet): Grid {
  return XLSX.utils.sheet_to_json<Cell[]>(ws, { header: 1, defval: null });
}

// ── 오프라인 ─────────────────────────────────────────────────────
function divisionOf(code: string): string {
  if (!code) return "기타";
  if (code[0] === "I") return "온라인";
  if (code === "EDA" || code === "EHA") return "F&B";
  if (code[0] === "B") return "패션";
  return "기타"; // E*, F*
}
function findHeader(rows: Grid, first: string): number {
  for (let i = 0; i < 8; i++) if (rows[i] && rows[i][0] === first) return i;
  return -1;
}

/**
 * ERP 시트의 "첫 번째 표" 끝 행(exclusive) — D1.
 * ERP에서 복사한 시트 아래에 다른 조회의 표가 덧붙는 경우가 있다(2026-12 실사례: 당월 6일치 아래에
 * 다른 기간 표가 붙어, 같은 브랜드×지점이 두 번 합산 → 모던하우스 매출 4.2배).
 * 최상위 키(0열: 구매그룹/플랜트)의 '결과' 소계(2열)가 한 번 나온 뒤 같은 키의 '결과'가
 * 다시 나오면 그 행이 두 번째 표의 시작이다.
 */
function firstBlockEnd(rows: Grid, h: number): number {
  const seen = new Set<string>();
  for (let i = h + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r[2] !== "결과" || r[0] == null || r[0] === "") continue;
    const k = String(r[0]);
    if (seen.has(k)) return i;
    seen.add(k);
  }
  return rows.length;
}

/**
 * 매출비교 시트 검증 — 첫 표의 그룹 소계 합이 시트 맨 위 '전체 결과'와 같아야 한다.
 * 다르면 표 구조가 예상과 다르다는 뜻이라 조용히 틀린 숫자를 넣는 대신 업로드를 막는다.
 * '전체 결과' 행이 없는 포맷이면 검증을 건너뛴다.
 */
function assertMainTotals(rows: Grid, h: number, end: number, sheetName: string): void {
  const totalRow = rows.slice(0, end).find((r) => r && r[0] === "전체 결과");
  if (!totalRow) return;
  for (const [col, label] of [[6, "당기"], [7, "전기"]] as const) {
    const expected = Number(totalRow[col] || 0);
    let got = 0;
    for (let i = h + 1; i < end; i++) {
      const r = rows[i];
      if (r && r[2] === "결과" && r[0] !== "전체 결과") got += Number(r[col] || 0);
    }
    const tol = Math.max(1000, Math.abs(expected) * 0.001);
    if (Math.abs(got - expected) > tol) {
      throw new Error(
        `‘${sheetName}’ 시트 ${label} 합계가 맞지 않습니다: 시트의 ‘전체 결과’ ${Math.round(expected).toLocaleString("ko-KR")}원 ` +
        `vs 그룹 소계 합 ${Math.round(got).toLocaleString("ko-KR")}원. 다른 조회 결과가 섞였는지 확인하세요.`,
      );
    }
  }
}

// ERP 시트 간 표기 불일치 정규화. 매출비교/평당 시트의 지점/브랜드명이 어긋나
// (store|cat|brand) join 실패 → 당월 dpp매출/면적이 0으로 표시되는 문제 해결.
// 양쪽 시트에 동일 규칙으로 적용하여 canonical 표기로 통일.
const STORE_NAME_ALIAS = new Map<string, string>([
  ["NC대전 유성점", "대전유성점"],
]);
function normalizeStore(name: string): string {
  return STORE_NAME_ALIAS.get(name) ?? name;
}

// 매출비교/평당 시트 간 관측된 브랜드명 불일치. canonical 로 통일해 area 조인 성공.
const BRAND_NAME_ALIAS = new Map<string, string>([
  ["애슐리퀸즈", "애슐리"],
  ["두촌가마솥밥&쭈꾸미", "두촌가마솥밥"],
  ["속초코다리냉면", "속초코다리"],
  ["다솜쥬토피아생태체험관", "다솜쥬토피아생태체험"],
  ["세라", "세라젬"],
  ["아가방", "아가방갤러리"],
  ["뷰티아울렛", "S뷰티아울렛"],
  ["크록스(CROCS)", "크록스"],
  ["포트메리온(PORTMEIRION)", "포트메리온"],
  ["더카페()", "더카페"],
]);
function normalizeBrand(name: string): string {
  const t = name.trim();
  return BRAND_NAME_ALIAS.get(t) ?? t;
}

// 평당(지점) 시트 → (지점|복종|브랜드) → {areaRaw, cnt, days}
interface PyeongVal { areaRaw: number; cnt: number; days?: number; sales?: number }

/**
 * 평당 시트 열 위치를 머리행 이름으로 찾는다. 당월 파일은 "…전용면적, 영업일수, 일평당매출, 일평당이익, 매장수",
 * 누적 파일은 영업일수 열이 없어 한 칸씩 당겨진다. 예전엔 고정 위치(11번째 열)를 매장수로 읽어
 * 당월 파일에선 '일평당이익'이 매장수로 저장됐다. 못 찾으면 누적 레이아웃(면적 7, 매장수 10).
 */
function pyeongCols(rows: Grid, h: number): { area: number; days: number; cnt: number; sales: number; dpp: number } {
  for (let i = Math.max(0, h - 3); i <= h; i++) {
    const r = (rows[i] ?? []).map((v) => (typeof v === "string" ? v.replace(/\s+/g, "") : v));
    const area = r.indexOf("전용면적");
    if (area >= 0) {
      return { area, days: r.indexOf("영업일수"), cnt: r.indexOf("매장수"), sales: r.indexOf("총매출액"), dpp: r.indexOf("일평당매출") };
    }
  }
  return { area: 7, days: -1, cnt: 10, sales: 6, dpp: -1 };
}

/**
 * ERP 일평당매출로 영업일수 역산: 총매출 ÷ (면적 × 일평당매출).
 * 영업일수 열도 조회기간도 없는 파일(실사례: 2026-12 13일 누적 파일)에서 일수를 얻는 방법.
 * 정수에 가깝고(±0.05) 1~31일일 때만 인정 — 매출 0·반올림 오차 행은 버린다.
 */
function deriveDays(sales: number, area: number, dpp: number): number | undefined {
  if (!(sales > 0 && area > 0 && dpp > 0)) return undefined;
  const d = sales / (area * dpp);
  const r = Math.round(d);
  return r >= 1 && r <= 31 && Math.abs(d - r) <= 0.05 ? r : undefined;
}

/**
 * 덧붙은 다른 조회 표의 시작(열이 밀린 행) — 보강(2026-12).
 * 면적 시트에 덧붙은 표는 '결과' 행 없이 지점 중간부터 시작하고, 영업일수 열이 없어 한 칸씩 밀려 있다
 * (매장수 위치가 비고 매출 위치엔 숫자). firstBlockEnd('결과' 재등장)만으론 그 앞부분이 통과해
 * 같은 지점·브랜드 면적이 두 번 합산됐다(실사례: 고잔점 모던하우스 378.1평 → 756.2평).
 * 오탐 방지: 후보 이후 데이터 행의 95% 이상이 같은 모양일 때만 경계로 인정.
 */
function shiftedBlockStart(rows: Grid, h: number, cntCol: number): number {
  if (cntCol < 0) return rows.length;
  const shifted = (r: Cell[] | undefined) => !!r && !!r[0] && r[cntCol] == null && typeof r[6] === "number";
  for (let i = h + 1; i < rows.length; i++) {
    if (!shifted(rows[i])) continue;
    let data = 0, same = 0;
    for (let j = i; j < rows.length; j++) { const r = rows[j]; if (!r || !r[0]) continue; data++; if (shifted(r)) same++; }
    if (data > 0 && same / data >= 0.95) return i;
    return rows.length;   // 중간에 섞인 예외 행 — 경계 아님
  }
  return rows.length;
}

function parsePyeong(ws: XLSX.WorkSheet | undefined): Map<string, PyeongVal> {
  const map = new Map<string, PyeongVal>();
  if (!ws) return map;
  const rows = toGrid(ws);
  const h = findHeader(rows, "플랜트");
  const col = pyeongCols(rows, h);
  // 아래에 덧붙은 다른 조회 표 무시 (D1 + 열 밀림 보강)
  const end = Math.min(firstBlockEnd(rows, h), shiftedBlockStart(rows, h, col.cnt));
  for (let i = h + 1; i < end; i++) {
    const r = rows[i]; if (!r) continue;
    const store = r[1], cat = r[3], bcode = r[4], bname = r[5];
    if (!store || !bname || !bcode || bcode === "결과") continue;
    // ERP 잡행 차단: "지정되지 않음"·"#"(소계/미분류)
    if (bname === "지정되지 않음" || bcode === "#") continue;
    // 면적은 소수 둘째 자리까지 보존(V8, area_raw numeric — 예전 bigint 시절엔 929.5평→930평 반올림).
    // store_cnt 은 정수 컬럼이라 반올림.
    const key = `${normalizeStore(String(store))}|${cat}|${normalizeBrand(String(bname))}`;
    const prev = map.get(key);
    // 동일 (store|cat|brand) 중복 시 합산 — ERP가 fit 세분 등으로 여러 행에 나눠 내리는 케이스.
    const areaRaw = round2(Number(r[col.area] || 0) + (prev?.areaRaw ?? 0));
    const cnt = (col.cnt >= 0 ? Math.round(Number(r[col.cnt] || 0)) : 0) + (prev?.cnt ?? 0);
    // 행별 영업일수(당월 파일) — 지점·브랜드마다 2~6일처럼 다를 수 있다. 중복 행이면 큰 값.
    // 영업일수 열이 없으면 ERP 일평당매출로 역산.
    const d = col.days >= 0
      ? Number(r[col.days])
      : col.dpp >= 0 ? deriveDays(Number(r[col.sales] || 0), Number(r[col.area] || 0), Number(r[col.dpp] || 0)) ?? NaN : NaN;
    const days = Number.isFinite(d) && d > 0 ? Math.max(Math.round(d), prev?.days ?? 0) : prev?.days;
    // 평당 시트 총매출 — 매출비교 시트와의 대조용(R7). 저장엔 쓰지 않는다.
    const sales = (col.sales >= 0 ? Number(r[col.sales] || 0) : 0) + (prev?.sales ?? 0);
    map.set(key, { areaRaw, cnt, days, sales });
  }
  return map;
}

/**
 * (store|brand) 폴백 맵 — 매출비교와 평당의 cat 표기가 다른 케이스(예: 신구로점 다이소는
 * 매출비교=테넌트일반 / 평당=가정문화) 대비. (store|brand) 조합이 평당에서 단일 cat 이면
 * 그 area 를 사용하고, 여러 cat 에 걸치면 모호 → 폴백 미적용.
 */
function pyeongByStoreBrand(pyeong: Map<string, PyeongVal>): Map<string, PyeongVal | null> {
  const buckets = new Map<string, { areaRaw: number; cnt: number; days?: number; cats: number }>();
  for (const [k, v] of pyeong) {
    const [store, , brand] = k.split("|");
    const sb = `${store}|${brand}`;
    const b = buckets.get(sb);
    if (b) { b.areaRaw += v.areaRaw; b.cnt += v.cnt; b.cats++; }
    else buckets.set(sb, { areaRaw: v.areaRaw, cnt: v.cnt, days: v.days, cats: 1 });
  }
  const out = new Map<string, PyeongVal | null>();
  for (const [k, v] of buckets) out.set(k, v.cats === 1 ? { areaRaw: v.areaRaw, cnt: v.cnt, days: v.days } : null);
  return out;
}

// 매출비교(브랜드) 시트 → leaf 행 (지점 단위 당기/전기 매출·이익)
interface MainRow { division: string; cat: string; brand: string; store: string; sCur: number; sPrev: number; gCur: number; gPrev: number; }
function parseMain(ws: XLSX.WorkSheet, sheetName: string): MainRow[] {
  const rows = toGrid(ws);
  const h = findHeader(rows, "구매그룹(Now:손익센터)");
  const end = firstBlockEnd(rows, h);   // 아래에 덧붙은 다른 조회 표 무시 (D1)
  assertMainTotals(rows, h, end, sheetName);
  const out: MainRow[] = [];
  for (let i = h + 1; i < end; i++) {
    const r = rows[i]; if (!r) continue;
    const gcode = r[0], cat = r[1], bname = r[3], scode = r[4], sname = r[5];
    if (!sname || !scode || scode === "결과" || !String(scode).includes("/") || !bname) continue;
    // 매출비교 시트는 brand_code 위치가 불확실 → brand_name만 필터
    if (bname === "지정되지 않음") continue;
    out.push({
      division: divisionOf(String(gcode || "")), cat: String(cat || "").trim(),
      brand: normalizeBrand(String(bname).trim()), store: normalizeStore(String(sname).trim()),
      sCur: Math.round(Number(r[6] || 0)), sPrev: Math.round(Number(r[7] || 0)),
      gCur: Math.round(Number(r[9] || 0)), gPrev: Math.round(Number(r[10] || 0)),
    });
  }
  return out;
}

function findPyeongSheet(wb: XLSX.WorkBook, yy: string): string | undefined {
  return wb.SheetNames.find((n) => n.includes(`${yy}년`) && n.includes("평당") && n.includes("지점"));
}
function findMainSheet(wb: XLSX.WorkBook): string | undefined {
  return wb.SheetNames.find((n) => n.includes("매출비교") && n.includes("브랜드"));
}

/**
 * 당월 파일의 누적 일수 — 우선순위:
 *   1) "N일누적" 표기(시트명 → 시트 상단 8행 셀)
 *   2) 매출비교 시트 상단의 조회기간 "YYYY-MM-DD - YYYY-MM-DD" → 양끝 포함 일수 (D2)
 *   3) 없으면 null → 조회 시 캘린더 말일 fallback
 * 2)가 없던 시절엔 표기를 빠뜨린 월 중간 파일(예: 12/1~12/6)이 31일로 나뉘어 일평당매출이 ~5배 낮게 나왔다.
 */
function parseCumDays(wb: XLSX.WorkBook): { days: number; source: DaysSource } | null {
  const m = parseCumDaysMarker(wb);
  if (m) return { days: m, source: "N일누적 표기" };
  const q = parseQueryRangeDays(wb);
  if (q) return { days: q, source: "조회기간" };
  return null;
}

export type DaysSource = "N일누적 표기" | "조회기간" | "ERP 일평당 역산" | "미검출";
/** 업로드 미리보기용 — 일수를 어디서 얻었는지 (3) */
export interface OfflineMeta {
  days: number | null;          // 파일 일수 (당월만, 누적은 null)
  source: DaysSource;
  /** 파일 일수와 다른 영업일수를 가진 행 수 (지점·브랜드별 부분 영업) */
  partialRows: number;
  /**
   * R7 매출비교 시트 vs 평당 시트 총매출 대조. ERP 조회 조건이 달라 두 시트가 미세하게 어긋나는 경우가 있다
   * (13일 파일 전년 ≈0.3~0.4%). 저장·화면은 매출비교 시트 기준.
   */
  salesCheck: { label: string; main: number; pyeong: number; gapPct: number }[];
  /** 업로드 전 확인할 경고 문구 */
  warnings: string[];
  /**
   * 누적 파일의 마감월 'MM' (파일 조회기간에서 인식, 누적만). null 이면 화면 기준월로 대신 저장.
   * 예전엔 항상 화면 기준월(당월)을 써서, 1~11월 누적을 12월 당월과 함께 올리면 12월 마감으로 저장됐다.
   */
  throughMm?: string | null;
}

/** 시트 간 차이 경고 기준 — 1% (ERP 두 시트는 평소에도 ±0.2% 안팎 어긋난다: 6일·13일 파일 실측) */
export const SHEET_GAP_WARN_PCT = 1;

/** 값들의 최빈값 */
function mode(xs: number[]): number | null {
  const m = new Map<number, number>();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  let best: number | null = null, n = 0;
  for (const [k, v] of m) if (v > n) { best = k; n = v; }
  return best;
}

/** 누적 파일 마감월 — 매출비교 시트 상단 조회기간의 끝 월 (당기 연도와 같을 때만) */
function parseCumThroughMm(wb: XLSX.WorkBook, year: string): string | null {
  const name = findMainSheet(wb);
  const ws = name ? wb.Sheets[name] : undefined;
  if (!ws) return null;
  const rows = toGrid(ws);
  for (let i = 0; i < Math.min(rows.length, 5); i++) {
    for (const v of rows[i] ?? []) {
      if (typeof v !== "string") continue;
      const ym = rangeEndYm(v);
      if (ym && ym.startsWith(`${year}-`)) return ym.slice(5, 7);   // 첫 번째 = 조회1(당기)
    }
  }
  return null;
}

function parseQueryRangeDays(wb: XLSX.WorkBook): number | null {
  const name = findMainSheet(wb);
  const ws = name ? wb.Sheets[name] : undefined;
  if (!ws) return null;
  const rows = toGrid(ws);
  for (let i = 0; i < Math.min(rows.length, 5); i++) {
    for (const v of rows[i] ?? []) {
      if (typeof v !== "string") continue;
      const d = rangeDays(v);
      if (d) return d;   // 첫 번째 기간 = 조회1(당기)
    }
  }
  return null;
}

function parseCumDaysMarker(wb: XLSX.WorkBook): number | null {
  const RE = /(\d+)\s*일\s*누적/;
  for (const name of wb.SheetNames) {
    const m = name.match(RE);
    if (m) return Number(m[1]);
  }
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const rows = toGrid(ws);
    for (let i = 0; i < Math.min(rows.length, 8); i++) {
      for (const v of rows[i] ?? []) {
        if (typeof v !== "string") continue;
        const m = v.match(RE);
        if (m) return Number(m[1]);
      }
    }
  }
  return null;
}

/**
 * 오프라인 파일(5/6번) 1개 → 당기+전기 행. period 는 'YYYY'(누적) 또는 'YYYY-MM'(당월).
 * @throws 매출비교(브랜드) 시트를 찾지 못하면 에러.
 */
export function buildOfflineRows(buf: ArrayBuffer, periodCur: string, periodPrev: string): OfflineRow[] {
  return buildOfflineRowsWithMeta(buf, periodCur, periodPrev).rows;
}

/** buildOfflineRows + 일수 인식 정보(업로드 미리보기 표시용) */
export function buildOfflineRowsWithMeta(buf: ArrayBuffer, periodCur: string, periodPrev: string): { rows: OfflineRow[]; meta: OfflineMeta } {
  const wb = XLSX.read(buf, { type: "array" });
  const mainSheet = findMainSheet(wb);
  if (!mainSheet) throw new Error("‘매출비교(브랜드)’ 시트를 찾지 못했습니다. 올바른 오프라인 파일인지 확인하세요.");
  const yyCur = periodCur.slice(2, 4);
  const yyPrev = String(Number(yyCur) - 1).padStart(2, "0");
  const main = parseMain(wb.Sheets[mainSheet], mainSheet);
  const aCur = parsePyeong(wb.Sheets[findPyeongSheet(wb, yyCur) ?? ""]);
  const aPrev = parsePyeong(wb.Sheets[findPyeongSheet(wb, yyPrev) ?? ""]);
  // (store|cat|brand) 미스 시 폴백: 평당의 cat 표기가 매출비교와 달라도 (store|brand) 단일 매칭이면 area 회수.
  const aCurSB = pyeongByStoreBrand(aCur);
  const aPrevSB = pyeongByStoreBrand(aPrev);
  // 당월 파일(periodCur='YYYY-MM')만 "N일누적" 적용. 누적 파일은 이미 ERP가 평·일로 내려줌.
  const isMonth = /^\d{4}-\d{2}$/.test(periodCur);
  // 파일 일수: N일누적 표기 → 조회기간 → (둘 다 없으면) 당기 면적 시트 행별 일수의 최빈값(ERP 일평당 역산)
  const parsedDays = isMonth ? parseCumDays(wb) : null;
  const rowDays = [...aCur.values()].map((v) => v.days).filter((d): d is number => d != null);
  const derived = isMonth && !parsedDays ? mode(rowDays) : null;
  const cumDays = parsedDays?.days ?? derived ?? undefined;
  const meta: OfflineMeta = {
    days: isMonth ? cumDays ?? null : null,
    source: parsedDays?.source ?? (derived ? "ERP 일평당 역산" : "미검출"),
    partialRows: cumDays ? rowDays.filter((d) => d < cumDays).length : 0,
    salesCheck: [],
    warnings: [],
    throughMm: /^\d{4}$/.test(periodCur) ? parseCumThroughMm(wb, periodCur) : null,
  };
  // R7: 매출비교 vs 평당 시트 — 두 시트에 모두 있는 (지점|복종|브랜드)만 비교.
  //   평당 시트는 면적 있는 매장만 담아 전체 합계는 원래 7~9% 작다(커버리지 차이) → 합계 비교는 의미 없음.
  for (const [label, py, pick] of [
    ["당기", aCur, (r: MainRow) => r.sCur],
    ["전기", aPrev, (r: MainRow) => r.sPrev],
  ] as const) {
    if (py.size === 0) continue;
    const mainByKey = new Map<string, number>();
    for (const r of main) {
      const k = `${r.store}|${r.cat}|${r.brand}`;
      if (py.has(k)) mainByKey.set(k, (mainByKey.get(k) ?? 0) + pick(r));
    }
    // 평당 시트 매출이 비어 있는 행(면적만 있는 외식 매장 등)은 비교 대상이 아니다.
    let mainSum = 0, pySum = 0, n = 0;
    for (const [k, v] of mainByKey) {
      const ps = py.get(k)?.sales ?? 0;
      if (!ps) continue;
      mainSum += v; pySum += ps; n++;
    }
    if (mainSum === 0 || pySum === 0) continue;
    const gapPct = Math.round((pySum - mainSum) / mainSum * 10000) / 100;
    meta.salesCheck.push({ label, main: mainSum, pyeong: pySum, gapPct });
    if (Math.abs(gapPct) > SHEET_GAP_WARN_PCT) {
      meta.warnings.push(
        `${label} 매출이 매출비교 시트와 평당 시트에서 ${gapPct > 0 ? "+" : ""}${gapPct}% 다릅니다 ` +
        `(같은 매장·브랜드 ${n.toLocaleString("ko-KR")}건 기준, 매출비교 ${Math.round(mainSum / 1e6).toLocaleString("ko-KR")}백만 vs 평당 ${Math.round(pySum / 1e6).toLocaleString("ko-KR")}백만). ` +
        `저장·화면은 매출비교 시트 기준이고 일평당은 평당 시트 면적으로 계산됩니다 — ERP 조회기간·조건이 같은지 확인하세요.`,
      );
    }
  }

  const rows: OfflineRow[] = [];
  for (const r of main) {
    const k = `${r.store}|${r.cat}|${r.brand}`;
    const sb = `${r.store}|${r.brand}`;
    const pc = aCur.get(k) ?? aCurSB.get(sb) ?? null;
    const pp = aPrev.get(k) ?? aPrevSB.get(sb) ?? null;
    // 일수: 당월 파일이면 평당 시트의 행별 영업일수(지점·브랜드별로 다를 수 있음) → 없으면 파일 일수.
    // 파일 일수보다 클 수는 없으므로 상한을 둔다. 누적 파일은 days 미사용(ERP가 평·일로 내려줌).
    const dayOf = (v: PyeongVal | null) => (isMonth ? Math.min(v?.days ?? cumDays ?? 99, cumDays ?? 99) : undefined);
    const dCur = dayOf(pc), dPrev = dayOf(pp);
    if (r.sCur || r.gCur) rows.push({ division: r.division, cat: r.cat, brand: r.brand, store: r.store, period: periodCur, sales: r.sCur, gp: r.gCur, area_raw: pc ? pc.areaRaw : 0, store_cnt: pc ? pc.cnt : 0, days: dCur === 99 ? undefined : dCur });
    if (r.sPrev || r.gPrev) rows.push({ division: r.division, cat: r.cat, brand: r.brand, store: r.store, period: periodPrev, sales: r.sPrev, gp: r.gPrev, area_raw: pp ? pp.areaRaw : 0, store_cnt: pp ? pp.cnt : 0, days: dPrev === 99 ? undefined : dPrev });
  }
  return { rows, meta };
}

// ── 오프라인 월별 이력 (5.특정(누적)_DB 파일 → sales_offline_monthly_hist) ─
// 이 파일은 기존 5번(연 누적) 이 아니라 "누적 파일 안에 월별 컬럼(1~마감월)까지 담긴" 신규 포맷.
// 6개 시트: 누적매출비교(브랜드/지점) + 26/25 누적평당(브랜드/지점).
// 매출/이익 = 매출비교 시트(원본), 면적/매장수 = 누적평당 시트(원본). 시트3의 매출은 검증용.

export interface OfflineMonthlyHistRow {
  division: string; cat: string; brand: string; store: string;
  year: string;    // 'YYYY'
  ym: string;      // 'YYYY-MM'
  sales: number; gp: number;
  area_raw: number;   // 평·일 (실면적 × 해당월 일수)
  store_cnt: number;
}


type HistMetric = "sales" | "gp" | "area" | "store_cnt";
interface HistColDef { metric: HistMetric; ym: string; col: number }

function normHistMetric(s: string, kind: "main" | "pyeong"): HistMetric | null {
  const t = s.replace(/\s+/g, "");
  if (kind === "main") {
    if (t === "총매출액") return "sales";
    if (t === "매출총이익") return "gp";
    return null;
  }
  if (t === "전용면적") return "area";
  if (t === "매장수") return "store_cnt";
  // "총매출액"·"일평당매출"·"일평당이익"은 pyeong 시트에서 무시 — 매출/이익은 main, 일평당은 앱에서 재계산.
  return null;
}

interface HistLeaf {
  division: string; cat: string; brand: string; store: string; ym: string;
  sales?: number; gp?: number; area?: number; store_cnt?: number;
}

/**
 * 5.특정(누적) 파일의 한 시트 → leaf 행(월별). kind로 헤더 구조(main=4행 / pyeong=3행) 구분.
 * main:   r4=지표 / r5=조회구간(YYYY-01-01·성장율) / r6=월(1~12·전체 결과) / r7=라벨
 * pyeong: r4=지표 / r5=YYYY-MM·전체 결과 / r6=라벨
 */
function parseHistSheet(ws: XLSX.WorkSheet | undefined, kind: "main" | "pyeong"): HistLeaf[] {
  if (!ws) return [];
  const rows = toGrid(ws);
  // 라벨 헤더 행 탐색 — 첫 컬럼이 "구매그룹…" 또는 "플랜트"
  let h = -1;
  for (let i = 0; i < 12; i++) {
    const v = rows[i]?.[0];
    if (typeof v === "string" && (v.startsWith("구매그룹") || v === "플랜트")) { h = i; break; }
  }
  if (h < 0) return [];

  // 라벨 컬럼 위치(코드/이름 쌍) — 시트별 순서 대응
  const labelRow = rows[h];
  let groupCol = -1, brandCol = -1, storeCol = -1;
  for (let c = 0; c < labelRow.length; c++) {
    const v = labelRow[c];
    if (typeof v !== "string") continue;
    if (groupCol < 0 && v.startsWith("구매그룹")) groupCol = c;
    else if (brandCol < 0 && (v === "브랜드" || v.startsWith("브랜드"))) brandCol = c;
    else if (storeCol < 0 && (v === "플랜트" || v.startsWith("지점"))) storeCol = c;
  }
  if (groupCol < 0 || brandCol < 0 || storeCol < 0) return [];

  // 컬럼 매핑 생성 (main: h-3/h-2/h-1 세 헤더, pyeong: h-2/h-1 두 헤더)
  const cols: HistColDef[] = [];
  const width = Math.max(...[h - 3, h - 2, h - 1].map((r) => rows[r]?.length ?? 0));
  for (let c = 6; c < width; c++) {
    if (kind === "main") {
      const mr = rows[h - 3]?.[c];
      const pr = rows[h - 2]?.[c];
      const mo = rows[h - 1]?.[c];
      if (typeof mr !== "string" || typeof pr !== "string" || mo == null) continue;
      if (pr.includes("성장율")) continue;
      const ym4 = pr.match(/^(\d{4})-\d{2}-\d{2}$/);
      if (!ym4) continue;
      const month = String(mo).replace(/\s+/g, "");
      if (!/^\d{1,2}$/.test(month)) continue;
      const metric = normHistMetric(mr, "main");
      if (!metric) continue;
      cols.push({ metric, ym: `${ym4[1]}-${String(Number(month)).padStart(2, "0")}`, col: c });
    } else {
      const mr = rows[h - 2]?.[c];
      const ymRaw = rows[h - 1]?.[c];
      if (typeof mr !== "string" || ymRaw == null) continue;
      const ymStr = String(ymRaw).trim();
      if (!/^\d{4}-\d{2}$/.test(ymStr)) continue;
      const metric = normHistMetric(mr, "pyeong");
      if (!metric) continue;
      cols.push({ metric, ym: ymStr, col: c });
    }
  }
  if (cols.length === 0) return [];

  const out: HistLeaf[] = [];
  for (let i = h + 1; i < rows.length; i++) {
    const r = rows[i]; if (!r) continue;
    const gCode = r[groupCol], gName = r[groupCol + 1];
    const bCode = r[brandCol], bName = r[brandCol + 1];
    const sCode = r[storeCol], sName = r[storeCol + 1];
    // 소계·잡행 필터
    if (!bName || bCode === "결과" || bName === "지정되지 않음" || bCode === "#") continue;
    if (!sName || sCode === "결과" || sName === "전체 결과" || sCode === "#") continue;

    const division = divisionOf(String(gCode || ""));
    const cat = String(gName || "").trim();
    const brand = normalizeBrand(String(bName).trim());
    const store = normalizeStore(String(sName).trim());

    // ym별 지표 그룹
    const byYm = new Map<string, { sales?: number; gp?: number; area?: number; store_cnt?: number }>();
    for (const cd of cols) {
      const v = Number(r[cd.col] ?? 0);
      if (!v) continue;
      const e = byYm.get(cd.ym) ?? {};
      e[cd.metric] = v;
      byYm.set(cd.ym, e);
    }
    for (const [ym, v] of byYm) {
      out.push({ division, cat, brand, store, ym, ...v });
    }
  }
  return out;
}

/**
 * 5.특정(누적)_DB 파일 → (브랜드×지점×월) 이력 행.
 * 매출/이익은 "누적매출비교(브랜드)" 시트, 면적/매장수는 "26/25년 누적평당(브랜드)" 시트에서.
 * area_raw는 평·일(실면적 × 해당월 일수)로 변환해 저장.
 */
export function buildOfflineMonthlyHistRows(buf: ArrayBuffer): OfflineMonthlyHistRow[] {
  const wb = XLSX.read(buf, { type: "array" });
  const mainName = wb.SheetNames.find((n) => n.includes("누적매출비교") && n.includes("브랜드"));
  if (!mainName) throw new Error("‘누적매출비교(브랜드)’ 시트를 찾지 못했습니다. 5.특정(누적) 신규 포맷 파일인지 확인하세요.");
  const pyeong26 = wb.SheetNames.find((n) => n.includes("26년") && n.includes("누적평당") && n.includes("브랜드"));
  const pyeong25 = wb.SheetNames.find((n) => n.includes("25년") && n.includes("누적평당") && n.includes("브랜드"));

  const mainRows = parseHistSheet(wb.Sheets[mainName], "main");
  const pyeongRows = [
    ...parseHistSheet(wb.Sheets[pyeong26 ?? ""], "pyeong"),
    ...parseHistSheet(wb.Sheets[pyeong25 ?? ""], "pyeong"),
  ];

  // 면적/매장수 맵 (division|cat|brand|store|ym)
  const areaMap = new Map<string, { area?: number; store_cnt?: number }>();
  for (const r of pyeongRows) {
    const k = `${r.division}|${r.cat}|${r.brand}|${r.store}|${r.ym}`;
    const e = areaMap.get(k) ?? {};
    if (r.area != null) e.area = r.area;
    if (r.store_cnt != null) e.store_cnt = r.store_cnt;
    areaMap.set(k, e);
  }

  // (division, cat, brand, store, ym) 로 dedupe 하면서 sales/gp는 합산.
  // 중복 발생 케이스: ① BRAND_NAME_ALIAS/STORE_NAME_ALIAS 로 두 원본 표기가 같은 키로 붕괴
  // (예: "애슐리퀸즈"+"애슐리"), ② ERP 가 같은 (store, brand) 를 fit 등으로 여러 물리행으로 분할.
  // area_raw/store_cnt 는 areaMap 에서 같은 키로 조회되므로 첫 값 유지(중복 합산 시 2배 팽창 방지).
  // 단위 unique 제약(sales_offline_monthly_hist_division_cat_brand_store_ym_key) 위반 방지 필수.
  const merged = new Map<string, OfflineMonthlyHistRow>();
  for (const r of mainRows) {
    const sales = r.sales ?? 0;
    const gp = r.gp ?? 0;
    if (!sales && !gp) continue;
    const k = `${r.division}|${r.cat}|${r.brand}|${r.store}|${r.ym}`;
    const prev = merged.get(k);
    if (prev) {
      prev.sales += Math.round(sales);
      prev.gp += Math.round(gp);
      continue;
    }
    const a = areaMap.get(k);
    const days = daysInMonth(r.ym);
    merged.set(k, {
      division: r.division, cat: r.cat, brand: r.brand, store: r.store,
      year: r.ym.slice(0, 4), ym: r.ym,
      sales: Math.round(sales), gp: Math.round(gp),
      area_raw: round2((a?.area ?? 0) * days),
      store_cnt: Math.round(a?.store_cnt ?? 0),
    });
  }
  return [...merged.values()];
}

// ── 온라인 ───────────────────────────────────────────────────────
function parseMonthYm(sheetName: string): string | null {
  const m = sheetName.match(/(\d{2})년\s*(\d{1,2})월/);
  if (!m) return null;
  return `20${m[1]}-${String(m[2]).padStart(2, "0")}`;
}
function parseYear(sheetName: string): string | null {
  const m = sheetName.match(/(\d{2})년/);
  return m ? `20${m[1]}` : null;
}

/** 차원 컬럼 자동 감지 (지점/구매그룹/브랜드 헤더 위치). 시트별 순서 차이 대응. */
function detectDimCols(rows: Grid): { store: number; group: number; brand: number } {
  const labels = { store: /지점\s*\(.*\)/, group: /구매그룹\s*\(.*\)/, brand: /브랜드\s*\(.*\)/ };
  const found = { store: -1, group: -1, brand: -1 };
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const r = rows[i] || [];
    for (let c = 0; c < r.length; c++) {
      const v = r[c];
      if (typeof v !== "string") continue;
      const t = v.trim();
      if (found.store < 0 && labels.store.test(t)) found.store = c;
      if (found.group < 0 && labels.group.test(t)) found.group = c;
      if (found.brand < 0 && labels.brand.test(t)) found.brand = c;
    }
    if (found.store >= 0 && found.group >= 0 && found.brand >= 0) break;
  }
  return found;
}

/** 지점 시트 1개 → leaf 행. @throws 채널 헤더/컬럼을 못 찾으면 에러. */
function parseStoreSheet(ws: XLSX.WorkSheet): Omit<OnlineRow, "label">[] {
  const rows = toGrid(ws);
  const CHAN_RE = /쿠팡|네이버|11번가|G마켓|옥션|통합몰|하프클럽|E몰|패션플러스/;
  let chanRowIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 12); i++) {
    const r = rows[i] || [];
    if (r.some((v) => typeof v === "string" && CHAN_RE.test(v))) { chanRowIdx = i; break; }
  }
  if (chanRowIdx < 0) throw new Error("채널명 헤더 행을 찾지 못했습니다.");
  const chanRow = rows[chanRowIdx];
  const channels: Record<number, string> = {};
  for (let c = 0; c < chanRow.length; c++) {
    const v = chanRow[c];
    if (!v || typeof v !== "string") continue;
    const t = v.trim();
    if (!t || t === "지정되지 않음" || t === "결과" || t === "#") continue;
    if (!CHAN_RE.test(t)) continue;
    channels[c] = t;
  }
  if (Object.keys(channels).length === 0) throw new Error("채널 컬럼을 추출하지 못했습니다.");

  const dim = detectDimCols(rows);
  const storeCol = dim.store >= 0 ? dim.store + 1 : 1;
  const catCol   = dim.group >= 0 ? dim.group + 1 : 3;
  const bCodeCol = dim.brand >= 0 ? dim.brand     : 4;
  const bNameCol = dim.brand >= 0 ? dim.brand + 1 : 5;

  const out: Omit<OnlineRow, "label">[] = [];
  for (let i = chanRowIdx + 1; i < rows.length; i++) {
    const r = rows[i]; if (!r) continue;
    const store = r[storeCol], cat = r[catCol], bCode = r[bCodeCol], bName = r[bNameCol];
    if (!bName || !bCode || bCode === "결과") continue;
    if (!store || store === "전체 결과") continue;
    for (const [c, ch] of Object.entries(channels)) {
      const v = r[Number(c)];
      if (v == null || v === 0) continue;
      out.push({
        division: "패션",
        cat: String(cat || "").trim(),
        brand: normalizeBrand(String(bName).trim()),
        store: normalizeStore(String(store).trim()),
        channel: ch,
        sales: Math.round(Number(v)),
      });
    }
  }
  return out;
}

/**
 * 온라인 파일(8/9번) → 지점 시트별 leaf 행. mode 로 label 종류 결정.
 * @param mode "month" → label=ym('2026-06') · "cum" → label=year('2026')
 */
export function buildOnlineRows(buf: ArrayBuffer, mode: "month" | "cum"): OnlineRow[] {
  const wb = XLSX.read(buf, { type: "array" });
  const sheets = wb.SheetNames.filter((n) => n.includes("_지점"));
  if (sheets.length === 0) throw new Error("‘_지점’ 시트를 찾지 못했습니다. 올바른 온라인 파일인지 확인하세요.");
  const out: OnlineRow[] = [];
  for (const name of sheets) {
    const label = mode === "month" ? parseMonthYm(name) : parseYear(name);
    if (!label) continue;
    for (const r of parseStoreSheet(wb.Sheets[name])) out.push({ ...r, label });
  }
  return out;
}

// ── 키 충돌 시 합산 (dedupe) ─────────────────────────────────────
export function dedupe<T extends Record<string, unknown>>(rows: T[], keys: (keyof T)[], sumCols: (keyof T)[]): T[] {
  const m = new Map<string, T>();
  for (const r of rows) {
    const k = keys.map((c) => r[c]).join("|");
    const e = m.get(k);
    if (e) { for (const sc of sumCols) (e[sc] as number) += r[sc] as number; }
    else m.set(k, { ...r });
  }
  return [...m.values()];
}
