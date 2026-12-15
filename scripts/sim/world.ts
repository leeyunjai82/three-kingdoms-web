/**
 * 판세 확인 — 7개 시나리오를 컴퓨터끼리 60년씩 3번 돌려 10년마다 세력 수·최대 세력 도시 수를 찍는다.
 *   npx esbuild scripts/sim/world.ts --bundle --platform=node --outfile=/tmp/sim-world.js --log-level=error && node /tmp/sim-world.js
 * 4~5분 걸린다. 끝에 「10년간 판도가 그대로인 구간」 비율과 깨끗한 통일 횟수를 낸다.
 * 기준(2026-12): 그대로인 구간 약 34%, 21판 중 통일 4회 안팎(교착이 늘면 AI 공격 기준·장수 배치를 의심).
 */
import { SCENARIOS } from '../../src/data/scenarios';
import { newGame } from '../../src/engine/setup';
import { advance } from '../../src/engine/turn';

let still = 0, spans = 0, clean = 0;
for (const sc of SCENARIOS) {
  for (const seed of [11, 22, 33]) {
    const s = newGame(sc.id, [], undefined, seed);
    const total = Object.keys(s.cities).length;
    const track: [number, number][] = [];
    for (let m = 0; m < 12 * 60 && !s.over; m++) {
      advance(s, 1);
      if (m % 120 === 119) {
        const alive = s.factions.filter((f) => f.alive);
        track.push([alive.length, Math.max(...alive.map((f) => Object.values(s.cities).filter((c) => c.owner === f.idx).length))]);
      }
    }
    for (let i = 1; i < track.length; i++) { spans++; if (track[i][0] === track[i - 1][0] && Math.abs(track[i][1] - track[i - 1][1]) <= 1) still++; }
    const alive = s.factions.filter((f) => f.alive);
    const empty = Object.values(s.cities).filter((c) => c.owner < 0).length;
    if (s.over && 'winner' in s.over && empty === 0) clean++;
    const top = alive.map((f) => [f.key, Object.values(s.cities).filter((c) => c.owner === f.idx).length] as const).sort((a, b) => b[1] - a[1])[0];
    console.log(sc.id, seed, s.over ? `OVER ${s.year}` : `open ${s.year}`, `alive ${alive.length}`, `top ${top?.[0]} ${top?.[1]}/${total}`, `empty ${empty}`, track.map(([f, t]) => `${f}f/${t}`).join(' '));
  }
}
console.log(`10년간 그대로 ${still}/${spans} (${Math.round((still / Math.max(1, spans)) * 100)}%), 통일 ${clean}회`);
