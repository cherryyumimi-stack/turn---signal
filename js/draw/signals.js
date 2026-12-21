/* =========================================================
 * 方向燈群（signals.js）
 * ---------------------------------------------------------
 * 每一筆線＝一盞方向燈，有自己固定的閃爍週期，一直規律地閃下去。
 * 很多盞一起閃時，就像路口很多台車同時打方向燈：
 * 各自規律，但彼此錯開、偶爾對齊，形成無法預先安排的節奏。
 *
 * 讓它好聽的三個規則：
 *   1. 共同格子：所有方向燈的週期都是 GRID（0.15 秒）的整數倍，
 *      所以彼此錯開時仍然有秩序（例如 4 拍對 5 拍），不會糊成一團。
 *   2. 五聲音階：每盞燈的音高都在五聲音階上，疊在一起不刺耳。
 *   3. 同時出聲上限：超過 maxVoices 盞時，只有最新的幾盞出聲，
 *      其他的照樣在畫面上閃，只是安靜。
 *
 * 手機頁（voice.js）和投影頁（display.js）共用這個檔案。
 * ========================================================= */
window.DS = window.DS || {};

DS.SIGNAL_CONFIG = {
  grid: 0.15,                     // 共同格子（秒）
  periods: [8, 7, 6, 5, 4, 3],    // 慢→快：一閃隔幾格（1.2、1.05、0.9、0.75、0.6、0.45 秒）
  baseHz: 130.81,                 // 最低音 C3（畫在最下面）
  octaves: 3,                     // 從下到上跨幾個八度
  scale: [0, 2, 4, 7, 9],         // 五聲音階
  maxVoices: 8,                   // 同時出聲的方向燈上限
  skipChance: 0.05,               // 偶爾漏閃一下
  neighborChance: 0.1,            // 偶爾換成鄰近的音
  humanize: 0.008,                // 每一閃的時間小偏移（秒）
  click: 0.5                      // 方向燈「喀」聲的音量（0＝只有音高）
};

/**
 * 筆的顏色：紅綠燈＋方向燈的色系（2026-12-18 從文具色換成這組）
 * 四個色系 × 三種深淺＝12 色，每支手機隨機分到一種，手機和投影上同色。
 * 色系只有四個，所以靠深淺拉開差異；投影上的線還會隨形狀、閃爍明暗變化。
 */
DS.PENS = [
  { name: "紅燈", rgb: [255, 52, 44] },
  { name: "深紅燈", rgb: [214, 28, 58] },
  { name: "淺紅燈", rgb: [255, 120, 104] },
  { name: "黃燈", rgb: [255, 196, 0] },
  { name: "琥珀燈", rgb: [255, 160, 20] },
  { name: "淺黃燈", rgb: [255, 228, 120] },
  { name: "綠燈", rgb: [0, 224, 140] },
  { name: "青綠燈", rgb: [30, 214, 210] },
  { name: "淺綠燈", rgb: [130, 245, 160] },
  { name: "方向燈", rgb: [255, 120, 0] },
  { name: "深方向燈", rgb: [236, 84, 12] },
  { name: "淺方向燈", rgb: [255, 170, 90] }
];
DS.penIndex = function () {
  // 同一支手機在同一次瀏覽中顏色固定
  let i = parseInt(sessionStorage.getItem("ds-pen"), 10);
  if (!(i >= 0 && i < DS.PENS.length)) { i = Math.floor(Math.random() * DS.PENS.length); sessionStorage.setItem("ds-pen", i); }
  return i;
};

/**
 * 線的「形狀」：抖動程度與面積（畫畫版、陀螺儀版、投影頁共用）
 *   rough：0＝很平滑（直線、圓弧都算平滑），1＝很抖（鋸齒、手抖、亂塗）
 *          做法：沿著線每隔一小段取一個點，看「轉彎的角度」本身變化得多劇烈。
 *          畫圓時每段都轉一樣的角度 → 變化小 → 平滑；鋸齒左右來回 → 變化大 → 抖。
 *   size ：0＝很小（只點一下），1＝畫滿大半個畫面（用整筆線外框的對角線長度）
 * pts：[{x, y}] 或 [[x, y]]，座標 0～1
 */
