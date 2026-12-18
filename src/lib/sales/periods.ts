// 매출 기간·일수 유틸 — 단일 소스 (C3).
// 예전엔 queries.ts · lifestyleReport.ts · ingest.ts 가 각자 말일/누적일 계산을 복제해,
// 일수 규칙을 고칠 때 한쪽만 바뀌는 위험이 있었다. 순수 함수(서버·브라우저 공용).

/** 기간 정보가 없을 때의 월 일수 기본값 */
export const DEFAULT_MONTH_DAYS = 30;

/** 'YYYY-MM' 또는 'YYYYMM' → 그 달의 말일(28~31). 형식이 틀리면 30. */
export function daysInMonth(ym: string): number {
  const d = ym.replace(/[^0-9]/g, "");
  const y = Number(d.slice(0, 4)), m = Number(d.slice(4, 6));
  if (!y || !m) return DEFAULT_MONTH_DAYS;
  return new Date(y, m, 0).getDate();   // 다음달 0일 = 이번달 말일
}

/** 해당 연도 1/1 ~ 기준월(throughYm) 말일 경과일수. 기준월을 모르면 181(상반기). */
export function cumDays(year: string, throughYm: string | null): number {
  const y = Number(year);
  if (!throughYm || Number.isNaN(y)) return 181;
  const m = Number(throughYm.replace(/[^0-9]/g, "").slice(4, 6));
  if (!m) return 181;
  const end = new Date(y, m, 0), start = new Date(y, 0, 1);
  return Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
}

/** 전년 동월: '2026-12' → '2025-12' */
export function prevYearYm(ym: string): string {
  return `${Number(ym.slice(0, 4)) - 1}${ym.slice(4)}`;
}

const RANGE_RE = /(\d{4})-(\d{2})-(\d{2})\s*[-~]\s*(\d{4})-(\d{2})-(\d{2})/;

/**
 * 조회기간 텍스트 → 끝 월 'YYYY-MM' (누적 파일의 마감월). 형식이 아니면 null.
 *   'YYYY-MM-DD - YYYY-MM-DD' · 'YYYY.MM - YYYY.MM' · 'YYYY-MM ~ YYYY-MM' · 'YYYY년 1~11월'
 */
export function rangeEndYm(text: string): string | null {
  const d = text.match(RANGE_RE);
  if (d) return `${d[4]}-${d[5]}`;
  const m = text.match(/(\d{4})[.-](\d{1,2})\s*[-~]\s*(\d{4})[.-](\d{1,2})(?![.\d-])/);
  if (m && +m[4] >= 1 && +m[4] <= 12) return `${m[3]}-${m[4].padStart(2, "0")}`;
  const k = text.match(/(\d{4})\s*년\s*(\d{1,2})\s*[~-]\s*(\d{1,2})\s*월/);
  if (k && +k[3] >= 1 && +k[3] <= 12) return `${k[1]}-${k[3].padStart(2, "0")}`;
  return null;
}

/** 'YYYY-MM-DD - YYYY-MM-DD' 텍스트 → 양끝 포함 일수. 형식이 아니면 null. */
export function rangeDays(text: string): number | null {
  const m = text.match(RANGE_RE);
  if (!m) return null;
  const a = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const b = Date.UTC(+m[4], +m[5] - 1, +m[6]);
  if (!(b >= a)) return null;
  return Math.round((b - a) / 86400000) + 1;
}
