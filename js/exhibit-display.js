/* =========================================================
 * 展場投影頁（exhibit-display.js）
 * ---------------------------------------------------------
 * 接收手機傳來的聲音數值 → 畫線（exhibit-lines.js）＋混音（exhibit-mixer.js）。
 * 也可以加入「模擬訪客」，不用手機就能展示。
 *
 * 鍵盤：P 控制面板　Q 顯示／隱藏 QR　F 全螢幕　S 加一位模擬訪客　D 減一位　A 自動模擬
 * ========================================================= */
(function () {
  const $ = (id) => document.getElementById(id);
  const MAX_LINES = 40;          // 畫面上最多幾條線
  const TIMEOUT_MS = 12000;      // 手機多久沒消息就當作離開

  const cfg = TS.Link.fromUrl();
  const field = TS.LineField($("field"));
  const mixer = TS.ExhibitMixer();
  const people = new Map();      // id → { scores, answers, sim, lastSeen }
  const STATUS = {
    connecting: "連線中…", reconnecting: "重新連線中…", ready: "可以加入",
    busy: "這個房間名稱還被佔用，5 秒後重試（剛重新整理時會這樣）", offline: "網路連不上，5 秒後重試"
  };

  /* ---------- 加入／更新／離開 ---------- */
  const clamp = (v) => Math.min(100, Math.max(0, Number(v) || 0));
  function clean(msg) {
    const answers = Array.isArray(msg.answers) ? msg.answers.slice(0, 7).map((a) => Math.min(3, Math.max(0, a | 0))) : [];
    const s = msg.scores || {};
    return { scores: { approach: clamp(s.approach), control: clamp(s.control), change: clamp(s.change) }, answers: answers };
  }
  function panOf(id) { return (TS.personalRandom([id + "pan"])() * 2 - 1) * 0.7; }

  function upsert(id, data, sim) {
    const isNew = !people.has(id);
    if (isNew && people.size >= MAX_LINES) return false;
    const p = people.get(id) || { sim: !!sim };
    p.scores = data.scores; p.answers = data.answers; p.lastSeen = Date.now();
    people.set(id, p);
    const params = TS.mapScoresToSound(p.scores, p.answers);
    field.set(id, params);
    mixer.set(id, params, panOf(id));
    if (isNew && !sim) link && link.send(id, { type: "welcome", hue: field.hueOf(id) });
    updateStatus();
    return true;
  }
  function leave(id) {
    if (!people.has(id)) return;
    people.delete(id);
    field.remove(id);
    mixer.remove(id);
    updateStatus();
  }

  mixer.onHit((id, info) => {
    field.hit(id, info);
    const p = people.get(id);
    if (p && !p.sim) link.send(id, { type: "pulse", audible: info.audible });
  });

  /* ---------- 連線 ---------- */
  let linkState = "connecting";
  const link = TS.Link.host(cfg.room, cfg.mode, {
    onStatus: (s) => { linkState = s; updateStatus(); },
    onMessage: (id, msg) => {
      if (msg.type === "hello" || msg.type === "update") {
        if (!upsert(id, clean(msg), false)) link.send(id, { type: "full" });
      } else if (msg.type === "ping") {
        const p = people.get(id);
        if (p) p.lastSeen = Date.now();
        else link.send(id, { type: "who" });    // 投影頁重新整理過：請手機再自我介紹一次
      } else if (msg.type === "bye") {
        leave(id);
      }
    },
    onClose: (id) => leave(id)
  });
  setInterval(() => {
    const now = Date.now();
    people.forEach((p, id) => { if (!p.sim && now - p.lastSeen > TIMEOUT_MS) leave(id); });
  }, 2000);

  /* ---------- 模擬訪客 ---------- */
  let simCount = 0;
  function randomAnswers() { return Array.from({ length: 7 }, () => Math.floor(Math.random() * 4)); }
  function addSim() {
    const id = "sim-" + (++simCount) + "-" + Math.random().toString(36).slice(2, 6);
    const answers = randomAnswers();
    upsert(id, { answers: answers, scores: TS.computeScores(answers) }, true);
  }
  function removeSim() {
    const sims = [...people.entries()].filter(([, p]) => p.sim);
    if (sims.length) leave(sims[Math.floor(Math.random() * sims.length)][0]);
  }
  // 模擬有人在手機上調整自己的聲音
  function nudgeSim() {
    const sims = [...people.entries()].filter(([, p]) => p.sim);
    if (!sims.length) return;
    const [id, p] = sims[Math.floor(Math.random() * sims.length)];
    const s = Object.assign({}, p.scores);
    const key = ["approach", "control", "change"][Math.floor(Math.random() * 3)];
    s[key] = clamp(s[key] + (Math.random() < 0.5 ? -1 : 1) * (15 + Math.random() * 20));
    upsert(id, { scores: s, answers: p.answers }, true);
  }
  let auto = null, autoTarget = 6;
  function setAuto(on) {
    clearTimeout(auto); auto = null;
    $("p-auto").setAttribute("aria-pressed", on);
    $("p-auto").textContent = on ? "自動模擬：開" : "自動模擬：關";
    if (on) autoStep();
  }
  function autoStep() {
    const sims = [...people.values()].filter((p) => p.sim).length;
    if (Math.random() < 0.15) autoTarget = 3 + Math.floor(Math.random() * 12);
    const r = Math.random();
    if (sims < autoTarget && r < 0.7) addSim();
    else if (sims > autoTarget || r < 0.2) removeSim();
    else nudgeSim();
    auto = setTimeout(autoStep, 2500 + Math.random() * 4500);
  }

  /* ---------- QR code ---------- */
  function joinUrl() {
    const u = new URL("join.html", location.href);
    u.search = "";
    if (cfg.room !== "main") u.searchParams.set("room", cfg.room);
    if (cfg.mode === "local") u.searchParams.set("local", "1");
    return u.toString();
  }
  function drawQr() {
    const qr = qrcode(0, "M");
    qr.addData(joinUrl());
    qr.make();
    $("qr-img").innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    $("qr-url").textContent = joinUrl().replace(/^https?:\/\//, "");
  }
  drawQr();

  /* ---------- 狀態列 ---------- */
  function updateStatus() {
    const st = mixer.stats();
    const n = people.size, sims = [...people.values()].filter((p) => p.sim).length;
    $("p-status").textContent =
      (cfg.mode === "local" ? "本機測試模式" : "連線：" + (STATUS[linkState] || linkState)) +
      "｜房間 " + cfg.room + "｜畫面上 " + n + " 人（手機 " + (n - sims) + "、模擬 " + sims + "）" +
      "｜出聲 " + Math.min(st.audible, TS.EXHIBIT_CONFIG.maxVoices) + " 人";
    $("dot").className = "dot " + (cfg.mode === "local" || linkState === "ready" ? "ok" : "wait");
  }
  setInterval(updateStatus, 1000);

  /* ---------- 控制面板 ---------- */
  function togglePanel(force) {
    const p = $("panel");
    p.hidden = force === undefined ? !p.hidden : !force;
  }
  function toggleQr() { $("qr").hidden = !$("qr").hidden; $("p-qr").setAttribute("aria-pressed", !$("qr").hidden); }
  function fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
  }
  $("menu").addEventListener("click", () => togglePanel());
  $("p-close").addEventListener("click", () => togglePanel(false));
  $("p-add").addEventListener("click", addSim);
  $("p-remove").addEventListener("click", removeSim);
  $("p-clear").addEventListener("click", () => { setAuto(false); [...people.entries()].forEach(([id, p]) => p.sim && leave(id)); });
  $("p-auto").addEventListener("click", () => setAuto(!auto));
  $("p-qr").addEventListener("click", toggleQr);
  $("p-full").addEventListener("click", fullscreen);
  $("p-volume").addEventListener("input", (e) => mixer.setVolume(e.target.value / 100));
  $("p-max").addEventListener("input", (e) => {
    TS.EXHIBIT_CONFIG.maxVoices = +e.target.value;
    $("p-max-v").textContent = e.target.value;
  });
  $("p-phone").addEventListener("click", () => window.open(joinUrl(), "_blank"));
  $("p-local").href = cfg.mode === "local" ? location.pathname + (cfg.room !== "main" ? "?room=" + cfg.room : "")
                                            : location.pathname + "?local=1" + (cfg.room !== "main" ? "&room=" + cfg.room : "");
  $("p-local").textContent = cfg.mode === "local" ? "切換到正式模式（手機連線）" : "切換到本機測試模式（不用網路）";
  $("p-phone").hidden = cfg.mode !== "local";

  document.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT") return;
    const k = e.key.toLowerCase();
    if (k === "p") togglePanel();
    else if (k === "q") toggleQr();
    else if (k === "f") fullscreen();
    else if (k === "s") addSim();
    else if (k === "d") removeSim();
    else if (k === "a") setAuto(!auto);
  });

  // 滑鼠一陣子不動就隱藏游標和選單按鈕
  let idleTimer = null;
  document.addEventListener("mousemove", () => {
    document.body.classList.remove("idle");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => document.body.classList.add("idle"), 3000);
  });

  /* ---------- 開始（瀏覽器規定要點一下才能出聲） ---------- */
  $("go").addEventListener("click", () => {
    mixer.setVolume($("p-volume").value / 100);
    mixer.start();
    $("intro").hidden = true;
    if ($("go-sim").checked) { for (let i = 0; i < 5; i++) setTimeout(addSim, i * 1500); setAuto(true); }
    document.body.classList.add("idle");
  });
  updateStatus();
})();
