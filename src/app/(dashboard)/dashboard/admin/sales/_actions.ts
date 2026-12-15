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

async function requireAdmin(): Promise<string> {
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
  return user.id;
}

/**
 * E2: DB 함수는 service_role 로 호출돼 auth.uid() 가 비어 있다 → 방금 남긴 이력 행에 실행자를 채운다.
 * 실패해도 본 작업엔 영향 없음.
 */
async function stampActor(table: string, actor: string): Promise<void> {
  try {
    const sb = createServiceClient();
    const { data } = await sb.from("sales_ingest_log").select("id")
      .eq("table_name", table).is("actor", null)
      .order("id", { ascending: false }).limit(1);
    const id = data?.[0]?.id;
    if (id != null) await sb.from("sales_ingest_log").update({ actor }).eq("id", id);
  } catch (e) {
    console.error("[sales ingest] 실행자 기록 실패:", e);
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
  const actor = await requireAdmin();
  const { data, error } = await createServiceClient().rpc("swap_sales_from_staging", { p_table: table });
  if (error) return { ok: false, error: explain(`교체 실패: ${error.message}`) };
  await stampActor(table, actor);
  return { ok: true, count: Number(data) || 0 };
}

// ── 오프라인 월별 이력 (R2, supabase/ops_hardening_v4.sql) ─────────────────────
// 예전: 첫 청크에서 연도 delete → 청크 insert (비원자적 — 중간 실패 시 그 연도가 비어 버림).
// 지금: hist staging 에 다 올린 뒤 swap_hist_from_staging 1회(트랜잭션)로
//       "staging 에 담긴 연도만" 교체. 그 외 과거 연도는 보존.

function explainHist(msg: string): string {
  if (/function .* does not exist|could not find the function|relation .* does not exist|_staging/i.test(msg)) {
    return `${msg} — supabase/ops_hardening_v4.sql 을 SQL Editor 에서 먼저 실행하세요.`;
  }
  return msg;
}

export async function beginHistUpload(): Promise<Result> {
  await requireAdmin();
  const { error } = await createServiceClient().rpc("clear_hist_staging");
  if (error) return { ok: false, error: explainHist(`staging 초기화 실패: ${error.message}`) };
  return { ok: true, count: 0 };
}

export async function stageHistChunk(rows: Row[]): Promise<Result> {
  await requireAdmin();
  if (rows.length === 0) return { ok: true, count: 0 };
  const { error } = await createServiceClient().from("sales_offline_monthly_hist_staging").insert(rows);
  if (error) return { ok: false, error: explainHist(`적재 실패: ${error.message}`) };
  return { ok: true, count: rows.length };
}

export async function finishHistUpload(): Promise<Result> {
  const actor = await requireAdmin();
  const { data, error } = await createServiceClient().rpc("swap_hist_from_staging");
  if (error) return { ok: false, error: explainHist(`교체 실패: ${error.message}`) };
  await stampActor("sales_offline_monthly_hist", actor);
  return { ok: true, count: Number(data) || 0 };
}

// ── E5 직전 업로드로 되돌리기 ───────────────────────────────────────────────
// 교체(swap) 직전 데이터가 *_backup 에 1세대 보관돼 있다 → 그걸로 되돌린다.
//   당월: 잘못 올린 업로드가 남긴 주간 스냅샷도 정리 (restore_month_backup_with_snap)
//   월별 이력: 마지막 교체가 건드린 연도만 되돌림 (restore_hist_backup)
export type RestorableTable = SalesTable | "sales_offline_monthly_hist";

export async function restoreLastUpload(table: RestorableTable): Promise<Result> {
  if (table !== "sales_offline_monthly_hist" && !ALLOWED.has(table)) {
    return { ok: false, error: `허용되지 않은 테이블: ${table}` };
  }
  const actor = await requireAdmin();
  const sb = createServiceClient();
  const { data, error } =
    table === "sales_offline_monthly_hist"
      ? await sb.rpc("restore_hist_backup")
      : table === "sales_offline_month"
        ? await sb.rpc("restore_month_backup_with_snap")
        : await sb.rpc("restore_sales_backup", { p_table: table });
  if (error) return { ok: false, error: explainHist(`되돌리기 실패: ${error.message}`) };
  await stampActor(table, actor);
  return { ok: true, count: Number(data) || 0 };
}
