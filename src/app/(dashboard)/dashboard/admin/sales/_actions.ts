"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";

export type SalesTable =
  | "sales_offline_month"
  | "sales_offline_cum"
  | "sales_online_monthly"
  | "sales_online_cum";

type Row = Record<string, string | number>;
type Result = { ok: true; count: number } | { ok: false; error: string };

const ALLOWED: ReadonlySet<SalesTable> = new Set([
  "sales_offline_month",
  "sales_offline_cum",
  "sales_online_monthly",
  "sales_online_cum",
]);

async function requireAdmin(): Promise<void> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: m } = await supabase
    .from("organization_members")
    .select("role")
    .eq("user_id", user.id)
    .limit(1)
    .maybeSingle();
  if (!m || (m.role !== "owner" && m.role !== "admin")) {
    throw new Error("관리자 권한이 필요합니다.");
  }
}

// ── 원자적 교체 (V2, supabase/sales_weekly_v3.sql) ──────────────────────────
// 예전: real 테이블을 통째 delete → 500행씩 insert (비원자적 — 중간 실패 시 반쯤 빈 테이블).
// 지금: staging 비우기 → staging 에 청크 적재 → swap RPC 1회(트랜잭션)로 교체.
//       당월(sales_offline_month)은 swap 안에서 주간 스냅샷(V1)도 함께 저장된다.
// 관리자 확인은 각 액션에서 다시 하고, DB 호출은 service_role(정의자 함수가 허용).

/** DB 함수/테이블이 아직 없을 때 — 마이그레이션 안내로 바꿔 보여준다. */
function explain(msg: string): string {
  if (/function .* does not exist|could not find the function|relation .* does not exist|_staging/i.test(msg)) {
    return `${msg} — supabase/sales_weekly_v3.sql 을 SQL Editor 에서 먼저 실행하세요.`;
  }
  return msg;
}

/** 1단계: staging 비우기 */
export async function beginSalesUpload(table: SalesTable): Promise<Result> {
  if (!ALLOWED.has(table)) return { ok: false, error: `허용되지 않은 테이블: ${table}` };
  await requireAdmin();
  const { error } = await createServiceClient().rpc("clear_sales_staging", { p_table: table });
  if (error) return { ok: false, error: explain(`staging 초기화 실패: ${error.message}`) };
  return { ok: true, count: 0 };
}

/** 2단계: staging 에 청크 적재 (real 은 아직 그대로) */
export async function stageSalesChunk(table: SalesTable, rows: Row[]): Promise<Result> {
  if (!ALLOWED.has(table)) return { ok: false, error: `허용되지 않은 테이블: ${table}` };
  await requireAdmin();
  if (rows.length === 0) return { ok: true, count: 0 };
  const { error } = await createServiceClient().from(`${table}_staging`).insert(rows);
  if (error) return { ok: false, error: explain(`적재 실패: ${error.message}`) };
  return { ok: true, count: rows.length };
}

/** 3단계: 한 번에 교체 (실패하면 real 은 이전 데이터 그대로) */
export async function finishSalesUpload(table: SalesTable): Promise<Result> {
  if (!ALLOWED.has(table)) return { ok: false, error: `허용되지 않은 테이블: ${table}` };
  await requireAdmin();
  const { data, error } = await createServiceClient().rpc("swap_sales_from_staging", { p_table: table });
  if (error) return { ok: false, error: explain(`교체 실패: ${error.message}`) };
  return { ok: true, count: Number(data) || 0 };
}

/**
 * 오프라인 월별 이력(sales_offline_monthly_hist) 청크 적재.
 * 요구사항 C: 파일에 담긴 연도만 삭제 후 재삽입 — 그 외 과거 연도는 보존.
 * `resetYears` 첫 호출에만 값 전달, 이후 청크는 빈 배열로 인서트만.
 */
export async function commitOfflineHistChunk(
  rows: Row[],
  opts: { resetYears: string[] },
): Promise<Result> {
  await requireAdmin();
  if (opts.resetYears.length > 0 && rows.length === 0) {
    return { ok: false, error: "0행으로는 연도를 교체할 수 없습니다 (안전 가드). 파싱 결과를 확인하세요." };
  }
  const supabase = createServiceClient();
  if (opts.resetYears.length > 0) {
    const { error: delErr } = await supabase
      .from("sales_offline_monthly_hist")
      .delete()
      .in("year", opts.resetYears);
    if (delErr) return { ok: false, error: `삭제 실패: ${delErr.message}` };
  }
  if (rows.length === 0) return { ok: true, count: 0 };
  const { error } = await supabase.from("sales_offline_monthly_hist").insert(rows);
  if (error) return { ok: false, error: `적재 실패: ${error.message}` };
  return { ok: true, count: rows.length };
}
