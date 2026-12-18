// 라이프스타일 부문 주간 실적 보고서 (V5) — A4 가로 인쇄용 단독 HTML.
// 누적(scope=cum)이면 같은 틀로 "누적/연간 마감 보고서" — 주간 비교·월말 예상 대신 분기·반기 실적.
// 화면에서 바로 읽고, 필요할 때만 상단 버튼으로 PDF 저장(브라우저 인쇄 → PDF).
// 숫자는 서버 계산(LifestyleReport)을 그대로 쓰고 여기서는 표시·문장만 만든다.
// 문자열은 전부 escapeHtml 을 거친다(브랜드·지점명·코멘트 HTML 주입 차단). 외부 리소스 0건.

import { commentKey, computeProjection, monthSalesFromTrend, topMovers, trendPeriods, type LifestyleReport, type LifestyleTrend, type Mover, type ReportComment, type WeekDelta } from "./lifestyleReportCore";
import { growthBg, LIFESTYLE_COLORS } from "./export-lifestyle-html";
import { daysInMonth } from "./periods";

export interface WeeklyReportInput {
  report: LifestyleReport;
  trend: LifestyleTrend | null;
  /** "전체" | "모던하우스 제외" */
  variant: string;
  generatedAt: string;
}

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const eok = (n: number) => (n / 1e8).toFixed(1);
const eokS = (n: number) => `${n >= 0 ? "+" : ""}${(n / 1e8).toFixed(1)}`;
const mil = (n: number) => Math.round(n / 1e6).toLocaleString("ko-KR");
const milS = (n: number) => `${n > 0 ? "+" : ""}${mil(n)}`;
const won = (n: number) => Math.round(n).toLocaleString("ko-KR");
const pctS = (n: number) => `${n >= 0 ? "+" : ""}${n}%`;
const tone = (n: number | null) => (n == null ? "mut" : n > 0 ? "up" : n < 0 ? "dn" : "mut");

export function weeklyReportFilename(r: LifestyleReport, variant: string): string {
  const v = variant === "전체" ? "" : `_${variant.replace(/\s+/g, "")}`;
  if (r.scope === "cum") {
    const m = r.through ? Number(r.through.slice(5, 7)) : null;
    return `라이프스타일_${m === 12 ? "연간마감" : "누적"}보고_${r.period}${m && m < 12 ? `_1-${m}월` : ""}${v}.html`;
  }
  return `라이프스타일_주간보고_${r.curLabel}_${r.days}일${v}.html`;
}

/** 보고서 제목 — 당월: 주간 실적 보고 / 누적: 연간 마감(12월) 또는 누적 실적 보고 */
export function reportTitle(r: LifestyleReport): string {
  if (r.scope !== "cum") return "라이프스타일 부문 주간 실적 보고";
  return `라이프스타일 부문 ${r.period}년 ${r.through?.endsWith("-12") ? "연간 마감" : "누적"} 실적 보고`;
}

/** 총평 자동 문장 — 담당자 총평이 없을 때 첫 줄 */
export function autoSummary(r: LifestyleReport): string {
  const t = r.totals;
  const parts: string[] = [];
  parts.push(`${r.periodNote} 매출 ${eok(t.salesCur)}억, 전년 대비 ${pctS(t.salesGrowthPct)}(${eokS(t.salesDelta)}억).`);
  if (r.week) {
    const w = r.week.total;
    parts.push(`이번 주(${r.week.beforeDays + 1}~${r.week.nowDays}일) 매출 ${eok(w.weekCur)}억으로 전년 같은 구간 대비 ${pctS(w.weekGrowthPct)}, 누적 전년비는 ${w.yoyDeltaPp >= 0 ? "개선" : "악화"} ${Math.abs(w.yoyDeltaPp).toFixed(1)}%p.`);
  }
  const m = topMovers(r, "brand", 2);
  if (m.up.length) parts.push(`상승 주도: ${m.up.map((x) => `${x.label}(${milS(x.delta)}백만)`).join(", ")}.`);
  if (m.down.length) parts.push(`하락: ${m.down.map((x) => `${x.label}(${milS(x.delta)}백만)`).join(", ")}.`);
  parts.push(`일평당매출 ${won(t.dppCur)}원(${pctS(t.dppGrowthPct)}).`);
  return parts.join(" ");
}

