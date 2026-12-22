# 천하삼분 (three-kingdoms-web) — 작업 안내

브라우저에서 바로 도는 삼국지 역사 전략 게임. 후한 말 53개 도시, 정사 실존 인물 700여 명.
Vite + React 18 + TypeScript + Zustand, 3D는 three.js. 배포는 GitHub Pages 하나뿐이다.

- 플레이: https://leeyunjai82.github.io/three-kingdoms-web/
- 설계 문서(규칙·수치의 기준): `docs/PROMPT.md` — 규칙을 바꾸면 이 문서도 같이 고친다.
- 2026-12에 `yjworks/games`(게임 모음)에서 떼어 왔다. 그 저장소는 이제 없다.

## 사용자와 일하는 방식

- 늘 한국어 존댓말. 결론 먼저, 근거는 짧게. 서론·마무리 요약 없이.
- 라이브러리·파일·함수 이름은 원문 그대로 쓴다.
- 모르면 지어내지 말고 「확인 필요」라고 적는다. 틀린 부분은 짚는다.
- 사용자는 휴대폰(Android)으로 보는 일이 많다. 화면을 바꾸면 휴대폰 크기(390×844)도 확인한다.
- 화면을 바꿨으면 스크린샷을 찍어 보여 준다(아래 「3D 화면 확인」).
- 「머지·반영해」 = PR을 만들어 `main`에 머지 → GitHub Actions가 Pages에 배포. 배포 성공과 실제 주소 응답까지 확인하고 보고한다.

## 꼭 지킬 것

- **코에이 등 상용 게임의 자료·그림·대사를 쓰지 않는다.** 인물 능력치·설명은 정사 기반으로 새로 쓴 것이다.
  대사는 모두 새로 쓰고, 『삼국지연의』(퍼블릭 도메인) 장면에서 착안하는 것까지만 한다.
- **CDN·외부 호스트 금지.** 한 번 열면 오프라인에서도 돌아야 한다(서비스 워커). 라이브러리는 npm으로 번들,
  큰 자원은 `public/` 에 넣고 출처·라이선스를 `README.md`·`docs/THIRD_PARTY_ASSETS.md` 에 적는다.
- **경로는 상대 경로.** `base: './'` 라 `/three-kingdoms-web/` 하위 경로에서 돈다. 코드에서 정적 파일은
  `'./samguk/terrain.webp'` 처럼 페이지 기준 상대 경로로 부른다.
- **저장 호환.** 저장 키(`ROOT_NS = 'games'` → `games:samguk:…`)와 `SAVE_VERSION`을 함부로 바꾸지 않는다.
  `GameState`·`Officer`·`Faction` 에 새 필드를 넣을 때는 선택(`?`)으로 두고 없을 때를 처리한다(옛 세이브).
- **엔진은 순수·결정적.** `src/engine/` 은 화면을 모르고, 난수는 `rng.ts`(`chance`, `rint`, `pick`, `rnd`)만 쓴다.
  `Math.random` 금지. 연출용 선택(대사 고르기 등)은 난수를 쓰지 말고 seed로 고른다(전투 결과가 바뀌지 않게).
- 주석·커밋 메시지는 한국어. 커밋 제목은 `천하삼분: …` 꼴.
- 커밋 끝에 붙이는 출처 줄(Co-Authored-By 등)은 세션이 알려 주는 것을 따른다. 모델 이름은 코드·커밋·PR에 넣지 않는다.

## 명령

```bash
npm install
npm run dev        # 개발 서버 (http://localhost:5173/)
npm test           # vitest — tests/*.test.ts
npm run typecheck  # tsc --noEmit
npm run build      # tsc && vite build → dist/
```

푸시 전에 `npm run typecheck && npm test && npm run build` 를 돌린다. CI(`.github/workflows/pages.yml`)도 같은 순서이고,
`main` 이면 그대로 Pages에 배포한다.

## 구조

