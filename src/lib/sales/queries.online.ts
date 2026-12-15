import "server-only";
import { createServiceClient } from "@/lib/supabase/service";

// 온라인 매출(9번 당월 / 8번 누적) 집계 — queries.ts 에서 분리(E4, 2026-12).
// 외부에서는 계속 "@/lib/sales/queries" 로 가져온다(재수출).

// ── 온라인(당월) 집계 ──
export interface OnlineRank {
  key: string;        // 브랜드명 또는 지점명
  cat?: string;       // 브랜드 랭킹일 때 복종
  s: number;          // 당월 매출
  ps: number;         // 전년동월 매출
  yoyPct: number;
  closed?: boolean;   // 퇴점: 전년 실적만 있고 올해 매출 없음
  byChannel: { channel: string; s: number }[];  // 채널별 (당월)
  bySub?: { key: string; s: number; closed?: boolean }[];   // 하위 분해 (브랜드→지점 등), closed=하위 단위 퇴점
}

/** 하위(지점/브랜드) 분해 — 올해 매출 + 전년에만 있던 항목(퇴점) 합쳐 정렬 */
function buildSub(curSub: Map<string, number>, prevSub?: Map<string, number>): { key: string; s: number; closed?: boolean }[] {
  const keys = new Set<string>([...curSub.keys(), ...(prevSub?.keys() ?? [])]);
  return [...keys].map((key) => {
    const s = curSub.get(key) ?? 0;
    const ps = prevSub?.get(key) ?? 0;
    return s === 0 && ps > 0 ? { key, s, closed: true } : { key, s };
  }).sort((a, b) => b.s - a.s);
}

interface OnlineRow { cat: string; brand: string; store: string; channel: string; ym: string; sales: number; }

// 26년 6월 ERP 익스포트부터 등장한 세분화 분류를 누적탭 기존 프레임으로 흡수.
// Why: 누적(8번) 파일은 아직 옛 분류를 쓰는 상태에서, 당월(9번)만 새 분류가 들어오면
// 두 탭의 채널/복종 행 구성이 달라져 사용자 혼란. 데이터는 보존하고 표시만 통합.
// How to apply: fetchOnline/fetchOnlineCum 응답 행에 일괄 적용.
const ONLINE_CHANNEL_ALIAS: Record<string, string> = {
  "패션플러스(중간정산)": "패션플러스",
};
const ONLINE_CAT_ALIAS: Record<string, string> = {
  "아동특(온)": "아동의류(특정매입)",
  "스포츠특(온)": "스포츠(특정)NC",
  "잡화특(온)": "잡화(특정매입)",
  "캐주얼특(온)": "캐쥬얼(특정매입)",
  "숙녀특(온)": "여성의류(특정)NC",
  "영캐특(온)": "영캐쥬얼(특정)2001",
  "신사특(온)": "남성의류(특정매입)",
};
function normalizeOnline<R extends { cat: string; channel: string }>(r: R): R {
  return {
    ...r,
    cat: ONLINE_CAT_ALIAS[r.cat] ?? r.cat,
    channel: ONLINE_CHANNEL_ALIAS[r.channel] ?? r.channel,
  };
}

async function fetchOnline(yms: string[]): Promise<OnlineRow[]> {
  const supabase = createServiceClient();
  // 페이지네이션 (Supabase 기본 1000행 제한 회피)
  const all: OnlineRow[] = [];
  let from = 0;
  const PAGE = 1000;
  for (;;) {
    const { data, error } = await supabase
      .from("sales_online_monthly")
      .select("cat,brand,store,channel,ym,sales")
      .in("ym", yms)
      .order("id", { ascending: true })   // 안정 정렬 — range 페이징 누락/중복 방지
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`sales_online_monthly: ${error.message}`);
    all.push(...((data ?? []) as OnlineRow[]).map(normalizeOnline));
    if (!data || data.length < PAGE) break;
    from += PAGE;
  }
  return all;
}

/**
 * 온라인 당월 집계 — 브랜드 랭킹 + 지점 랭킹 (전년동월비 포함)
 * @param ym 당월 'YYYY-MM'  @param prevYm 전년동월 'YYYY-MM'
 */
