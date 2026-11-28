/*
 * 안내 페이지 블록(2026-11-29 학교 업무 흐름 ③, 세 모델 합의 E).
 * 보드에는 초안을 보이고, [게시]를 눌러야 바깥 공유 링크(게시본)가 바뀐다. 초안이 게시본과 다르면 알린다.
 * 글은 모두 글자로만 그린다(HTML 해석 없음). 링크는 https 만(서버가 다시 검사).
 */
import { useState } from 'react';
import { checkPage, pageChanged, pageParts, type BlockDto, type PageSpec, type PublishedPage } from '@jarvis/shared';
import { Icon } from '../components/Icon';
import { Button, ButtonRow, Field, Notice, Sheet, inputClass } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { boardKey, queryClient, refresh } from '../lib/data';
import { shortWhen } from '../lib/format';
import { useApp } from '../lib/store';

const EMPTY: PageSpec = { body: '', links: [], contact: '' };
const pageOf = (b: BlockDto) => (b.config.page as PageSpec | undefined) ?? EMPTY;

export function PageView({ page, big }: { page: PageSpec; big?: boolean }) {
  const parts = pageParts(page.body);
  return (
    <div className={`space-y-2 ${big ? 'text-base' : 'text-sm'}`}>
      {parts.map((x, i) =>
        'h' in x ? (
          <h3 key={i} className={`font-bold ${big ? 'pt-2 text-lg' : 'pt-1 text-base'}`}>
            {x.h}
          </h3>
        ) : (
          <p key={i} className="leading-relaxed whitespace-pre-wrap">
            {x.p}
          </p>
        ),
      )}
      {page.links.length > 0 && (
        <ul className="space-y-1 pt-1">
          {page.links.map((l) => (
            <li key={l.url}>
              <a href={l.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent underline">
                <Icon name="link" size={14} />
                {l.title}
              </a>
            </li>
          ))}
        </ul>
      )}
      {page.contact && <p className="pt-1 text-sub">문의: {page.contact}</p>}
    </div>
  );
}

export function PageBody({ block }: { block: BlockDto }) {
  const open = useApp((s) => s.open);
  const toast = useApp((s) => s.toast);
  const [busy, setBusy] = useState(false);
  const page = pageOf(block);
  const published = block.config.published as PublishedPage | undefined;
  const changed = pageChanged(page, published);
  const publish = async () => {
    setBusy(true);
    try {
      await api.patch(`/blocks/${block.id}`, { config: { published: page } });
      await refresh('board');
      toast('게시했어요 · 공유 링크에 지금 내용이 보여요');
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex h-full flex-col" data-page-block>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-rule px-3 py-1.5 text-xs">
        <span className={`rounded-full px-2 py-0.5 font-bold ${published ? 'bg-tint text-accent' : 'bg-ground text-sub'}`}>
          {published ? `게시됨 · ${shortWhen(published.at)}` : '초안(바깥에 안 보임)'}
        </span>
        {published && changed && <span className="font-bold text-danger">고친 내용 아직 게시 안 함</span>}
        <span className="flex-1" />
        <Button icon="edit" onClick={() => open({ kind: 'page-edit', blockId: block.id })}>
          고치기
        </Button>
        <Button icon="send" tone={changed ? 'primary' : undefined} disabled={busy || !changed} onClick={() => void publish()}>
          {published ? '다시 게시' : '게시'}
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {page.body || page.links.length ? <PageView page={page} /> : <p className="text-sm text-sub">아직 내용이 없어요. [고치기]나 AI 창으로 써 보세요.</p>}
      </div>
    </div>
  );
}

/** 안내 페이지 고치기 창 — 본문(빈 줄로 단락, "## " 소제목), 링크(한 줄에 "이름 | https://주소"), 문의 */
export function PageEditPanel({ blockId }: { blockId: string }) {
  const close = useApp((s) => s.close);
  const toast = useApp((s) => s.toast);
  const block = queryBlock(blockId);
  const start = block ? pageOf(block) : EMPTY;
  const [body, setBody] = useState(start.body);
  const [links, setLinks] = useState(start.links.map((l) => `${l.title} | ${l.url}`).join('\n'));
  const [contact, setContact] = useState(start.contact);
  const [busy, setBusy] = useState(false);
  const parsed = links
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [a, b] = l.includes('|') ? l.split('|').map((x) => x.trim()) : [l, l];
      return { title: a, url: b };
    });
  const checked = checkPage({ body, links: parsed, contact });
  const save = async () => {
    if (!checked.ok) return toast(checked.error, 'error');
    setBusy(true);
    try {
      await api.patch(`/blocks/${blockId}`, { config: { page: checked.page } });
      await refresh('board');
      toast('초안을 저장했어요 · 바깥에는 [게시]해야 보여요');
      close();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet
      title={`안내 페이지 고치기${block ? ` — ${block.title}` : ''}`}
      icon="edit"
      onClose={close}
      width={760}
      tall
      footer={
        <ButtonRow>
          <Button icon="close" onClick={close}>
            닫기
          </Button>
          <Button icon="save" tone="primary" disabled={busy || !checked.ok} onClick={() => void save()}>
            초안 저장
          </Button>
        </ButtonRow>
      }
    >
      <div className="space-y-3 p-4">
        <Field label="본문" hint='빈 줄로 단락을 나누고, "## " 로 시작하면 소제목이 돼요. 학생 이름·개인 연락처는 넣지 마세요.'>
          <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={12} className={`${inputClass} h-auto py-2`} />
        </Field>
        <Field label="링크" hint="한 줄에 하나: 이름 | https://주소">
          <textarea value={links} onChange={(e) => setLinks(e.target.value)} rows={3} className={`${inputClass} h-auto py-2`} placeholder="신청 설문 | https://forms.gle/..." />
        </Field>
        <Field label="문의(업무 연락처)">
          <input value={contact} onChange={(e) => setContact(e.target.value)} className={inputClass} placeholder="예: 교무실 02-000-0000" />
        </Field>
        {!checked.ok && (body || links) && <Notice tone="danger">{checked.error}</Notice>}
        {checked.ok && (
          <div className="rounded-xl border p-3">
            <p className="mb-1 text-xs font-bold text-sub">미리 보기</p>
            <PageView page={checked.page} />
          </div>
        )}
      </div>
    </Sheet>
  );
}

/** 보드 캐시에서 블록 하나 */
function queryBlock(id: string): BlockDto | undefined {
  return queryClient.getQueryData<{ blocks: BlockDto[] }>(boardKey())?.blocks.find((b) => b.id === id);
}
