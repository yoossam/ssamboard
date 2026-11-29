/*
 * 음성 입력(2026-11-29 세 모델 합의 — 휴대폰 중심). Claude API 에는 음성 인식이 없어 브라우저 내장 음성 인식(Web Speech, 한국어)을 쓴다.
 *  - 무료·새 패키지 없음·두 판 공통. 지원 안 되는 브라우저에선 단추를 숨긴다(도움말에 키보드 🎤 받아쓰기 안내).
 *  - 한 번 눌러 말하고 다시 눌러 멈춤. 알아들은 글은 입력줄에 채우기만 한다 — 바로 보내지 않는다(소음·오인식·개인정보).
 *  - 처음 한 번은 "소리가 브라우저 음성 인식 서비스로 갈 수 있다·학생 이름은 말하지 말라"를 보이고 동의를 받는다.
 */
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { Button } from '../components/ui';
import { useApp } from '../lib/store';

type Rec = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: any) => void) | null;
  onerror: ((e: any) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

const Ctor = (): (new () => Rec) | null => {
  const w = typeof window === 'undefined' ? null : (window as any);
  return (w && (w.SpeechRecognition || w.webkitSpeechRecognition)) || null;
};
export const voiceSupported = () => Ctor() !== null;
const CONSENT = 'ssb-voice-consent';

const ERR: Record<string, string> = {
  'not-allowed': '마이크를 쓸 수 없어요. 브라우저 설정에서 마이크를 허용하거나 키보드의 🎤 받아쓰기를 써 주세요.',
  'service-not-allowed': '이 브라우저는 음성 인식을 막아 두었어요. 키보드의 🎤 받아쓰기를 써 주세요.',
  'no-speech': '잘 안 들렸어요. 조용한 곳에서 다시 누르거나 직접 입력해 주세요.',
  'audio-capture': '마이크를 찾지 못했어요.',
  network: '음성 인식 서비스에 연결하지 못했어요. 키보드의 🎤 받아쓰기나 직접 입력을 써 주세요.',
};

/**
 * 🎤 단추. base() 는 지금 입력줄 글, onText 는 (쓰던 글 + 알아들은 글)을 넣는다.
 * size 는 단추 지름(px).
 */
export function VoiceButton({ base, onText, size = 40 }: { base: () => string; onText: (text: string) => void; size?: number }) {
  const toast = useApp((s) => s.toast);
  const [state, setState] = useState<'idle' | 'ask' | 'listening'>('idle');
  const rec = useRef<Rec | null>(null);
  const start = useRef('');
  const heard = useRef('');
  const cancelled = useRef(false);

  useEffect(() => () => rec.current?.abort(), []);
  if (!voiceSupported()) return null;

  const begin = () => {
    const C = Ctor();
    if (!C) return;
    const r = new C();
    r.lang = 'ko-KR';
    r.continuous = true;
    r.interimResults = true;
    start.current = base().trim();
    heard.current = '';
    cancelled.current = false;
    r.onresult = (e: any) => {
      let text = '';
      for (let i = 0; i < e.results.length; i++) text += e.results[i][0]?.transcript ?? '';
      heard.current = text.trim();
      onText([start.current, heard.current].filter(Boolean).join(' '));
    };
    r.onerror = (e: any) => {
      if (e?.error === 'aborted') return;
      toast(ERR[e?.error] ?? '음성 인식이 멈췄어요. 다시 누르거나 직접 입력해 주세요.', 'error');
      // 오류 뒤 '듣고 있어요'가 남지 않게 바로 멈춘 상태로(브라우저에 따라 onend 가 안 올 수 있다)
      setState('idle');
      rec.current = null;
    };
    r.onend = () => {
      // 취소면 말하기 전 글로 되돌린다
      if (cancelled.current) onText(start.current);
      setState('idle');
      rec.current = null;
    };
    rec.current = r;
    try {
      r.start();
      setState('listening');
    } catch {
      toast('음성 인식을 시작하지 못했어요. 키보드의 🎤 받아쓰기를 써 주세요.', 'error');
    }
  };

  const click = () => {
    if (state === 'listening') return rec.current?.stop();
    if (localStorage.getItem(CONSENT) !== 'yes') return setState('ask');
    begin();
  };

  return (
    <span className="relative flex shrink-0 items-center" data-voice>
      {state === 'listening' && (
        <span className="mr-1 flex items-center gap-1 rounded-full bg-danger/10 px-2 py-1 text-xs font-bold whitespace-nowrap text-danger" role="status">
          <span className="voice-dot size-2 rounded-full bg-danger" />
          듣고 있어요
          <button
            type="button"
            className="ml-1 underline"
            onClick={() => {
              cancelled.current = true;
              rec.current?.abort();
            }}
          >
            취소
          </button>
        </span>
      )}
      <button
        type="button"
        aria-label={state === 'listening' ? '말하기 멈추기' : '말로 입력하기'}
        aria-pressed={state === 'listening'}
        title={state === 'listening' ? '멈추기 — 알아들은 글은 입력줄에 남아요(바로 보내지 않아요)' : '말로 입력하기(확인한 뒤 보내요)'}
        onClick={click}
        style={{ width: size, height: size }}
        className={`flex shrink-0 items-center justify-center rounded-full transition ${state === 'listening' ? 'bg-danger text-white' : 'text-sub hover:bg-tint hover:text-accent'}`}
      >
        <Icon name="mic" size={20} />
      </button>
      {state === 'ask' && (
        <div role="dialog" aria-label="음성 입력 안내" className="anim-fade absolute right-0 bottom-full z-50 mb-2 w-[min(320px,86vw)] rounded-2xl border bg-card p-3 text-sm shadow-xl">
          <p className="font-bold">말로 입력하기</p>
          <p className="mt-1 leading-relaxed text-sub">
            소리는 브라우저의 음성 인식 서비스(구글·애플 등)로 전송될 수 있어요. <b className="text-ink">학생 이름·연락처는 말하지 마세요.</b> 알아들은 글은 입력줄에 채워지고, 확인한 뒤 보내면 선택한
            AI 로 갑니다.
          </p>
          <div className="mt-2 flex justify-end gap-1.5">
            <Button icon="close" onClick={() => setState('idle')}>
              취소
            </Button>
            <Button
              icon="mic"
              tone="primary"
              onClick={() => {
                localStorage.setItem(CONSENT, 'yes');
                begin();
              }}
            >
              알겠어요, 켜기
            </Button>
          </div>
        </div>
      )}
    </span>
  );
}
