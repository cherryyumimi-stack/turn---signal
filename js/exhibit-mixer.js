/* =========================================================
 * 展場混音（exhibit-mixer.js）
 * ---------------------------------------------------------
 * 投影電腦一次播放所有觀眾的方向燈聲音。
 *
 * 1. 共同節拍格：每 CYCLE 秒是一個「循環」，所有人的第一下都落在循環開頭，
 *    每個人在一個循環裡平均響 N 下（N 由自己的 BPM 取最接近的整數）。
 *    所以每個人的速度不同，但每個循環都會在同一個點重新對齊，不會亂成一團。
 * 2. 同時發聲上限：最多 maxVoices 個人同時出聲；人更多時，輪流讓等最久的人出聲，
 *    剛加入的人優先，讓他很快聽到自己加入。畫面上所有人的線都在。
 * 3. 加入、離開、輪替都在循環開頭淡入淡出，聽起來是「多一層／少一層」，而不是突然斷掉。
 * ========================================================= */
window.TS = window.TS || {};

TS.EXHIBIT_CONFIG = {
  cycle: 4,            // 一個循環幾秒（4 秒＝60 BPM 的 4 拍，和現場節拍器對齊）
  hitsMin: 5,          // 一個循環最少響幾下（5 下＝75 BPM）
  hitsMax: 8,          // 一個循環最多響幾下（8 下＝120 BPM）
  maxVoices: 6,        // 同時出聲的人數上限
  rotateCycles: 3,     // 人數超過上限時，每幾個循環換一個人出聲
  fade: 1.2,           // 淡入／淡出秒數
  reverb: 0.22,        // 空間殘響的比例（0＝沒有）
  masterGain: 0.85     // 總音量上限（後面還有限幅器）
};

