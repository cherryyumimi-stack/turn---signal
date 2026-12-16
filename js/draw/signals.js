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
 * 文具色：每支手機隨機分到一種，像在文具店試寫不同的筆。
 * 因為投影是黑底，顏色都比真的墨水亮一點；黑色原子筆改成鉛筆灰。
 */
DS.PENS = [
  { name: "藍色原子筆", rgb: [56, 110, 255] },
  { name: "紅色原子筆", rgb: [238, 64, 58] },
  { name: "綠色原子筆", rgb: [44, 178, 96] },
  { name: "紫色中性筆", rgb: [150, 96, 230] },
  { name: "粉紅中性筆", rgb: [245, 110, 170] },
  { name: "天藍中性筆", rgb: [70, 190, 240] },
  { name: "螢光黃", rgb: [236, 246, 60] },
  { name: "螢光橘", rgb: [255, 150, 50] },
  { name: "螢光綠", rgb: [150, 245, 90] },
  { name: "咖啡色", rgb: [176, 122, 70] },
  { name: "鉛筆灰", rgb: [185, 185, 190] }
];
DS.penIndex = function () {
  // 同一支手機在同一次瀏覽中顏色固定
  let i = parseInt(sessionStorage.getItem("ds-pen"), 10);
  if (!(i >= 0 && i < DS.PENS.length)) { i = Math.floor(Math.random() * DS.PENS.length); sessionStorage.setItem("ds-pen", i); }
  return i;
};

DS.SignalBank = function (ctx, dest) {
  const C = DS.SIGNAL_CONFIG;
  const LOOKAHEAD = 0.15, TICK_MS = 25;
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  const signals = new Map();     // id → { period, deg, curve, phase, order, level }
  let order = 0, running = false, timer = null, t0 = 0, nextStep = 0;
  let onTick = function () {};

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

  /* ---------- 一閃的聲音：「喀」＋一個有音高的短音 ---------- */
  function flash(t, f, c, gain, pan) {
    const out = ctx.createGain(); out.gain.value = gain;
    // 左右聲道（陀螺儀版：方向燈在左邊就從左邊響）；畫畫版沒有 pan，維持置中
    if (pan != null && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)) * 0.8;
      out.connect(p); p.connect(dest);
    } else out.connect(dest);

    // 1) 繼電器的「喀」：很短的帶通雜訊，讓它聽起來像方向燈
    if (C.click > 0) {
      const n = ctx.createBufferSource(); n.buffer = noiseBuf;
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 2400 + c * 2500; bp.Q.value = 3;
      const g = ctx.createGain();
      g.gain.setValueAtTime(C.click * 0.6, t); g.gain.setTargetAtTime(0, t, 0.006);
      n.connect(bp); bp.connect(g); g.connect(out);
      n.start(t); n.stop(t + 0.06);
    }

    // 2) 音高：FM 合成。直線＝圓潤（像木琴），越彎越亂＝越亮、越金屬、越短
    const ratio = [1, 2, 3, 1.41, 3.53][Math.min(4, Math.floor(c * 5))];
    const index = 0.4 + c * 5;
    const tau = 0.22 - c * 0.15;
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(0.3, t + 0.004);
    amp.gain.setTargetAtTime(0, t + 0.012, tau);
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 1400 + c * 6500;
    amp.connect(lp); lp.connect(out);
    const car = ctx.createOscillator(); car.frequency.value = f;
    const mod = ctx.createOscillator(); mod.frequency.value = f * ratio;
    const mg = ctx.createGain();
    mg.gain.setValueAtTime(f * index, t); mg.gain.setTargetAtTime(f * index * 0.15, t, tau * 0.5);
    mod.connect(mg); mg.connect(car.frequency); car.connect(amp);
    const end = t + tau * 7 + 0.02;
    car.start(t); mod.start(t); car.stop(end); mod.stop(end);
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
        if ((step - s.phase) % s.period !== 0 || step < s.phase) return;
        const skip = !s.live && Math.random() < C.skipChance;
        const t = Math.max(now + 0.003, tBase + (Math.random() * 2 - 1) * C.humanize);
        const sounding = on.has(id) && !skip;
        if (sounding) {
          const deg = s.deg + (Math.random() < C.neighborChance ? (Math.random() < 0.5 ? -1 : 1) : 0);
          flash(t, freqOf(deg), s.curve, gain * s.level, s.pan);
        }
        const delay = Math.max(0, (t - now) * 1000);
        setTimeout(() => { if (running) onTick(id, { sounding: sounding, skip: skip }); }, delay);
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
     * f：{ y, speed, curve }（0～1），可加 pan（-1 左～1 右）。startNow：從下一格就開始閃（新的一筆）
     */
    set: function (id, f, opts) {
      opts = opts || {};
      const old = signals.get(id);
      const s = {
        period: periodOf(f.speed), deg: degreeOf(f.y), curve: clamp01(f.curve),
        phase: old && !opts.restart ? old.phase : (running ? currentStep() : 0),
        order: old && !opts.restart ? old.order : ++order,
        level: opts.level == null ? (old ? old.level : 1) : opts.level,
        live: !!opts.live, muted: !!opts.muted,
        pan: Number.isFinite(f.pan) ? f.pan : null
      };
      signals.set(id, s);
    },
    remove: function (id) { signals.delete(id); },
    clear: function () { signals.clear(); },
    has: (id) => signals.has(id),
    size: () => signals.size,
    /** 每一閃時呼叫 fn(id, { sounding, skip }) */
    onTick: function (fn) { onTick = fn; },
    periodSeconds: (id) => { const s = signals.get(id); return s ? s.period * C.grid : 1; }
  };
};
