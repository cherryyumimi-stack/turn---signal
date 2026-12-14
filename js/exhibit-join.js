/* =========================================================
 * 手機加入頁（exhibit-join.js）
 * ---------------------------------------------------------
 * 讀取這支手機做過的問卷（存在手機瀏覽器裡，見 app.js），
 * 把聲音數值即時傳給投影電腦。聲音由投影電腦播放，手機本身不出聲；
 * 手機上的燈會在「你的聲音」在現場響起時亮起。
 *
 * 可以調整：音高（靠近／退開分數）、節奏（掌控／放手分數）、音色（維持／改變分數）。
 * 調整只影響展場上的聲音，不會改動問卷分數。
 * ========================================================= */
(function () {
  const $ = (id) => document.getElementById(id);
  const STORE_KEY = "turn-signal-state-v3";
  const cfg = TS.Link.fromUrl();
  const STEPS = TS.SOUND_CONFIG.timbres.length - 1;     // 音色 7 種 → 分數 0、16.7…100

  /* ---------- 讀取問卷結果 ---------- */
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(STORE_KEY) || "null"); } catch (e) {}
  const hasQuiz = saved && saved.scores && Array.isArray(saved.answers) && saved.answers.length === TS.QUESTIONS.length;

  // 每支手機一個固定 id（重新整理後仍是同一條線）
  let myId = sessionStorage.getItem("ts-exhibit-id");
  if (!myId) { myId = "p-" + Math.random().toString(36).slice(2, 10); sessionStorage.setItem("ts-exhibit-id", myId); }

  // 帶著房間資訊去做問卷，做完會回到這裡
  const back = new URLSearchParams();
  back.set("join", cfg.room);
  if (cfg.mode === "local") back.set("local", "1");
  $("to-quiz").href = "index.html?" + back;
  $("redo").href = "index.html?" + back;

  const SCREENS = ["s-need", "s-ready", "s-live", "s-left"];
  function show(id) { SCREENS.forEach((s) => { $(s).hidden = s !== id; }); window.scrollTo(0, 0); }

  if (!hasQuiz) { show("s-need"); return; }

  /* ---------- 目前的聲音 ---------- */
  const live = Object.assign({}, saved.scores);
  const timbreStep = () => Math.round(live.change / 100 * STEPS);
  function render() {
    $("c-pitch").value = live.approach;
    $("c-tempo").value = live.control;
    $("t-name").textContent = TS.SOUND_CONFIG.timbres[timbreStep()].name;
  }
  render();

  /* ---------- 連線 ---------- */
  let link = null, joined = false, ping = null, pending = null;
  function message() { return { id: myId, scores: Object.assign({}, live), answers: saved.answers }; }
  const STATES = {
    connecting: "連線中…",
    "no-display": "找不到投影畫面，等它開啟後會自動連上…",
    offline: "網路不穩，重新連線中…",
    lost: "連線中斷，重新連線中…"
  };
  function setState(t) { $("state").textContent = t; }

  function join() {
    show("s-live");
    setState(STATES.connecting);
    joined = true;
    const h = {
      onStatus: (s) => { if (STATES[s]) setState(STATES[s]); },
      onOpen: () => {
        link.send(Object.assign({ type: "hello" }, message()));
        setState("你已經在畫面上了。");
      },
      onMessage: (m) => {
        if (!m) return;
        if (m.type === "welcome") document.documentElement.style.setProperty("--c", "hsl(" + m.hue + ",95%,58%)");
        else if (m.type === "pulse") flash(m.audible);
        else if (m.type === "who") link.send(Object.assign({ type: "hello" }, message()));
        else if (m.type === "full") setState("畫面上的人太多了，請稍後再試。");
      }
    };
    if (link) link.reopen(); else link = TS.Link.guest(cfg.room, cfg.mode, h);
    clearInterval(ping);
    ping = setInterval(() => link.send({ type: "ping", id: myId }), 3000);
    keepAwake();
  }
  function leave() {
    joined = false;
    clearInterval(ping);
    const l = link;
    if (l) { l.send({ type: "bye", id: myId }); setTimeout(() => l.close(), 200); }
    link = null;
    show("s-left");
  }

  // 燈：自己的聲音在現場響起時亮；在等待輪替時只微亮
  let lampTimer = null, quietSince = 0;
  function flash(audible) {
    const lamp = $("lamp");
    lamp.classList.add("on");
    lamp.classList.toggle("quiet", !audible);
    clearTimeout(lampTimer);
    lampTimer = setTimeout(() => lamp.classList.remove("on"), 220);
    if (audible) { quietSince = 0; setState("你的聲音正在現場響著。"); }
    else {
      if (!quietSince) quietSince = Date.now();
      setState("現場人很多，你的線在畫面上，聲音等一下會輪到你。");
    }
  }

  /* ---------- 調整（最多每 0.15 秒送一次） ---------- */
  function changed() {
    render();
    if (!link || pending) return;
    pending = setTimeout(() => { pending = null; link && link.send(Object.assign({ type: "update" }, message())); }, 150);
  }
  $("c-pitch").addEventListener("input", (e) => { live.approach = +e.target.value; changed(); });
  $("c-tempo").addEventListener("input", (e) => { live.control = +e.target.value; changed(); });
  $("t-prev").addEventListener("click", () => { live.change = Math.max(0, timbreStep() - 1) / STEPS * 100; changed(); });
  $("t-next").addEventListener("click", () => { live.change = Math.min(STEPS, timbreStep() + 1) / STEPS * 100; changed(); });
  $("reset").addEventListener("click", () => { Object.assign(live, saved.scores); changed(); });

  $("join").addEventListener("click", join);
  $("rejoin").addEventListener("click", join);
  $("leave").addEventListener("click", leave);
  // 關掉頁面＝離開
  window.addEventListener("pagehide", () => { if (joined && link) link.send({ type: "bye", id: myId }); });

  // 盡量讓螢幕不要自動關掉（手機鎖定後連線會中斷，畫面上的線就會消失）
  let wake = null;
  async function keepAwake() {
    try { if ("wakeLock" in navigator && !wake) { wake = await navigator.wakeLock.request("screen"); wake.addEventListener("release", () => { wake = null; }); } } catch (e) {}
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && joined) {
      keepAwake();
      if (link) link.send(Object.assign({ type: "hello" }, message()));
    }
  });

  show("s-ready");
})();
