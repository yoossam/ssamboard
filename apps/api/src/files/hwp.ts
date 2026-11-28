/*
 * 옛 한글(.hwp, HWP 5.0) 글자 뽑기(2026-11-29 학교 업무 흐름 ①, 세 모델 합의 C).
 * 공문 붙임 대부분이 .hwp 라서 본문 글자만 읽는다: OLE2 복합 문서 → BodyText/Section* 스트림 → (압축이면) raw deflate 풀기 → PARA_TEXT(태그 67) 레코드의 UTF-16 글자.
 * 표 안 글도 같은 레코드라 함께 나온다(칸 구분은 줄바꿈). 서식·그림·수식은 읽지 않는다. 쓰기는 하지 않는다(결과는 hwpx 로).
 * 지키는 것: 입력 10MB, 풀린 합계 20MB·압축률 100배, 레코드 50만 개·섹션 200개 상한. 배포용·암호 문서는 분명히 거절한다.
 * 풀기는 Node·브라우저 모두에 있는 DecompressionStream('deflate-raw') — 새 패키지 없이 두 판(서버·드라이브)에서 같이 돈다.
 */

const MAX_INPUT = 10 * 1024 * 1024;
const MAX_INFLATED = 20 * 1024 * 1024;
const MAX_RATIO = 100;
const MAX_RECORDS = 500_000;
const MAX_SECTIONS = 200;
const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;

export class HwpError extends Error {}

interface DirEntry {
  name: string;
  type: number;
  start: number;
  size: number;
  child: number;
  left: number;
  right: number;
}

/** OLE2(복합 문서) 읽기 — 필요한 만큼만(FAT·DIFAT·미니 스트림) */
class Cfb {
  private readonly dv: DataView;
  private readonly sectorSize: number;
  private readonly miniSectorSize: number;
  private readonly miniCutoff: number;
  private readonly fat: number[] = [];
  private readonly miniFat: number[] = [];
  readonly entries: DirEntry[] = [];
  private miniStream: Uint8Array = new Uint8Array(0);

  constructor(private readonly buf: Uint8Array) {
    this.dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const sig = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
    if (buf.length < 512 || sig.some((b, i) => buf[i] !== b)) throw new HwpError('한글(HWP 5.0) 파일이 아닙니다. 한글에서 HWPX 나 PDF 로 저장해 주세요.');
    const shift = this.dv.getUint16(30, true);
    if (shift !== 9 && shift !== 12) throw new HwpError('파일 구조가 이상합니다.');
    this.sectorSize = 1 << shift;
    this.miniSectorSize = 1 << this.dv.getUint16(32, true);
    this.miniCutoff = this.dv.getUint32(56, true);
    const numFat = this.dv.getUint32(44, true);
    const dirStart = this.dv.getUint32(48, true);
    const miniFatStart = this.dv.getUint32(60, true);
    let difatStart = this.dv.getUint32(68, true);
    const numDifat = this.dv.getUint32(72, true);
    // FAT 섹터 목록: 머리 109칸 + DIFAT 사슬
    const fatSectors: number[] = [];
    for (let i = 0; i < 109 && fatSectors.length < numFat; i++) fatSectors.push(this.dv.getUint32(76 + i * 4, true));
    for (let n = 0; n < numDifat && difatStart !== ENDOFCHAIN && difatStart !== FREESECT && fatSectors.length < numFat; n++) {
      const off = this.offset(difatStart);
      const per = this.sectorSize / 4 - 1;
      for (let i = 0; i < per && fatSectors.length < numFat; i++) fatSectors.push(this.dv.getUint32(off + i * 4, true));
      difatStart = this.dv.getUint32(off + per * 4, true);
    }
    if (fatSectors.length > 20_000) throw new HwpError('파일이 너무 큽니다.');
    for (const s of fatSectors) {
      const off = this.offset(s);
      for (let i = 0; i < this.sectorSize / 4; i++) this.fat.push(this.dv.getUint32(off + i * 4, true));
    }
    // 디렉터리
    const dir = this.chain(dirStart);
    for (let i = 0; i + 128 <= dir.length; i += 128) {
      const d = new DataView(dir.buffer, dir.byteOffset + i, 128);
      const nameLen = d.getUint16(64, true);
      let name = '';
      for (let c = 0; c + 2 <= Math.min(nameLen, 64) - 2; c += 2) name += String.fromCharCode(d.getUint16(c, true));
      this.entries.push({
        name,
        type: d.getUint8(66),
        left: d.getUint32(68, true),
        right: d.getUint32(72, true),
        child: d.getUint32(76, true),
        start: d.getUint32(116, true),
        size: d.getUint32(120, true),
      });
    }
    const root = this.entries[0];
    if (!root || root.type !== 5) throw new HwpError('파일 구조가 이상합니다.');
    if (miniFatStart !== ENDOFCHAIN && miniFatStart !== FREESECT) {
      const mf = this.chain(miniFatStart);
      const mv = new DataView(mf.buffer, mf.byteOffset, mf.byteLength);
      for (let i = 0; i + 4 <= mf.length; i += 4) this.miniFat.push(mv.getUint32(i, true));
    }
    this.miniStream = this.chain(root.start, root.size);
  }