DS.SHAPE_CONFIG = {
  step: 0.008,        // 每隔多遠取一個點（畫面比例）
  roughFrom: 0.12,    // 轉角變化小於這個值都算平滑（弧度）
  roughFull: 1.0,     // 轉角變化到這個值就算最抖
  sizeFull: 0.85      // 外框對角線多長算「最大」
};
DS.shapeOf = function (pts) {
  const C = DS.SHAPE_CONFIG;
  const P = (pts || []).map((p) => (Array.isArray(p) ? { x: p[0], y: p[1] } : p));
  if (P.length < 2) return { rough: 0, size: 0 };
  let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
  P.forEach((p) => { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); });
  const size = Math.min(1, Math.hypot(x1 - x0, y1 - y0) / C.sizeFull);
  // 每隔 step 取一個點
  const R = [P[0]];
  for (let i = 1; i < P.length; i++) {
    const a = R[R.length - 1];
    if (Math.hypot(P[i].x - a.x, P[i].y - a.y) >= C.step) R.push(P[i]);
  }
  if (R.length < 4) return { rough: 0, size: size };
  const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
  let prevDir = null, prevTurn = null, sum = 0, n = 0;
  for (let i = 1; i < R.length; i++) {
    const dir = Math.atan2(R[i].y - R[i - 1].y, R[i].x - R[i - 1].x);
    if (prevDir !== null) {
      const turn = wrap(dir - prevDir);
      if (prevTurn !== null) { sum += Math.abs(turn - prevTurn); n++; }   // 這裡不繞回：鋸齒左右急轉時差值接近 2π，要算成很抖
      prevTurn = turn;
    }
    prevDir = dir;
  }
  const j = n ? sum / n : 0;
  return { rough: Math.min(1, Math.max(0, (j - C.roughFrom) / (C.roughFull - C.roughFrom))), size: size };
};