export async function getOnlineMonthImpl(ym: string, prevYm: string) {
  const rows = await fetchOnline([ym, prevYm]);

  function rank(
    keyOf: (r: OnlineRow) => string, withCat: boolean,
    subOf?: (r: OnlineRow) => string,
  ): OnlineRank[] {
    const cur = new Map<string, { s: number; cat: string; ch: Map<string, number>; sub: Map<string, number> }>();
    const prev = new Map<string, { s: number; cat: string }>();
    const prevSub = new Map<string, Map<string, number>>();   // 전년 하위(지점/브랜드) — 하위 퇴점 노출용
    for (const r of rows) {
      const k = keyOf(r);
      if (r.ym === ym) {
        const e = cur.get(k) ?? { s: 0, cat: r.cat, ch: new Map(), sub: new Map() };
        e.s += r.sales;
        e.ch.set(r.channel, (e.ch.get(r.channel) ?? 0) + r.sales);
        if (subOf) { const sk = subOf(r); e.sub.set(sk, (e.sub.get(sk) ?? 0) + r.sales); }
        cur.set(k, e);
      } else {
        const e = prev.get(k) ?? { s: 0, cat: r.cat };
        e.s += r.sales; prev.set(k, e);
        if (subOf) { let m = prevSub.get(k); if (!m) { m = new Map(); prevSub.set(k, m); } const sk = subOf(r); m.set(sk, (m.get(sk) ?? 0) + r.sales); }
      }
    }
    const out: OnlineRank[] = [];
    for (const [k, e] of cur) {
      const ps = prev.get(k)?.s ?? 0;
      out.push({
        key: k,
        cat: withCat ? e.cat : undefined,
        s: e.s, ps,
        yoyPct: ps ? +((e.s - ps) / ps * 100).toFixed(1) : 0,
        byChannel: [...e.ch.entries()].map(([channel, s]) => ({ channel, s })).sort((a, b) => b.s - a.s),
        bySub: subOf ? buildSub(e.sub, prevSub.get(k)) : undefined,
      });
    }
    // 퇴점: 전년에만 있고 올해 없는 항목
    for (const [k, pv] of prev) {
      if (cur.has(k)) continue;
      out.push({
        key: k, cat: withCat ? pv.cat : undefined,
        s: 0, ps: pv.s, yoyPct: -100, closed: true,
        byChannel: [], bySub: subOf ? [] : undefined,
      });
    }
    return out.sort((a, b) => b.s - a.s);
  }

  // 채널 / 복종 전체 합계 (당월/전년)
  const chTotals = new Map<string, { s: number; ps: number }>();
  const catTotals = new Map<string, { s: number; ps: number }>();
  for (const r of rows) {
    const ch = chTotals.get(r.channel) ?? { s: 0, ps: 0 };
    const ca = catTotals.get(r.cat) ?? { s: 0, ps: 0 };
    if (r.ym === ym) { ch.s += r.sales; ca.s += r.sales; }
    else { ch.ps += r.sales; ca.ps += r.sales; }
    chTotals.set(r.channel, ch); catTotals.set(r.cat, ca);
  }

  const total = rows.filter((r) => r.ym === ym).reduce((t, r) => t + r.sales, 0);
  const prevTotal = rows.filter((r) => r.ym === prevYm).reduce((t, r) => t + r.sales, 0);

  return {
    ym, prevYm, total, prevTotal,
    yoyPct: prevTotal ? +((total - prevTotal) / prevTotal * 100).toFixed(1) : 0,
    brands: rank((r) => r.brand, true, (r) => r.store),   // 브랜드 → 지점 분해
    stores: rank((r) => r.store, false, (r) => r.brand),  // 지점 → 브랜드 분해
    channels: [...chTotals.entries()]
      .map(([channel, v]) => ({ channel, ...v, yoyPct: v.ps ? +((v.s - v.ps) / v.ps * 100).toFixed(1) : 0 }))
      .sort((a, b) => b.s - a.s),
    cats: [...catTotals.entries()]
      .map(([cat, v]) => ({ cat, ...v, yoyPct: v.ps ? +((v.s - v.ps) / v.ps * 100).toFixed(1) : 0 }))
      .sort((a, b) => b.s - a.s),
  };
}

/** 온라인 가용 월 목록 (최신순) — order로 확정 선택, 1000행 제한 영향 없음 */
export async function getOnlineMeta() {
  const supabase = createServiceClient();
  // 최신 월
  const { data: latest } = await supabase
    .from("sales_online_monthly").select("ym").order("ym", { ascending: false }).limit(1);
  // 가장 오래된 월
  const { data: earliest } = await supabase
    .from("sales_online_monthly").select("ym").order("ym", { ascending: true }).limit(1);
  const max = latest?.[0]?.ym ?? null;
  const min = earliest?.[0]?.ym ?? null;
  // 구간 내 distinct는 별도 필요 없음 — 현재 UI는 최신월만 사용
  const yms = max ? (min && min !== max ? [max, min] : [max]) : [];
  return { yms, hasData: !!max };
}

// ── 온라인 누적 (연 단위, 8번 탭) ──
interface OnlineCumRow { cat: string; brand: string; store: string; channel: string; year: string; sales: number; }

async function fetchOnlineCum(years: string[]): Promise<OnlineCumRow[]> {
  const supabase = createServiceClient();
  const all: OnlineCumRow[] = [];
  let from = 0;
  const PAGE = 1000;
  for (;;) {
    const { data, error } = await supabase
      .from("sales_online_cum")
      .select("cat,brand,store,channel,year,sales")
      .in("year", years)
      .order("id", { ascending: true })   // 안정 정렬 — range 페이징 누락/중복 방지
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`sales_online_cum: ${error.message}`);
    all.push(...((data ?? []) as OnlineCumRow[]).map(normalizeOnline));
    if (!data || data.length < PAGE) break;
    from += PAGE;
  }
  return all;
}