TS.ExhibitMixer = function () {
  const C = TS.EXHIBIT_CONFIG;
  const LOOKAHEAD = 0.25, TICK_MS = 30;
  let ctx = null, master = null, bus = null, voicesLib = null, noiseBuf = null;
  let running = false, timer = null, cycleStart = 0, cycleIndex = 0;
  let volume = 0.8;
  const voices = new Map();   // id → voice
  let onHit = function () {};

  /* ---------- 初始化 ---------- */
  function ensure() {
    if (ctx) return;
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -14; limiter.knee.value = 8; limiter.ratio.value = 10;
    limiter.attack.value = 0.002; limiter.release.value = 0.15;
    master = ctx.createGain(); master.gain.value = 0;
    master.connect(limiter); limiter.connect(ctx.destination);

    // bus：所有人的聲音先到這裡，再分成「乾聲」和「殘響」
    bus = ctx.createGain();
    bus.connect(master);
    const verb = ctx.createConvolver();
    verb.buffer = impulse(2.6);
    const send = ctx.createGain(); send.gain.value = C.reverb;
    bus.connect(send); send.connect(verb); verb.connect(master);

    noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.3), ctx.sampleRate);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    voicesLib = TS.makeVoices(ctx, noiseBuf);
  }
  // 人工殘響：衰減的立體聲雜訊
  function impulse(sec) {
    const n = Math.floor(ctx.sampleRate * sec), b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3);
    }
    return b;
  }

  /* ---------- 每個人的聲音 ---------- */
  function hitsFor(bpm) {
    return Math.min(C.hitsMax, Math.max(C.hitsMin, Math.round(bpm * C.cycle / 60)));
  }
  function makeVoice(id, params, pan) {
    const gain = ctx.createGain(); gain.gain.value = 0;
    let out = gain;
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner(); p.pan.value = pan;
      gain.connect(p); p.connect(bus);
    } else gain.connect(bus);
    return {
      id: id, params: params, pending: null, gain: gain, out: out,
      hits: hitsFor(params.bpm), audible: false, wantAudible: false,
      joinedAt: performance.now(), since: 0,   // since：開始出聲或開始等待的循環編號
      leaving: false, nextHit: Infinity, step: 0
    };
  }
  function levelFor(n) { return 0.75 / Math.sqrt(Math.max(1, n)); }

  /* ---------- 決定誰出聲（在每個循環開頭執行） ---------- */
  function chooseAudible() {
    const list = [...voices.values()].filter((v) => !v.leaving);
    const on = list.filter((v) => v.wantAudible);
    const off = list.filter((v) => !v.wantAudible);
    // 空位先補上：剛加入的人優先，再來是等最久的人
    off.sort((a, b) => (b.isNew - a.isNew) || (a.since - b.since));
    while (on.length < C.maxVoices && off.length) { const v = off.shift(); v.wantAudible = true; v.since = cycleIndex; on.push(v); }
    // 人太多：多出來的先靜音
    on.sort((a, b) => a.since - b.since);
    while (on.length > C.maxVoices) { const v = on.shift(); v.wantAudible = false; v.since = cycleIndex; off.push(v); }
    // 有人在等時：新加入的人立刻換進來；其他人每 rotateCycles 個循環輪一次
    if (off.length) {
      off.sort((a, b) => (b.isNew - a.isNew) || (a.since - b.since));
      const due = off[0].isNew || (cycleIndex % C.rotateCycles === 0);
      if (due && on.length) {
        on.sort((a, b) => a.since - b.since);
        const out = on[0], inn = off[0];
        out.wantAudible = false; out.since = cycleIndex;
        inn.wantAudible = true; inn.since = cycleIndex;
      }
    }
    list.forEach((v) => { v.isNew = false; });
  }

  /* ---------- 排程 ---------- */
  function startCycle(t) {
    cycleStart = t; cycleIndex++;
    chooseAudible();
    let audibleCount = 0;
    voices.forEach((v) => { if (v.wantAudible && !v.leaving) audibleCount++; });
    const lvl = levelFor(audibleCount);
    voices.forEach((v, id) => {
      if (v.pending) { v.params = v.pending; v.pending = null; v.hits = hitsFor(v.params.bpm); }
      const target = v.leaving || !v.wantAudible ? 0 : lvl;
      v.gain.gain.cancelScheduledValues(t);
      v.gain.gain.setValueAtTime(v.gain.gain.value, t);
      v.gain.gain.linearRampToValueAtTime(target, t + C.fade);
      v.audible = target > 0;
      v.step = 0; v.nextHit = t;
      if (v.leaving && v.leaveCycle !== undefined && cycleIndex > v.leaveCycle + 1) {
        try { v.gain.disconnect(); } catch (e) {}
        voices.delete(id);
      }
    });
  }
  function tick() {
    const horizon = ctx.currentTime + LOOKAHEAD;
    if (cycleStart + C.cycle < ctx.currentTime - 0.5) {
      // 電腦卡住太久：從現在重新開始一個循環，不補播
      startCycle(ctx.currentTime + 0.05);
    }
    while (cycleStart + C.cycle <= horizon) {
      scheduleUntil(cycleStart + C.cycle);
      startCycle(cycleStart + C.cycle);
    }
    scheduleUntil(horizon);
  }
  function scheduleUntil(limit) {
    voices.forEach((v) => {
      while (v.step < v.hits && v.nextHit < limit) {
        const t = Math.max(v.nextHit, ctx.currentTime + 0.003);
        // 靜音中的人仍照節拍「虛擬地」敲，畫面上的線仍會隨節拍閃，只是沒有聲音
        if (v.audible || v.gain.gain.value > 0.001) voicesLib[v.params.timbre](t, v.params, v.gain);
        const delay = Math.max(0, (t - ctx.currentTime) * 1000);
        const id = v.id, audible = v.audible, step = v.step;
        setTimeout(() => { if (running) onHit(id, { audible: audible, downbeat: step === 0 }); }, delay);
        v.step++;
        v.nextHit = cycleStart + v.step * C.cycle / v.hits;
      }
    });
  }

  /* ---------- 對外介面 ---------- */
  return {
    start: function () {
      ensure();
      if (ctx.state !== "running") ctx.resume();
      if (running) return;
      running = true;
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setTargetAtTime(volume * C.masterGain, ctx.currentTime, 0.1);
      startCycle(ctx.currentTime + 0.1);
      tick();
      timer = setInterval(tick, TICK_MS);
    },
    stop: function () {
      if (!running) return;
      running = false; clearInterval(timer);
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.1);
    },
    isRunning: () => running,
    setVolume: function (v) {
      volume = Math.min(1, Math.max(0, v));
      if (ctx && running) master.gain.setTargetAtTime(volume * C.masterGain, ctx.currentTime, 0.05);
    },
    /** 新增或更新一個人的聲音；pan：-1（左）～1（右） */
    set: function (id, params, pan) {
      ensure();
      const v = voices.get(id);
      if (!v || v.leaving) {
        const nv = makeVoice(id, params, pan || 0);
        nv.isNew = true; nv.since = cycleIndex;
        voices.set(id, nv);       // 從下一個循環開頭開始，淡入
      } else v.pending = params;  // 從下一個循環開頭換成新的聲音
    },
    /** 這個人離開：下一個循環開頭淡出，接著移除 */
    remove: function (id) {
      const v = voices.get(id);
      if (!v) return;
      v.leaving = true; v.leaveCycle = cycleIndex;
      if (!running) { voices.delete(id); }
    },
    isAudible: (id) => { const v = voices.get(id); return !!(v && v.audible); },
    /** 每響一下（包含靜音中的人）時呼叫 fn(id, {audible, downbeat}) */
    onHit: function (fn) { onHit = fn; },
    /** 目前循環的進度 0～1（畫面用） */
    phase: function () { return ctx ? ((ctx.currentTime - cycleStart) / C.cycle + 1) % 1 : 0; },
    stats: function () {
      let on = 0, all = 0;
      voices.forEach((v) => { if (!v.leaving) { all++; if (v.wantAudible) on++; } });
      return { audible: on, total: all };
    }
  };
};
