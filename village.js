// ===== 마을 화면: 캐릭터를 움직여 건물에 들어가면 기존 기능 화면이 열린다 =====
// 계산·저장은 app.js 가 맡고, 여기서는 그림과 조작만 한다.
// app.js 와의 연결: Village.update(데이터) ← 화면을 다시 그릴 때마다 / Village.onSpend(금액) ← 지출 기록 직후
//                   window.AppBridge ← 열기 기능 모음 (app.js 가 만든다)
(function () {
  "use strict";

  // 주소에 ?theme=... 나 ?classic=1 이 붙으면 마을을 끄고 예전 화면 그대로 쓴다
  const params = new URLSearchParams(location.search);
  const L = window.VillageLogic;
  if (!L || params.has("theme") || params.get("classic") === "1") return;

  const $ = (id) => document.getElementById(id);
  const panel = $("tab-village");
  const wrap = $("v-wrap");
  const canvas = $("v-canvas");
  if (!panel || !wrap || !canvas) return;
  const ctx = canvas.getContext("2d");
  const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const won = (n) => Math.abs(Math.round(n)).toLocaleString("ko-KR") + "원";
  const SEEN_KEY = "today-money-village-seen";
  const HERO_KEY = "today-money-hero";
  const HEROES = ["femaleAdventurer", "maleAdventurer", "malePerson", "femalePerson", "robot", "zombie"];

  // 탭 버튼과 화면 켜기
  const tabBtn = document.querySelector('.tab[data-tab="village"]');
  if (tabBtn) tabBtn.hidden = false;

  // ===== 상태 =====
  let data = { todayLeft: 0, todayLimit: 0, spentToday: 0, monthLeft: 0, budget: 0, level: "ok", paydayLeft: null };
  const pos = { x: L.SPAWN.x, y: L.SPAWN.y };
  let facing = 1; // 1: 오른쪽, -1: 왼쪽
  let moving = false;
  let path = []; // 탭으로 걸어가는 중인 칸 중심 목록
  let autoEnter = null; // 건물을 탭해서 가는 중이면 도착하면 바로 들어간다
  let nearDoor = null; // 지금 서 있는 문
  let lastDoorId = null;
  let hitUntil = 0;
  let animT = 0;
  let T = 48; // 한 칸의 화면 크기(px)
  let W = 0;
  let H = 0;
  const keys = { up: false, down: false, left: false, right: false };
  const particles = []; // 지출 때 튀는 동전
  const floaters = []; // 떠오르는 "-금액"
  let seen = false;
  try { seen = localStorage.getItem(SEEN_KEY) === "1"; } catch (e) { /* 무시 */ }

  // ===== 캐릭터 그림 =====
  const imgCache = {};
  function heroName() {
    try { const s = localStorage.getItem(HERO_KEY); if (HEROES.includes(s)) return s; } catch (e) { /* 무시 */ }
    return HEROES[0];
  }
  function heroImg(frame) {
    const name = heroName();
    const key = name + "/" + frame;
    if (!imgCache[key]) {
      const img = new Image();
      img.src = `assets/hero/${name}/character_${name}_${frame}.png?v=${window.APP_VERSION || ""}`;
      imgCache[key] = img;
    }
    return imgCache[key];
  }
  for (const f of ["idle", "hit", "duck", "cheer0", "cheer1", "walk0", "walk1", "walk2", "walk3", "walk4", "walk5", "walk6", "walk7"]) heroImg(f);

  // ===== 크기 =====
  function resize() {
    const bar = document.querySelector(".tabbar");
    const barH = bar ? bar.offsetHeight : 56;
    wrap.style.height = Math.max(320, window.innerHeight - barH) + "px";
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = wrap.clientWidth;
    H = wrap.clientHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    T = Math.max(30, Math.min(58, Math.floor(W / 10)));
  }
  window.addEventListener("resize", resize);
  window.addEventListener("orientationchange", () => setTimeout(resize, 200));

  // ===== 열려 있는지 =====
  const dialogOpen = () => !$("v-dialog").hidden;
  const sheetOpen = () => document.body.classList.contains("sheet-open");
  const active = () => !panel.hidden && !document.hidden;
  const inputOn = () => active() && !dialogOpen() && !sheetOpen();

  // ===== 조작: 키보드 =====
  const KEYMAP = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", w: "up", s: "down", a: "left", d: "right", W: "up", S: "down", A: "left", D: "right" };
  window.addEventListener("keydown", (ev) => {
    if (!inputOn()) return;
    const tag = ev.target && ev.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    const k = KEYMAP[ev.key];
    if (k) {
      keys[k] = true;
      path = [];
      autoEnter = null;
      seenHint();
      ev.preventDefault();
    } else if ((ev.key === "Enter" || ev.key === " ") && nearDoor) {
      ev.preventDefault();
      enter(nearDoor);
    }
  });
  window.addEventListener("keyup", (ev) => {
    const k = KEYMAP[ev.key];
    if (k) keys[k] = false;
  });
  window.addEventListener("blur", () => { for (const k of Object.keys(keys)) keys[k] = false; });

  // ===== 조작: 화면 패드 =====
  for (const btn of document.querySelectorAll("#v-pad [data-dir]")) {
    const dir = btn.dataset.dir;
    const on = (ev) => { ev.preventDefault(); keys[dir] = true; path = []; autoEnter = null; seenHint(); try { btn.setPointerCapture(ev.pointerId); } catch (e) { /* 무시 */ } };
    const off = (ev) => { ev.preventDefault(); keys[dir] = false; };
    btn.addEventListener("pointerdown", on);
    btn.addEventListener("pointerup", off);
    btn.addEventListener("pointercancel", off);
    btn.addEventListener("lostpointercapture", () => { keys[dir] = false; });
  }

  // ===== 조작: 화면을 눌러 걸어가기 =====
  canvas.addEventListener("pointerdown", (ev) => {
    if (!inputOn()) return;
    const rect = canvas.getBoundingClientRect();
    const cam = camera();
    const mx = (ev.clientX - rect.left + cam.x) / T;
    const my = (ev.clientY - rect.top + cam.y) / T;
    const target = L.tapTarget(mx, my);
    if (!target) return;
    const route = L.findPath(Math.floor(pos.x), Math.floor(pos.y), target.x, target.y);
    if (!route) return;
    // 먼저 지금 서 있는 칸의 가운데로 간 뒤 칸 중심을 따라간다 (모서리에 걸리지 않게)
    path = [{ x: Math.floor(pos.x), y: Math.floor(pos.y) }].concat(route);
    const b = L.doorAt({ x: target.x + 0.5, y: target.y + 0.5 });
    autoEnter = b && L.tapTarget(mx, my) && isBuildingTap(mx, my) ? b : null;
    seenHint();
  });
  function isBuildingTap(mx, my) {
    const i = Math.floor(mx);
    const j = Math.floor(my);
    return L.isBlocked(i, j) && !!L.tapTarget(mx, my);
  }

  // ===== 카메라 =====
  function camera() {
    const mapW = L.MAP_W * T;
    const mapH = L.MAP_H * T;
    let x = pos.x * T - W / 2;
    let y = pos.y * T - H / 2;
    x = mapW <= W ? -(W - mapW) / 2 : Math.max(0, Math.min(mapW - W, x));
    y = mapH <= H ? -(H - mapH) / 2 : Math.max(0, Math.min(mapH - H, y));
    return { x, y };
  }

  // ===== 갱신 =====
  const SPEED = 4.2; // 칸/초
  function step(dt) {
    animT += dt;
    let dx = 0;
    let dy = 0;
    if (inputOn()) {
      dx = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
      dy = (keys.down ? 1 : 0) - (keys.up ? 1 : 0);
      if (dx !== 0 && dy !== 0) { dx *= Math.SQRT1_2; dy *= Math.SQRT1_2; }
      if (dx === 0 && dy === 0 && path.length) {
        const tgt = path[0];
        const tx = tgt.x + 0.5;
        const ty = tgt.y + 0.5;
        const ddx = tx - pos.x;
        const ddy = ty - pos.y;
        const dist = Math.hypot(ddx, ddy);
        const stepLen = SPEED * dt;
        if (dist <= stepLen) {
          pos.x = tx; pos.y = ty;
          path.shift();
          if (ddx > 0.01) facing = 1; else if (ddx < -0.01) facing = -1;
          if (!path.length && autoEnter) {
            const b = autoEnter;
            autoEnter = null;
            if (L.doorAt(pos) === b) { enter(b); }
          }
        } else {
          dx = ddx / dist;
          dy = ddy / dist;
        }
      }
    }
    moving = dx !== 0 || dy !== 0;
    if (moving) {
      const next = L.move(pos, dx * SPEED * dt, dy * SPEED * dt);
      pos.x = next.x;
      pos.y = next.y;
      if (dx > 0.05) facing = 1; else if (dx < -0.05) facing = -1;
    }
    // 문 앞에 서면 들어가기 버튼
    nearDoor = L.doorAt(pos);
    const id = nearDoor ? nearDoor.id : null;
    if (id !== lastDoorId) {
      lastDoorId = id;
      const btn = $("v-enter");
      if (nearDoor) {
        btn.textContent = doorLabel(nearDoor);
        btn.hidden = false;
        seenHint();
      } else {
        btn.hidden = true;
      }
    }
    // 동전·글자 연출
    for (const p of particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 14 * dt; p.life -= dt; }
    for (let i = particles.length - 1; i >= 0; i--) if (particles[i].life <= 0) particles.splice(i, 1);
    for (const f of floaters) { f.y -= 1.4 * dt; f.life -= dt; }
    for (let i = floaters.length - 1; i >= 0; i--) if (floaters[i].life <= 0) floaters.splice(i, 1);
  }

  function doorLabel(b) {
    const icon = { history: "📒", store: "🛒", calendar: "📅", bank: "🏦", library: "📊", chest: "🎁" }[b.id] || "🚪";
    if (b.id === "store") return `${icon} 가게 들어가기`;
    if (b.id === "chest") return `${icon} 보물상자 열기`;
    return `${icon} ${b.name} 들어가기`;
  }

  function seenHint() {
    if (seen) return;
    seen = true;
    try { localStorage.setItem(SEEN_KEY, "1"); } catch (e) { /* 무시 */ }
    $("v-hint").classList.add("gone");
  }

  // ===== 건물에 들어가기 → 기존 화면 연결 =====
  function enter(b) {
    const A = window.AppBridge;
    if (!A) return;
    for (const k of Object.keys(keys)) keys[k] = false;
    path = [];
    autoEnter = null;
    seenHint();
    switch (b.action) {
      case "expense": A.openExpense(); break;
      case "history": A.showTab("history"); break;
      case "calendar": A.showTab("calendar"); break;
      case "stats": A.showTab("stats"); break;
      case "setup":
        openDialog("🏦 은행", `이번 기간 예산은 ${won(data.budget)}, 남은 돈은 ${data.monthLeft < 0 ? "-" : ""}${won(data.monthLeft)}이에요.`, [
          { label: "예산·용돈일 다시 설정", primary: true, run: () => A.resetBudget() },
          { label: "닫기" },
        ]);
        break;
      case "chest":
        if (data.paydayLeft !== null) {
          openDialog("🎁 용돈일 보물상자", `용돈일까지 D-${data.paydayLeft}! 오늘은 ${won(data.todayLeft)} 쓸 수 있어요. 아끼면 상자가 점점 커져요.`, [{ label: "좋아요", primary: true }]);
        } else {
          openDialog("🎁 보물상자", "용돈 받는 날을 정하면 이 상자가 용돈일까지의 목표가 돼요. 은행에서 용돈일을 입력해 보세요.", [
            { label: "은행으로 가기", primary: true, run: () => A.resetBudget() },
            { label: "닫기" },
          ]);
        }
        break;
      default: break;
    }
  }

  // ===== 안내 창 =====
  function openDialog(title, text, buttons) {
    $("v-dialog-title").textContent = title;
    $("v-dialog-text").textContent = text;
    const box = $("v-dialog-buttons");
    box.innerHTML = "";
    for (const b of buttons) {
      const el = document.createElement("button");
      el.type = "button";
      el.className = b.primary ? "primary" : "secondary";
      el.textContent = b.label;
      el.addEventListener("click", () => { closeDialog(); if (b.run) b.run(); });
      box.appendChild(el);
    }
    $("v-dialog").hidden = false;
  }
  function closeDialog() { $("v-dialog").hidden = true; }
  $("v-dialog").addEventListener("click", (ev) => { if (ev.target === $("v-dialog")) closeDialog(); });
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && dialogOpen()) closeDialog(); });
  $("v-enter").addEventListener("click", () => { if (nearDoor) enter(nearDoor); });
  $("v-quick").addEventListener("click", () => { if (window.AppBridge) window.AppBridge.openExpense(); });

  // ===== 그림 =====
  const hash = (i, j) => (((i * 73856093) ^ (j * 19349663)) >>> 0) % 1000;

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawGround(cam, t) {
    const i0 = Math.max(0, Math.floor(cam.x / T));
    const i1 = Math.min(L.MAP_W - 1, Math.ceil((cam.x + W) / T));
    const j0 = Math.max(0, Math.floor(cam.y / T));
    const j1 = Math.min(L.MAP_H - 1, Math.ceil((cam.y + H) / T));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const h = hash(i, j);
        const px = i * T - cam.x;
        const py = j * T - cam.y;
        ctx.fillStyle = (i + j) % 2 === 0 ? "#a9dd85" : "#a1d67c";
        ctx.fillRect(px, py, T + 1, T + 1);
        if (L.isPath(i, j)) {
          ctx.fillStyle = "#f3e2b6";
          roundRect(px + 1, py + 1, T - 2, T - 2, T * 0.22);
          ctx.fill();
          if (h % 7 === 0) { ctx.fillStyle = "#e6d29c"; ctx.fillRect(px + T * 0.3, py + T * 0.55, T * 0.12, T * 0.12); }
        } else if (!L.isBlocked(i, j)) {
          if (h % 9 === 0) { // 풀 포기
            ctx.strokeStyle = "#86c262"; ctx.lineWidth = 2; ctx.lineCap = "round";
            ctx.beginPath(); ctx.moveTo(px + T * 0.4, py + T * 0.7); ctx.lineTo(px + T * 0.35, py + T * 0.52);
            ctx.moveTo(px + T * 0.5, py + T * 0.7); ctx.lineTo(px + T * 0.5, py + T * 0.48);
            ctx.moveTo(px + T * 0.6, py + T * 0.7); ctx.lineTo(px + T * 0.66, py + T * 0.52); ctx.stroke();
          } else if (h % 11 === 1) { // 꽃
            const colors = ["#ff8fab", "#ffd166", "#ffffff", "#b79cff"];
            const c = colors[h % colors.length];
            const sway = reduceMotion ? 0 : Math.sin(t * 2 + i) * 1.2;
            ctx.fillStyle = c;
            for (let k = 0; k < 5; k++) {
              const a = (k / 5) * Math.PI * 2;
              ctx.beginPath(); ctx.arc(px + T * 0.5 + Math.cos(a) * T * 0.09 + sway, py + T * 0.55 + Math.sin(a) * T * 0.09, T * 0.07, 0, 7); ctx.fill();
            }
            ctx.fillStyle = "#ffe27a"; ctx.beginPath(); ctx.arc(px + T * 0.5 + sway, py + T * 0.55, T * 0.05, 0, 7); ctx.fill();
          }
        }
      }
    }
  }

  function drawTreeAt(i, j, cam, big) {
    const cx = (i + 0.5) * T - cam.x;
    const base = (j + 0.95) * T - cam.y;
    ctx.fillStyle = "rgba(40,80,40,0.22)";
    ctx.beginPath(); ctx.ellipse(cx, base, T * 0.42, T * 0.16, 0, 0, 7); ctx.fill();
    ctx.fillStyle = "#9b6a3c";
    roundRect(cx - T * 0.09, base - T * 0.5, T * 0.18, T * 0.5, 3); ctx.fill();
    const r = T * (big ? 0.56 : 0.5);
    ctx.fillStyle = big ? "#4ea550" : "#5cb85c";
    ctx.beginPath(); ctx.arc(cx, base - T * 0.78, r, 0, 7); ctx.fill();
    ctx.fillStyle = big ? "#5fba5f" : "#74cf6e";
    ctx.beginPath(); ctx.arc(cx - r * 0.3, base - T * 0.9, r * 0.55, 0, 7); ctx.fill();
  }

  function drawBorder(cam) {
    const i0 = Math.max(0, Math.floor(cam.x / T) - 1);
    const i1 = Math.min(L.MAP_W - 1, Math.ceil((cam.x + W) / T) + 1);
    const j0 = Math.max(0, Math.floor(cam.y / T) - 1);
    const j1 = Math.min(L.MAP_H - 1, Math.ceil((cam.y + H) / T) + 1);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        if (i === 0 || j === 0 || i === L.MAP_W - 1 || j === L.MAP_H - 1) drawTreeAt(i, j, cam, true);
      }
    }
  }

  function drawPond(cam, t) {
    const P = L.POND;
    const x = P.x * T - cam.x;
    const y = P.y * T - cam.y;
    const w = P.w * T;
    const h = P.h * T;
    ctx.fillStyle = "#e8f6fb";
    roundRect(x - 4, y - 4, w + 8, h + 8, T * 0.7); ctx.fill();
    ctx.fillStyle = "#7ccbf0";
    roundRect(x, y, w, h, T * 0.62); ctx.fill();
    ctx.fillStyle = "#93d8f5";
    roundRect(x + T * 0.3, y + T * 0.25, w - T * 0.6, h * 0.45, T * 0.4); ctx.fill();
    // 물결
    ctx.strokeStyle = "rgba(255,255,255,0.8)"; ctx.lineWidth = 2; ctx.lineCap = "round";
    for (let k = 0; k < 3; k++) {
      const off = reduceMotion ? 0 : ((t * 0.4 + k / 3) % 1);
      const rx = x + w * (0.2 + 0.25 * k);
      const ry = y + h * (0.35 + 0.18 * k);
      ctx.globalAlpha = reduceMotion ? 0.7 : 1 - off;
      ctx.beginPath(); ctx.ellipse(rx, ry, T * (0.15 + off * 0.3), T * (0.06 + off * 0.1), 0, 0, 7); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // 연잎
    ctx.fillStyle = "#6cc46a";
    ctx.beginPath(); ctx.arc(x + w * 0.78, y + h * 0.7, T * 0.2, 0.3, 6); ctx.lineTo(x + w * 0.78, y + h * 0.7); ctx.fill();
    ctx.fillStyle = "#ffb3c7"; ctx.beginPath(); ctx.arc(x + w * 0.78 + T * 0.05, y + h * 0.7 - T * 0.05, T * 0.07, 0, 7); ctx.fill();
  }

  function drawBuilding(b, cam, near, t) {
    const x = b.x * T - cam.x;
    const y = b.y * T - cam.y;
    const w = b.w * T;
    const h = b.h * T;
    // 그림자
    ctx.fillStyle = "rgba(40,80,40,0.2)";
    roundRect(x + 6, y + h - T * 0.15, w, T * 0.34, T * 0.15); ctx.fill();
    // 벽
    ctx.fillStyle = b.color;
    roundRect(x + T * 0.1, y + T * 0.8, w - T * 0.2, h - T * 0.8, T * 0.12); ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,0.12)"; ctx.lineWidth = 2; ctx.stroke();
    // 창문 (문 칸이 아닌 쪽)
    const doorCol = b.door.x - b.x;
    ctx.fillStyle = "#fffbe6";
    for (let c = 0; c < b.w; c++) {
      if (c === doorCol) continue;
      if (c === doorCol + 1 && b.w > 2) { /* 이모티콘 자리 */ continue; }
      roundRect(x + c * T + T * 0.25, y + T * 1.45, T * 0.5, T * 0.5, T * 0.1); ctx.fill();
      ctx.strokeStyle = "rgba(0,0,0,0.15)"; ctx.lineWidth = 2; ctx.stroke();
    }
    // 문
    const dx = doorCol * T;
    ctx.fillStyle = "#9a6537";
    roundRect(x + dx + T * 0.16, y + h - T * 1.15, T * 0.68, T * 1.15, T * 0.2); ctx.fill();
    ctx.fillStyle = "#ffd23f";
    ctx.beginPath(); ctx.arc(x + dx + T * 0.72, y + h - T * 0.55, T * 0.06, 0, 7); ctx.fill();
    // 지붕
    ctx.fillStyle = b.roof;
    roundRect(x - T * 0.1, y - T * 0.05, w + T * 0.2, T * 1.05, T * 0.3); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.22)";
    roundRect(x + T * 0.1, y + T * 0.05, w - T * 0.2, T * 0.22, T * 0.1); ctx.fill();
    // 이름표
    ctx.font = `800 ${Math.round(T * 0.38)}px "Pretendard", "Noto Sans KR", system-ui, sans-serif`;
    const label = b.name;
    const tw = ctx.measureText(label).width + T * 0.5;
    ctx.fillStyle = "#fff";
    roundRect(x + w / 2 - tw / 2, y + T * 0.3, tw, T * 0.56, T * 0.28); ctx.fill();
    ctx.fillStyle = "#3b3560"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(label, x + w / 2, y + T * 0.59);
    // 아이콘
    const icon = { history: "📒", store: "🛒", calendar: "📅", bank: "🏦", library: "📊" }[b.id];
    if (icon) {
      ctx.font = `${Math.round(T * 0.72)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
      ctx.fillText(icon, x + (doorCol + 2.5) * T - T * 0.0, y + h - T * 0.62);
    }
    // 문 앞 발판
    const mx = b.door.x * T - cam.x;
    const my = b.door.y * T - cam.y;
    const pulse = reduceMotion ? 0.5 : 0.5 + 0.5 * Math.sin(t * 4);
    ctx.fillStyle = near ? "rgba(255,210,63,0.95)" : "rgba(255,226,122," + (0.55 + 0.25 * pulse) + ")";
    roundRect(mx + T * 0.12, my + T * 0.18, T * 0.76, T * 0.64, T * 0.22); ctx.fill();
    ctx.fillStyle = "#c98a00"; ctx.font = `800 ${Math.round(T * 0.4)}px system-ui, sans-serif`;
    ctx.fillText("▲", mx + T * 0.5, my + T * 0.5);
  }

  function drawChest(cam, near, t) {
    const C = L.CHEST;
    const cx = (C.x + 0.5) * T - cam.x;
    const base = (C.y + 0.9) * T - cam.y;
    const n = data.paydayLeft;
    const hot = n !== null && n <= 3;
    const grow = n === null ? 1 : 1 + Math.max(0, (14 - Math.min(14, n))) * 0.022;
    const bounce = hot && !reduceMotion ? Math.abs(Math.sin(t * 4)) * T * 0.1 : 0;
    ctx.save();
    ctx.translate(cx, base - bounce);
    ctx.scale(grow, grow);
    if (hot || near) {
      const g = ctx.createRadialGradient(0, -T * 0.3, 2, 0, -T * 0.3, T * 0.9);
      g.addColorStop(0, "rgba(255,226,122,0.85)"); g.addColorStop(1, "rgba(255,226,122,0)");
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, -T * 0.3, T * 0.9, 0, 7); ctx.fill();
    }
    ctx.fillStyle = "rgba(40,80,40,0.25)";
    ctx.beginPath(); ctx.ellipse(0, 2, T * 0.42, T * 0.13, 0, 0, 7); ctx.fill();
    ctx.fillStyle = "#b8742a"; roundRect(-T * 0.38, -T * 0.52, T * 0.76, T * 0.5, 5); ctx.fill();
    ctx.fillStyle = "#d68a36"; roundRect(-T * 0.38, -T * 0.78, T * 0.76, T * 0.34, 8); ctx.fill();
    ctx.strokeStyle = "#6b3d12"; ctx.lineWidth = 2.5;
    roundRect(-T * 0.38, -T * 0.78, T * 0.76, T * 0.76, 8); ctx.stroke();
    ctx.fillStyle = "#ffd23f"; roundRect(-T * 0.09, -T * 0.55, T * 0.18, T * 0.24, 3); ctx.fill();
    ctx.restore();
    if (n !== null) {
      ctx.font = `800 ${Math.round(T * 0.3)}px system-ui, sans-serif`;
      const label = "D-" + n;
      const tw = ctx.measureText(label).width + T * 0.4;
      ctx.fillStyle = "#fff"; roundRect(cx - tw / 2, base - T * 1.25 - bounce, tw, T * 0.42, T * 0.2); ctx.fill();
      ctx.fillStyle = "#c98a00"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(label, cx, base - T * 1.04 - bounce);
    }
    // 문 앞(왼쪽 칸) 발판
    const mx = C.door.x * T - cam.x;
    const my = C.door.y * T - cam.y;
    ctx.fillStyle = near ? "rgba(255,210,63,0.95)" : "rgba(255,226,122,0.55)";
    roundRect(mx + T * 0.15, my + T * 0.2, T * 0.7, T * 0.6, T * 0.2); ctx.fill();
  }

  function drawPlayer(cam, t) {
    let frame = "idle";
    if (t < hitUntil) frame = "hit";
    else if (moving) frame = "walk" + (Math.floor(animT * 10) % 8);
    else if (data.level === "bad") frame = "duck";
    const img = heroImg(frame);
    const px = pos.x * T - cam.x;
    const py = pos.y * T - cam.y + T * 0.2;
    const bob = moving && !reduceMotion ? Math.abs(Math.sin(animT * 12)) * T * 0.05 : 0;
    ctx.fillStyle = "rgba(40,60,40,0.28)";
    ctx.beginPath(); ctx.ellipse(px, py, T * 0.3, T * 0.1, 0, 0, 7); ctx.fill();
    if (img.complete && img.naturalWidth) {
      const h = T * 1.65;
      const w = h * (img.naturalWidth / img.naturalHeight);
      ctx.save();
      ctx.translate(px, py - bob);
      ctx.scale(facing, 1);
      ctx.drawImage(img, -w / 2, -h + T * 0.06, w, h);
      ctx.restore();
    } else {
      ctx.fillStyle = "#5b6cff"; ctx.beginPath(); ctx.arc(px, py - T * 0.6, T * 0.3, 0, 7); ctx.fill();
    }
  }

  function drawWeather(t) {
    if (data.level === "warn") {
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, "rgba(255,150,60,0.20)"); g.addColorStop(1, "rgba(255,120,60,0.08)");
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    } else if (data.level === "bad") {
      ctx.fillStyle = "rgba(60,80,120,0.28)"; ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = "rgba(220,235,255,0.65)"; ctx.lineWidth = 1.5; ctx.lineCap = "round";
      const n = reduceMotion ? 0 : 70;
      ctx.beginPath();
      for (let k = 0; k < n; k++) {
        const sx = ((k * 97) % 1000) / 1000 * W;
        const sy = (((k * 53) % 1000) / 1000 * H + t * 520 * (0.7 + (k % 5) * 0.1)) % (H + 30) - 15;
        ctx.moveTo(sx, sy); ctx.lineTo(sx - 4, sy + 14);
      }
      ctx.stroke();
    } else if (!reduceMotion) {
      // 맑은 날: 구름 그림자가 천천히 지나감
      ctx.fillStyle = "rgba(255,255,255,0.18)";
      for (let k = 0; k < 3; k++) {
        const cx = ((t * (14 + k * 6) + k * 260) % (W + 300)) - 150;
        ctx.beginPath(); ctx.ellipse(cx, H * (0.2 + k * 0.28), 110, 38, 0, 0, 7); ctx.fill();
      }
    }
  }

  function drawFx(cam, t) {
    for (const p of particles) {
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 2));
      ctx.fillStyle = "#ffd23f"; ctx.strokeStyle = "#c98a00"; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(p.x * T - cam.x, p.y * T - cam.y, T * 0.1, 0, 7); ctx.fill(); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (const f of floaters) {
      ctx.globalAlpha = Math.max(0, Math.min(1, f.life * 1.6));
      ctx.font = `800 ${Math.round(T * 0.46)}px system-ui, sans-serif`;
      ctx.lineWidth = 4; ctx.strokeStyle = "#fff"; ctx.strokeText(f.text, f.x * T - cam.x, f.y * T - cam.y);
      ctx.fillStyle = "#e5484d"; ctx.fillText(f.text, f.x * T - cam.x, f.y * T - cam.y);
    }
    ctx.globalAlpha = 1;
  }

  function draw(t) {
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#8fcf73"; ctx.fillRect(0, 0, W, H);
    const cam = camera();
    drawGround(cam, t);
    drawBorder(cam);
    drawPond(cam, t);
    // 앞뒤 순서: 아래쪽에 있는 물체가 위에 그려진다
    const items = [];
    for (const [i, j] of L.TREES) items.push({ y: j + 1, fn: () => drawTreeAt(i, j, cam, false) });
    for (const b of L.BUILDINGS) items.push({ y: b.y + b.h, fn: () => drawBuilding(b, cam, nearDoor === b, t) });
    items.push({ y: L.CHEST.y + 0.9, fn: () => drawChest(cam, nearDoor === L.CHEST, t) });
    items.push({ y: pos.y + 0.2, fn: () => drawPlayer(cam, t) });
    items.sort((a, b) => a.y - b.y);
    for (const it of items) it.fn();
    drawFx(cam, t);
    drawWeather(t);
  }

  // ===== 반복 =====
  let last = 0;
  function frame(ts) {
    requestAnimationFrame(frame);
    if (!active()) { last = 0; return; }
    const t = ts / 1000;
    const dt = last ? Math.min(0.05, t - last) : 0;
    last = t;
    if (W === 0) resize();
    step(dt);
    draw(t);
  }
  requestAnimationFrame(frame);

  // ===== 앱과 연결 =====
  function updateHud() {
    const over = data.todayLeft < 0;
    $("v-amount").textContent = (over ? "-" : "") + won(data.todayLeft) + (over ? " 초과" : "");
    $("v-money").dataset.level = data.level;
    $("v-label").textContent = over ? "오늘 한도를 넘었어요" : "오늘 쓸 수 있는 돈";
    const used = data.todayLimit === 0 ? 10 : Math.min(10, Math.floor((data.spentToday / data.todayLimit) * 10));
    const coins = $("v-coins");
    if (coins.children.length !== 10) {
      coins.innerHTML = "";
      for (let i = 0; i < 10; i++) coins.appendChild(document.createElement("i"));
    }
    for (let i = 0; i < 10; i++) coins.children[i].className = i < used ? "gone" : "";
    const goal = $("v-goal");
    if (data.paydayLeft !== null) {
      goal.textContent = data.paydayLeft === 1 ? "🎁 내일은 용돈일!" : `🎁 용돈일 D-${data.paydayLeft}`;
      goal.hidden = false;
    } else {
      goal.hidden = true;
    }
  }

  window.Village = {
    update(d) {
      data = Object.assign(data, d);
      updateHud();
    },
    onSpend(amount) {
      const t = performance.now() / 1000;
      hitUntil = t + 0.7;
      floaters.push({ text: "-" + won(amount), x: pos.x, y: pos.y - 1.4, life: 1.4 });
      for (let k = 0; k < 9; k++) {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
        const s = 3 + Math.random() * 3;
        particles.push({ x: pos.x, y: pos.y - 0.9, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.9 });
      }
    },
    onTab(name) {
      const on = name === "village";
      document.body.classList.toggle("village-active", on);
      for (const k of Object.keys(keys)) keys[k] = false;
      path = [];
      autoEnter = null;
      if (on) { resize(); updateHud(); }
    },
  };
  if (seen) $("v-hint").classList.add("gone");
})();