function weekCell(d?: WeekDelta): string {
  // 비교 불가(전년 없음 0/0) 또는 퇴점(−100% 유지)은 변화 표시 안 함
  if (!d || (d.yoyBefore === 0 && d.yoyNow === 0) || (d.yoyBefore === -100 && d.yoyNow === -100)) return `<td class="r mut">—</td>`;
  const v = d.yoyDeltaPp;
  return `<td class="r ${tone(v)}"><b>${v > 0 ? "▲" : v < 0 ? "▼" : ""}${Math.abs(v).toFixed(1)}%p</b></td>`;
}
function yoyCell(pct: number, isNew: boolean): string {
  if (isNew) return `<td class="r nw" style="background:${growthBg(null, "new")}"><b>신규</b></td>`;
  return `<td class="r ${tone(pct)}" style="background:${growthBg(pct)}"><b>${pctS(pct)}</b></td>`;
}
function commentCell(c?: ReportComment): string {
  return `<td class="cm">${c ? esc(c.body) : ""}</td>`;
}

function moverTable(title: string, rows: Mover[], mode: "delta" | "dpp" | "week"): string {
  const body = rows.length === 0
    ? `<tr><td colspan="4" class="mut">해당 없음</td></tr>`
    : rows.map((x, i) => {
      const v = mode === "delta" ? x.delta : mode === "dpp" ? (x.dppGrowthPct ?? 0) : (x.weekDeltaPp ?? 0);
      const main = mode === "delta" ? `${milS(x.delta)}` : mode === "dpp" ? pctS(x.dppGrowthPct ?? 0) : `${(x.weekDeltaPp ?? 0).toFixed(1)}%p`;
      return `<tr><td class="mut">${i + 1}</td><td class="l"><b>${esc(x.label)}</b>${x.tag ? ` <span class="tag ${x.tag === "신규" ? "new" : "closed"}">${x.tag}</span>` : ""}</td>`
        + `<td class="r mut">${mil(x.salesPrev)}→${mil(x.salesCur)}</td><td class="r ${tone(v)}"><b>${main}</b></td></tr>`;
    }).join("");
  const unit = mode === "delta" ? "증감(백만)" : mode === "dpp" ? "일평당 전년비" : "전년비 변화";
  return `<div class="mv"><p class="h">${esc(title)}</p><table><thead><tr><th>#</th><th class="l">대상</th><th>매출 전→당(백만)</th><th>${unit}</th></tr></thead><tbody>${body}</tbody></table></div>`;
}

