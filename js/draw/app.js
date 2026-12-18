/* =========================================================
 * 畫面流程（app.js）
 * 開始 → 畫畫（每一筆變成一盞方向燈）→ 清除
 * 如果是從投影畫面的 QR code 進來（網址有 ?room= 或 ?local=1），
 * 每畫完一筆就傳到投影；畫完的線改由投影播放，手機只播正在畫的那一筆。
 * ========================================================= */
(function () {
  const $ = (id) => document.getElementById(id);
  const voice = DS.Voice();
  const ink = DS.Ink($("ink"), $("fx"));
  let started = false, count = 0;

  /* ---------- 投影連線（可選） ---------- */
  const q = new URLSearchParams(location.search);
  const linked = q.has("room") || q.get("local") === "1";
  let link = null, myId = sessionStorage.getItem("ds-id");
  if (!myId) { myId = "d-" + Math.random().toString(36).slice(2, 10); sessionStorage.setItem("ds-id", myId); }
  function strokeMsg(s) {
    // 線的座標精簡成最多 160 個點，四捨五入到小數 3 位，減少傳輸量
    const pts = s.points, step = Math.max(1, Math.ceil(pts.length / 160));
    const out = [];
    for (let i = 0; i < pts.length; i += step) out.push([+pts[i].x.toFixed(3), +pts[i].y.toFixed(3)]);
    const last = pts[pts.length - 1];
    if ((pts.length - 1) % step) out.push([+last.x.toFixed(3), +last.y.toFixed(3)]);
    return { type: "stroke", id: myId, sid: s.id, pts: out, f: DS.strokeFeatures(s), pen: DS.penIndex() };
  }
  function sendAll() {
    if (!link) return;
    link.send({ type: "hello", id: myId, pen: DS.penIndex() });
    gesture.strokes.forEach((s) => s.done && link.send(strokeMsg(s)));
  }
  function connect() {
    const cfg = TS.Link.fromUrl();
    voice.setFinishedLevel(0);
    $("status").hidden = false;
    const say = (t) => { $("status").textContent = t; };
    link = TS.Link.guest("draw-" + cfg.room, cfg.mode, {
      onStatus: (s) => say({ connecting: "連線到投影中…", "no-display": "找不到投影畫面，開啟後會自動連上", offline: "網路不穩，重新連線中…", lost: "連線中斷，重新連線中…", open: "已連上投影" }[s] || ""),
      onOpen: () => { say("已連上投影"); sendAll(); },
      onMessage: (m) => { if (m && m.type === "who") sendAll(); }
    });
    setInterval(() => link.send({ type: "ping", id: myId }), 3000);
    window.addEventListener("pagehide", () => link.send({ type: "bye", id: myId }));
  }

  /* ---------- 畫畫 ---------- */
  const gesture = DS.Gesture($("fx"), {
    start: (f) => {
      const s = gesture.strokes[gesture.strokes.length - 1];
      s.id = "s" + (++count);
      voice.live(s.id, f, true);
      ink.drawTail();
      $("hint").classList.add("gone");
    },
    move: (f) => {
      const s = gesture.strokes[gesture.strokes.length - 1];
      voice.live(s.id, f, false, s);
      ink.drawTail();
    },
    end: (f, s) => {
      s.done = true;
      voice.finish(s.id, s);
      // 太舊的線已經被丟掉了（gesture.js 的 maxPoints），它的方向燈也一起關掉
      const alive = new Set(gesture.strokes.map((x) => x.id));
      for (let i = 1; i <= count; i++) if (!alive.has("s" + i)) voice.remove("s" + i);
      if (link) link.send(strokeMsg(s));
    }
  });
  ink.use(gesture.strokes);
  voice.onFlash((id, info) => ink.flash(id, Math.min(0.5, voice.period(id) * 0.55), info.sounding || linked));

  // 瀏覽器規定：要點一下才能出聲
  $("start").addEventListener("click", () => {
    voice.start();
    started = true;
    $("intro").hidden = true;
    if (linked && !link) connect();
  });

  // 匯出紀錄：照片、影片、重播連結（keep.js）；還沒畫完任何一筆時提示一下
  $("keep").addEventListener("click", () => {
    if (!DS.Keep.open(gesture.strokes)) { const h = $("hint"); h.classList.remove("gone"); setTimeout(() => h.classList.add("gone"), 1800); }
  });

  $("clear").addEventListener("click", () => {
    gesture.clear();
    voice.clear();
    ink.clear();
    $("hint").classList.remove("gone");
    if (link) link.send({ type: "erase", id: myId });
  });

  // 離開（切到別的 App、鎖螢幕）就停；回來再繼續
  document.addEventListener("visibilitychange", () => {
    if (!started) return;
    if (document.hidden) voice.pause(); else { voice.start(); sendAll(); }
  });
})();