DS.SignalBank = function (ctx, dest, wet) {
  const C = DS.SIGNAL_CONFIG;
  const LOOKAHEAD = 0.15, TICK_MS = 25;
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  const signals = new Map();     // id → { period, deg, curve, phase, order, level }
  const pings = new Set();       // 下一格額外閃一下（舊的線「回應」新的線）
  let order = 0, running = false, timer = null, t0 = 0, nextStep = 0;
  let onTick = function () {};
  let onBeat = null;   // 規律的拍子（不含漏閃、偏移、回應），給繼電器用

  const noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.1), ctx.sampleRate);
  const nd = noiseBuf.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

  /* ---------- 線的特徵 → 方向燈的設定 ---------- */
  function periodOf(speed) {
    const p = C.periods;
    return p[Math.round(clamp01(speed) * (p.length - 1))];
  }
  function degreeOf(y) { return Math.round((1 - clamp01(y)) * C.scale.length * C.octaves); }
  function freqOf(deg) {
    const n = C.scale.length, oct = Math.floor(deg / n), i = ((deg % n) + n) % n;
    return C.baseHz * Math.pow(2, oct + C.scale[i] / 12);
  }

  /* ---------- 一閃的聲音：「喀」＋一個有音高的短音 ----------
   * c   ：音色（抖動程度）。0＝平滑：圓潤乾淨、音高很穩、尾音長（像敲玻璃杯、木琴）
   *                        1＝很抖：沙沙的顆粒、音高跟著搖晃（顫音）、短促、偏金屬
   * size：面積。0＝小：乾、短、近、小聲　1＝大：飽滿（多一層低八度）、尾音長、殘響多
   */
  function flash(t, f, c, gain, pan, size) {
    size = size == null ? 0.4 : size;
    const out = ctx.createGain(); out.gain.value = gain * (0.75 + 0.45 * size);
    // 左右聲道（陀螺儀版：方向燈在左邊就從左邊響）；畫畫版沒有 pan，維持置中
    if (pan != null && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)) * 0.8;
      out.connect(p); p.connect(dest);
    } else out.connect(dest);
    // 面積越大，送進殘響越多（像在大空間裡迴盪）
    if (wet) { const w = ctx.createGain(); w.gain.value = 0.05 + size * 0.9; out.connect(w); w.connect(wet); }

    // 1) 繼電器的「喀」：很短的帶通雜訊，讓它聽起來像方向燈（小的線，喀聲相對明顯）
    if (C.click > 0) {
      const n = ctx.createBufferSource(); n.buffer = noiseBuf;
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 2400 + c * 2500; bp.Q.value = 3;
      const g = ctx.createGain();
      g.gain.setValueAtTime(C.click * (0.75 - 0.35 * size), t); g.gain.setTargetAtTime(0, t, 0.006);
      n.connect(bp); bp.connect(g); g.connect(out);
      n.start(t); n.stop(t + 0.06);
    }

    // 2) 音高：FM 合成
    const ratio = c < 0.35 ? (c < 0.15 ? 1 : 2) : [3, 1.41, 3.53, 2.76][Math.min(3, Math.floor((c - 0.35) / 0.65 * 4))];
    const index = 0.15 + c * c * 6;
    const tau = (0.32 - c * 0.22) * (0.55 + size * 1.1);       // 尾音：平滑、大 → 長
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(0.3, t + 0.004 + size * 0.006);
    amp.gain.setTargetAtTime(0, t + 0.012, tau);
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 1200 + c * 6500 + size * 800;
    amp.connect(lp); lp.connect(out);
    const car = ctx.createOscillator(); car.frequency.value = f;
    const mod = ctx.createOscillator(); mod.frequency.value = f * ratio;
    const mg = ctx.createGain();
    mg.gain.setValueAtTime(f * index, t); mg.gain.setTargetAtTime(f * index * 0.15, t, tau * 0.5);
    mod.connect(mg); mg.connect(car.frequency); car.connect(amp);
    const end = t + tau * 7 + 0.02;
    const oscs = [car, mod];

    // 3) 抖的線：音高跟著搖晃（顫音），越抖越快、越深
    if (c > 0.15) {
      const lfo = ctx.createOscillator(); lfo.frequency.value = 5 + c * 9 + Math.random() * 2;
      const lg = ctx.createGain(); lg.gain.value = f * 0.045 * (c - 0.15);
      lfo.connect(lg); lg.connect(car.frequency); oscs.push(lfo);
    }
    // 4) 抖的線：沙沙的顆粒（一段忽大忽小的雜訊）
    if (c > 0.3) {
      const n = ctx.createBufferSource(); n.buffer = noiseBuf; n.loop = true;
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = Math.min(9000, f * 4); bp.Q.value = 1.2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.22 * (c - 0.3), t + 0.005);
      g.gain.setTargetAtTime(0, t + 0.01, tau * 0.8);
      const am = ctx.createOscillator(); am.type = "square"; am.frequency.value = 22 + c * 30;   // 顆粒感
      const amg = ctx.createGain(); amg.gain.value = 0.5;
      const grain = ctx.createGain(); grain.gain.value = 0.5;
      am.connect(amg); amg.connect(grain.gain);
      n.connect(bp); bp.connect(grain); grain.connect(g); g.connect(out);
      n.start(t); n.stop(end); am.start(t); am.stop(end);
    }
    // 5) 大的線：多一層低八度的圓潤聲音，聽起來比較飽滿
    if (size > 0.35) {
      const sub = ctx.createOscillator(); sub.type = "sine"; sub.frequency.value = f / 2;
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(0, t); sg.gain.linearRampToValueAtTime(0.22 * (size - 0.35), t + 0.012);
      sg.gain.setTargetAtTime(0, t + 0.02, tau * 1.3);
      sub.connect(sg); sg.connect(out); oscs.push(sub);
    }
    oscs.forEach((o) => { o.start(t); o.stop(end + tau * 2); });
  }

  /* ---------- 排程：每一格檢查哪些方向燈這一格要閃 ---------- */
  function audibleSet() {
    // 最新的 maxVoices 盞出聲；正在畫的那一盞（live）永遠出聲
    const list = [...signals.entries()].filter(([, s]) => !s.muted).sort((a, b) => b[1].order - a[1].order);
    const set = new Set();
    list.forEach(([id, s], i) => { if (s.live || i < C.maxVoices) set.add(id); });
    return set;
  }
  function tick() {
    const now = ctx.currentTime;
    if (t0 + nextStep * C.grid < now - 0.3) nextStep = Math.ceil((now - t0) / C.grid);   // 卡住太久就跳過，不補播
    while (t0 + nextStep * C.grid < now + LOOKAHEAD) {
      const step = nextStep++, tBase = t0 + step * C.grid;
      const on = audibleSet();
      const gain = 0.9 / Math.sqrt(Math.max(1, on.size));
      signals.forEach((s, id) => {
        const pinged = pings.delete(id);
        if (!pinged && ((step - s.phase) % s.period !== 0 || step < s.phase)) return;
        const skip = !pinged && !s.live && Math.random() < C.skipChance;
        const t = Math.max(now + 0.003, tBase + (Math.random() * 2 - 1) * C.humanize);
        const sounding = (on.has(id) || pinged) && !skip;
        if (sounding) {
          const deg = s.deg + (Math.random() < C.neighborChance ? (Math.random() < 0.5 ? -1 : 1) : 0);
          flash(t, freqOf(deg), s.tone, gain * s.level, s.pan, s.size);
        }
        const delay = Math.max(0, (t - now) * 1000);
        setTimeout(() => { if (running) onTick(id, { sounding: sounding, skip: skip, pinged: pinged }); }, delay);
        // 繼電器：只跟著每盞燈自己的固定週期，準時在格子上，不漏閃、不偏移、不多閃
        if (onBeat && !pinged) setTimeout(() => { if (running) onBeat(id); }, Math.max(0, (tBase - now) * 1000));
      });
    }
  }
  function currentStep() { return Math.ceil((ctx.currentTime + 0.01 - t0) / C.grid); }

  return {
    start: function () {
      if (running) return;
      running = true;
      t0 = ctx.currentTime + 0.05; nextStep = 0;
      timer = setInterval(tick, TICK_MS);
    },
    stop: function () { running = false; clearInterval(timer); },
    /**
     * 新增或更新一盞方向燈
     * f：{ y, speed, curve }（0～1），可加 rough、size（0～1）與 pan（-1 左～1 右）。startNow：從下一格就開始閃（新的一筆）
     */
    set: function (id, f, opts) {
      opts = opts || {};
      const old = signals.get(id);
      const s = {
        period: periodOf(f.speed), deg: degreeOf(f.y), curve: clamp01(f.curve),
        // 音色：有線的抖動程度（rough）就主要看它，沒有就用彎曲度（舊資料）
        tone: Number.isFinite(f.rough) ? clamp01(0.8 * f.rough + 0.2 * clamp01(f.curve)) : clamp01(f.curve),
        size: Number.isFinite(f.size) ? clamp01(f.size) : null,
        phase: old && !opts.restart ? old.phase : (running ? currentStep() : 0),
        order: old && !opts.restart ? old.order : ++order,
        level: opts.level == null ? (old ? old.level : 1) : opts.level,
        live: !!opts.live, muted: !!opts.muted,
        pan: Number.isFinite(f.pan) ? f.pan : null
      };
      signals.set(id, s);
    },
    remove: function (id) { signals.delete(id); },
    /** 這盞燈在下一格額外閃一下（不管它的週期、也不管同時出聲上限） */
    ping: function (id) { if (signals.has(id)) pings.add(id); },
    clear: function () { signals.clear(); },
    has: (id) => signals.has(id),
    size: () => signals.size,
    /** 每一閃時呼叫 fn(id, { sounding, skip }) */
    onTick: function (fn) { onTick = fn; },
    /** 每盞燈照固定週期的每一拍呼叫 fn(id)（沒有偶然性） */
    onBeat: function (fn) { onBeat = fn; },
    periodSeconds: (id) => { const s = signals.get(id); return s ? s.period * C.grid : 1; }
  };
};