export function renderWeeklyReportHtml({ report: r, trend, variant, generatedAt }: WeeklyReportInput): string {
  const t = r.totals, d = r.decomposition, w = r.week;
  const isCum = r.scope === "cum";
  const stamp = new Date(generatedAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });
  const cmap = new Map((r.comments ?? []).map((c) => [commentKey(c.targetType, c.targetKey), c]));
  const summary = cmap.get(commentKey("summary", ""));
  const variantNote = variant === "전체" ? "" : ` · ${variant}`;
  const title = reportTitle(r);
  const sub = `${r.curLabel} · ${r.periodNote} · 전년 동기(${r.prevLabel}) 대비${variantNote}`;
  const head = (no: number, name: string) =>
    `<div class="ph"><span class="pt">${esc(title)}</span><span class="pn">${esc(sub)} · ${no}/5 ${esc(name)}</span></div>`;

  // ── P1 요약 ──
  const kpi = (label: string, v: string, prev: string, pct: number, extra = "") =>
    `<div class="kpi"><p class="t">${label}</p><p class="v">${v}</p><p class="p">전년 ${prev} <b class="${tone(pct)}">(${pctS(pct)})</b>${extra}</p></div>`;
  const g = { newExpand: d.newStore + d.existingArea, existing: d.existingEff, closed: d.closedStore };
  const bars = [["신규출점(평수증가 포함)", g.newExpand, LIFESTYLE_COLORS.newExpand], ["기존점 매출", g.existing, LIFESTYLE_COLORS.existing],
    ...(g.closed ? [["퇴점", g.closed, LIFESTYLE_COLORS.closed]] : [])] as [string, number, string][];
  const bmax = Math.max(1, ...bars.map((b) => Math.abs(b[1])));
  const barHtml = bars.map(([l, v, c]) =>
    `<div class="bar"><span class="bl">${l}</span><span class="bt"><i style="width:${(Math.abs(v) / bmax) * 100}%;background:${c}"></i></span><span class="bv">${eokS(v)}억</span></div>`).join("");
  const series = r.series ?? [];
  const seriesHtml = series.length
    ? `<table class="sm"><thead><tr><th class="l">누적 구간</th><th>매출</th><th>전년</th><th>전년비</th><th>일평당</th><th>일평당 전년비</th></tr></thead><tbody>${
      series.map((p) => `<tr><td class="l"><b>1~${p.days}일</b></td><td class="r">${eok(p.salesCur)}억</td><td class="r mut">${eok(p.salesPrev)}억</td><td class="r ${tone(p.growthPct)}"><b>${pctS(p.growthPct)}</b></td><td class="r">${won(p.dppCur)}</td><td class="r ${tone(p.dppGrowthPct)}">${pctS(p.dppGrowthPct)}</td></tr>`).join("")
    }</tbody></table>`
    : `<p class="mut">이번 달 업로드 이력이 아직 없습니다.</p>`;
  const weekHtml = isCum ? "" : w
    ? `<div class="kpis3">
        <div class="kpi"><p class="t">이번 주 매출 (${w.beforeDays + 1}~${w.nowDays}일)</p><p class="v">${eok(w.total.weekCur)}억</p><p class="p">전년 같은 구간 ${eok(w.total.weekPrev)}억 <b class="${tone(w.total.weekGrowthPct)}">(${pctS(w.total.weekGrowthPct)})</b></p></div>
        <div class="kpi"><p class="t">누적 전년비 변화</p><p class="v">${pctS(w.total.yoyBefore)} → ${pctS(w.total.yoyNow)}</p><p class="p"><b class="${tone(w.total.yoyDeltaPp)}">${w.total.yoyDeltaPp >= 0 ? "개선" : "악화"} ${Math.abs(w.total.yoyDeltaPp).toFixed(1)}%p</b></p></div>
        <div class="kpi"><p class="t">일평당매출 (누적)</p><p class="v">${won(w.dppBefore)} → ${won(w.dppNow)}</p><p class="p">원/평·일</p></div>
      </div>`
    : `<p class="note">지난주 대비는 같은 달 두 번째 업로드부터 표시됩니다.</p>`;
  // V7 월말 예상 (당월·월 중간일 때만)
  const proj = isCum ? null : computeProjection(r, daysInMonth(r.curLabel), monthSalesFromTrend(trend, r.prevLabel));
  const projHtml = proj && proj.days < proj.monthDays
    ? `<p class="note">월말 예상(${proj.days}/${proj.monthDays}일, 참고용): 전년 패턴 보정 <b>${proj.pattern != null ? `${eok(proj.pattern)}억` : "—"}</b>${proj.patternYoy != null ? ` <b class="${tone(proj.patternYoy)}">(${pctS(proj.patternYoy)})</b>` : ""}`
      + ` · 단순 일평균 ${eok(proj.simple)}억${proj.simpleYoy != null ? ` (${pctS(proj.simpleYoy)})` : ""}`
      + ` · 전년 같은 달 실적 ${proj.prevFull != null ? `${eok(proj.prevFull)}억` : "없음"}</p>`
    : "";
  const trendHtml = trend
    ? (() => {
      const mx = Math.max(1, ...trend.months.map((m) => Math.max(m.s1 ?? 0, m.s0 ?? 0)));
      return `<div class="tr">${trend.months.map((m) => `<span class="tm"><i style="height:${((m.s0 ?? 0) / mx) * 100}%;background:#cbd5e1"></i><i style="height:${((m.s1 ?? 0) / mx) * 100}%;background:#0a0a0a"></i></span>`).join("")}</div>
        <div class="tl">${trend.months.map((m) => `<span>${m.m}월</span>`).join("")}</div>
        <p class="mut sm2">월별 매출 ${trend.prevYear}(회색) vs ${trend.year}(검정) · 월별 이력 기준</p>`;
    })()
    : "";
  // 누적: 분기·반기·연간 (월별 이력 — 같은 연도일 때만)
  const periods = isCum && trend && trend.year === r.period ? trendPeriods(trend) : [];
  const periodHtml = periods.length
    ? `<table class="sm"><thead><tr><th class="l">기간</th><th>${esc(trend!.year)}</th><th>${esc(trend!.prevYear)} 같은 달</th><th>증감</th><th>전년비</th></tr></thead><tbody>${
      periods.map((p) => `<tr${p.label === "연간" ? ` style="background:#fef9c3"` : ""}><td class="l"><b>${p.label}</b>${p.partial ? ` <span class="mut">(${p.months[0]}~${p.months[p.months.length - 1]}월)</span>` : ""}</td>`
        + `<td class="r">${eok(p.s1)}억</td><td class="r mut">${eok(p.s0)}억</td><td class="r">${eokS(p.s1 - p.s0)}억</td>`
        + `<td class="r ${tone(p.growthPct)}"><b>${p.growthPct == null ? "—" : pctS(p.growthPct)}</b></td></tr>`).join("")
    }</tbody></table>`
    : `<p class="mut">월별 이력(5·M) 업로드 후 분기·반기 실적이 표시됩니다.</p>`;
  const p1 = `<section class="page">${head(1, "요약")}
    <div class="sumbox"><p class="h">총평${summary ? ` · ${esc(summary.authorName ?? "")}` : " · 자동 작성"}</p><p class="s">${esc(summary?.body ?? autoSummary(r))}</p></div>
    <div class="kpis">
      ${kpi("매출", `${eok(t.salesCur)}억`, `${eok(t.salesPrev)}억`, t.salesGrowthPct)}
      ${kpi("일평당매출 (원/평·일)", won(t.dppCur), won(t.dppPrev), t.dppGrowthPct)}
      ${kpi("전용면적", `${t.areaCur.toLocaleString()}평`, `${t.areaPrev.toLocaleString()}평`, t.areaGrowthPct)}
      ${kpi("지점 수", `${t.storeCur}곳`, `${t.storePrev}곳`, t.storePrev ? Math.round(((t.storeCur - t.storePrev) / t.storePrev) * 1000) / 10 : 0, ` · 신규 ${t.storeNew} · 퇴점 ${t.storeClosed}`)}
    </div>
    ${weekHtml}
    ${projHtml}
    <div class="two">
      <div class="box"><p class="h">매출 증감 분해 (총 ${eokS(d.total)}억)</p>${barHtml}
        <p class="mut sm2">기존점 ${d.existingCount - d.areaUnknownCount}곳 동일면적 매출 ${pctS(d.existingDppGrowthPct)}</p></div>
      <div class="box"><p class="h">${isCum ? "분기·반기 실적 (월별 이력, 같은 달끼리)" : "주차별 누적 추이"}</p>${isCum ? periodHtml : seriesHtml}${trendHtml}</div>
    </div>
  </section>`;

  // ── P2 브랜드별 ──
  const brands = r.brands.filter((b) => b.salesCur > 0 || b.salesPrev > 0).slice(0, 25);
  const p2 = `<section class="page">${head(2, "브랜드별 실적")}
    <table class="grid"><thead><tr><th class="l">브랜드</th><th>지점(전→당)</th><th>매출(백만)</th><th>전년비</th><th>일평당(원)</th><th>일평당 전년비</th><th>신규출점</th><th>기존점매출</th>${isCum ? "" : "<th>지난주 대비</th>"}<th class="l">코멘트</th></tr></thead><tbody>${
      brands.map((b) => `<tr><td class="l"><b>${esc(b.brand)}</b></td><td class="r mut">${b.storesPrev}→${b.storesCur}</td><td class="r"><b>${mil(b.salesCur)}</b></td>${yoyCell(b.salesGrowthPct, b.salesPrev <= 0)}`
        + `<td class="r">${b.dppCur ? won(b.dppCur) : "—"}</td>${b.dppPrev && b.dppCur ? yoyCell(b.dppGrowthPct, false) : `<td class="r mut">—</td>`}`
        + `<td class="r ${b.newExpand ? "nw" : "mut"}">${b.newExpand ? milS(b.newExpand) : "—"}</td><td class="r ${tone(b.existing)}">${b.existing ? milS(b.existing) : "—"}</td>`
        + `${isCum ? "" : weekCell(r.week?.brands[b.brand])}${commentCell(cmap.get(commentKey("brand", b.brand)))}</tr>`).join("")
    }</tbody></table>
    <p class="mut sm2">매출 상위 ${brands.length}개 브랜드 · 전체 ${r.brands.length}개 · 금액 백만원 · 칸 색 = 전년 대비 성장(초록)/하락(빨강)</p>
  </section>`;

  // ── P3 지점별 ──
  const KL = { existing: "기존", new: "신규", closed: "퇴점" } as const;
  const p3 = `<section class="page">${head(3, "지점별 실적")}
    <table class="grid"><thead><tr><th class="l">지점</th><th>구분</th><th>매출(백만)</th><th>전년비</th><th>일평당(원)</th><th>일평당 전년비</th><th>면적(전→당, 평)</th>${isCum ? "" : "<th>지난주 대비</th>"}<th class="l">코멘트</th></tr></thead><tbody>${
      r.stores.map((s) => `<tr class="${s.kind === "closed" ? "dim" : ""}"><td class="l"><b>${esc(s.store)}</b>${s.areaUnknown ? ` <span class="tag">면적?</span>` : ""}</td><td class="c"><span class="tag ${s.kind}">${KL[s.kind]}</span></td>`
        + `<td class="r"><b>${mil(s.salesCur)}</b></td>${s.kind === "closed" ? `<td class="r mut">퇴점</td>` : yoyCell(s.salesGrowthPct, s.kind === "new")}`
        + `<td class="r">${s.dppCur ? won(s.dppCur) : "—"}</td>${s.kind === "existing" && s.dppPrev && s.dppCur ? yoyCell(s.dppGrowthPct, false) : `<td class="r mut">—</td>`}`
        + `<td class="r mut">${s.areaPrev.toLocaleString()}→${s.areaCur.toLocaleString()}</td>${isCum ? "" : weekCell(r.week?.stores[s.store])}${commentCell(cmap.get(commentKey("store", s.store)))}</tr>`).join("")
    }</tbody></table>
  </section>`;

  // ── P4 매트릭스 ──
  const mb = r.brands.filter((b) => b.salesCur > 0).slice(0, 15).map((b) => b.brand);
  const ms = r.stores.filter((s) => s.salesCur > 0).slice(0, 14).map((s) => s.store);
  const cell = new Map(r.cells.map((c) => [`${c.brand}|${c.store}`, c]));
  const p4 = `<section class="page">${head(4, "브랜드×지점 일평당매출")}
    <table class="mx"><thead><tr><th class="l">브랜드 \\ 지점</th>${ms.map((s) => `<th>${esc(s.replace(/점$/, ""))}</th>`).join("")}</tr></thead><tbody>${
      mb.map((b) => `<tr><td class="l"><b>${esc(b.length > 12 ? `${b.slice(0, 12)}…` : b)}</b></td>${ms.map((s) => {
        const c = cell.get(`${b}|${s}`);
        if (!c) return `<td></td>`;
        if (c.kind === "closed") return `<td style="background:${growthBg(null, "closed")}" class="mut">퇴점</td>`;
        return `<td style="background:${growthBg(c.salesGrowthPct, c.kind)}">${c.dppCur ? (c.dppCur / 1000).toFixed(1) : "—"}</td>`;
      }).join("")}</tr>`).join("")
    }</tbody></table>
    <p class="mut sm2">칸 숫자 = 일평당매출(천원/평·일) · 칸 색 = 매출 전년비(초록 성장 / 빨강 하락, ±30%에서 최대 · 보라 신규 · 회색 퇴점) · 매출 상위 브랜드 ${mb.length} × 지점 ${ms.length}</p>
  </section>`;

  // ── P5 성장·하락 + 코멘트 모음 ──
  const mBrand = topMovers(r, "brand", 8), mCell = topMovers(r, "cell", 8);
  const notes = (r.comments ?? []).filter((c) => c.targetType !== "summary");
  const p5 = `<section class="page">${head(5, "성장·하락 TOP")}
    <div class="mvs">
      ${moverTable("▲ 브랜드 매출 증가 TOP", mBrand.up, "delta")}
      ${moverTable("▼ 브랜드 매출 감소 TOP", mBrand.down, "delta")}
      ${moverTable("▼ 브랜드×지점 일평당 하락 TOP", mCell.dppDown, "dpp")}
      ${r.week ? moverTable(`▼ 지난주 대비 전년비 악화 TOP (브랜드)`, mBrand.weekWorse, "week") : moverTable("▼ 브랜드×지점 매출 감소 TOP", mCell.down, "delta")}
    </div>
    ${notes.length ? `<div class="box"><p class="h">담당자 코멘트</p><ul class="notes">${notes.map((c) =>
      `<li><b>${c.targetType === "brand" ? "브랜드" : "지점"} · ${esc(c.targetKey)}</b> — ${esc(c.body)} <span class="mut">(${esc(c.authorName ?? "")})</span></li>`).join("")}</ul></div>` : ""}
  </section>`;

  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} ${esc(isCum ? r.periodNote : `${r.curLabel} ${r.days}일`)}</title>
