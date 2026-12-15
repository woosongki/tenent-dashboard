"use client";

import { useCallback, useSyncExternalStore } from "react";

// localStorage 값 구독 (R6: effect 안 setState 대신 useSyncExternalStore).
//   · 다른 탭 변경: "storage" 이벤트
//   · 같은 탭 변경: setLocalStorageValue 가 쏘는 커스텀 이벤트
//   · SSR/첫 하이드레이션: null (서버 스냅샷) → 이후 실제 값으로 갱신

const LOCAL_EVENT = "lifestyle:local-storage";

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function setLocalStorageValue(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // 저장 불가(사생활 보호 모드 등) — 화면 상태만 바뀌지 않는다
  }
  window.dispatchEvent(new CustomEvent(LOCAL_EVENT, { detail: key }));
}

export function useLocalStorageValue(key: string): string | null {
  const subscribe = useCallback(
    (cb: () => void) => {
      const onStorage = (e: StorageEvent) => { if (e.key === key) cb(); };
      const onLocal = (e: Event) => { if ((e as CustomEvent<string>).detail === key) cb(); };
      window.addEventListener("storage", onStorage);
      window.addEventListener(LOCAL_EVENT, onLocal);
      return () => {
        window.removeEventListener("storage", onStorage);
        window.removeEventListener(LOCAL_EVENT, onLocal);
      };
    },
    [key],
  );
  return useSyncExternalStore(subscribe, () => read(key), () => null);
}
