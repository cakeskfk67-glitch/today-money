// ===== 마을 지도·이동 로직 (화면과 분리해서 node 로 테스트한다) =====
// 좌표는 "칸" 단위. 칸 (i, j)는 x: i~i+1, y: j~j+1 영역이다. 캐릭터 위치는 칸 좌표의 실수(발 아래 중심).

(function (root) {
  const MAP_W = 24;
  const MAP_H = 16;
  const HALF = 0.27; // 캐릭터 충돌 상자 반지름(칸). 문 한 칸 폭을 지나기에 충분히 작다.

  // 건물: 발판(footprint)은 지나갈 수 없고, door 칸에 서면 들어가기 버튼이 뜬다.
  // action: 기존 앱의 어느 화면을 여는지 (village.js 가 연결한다)
  const BUILDINGS = [
    { id: "history",  name: "노트집",   action: "history",  x: 2,  y: 2, w: 4, h: 3, door: { x: 3,  y: 5 },  color: "#f6a5b8", roof: "#e0607e" },
    { id: "store",    name: "가게",     action: "expense",  x: 9,  y: 2, w: 4, h: 3, door: { x: 10, y: 5 },  color: "#ffd88a", roof: "#f0a030" },
    { id: "calendar", name: "달력집",   action: "calendar", x: 16, y: 2, w: 4, h: 3, door: { x: 17, y: 5 },  color: "#a9d8f5", roof: "#4a9ad8" },
    { id: "bank",     name: "은행",     action: "setup",    x: 2,  y: 9, w: 4, h: 3, door: { x: 3,  y: 12 }, color: "#c9e8b0", roof: "#5fae4e" },
    { id: "library",  name: "도서관",   action: "stats",    x: 16, y: 9, w: 4, h: 3, door: { x: 17, y: 12 }, color: "#d9c4f0", roof: "#8a63c4" },
  ];
  // 용돈일 보물상자(1칸). 오른쪽 끝에 놓이고 왼쪽 칸에서 연다.
  const CHEST = { id: "chest", name: "보물상자", action: "chest", x: 21, y: 7, w: 1, h: 1, door: { x: 20, y: 7 } };

  const TREES = [
    // 가장자리 숲은 isBlocked 에서 따로 처리하고, 여기는 안쪽 나무
    [7, 3], [14, 3], [21, 3], [7, 9], [14, 13], [21, 11], [8, 13], [12, 14], [22, 13], [6, 6], [14, 6], [1, 6],
  ];
  const POND = { x: 9, y: 9, w: 4, h: 3 };
  const SPAWN = { x: 11.5, y: 7.5 };

  const inRect = (r, x, y) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;

  // 칸 (i, j)가 막혀 있는가 (지도 밖, 가장자리 숲, 나무, 연못, 건물, 보물상자)
  function isBlocked(i, j) {
    if (!Number.isInteger(i) || !Number.isInteger(j)) return true;
    if (i < 0 || j < 0 || i >= MAP_W || j >= MAP_H) return true;
    if (i === 0 || j === 0 || i === MAP_W - 1 || j === MAP_H - 1) return true; // 가장자리 숲
    for (const t of TREES) if (t[0] === i && t[1] === j) return true;
    if (inRect(POND, i, j)) return true;
    for (const b of BUILDINGS) if (inRect(b, i, j)) return true;
    if (inRect(CHEST, i, j)) return true;
    return false;
  }

  // 길로 칠할 칸: 가운데 가로길 + 문 앞 세로길
  function isPath(i, j) {
    if (isBlocked(i, j)) return false;
    if ((j === 7 || j === 8) && i >= 1 && i <= MAP_W - 2) return true;
    for (const b of BUILDINGS) {
      const dx = b.door.x;
      if (i === dx && ((b.door.y < 7 && j >= b.door.y && j <= 7) || (b.door.y > 8 && j >= 8 && j <= b.door.y))) return true;
    }
    return false;
  }

  // (x, y) 위치에 캐릭터 상자가 놓일 수 있는가
  function canStand(x, y) {
    for (const cx of [x - HALF, x + HALF]) {
      for (const cy of [y - HALF, y + HALF]) {
        if (isBlocked(Math.floor(cx), Math.floor(cy))) return false;
      }
    }
    return true;
  }

  // dx, dy(칸)만큼 이동. 가로와 세로를 따로 처리해서 벽을 따라 미끄러진다.
  function move(pos, dx, dy) {
    let { x, y } = pos;
    if (dx !== 0 && canStand(x + dx, y)) x += dx;
    if (dy !== 0 && canStand(x, y + dy)) y += dy;
    return { x, y };
  }

  // 위치가 서 있는 칸의 건물 문이면 그 건물을 돌려준다
  function doorAt(pos) {
    const i = Math.floor(pos.x);
    const j = Math.floor(pos.y);
    for (const b of BUILDINGS.concat([CHEST])) {
      if (b.door.x === i && b.door.y === j) return b;
    }
    return null;
  }

  // 화면을 탭한 지점(칸 좌표)을 걸어갈 목표 칸으로. 건물이나 보물상자를 탭하면 그 문 칸으로 간다.
  function tapTarget(x, y) {
    const i = Math.floor(x);
    const j = Math.floor(y);
    for (const b of BUILDINGS.concat([CHEST])) {
      if (inRect(b, i, j)) return { x: b.door.x, y: b.door.y };
    }
    if (isBlocked(i, j)) return null;
    return { x: i, y: j };
  }

  // 너비 우선 탐색: 칸 (sx, sy) → (tx, ty). 칸 목록(시작 칸 제외)을 돌려주고 못 가면 null.
  function findPath(sx, sy, tx, ty) {
    if (isBlocked(tx, ty) || isBlocked(sx, sy)) return null;
    if (sx === tx && sy === ty) return [];
    const key = (i, j) => j * MAP_W + i;
    const prev = new Map([[key(sx, sy), null]]);
    const queue = [[sx, sy]];
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    while (queue.length) {
      const [i, j] = queue.shift();
      for (const [di, dj] of dirs) {
        const ni = i + di;
        const nj = j + dj;
        if (isBlocked(ni, nj) || prev.has(key(ni, nj))) continue;
        prev.set(key(ni, nj), [i, j]);
        if (ni === tx && nj === ty) {
          const path = [];
          let cur = [ni, nj];
          while (cur && !(cur[0] === sx && cur[1] === sy)) {
            path.push({ x: cur[0], y: cur[1] });
            cur = prev.get(key(cur[0], cur[1]));
          }
          return path.reverse();
        }
        queue.push([ni, nj]);
      }
    }
    return null;
  }

  const api = { MAP_W, MAP_H, HALF, BUILDINGS, CHEST, TREES, POND, SPAWN, isBlocked, isPath, canStand, move, doorAt, tapTarget, findPath };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.VillageLogic = api;
})(typeof window !== "undefined" ? window : this);
