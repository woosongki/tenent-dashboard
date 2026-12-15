"use client";

import { useSyncExternalStore } from "react";

const noopSubscribe = () => () => {};

/**
 * 클라이언트 마운트 여부. recharts ResponsiveContainer를 SSR/0-size에서
 * 렌더해 width(-1) 경고가 나는 것을 막기 위해, 마운트 후에만 차트를 렌더할 때 사용.
 * 서버 스냅샷 false → 하이드레이션 후 true (effect 안 setState 없이).
 */
export function useMounted(): boolean {
  return useSyncExternalStore(noopSubscribe, () => true, () => false);
}
