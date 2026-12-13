// 라이프스타일 리포트 → 단독 HTML 파일 1개 (U8). 브라우저에서 만들어 바로 내려받는다.
// 원칙(브랜드컨셉등급·당월상세 내보내기와 동일):
//   - 숫자는 서버 계산 결과(LifestyleReport)를 그대로 심는다. 파일 안에서 재계산하지 않는다.
//   - 외부 CDN·폰트 0건(오프라인 동작). 데이터는 JSON으로 심고 DOM은 textContent로만 채운다.
//   - 화면과 같은 구성: 콜아웃 · KPI 4 · 데이터 품질 안내 · 분해 막대 · 월별 추이 ·
//     지점별(필터·검색·정렬·펼침 분해) / 브랜드별(정렬) 표.

import type { LifestyleReport, LifestyleTrend } from "./lifestyleReportCore";

/** 성장 분해 3버킷 색 — 화면(요약 막대·지점 펼침)·HTML 공용 (C2) */
export const LIFESTYLE_COLORS = {
  newExpand: "#a78bfa",   // 신규출점(평수증가 포함) — violet-400 (펼침 워터폴과 통일)
  existing: "#facc15",    // 기존점 매출
  closed: "#fda4af",      // 퇴점
} as const;

/**
 * 성장/하락 칸 배경 — 매트릭스·보고서 공용 (V3). ±30%에서 가장 진하게.
 * 신규=보라, 퇴점=회색, 그 외 성장 초록 / 하락 빨강.
 */
export function growthBg(pct: number | null, kind?: "new" | "closed" | "existing"): string {
  if (kind === "new") return "rgba(167,139,250,.28)";
  if (kind === "closed") return "rgba(148,163,184,.25)";
  if (pct == null || !Number.isFinite(pct)) return "transparent";
  const a = 0.1 + 0.55 * Math.min(1, Math.abs(pct) / 30);
  return pct >= 0 ? `rgba(13,158,110,${a.toFixed(2)})` : `rgba(229,62,62,${a.toFixed(2)})`;
}

export interface LifestyleExportInput {
  report: LifestyleReport;
  trend: LifestyleTrend | null;
  /** 보기 이름 (예: "전체", "모던하우스 제외") */
  variant: string;
  generatedAt: string;
}

function embedJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}
const escapeHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function lifestyleExportFilename(r: LifestyleReport, variant: string): string {
  const v = variant === "전체" ? "" : `_${variant.replace(/\s+/g, "")}`;
  return `라이프스타일_실적리포트_${r.curLabel.replace(/\s+/g, "")}${v}.html`;
}

