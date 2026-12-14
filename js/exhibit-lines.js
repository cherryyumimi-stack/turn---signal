/* =========================================================
 * 展場畫面（exhibit-lines.js）
 * ---------------------------------------------------------
 * 每個觀眾＝一束橫越整個畫面、不斷流動的細線。
 *   音色（維持／改變）→ 顏色（藍、青、綠、萊姆、黃、橘、洋紅）
 *   音高（靠近／退開）→ 波紋的密度與高低位置（越高越密、越靠上）
 *   速度（掌控／放手）→ 流動速度
 *   每響一下 → 整束線亮起、張開一下，並有一道光從左往右掃過（像方向燈）
 * 加入時慢慢浮現；離開時慢慢消失。沒有出聲（等待輪替）的人，線比較暗、比較細。
 * ========================================================= */
window.TS = window.TS || {};

TS.LINE_CONFIG = {
  // 7 種音色各自的顏色（HSL 色相），順序同 SOUND_CONFIG.timbres
  hues: [212, 186, 150, 70, 50, 28, 318],
  strands: 14,         // 一束有幾條細線
  spread: 0.035,       // 一束線張開的寬度（畫面高度的比例）
  amp: 0.16,           // 波紋起伏的大小（畫面高度的比例）
  fadeIn: 2.5,         // 浮現秒數
  fadeOut: 3.5,        // 消失秒數
  waitingAlpha: 0.35   // 等待輪替時的亮度比例
};

