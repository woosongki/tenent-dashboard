// 공실 CSV(공실N월N주.CSV) → VacancyRow[] 변환 — 브라우저 업로드(E1)·테스트 공용 순수 함수.
// scripts/import-vacancy.mjs 와 같은 규칙. CSV 는 보통 CP949 이고 헤더가 5행에 걸쳐 머지돼 있다.
//
// 컬럼(0-index): 0 영업본부 1 지점 2 층 3 패션 4 비패션 5 외식 6 기존 브랜드 7 대안1 8 대안2
//               9 면적(PY) 10 담당 카테고리 11 진척사항 12 비고 … 18 MD 의견

import * as XLSX from "xlsx";
import { isResolvedRow, type VacancyRow } from "@/lib/vacancy";

/** 바이트 → 문자열. UTF-8 로 읽어 깨지면(치환문자) CP949(euc-kr) 로 다시 읽는다. */
export function decodeVacancyCsv(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const replacementRatio = (utf8.match(/�/g) ?? []).length / Math.max(utf8.length, 1);
  if (replacementRatio < 0.001 && /[가-힣]/.test(utf8)) return utf8.replace(/^﻿/, "");
  return new TextDecoder("euc-kr").decode(bytes);
}

function clean(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\s+/g, " ").trim();
  return s === "" || s === "-" ? null : s;
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[, ]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function normalizeStage(raw: unknown): string | null {
  const v = clean(raw);
  if (!v) return null;
  const m = v.match(/^([1-5])\s*단계/);
  return m ? `${m[1]}단계` : v;
}

function normalizeCategory(raw: unknown): string | null {
  const v = clean(raw);
  if (!v) return null;
  return v.replace(/\([^)]*\)/g, "").trim();
}

export interface VacancyParsed {
  records: VacancyRow[];
  resolvedCount: number;
}

export function parseVacancyCsv(text: string): VacancyParsed {
  const wb = XLSX.read(text, { type: "string", raw: false });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "" });

  // 데이터 시작 — "영업N본부" 가 0번 컬럼에 처음 나오는 행
  let start = -1;
  for (let i = 0; i < rows.length; i++) {
    const v = rows[i]?.[0];
    if (typeof v === "string" && /^영업\d+본부/.test(v.trim())) { start = i; break; }
  }
  if (start < 0) throw new Error("데이터 시작 행(영업N본부)을 찾지 못했습니다. 공실 CSV 원본인지 확인하세요.");

  const records: VacancyRow[] = [];
  for (let i = start; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const branch = clean(r[1]);
    if (!branch) continue;
    const segments: string[] = [];
    if (clean(r[3])) segments.push("패션");
    if (clean(r[4])) segments.push("비패션");
    if (clean(r[5])) segments.push("외식");
    records.push({
      headquarters: clean(r[0]),
      branch,
      floor: clean(r[2]),
      segments,
      currentBrand: clean(r[6]),
      altBrands: [clean(r[7]), clean(r[8])].filter((x): x is string => Boolean(x)),
      areaPy: num(r[9]),
      category: normalizeCategory(r[10]),
      stage: normalizeStage(r[11]),
      note: clean(r[12]),
      mdOpinion: clean(r[18]),
    });
  }
  return { records, resolvedCount: records.filter(isResolvedRow).length };
}