<style>
@page{size:A4 landscape;margin:9mm}
*{box-sizing:border-box} body{margin:0;background:#e9e5d6;color:#0a0a0a;font-family:-apple-system,"Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;font-size:11px;line-height:1.45;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.bar0{position:sticky;top:0;z-index:5;display:flex;gap:8px;align-items:center;justify-content:center;padding:10px;background:#0a0a0a;color:#fff;font-weight:800;font-size:12px}
.bar0 button{border:2px solid #fff;background:#fde047;color:#0a0a0a;font:inherit;font-weight:800;padding:5px 12px;cursor:pointer}
.bar0 .ghost{background:transparent;color:#fff}
.page{width:277mm;min-height:190mm;margin:12px auto;background:#fff;padding:9mm;box-shadow:0 2px 10px rgba(0,0,0,.15);page-break-after:always;break-after:page}
.page:last-child{page-break-after:auto;break-after:auto}
.ph{display:flex;justify-content:space-between;align-items:baseline;border-bottom:3px solid #0a0a0a;padding-bottom:4px;margin-bottom:8px}
.pt{font-size:15px;font-weight:800} .pn{font-size:10px;font-weight:700;color:#0a0a0a99}
.h{font-size:10px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:#0a0a0aa6;margin:0 0 5px}
.sumbox{border:2.5px solid #0a0a0a;background:#fef9c3;padding:8px 10px;margin-bottom:8px} .sumbox .s{margin:0;font-size:12.5px;font-weight:700}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:6px} .kpis3{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:6px}
.kpi{border:2px solid #0a0a0a;padding:6px 8px} .kpi .t{margin:0;font-size:9.5px;font-weight:800;color:#0a0a0a99}
.kpi .v{margin:1px 0;font-family:ui-monospace,Menlo,monospace;font-size:17px;font-weight:800} .kpi .p{margin:0;font-size:10px;font-weight:700;color:#0a0a0a88}
.note{border:1.5px dashed #0a0a0a55;padding:5px 8px;font-weight:700;color:#0a0a0a88;margin:0 0 6px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:8px} .box{border:2px solid #0a0a0a;padding:7px 9px}
.bar{display:flex;align-items:center;gap:6px;margin:4px 0} .bl{width:120px;font-weight:700;font-size:10px} .bt{flex:1;height:12px;border:1.5px solid #0a0a0a;position:relative} .bt i{position:absolute;left:0;top:0;bottom:0}
.bv{width:56px;text-align:right;font-family:ui-monospace,Menlo,monospace;font-weight:800}
table{width:100%;border-collapse:collapse} th{background:#0a0a0a;color:#fff;font-size:9.5px;padding:3px 5px;text-align:right;white-space:nowrap} th.l{text-align:left}
td{padding:2.5px 5px;border-bottom:1px solid #e5e7eb;font-variant-numeric:tabular-nums;white-space:nowrap} td.l{text-align:left} td.c{text-align:center} td.r{text-align:right;font-family:ui-monospace,Menlo,monospace}
td.cm{white-space:normal;max-width:70mm;font-size:9.5px;color:#334155}
table.sm th{background:#F1ECDB;color:#0a0a0a} .sm2{font-size:9.5px;margin:4px 0 0}
table.grid td{font-size:10px} tr.dim{opacity:.55}
.mx th{font-size:8.5px;padding:3px 2px;text-align:center} .mx td{font-family:ui-monospace,Menlo,monospace;font-size:9.5px;text-align:center;border:1px solid #f1f5f9;padding:3px 2px} .mx td.l{text-align:left;font-family:inherit}
.mvs{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px} .mv{border:2px solid #0a0a0a;padding:6px 8px} .mv th{background:#F1ECDB;color:#0a0a0a}
.tr{display:grid;grid-template-columns:repeat(12,1fr);gap:3px;align-items:end;height:48px;border-bottom:1.5px solid #0a0a0a;margin-top:8px} .tm{display:flex;gap:1px;align-items:end;height:100%} .tm i{flex:1;display:block}
.tl{display:grid;grid-template-columns:repeat(12,1fr);gap:3px;font-size:8.5px;text-align:center;color:#0a0a0a88}
.up{color:#0d9e6e} .dn{color:#e53e3e} .nw{color:#7c3aed} .mut{color:#94a3b8}
.tag{border:1px solid #0a0a0a;padding:0 3px;font-size:8.5px;font-weight:800} .tag.new{background:#ddd6fe} .tag.closed{background:#fecdd3}
.notes{margin:0;padding-left:16px} .notes li{margin:2px 0}
@media print{body{background:#fff} .bar0{display:none} .page{margin:0;box-shadow:none;width:auto;min-height:0;padding:0}}
</style></head><body>
<div class="bar0">${isCum ? "마감" : "주간"} 보고서 미리보기 · ${esc(sub)} · 작성 ${esc(stamp)}
  <button type="button" onclick="window.print()">🖨 PDF로 저장</button>
  <button type="button" class="ghost" onclick="window.close()">닫기</button></div>
${p1}${p2}${p3}${p4}${p5}
</body></html>`;
}