TS.LineField = function (canvas) {
  const L = TS.LINE_CONFIG;
  const g = canvas.getContext("2d");
  const lines = new Map();
  let W = 0, H = 0, dpr = 1, t0 = performance.now();

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  }
  window.addEventListener("resize", resize);
  resize();

  /** 由聲音參數決定這條線的樣子 */
  function shape(p, seed) {
    const r = TS.personalRandom([seed]);
    const pitch = Math.log2(p.freq / 440);              // 約 -1.5 ～ +1.5
    return {
      hue: L.hues[p.timbreIndex] + (r() - 0.5) * 14,
      lane: 0.5 - Math.max(-1, Math.min(1, pitch / 1.6)) * 0.22 + (r() - 0.5) * 0.12,
      k: 1.4 + Math.max(0, pitch + 1.5) * 1.1,          // 一個畫面寬內有幾個波
      speed: p.bpm / 60 * 0.55,                         // 流動速度
      amp: L.amp * (0.65 + p.decayMul * 0.45),
      ph: r() * Math.PI * 2, ph2: r() * Math.PI * 2, drift: 0.04 + r() * 0.05,
      beat: 60 / p.bpm
    };
  }

  function draw() {
    const now = performance.now(), t = (now - t0) / 1000;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalCompositeOperation = "source-over";
    g.fillStyle = "rgba(5,5,5,0.55)";      // 留一點殘影，線條像在流動
    g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = "lighter";

    if (!lines.size) idle(t);

    const step = Math.max(6, W / 220);
    lines.forEach((ln, id) => {
      // 淡入淡出
      const age = (now - ln.born) / 1000;
      let a = Math.min(1, age / L.fadeIn);
      if (ln.gone) {
        a *= Math.max(0, 1 - (now - ln.gone) / 1000 / L.fadeOut);
        if (a <= 0) { lines.delete(id); return; }
      }
      // 換聲音時，形狀慢慢變過去
      const s = ln.s, tg = ln.target;
      ["hue", "lane", "k", "speed", "amp"].forEach((key) => { s[key] += (tg[key] - s[key]) * 0.02; });
      ln.audibleMix += ((ln.audible ? 1 : L.waitingAlpha) - ln.audibleMix) * 0.03;

      const pulse = Math.exp(-(now - ln.lastHit) / 1000 / (s.beat * 0.35 + 0.05));
      const sweep = (now - ln.lastHit) / 1000 / (s.beat * 0.9);  // 光從左往右掃，0→1
      const alpha = a * ln.audibleMix;
      const baseY = H * (s.lane + Math.sin(t * s.drift + s.ph) * 0.12);
      const amp = H * s.amp * (1 + pulse * 0.18) * (0.4 + 0.6 * a);
      const sp = H * L.spread * (1 + pulse * 1.2);
      const kx = s.k * Math.PI * 2 / W;
      const flow = t * s.speed;

      for (let i = 0; i < L.strands; i++) {
        const u = i / (L.strands - 1) - 0.5;              // -0.5 ～ 0.5
        const light = 52 + pulse * 22 + Math.abs(u) * -10;
        g.strokeStyle = "hsla(" + s.hue.toFixed(0) + ",95%," + light.toFixed(0) + "%," +
                        (alpha * (0.16 + pulse * 0.32) * (1 - Math.abs(u))).toFixed(3) + ")";
        g.lineWidth = (ln.audible ? 1.1 : 0.7) + pulse * 0.8;
        g.beginPath();
        for (let x = -step; x <= W + step; x += step) {
          const w = Math.sin(x * kx + flow + s.ph) * 0.62 + Math.sin(x * kx * 0.53 - flow * 0.7 + s.ph2 + u * 0.6) * 0.38;
          const flare = 0.4 + 0.6 * Math.abs(Math.sin(x * kx * 0.35 + flow * 0.3 + s.ph2));
          const y = baseY + amp * w + u * sp * flare * 2 + Math.sin(x * 0.01 + t * 0.9 + i) * 1.5;
          if (x < 0) g.moveTo(x, y); else g.lineTo(x, y);
        }
        g.stroke();
      }
      // 方向燈：一道光從左往右掃過
      if (sweep < 1 && ln.lastHitAudible) {
        const x = sweep * W;
        const w = Math.sin(x * kx + flow + s.ph) * 0.62 + Math.sin(x * kx * 0.53 - flow * 0.7 + s.ph2) * 0.38;
        const y = baseY + amp * w;
        const rad = H * 0.09;
        const grd = g.createRadialGradient(x, y, 0, x, y, rad);
        grd.addColorStop(0, "hsla(" + s.hue.toFixed(0) + ",100%,75%," + (0.35 * alpha * (1 - sweep)).toFixed(3) + ")");
        grd.addColorStop(1, "hsla(" + s.hue.toFixed(0) + ",100%,50%,0)");
        g.fillStyle = grd;
        g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
      }
    });
    requestAnimationFrame(draw);
  }

  // 沒有人時：幾條很淡的灰線慢慢流動
  function idle(t) {
    g.strokeStyle = "rgba(74,79,87,0.18)";
    g.lineWidth = 1;
    for (let i = 0; i < 9; i++) {
      g.beginPath();
      for (let x = 0; x <= W; x += 10) {
        const y = H * (0.5 + (i - 4) * 0.012) + Math.sin(x / W * 5 + t * 0.25 + i * 0.3) * H * 0.07;
        if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();
    }
  }

  requestAnimationFrame(draw);

  return {
    /** 新增或更新一條線 */
    set: function (id, params) {
      const target = shape(params, id);
      const ln = lines.get(id);
      if (ln && !ln.gone) { ln.target = target; ln.s.beat = target.beat; return; }
      lines.set(id, { s: Object.assign({}, target), target: target, born: performance.now(), lastHit: 0,
                      audible: true, audibleMix: 1, lastHitAudible: false, gone: 0 });
    },
    /** 這個人響了一下 */
    hit: function (id, info) {
      const ln = lines.get(id);
      if (!ln || ln.gone) return;
      ln.audible = info.audible;
      ln.lastHitAudible = info.audible;
      if (info.audible) ln.lastHit = performance.now();
      else ln.lastHit = performance.now() - 120;   // 等待中的人只微微閃一下
    },
    remove: function (id) { const ln = lines.get(id); if (ln && !ln.gone) ln.gone = performance.now(); },
    hueOf: function (id) { const ln = lines.get(id); return ln ? Math.round(ln.target.hue) : 70; },
    count: function () { let n = 0; lines.forEach((l) => { if (!l.gone) n++; }); return n; }
  };
};
