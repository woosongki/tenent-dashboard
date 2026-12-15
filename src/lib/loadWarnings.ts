import "server-only";
import { cache } from "react";

// 요청 단위 조회 실패 수집기 (R4).
//   로더들이 `if (error) return []` 로 실패를 삼켜 화면엔 "데이터 없음"처럼만 보이던 문제.
//   반환 형태는 그대로 두고, 실패 사유를 여기에 적어 두면 페이지가 <LoadWarnings> 로 노출한다.
//   React cache → 서버 컴포넌트 렌더 1회(요청) 동안만 공유. 렌더 밖(라우트 핸들러)에선 기록만 버려진다.

const bag = cache((): string[] => []);

function message(err: unknown): string {
  if (err && typeof err === "object" && "message" in err) return String((err as { message: unknown }).message);
  return String(err);
}

/** 테이블 없음/컬럼 없음이면 SQL 미적용 안내를 덧붙인다. */
function withHint(msg: string): string {
  return /relation .* does not exist|could not find the table|column .* does not exist/i.test(msg)
    ? `${msg} (Supabase SQL 미적용 가능성 — supabase/ 폴더의 해당 SQL 실행 필요)`
    : msg;
}

export function noteLoadError(scope: string, err: unknown): void {
  const msg = withHint(message(err));
  console.error(`[load] ${scope}:`, msg);
  try {
    bag().push(`${scope}을(를) 불러오지 못했습니다: ${msg}`);
  } catch {
    // 렌더 컨텍스트 밖 — 로그만 남긴다
  }
}

/** 지금까지 이 요청에서 기록된 경고 (호출 시점 기준 — 로더 await 이후에 읽을 것). */
export function getLoadWarnings(): string[] {
  try {
    return [...new Set(bag())];
  } catch {
    return [];
  }
}
