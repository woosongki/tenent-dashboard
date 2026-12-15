"use client";

import type { SidebarTheme } from "@/lib/tokens";
import { setLocalStorageValue, useLocalStorageValue } from "./useLocalStorageValue";

const STORAGE_KEY = "lifestyle.sidebar.theme";

export function useSidebarTheme(): [SidebarTheme, (t: SidebarTheme) => void] {
  const stored = useLocalStorageValue(STORAGE_KEY);
  const theme: SidebarTheme = stored === "dark" ? "dark" : "light";

  function update(t: SidebarTheme) {
    setLocalStorageValue(STORAGE_KEY, t);
  }

  return [theme, update];
}
