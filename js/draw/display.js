/* =========================================================
 * 試寫紙・投影頁（display.js）
 * ---------------------------------------------------------
 * 收集所有手機畫的線，畫在大畫面上。
 *   - 線條像水中的水草：一直緩緩搖曳，但不會淡掉、不會消失。
 *   - 每一筆是一盞方向燈：照自己的週期閃亮並發聲（聲音規則見 signals.js）。
 *   - 每位觀眾一個顏色，畫的內容放在畫面上的一個隨機位置，彼此交疊。
 *   - 觀眾按「清除」，他的線才會從投影上移除；觀眾離開（滑掉網頁、關掉手機），
 *     聲音再照常持續 1 分半，之後只留下他最新的 3 筆繼續閃、繼續響，
 *     其他的線仍在水裡搖曳，只是安靜下來。
 *
 * 鍵盤：P 控制面板　Q QR code　F 全螢幕　S 加一位模擬觀眾　D 減一位　A 自動模擬
 * ========================================================= */
(function () {
  const $ = (id) => document.getElementById(id);
  const DISPLAY = {
    maxStrokes: 40,      // 畫面上最多保留幾筆線；超過時，最早的那一筆慢慢淡出（控制面板可調）
    fadeOut: 2.5,        // 最早的線淡出要幾秒
    sway: 0.014,         // 搖曳幅度（畫面高度的比例）
    swaySpeed: 0.55,     // 搖曳速度
    timeout: 12000,      // 手機多久沒消息就當作離開（毫秒）
    linger: 90,          // 離開後，聲音再照常持續幾秒（1 分半）
    keepAfterLeave: 3,   // 之後只留下他最新的幾筆繼續閃、繼續響
    ghosts: 6,           // 開場從之前幾場的紀錄裡，隨機挑幾筆舊的線回來（控制面板可調 0～12）
    ghostAlpha: 0.6,     // 舊的線：保留原本的顏色，但淡一點
    ghostLevel: 0.35,    // 舊的線：聲音也小聲一點
    ghostRotate: 75,     // 每隔幾秒，換掉一筆舊的線（一筆淡出、另一筆浮現）
    echoChance: 0.8      // 有人畫新的一筆時，音高相近的舊線「回應」閃一下的機率
  };

  const cfg = TS.Link.fromUrl();
  const TILT = new URLSearchParams(location.search).get("phone") === "tilt";
  if (TILT) document.querySelector("#qr p").textContent = "掃碼，傾斜手機畫一筆";
  const canvas = $("water"), g = canvas.getContext("2d");
  let W = 0, H = 0, dpr = 1;
  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  }
  window.addEventListener("resize", resize); resize();

  /* ---------- 觀眾與線 ---------- */
  const people = new Map();   // id → { rgb, cx, online, sim, lastSeen }
  const strokes = new Map();  // "人/筆" → { person, pts, f, seed, flash, flashLen, sounding }

  /* ---------- 聲音 ---------- */
  let ctx = null, bank = null, master = null;
  function ensureAudio() {
    if (ctx) return;
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -14; limiter.ratio.value = 10; limiter.attack.value = 0.002; limiter.release.value = 0.2;
    master = ctx.createGain(); master.gain.value = 0.8;
    master.connect(limiter); limiter.connect(ctx.destination);
    const dry = ctx.createGain(); dry.connect(master);
    const verb = ctx.createConvolver();
    const n = Math.floor(ctx.sampleRate * 2.6), b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3); }
    verb.buffer = b;
    const send = ctx.createGain(); send.gain.value = 0.16;   // 基本殘響；面積大的線再多送一些（signals.js）
    dry.connect(send); send.connect(verb); verb.connect(master);
    bank = DS.SignalBank(ctx, dry, verb);
    bank.onTick((key, info) => {
      const s = strokes.get(key);
      if (s) { s.flash = performance.now(); s.flashLen = Math.min(0.55, bank.periodSeconds(key) * 0.6); s.sounding = info.sounding; }
    });
    // 繼電器：用規律的拍子（不受漏閃、時間偏移、舊線回應影響），單純照最新兩條線的週期喀喀響
    bank.onBeat((key) => {
      if (strokes.has(key) && DS.Relay && DS.Relay.connected()) DS.Relay.tick(key, bank.periodSeconds(key), relayRank(key));
    });
    strokes.forEach((s, key) => { if (!s.quiet && !s.dying) bank.set(key, s.f, { level: s.ghost ? DISPLAY.ghostLevel : 1 }); });
  }

  // 真實方向燈（relay.js）：這條線在「最新的線」裡排第幾（0＝最新）。
  // 觀眾畫的線優先；場上觀眾的線不到 2 條時，舊的線補上，繼電器才不會停。
  function relayRank(key) {
    const live = [...strokes.entries()].filter(([, s]) => !s.dying && !s.quiet);
    const order = (a, b) => (a[1].ghost ? 1 : 0) - (b[1].ghost ? 1 : 0) || b[1].born - a[1].born;
    return live.sort(order).findIndex(([k]) => k === key);
  }

  function person(id, sim, pen) {
    let p = people.get(id);
    if (!p) {
      // 顏色：手機自己隨機抽到的燈色（模擬觀眾則在這裡抽）
      const i = pen >= 0 && pen < DS.PENS.length ? pen | 0 : Math.floor(Math.random() * DS.PENS.length);
      p = { rgb: DS.PENS[i].rgb, cx: 0.15 + Math.random() * 0.7,
            online: true, sim: !!sim, lastSeen: Date.now() };
      people.set(id, p);
    }
    // 手機先傳 hello（沒有顏色）再傳線：收到手機抽到的顏色時一律以它為準，投影和手機才會同色
    if (pen >= 0 && pen < DS.PENS.length) p.rgb = DS.PENS[pen | 0].rgb;
    p.online = true; p.lastSeen = Date.now();
    return p;
  }
  function addStroke(pid, sid, pts, f) {
    if (!Array.isArray(pts) || !pts.length) return;
    const key = pid + "/" + String(sid).slice(0, 20);
    const clean = pts.slice(0, 400).map((q) => [Math.min(1, Math.max(0, +q[0] || 0)), Math.min(1, Math.max(0, +q[1] || 0))]);
    const ff = { y: +f.y || 0.5, speed: +f.speed || 0, curve: +f.curve || 0 };
    if (Number.isFinite(+f.pan) && f.pan !== null) ff.pan = Math.max(-1, Math.min(1, +f.pan));   // 陀螺儀版：左右聲道
    // 線的形狀：手機有傳就用，舊版手機沒傳就在這裡從座標算
    const sh = Number.isFinite(+f.rough) && f.rough !== null ? { rough: +f.rough, size: +f.size || 0 } : DS.shapeOf(clean);
    ff.rough = Math.min(1, Math.max(0, sh.rough)); ff.size = Math.min(1, Math.max(0, sh.size));
    const isNew = !strokes.has(key);
    strokes.set(key, { person: pid, pts: clean, f: ff, seed: Math.random() * 100, flash: 0, flashLen: 0.3, sounding: false,
                       born: isNew ? performance.now() : strokes.get(key).born });
    if (bank) bank.set(key, ff, { restart: isNew });
    trimOldest();
    if (isNew) echo(ff);
    return { key: key, pts: clean, f: ff };
  }

  /* ---------- 舊的線（之前幾場留下來的） ---------- */
  let ghostN = 0;
  function liveGhosts() { return [...strokes.entries()].filter(([, s]) => s.ghost && !s.dying); }
  function addGhost() {
    const shown = new Set(liveGhosts().map(([, s]) => s.archiveKey));
    // 不挑已經在畫面上的（包括那位觀眾這次又連上、線還在場上的）
    const pool = DS.Archive.past().filter((r) => !shown.has(r.session + "|" + r.key) && !strokes.has(r.key));
    if (!pool.length) return false;
    const r = pool[Math.floor(Math.random() * pool.length)];
    const pid = "ghost-" + (++ghostN), key = pid + "/g";
    people.set(pid, { rgb: r.rgb, cx: 0.15 + Math.random() * 0.7, online: true, ghost: true, lastSeen: Infinity });
    strokes.set(key, { person: pid, pts: r.pts, f: r.f, seed: Math.random() * 100, flash: 0, flashLen: 0.3, sounding: false,
                       born: performance.now(), ghost: true, archiveKey: r.session + "|" + r.key });
    if (bank) bank.set(key, r.f, { restart: true, level: DISPLAY.ghostLevel });
    return true;
  }
  function removeGhost(key) {
    const s = strokes.get(key);
    if (!s || s.dying) return;
    s.dying = performance.now();
    if (bank) bank.remove(key);
    setTimeout(() => people.delete(s.person), DISPLAY.fadeOut * 1000 + 500);
  }
  function fillGhosts() {
    const g = liveGhosts();
    for (let i = g.length; i < DISPLAY.ghosts; i++) if (!addGhost()) break;
    g.slice(0, Math.max(0, g.length - DISPLAY.ghosts)).forEach(([k]) => removeGhost(k));
  }
  // 慢慢輪替：最早回來的那一筆淡出，換另一筆浮現
  setInterval(() => {
    const g = liveGhosts();
    if (g.length && DS.Archive.past().length > g.length) { removeGhost(g[0][0]); addGhost(); }
  }, DISPLAY.ghostRotate * 1000);
  // 回應：有人畫了新的一筆，音高最接近的那一筆舊線過一會兒閃一下，像在回話
  function echo(f) {
    if (Math.random() > DISPLAY.echoChance) return;
    let best = null, d = 0.3;
    liveGhosts().forEach(([k, s]) => { const dd = Math.abs(s.f.y - f.y); if (dd < d) { d = dd; best = k; } });
    if (best) setTimeout(() => { if (bank) bank.ping(best); }, 500 + Math.random() * 1000);
  }
  // 太多時，從最早畫的那一筆開始淡出移除（Map 依加入順序排列，第一個就是最早的）
  function trimOldest() {
    const alive = [...strokes.entries()].filter(([, s]) => !s.dying && !s.ghost);
    for (let i = 0; i < alive.length - DISPLAY.maxStrokes; i++) {
      alive[i][1].dying = performance.now();
      if (bank) bank.remove(alive[i][0]);
    }
  }
  function erase(pid) {
    [...strokes.keys()].forEach((k) => { if (strokes.get(k).person === pid) { strokes.delete(k); if (bank) bank.remove(k); } });
  }
  // 觀眾離開（滑掉網頁、關掉手機）：聲音先照常繼續；過了 linger 秒，
  // 只留下他最新畫的 keepAfterLeave 筆繼續閃、繼續響，其他的線留著但安靜下來
  function goOffline(pid) {
    const p = people.get(pid);
    if (!p || !p.online) return;
    p.online = false; p.leftAt = Date.now(); p.settled = false;
  }
  function settle(pid) {
    const p = people.get(pid);
    p.settled = true;
    const mine = [...strokes.entries()].filter(([, s]) => s.person === pid && !s.dying);
    mine.slice(0, Math.max(0, mine.length - DISPLAY.keepAfterLeave)).forEach(([k, s]) => {
      s.quiet = true; if (bank) bank.remove(k);
    });
  }
  function comeOnline(pid) {
    const p = people.get(pid); p.settled = false;
    strokes.forEach((s, k) => {
      if (s.person !== pid || s.dying) return;
      s.quiet = false;
      if (bank && !bank.has(k)) bank.set(k, s.f);
    });
  }

  /* ---------- 連線 ---------- */
  let linkState = "connecting";
  const link = TS.Link.host("draw-" + cfg.room, cfg.mode, {
    onStatus: (s) => { linkState = s; },
    onMessage: (id, m) => {
      const known = people.has(id), wasOffline = known && !people.get(id).online;
      if (m.type === "bye") { goOffline(id); return; }
      if (!known && m.type === "ping") { link.send(id, { type: "who" }); return; }
      person(id, false, m.pen);
      if (wasOffline) comeOnline(id);
      if (m.type === "stroke" && m.f) {
        const p = person(id, false, m.pen), r = addStroke(id, m.sid, m.pts, m.f);
        if (r) DS.Archive.add({ key: r.key, pts: r.pts, f: r.f, rgb: p.rgb });   // 記下來，之後的場次會回來
        if (r) liveGhosts().forEach(([k, g]) => { if (g.archiveKey.endsWith("|" + r.key)) { removeGhost(k); addGhost(); } });
      }
      else if (m.type === "erase") erase(id);
    },
    onClose: (id) => goOffline(id)
  });
  setInterval(() => {
    const now = Date.now();
    people.forEach((p, id) => {
      if (!p.sim && p.online && now - p.lastSeen > DISPLAY.timeout) goOffline(id);
      if (!p.online && !p.settled && now - p.leftAt > DISPLAY.linger * 1000) settle(id);
    });
  }, 2000);

  /* ---------- 畫面：水中搖曳 ---------- */
  function frame(now) {
    const t = now / 1000 * DISPLAY.swaySpeed;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalCompositeOperation = "source-over";
    g.fillStyle = "#050505"; g.fillRect(0, 0, W, H);
    caustics(t);
    g.globalCompositeOperation = "lighter";
    g.lineCap = "round"; g.lineJoin = "round";

    const A = H * DISPLAY.sway, boxW = H * 0.5;
    strokes.forEach((s, key) => {
      const p = people.get(s.person);
      let fade = 1;
      if (s.dying) {
        fade = 1 - (now - s.dying) / 1000 / DISPLAY.fadeOut;
        if (fade <= 0) { strokes.delete(key); return; }
      }
      const x0 = p.cx * W - boxW / 2;
      const n = s.pts.length;
      const pts = new Array(n);
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0, px = s.pts[i][0], py = s.pts[i][1];
        // 水流：緩慢的大波＋沿著線傳遞的小波，線會彎曲擺動而不是整條平移
        const dx = A * (Math.sin(t * 0.9 + py * 5.5 + s.seed) + 0.5 * Math.sin(t * 1.7 + u * 6.0 + s.seed * 1.3));
        const dy = A * 0.7 * (Math.sin(t * 0.7 + px * 4.0 + s.seed * 0.7) + 0.4 * Math.sin(t * 1.3 + u * 5.0));
        pts[i] = [x0 + px * boxW + dx, py * H + dy];
      }
      const born = Math.min(1, (now - s.born) / 1500);          // 新的線慢慢浮現
      const k = s.flash ? Math.max(0, 1 - (now - s.flash) / 1000 / s.flashLen) : 0;
      const fl = k * (s.sounding ? 1 : 0.4);
      const base = s.quiet ? 0.28 : 0.5;
      if (s.ghost) fade *= DISPLAY.ghostAlpha;          // 舊的線：原本的顏色，淡一點
      const c = p.rgb, light = c.map((v) => Math.round(v + (255 - v) * 0.6 * fl)).join(",");
      draw(pts, "rgba(" + c.join(",") + "," + ((0.10 * born + 0.25 * fl) * fade).toFixed(3) + ")", 9 + fl * 8);
      draw(pts, "rgba(" + light + "," + ((base * born + 0.5 * fl) * fade).toFixed(3) + ")", 1.6 + fl * 1.4);
    });
    requestAnimationFrame(frame);
  }
  function draw(pts, style, width) {
    g.strokeStyle = style; g.lineWidth = width;
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    if (pts.length === 1) g.lineTo(pts[0][0] + 0.1, pts[0][1]);
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
      g.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
    }
    if (pts.length > 1) g.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
    g.stroke();
  }
  // 背景：很淡、慢慢移動的光紋，像水底
  function caustics(t) {
    g.globalCompositeOperation = "lighter";
    for (let i = 0; i < 3; i++) {
      const x = W * (0.5 + 0.4 * Math.sin(t * 0.13 + i * 2.1)), y = H * (0.5 + 0.35 * Math.cos(t * 0.11 + i * 1.7));
      const r = H * (0.6 + 0.2 * Math.sin(t * 0.2 + i));
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, "rgba(40,70,80,0.05)"); grd.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = grd; g.fillRect(0, 0, W, H);
    }
  }
  requestAnimationFrame(frame);
  fillGhosts();

  /* ---------- 模擬觀眾 ---------- */
  let simN = 0;
  function simStroke(pid) {
    // 隨機的手寫線：一筆平滑的亂線，速度與彎曲度隨機
    const speed = Math.random(), curve = Math.random() * Math.random();
    const pts = []; let x = 0.2 + Math.random() * 0.6, y = 0.1 + Math.random() * 0.8, dir = Math.random() * 6.28;
    const len = 20 + Math.floor(Math.random() * 60);
    for (let i = 0; i < len; i++) {
      dir += (Math.random() - 0.5) * (0.3 + curve * 2.5);
      let nx = x + Math.cos(dir) * 0.02, ny = y + Math.sin(dir) * 0.012;
      if (nx < 0.05 || nx > 0.95 || ny < 0.05 || ny > 0.95) { dir += Math.PI; nx = x; ny = y; }   // 碰到邊就轉回來
      x = nx; y = ny;
      pts.push([x, y]);
    }
    const avgY = pts.reduce((a, q) => a + q[1], 0) / pts.length;
    addStroke(pid, "s" + Math.random().toString(36).slice(2, 7), pts, { y: avgY, speed: speed, curve: curve });
  }
  function addSim() {
    const id = "sim-" + (++simN);
    person(id, true);
    const k = 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < k; i++) setTimeout(() => people.has(id) && people.get(id).online && simStroke(id), i * 1200);
  }
  function removeSim() {
    const sims = [...people.entries()].filter(([, p]) => p.sim && p.online);
    if (sims.length) goOffline(sims[Math.floor(Math.random() * sims.length)][0]);
  }
  let auto = null;
  function setAuto(on) {
    clearTimeout(auto); auto = null;
    $("p-auto").setAttribute("aria-pressed", on);
    $("p-auto").textContent = on ? "自動模擬：開" : "自動模擬：關";
    if (on) step();
    function step() {
      const sims = [...people.entries()].filter(([, p]) => p.sim && p.online);
      const r = Math.random();
      if (sims.length < 3 || (r < 0.3 && sims.length < 20)) addSim();
      else if (r < 0.75) simStroke(sims[Math.floor(Math.random() * sims.length)][0]);
      else if (r < 0.85) { const id = sims[Math.floor(Math.random() * sims.length)][0]; erase(id); }
      else removeSim();
      auto = setTimeout(step, 2500 + Math.random() * 4000);
    }
  }

  /* ---------- QR、狀態、控制面板 ---------- */
  function joinUrl() {
    // ?phone=tilt：QR code 改成打開陀螺儀版（tilt.html）
    const u = new URL(TILT ? "tilt.html" : "draw.html", location.href);
    u.search = "";
    u.searchParams.set("room", cfg.room);
    if (cfg.mode === "local") u.searchParams.set("local", "1");
    return u.toString();
  }
  const qr = qrcode(0, "M"); qr.addData(joinUrl()); qr.make();
  $("qr-img").innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  $("qr-url").textContent = joinUrl().replace(/^https?:\/\//, "");

  const STATUS = { connecting: "連線中…", reconnecting: "重新連線中…", ready: "可以加入", busy: "房間名稱被佔用，5 秒後重試", offline: "網路連不上，5 秒後重試" };
  setInterval(() => {
    const on = [...people.values()].filter((p) => p.online && !p.ghost).length;
    $("p-status").textContent = (cfg.mode === "local" ? "本機測試模式" : "連線：" + (STATUS[linkState] || linkState)) +
      "｜房間 " + cfg.room + "｜在場 " + on + " 人｜線 " + [...strokes.values()].filter((s) => !s.dying).length + " 筆";
    $("p-archive").textContent = "已記下 " + DS.Archive.count() + " 筆（" + DS.Archive.sessions() + " 場）｜舊的線 " + liveGhosts().length + " 筆";
    $("dot").className = "dot " + (cfg.mode === "local" || linkState === "ready" ? "ok" : "wait");
  }, 1000);

  function toggle(id) { $(id).hidden = !$(id).hidden; }
  function fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
  }
  $("menu").addEventListener("click", () => toggle("panel"));
  $("p-close").addEventListener("click", () => { $("panel").hidden = true; });
  $("p-add").addEventListener("click", addSim);
  $("p-remove").addEventListener("click", removeSim);
  $("p-many").addEventListener("click", () => { for (let i = 0; i < 10; i++) setTimeout(addSim, i * 400); });
  $("p-keep").addEventListener("input", (e) => { DISPLAY.maxStrokes = +e.target.value; $("p-keep-v").textContent = e.target.value; trimOldest(); });
  $("p-auto").addEventListener("click", () => setAuto(!auto));
  $("p-clear").addEventListener("click", () => { setAuto(false); [...people.entries()].forEach(([id, p]) => { if (p.sim) { erase(id); people.delete(id); } }); });
  $("p-all").addEventListener("click", () => { [...strokes.keys()].forEach((k) => { if (strokes.get(k).ghost) return; strokes.delete(k); bank && bank.remove(k); }); });
  $("p-ghosts").addEventListener("input", (e) => { DISPLAY.ghosts = +e.target.value; $("p-ghosts-v").textContent = e.target.value; fillGhosts(); });
  $("p-export").addEventListener("click", () => DS.Archive.exportFile());
  $("p-import").addEventListener("click", () => $("p-file").click());
  $("p-file").addEventListener("change", (e) => {
    const file = e.target.files[0]; if (!file) return;
    file.text().then((t) => { const n = DS.Archive.importText(t); $("p-msg").textContent = "匯入了 " + n + " 筆"; fillGhosts(); })
      .catch(() => { $("p-msg").textContent = "這個檔案讀不出來"; });
    e.target.value = "";
  });
  // 清空紀錄要按兩次（避免誤按），3 秒內沒按第二次就取消
  let wipeArmed = null;
  $("p-wipe").addEventListener("click", () => {
    if (!wipeArmed) {
      $("p-wipe").textContent = "再按一次就清空（無法復原）";
      wipeArmed = setTimeout(() => { wipeArmed = null; $("p-wipe").textContent = "清空紀錄"; }, 3000);
      return;
    }
    clearTimeout(wipeArmed); wipeArmed = null;
    DS.Archive.clear(); liveGhosts().forEach(([k]) => removeGhost(k));
    $("p-wipe").textContent = "清空紀錄"; $("p-msg").textContent = "紀錄已清空";
  });
  $("p-qr").addEventListener("click", () => toggle("qr"));
  $("p-full").addEventListener("click", fullscreen);
  $("p-volume").addEventListener("input", (e) => { if (master) master.gain.value = e.target.value / 100; });
  $("p-max").addEventListener("input", (e) => { DS.SIGNAL_CONFIG.maxVoices = +e.target.value; $("p-max-v").textContent = e.target.value; });
  $("p-phone").hidden = cfg.mode !== "local";
  $("p-phone").addEventListener("click", () => window.open(joinUrl(), "_blank"));
  const extra = TILT ? "phone=tilt" : "";
  $("p-local").href = location.pathname + (cfg.mode === "local" ? (extra ? "?" + extra : "") : "?local=1" + (extra ? "&" + extra : ""));
  $("p-local").textContent = cfg.mode === "local" ? "切換到正式模式（手機連線）" : "切換到本機測試模式（不用網路）";

  document.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT") return;
    const k = e.key.toLowerCase();
    if (e.key === "Escape") { stopProjection(); return; }
    if (k === "p") toggle("panel"); else if (k === "q") toggle("qr"); else if (k === "f") fullscreen();
    else if (k === "s") addSim(); else if (k === "d") removeSim(); else if (k === "a") setAuto(!auto);
  });
  let idle = null;
  document.addEventListener("mousemove", () => {
    document.body.classList.remove("idle"); clearTimeout(idle);
    idle = setTimeout(() => document.body.classList.add("idle"), 3000);
  });

  // 停止投影：聲音停下、回到開始畫面（線和紀錄都留著），再按「開始投影」就繼續
  function stopProjection() {
    if (!bank || !$("intro").hidden) return;
    bank.stop();
    if (DS.Relay) DS.Relay.allOff();
    master.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
    setTimeout(() => { if (!$("intro").hidden) ctx.suspend(); }, 300);
    setAuto(false);
    $("panel").hidden = true;
    $("intro").hidden = false;
    document.body.classList.remove("idle");
    if (document.fullscreenElement) document.exitFullscreen();
  }
  $("p-stop").addEventListener("click", stopProjection);

  /* ---------- 真實方向燈（Arduino 繼電器） ---------- */
  if (DS.Relay) {
    DS.Relay.onStatus((st) => {
      $("p-relay-status").textContent = st;
      $("p-relay").textContent = DS.Relay.connected() ? "中斷連接" : "連接 Arduino";
      $("p-relay-test").disabled = !DS.Relay.connected();
    });
    if (!DS.Relay.supported()) $("p-relay-status").textContent = "這個瀏覽器不支援，請用電腦版 Chrome 或 Edge";
    $("p-relay").addEventListener("click", () => { DS.Relay.connected() ? DS.Relay.disconnect() : DS.Relay.connect(); });
    $("p-relay-test").addEventListener("click", () => DS.Relay.test());
    $("p-relay-mode").addEventListener("change", (e) => DS.Relay.setMode(e.target.value));
  }

  $("go").addEventListener("click", () => {
    ensureAudio();
    if (ctx.state !== "running") ctx.resume();
    master.gain.setTargetAtTime(+$("p-volume").value / 100, ctx.currentTime, 0.05);
    bank.start();
    $("intro").hidden = true;
    document.body.classList.add("idle");
    if ($("go-sim").checked) { for (let i = 0; i < 4; i++) setTimeout(addSim, i * 1500); setAuto(true); }
  });
})();
