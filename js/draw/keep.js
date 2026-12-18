/* =========================================================
 * 匯出紀錄（keep.js）
 * ---------------------------------------------------------
 * 觀眾按「匯出紀錄」：
 *   1. 照片：他畫的線、筆的顏色、日期，可以存進相簿。
 *   2. 影片：照原本的速度重畫一次，畫完後方向燈繼續閃、繼續響（含聲音），可以存進相簿。
 *   3. 重播連結（keep.html#…）：打開就能重播他的方向燈聲音。
 *      線條資料直接藏在連結的 # 後面，不經過任何伺服器，也不會過期。
 * 畫畫版（draw.html）和陀螺儀版（tilt.html）共用。
 * ========================================================= */
window.DS = window.DS || {};

DS.Keep = (function () {
  const MAX_STROKES = 16, MAX_PTS = 48;

  /* ---------- 編碼：筆畫 → 很短的文字（放在連結 # 後面） ----------
   * 格式（位元組）：版本 1｜筆色｜日期（自 2020-01-01 起第幾天，2 bytes）｜畫面寬高比×100｜
   *   每一筆：點數｜速度｜彎曲度｜旗標（陀螺儀筆＝1）｜每個點 x、y 各 1 byte */
  function encode(strokes, pen) {
    const list = strokes.filter((s) => s.points && s.points.length).slice(-MAX_STROKES);
    const bytes = [1, pen & 255];
    const day = Math.floor((Date.now() - Date.UTC(2020, 0, 1)) / 864e5);
    bytes.push(day >> 8 & 255, day & 255, Math.max(10, Math.min(255, Math.round(innerWidth / innerHeight * 100))));
    list.forEach((s) => {
      const f = DS.strokeFeatures(s), P = s.points, step = Math.max(1, Math.ceil(P.length / MAX_PTS));
      const pts = [];
      for (let i = 0; i < P.length; i += step) pts.push(P[i]);
      if ((P.length - 1) % step) pts.push(P[P.length - 1]);
      bytes.push(pts.length, Math.round(f.speed * 255), Math.round(f.curve * 255), s.stereo ? 1 : 0);
      pts.forEach((p) => bytes.push(Math.round(p.x * 255), Math.round(p.y * 255)));
    });
    let bin = "";
    bytes.forEach((b) => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function decode(str) {
    const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/"));
    const b = Array.from(bin, (c) => c.charCodeAt(0));
    if (b[0] !== 1) throw new Error("version");
    const pen = Math.min(DS.PENS.length - 1, b[1]);
    const date = new Date(Date.UTC(2020, 0, 1) + ((b[2] << 8) | b[3]) * 864e5);
    const aspect = b[4] / 100, strokes = [];
    let i = 5;
    while (i + 4 <= b.length && strokes.length < MAX_STROKES) {
      const n = b[i], speed = b[i + 1] / 255, curve = b[i + 2] / 255, stereo = b[i + 3] === 1;
      i += 4;
      const points = [];
      for (let k = 0; k < n && i + 1 < b.length; k++, i += 2) points.push({ x: b[i] / 255, y: b[i + 1] / 255, speed: speed, curve: curve });
      if (points.length) strokes.push({ id: "k" + strokes.length, points: points, stereo: stereo, done: true });
    }
    return { pen: pen, date: date, aspect: aspect, strokes: strokes };
  }
  function link(strokes, pen) { return new URL("keep.html", location.href).href.split("#")[0].split("?")[0] + "#" + encode(strokes, pen); }

  /* ---------- 卡片圖 ---------- */
  function card(strokes, pen, date, aspect) {
    aspect = aspect || innerWidth / innerHeight;   // 畫的時候螢幕的寬高比，用來還原線的形狀
    const W = 1080, H = 1350, c = document.createElement("canvas");
    c.width = W; c.height = H;
    const g = c.getContext("2d"), rgb = DS.PENS[pen].rgb.join(",");
    g.fillStyle = "#050505"; g.fillRect(0, 0, W, H);
    // 把所有筆畫縮放進中間的方框
    const all = strokes.flatMap((s) => s.points);
    let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
    all.forEach((p) => { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); });
    const box = { x: 90, y: 120, w: W - 180, h: H - 380 };
    const sw = Math.max(0.05, x1 - x0), sh = Math.max(0.05, y1 - y0);
    const k = Math.min(box.w / (sw * aspect), box.h / sh);
    const ox = box.x + (box.w - sw * aspect * k) / 2, oy = box.y + (box.h - sh * k) / 2;
    const X = (p) => ox + (p.x - x0) * aspect * k, Y = (p) => oy + (p.y - y0) * k;
    g.lineCap = "round"; g.lineJoin = "round";
    strokes.forEach((s) => {
      const P = s.points;
      [[`rgba(${rgb},0.16)`, 22], [`rgba(${rgb},0.95)`, 4]].forEach(([style, w]) => {
        g.strokeStyle = style; g.lineWidth = w;
        g.beginPath(); g.moveTo(X(P[0]), Y(P[0]));
        if (P.length === 1) g.lineTo(X(P[0]) + 0.5, Y(P[0]));
        for (let i = 1; i < P.length; i++) g.lineTo(X(P[i]), Y(P[i]));
        g.stroke();
      });
    });
    // 文字
    const d = date || new Date(), pad = (n) => String(n).padStart(2, "0");
    g.fillStyle = "#a3a8ad"; g.font = '28px "IBM Plex Mono", ui-monospace, monospace';
    g.fillText("SOUND PAPER", 90, H - 170);
    g.fillText(d.getFullYear() + "." + pad(d.getMonth() + 1) + "." + pad(d.getDate()), 90, H - 120);
    g.textAlign = "right";
    g.fillText(strokes.length + " SIGNALS", W - 90, H - 120);
    g.fillStyle = `rgb(${rgb})`; g.font = '34px "Noto Sans TC", "PingFang TC", sans-serif';
    g.fillText(DS.PENS[pen].name, W - 90, H - 170);
    return c;
  }

  /* ---------- 影片：照原本的速度重畫一次，畫完後方向燈繼續閃、繼續響 ----------
   * 用 canvas.captureStream()（畫面）＋ Web Audio 的 MediaStreamDestination（聲音）
   * 交給 MediaRecorder 錄成影片。iPhone 錄出來是 .mp4（可以存進相簿），Chrome 可能是 .webm。
   * 錄影要花跟影片一樣長的時間，所以筆和筆之間的空檔會縮短，整段最長約 40 秒，
   * 最後一筆畫完後再錄 TAIL 秒，讓「之後持續的聲音」也留下來。 */
  const TAIL = 10, MAX_DRAW = 40;
  function canRecord() {
    return !!(window.MediaRecorder && HTMLCanvasElement.prototype.captureStream && (window.AudioContext || window.webkitAudioContext));
  }
  function pickMime() {
    const list = ["video/mp4;codecs=avc1,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
    return list.find((m) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || "";
  }
  /** 把每一筆的時間排好：筆畫本身照原速（每筆最多 6 秒），筆和筆之間最多空 1.2 秒 */
  function timeline(strokes) {
    let cursor = 0.6;
    const plan = strokes.map((s) => {
      const P = s.points, t0 = P[0].t || 0;
      const real = P.length > 1 && P[P.length - 1].t ? (P[P.length - 1].t - t0) / 1000 : P.length * 0.016;
      const dur = Math.min(6, Math.max(0.25, real));
      const k = real > 0 ? dur / real : 0;
      const times = P.map((p, i) => (p.t ? (p.t - t0) / 1000 * k : i / Math.max(1, P.length - 1) * dur));
      const item = { s: s, start: cursor, dur: dur, times: times };
      cursor += dur;
      return item;
    });
    for (let i = 1; i < plan.length; i++) {
      const prev = strokes[i - 1].points, cur = strokes[i].points;
      const gap = prev[prev.length - 1].t && cur[0].t ? (cur[0].t - prev[prev.length - 1].t) / 1000 : 0.8;
      const shift = Math.min(1.2, Math.max(0.3, gap));
      for (let j = i; j < plan.length; j++) plan[j].start += shift;
    }
    let total = plan.length ? plan[plan.length - 1].start + plan[plan.length - 1].dur : 0;
    if (total > MAX_DRAW) { const f = MAX_DRAW / total; plan.forEach((p) => { p.start *= f; p.dur *= f; p.times = p.times.map((t) => t * f); }); total = MAX_DRAW; }
    return { plan: plan, drawEnd: total };
  }
  function recordVideo(strokes, pen, aspect, onProgress) {
    return new Promise((resolve, reject) => {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const ctx = new Ctx(), dest = ctx.createMediaStreamDestination();
      // 聲音：和手機上一樣的鏈（殘響、限幅器），只是接到錄影，不從喇叭出聲
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -12; limiter.ratio.value = 8; limiter.attack.value = 0.002; limiter.release.value = 0.2;
      const master = ctx.createGain(); master.gain.value = 0.85; master.connect(limiter); limiter.connect(dest);
      const dry = ctx.createGain(); dry.connect(master);
      const verb = ctx.createConvolver(), n = Math.floor(ctx.sampleRate * 1.8), ib = ctx.createBuffer(2, n, ctx.sampleRate);
      for (let c = 0; c < 2; c++) { const d = ib.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.5); }
      verb.buffer = ib;
      const send = ctx.createGain(); send.gain.value = 0.12; dry.connect(send); send.connect(verb); verb.connect(master);
      const bank = DS.SignalBank(ctx, dry, verb);

      // 畫面：直式，寬 720，高度依當時手機螢幕的比例
      const W = 720, H = Math.round(Math.min(1600, Math.max(900, W / (aspect || 0.5))) / 2) * 2;
      const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
      const g = cv.getContext("2d"), rgb = DS.PENS[pen].rgb.join(",");
      const flashes = new Map();
      bank.onTick((id, info) => { if (info.sounding) flashes.set(id, { t: performance.now(), len: Math.min(0.5, bank.periodSeconds(id) * 0.55) }); });

      const { plan, drawEnd } = timeline(strokes);
      const total = drawEnd + TAIL;
      const d = new Date(), pad = (x) => String(x).padStart(2, "0");
      const dateText = d.getFullYear() + "." + pad(d.getMonth() + 1) + "." + pad(d.getDate());
      const started = new Set(), finished = new Set();

      function path(P, upto) {
        g.beginPath(); g.moveTo(P[0].x * W, P[0].y * H);
        if (upto <= 1) g.lineTo(P[0].x * W + 0.5, P[0].y * H);
        for (let i = 1; i < upto; i++) g.lineTo(P[i].x * W, P[i].y * H);
      }
      let t0 = 0, raf = 0;
      function frame(now) {
        const t = (now - t0) / 1000;
        g.fillStyle = "#050505"; g.fillRect(0, 0, W, H);
        g.lineCap = "round"; g.lineJoin = "round";
        plan.forEach((it) => {
          if (t < it.start) return;
          const P = it.s.points, local = t - it.start;
          let upto = P.length;
          if (local < it.dur) { upto = 1; while (upto < P.length && it.times[upto] <= local) upto++; }
          // 聲音：畫的時候跟著變，畫完定下來
          const part = { points: P.slice(0, upto), stereo: it.s.stereo };
          if (!started.has(it.s.id)) { started.add(it.s.id); bank.set(it.s.id, DS.strokeFeatures(part), { live: true, restart: true }); }
          else if (upto < P.length && upto % 6 === 0) bank.set(it.s.id, DS.strokeFeatures(part), { live: true });
          if (upto >= P.length && !finished.has(it.s.id)) { finished.add(it.s.id); bank.set(it.s.id, DS.strokeFeatures(it.s), { live: false }); }
          g.strokeStyle = "rgb(" + rgb + ")"; g.lineWidth = 3; path(P, upto); g.stroke();
          const f = flashes.get(it.s.id), k = f ? Math.max(0, 1 - (now - f.t) / 1000 / f.len) : 0;
          if (k > 0) {
            g.strokeStyle = "rgba(" + rgb + "," + (0.25 * k).toFixed(3) + ")"; g.lineWidth = 14; path(P, upto); g.stroke();
            g.strokeStyle = "rgba(255,255,255," + (0.7 * k).toFixed(3) + ")"; g.lineWidth = 2.2; path(P, upto); g.stroke();
          }
        });
        g.fillStyle = "#a3a8ad"; g.font = '20px "IBM Plex Mono", ui-monospace, monospace';
        g.textAlign = "left"; g.fillText("SOUND PAPER  " + dateText, 32, H - 36);
        g.textAlign = "right"; g.fillStyle = "rgb(" + rgb + ")"; g.font = '24px "Noto Sans TC", "PingFang TC", sans-serif';
        g.fillText(DS.PENS[pen].name, W - 32, H - 36);
        onProgress(Math.min(1, t / total));
        if (t < total) raf = requestAnimationFrame(frame);
        else rec.stop();
      }

      const stream = cv.captureStream(30);
      dest.stream.getAudioTracks().forEach((tr) => stream.addTrack(tr));
      const mime = pickMime();
      let rec;
      try { rec = mime ? new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4e6 }) : new MediaRecorder(stream); }
      catch (e) { ctx.close(); reject(e); return; }
      const chunks = [];
      rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      rec.onstop = () => {
        cancelAnimationFrame(raf); bank.stop(); stream.getTracks().forEach((tr) => tr.stop()); ctx.close();
        const type = (rec.mimeType || mime || "video/webm").split(";")[0];
        resolve(new Blob(chunks, { type: type }));
      };
      ctx.resume().then(() => {
        bank.start(); rec.start(500);
        t0 = performance.now(); raf = requestAnimationFrame(frame);
      }, reject);
    });
  }

  /* ---------- 存檔：手機用分享選單（可以選「儲存到相簿」），電腦直接下載 ---------- */
  function saveFile(blob, name) {
    const file = new File([blob], name, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) return navigator.share({ files: [file] }).catch(() => {});
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  /* ---------- 手機上的「匯出紀錄」畫面 ---------- */
  let sheet = null;
  function open(strokes) {
    const done = strokes.filter((s) => s.done && s.points.length);
    if (!done.length) return false;
    const pen = DS.penIndex(), aspect = innerWidth / innerHeight, url = link(done, pen), cv = card(done, pen);
    if (!sheet) {
      sheet = document.createElement("section");
      sheet.className = "keep"; sheet.hidden = true;
      sheet.innerHTML = '<p class="label">export</p><img alt="你畫的線">' +
        '<p class="note">長按圖片也可以存進相簿</p>' +
        '<div class="keep-buttons"><button class="btn" type="button" data-k="photo">存照片</button>' +
        '<button class="btn" type="button" data-k="video">錄成影片</button></div>' +
        '<p class="note keep-msg" aria-live="polite"></p>' +
        '<button class="link" type="button" data-k="link">重播連結</button>' +
        '<button class="link" type="button" data-k="close">回去繼續畫</button>';
      document.body.appendChild(sheet);
    }
    const img = sheet.querySelector("img"), msg = sheet.querySelector(".keep-msg");
    const videoBtn = sheet.querySelector('[data-k="video"]');
    img.src = cv.toDataURL("image/png");
    msg.textContent = "";
    let photoBlob = null, videoBlob = null, recording = false;
    cv.toBlob((b) => { photoBlob = b; });          // 先準備好，按下去才能立刻跳出存檔選單（iPhone 規定）
    videoBtn.textContent = "錄成影片"; videoBtn.disabled = !canRecord();
    if (!canRecord()) msg.textContent = "這支手機的瀏覽器不支援錄影，可以先存照片。";
    const say = (t) => { msg.textContent = t; };
    sheet.onclick = (e) => {
      const k = e.target.getAttribute && e.target.getAttribute("data-k");
      if (k === "close" && !recording) sheet.hidden = true;
      if (k === "photo" && photoBlob) saveFile(photoBlob, "sound-paper.png");
      if (k === "video") {
        if (videoBlob) { saveFile(videoBlob, "sound-paper." + (videoBlob.type.includes("mp4") ? "mp4" : "webm")); return; }
        if (recording) return;
        recording = true; videoBtn.disabled = true;
        say("正在錄影片，請稍等（約 " + Math.round(timeline(done).drawEnd + TAIL) + " 秒），不要切換畫面…");
        recordVideo(done, pen, aspect, (p) => { videoBtn.textContent = "錄影中 " + Math.round(p * 100) + "%"; })
          .then((blob) => {
            videoBlob = blob; recording = false; videoBtn.disabled = false;
            videoBtn.textContent = "存影片";
            say("影片好了，按「存影片」存進相簿。");
          })
          .catch(() => { recording = false; videoBtn.disabled = false; videoBtn.textContent = "錄成影片"; say("錄影失敗了，可以再試一次，或先存照片。"); });
      }
      if (k === "link") {
        if (navigator.share) navigator.share({ title: "我的方向燈", url: url }).catch(() => {});
        else if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => say("連結已複製"), () => say(url));
        else say(url);
      }
    };
    sheet.dataset.url = url;
    sheet.hidden = false;
    return true;
  }

  return { encode: encode, decode: decode, link: link, card: card, open: open, recordVideo: recordVideo, timeline: timeline };
})();
