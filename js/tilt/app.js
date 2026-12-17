/* =========================================================
 * 陀螺儀版畫面流程（tilt/app.js）
 * 開始（iPhone 會問「動作與方向」權限）→ 傾斜手機畫線（每一筆變成一盞方向燈）→ 清除
 * 和畫畫版（draw.html）一樣：網址有 ?room= 或 ?local=1 時，每畫完一筆就傳到投影，
 * 畫完的線改由投影播放，手機只播正在畫的那一筆。投影頁用 draw-display.html?phone=tilt。
 * ========================================================= */
(function () {
  const $ = (id) => document.getElementById(id);
  const voice = DS.Voice();
  const ink = DS.Ink($("ink"), $("fx"));
  const PEN = DS.PENS[DS.penIndex()].rgb;
  document.documentElement.style.setProperty("--pen", "rgb(" + PEN.join(",") + ")");
  let started = false, count = 0, liveId = null;

  /* ---------- 投影連線（可選，和 draw.html 相同） ---------- */
  const q = new URLSearchParams(location.search);
  const linked = q.has("room") || q.get("local") === "1";
  let link = null, myId = sessionStorage.getItem("ds-id");
  if (!myId) { myId = "t-" + Math.random().toString(36).slice(2, 10); sessionStorage.setItem("ds-id", myId); }
  const say = (t) => { $("status").hidden = !t; $("status").textContent = t; };
  function strokeMsg(s) {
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
    tilt.strokes.forEach((s) => s.done && link.send(strokeMsg(s)));
  }
  function connect() {
    const cfg = TS.Link.fromUrl();
    voice.setFinishedLevel(0);
    link = TS.Link.guest("draw-" + cfg.room, cfg.mode, {
      onStatus: (s) => say({ connecting: "連線到投影中…", "no-display": "找不到投影畫面，開啟後會自動連上", offline: "網路不穩，重新連線中…", lost: "連線中斷，重新連線中…", open: "已連上投影" }[s] || ""),
      onOpen: () => { say("已連上投影"); sendAll(); },
      onMessage: (m) => { if (m && m.type === "who") sendAll(); }
    });
    setInterval(() => link.send({ type: "ping", id: myId }), 3000);
    window.addEventListener("pagehide", () => link.send({ type: "bye", id: myId }));
  }

  /* ---------- 光點（筆尖） ---------- */
  const penCanvas = $("pen"), pg = penCanvas.getContext("2d");
  let pw = 0, ph = 0, pdpr = 1;
  function resizePen() {
    pdpr = Math.min(3, window.devicePixelRatio || 1);
    pw = penCanvas.clientWidth; ph = penCanvas.clientHeight;
    penCanvas.width = Math.round(pw * pdpr); penCanvas.height = Math.round(ph * pdpr);
    pg.setTransform(pdpr, 0, 0, pdpr, 0, 0);
  }
  window.addEventListener("resize", resizePen); resizePen();
  function drawPen(p, shake, drawing) {
    pg.clearRect(0, 0, pw, ph);
    const x = p.x * pw, y = p.y * ph, r = 7 + shake * 10;
    const c = PEN.join(",");
    const grd = pg.createRadialGradient(x, y, 0, x, y, r * 3.2);
    grd.addColorStop(0, "rgba(" + c + "," + (drawing ? 0.55 : 0.25) + ")"); grd.addColorStop(1, "rgba(" + c + ",0)");
    pg.fillStyle = grd; pg.beginPath(); pg.arc(x, y, r * 3.2, 0, Math.PI * 2); pg.fill();
    pg.strokeStyle = "rgba(255,255,255," + (drawing ? 0.9 : 0.45) + ")"; pg.lineWidth = 1.2;
    pg.beginPath();
    // 搖晃時，光點的邊緣會抖
    for (let i = 0; i <= 24; i++) {
      const a = i / 24 * Math.PI * 2, rr = r * 0.55 * (1 + (Math.random() - 0.5) * shake * 0.6);
      const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
      i ? pg.lineTo(px, py) : pg.moveTo(px, py);
    }
    pg.stroke();
  }

  /* ---------- 左右方向燈 ---------- */
  function blinkArrow(pan, len) {
    if (Math.abs(pan) < 0.15) return;          // 在正中間：兩邊都不閃
    const el = $(pan < 0 ? "arrow-l" : "arrow-r");
    el.classList.add("on");
    setTimeout(() => el.classList.remove("on"), Math.max(80, len * 1000));
  }

  /* ---------- 傾斜畫線 ---------- */
  const tilt = DS.Tilt({
    start: (f) => {
      const s = tilt.strokes[tilt.strokes.length - 1];
      s.id = "s" + (++count); liveId = s.id;
      voice.live(s.id, f, true);
      ink.drawTail();
      $("hint").classList.add("gone");
    },
    move: (f) => {
      voice.live(liveId, f, false, tilt.strokes[tilt.strokes.length - 1]);
      ink.drawTail();
    },
    end: (f, s) => {
      s.done = true;
      voice.finish(s.id, s);
      const alive = new Set(tilt.strokes.map((x) => x.id));
      for (let i = 1; i <= count; i++) if (!alive.has("s" + i)) voice.remove("s" + i);
      if (link) link.send(strokeMsg(s));
    },
    frame: drawPen
  });
  ink.use(tilt.strokes);
  if (tilt.auto) {   // ?mode=auto：不用按住，動起來就下筆
    $("hint").innerHTML = "慢慢傾斜手機<br><span>拿穩不動，這一筆就畫完了</span>";
    document.querySelector(".intro .note").innerHTML = "請打開聲音，手機平拿在胸前。<br>按下開始時的角度，就是正中間。";
  }
  voice.onFlash((id, info) => {
    const len = Math.min(0.5, voice.period(id) * 0.55);
    ink.flash(id, len, info.sounding || linked);
    // 左右方向燈跟著最新的一筆閃
    const s = tilt.strokes[tilt.strokes.length - 1];
    if (s && s.id === id && (info.sounding || linked)) blinkArrow(DS.strokeFeatures(s).pan, len);
  });

  // 瀏覽器規定：要點一下才能出聲；iPhone 也要點一下才能問陀螺儀權限
  $("start").addEventListener("click", () => {
    voice.start();
    tilt.requestPermission().then((ok) => {
      started = true;
      $("intro").hidden = true;
      tilt.start();
      if (linked && !link) connect();
      // 1.5 秒內都沒有陀螺儀的資料（例如電腦）：改用滑鼠／手指位置代替
      setTimeout(() => {
        if (tilt.source() !== "sensor") {
          tilt.allowPointer();
          if (!link) say(ok ? "沒有偵測到陀螺儀：先用滑鼠或手指拖曳代替" : "沒有收到陀螺儀資料，先用手指移動代替（手機請重新整理，再按「允許」）");
        }
      }, 1500);
    });
  });

  $("center").addEventListener("click", () => tilt.recenter());

  // 帶走：卡片圖＋重播連結（keep.js）；還沒畫完任何一筆時提示一下
  $("keep").addEventListener("click", () => {
    if (!DS.Keep.open(tilt.strokes)) { const h = $("hint"); h.classList.remove("gone"); setTimeout(() => h.classList.add("gone"), 1800); }
  });

  $("clear").addEventListener("click", () => {
    tilt.clear();
    voice.clear();
    ink.clear();
    $("hint").classList.remove("gone");
    if (link) link.send({ type: "erase", id: myId });
  });

  document.addEventListener("visibilitychange", () => {
    if (!started) return;
    if (document.hidden) { voice.pause(); tilt.stop(); } else { voice.start(); tilt.start(); sendAll(); }
  });
})();