| 경로 | 내용 |
|---|---|
| `src/engine/` | 규칙. `turn.ts`(달 진행·전투 정산·통일 판정), `battle.ts`(육각 칸 전투·전법·협공·일기토), `ai.ts`(컴퓨터 세력), `commands.ts`(명령), `growth.ts`(장수 성장), `decisions.ts`(매달 결정 카드), `goals.ts`(천명), `events.ts`(역사 사건), `shouts.ts`(전장 대사) |
| `src/data/` | 도시·도로·지리·장수(`officers/`)·시나리오(`scenarios.ts`, 시작 소속 예외는 `overrides`)·보물 |
| `src/ui/` | React 화면. `Game.tsx`(본 화면·메뉴), `CityPanel`·`CommandSheet`(명령), `BattleView.tsx`(전투), `MapView.tsx`(2D/3D 지도 전환) |
| `src/ui/three/` | three.js. `BattleScene.ts`(3D 전장), `battleModels.ts`(병사·장수·배·성·집 모형, 캔버스 무늬), `battleEnv.ts`(하늘·들판·강줄기·먼 산), `surface.ts`(땅·물·바람 셰이더 조각과 잡음 무늬), `flora.ts`(나무·풀 모양), `particles.ts`(날씨·먼지·불티), `sceneUtil.ts`(정리·합치기 도구), `WorldScene.ts`(3D 천하 지도), `cityModel.ts`(지도 위 도시 모형), `gpu.ts`(GPU 판정·화질 설정) |
| `src/ui/art/` | 2D 그림(초상·전장 바닥·도시 풍경·사건 삽화) |
| `src/shared/` | 공용 틀(상단 바·도움말·저장소·서비스 워커). 원래 게임 모음에서 온 것 |
| `src/audio.ts` | 배경음악·효과음(전부 Web Audio로 합성) |
| `public/samguk/` | 지도 지형·뭍 가면·고도 그림(`scripts/samguk-*.py` 로 다시 만든다) |
| `public/vendor/fonts/` | Noto Serif KR 부분집합('Cheonha Serif')·Pretendard. 새 한자·글자를 쓰면 `scripts/samguk-font.py` 로 부분집합을 다시 만든다 |

## 3D 메모

- three 0.186: `THREE.Clock` 대신 `THREE.Timer`, 그림자는 `PCFShadowMap`(PCFSoft는 없어짐).
- GPU 판정(`gpu.ts`): WebGL 없음 → 2D 고정, 소프트웨어 렌더링 → 2D 기본, GPU → 3D 기본. 초당 12장 아래면 화질을 낮추고
  그래도 느리면(사람이 고른 적 없을 때만) 2D로 내려간다. 메뉴 「3D 화질」 높음이면 낮추지 않는다.
- 여러 부대가 나눠 쓰는 지오메트리·재질·텍스처에는 `userData.shared`(텍스처는 `.shared`)를 달고, `disposeDeep` 은 그것을 건너뛴다.
  장면을 닫을 때 `disposeShared()` 로 한꺼번에 푼다.
- 전장 바닥은 판보다 사방 `MARGIN`(6단위) 넓게 같은 그림으로 이어 그리고, 바깥 들판(`battleEnv`)은 그 자리를 뚫은 모양이다.
  이음새 색은 `groundColor(season)` 하나로 맞추고, 얼룩은 `Surface.ground()` 가 세계 좌표로 안팎에 똑같이 입힌다(한쪽만 끄면 이음새가 보인다).
- 물가는 칸 모양이 아니라 번지게 한 높이로 판다. 물 재질은 정점 속성 `aDepth`(깊이)로 물가를 자르고, 판 가장자리의 강은 `mouths()` → `buildEnv` 가 밖으로 잇는다.
- 부대·표시를 세울 높이는 `heightAt`(강바닥)이 아니라 `world()`/`standAt()`(다리 널판·수면)을 쓴다.
- 성·집처럼 움직이지 않는 모형은 `mergeStatic` 으로 재질마다 합친다(그리기 호출 1,600 → 160회). 새 모형도 `add()` 로 넣으면 합쳐진다.
- 그림체는 사실성 위주다. 병사·말은 `loft()`(굵기가 변하는 관)로 빚고, 나무·풀은 `flora.ts` 가 그린 잎무늬 판(`Surface.foliage`), 바위·흙벽·기와는 `Surface.weathered` 로 때와 결을 입힌다.
  `flatShading` 이나 원색은 쓰지 않는다. 세력 색은 `tintsOf` 로 가라앉히고, 병종·세력은 깃발로 알아보게 한다. 성벽은 후한 때의 판축(다진 흙) 벽이다.