  private offset(sector: number): number {
    const off = (sector + 1) * this.sectorSize;
    if (off + this.sectorSize > this.buf.length) throw new HwpError('파일이 잘렸거나 손상됐습니다.');
    return off;
  }

  /** 큰 섹터 사슬 */
  private chain(start: number, size?: number): Uint8Array {
    const parts: Uint8Array[] = [];
    let s = start;
    let guard = 0;
    while (s !== ENDOFCHAIN && s !== FREESECT) {
      if (++guard > this.fat.length + 1 || (s >= this.fat.length && this.fat.length > 0)) throw new HwpError('파일이 손상됐습니다(섹터 사슬).');
      const off = this.offset(s);
      parts.push(this.buf.subarray(off, off + this.sectorSize));
      s = this.fat.length ? this.fat[s] : ENDOFCHAIN;
    }
    const all = concat(parts);
    return size === undefined ? all : all.subarray(0, Math.min(size, all.length));
  }

  /** 미니 섹터 사슬(작은 스트림) */
  private miniChain(start: number, size: number): Uint8Array {
    const parts: Uint8Array[] = [];
    let s = start;
    let guard = 0;
    while (s !== ENDOFCHAIN && s !== FREESECT) {
      if (++guard > this.miniFat.length + 1) throw new HwpError('파일이 손상됐습니다(미니 사슬).');
      const off = s * this.miniSectorSize;
      if (off + this.miniSectorSize > this.miniStream.length) throw new HwpError('파일이 손상됐습니다(미니 스트림).');
      parts.push(this.miniStream.subarray(off, off + this.miniSectorSize));
      s = this.miniFat[s] ?? ENDOFCHAIN;
    }
    return concat(parts).subarray(0, size);
  }

  read(e: DirEntry): Uint8Array {
    return e.size < this.miniCutoff ? this.miniChain(e.start, e.size) : this.chain(e.start, e.size);
  }

  /** 저장소 안의 자식들(빨강·검정 나무를 따라) */
  children(storage: DirEntry): DirEntry[] {
    const out: DirEntry[] = [];
    const seen = new Set<number>();
    const walk = (i: number) => {
      if (i === FREESECT || i >= this.entries.length || seen.has(i)) return;
      seen.add(i);
      const e = this.entries[i];
      walk(e.left);
      out.push(e);
      walk(e.right);
    };
    walk(storage.child);
    return out;
  }

  find(name: string, parent?: DirEntry): DirEntry | undefined {
    return (parent ? this.children(parent) : this.children(this.entries[0])).find((e) => e.name === name);
  }
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** raw deflate 풀기 — 상한을 넘으면 멈춘다 */
async function inflateRaw(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  void writer.write(data as any).catch(() => undefined);
  void writer.close().catch(() => undefined);
  const reader = ds.readable.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let r: { done: boolean; value?: any };
    try {
      r = await reader.read();
    } catch {
      throw new HwpError('본문 압축을 풀지 못했습니다(손상된 파일).');
    }
    if (r.done) break;
    total += (r.value as Uint8Array).length;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw new HwpError('본문이 너무 큽니다(풀면 20MB 를 넘음).');
    }
    parts.push(r.value as Uint8Array);
  }
  return concat(parts);
}

