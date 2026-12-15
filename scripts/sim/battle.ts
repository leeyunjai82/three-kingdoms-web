/**
 * 전투 밸런스 확인 — 조조군이 여러 성을 병력 비율 1.0·1.5·2.0으로 30번씩 쳐서 이긴 비율을 본다(위임 전투 규칙 그대로).
 *   npx esbuild scripts/sim/battle.ts --bundle --platform=node --outfile=/tmp/sim-battle.js --log-level=error && node /tmp/sim-battle.js
 * 기준(2026-12): 비율 1.0이면 대체로 0~40%(하비 수공 80%대, 한중 100%, 영안 0%), 1.5면 대부분 80~100%.
 */
import { autoResolve, createBattle } from '../../src/engine/battle';
import { autoAllot } from '../../src/engine/commands';
import { newGame } from '../../src/engine/setup';
import type { CityId } from '../../src/data/types';

const cases: [CityId, CityId][] = [['chenliu', 'puyang'], ['qiao', 'xiaopei'], ['chenliu', 'luoyang'], ['xiapi', 'xiaopei'], ['xiaopei', 'xiapi'], ['changan', 'hanzhong'], ['jiangling', 'yongan']];
for (const [from, to] of cases) for (const ratio of [1.0, 1.5, 2.0]) {
  let wins = 0, floods = 0;
  const reasons: Record<string, number> = {};
  for (let i = 0; i < 30; i++) {
    const s = newGame('s200', [], undefined, 300 + i);
    const cao = s.factions.find((f) => f.ruler === 'caocao')!;
    const tc = s.cities[to];
    tc.troops = 25000; tc.wall = 50;
    if (tc.owner < 0 || tc.owner === cao.idx) tc.owner = s.factions.find((f) => f.ruler === 'yuanshao')!.idx;
    Object.values(s.officers).filter((o) => o.status === 'serving' && o.faction === tc.owner).slice(0, 6).forEach((o) => { o.city = to; });
    const team = Object.values(s.officers).filter((o) => o.status === 'serving' && o.faction === cao.idx).slice(0, 8).map((o) => o.id);
    const troops = autoAllot(s, team, 25000 * ratio);
    const bs = createBattle(s, { faction: cao.idx, from, to, officers: team, troops, food: 20000, gold: 0 });
    autoResolve(bs);
    if (bs.over!.winner === 0) wins++;
    if (bs.floodUsed) floods++;
    const key = bs.over!.reason.replace(/^.*?(본진|모두|총대장|버텨|승부)/, '$1').slice(0, 6);
    reasons[key] = (reasons[key] ?? 0) + 1;
  }
  console.log(to, 'ratio', ratio, 'win', (wins / 30).toFixed(2), 'flood', floods, JSON.stringify(reasons));
}
