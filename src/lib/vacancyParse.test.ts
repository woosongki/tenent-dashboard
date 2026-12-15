// E1: 공실 CSV 파서 — 머지 헤더 건너뛰기, 진척/카테고리 정규화, KPI 해결 건수, CP949 디코딩
import { describe, it, expect } from "vitest";
import { decodeVacancyCsv, parseVacancyCsv } from "./vacancyParse";

const CSV = [
  "공실 현황,,,,,,,,,,,,",
  ",,,구분,,,,대안,,,,,",
  "영업본부,지점,층,패션,비패션,외식,기존 브랜드,1안,2안,면적(PY),담당 카테고리,진척사항,비고,,,,,,MD 의견",
  "영업1본부,강서점,2F,O,,,구브랜드,신브랜드A,신브랜드B,120.5,리빙,3단계 진행,메모,,,,,,좋음",
  "영업1본부,부천점,B1,,O,O,,대안C,,\"1,050\",리징(신규),4단계,,,,,,,",
  "영업2본부,대전점,1F,O,,,,,,-,여성,2단계,,,,,,,",
  ",,,,,,,,,,,,",
].join("\n");

describe("parseVacancyCsv", () => {
  it("데이터 시작 행부터 읽고 빈 행은 건너뛴다", () => {
    const { records } = parseVacancyCsv(CSV);
    expect(records.map((r) => r.branch)).toEqual(["강서점", "부천점", "대전점"]);
  });

  it("구분·대안·면적·카테고리·진척 정규화", () => {
    const [a, b, c] = parseVacancyCsv(CSV).records;
    expect(a.segments).toEqual(["패션"]);
    expect(a.altBrands).toEqual(["신브랜드A", "신브랜드B"]);
    expect(a.areaPy).toBe(120.5);
    expect(a.stage).toBe("3단계");
    expect(a.mdOpinion).toBe("좋음");
    expect(b.segments).toEqual(["비패션", "외식"]);
    expect(b.category).toBe("리징");
    expect(b.areaPy).toBe(1050);
    expect(c.areaPy).toBeNull();
  });

  it("KPI 해결 = 리징·리빙 × 3·4단계", () => {
    expect(parseVacancyCsv(CSV).resolvedCount).toBe(2);
  });

  it("시작 행이 없으면 친절한 오류", () => {
    expect(() => parseVacancyCsv("a,b\n1,2")).toThrow(/영업N본부/);
  });

  it("UTF-8(BOM 포함)은 그대로, 깨지면 CP949 로 읽는다", () => {
    const utf8 = new TextEncoder().encode("﻿영업1본부,강서점");
    expect(decodeVacancyCsv(utf8)).toBe("영업1본부,강서점");
    // "강서" CP949 바이트
    const cp949 = new Uint8Array([0xb0, 0xad, 0xbc, 0xad]);
    expect(decodeVacancyCsv(cp949)).toBe("강서");
  });
});
