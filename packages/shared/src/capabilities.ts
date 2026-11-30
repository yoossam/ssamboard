/*
 * AI 기능 목록(2026-11-29 선생님 대원칙): "앱 기능은 AI 가 쓸 수 있는 기능으로 따로 등록하고, 설정에서 켜고 끄며, AI 는 켜진 기능을 조합해 처리한다."
 *  - 새 기능을 만들면 그 AI 도구를 여기 한 기능에 등록한다(시험 capabilities.test.ts 가 빠진 도구를 잡는다).
 *  - 설정 → AI 기능 탭이 이 목록을 그대로 그린다. 끈 기능의 도구는 AI 에게 아예 주지 않는다.
 *  - 바로 처리·승인·바깥은 도구마다 auto.ts(autoGroupOf)와 계획 검사가 정한다 — 여기의 level 은 사람에게 보여 줄 대표 위험도.
 */
export type CapabilityLevel = 'read' | 'auto' | 'approve' | 'external';
export interface Capability {
  id: string;
  label: string;
  /** AI 에게 말로 시키는 예 */
  example: string;
  /** 이 기능이 쓰는 AI 도구 */
  tools: string[];
  /** 대표 위험도: 읽기만 / 일부 바로 처리 / 늘 승인 / 바깥에 만듦·공개(승인+경고) */
  level: CapabilityLevel;
  /** 서버판에서만 */
  server?: boolean;
  /** 끌 수 없는 기본(보드 읽기·화면 열기) */
  core?: boolean;
}

export const CAPABILITIES: Capability[] = [
  { id: 'board', label: '보드 보기·블록', example: '할 일 블록 색을 분홍으로 바꿔 줘', tools: ['get_board', 'open_screen', 'create_block', 'update_block', 'delete_block'], level: 'auto', core: true },
  { id: 'tasks', label: '할 일', example: '금요일까지 동의서 걷기 넣어 줘', tools: ['list_tasks', 'add_task', 'update_task'], level: 'auto' },
  { id: 'events', label: '일정', example: '다음 주 화요일 3시 학년 회의 넣어 줘', tools: ['list_events', 'add_event', 'update_event'], level: 'auto' },
  { id: 'tables', label: '표·자료 집계', example: '수합 현황 표에서 안 낸 반 세어 줘', tools: ['list_tables', 'query_table', 'create_table', 'add_rows'], level: 'approve' },
  { id: 'notifications', label: '알림', example: '읽은 알림 정리해 줘', tools: ['list_notifications', 'mark_notifications'], level: 'approve' },
  { id: 'menus', label: '내 메뉴', example: '출결 메뉴 맨 위에 고정해 줘', tools: ['list_menus', 'create_menu', 'update_menu', 'delete_menu'], level: 'auto' },
  { id: 'results', label: '처리 결과·비용', example: '남은 일 있어? 이번 달 AI 얼마 썼어?', tools: ['list_followups', 'get_ai_cost'], level: 'read' },
  { id: 'memory', label: 'AI 기억', example: '앞으로 회의록은 세 줄로 써 줘 — 기억해', tools: ['remember', 'forget'], level: 'approve' },
  { id: 'files', label: '엑셀·한글 파일 고치기', example: '이 양식 날짜를 12월 5일로 채워 줘', tools: ['edit_file'], level: 'approve' },
  { id: 'youtube', label: '유튜브 검색', example: '자석 실험 영상 찾아서 도입에 넣어 줘', tools: ['search_youtube', 'check_youtube'], level: 'read' },
  { id: 'students', label: '학생 명단(이름을 AI 가 읽음)', example: '이 명렬표 사진으로 우리 반 명단 넣어 줘', tools: ['list_students', 'set_students'], level: 'approve' },
  { id: 'materials', label: '자료실(업무·수업)', example: '작년 정보 교육 계획서 내용으로 결과 보고서 써 줘', tools: ['find_materials', 'read_material'], level: 'auto' },
  { id: 'docs', label: '공문함', example: '이 공문 정리해 줘', tools: ['list_docs', 'update_doc'], level: 'auto' },
  { id: 'projects', label: '사업 카드·보고서', example: '이 사업 보고서 초안 써 줘', tools: ['list_projects', 'create_project', 'update_project', 'add_project_log'], level: 'auto' },
  { id: 'pages', label: '안내 페이지', example: '체험학습 안내 페이지 만들어 줘', tools: ['create_page', 'update_page', 'publish_page'], level: 'external' },
  { id: 'shares', label: '공유 링크', example: '일정 블록 학부모용 링크 만들어 줘', tools: ['list_shares', 'create_share'], level: 'external' },
  { id: 'google', label: '구글 설문·시트·문서·슬라이드', example: '방과후 신청 수합 시트 만들어 줘', tools: ['create_form', 'create_sheet', 'create_doc', 'create_slides'], level: 'external' },
  {
    id: 'lessons',
    label: '수업자료(HTML)',
    example: '자석의 성질 3학년 수업자료 만들어 줘 / 끌어서 맞히는 활동으로 만들어 줘',
    tools: ['list_lessons', 'create_lesson', 'update_lesson', 'publish_lesson'],
    level: 'auto',
  },
  { id: 'quiz', label: '수업 퀴즈', example: '분수 퀴즈 5문제 내 줘', tools: ['create_quiz', 'quiz_results'], level: 'external' },
  { id: 'links', label: '수업 자료·틸더스', example: '자석 수업 앱 추천해 줘', tools: ['add_links', 'tuilders_find_apps'], level: 'approve' },
  { id: 'api', label: '바깥 API 연결', example: '급식 API 로 이번 주 식단 보여 줘', tools: ['list_api', 'call_api', 'create_api_connection'], level: 'external', server: true },
];

export const CAPABILITY_LEVEL_LABEL: Record<CapabilityLevel, string> = { read: '읽기만', auto: '일부 바로 처리', approve: '늘 승인', external: '바깥에 만듦·공개(승인)' };

/** 도구 → 기능 id */
export const capabilityOfTool = (tool: string): string | null => CAPABILITIES.find((c) => c.tools.includes(tool))?.id ?? null;

/** 켜진 기능의 도구만 남긴다(끈 기능은 AI 에게 주지 않는다). core 는 늘 켜짐 */
export function allowedTools(disabled: readonly string[]): Set<string> {
  const off = new Set(disabled);
  return new Set(CAPABILITIES.filter((c) => c.core || !off.has(c.id)).flatMap((c) => c.tools));
}
