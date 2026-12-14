/* =========================================================
 * 聲音個體（voice.js）
 * ---------------------------------------------------------
 * 一位使用者＝一個聲音個體。不管畫了幾筆，都只有這一個聲音在演奏。
 *
 * 它由兩層組成：
 *   1. 脈衝：一下一下的短音，像會呼吸的方向燈。
 *      音高 ← 垂直位置（對齊五聲音階，任意組合都不刺耳）
 *      間隔 ← 移動速度（對齊一個共同的拍子，快＝密、慢＝疏）
 *      音色 ← 軌跡彎曲度（直線＝圓潤柔和，亂畫＝明亮、金屬、帶雜訊）
 *   2. 底音：一個很輕、持續的低音，跟著音高慢慢滑動，讓聲音有「身體」。
 *
 * 手指放開後，聲音沿著畫過的筆畫一點一點「讀」下去，繼續演奏，
 * 直到按「清除」。偶然性：偶爾跳過一拍、偶爾換到鄰近的音、偶爾跳到別的筆畫。
 * ========================================================= */
window.DS = window.DS || {};

DS.VOICE_CONFIG = {
  baseHz: 130.81,            // 最低音（畫在最下面）：C3
  octaves: 3,                // 從最下面到最上面跨幾個八度
  scale: [0, 2, 4, 7, 9],    // 五聲音階
  beat: 0.6,                 // 共同拍子（秒），100 BPM
  divisions: [2, 1, 1 / 2, 1 / 3, 1 / 4, 1 / 6], // 慢→快：一下之間隔幾拍
  skipChance: 0.12,          // 偶爾空一拍的機率
  neighborChance: 0.18,      // 偶爾換成鄰近音的機率
  leapChance: 0.05,          // 偶爾跳高八度的機率
  jumpChance: 0.04,          // 放開後，偶爾跳到另一個位置繼續讀的機率
  swing: 0.025,              // 每一下時間的隨機偏移（秒），亂畫時會更大
  sampleStep: 0.025,         // 放開後，每一下沿著筆畫前進多遠（畫面短邊的比例）
  padLevel: 0.06,            // 底音音量（0＝不要底音）
  reverb: 0.3,               // 空間感
  maxGain: 0.85
};