export function renderLifestyleHtml({ report: r, trend, variant, generatedAt }: LifestyleExportInput): string {
  const stamp = new Date(generatedAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });
  const title = `라이프스타일 부문 실적 리포트 · ${r.scope === "month" ? "당월" : "누적"}${variant === "전체" ? "" : ` · ${variant}`}`;
  const payload = { r, trend, colors: LIFESTYLE_COLORS };
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)} ${escapeHtml(r.curLabel)}</title>
<style>
*{box-sizing:border-box} body{margin:0;background:#FAF7EC;color:#0a0a0a;font-family:-apple-system,"Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;padding:24px 16px 48px;font-size:13px;line-height:1.5}
.wrap{max-width:1080px;margin:0 auto;display:flex;flex-direction:column;gap:16px}
.card{border:2px solid #0a0a0a;background:#fff;box-shadow:3px 3px 0 #0a0a0a;padding:14px}
h1{font-size:20px;margin:0} .sub{color:#0a0a0a99;font-weight:700;font-size:12px;margin:4px 0 0}
.stamp{display:inline-block;margin-top:8px;border:2px solid #0a0a0a;background:#fde047;padding:2px 8px;font-size:11px;font-weight:800}
.callout{border:3px solid #0a0a0a;background:#fef9c3;padding:14px;box-shadow:4px 4px 0 #0a0a0a}
.callout .h{font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.08em;color:#0a0a0ab3}
.callout p{margin:6px 0 0;font-weight:700} .hl{background:#fde047;padding:0 3px}
.kpis{display:grid;grid-template-columns:repeat(2,1fr);gap:10px} @media(min-width:860px){.kpis{grid-template-columns:repeat(4,1fr)}}
.kpi{border:2px solid #0a0a0a;background:#fff;box-shadow:3px 3px 0 #0a0a0a;padding:10px 12px} .kpi.hl{background:#fefce8}
.kpi .t{font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:#0a0a0a99}
.kpi .v{font-family:ui-monospace,Menlo,monospace;font-size:21px;font-weight:800;font-variant-numeric:tabular-nums;margin-top:2px}
.kpi .p{font-size:11px;font-weight:700;color:#0a0a0a88}
.warn{border:2px solid #f59e0b;background:#fffbeb;color:#78350f;padding:8px 12px;font-weight:700;font-size:12px}
.sect{font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.08em;color:#0a0a0aa6;margin:0 0 10px}
.bar{display:flex;align-items:center;gap:8px;margin:6px 0} .bl{width:160px;font-size:11px;font-weight:700;color:#0a0a0abb;flex-shrink:0}
.bt{position:relative;height:16px;flex:1;border:1.5px solid #0a0a0a;background:#fff} .bt i{position:absolute;left:0;top:0;bottom:0;display:block}
.bv{width:84px;text-align:right;font-size:11.5px;font-weight:800;font-family:ui-monospace,Menlo,monospace}
.trend{display:grid;grid-template-columns:repeat(12,1fr);gap:4px;align-items:end;height:150px;border-bottom:2px solid #0a0a0a;padding:0 2px}
.tm{display:flex;gap:2px;align-items:end;height:100%} .tm i{flex:1;display:block}
.tl{display:grid;grid-template-columns:repeat(12,1fr);gap:4px;font-size:10px;text-align:center;font-weight:700;color:#0a0a0a99;padding:4px 2px 0}
.tl b{display:block;font-family:ui-monospace,Menlo,monospace}
.legend{font-size:11px;font-weight:700;color:#0a0a0a99;margin-top:6px} .legend i{display:inline-block;width:10px;height:10px;margin:0 4px 0 10px;vertical-align:-1px;border:1px solid #0a0a0a}
.row{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
button.pill{border:2px solid #0a0a0a;background:#fff;padding:5px 11px;font:inherit;font-size:12px;font-weight:800;cursor:pointer} button.pill.on{background:#fde047;box-shadow:2px 2px 0 #0a0a0a}
input[type=search]{border:2px solid #0a0a0a;background:#fff;padding:5px 8px;font:inherit;font-size:12px;min-width:180px}
.scroll{overflow-x:auto;border:2px solid #0a0a0a;background:#fff}
table{width:100%;border-collapse:collapse;font-size:12px}
th{background:#0a0a0a;color:#fff;padding:7px 8px;text-align:right;font-weight:700;white-space:nowrap;cursor:pointer;user-select:none} th.l{text-align:left} th:hover{background:#333}
td{padding:5px 8px;border-bottom:1px solid #eee;font-variant-numeric:tabular-nums;white-space:nowrap} td.l{text-align:left} td.c{text-align:center} td.r{text-align:right;font-family:ui-monospace,Menlo,monospace}
tr.main{cursor:pointer} tr.main:hover{background:#fefce8} tr.open{background:#fef9c3} tr.dim{opacity:.55}
.up{color:#0d9e6e} .dn{color:#e53e3e} .nw{color:#7c3aed} .mut{color:#94a3b8}
.tag{border:1.5px solid #0a0a0a;padding:0 4px;font-size:9px;font-weight:800} .tag.new{background:#ddd6fe} .tag.closed{background:#fecdd3}
.flag{margin-left:5px;border:1px solid #f59e0b;color:#b45309;padding:0 3px;font-size:9px;font-weight:800}
.det td{background:#FAF7EC;white-space:normal} .det .wf{display:flex;flex-direction:column;gap:4px;font-size:11px;font-family:ui-monospace,Menlo,monospace}
.det .wfr{display:flex;align-items:center;gap:8px} .det .wfl{width:140px;font-weight:700;font-family:inherit} .det .wfb{flex:1;height:10px;background:#f1f5f9;position:relative} .det .wfb i{position:absolute;left:0;top:0;bottom:0}
.det .wfv{width:150px;text-align:right}
.tops{display:grid;grid-template-columns:1fr;gap:8px;margin-top:8px} @media(min-width:760px){.tops{grid-template-columns:1fr 1fr}}
.tops table{font-size:11px;border:1px solid #e2e8f0} .tops th{background:#F1ECDB;color:#0a0a0a;cursor:default}
.foot{color:#0a0a0a88;font-size:10.5px}
@media print{body{background:#fff}}
</style></head><body><div class="wrap">
<header class="card">
  <h1>${escapeHtml(title)}</h1>
  <p class="sub" id="sub"></p>
  <span class="stamp">스냅샷 ${escapeHtml(stamp)} (KST)</span>
</header>
<div class="callout"><div class="h">성장의 질 — 신규출점(평수증가) vs 기존점 매출</div><p id="c1"></p><p id="c2" style="font-weight:600"></p></div>
<div class="kpis" id="kpis"></div>
<div id="warns"></div>
<section class="card"><p class="sect" id="wfTitle"></p><div id="wf"></div></section>
<section class="card" id="trendBox" style="display:none"><p class="sect" id="trendTitle"></p><div class="trend" id="trend"></div><div class="tl" id="trendLbl"></div>
  <div class="legend"><i style="background:#cbd5e1"></i>전년<i style="background:#0a0a0a"></i>당년 · 아래 숫자 = 일평당 전년비</div></section>
<div class="row"><button class="pill on" id="vStore" type="button"></button><button class="pill" id="vBrand" type="button"></button></div>
<div class="row" id="filters"></div>
<div class="scroll"><table><thead><tr id="head"></tr></thead><tbody id="tb"></tbody></table></div>
<p class="foot" id="foot"></p>
</div>
<script type="application/json" id="ls-data">${embedJson(payload)}</script>
<script>
(function(){
var D=JSON.parse(document.getElementById("ls-data").textContent), R=D.r, T=R.totals, Dc=R.decomposition, C=D.colors;
function el(t,c,x){var n=document.createElement(t);if(c)n.className=c;if(x!==undefined&&x!==null)n.textContent=String(x);return n}
function eok(n){return (n/1e8).toFixed(1)} function eokS(n){return (n>=0?"+":"")+(n/1e8).toFixed(1)}
function mil(n){return Math.round(n/1e6).toLocaleString("ko-KR")} function milS(n){return n===0?"—":(n>0?"+":"")+mil(n)}
function won(n){return Math.round(n).toLocaleString("ko-KR")} function pctS(n){return (n>=0?"+":"")+n+"%"}
function tone(n){return n>0?"up":n<0?"dn":"mut"}
document.getElementById("sub").textContent=R.prevLabel+" → "+R.curLabel+" · "+R.periodNote+" · 일평당매출 = 매출 ÷ (면적 × "+R.dayNoun+")";

// 콜아웃 (U1 문구)
var g={newExpand:Dc.newStore+Dc.existingArea,existing:Dc.existingEff,closed:Dc.closedStore,total:Dc.total};
var verb=T.salesDelta>0?"증가":T.salesDelta<0?"감소":"변동 없음", amt=T.salesDelta<0?eok(-T.salesDelta)+"억":eokS(T.salesDelta)+"억";
var c1=document.getElementById("c1");
c1.appendChild(document.createTextNode("매출 "+amt+"("+pctS(T.salesGrowthPct)+") "+verb+" — 신규출점(평수증가 포함) "+eokS(g.newExpand)+"억 · "));
c1.appendChild(el("span","hl","기존점 매출 "+eokS(g.existing)+"억"));
if(g.closed)c1.appendChild(document.createTextNode(" · 퇴점 "+eokS(g.closed)+"억"));
var exN=Dc.existingCount-Dc.areaUnknownCount;
document.getElementById("c2").textContent="기존점("+exN+"곳) 동일면적 매출 "+pctS(Dc.existingDppGrowthPct)+" "+(Dc.existingDppGrowthPct>=0?"성장 — 면적 확대와 무관한 순수 매출 성장.":"감소 — 면적과 무관하게 좌판효율이 떨어짐.")+(g.existing>0&&T.salesDelta>0?" 전체 증가의 "+Math.round(g.existing/T.salesDelta*100)+"%가 기존점 매출 기여.":"");

// KPI
function kpi(t,v,p,pct,sub,hl){var k=el("div","kpi"+(hl?" hl":""));k.appendChild(el("div","t",t));k.appendChild(el("div","v",v));
  var pp=el("div","p","전년 "+p+" ");var s=el("b",pct>=0?"up":"dn","("+pctS(pct)+")");pp.appendChild(s);if(sub)pp.appendChild(document.createTextNode(" "+sub));k.appendChild(pp);document.getElementById("kpis").appendChild(k)}
kpi("매출",eok(T.salesCur)+"억",eok(T.salesPrev)+"억",T.salesGrowthPct);
kpi("전용면적",T.areaCur.toLocaleString()+"평",T.areaPrev.toLocaleString()+"평",T.areaGrowthPct,(T.areaDelta>=0?"+":"")+T.areaDelta.toLocaleString()+"평");
kpi("일평당매출 (원/평·일)",won(T.dppCur),won(T.dppPrev),T.dppGrowthPct,null,true);
kpi("지점 수",T.storeCur+"곳",T.storePrev+"곳",T.storePrev?Math.round((T.storeCur-T.storePrev)/T.storePrev*1000)/10:0,"신규 "+T.storeNew+" · 퇴점 "+T.storeClosed);

// 데이터 품질 안내 (D3·D4)
var share=T.salesCur>0?Math.round(T.unmatchedCur/T.salesCur*1000)/10:0, w=document.getElementById("warns");
if(share>=0.5)w.appendChild(el("p","warn","⚠ 면적이 매칭되지 않은 매출 "+eok(T.unmatchedCur)+"억("+share+"%)은 일평당매출 계산에서 제외했습니다. 증감은 기존점 매출에 포함됩니다."));
if(Dc.areaUnknownCount>0)w.appendChild(el("p","warn","⚠ 면적이 확인되지 않은 기존점 "+Dc.areaUnknownCount+"곳은 면적/효율 분해 없이 증감 전체를 기존점 매출로 집계했습니다."));

// 분해 막대
document.getElementById("wfTitle").textContent="매출 증감 분해 (총 "+eokS(g.total)+"억)";
var parts=[["신규출점(평수증가 포함)",g.newExpand,C.newExpand],["기존점 매출",g.existing,C.existing]];if(g.closed)parts.push(["퇴점",g.closed,C.closed]);
var mx=Math.max.apply(null,[1].concat(parts.map(function(p){return Math.abs(p[1])})));
parts.forEach(function(p){var b=el("div","bar");b.appendChild(el("span","bl",p[0]));var t=el("div","bt"),i=el("i");i.style.width=(Math.abs(p[1])/mx*100)+"%";i.style.background=p[2];t.appendChild(i);b.appendChild(t);b.appendChild(el("span","bv",eokS(p[1])+"억"));document.getElementById("wf").appendChild(b)});

// 월별 추이 (U6)
if(D.trend){var tr=D.trend;document.getElementById("trendBox").style.display="";
  document.getElementById("trendTitle").textContent="월별 매출 추이 — "+tr.prevYear+" vs "+tr.year+" (월별 이력 기준)";
  var tmx=Math.max.apply(null,[1].concat(tr.months.map(function(m){return Math.max(m.s1||0,m.s0||0)})));
  tr.months.forEach(function(m){var c=el("div","tm");c.title=m.m+"월 · 전년 "+(m.s0==null?"-":eok(m.s0)+"억")+" / 당년 "+(m.s1==null?"-":eok(m.s1)+"억");
    var a=el("i");a.style.height=((m.s0||0)/tmx*100)+"%";a.style.background="#cbd5e1";var b=el("i");b.style.height=((m.s1||0)/tmx*100)+"%";b.style.background="#0a0a0a";c.appendChild(a);c.appendChild(b);document.getElementById("trend").appendChild(c);
    var l=el("div",null,m.m+"월");var y=(m.dpp1!=null&&m.dpp0)?Math.round((m.dpp1-m.dpp0)/m.dpp0*1000)/10:null;var bb=el("b",y==null?"mut":tone(y),y==null?"—":pctS(y));l.appendChild(bb);document.getElementById("trendLbl").appendChild(l)});}

// 표
var view="store",kind="all",q="",open=null,sk="salesCur",sd=-1,bk="salesCur",bd=-1;
var KL={existing:"기존",new:"신규",closed:"퇴점"},KR={new:0,existing:1,closed:2};
var SC=[["store","지점","l"],["kind","구분","c"],["areaCur","면적(전→당)",""],["areaDelta","면적증감",""],["dppCur","일평당(전→당)",""],["dppGrowthPct","일평당증감",""],["salesCur","매출(백만)",""],["areaEffect","평수증가효과",""],["effEffect","기존점매출",""]];
var BC=[["brand","브랜드","l"],["storesCur","지점(전→당)",""],["salesCur","매출(백만)",""],["salesGrowthPct","전년비",""],["newExpand","신규출점",""],["existing","기존점매출",""],["closed","퇴점",""],["dppCur","일평당(전→당)",""],["dppGrowthPct","일평당증감",""]];
var FL=[["all","전체"],["existing","기존"],["new","신규"],["closed","퇴점"],["down","일평당 하락"],["check","면적 확인필요"]];
document.getElementById("vStore").textContent="지점별 ("+R.stores.length+")";document.getElementById("vBrand").textContent="브랜드별 ("+R.brands.length+")";
function setView(v){view=v;document.getElementById("vStore").className="pill"+(v==="store"?" on":"");document.getElementById("vBrand").className="pill"+(v==="brand"?" on":"");open=null;render()}
document.getElementById("vStore").onclick=function(){setView("store")};document.getElementById("vBrand").onclick=function(){setView("brand")};
function filters(){var f=document.getElementById("filters");f.textContent="";if(view!=="store")return;
  FL.forEach(function(x){var b=el("button","pill"+(kind===x[0]?" on":""),x[1]);b.type="button";b.onclick=function(){kind=x[0];open=null;render()};f.appendChild(b)});
  var s=el("input");s.type="search";s.placeholder="지점 검색";s.value=q;s.oninput=function(){q=s.value.trim();open=null;renderBody()};f.appendChild(s)}
function head(){var h=document.getElementById("head");h.textContent="";(view==="store"?SC:BC).forEach(function(c){var k=c[0],cur=view==="store"?sk:bk,d=view==="store"?sd:bd;
  var th=el("th",c[2]==="l"?"l":null,c[1]+(cur===k?(d>0?" ▲":" ▼"):""));th.onclick=function(){if(view==="store"){if(sk===k)sd=-sd;else{sk=k;sd=k==="store"?1:-1}}else{if(bk===k)bd=-bd;else{bk=k;bd=k==="brand"?1:-1}}render()};h.appendChild(th)})}
function td(cls,txt){return el("td",cls,txt)}
function storeRows(){return R.stores.filter(function(s){if(q&&s.store.indexOf(q)<0)return false;
  if(kind==="down")return s.kind==="existing"&&s.dppPrev>0&&s.dppGrowthPct<0;if(kind==="check")return s.areaUnknown||s.unmatchedPct>=5;return kind==="all"||s.kind===kind})
  .sort(function(a,b){if(sk==="store")return a.store.localeCompare(b.store,"ko")*sd;if(sk==="kind")return (KR[a.kind]-KR[b.kind])*sd;return (a[sk]-b[sk])*sd})}
function decomp(s){var d=s.decomposition,box=el("div"),wf=el("div","wf"),mx=Math.max(d.prevTotal,d.curTotal,1);
  function r(l,v,txt,c){var row=el("div","wfr");row.appendChild(el("span","wfl",l));var b=el("div","wfb"),i=el("i");i.style.width=Math.min(100,Math.abs(v)/mx*100)+"%";i.style.background=c;b.appendChild(i);row.appendChild(b);row.appendChild(el("span","wfv",txt));wf.appendChild(row)}
  r("전년",d.prevTotal,mil(d.prevTotal)+" 백만","#cbd5e1");if(d.newContribution)r("+ 신규(평수증가 포함)",d.newContribution,milS(d.newContribution)+" 백만",C.newExpand);
  if(d.existChange)r((d.existChange>=0?"+":"−")+" 기존점",d.existChange,milS(d.existChange)+" 백만",d.existChange>=0?"#34d399":"#fb7185");
  if(d.closedLoss)r("− 퇴점",d.closedLoss,milS(d.closedLoss)+" 백만","#fb7185");r("당기",d.curTotal,mil(d.curTotal)+" 백만","#0a0a0a");box.appendChild(wf);
  var tops=el("div","tops");[["신규출점(평수증가 포함) TOP5",d.newTop5,true],["기존점 TOP5",d.existTop5,false]].forEach(function(x){var t=el("table"),hh=el("tr");["브랜드","당기(백만)",x[2]?"구분":"전년비"].forEach(function(h,i){hh.appendChild(el("th",i===0?"l":null,h))});var th=el("thead");th.appendChild(hh);t.appendChild(th);var tb=el("tbody");
    if(!x[1].length){var e=el("tr");var c=td("l mut","해당 없음");c.colSpan=3;e.appendChild(c);tb.appendChild(e)}
    x[1].forEach(function(it){var tr=el("tr");tr.appendChild(td("l",it.key));tr.appendChild(td("r",mil(it.s)));var y=it.ps>0?Math.round((it.s-it.ps)/it.ps*1000)/10:0;
      tr.appendChild(x[2]?td("r nw",it.reason==="평수증가"?"평수증가 +"+mil(it.growthS):"신규"):td("r "+tone(y),pctS(y)));tb.appendChild(tr)});
    t.appendChild(tb);var w=el("div");w.appendChild(el("p","sect",x[0]));w.appendChild(t);tops.appendChild(w)});box.appendChild(tops);return box}
function renderBody(){var tb=document.getElementById("tb");tb.textContent="";
  if(view==="store"){var rows=storeRows();if(!rows.length){var e=el("tr"),c=td("c mut","결과 없음");c.colSpan=9;e.appendChild(c);tb.appendChild(e)}
    rows.forEach(function(s){var can=!!s.decomposition,isO=open===s.store,tr=el("tr",(can?"main ":"")+(isO?"open ":"")+(s.kind==="closed"?"dim":""));
      var n=td("l");n.appendChild(el("b",null,(can?(isO?"▾ ":"▸ "):"")+s.store));if(s.areaUnknown)n.appendChild(el("span","flag","면적?"));if(s.unmatchedPct>=5)n.appendChild(el("span","flag","미매칭 "+s.unmatchedPct+"%"));tr.appendChild(n);
      var k=td("c");k.appendChild(el("span","tag "+s.kind,KL[s.kind]));tr.appendChild(k);
      tr.appendChild(td("r",s.areaPrev.toLocaleString()+"→"+s.areaCur.toLocaleString()));tr.appendChild(td("r "+tone(s.areaDelta),(s.areaDelta>0?"+":"")+s.areaDelta.toLocaleString()));
      tr.appendChild(td("r",won(s.dppPrev)+"→"+won(s.dppCur)));tr.appendChild(td("r "+(s.kind==="new"?"nw":tone(s.dppGrowthPct)),s.kind==="new"?"신규":pctS(s.dppGrowthPct)));
      tr.appendChild(td("r",mil(s.salesCur)));tr.appendChild(td("r mut",s.kind==="existing"?mil(s.areaEffect):"—"));tr.appendChild(td("r "+(s.kind==="existing"?tone(s.effEffect):"mut"),s.kind==="existing"?mil(s.effEffect):"—"));
      if(can)tr.onclick=function(){open=isO?null:s.store;renderBody()};tb.appendChild(tr);
      if(isO){var dr=el("tr","det"),dc=el("td");dc.colSpan=9;dc.appendChild(decomp(s));dr.appendChild(dc);tb.appendChild(dr)}})}
  else{R.brands.slice().sort(function(a,b){return bk==="brand"?a.brand.localeCompare(b.brand,"ko")*bd:(a[bk]-b[bk])*bd}).forEach(function(b){var tr=el("tr",b.salesCur<=0?"dim":"");
      tr.appendChild(td("l",b.brand));tr.appendChild(td("r",b.storesPrev+"→"+b.storesCur));tr.appendChild(td("r",mil(b.salesCur)));
      tr.appendChild(td("r "+(b.salesPrev<=0?"nw":tone(b.salesGrowthPct)),b.salesPrev<=0?"신규":pctS(b.salesGrowthPct)));
      tr.appendChild(td("r "+(b.newExpand?"nw":"mut"),milS(b.newExpand)));tr.appendChild(td("r "+tone(b.existing),milS(b.existing)));tr.appendChild(td("r "+tone(b.closed),milS(b.closed)));
      tr.appendChild(td("r",won(b.dppPrev)+"→"+won(b.dppCur)));tr.appendChild(td("r "+(b.dppPrev?tone(b.dppGrowthPct):"mut"),b.dppPrev?pctS(b.dppGrowthPct):"—"));tb.appendChild(tr)})}}
function render(){filters();head();renderBody()}
document.getElementById("foot").textContent="평수증가효과 = (당기−전기 면적) × 평균 평당매출(→ 신규출점으로 합산) · 기존점매출 = 평균 면적 × (당기−전기 평당매출). 대칭(Shapley) 분해라 합은 매출 증감과 정확히 일치. 금액 단위: 억/백만. 이 파일은 "+new Date(${JSON.stringify(generatedAt)}).toLocaleString("ko-KR")+" 시점의 스냅샷입니다.";
render();
})();
</script></body></html>`;
}
