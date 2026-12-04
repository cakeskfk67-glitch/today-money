// 실행: node test-village.js
const assert = require("assert");
const V = require("./village-logic.js");

const ok = (cond, name) => { assert.ok(cond, name); console.log("OK  ", name); };
const eq = (a, b, name) => { assert.deepStrictEqual(a, b, name); console.log("OK  ", name); };

// 1) 시작 위치는 서 있을 수 있는 곳
ok(V.canStand(V.SPAWN.x, V.SPAWN.y), "시작 위치에 설 수 있다");

// 2) 지도 밖·가장자리 숲·연못·건물·나무는 막힘, 길은 열림
ok(V.isBlocked(-1, 5) && V.isBlocked(5, 99), "지도 밖은 막힘");
ok(V.isBlocked(0, 5) && V.isBlocked(23, 5) && V.isBlocked(5, 0) && V.isBlocked(5, 15), "가장자리는 숲이라 막힘");
ok(V.isBlocked(10, 10), "연못은 막힘");
ok(V.isBlocked(3, 3), "건물 안은 막힘");
ok(V.isBlocked(7, 3), "안쪽 나무는 막힘");
ok(!V.isBlocked(11, 7), "가운데 길은 열림");
ok(V.isBlocked(1.5, 2) === true, "정수가 아닌 칸은 막힘(잘못된 입력 방어)");

// 3) 이동: 열린 곳은 이동, 벽 쪽은 막혀서 제자리, 벽을 따라 미끄러짐
eq(V.move({ x: 11.5, y: 7.5 }, 0.1, 0), { x: 11.6, y: 7.5 }, "열린 곳으로 이동");
const wall = V.move({ x: 11.5, y: 8.7 }, 0, 0.5); // 아래는 연못(9칸)
ok(wall.y === 8.7, "연못 쪽으로는 못 들어감");
const slide = V.move({ x: 11.5, y: 8.7 }, 0.2, 0.5);
ok(Math.abs(slide.x - 11.7) < 1e-9 && slide.y === 8.7, "벽을 만나면 옆으로 미끄러짐");
const edge = V.move({ x: 1.5, y: 7.5 }, -1, 0);
ok(edge.x === 1.5, "가장자리 숲을 못 넘어감");

// 4) 문: 문 칸에 서면 건물을 알려줌
eq(V.doorAt({ x: 10.5, y: 5.5 }).id, "store", "가게 문 칸");
eq(V.doorAt({ x: 3.2, y: 5.9 }).id, "history", "노트집 문 칸");
eq(V.doorAt({ x: 20.5, y: 7.5 }).id, "chest", "보물상자 앞");
eq(V.doorAt({ x: 11.5, y: 7.5 }), null, "문이 아니면 null");

// 5) 모든 건물 문 칸이 열려 있고, 시작점에서 걸어서 갈 수 있다
const sx = Math.floor(V.SPAWN.x);
const sy = Math.floor(V.SPAWN.y);
for (const b of V.BUILDINGS.concat([V.CHEST])) {
  ok(!V.isBlocked(b.door.x, b.door.y), b.name + " 문 칸이 열려 있음");
  const path = V.findPath(sx, sy, b.door.x, b.door.y);
  ok(path !== null && path.length > 0, b.name + " 까지 길이 있음");
}

// 6) 탭 목표: 건물을 탭하면 문으로, 막힌 곳은 null, 열린 곳은 그 칸
eq(V.tapTarget(4.5, 3.5), { x: 3, y: 5 }, "건물 탭 → 문 칸");
eq(V.tapTarget(10.5, 10.5), null, "연못 탭 → 무시");
eq(V.tapTarget(11.2, 7.9), { x: 11, y: 7 }, "빈 땅 탭 → 그 칸");

// 7) 길찾기: 제자리, 막힌 목적지, 경로는 막힌 칸을 지나지 않음
eq(V.findPath(11, 7, 11, 7), [], "같은 칸이면 빈 경로");
eq(V.findPath(11, 7, 10, 10), null, "연못으로는 길 없음");
const p = V.findPath(11, 7, 17, 12);
ok(p.every((c) => !V.isBlocked(c.x, c.y)), "경로의 모든 칸이 열려 있음");
ok(p.every((c, i) => Math.abs(c.x - (i ? p[i - 1].x : 11)) + Math.abs(c.y - (i ? p[i - 1].y : 7)) === 1), "경로는 한 칸씩 이어짐");

console.log("\n마을 로직 테스트 모두 통과");