DS.Voice = function () {
  const C = DS.VOICE_CONFIG;
  const LOOKAHEAD = 0.15, TICK_MS = 25;
  let ctx, master, dry, noiseBuf, pad, silentEl;
  let running = false, timer = null, nextTime = 0;
  let live = null;                 // 手指正在畫時的即時特徵
  let score = [];                  // 放開後要讀的點（沿筆畫等距取樣）
  let cursor = 0;
  let onNote = function () {};
  const clamp01 = (v) => Math.min(1, Math.max(0, v));

  /* ---------- 建立聲音環境（第一次點擊時） ---------- */
  function ensure() {
    if (ctx) return;
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12; limiter.ratio.value = 8; limiter.attack.value = 0.002; limiter.release.value = 0.2;
    master = ctx.createGain(); master.gain.value = C.maxGain;
    master.connect(limiter); limiter.connect(ctx.destination);
    dry = ctx.createGain(); dry.connect(master);
    const verb = ctx.createConvolver(); verb.buffer = impulse(2.2);
    const send = ctx.createGain(); send.gain.value = C.reverb;
    dry.connect(send); send.connect(verb); verb.connect(master);

    noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.2), ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    pad = makePad();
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

  /* ---------- 底音：兩個略微走音的三角波，經過低通濾波 ---------- */
  function makePad() {
    const g = ctx.createGain(); g.gain.value = 0;
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 500; lp.Q.value = 0.7;
    lp.connect(g); g.connect(dry);
    const oscs = [0.997, 1.003].map((d) => {
      const o = ctx.createOscillator(); o.type = "triangle"; o.frequency.value = C.baseHz * d;
      o.connect(lp); o.start(); return { o: o, d: d };
    });
    return {
      glide: function (f, glideSec, curve) {
        const t = ctx.currentTime;
        oscs.forEach((x) => x.o.frequency.setTargetAtTime(f * x.d, t, glideSec));
        lp.frequency.setTargetAtTime(350 + curve * 1500, t, 0.3);
      },
      level: function (v, sec) { g.gain.setTargetAtTime(v, ctx.currentTime, sec || 0.5); }
    };
  }

  /* ---------- 特徵 → 音樂 ---------- */
  // 垂直位置 → 五聲音階上的第幾個音（上面＝高）
  function degreeOf(y) {
    return Math.round((1 - clamp01(y)) * (C.scale.length * C.octaves));
  }
  function freqOf(deg) {
    const n = C.scale.length, oct = Math.floor(deg / n), i = ((deg % n) + n) % n;
    return C.baseHz * Math.pow(2, oct + C.scale[i] / 12);
  }
  // 速度 → 下一下要隔多久（對齊共同拍子）
  function intervalOf(speed) {
    const d = C.divisions, i = Math.round(clamp01(speed) * (d.length - 1));
    return C.beat * d[i];
  }

  /* ---------- 一下短音：FM 合成，彎曲度決定音色 ---------- */
  function note(t, f, c, vel) {
    // 直線：比例 1、調變小 → 圓潤像木琴；越亂：比例變成不和諧、調變變大 → 明亮、金屬
    const ratio = [1, 2, 3, 1.41, 3.53][Math.min(4, Math.floor(c * 5))];
    const index = 0.4 + c * 5.5;
    const tau = 0.38 - c * 0.28;                       // 餘韻：直線長、亂畫短
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(0.32 * vel, t + 0.004 + (1 - c) * 0.01);
    amp.gain.setTargetAtTime(0, t + 0.015, tau);
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 1400 + c * 7000;
    amp.connect(lp); lp.connect(dry);

    const car = ctx.createOscillator(); car.frequency.value = f;
    const mod = ctx.createOscillator(); mod.frequency.value = f * ratio;
    const mg = ctx.createGain();
    mg.gain.setValueAtTime(f * index, t);
    mg.gain.setTargetAtTime(f * index * 0.15, t, tau * 0.5);
    mod.connect(mg); mg.connect(car.frequency); car.connect(amp);
    const end = t + tau * 7;
    car.start(t); mod.start(t); car.stop(end); mod.stop(end);

    // 很亂的時候，多一點「沙」的雜訊
    if (c > 0.55) {
      const n = ctx.createBufferSource(); n.buffer = noiseBuf;
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = Math.min(12000, f * 6); bp.Q.value = 1.5;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.25 * (c - 0.55) * vel, t); ng.gain.setTargetAtTime(0, t, 0.03);
      n.connect(bp); bp.connect(ng); ng.connect(dry);
      n.start(t); n.stop(t + 0.2);
    }
  }

  /* ---------- 這一下要用哪一組特徵 ---------- */
  function source() {
    if (live && live.touching) return { y: live.y, x: live.x, speed: live.speed, curve: live.curve, fromLive: true };
    if (!score.length) return null;
    // 放開後：沿著筆畫往下讀；偶爾跳到別的地方
    if (Math.random() < C.jumpChance) cursor = Math.floor(Math.random() * score.length);
    const p = score[cursor % score.length];
    cursor = (cursor + 1) % score.length;
    return p;
  }

  /* ---------- 排程：每 25 毫秒看一下，接下來 0.15 秒內要響的先排好 ---------- */
  function tick() {
    if (nextTime < ctx.currentTime - 0.3) nextTime = ctx.currentTime + 0.02;
    while (nextTime < ctx.currentTime + LOOKAHEAD) {
      const s = source();
      if (!s) { nextTime = ctx.currentTime + 0.05; pad.level(0, 0.8); return; }
      // 一直按著不動時，用比最慢再慢一點的速度
      const interval = intervalOf(s.speed);
      const t = Math.max(ctx.currentTime + 0.005, nextTime + (Math.random() * 2 - 1) * C.swing * (1 + s.curve * 2));
      if (Math.random() >= C.skipChance || s.fromLive && s.speed > 0.3) {
        let deg = degreeOf(s.y);
        const r = Math.random();
        if (r < C.neighborChance) deg += Math.random() < 0.5 ? -1 : 1;
        else if (r < C.neighborChance + C.leapChance) deg += C.scale.length;
        const f = freqOf(deg);
        const vel = 0.65 + Math.random() * 0.35;
        note(t, f, s.curve, vel);
        pad.glide(freqOf(Math.floor(deg / C.scale.length) * C.scale.length) / 2, s.fromLive ? 0.15 : 0.8, s.curve);
        pad.level(C.padLevel, 0.6);
        const delay = Math.max(0, (t - ctx.currentTime) * 1000);
        setTimeout(() => { if (running) onNote({ x: s.x, y: s.y, curve: s.curve, live: !!s.fromLive }); }, delay);
      }
      nextTime += interval;
    }
  }

  /* ---------- 把筆畫整理成「樂譜」：沿著筆畫每隔一小段取一點 ---------- */
  function buildScore(strokes, aspect) {
    const out = [];
    strokes.forEach((s) => {
      const pts = s.points;
      if (!pts.length) return;
      let acc = C.sampleStep;
      for (let i = 0; i < pts.length; i++) {
        if (i > 0) acc += Math.hypot((pts[i].x - pts[i - 1].x) * aspect, pts[i].y - pts[i - 1].y);
        if (acc >= C.sampleStep) { out.push(pts[i]); acc = 0; }
      }
    });
    return out;
  }

  return {
    /** 必須在使用者點擊時呼叫一次（瀏覽器規定） */
    start: function () {
      ensure();
      if (ctx.state !== "running") ctx.resume();
      if (silentEl) silentEl.play().catch(() => {});
      if (running) return;
      running = true;
      master.gain.setTargetAtTime(C.maxGain, ctx.currentTime, 0.1);
      nextTime = ctx.currentTime + 0.05;
      timer = setInterval(tick, TICK_MS);
    },
    /** 離開頁面時暫停 */
    pause: function () {
      if (!running) return;
      running = false; clearInterval(timer);
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
      setTimeout(() => { if (!running && ctx) ctx.suspend(); }, 300);
    },
    isRunning: () => running,
    /** 手指正在畫：即時特徵 */
    setLive: function (f) {
      const wasTouching = live && live.touching;
      live = f;
      // 一放下手指就立刻響第一下，不用等下一拍
      if (ctx && running && f.touching && !wasTouching) nextTime = ctx.currentTime + 0.01;
      if (pad && f.touching) pad.glide(freqOf(Math.floor(degreeOf(f.y) / C.scale.length) * C.scale.length) / 2, 0.15, f.curve);
    },
    /** 筆畫更新（每畫完一筆） */
    setStrokes: function (strokes, aspect) {
      score = buildScore(strokes, aspect || 1);
      cursor = Math.max(0, score.length - Math.round(0.3 / C.sampleStep)); // 從剛畫完那一筆的尾巴附近接著讀
    },
    /** 清除：聲音淡出 */
    clear: function () {
      score = []; cursor = 0; live = null;
      if (pad) pad.level(0, 0.3);
    },
    onNote: function (fn) { onNote = fn; }
  };
};
