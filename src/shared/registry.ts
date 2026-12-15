/** 허브 필터용 분류 */
export type Category = '전략' | '육성' | '보드' | '퍼즐' | '액션' | '데일리';

export const CATEGORIES: Category[] = ['전략', '육성', '보드', '퍼즐', '액션', '데일리'];

/** 게임 식별자 — 저장소 이름이기도 하므로 한번 정하면 바꾸지 않는다 */
export type GameId = 'samguk';

/** 게임 메타데이터(제목·설명·강조색) */
export interface GameMeta {
  id: GameId;
  /** 페이지 경로. 없으면 id를 그대로 쓴다 (id는 저장소 이름이라 경로와 다를 수 있다) */
  path?: string;
  title: string;
  /** 부제 (원어/영문) */
  subtitle: string;
  emoji: string;
  /** 허브 카드에 쓰는 한 줄 설명 */
  desc: string;
  /** 조작 요약 — 마우스·키보드가 있는 기기에서 허브 카드에 보인다 */
  controls: string;
  /** 터치 화면용 조작 요약. 없으면 controls 를 그대로 쓴다(키보드 안내는 터치 화면에서 숨긴다) */
  touchControls?: string;
  /** 게임을 소개하는 짧은 서사 (2~3줄) */
  lore: string[];
  /** 허브 필터에 쓰는 큰 분류 */
  category: Category;
  tags: string[];
  /** 카드/헤더 강조색 (CSS 색상) */
  accent: string;
}

export const GAMES: GameMeta[] = [
  {
    id: 'samguk',
    title: '천하삼분',
    subtitle: 'THREE KINGDOMS · 天下三分',
    emoji: '🏯',
    desc: '190~280년 53개 도시, 정사에 실존한 인물 700여 명. 내정·인사·외교·계략과 육각 칸 공성전으로 천하를 통일합니다.',
    controls: '클릭 · 휠 확대 · Shift+Enter 턴 종료',
    touchControls: '탭 · 끌어서 이동 · 두 손가락 확대',
    category: '전략',
    tags: ['전략', '역사', '싱글', '핫시트'],
    accent: '#d4a24c',
    lore: [
      '한 왕조가 저물자 천하는 쉰세 개의 성으로 나뉘었다.',
      '땅을 넓히는 것은 군사지만, 지키는 것은 사람이다.',
      '셋으로 나뉜 것은 언젠가 하나로 돌아간다.',
    ],
  },
];

export function gameById(id: GameId): GameMeta {
  const meta = GAMES.find((g) => g.id === id);
  if (!meta) throw new Error(`알 수 없는 게임: ${id}`);
  return meta;
}

/** 서비스 워커 범위(사이트 첫 화면) — 이 저장소는 게임 하나뿐이라 첫 화면이 곧 게임이다 */
export const HUB_HREF = './';
