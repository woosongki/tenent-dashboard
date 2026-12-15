import "server-only";
import { cache } from "react";
import { getSessionContext } from "@/lib/auth/session";
import { createServiceClient } from "@/lib/supabase/service";
import type { PopupContact } from "@/lib/popupContacts";

// 업체 연락처(팝업 컨텍판) — Supabase popup_contacts (supabase/ops_hardening_v4.sql).
// 휴대폰·이메일이 있어 테이블은 RLS 정책 없음(클라이언트 차단) → 승인 사용자 확인 후 service_role 로 읽는다.
// 예전엔 src/data/popup-contacts.json 으로 저장소에 커밋돼 있었다(R1 에서 제거).

export interface PopupContactsLoad {
  records: PopupContact[];
  meta: { source: string | null; importedAt: string | null; count: number };
  /** 조회 실패 사유 — 화면에 경고로 노출 (R4) */
  error: string | null;
}

interface DbRow {
  no: number;
  industry: string | null;
  company: string | null;
  brand: string;
  is_first_page: boolean | null;
  manager: string | null;
  field: string | null;
  grade: string | null;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  stage: string | null;
  reference: string | null;
  hope_store: string | null;
  hope_loc: string | null;
  progress_at: string | null;
  new_manager: string | null;
  source: string | null;
  imported_at: string | null;
}

function toDomain(r: DbRow): PopupContact {
  return {
    no: r.no,
    industry: r.industry,
    company: r.company,
    brand: r.brand,
    isFirstPage: Boolean(r.is_first_page),
    manager: r.manager,
    field: r.field,
    grade: r.grade,
    contactName: r.contact_name,
    phone: r.phone,
    email: r.email,
    stage: r.stage,
    reference: r.reference,
    hopeStore: r.hope_store,
    hopeLoc: r.hope_loc,
    progressAt: r.progress_at,
    newManager: r.new_manager,
  };
}

const EMPTY = { source: null, importedAt: null, count: 0 };

/** 요청당 1회 조회 (React cache). 미승인·미로그인이면 빈 목록. */
export const loadPopupContacts = cache(async (): Promise<PopupContactsLoad> => {
  const { user, isApproved, role } = await getSessionContext();
  const privileged = role === "owner" || role === "admin";
  if (!user || (!isApproved && !privileged)) {
    return { records: [], meta: EMPTY, error: null };
  }
  try {
    const { data, error } = await createServiceClient()
      .from("popup_contacts")
      .select("*")
      .order("no", { ascending: true })
      .order("id", { ascending: true })
      .range(0, 4999);
    if (error) {
      const missing = /relation .* does not exist|could not find the table/i.test(error.message);
      return {
        records: [],
        meta: EMPTY,
        error: missing
          ? "업체 연락처 테이블이 없습니다 — supabase/ops_hardening_v4.sql 실행 후 연락처 시드 SQL을 적용하세요."
          : `업체 연락처 조회 실패: ${error.message}`,
      };
    }
    const rows = (data ?? []) as DbRow[];
    const latest = rows.reduce<string | null>(
      (m, r) => (r.imported_at && (!m || r.imported_at > m) ? r.imported_at : m),
      null,
    );
    return {
      records: rows.map(toDomain),
      meta: { source: rows[0]?.source ?? null, importedAt: latest, count: rows.length },
      error: rows.length === 0 ? "업체 연락처가 비어 있습니다 — 연락처 시드 SQL을 적용하세요." : null,
    };
  } catch (e) {
    return { records: [], meta: EMPTY, error: `업체 연락처 조회 실패: ${e instanceof Error ? e.message : String(e)}` };
  }
});

export async function getPopupContacts(): Promise<PopupContact[]> {
  return (await loadPopupContacts()).records;
}
