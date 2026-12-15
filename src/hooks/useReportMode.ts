"use client";

import { useEffect } from "react";
import { setLocalStorageValue, useLocalStorageValue } from "./useLocalStorageValue";

const STORAGE_KEY = "lifestyle.reportMode";

/**
 * 임원 보고 모드 — 형광 액센트를 paper/yellow-light로 톤다운.
 * body에 .mono 클래스를 toggle.
 */
export function useReportMode(): [boolean, (v: boolean) => void] {
  const enabled = useLocalStorageValue(STORAGE_KEY) === "1";

  useEffect(() => {
    document.body.classList.toggle("mono", enabled);
  }, [enabled]);

  function update(v: boolean) {
    setLocalStorageValue(STORAGE_KEY, v ? "1" : "0");
  }

  return [enabled, update];
}
