import "server-only";
import { cache } from "react";
import staticData from "@/data/vacancy.json";
import { createServiceClient } from "@/lib/supabase/service";
import { noteLoadError } from "@/lib/loadWarnings";
import { isResolvedRow, type VacancyRow } from "@/lib/vacancy";

// 공실해결 데이터 (E1): app_datasets('vacancy') 가 있으면 그것, 없으면 저장소 정적 JSON.
// 정적 JSON 은 서버에서만 import → 예전처럼 클라이언트 번들에 154KB 가 실리지 않는다.

export const VACANCY_DATASET_KEY = "vacancy";

export interface VacancyLoad {
  records: VacancyRow[];
  resolvedCount: number;
  meta: { source: string; importedAt: string; count: number; origin: "db" | "static" };
}

interface StaticPayload { source: string; importedAt: string; count: number; resolvedCount?: number; records: VacancyRow[] }

function fromStatic(): VacancyLoad {
  const p = staticData as StaticPayload;
  return {
    records: p.records,
    resolvedCount: typeof p.resolvedCount === "number" ? p.resolvedCount : p.records.filter(isResolvedRow).length,
    meta: { source: p.source, importedAt: p.importedAt, count: p.count, origin: "static" },
  };
}

export const loadVacancy = cache(async (): Promise<VacancyLoad> => {
  try {
    const { data, error } = await createServiceClient()
      .from("app_datasets")
      .select("payload, source, updated_at")
      .eq("key", VACANCY_DATASET_KEY)
      .maybeSingle();
    if (error) {
      // 테이블 미적용이면 조용히 정적 데이터 — 그 외 오류는 경고
      if (!/relation .* does not exist|could not find the table/i.test(error.message)) noteLoadError("공실 데이터셋", error);
      return fromStatic();
    }
    const records = (data?.payload as { records?: VacancyRow[] } | null)?.records;
    if (!data || !Array.isArray(records) || records.length === 0) return fromStatic();
    return {
      records,
      resolvedCount: records.filter(isResolvedRow).length,
      meta: { source: String(data.source ?? "업로드"), importedAt: String(data.updated_at), count: records.length, origin: "db" },
    };
  } catch (e) {
    noteLoadError("공실 데이터셋", e);
    return fromStatic();
  }
});
