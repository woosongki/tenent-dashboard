"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/auth/session";
import { createServiceClient } from "@/lib/supabase/service";
import type { VacancyRow } from "@/lib/vacancy";

// E1 데이터셋 저장 — 관리자(owner/admin)만. 테이블은 RLS 정책 없음 → service_role.

type Result = { ok: true; count: number } | { ok: false; error: string };

const MAX_ROWS = 5000;

function isVacancyRow(r: unknown): r is VacancyRow {
  if (!r || typeof r !== "object") return false;
  const o = r as Record<string, unknown>;
  return typeof o.branch === "string" && Array.isArray(o.segments) && Array.isArray(o.altBrands);
}

export async function saveVacancyDataset(records: unknown[], source: string): Promise<Result> {
  const { user, role } = await getSessionContext();
  if (!user || (role !== "owner" && role !== "admin")) return { ok: false, error: "관리자 권한이 필요합니다." };
  if (!Array.isArray(records) || records.length === 0) return { ok: false, error: "0행은 저장할 수 없습니다 (안전 가드)." };
  if (records.length > MAX_ROWS) return { ok: false, error: `행이 너무 많습니다 (${records.length} > ${MAX_ROWS}).` };
  if (!records.every(isVacancyRow)) return { ok: false, error: "형식이 맞지 않는 행이 있습니다 — 공실 CSV 원본인지 확인하세요." };

  const { error } = await createServiceClient().from("app_datasets").upsert({
    key: "vacancy",
    payload: { records },
    source: String(source || "업로드").slice(0, 200),
    row_count: records.length,
    updated_at: new Date().toISOString(),
    updated_by: user.id,
  });
  if (error) {
    const missing = /relation .* does not exist|could not find the table/i.test(error.message);
    return { ok: false, error: missing ? `${error.message} — supabase/ops_hardening_v4.sql 을 먼저 실행하세요.` : error.message };
  }
  revalidatePath("/dashboard/vacancy");
  revalidatePath("/dashboard/admin/system");
  return { ok: true, count: records.length };
}

/** 업로드본을 지우고 저장소 기본값(정적 JSON)으로 되돌린다. */
export async function resetVacancyDataset(): Promise<Result> {
  const { user, role } = await getSessionContext();
  if (!user || (role !== "owner" && role !== "admin")) return { ok: false, error: "관리자 권한이 필요합니다." };
  const { error } = await createServiceClient().from("app_datasets").delete().eq("key", "vacancy");
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard/vacancy");
  revalidatePath("/dashboard/admin/system");
  return { ok: true, count: 0 };
}
