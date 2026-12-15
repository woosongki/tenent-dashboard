import "server-only";
import { createServiceClient } from "@/lib/supabase/service";

// E6 배포 후 상태 점검 — 관리자 화면(/dashboard/admin/system)과 /api/health(관리자 전용) 공용.
// 시크릿 값은 절대 돌려주지 않는다(설정 여부만).

export type CheckStatus = "ok" | "warn" | "fail";
export interface HealthCheck { group: string; name: string; status: CheckStatus; detail: string }
export interface HealthReport { at: string; ok: boolean; checks: HealthCheck[] }

const ENV_REQUIRED = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"];
const ENV_OPTIONAL: { name: string; why: string }[] = [
  { name: "NEXT_PUBLIC_KAKAO_MAP_KEY", why: "상권분석·리테일 지도" },
  { name: "UPSTASH_REDIS_REST_URL", why: "전역 레이트리밋(없으면 인스턴스별)" },
  { name: "UPSTASH_REDIS_REST_TOKEN", why: "전역 레이트리밋(없으면 인스턴스별)" },
];

// 기능별로 꼭 있어야 하는 테이블 → 어떤 SQL 파일로 만드는지
const TABLES: { table: string; sql: string }[] = [
  { table: "sales_offline_month", sql: "sales.sql" },
  { table: "sales_offline_cum", sql: "sales.sql" },
  { table: "sales_offline_monthly_hist", sql: "sales_offline_monthly_hist.sql" },
  { table: "sales_offline_month_staging", sql: "sales_weekly_v3.sql" },
  { table: "sales_offline_month_snap", sql: "sales_weekly_v3.sql" },
  { table: "sales_report_comments", sql: "sales_weekly_v3.sql" },
  { table: "sales_ingest_log", sql: "sales_weekly_v3.sql" },
  { table: "sales_offline_monthly_hist_staging", sql: "ops_hardening_v4.sql" },
  { table: "popup_contacts", sql: "ops_hardening_v4.sql" },
  { table: "app_datasets", sql: "ops_hardening_v4.sql" },
  { table: "app_error_log", sql: "ops_hardening_v4.sql" },
];

export async function runHealthChecks(): Promise<HealthReport> {
  const checks: HealthCheck[] = [];

  for (const n of ENV_REQUIRED) {
    checks.push({ group: "환경변수", name: n, status: process.env[n] ? "ok" : "fail", detail: process.env[n] ? "설정됨" : "없음 — Vercel 환경변수 확인" });
  }
  for (const { name, why } of ENV_OPTIONAL) {
    checks.push({ group: "환경변수", name, status: process.env[name] ? "ok" : "warn", detail: process.env[name] ? "설정됨" : `없음 (선택: ${why})` });
  }

  let sb: ReturnType<typeof createServiceClient> | null = null;
  try {
    sb = createServiceClient();
  } catch (e) {
    checks.push({ group: "DB", name: "연결", status: "fail", detail: e instanceof Error ? e.message : String(e) });
  }

  if (sb) {
    const db = sb;
    const results = await Promise.all(TABLES.map(async ({ table, sql }) => {
      const t0 = Date.now();
      const { count, error } = await db.from(table).select("*", { count: "exact", head: true });
      const ms = Date.now() - t0;
      if (error) {
        const missing = /relation .* does not exist|could not find the table/i.test(error.message);
        return { group: "테이블", name: table, status: "fail" as const, detail: missing ? `없음 — supabase/${sql} 실행 필요` : error.message };
      }
      return { group: "테이블", name: table, status: "ok" as const, detail: `${(count ?? 0).toLocaleString("ko-KR")}행 · ${ms}ms` };
    }));
    checks.push(...results);

    // 데이터 신선도 — 당월 기준월·일수, 마지막 업로드
    const { data: m } = await db.from("sales_offline_month").select("ym, days").order("ym", { ascending: false }).order("days", { ascending: false, nullsFirst: false }).limit(1);
    const ym = m?.[0]?.ym as string | undefined;
    checks.push({ group: "데이터", name: "오프라인 당월", status: ym ? "ok" : "warn", detail: ym ? `${ym}${m?.[0]?.days ? ` · ${m[0].days}일 누적` : ""}` : "데이터 없음" });
    const { data: lg } = await db.from("sales_ingest_log").select("table_name, action, created_at").order("created_at", { ascending: false }).limit(1);
    const last = lg?.[0];
    if (last) {
      const days = Math.floor((Date.now() - new Date(String(last.created_at)).getTime()) / 86_400_000);
      checks.push({ group: "데이터", name: "마지막 업로드", status: days > 10 ? "warn" : "ok", detail: `${String(last.created_at).slice(0, 16).replace("T", " ")} (${days}일 전) · ${last.table_name}` });
    }
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const { count: errCount, error: errErr } = await db.from("app_error_log").select("*", { count: "exact", head: true }).gte("at", since);
    if (!errErr) {
      checks.push({ group: "오류", name: "최근 24시간 서버 오류", status: (errCount ?? 0) > 0 ? "warn" : "ok", detail: `${errCount ?? 0}건` });
    }
  }

  return { at: new Date().toISOString(), ok: !checks.some((c) => c.status === "fail"), checks };
}

export interface ErrorLogRow { id: number; at: string; path: string | null; method: string | null; route: string | null; kind: string | null; message: string; digest: string | null }

export async function loadRecentErrors(limit = 30): Promise<{ rows: ErrorLogRow[]; error: string | null }> {
  try {
    const sb = createServiceClient();
    await sb.rpc("prune_app_error_log");   // 30일 지난 기록 정리 (실패해도 무시)
    const { data, error } = await sb.from("app_error_log")
      .select("id, at, path, method, route, kind, message, digest")
      .order("at", { ascending: false }).limit(limit);
    if (error) return { rows: [], error: `오류 기록을 불러오지 못했습니다: ${error.message}` };
    return { rows: (data ?? []) as ErrorLogRow[], error: null };
  } catch (e) {
    return { rows: [], error: `오류 기록을 불러오지 못했습니다: ${e instanceof Error ? e.message : String(e)}` };
  }
}
