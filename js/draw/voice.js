/* =========================================================
 * 手機上的聲音（voice.js）
 * ---------------------------------------------------------
 * 每一筆線＝一盞方向燈（見 signals.js）。
 *   畫的時候：這一筆的方向燈跟著手指即時變化（高度→音高、速度→閃爍快慢、彎曲→音色）。
 *   放開後：用整筆的平均值定下來，之後就照這個規律一直閃，直到按「清除」。
 * ========================================================= */
window.DS = window.DS || {};

DS.VOICE_CONFIG = {
  reverb: 0.12,      // 基本的空間感（面積大的線會再多送一些進殘響）
  maxGain: 0.85      // 總音量上限（後面有限幅器）
};

/** 整筆的平均特徵：高度、速度、彎曲度 */
DS.strokeFeatures = function (stroke) {
  const pts = stroke.points;
  if (!pts.length) return { y: 0.5, speed: 0, curve: 0 };
  let y = 0, sp = 0, c = 0;
  pts.forEach((p) => { y += p.y; sp += p.speed; c += p.curve; });
  const n = pts.length;
  // 只點一下（沒有移動）：當成中等速度的一盞燈
  const f = { y: y / n, speed: n < 3 ? 0.4 : sp / n, curve: c / n };
  // 陀螺儀版的筆畫（stereo）：依整筆的左右位置決定聲音偏左或偏右
  if (stroke.stereo) f.pan = (pts.reduce((a, p) => a + p.x, 0) / n - 0.5) * 2;
  // 線的形狀：抖動程度 → 音色，面積 → 飽滿度、尾音、殘響（見 signals.js 的 DS.shapeOf）
  const sh = DS.shapeOf(pts);
  f.rough = sh.rough; f.size = sh.size;
  return f;
};

DS.Voice = function () {
  const C = DS.VOICE_CONFIG;
  let ctx, master, bank, silentEl, running = false;
  let finishedLevel = 1;
  let onFlash = function () {};

  function ensure() {
    if (ctx) return;
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12; limiter.ratio.value = 8; limiter.attack.value = 0.002; limiter.release.value = 0.2;
    master = ctx.createGain(); master.gain.value = 0;
    master.connect(limiter); limiter.connect(ctx.destination);
    const dry = ctx.createGain(); dry.connect(master);
    const verb = ctx.createConvolver(); verb.buffer = impulse(1.8);
    const send = ctx.createGain(); send.gain.value = C.reverb;
    dry.connect(send); send.connect(verb); verb.connect(master);
    bank = DS.SignalBank(ctx, dry, verb);
    bank.onTick((id, info) => onFlash(id, info));
    // iPhone 靜音鍵開著時，Web Audio 會沒聲音；同時播一段無聲音檔可以避開
    try { silentEl = new Audio(silentWav()); silentEl.loop = true; silentEl.setAttribute("playsinline", ""); } catch (e) {}
  }
  function impulse(sec) {
    const n = Math.floor(ctx.sampleRate * sec), b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.5); }
    return b;
  }
  function silentWav() {
    const n = 4410, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVEfmt "); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 44100, true); v.setUint32(28, 88200, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, n * 2, true);
    return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
  }

  return {
    /** 必須在使用者點擊時呼叫（瀏覽器規定） */
    start: function () {
      ensure();
      if (ctx.state !== "running") ctx.resume();
      if (silentEl) silentEl.play().catch(() => {});
      if (running) return;
      running = true;
      master.gain.setTargetAtTime(C.maxGain, ctx.currentTime, 0.1);
      bank.start();
    },
    pause: function () {
      if (!running) return;
      running = false; bank.stop();
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
      setTimeout(() => { if (!running && ctx) ctx.suspend(); }, 300);
    },
    /** 正在畫的這一筆：即時更新（first＝剛放下手指） */
    live: function (id, f, first, stroke) {
      if (!bank) return;
      // 畫的當下也跟著線的形狀變（每多 8 個點重算一次，避免太耗電）
      if (stroke && stroke.points.length > 1) {
        if (!stroke.shape || stroke.points.length - stroke.shapeN >= 8) { stroke.shape = DS.shapeOf(stroke.points); stroke.shapeN = stroke.points.length; }
        f = Object.assign({}, f, stroke.shape);
      }
      bank.set(id, f, { live: true, restart: first, level: 1 });
    },
    /** 這一筆畫完：用整筆平均值定下來 */
    finish: function (id, stroke) {
      if (!bank) return;
      bank.set(id, DS.strokeFeatures(stroke), { live: false, level: finishedLevel, muted: finishedLevel === 0 });
    },
    remove: (id) => bank && bank.remove(id),
    clear: () => bank && bank.clear(),
    /** 畫完的線要不要在手機上出聲（連上投影時，由投影播放，手機只播正在畫的那一筆） */
    setFinishedLevel: function (v) { finishedLevel = v; },
    period: (id) => (bank ? bank.periodSeconds(id) : 1),
    onFlash: function (fn) { onFlash = fn; }
  };
};
