// 데이터 조회 실패·누락 경고 배너 (R4).
// 로더가 에러를 삼켜 "데이터 없음"처럼 보이던 문제 — 실패 사유를 화면에 그대로 보여준다.
// 서버/클라이언트 어디서나 사용 가능(상태 없음).

export default function LoadWarnings({ warnings }: { warnings: (string | null | undefined)[] }) {
  const list = warnings.filter((w): w is string => Boolean(w));
  if (list.length === 0) return null;
  return (
    <div
      role="alert"
      className="border-[2px] border-amber-500 bg-amber-50 px-3 py-2 text-[11.5px] font-bold text-amber-900"
    >
      {list.map((w, i) => (
        <p key={i}>⚠ {w}</p>
      ))}
    </div>
  );
}
