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
 * PC 안내(2026-11-30 선생님 PC: "마이크·카메라는 연결돼 있는데 음성 인식 연결이 안 됨").
 * network 오류는 마이크가 아니라 브라우저가 말소리를 글자로 바꾸는 회사 서버(크롬=구글)에 닿지 못한 것 —
 * 크롬이 아닌 브라우저(웨일·브레이브 등은 그 서버를 못 씀)·학교 방화벽·관리 PC 정책. PC 에는 운영체제 받아쓰기를 안내한다.
 */
const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);
const isPhone = typeof navigator !== 'undefined' && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
const osDictation = isMac ? '맥 받아쓰기(Fn 키 두 번)' : 'Windows 받아쓰기(Windows 키 + H)';
const browserName = (): string => {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  if (/Whale/.test(ua)) return '웨일';
  if (/Edg\//.test(ua)) return '엣지';
  if ((navigator as any)?.brave) return '브레이브';
  if (/OPR\//.test(ua)) return '오페라';
  if (/Chrome\//.test(ua)) return '크롬';
  if (/Safari\//.test(ua)) return '사파리';
  return '이 브라우저';
};
function errorText(err: string): string {
  if (isPhone) return ERR[err] ?? '음성 인식이 멈췄어요. 다시 누르거나 직접 입력해 주세요.';
  const b = browserName();
  if (err === 'network')
    return `마이크는 정상인데, ${b === '이 브라우저' ? b : `${b} 브라우저`}가 말소리를 글자로 바꾸는 서버에 연결하지 못했어요. ${b === '크롬' ? '학교 망이 막았을 수 있어요(핫스팟으로 해 보기).' : '크롬에서 열면 될 수 있어요.'} 지금은 입력칸을 누르고 ${osDictation}를 쓰세요.`;
  if (err === 'service-not-allowed' || err === 'not-allowed') return `${b}에서 음성 인식이나 마이크가 막혀 있어요(주소창 왼쪽 자물쇠 → 마이크 허용). 지금은 입력칸을 누르고 ${osDictation}를 쓰세요.`;
  return (ERR[err] ?? '음성 인식이 멈췄어요. 다시 누르거나 직접 입력해 주세요.').replace('키보드의 🎤 받아쓰기', osDictation);
}

/**
 * 🎤 단추. base() 는 지금 입력줄 글, onText 는 (쓰던 글 + 알아들은 글)을 넣는다.
 * size 는 단추 지름(px).
 */
export function VoiceButton({ base, onText, size = 40 }: { base: () => string; onText: (text: string) => void; size?: number }) {
  const toast = useApp((s) => s.toast);
  const [state, setState] = useState<'idle' | 'ask' | 'listening'>('idle');
  // 듣는 동안 보여 줄 것(2026-11-29 "음성인식 중인지 드러나지 않아"): 말 기다림 → 듣는 중, 확정된 글·아직 확정 전 글
  const [live, setLive] = useState<{ phase: 'wait' | 'hearing'; done: string; interim: string }>({ phase: 'wait', done: '', interim: '' });
  const rec = useRef<Rec | null>(null);
  const start = useRef('');
  const finals = useRef('');
  const wanted = useRef(false);
  const cancelled = useRef(false);
  const startedAt = useRef(0);

  useEffect(
    () => () => {
      wanted.current = false;
      rec.current?.abort();
    },
    [],
  );
  if (!voiceSupported()) return null;

  const join = (...parts: string[]) =>
    parts
      .map((x) => x.trim())
      .filter(Boolean)
      .join(' ');
  const finish = () => {
    wanted.current = false;
    rec.current = null;
    onText(cancelled.current ? start.current : join(start.current, finals.current));
    setState('idle');
  };

  /**
   * 한 번 듣기. 안드로이드 크롬은 연속 듣기(continuous)에서 말을 멈출 때까지 중간 결과를 거의 안 보내서,
   * 짧게 듣고(continuous=false) 끝나면 바로 이어 듣는다 — 그래야 말하는 동안 글이 조금씩 보인다.
   */
  const listenOnce = () => {
    const C = Ctor();
    if (!C) return finish();
    const r = new C();
    r.lang = 'ko-KR';
    r.continuous = false;
    r.interimResults = true;
    let sessionFinal = '';
    let gotAny = false;
    // 한 번 듣기의 끝은 한 번만 처리한다(멈추기와 저절로 끝남이 겹쳐도 글이 두 번 붙지 않게)
    let ended = false;
    (r as any).onspeechstart = () => setLive((l) => ({ ...l, phase: 'hearing' }));
    r.onresult = (e: any) => {
      if (ended) return;
      gotAny = true;
      let fin = '';
      let mid = '';
      for (let k = 0; k < e.results.length; k++) {
        const t = e.results[k][0]?.transcript ?? '';
        if (e.results[k].isFinal) fin += t;
        else mid += t;
      }
      sessionFinal = fin;
      const done = join(finals.current, fin);
      setLive({ phase: 'hearing', done, interim: mid.trim() });
      onText(join(start.current, done, mid));
    };
    r.onerror = (e: any) => {
      const err = e?.error;
      if (err === 'aborted') return;
      if (err === 'no-speech') {
        // 조용하면 한 번 더 기다린다(처음부터 아무 말도 없었고 20초가 넘으면 멈춤)
        if (!finals.current && Date.now() - startedAt.current > 20_000) {
          toast(errorText('no-speech'), 'error');
          wanted.current = false;
        }
        return;
      }
      toast(errorText(err), 'error');
      wanted.current = false;
    };
    r.onend = () => {
      if (ended) return;
      ended = true;
      if (sessionFinal || gotAny) finals.current = join(finals.current, sessionFinal);
      setLive((l) => ({ ...l, done: finals.current, interim: '' }));
      // 아직 듣는 중이면(멈추기·취소 전) 이어서, 2분이 넘으면 멈춤
      if (wanted.current && Date.now() - startedAt.current < 120_000) {
        setTimeout(() => (wanted.current ? listenOnce() : finish()), 80);
        return;
      }
      finish();
    };
    rec.current = r;
    try {
      r.start();
    } catch {
      toast(isPhone ? '음성 인식을 시작하지 못했어요. 키보드의 🎤 받아쓰기를 써 주세요.' : `음성 인식을 시작하지 못했어요. 입력칸을 누르고 ${osDictation}를 쓰세요.`, 'error');
      finish();
    }
  };

  const begin = () => {
    start.current = base().trim();
    finals.current = '';
    cancelled.current = false;
    wanted.current = true;
    startedAt.current = Date.now();
    setLive({ phase: 'wait', done: '', interim: '' });
    setState('listening');
    listenOnce();
  };

  const stop = () => {
    wanted.current = false;
    if (rec.current) rec.current.stop();
    else finish();
  };
  const cancel = () => {
    cancelled.current = true;
    wanted.current = false;
    if (rec.current) rec.current.abort();
    finish();
  };

  const click = () => {
    if (state === 'listening') return stop();
    if (localStorage.getItem(CONSENT) !== 'yes') return setState('ask');
    begin();
  };

  return (
    <span className="relative flex shrink-0 items-center" data-voice>
      {state === 'listening' && (
        <div
          role="status"
          aria-live="polite"
          data-voice-live
          className="anim-fade fixed bottom-28 left-1/2 z-50 w-[min(420px,calc(100vw-24px))] -translate-x-1/2 rounded-2xl border-2 border-danger/60 bg-card p-3 shadow-xl"
        >
          <div className="flex items-center gap-2">
            <span className="relative flex size-9 shrink-0 items-center justify-center rounded-full bg-danger text-white">
              <span className="voice-ring absolute inset-0 rounded-full bg-danger" />
              <Icon name="mic" size={18} />
            </span>
            <p className="min-w-0 flex-1 text-base font-bold text-danger">{live.phase === 'hearing' ? '듣고 있어요…' : '말해 보세요'}</p>
          </div>
          <p className="mt-2 min-h-12 text-base leading-relaxed break-words">
            {live.done || live.interim ? (
              <>
                <span>{live.done}</span> <span className="text-sub">{live.interim}</span>
              </>
            ) : (
              <span className="text-sub">말하는 대로 여기에 글이 나와요</span>
            )}
          </p>
          <div className="mt-2 flex justify-end gap-1.5">
            <Button icon="close" onClick={cancel}>
              취소
            </Button>
            <Button icon="check" tone="primary" onClick={stop}>
              다 말했어요
            </Button>
          </div>
          <p className="mt-1.5 text-right text-xs text-sub">입력칸에 넣기만 해요 — 확인한 뒤 보내세요</p>
        </div>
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
        <div
          role="dialog"
          aria-label="음성 입력 안내"
          className="anim-fade fixed bottom-28 left-1/2 z-50 w-[min(420px,calc(100vw-24px))] -translate-x-1/2 rounded-2xl border bg-card p-3 text-sm shadow-xl"
        >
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
