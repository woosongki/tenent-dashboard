// 💫이랜드리테일 콘텐츠팝업팀 - 팝업 컨텍판 — 타입·상수(클라이언트 공용).
// 데이터는 Supabase popup_contacts (개인정보 → 저장소에 두지 않음).
// 서버 조회: @/lib/popupContacts.server (loadPopupContacts / getPopupContacts)
// 갱신: node scripts/import-popup-contacts.mjs → 생성된 시드 SQL 을 SQL Editor 에 실행.

export type PopupStage =
  | "미확보"
  | "컨택포인트 확보"
  | "미팅 예정"
  | "조건 협의"
  | "확정";

export type PopupField =
  | "F&B"
  | "패션"
  | "리빙"
  | "뷰티"
  | "IP"
  | "체험/전시"
  | string;

export interface PopupContact {
  no: number;
  industry: string | null;
  company: string | null;
  brand: string;
  isFirstPage: boolean;
  manager: string | null;
  field: PopupField | null;
  grade: string | null; // A/B/N
  contactName: string | null;
  phone: string | null;
  email: string | null;
  stage: PopupStage | string | null;
  reference: string | null;
  hopeStore: string | null;
  hopeLoc: string | null;
  progressAt: string | null;
  newManager: string | null;
}

export const STAGE_ORDER: PopupStage[] = [
  "미확보",
  "컨택포인트 확보",
  "미팅 예정",
  "조건 협의",
  "확정",
];

export const STAGE_BADGE: Record<string, string> = {
  "확정":            "bg-emerald-50 text-emerald-700 border-emerald-200",
  "조건 협의":        "bg-blue-50 text-blue-700 border-blue-200",
  "미팅 예정":        "bg-violet-50 text-violet-700 border-violet-200",
  "컨택포인트 확보":   "bg-slate-50 text-slate-700 border-slate-200",
  "미확보":           "bg-slate-50 text-slate-400 border-slate-200",
};

export const FIELD_BADGE: Record<string, string> = {
  "F&B":      "bg-orange-50 text-orange-700 border-orange-200",
  "패션":     "bg-pink-50 text-pink-700 border-pink-200",
  "리빙":     "bg-emerald-50 text-emerald-700 border-emerald-200",
  "뷰티":     "bg-rose-50 text-rose-700 border-rose-200",
  "IP":       "bg-violet-50 text-violet-700 border-violet-200",
  "체험/전시": "bg-teal-50 text-teal-700 border-teal-200",
};

export const GRADE_BADGE: Record<string, string> = {
  A: "bg-amber-50 text-amber-700 border-amber-200",
  B: "bg-slate-50 text-slate-700 border-slate-200",
  N: "bg-slate-50 text-slate-400 border-slate-200",
};