- 천하 지도의 도시는 크기별 모형 셋을 나눠 쓰고, 흙벽·기와·회벽 무늬를 한 장에 모아 도시마다 한 번에 그린다(정점 속성 `aCell` = 무늬 칸). 도시 둘레 땅은 `levelCities()` 가 평평하게 고른다.
- 작은 화면(짧은 변 500px 미만)·낮은 화질은 `lite` — 병사·잎·풀 수, 셰이더 무늬 겹침, 화소 배율(1.6)을 줄인다.
- 점광원(`PointLight`)을 넣고 빼지 않는다 — 개수가 바뀌면 모든 재질이 다시 만들어져 멈칫한다. 불빛은 더하기 합성 판으로 낸다.
- 하늘·지도 바깥은 `toneMapped: false`. 안개 빛깔이 톤 보정을 받지 않아서, 켜 두면 지평선에 띠가 생긴다.
- 계절은 음력 달 기준: 1~3 봄, 4~6 여름, 7~9 가을, 10~12 겨울(`ui/labels.ts` 의 `seasonOf`).
- 개발 서버에서만 `window.__sgBattle` 로 3D 전장 장면에 닿을 수 있다(점검용, 배포 빌드엔 없음).

## 3D 화면 확인(클라우드 세션)

클라우드 컨테이너에는 GPU가 없어 Chromium이 SwiftShader로 그린다. Playwright는 미리 깔려 있다(`require('playwright')`).

- 실행 인자: `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist`
- 실제 기기 모습으로 보려면 페이지를 열고 localStorage에 넣은 뒤 새로고침:
  `games:samguk:gfx` = `"high"`(고화질 강제), `games:samguk:battleview` = `true`, `games:samguk:map3d` = `true|false`
- 소프트웨어 렌더링이라 스크린샷 한 장에 1~2분 걸린다. `page.screenshot({ timeout: 240000 })`.
  화면이 무거워 Playwright의 `click()` 이 「stable」 대기에서 멈추면 `page.evaluate(() => el.click())` 로 누른다.
- 근접 확인: 개발 서버에서 `window.__sgBattle.camera`·`.controls.target` 을 옮기고 찍는다.
  연출 카메라는 `__sgBattle.play([{ id: 1, type: 'cine', from: [q, r], to: [q2, r2] }])`.
- 2D만 볼 때는 `--disable-gpu` 로 띄우면 훨씬 빠르다.

## 밸런스 확인

규칙·AI를 바꾸면 돌려 보고 숫자를 보고한다.

```bash
# 전투: 병력 비율별 공격 승률(기준: 1.0이면 대체로 0~40%, 1.5면 대부분 80~100%)
npx esbuild scripts/sim/battle.ts --bundle --platform=node --outfile=/tmp/sim-battle.js --log-level=error && node /tmp/sim-battle.js
# 판세: 컴퓨터끼리 60년(약 4~5분). 기준: 10년간 판도가 그대로인 구간 약 34%, 21판 중 통일 4회 안팎
npx esbuild scripts/sim/world.ts --bundle --platform=node --outfile=/tmp/sim-world.js --log-level=error && node /tmp/sim-world.js
```

## 알려진 사정

- 장수 소속 이력(`svc`)은 해 단위다. 시나리오가 그해 중간에 시작하면 그해 나중 일이 먼저 잡힐 수 있어
  `scenarios.ts` 의 `overrides` 로 바로잡는다(예: 208년 7월 시나리오의 형주 장수들).
- 253년 시나리오는 50년쯤 지나면 장수 자료가 바닥나 세력이 저절로 무너진다(자료 범위의 끝).
- 통일은 마지막 세력이 공백지까지 53개 도시를 모두 차지해야 한다. 주인 잃은 도시의 대군은 달마다 15%씩 흩어진다.