// 누적에서 제외할 채널 (운영 종료/미사용 — 데이터가 들어와도 무시)
// "지정되지 않음": 채널 미지정 잡행 — 당월 ETL은 이미 거름. 누적도 동일하게 제외해서 두 탭 표시 일치.
const EXCLUDED_CUM_CHANNELS = new Set(["옥션", "G마켓", "지정되지 않음"]);

/**
 * 온라인 누적 집계 — 브랜드/지점 랭킹 (전년 누적비)
 * @param year '2026'  @param prevYear '2025'
 */
export async function getOnlineCumulativeImpl(year: string, prevYear: string) {
  const rows = (await fetchOnlineCum([year, prevYear]))
    .filter((r) => !EXCLUDED_CUM_CHANNELS.has(r.channel));

  function rank(
    keyOf: (r: OnlineCumRow) => string, withCat: boolean,
    subOf?: (r: OnlineCumRow) => string,
  ): OnlineRank[] {
    const cur = new Map<string, { s: number; cat: string; ch: Map<string, number>; sub: Map<string, number> }>();
    const prev = new Map<string, { s: number; cat: string }>();
    const prevSub = new Map<string, Map<string, number>>();   // 전년 하위 — 하위 퇴점 노출용
    for (const r of rows) {
      const k = keyOf(r);
      if (r.year === year) {
        const e = cur.get(k) ?? { s: 0, cat: r.cat, ch: new Map(), sub: new Map() };
        e.s += r.sales;
        e.ch.set(r.channel, (e.ch.get(r.channel) ?? 0) + r.sales);
        if (subOf) { const sk = subOf(r); e.sub.set(sk, (e.sub.get(sk) ?? 0) + r.sales); }
        cur.set(k, e);
      } else {
        const e = prev.get(k) ?? { s: 0, cat: r.cat };
        e.s += r.sales; prev.set(k, e);
        if (subOf) { let m = prevSub.get(k); if (!m) { m = new Map(); prevSub.set(k, m); } const sk = subOf(r); m.set(sk, (m.get(sk) ?? 0) + r.sales); }
      }
    }
    const out: OnlineRank[] = [];
    for (const [k, e] of cur) {
      const ps = prev.get(k)?.s ?? 0;
      out.push({
        key: k, cat: withCat ? e.cat : undefined,
        s: e.s, ps, yoyPct: ps ? +((e.s - ps) / ps * 100).toFixed(1) : 0,
        byChannel: [...e.ch.entries()].map(([channel, s]) => ({ channel, s })).sort((a, b) => b.s - a.s),
        bySub: subOf ? buildSub(e.sub, prevSub.get(k)) : undefined,
      });
    }
    // 퇴점: 전년에만 있고 올해 없는 항목
    for (const [k, pv] of prev) {
      if (cur.has(k)) continue;
      out.push({
        key: k, cat: withCat ? pv.cat : undefined,
        s: 0, ps: pv.s, yoyPct: -100, closed: true,
        byChannel: [], bySub: subOf ? [] : undefined,
      });
    }
    return out.sort((a, b) => b.s - a.s);
  }

  const chTotals = new Map<string, { s: number; ps: number }>();
  const catTotals = new Map<string, { s: number; ps: number }>();
  for (const r of rows) {
    const ch = chTotals.get(r.channel) ?? { s: 0, ps: 0 };
    const ca = catTotals.get(r.cat) ?? { s: 0, ps: 0 };
    if (r.year === year) { ch.s += r.sales; ca.s += r.sales; }
    else { ch.ps += r.sales; ca.ps += r.sales; }
    chTotals.set(r.channel, ch); catTotals.set(r.cat, ca);
  }
  const total = rows.filter((r) => r.year === year).reduce((t, r) => t + r.sales, 0);
  const prevTotal = rows.filter((r) => r.year === prevYear).reduce((t, r) => t + r.sales, 0);

  return {
    year, prevYear, total, prevTotal,
    yoyPct: prevTotal ? +((total - prevTotal) / prevTotal * 100).toFixed(1) : 0,
    brands: rank((r) => r.brand, true, (r) => r.store),
    stores: rank((r) => r.store, false, (r) => r.brand),
    channels: [...chTotals.entries()]
      .map(([channel, v]) => ({ channel, ...v, yoyPct: v.ps ? +((v.s - v.ps) / v.ps * 100).toFixed(1) : 0 }))
      .sort((a, b) => b.s - a.s),
    cats: [...catTotals.entries()]
      .map(([cat, v]) => ({ cat, ...v, yoyPct: v.ps ? +((v.s - v.ps) / v.ps * 100).toFixed(1) : 0 }))
      .sort((a, b) => b.s - a.s),
  };
}

/** 온라인 누적 가용 연도 (최신순) — order로 확정 선택 */
export async function getOnlineCumMeta() {
  const supabase = createServiceClient();
  const { data: latest } = await supabase
    .from("sales_online_cum").select("year").order("year", { ascending: false }).limit(1);
  const { data: earliest } = await supabase
    .from("sales_online_cum").select("year").order("year", { ascending: true }).limit(1);
  const max = latest?.[0]?.year ?? null;
  const min = earliest?.[0]?.year ?? null;
  const years = max ? (min && min !== max ? [max, min] : [max]) : [];
  return { years, hasData: !!max };
}