const PARA_TEXT = 67;
/** 글자 하나 자리(1칸): 0, 10(줄바꿈), 13(문단 끝), 24~31. 나머지 0~31 은 8칸짜리 조종 문자 */
const ONE_UNIT = new Set([0, 10, 13, 24, 25, 26, 27, 28, 29, 30, 31]);

function sectionText(data: Uint8Array, counter: { n: number }): string {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let pos = 0;
  const out: string[] = [];
  while (pos + 4 <= data.length) {
    if (++counter.n > MAX_RECORDS) throw new HwpError('문서가 너무 복잡합니다.');
    const head = dv.getUint32(pos, true);
    pos += 4;
    const tag = head & 0x3ff;
    let size = head >>> 20;
    if (size === 0xfff) {
      if (pos + 4 > data.length) break;
      size = dv.getUint32(pos, true);
      pos += 4;
    }
    if (pos + size > data.length) break;
    if (tag === PARA_TEXT) {
      let line = '';
      for (let i = 0; i + 2 <= size;) {
        const ch = dv.getUint16(pos + i, true);
        if (ch >= 32) {
          line += String.fromCharCode(ch);
          i += 2;
        } else if (ONE_UNIT.has(ch)) {
          if (ch === 10) line += '\n';
          i += 2;
        } else {
          if (ch === 9) line += '\t';
          i += 16;
        }
      }
      if (line.trim()) out.push(line.replace(/\s+$/, ''));
    }
    pos += size;
  }
  return out.join('\n');
}

/** .hwp → 글자. 읽을 수 없으면 HwpError(사람에게 보일 말) */
export async function hwpText(input: Uint8Array): Promise<string> {
  if (input.length > MAX_INPUT) throw new HwpError('HWP 파일이 너무 큽니다(10MB 까지).');
  const cfb = new Cfb(input);
  const header = cfb.find('FileHeader');
  if (!header) throw new HwpError('한글(HWP 5.0) 파일이 아닙니다(HWP 3.0 이하이거나 다른 파일). 한글에서 HWPX 나 PDF 로 저장해 주세요.');
  const h = cfb.read(header);
  const sig = new TextDecoder('ascii').decode(h.subarray(0, 17));
  if (!sig.startsWith('HWP Document File')) throw new HwpError('한글(HWP 5.0) 파일이 아닙니다.');
  const flags = new DataView(h.buffer, h.byteOffset, h.byteLength).getUint32(36, true);
  if (flags & 0x2) throw new HwpError('암호가 걸린 한글 파일은 읽을 수 없습니다. 암호를 풀고 다시 저장해 주세요.');
  if (flags & 0x4) throw new HwpError('배포용 한글 문서는 읽을 수 없습니다. 한글에서 PDF 로 저장해 첨부해 주세요.');
  const compressed = (flags & 0x1) !== 0;
  const body = cfb.find('BodyText');
  if (!body) throw new HwpError('본문(BodyText)이 없는 한글 파일입니다.');
  const sections = cfb
    .children(body)
    .filter((e) => /^Section\d+$/.test(e.name))
    .sort((a, b) => Number(a.name.slice(7)) - Number(b.name.slice(7)));
  if (sections.length === 0) throw new HwpError('본문 구역이 없습니다.');
  if (sections.length > MAX_SECTIONS) throw new HwpError('구역이 너무 많습니다.');
  let inflated = 0;
  const counter = { n: 0 };
  const texts: string[] = [];
  for (const s of sections) {
    const raw = cfb.read(s);
    let data = raw;
    if (compressed) {
      data = await inflateRaw(raw, MAX_INFLATED - inflated);
      if (raw.length > 0 && data.length / raw.length > MAX_RATIO) throw new HwpError('압축이 비정상적입니다.');
    }
    inflated += data.length;
    texts.push(sectionText(data, counter));
  }
  return texts.filter(Boolean).join('\n\n');
}
