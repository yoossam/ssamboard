import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { qrMatrix, qrSvgPath } from '@jarvis/shared';

/**
 * 주소를 QR 로(학생이 휴대폰 카메라로 바로 연다). 바깥 라이브러리 없이 @jarvis/shared qr.ts 가 만든다.
 * 흰 바탕·검은 칸으로 고정한다(어두운 화면·색 바탕에서도 카메라가 읽게).
 * 누르면 화면 가득 크게(2026-11-30 선생님 "퀴즈 QR 은 누르면 확대") — 교실 뒤쪽 자리에서도 찍히게. 아무 데나 누르거나 Esc 로 닫는다.
 */
export function QrCode({ text, size = 220, label, zoom = true }: { text: string; size?: number | string; label?: string; zoom?: boolean }) {
  const svg = useMemo(() => {
    const g = qrMatrix(text);
    return g ? qrSvgPath(g) : null;
  }, [text]);
  const [big, setBig] = useState(false);
  useEffect(() => {
    if (!big) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation(); // 교실 화면의 Esc(나가기)보다 먼저 — 크게 보기만 닫는다
      setBig(false);
    };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [big]);
  if (!svg) return <p className="text-xs text-sub">주소가 길어 QR 을 만들 수 없습니다. 주소를 복사해 주세요.</p>;
  const draw = (px: number | string) => (
    <svg
      role="img"
      aria-label={label ?? 'QR 코드'}
      viewBox={`0 0 ${svg.size} ${svg.size}`}
      shapeRendering="crispEdges"
      className="block shrink-0 rounded-lg"
      style={{ background: '#fff', width: px, height: px }}
    >
      <path d={svg.d} fill="#000" />
    </svg>
  );
  if (!zoom) return draw(size);
  return (
    <>
      <button type="button" onClick={() => setBig(true)} title="눌러서 크게 보기" data-qr-zoom className="group relative shrink-0 cursor-zoom-in rounded-lg">
        {draw(size)}
        <span className="pointer-events-none absolute right-1.5 bottom-1.5 rounded-full bg-ink/80 px-2 py-0.5 text-[11px] text-white opacity-80 group-hover:opacity-100">🔍 크게</span>
      </button>
      {big &&
        createPortal(
          <div
            role="dialog"
            aria-label="QR 크게 보기"
            data-qr-big
            onClick={() => setBig(false)}
            className="anim-fade fixed inset-0 z-[120] flex cursor-zoom-out flex-col items-center justify-center gap-4 bg-ink/85 p-6"
          >
            <div className="rounded-3xl bg-white p-[2vmin] shadow-2xl">{draw('min(76vh, 86vw)')}</div>
            <p className="max-w-[86vw] text-center text-[clamp(1rem,2.2vw,1.6rem)] font-bold break-all text-white">{text}</p>
            <p className="text-sm text-white/70">아무 데나 누르면 닫혀요</p>
          </div>,
          document.body,
        )}
    </>
  );
}
