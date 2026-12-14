/* =========================================================
 * 筆跡與光點（ink.js）
 * ---------------------------------------------------------
 * 兩層畫布：
 *   ink：筆跡本身。像在試寫紙上用筆：慢慢畫較粗，快速畫較細。
 *   fx ：每響一下，在那個位置亮起一圈光並慢慢散開。
 * 筆跡用 0～1 的比例座標存，轉螢幕或改變大小時整張重畫。
 * ========================================================= */
window.DS = window.DS || {};

DS.Ink = function (inkCanvas, fxCanvas) {
  const ink = inkCanvas.getContext("2d"), fx = fxCanvas.getContext("2d");
  const LIME = "217,244,0";
  let W = 0, H = 0, dpr = 1, strokesRef = [];
  const ripples = [];

  function resize() {
    dpr = Math.min(3, window.devicePixelRatio || 1);
    W = inkCanvas.clientWidth; H = inkCanvas.clientHeight;
    [inkCanvas, fxCanvas].forEach((c) => { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); });
    ink.setTransform(dpr, 0, 0, dpr, 0, 0); fx.setTransform(dpr, 0, 0, dpr, 0, 0);
    redraw();
  }

  function widthOf(speed) { return 3.4 - speed * 2.3; }

  function segment(a, b) {
    // 用不透明的顏色（半透明的短線段在接點會重疊出一顆顆的點）；越亂越亮
    const k = 0.62 + b.curve * 0.38;
    ink.strokeStyle = "rgb(" + Math.round(217 * k) + "," + Math.round(244 * k) + ",0)";
    ink.lineWidth = widthOf(b.speed);
    ink.lineCap = "round";
    ink.beginPath();
    ink.moveTo(a.x * W, a.y * H);
    ink.lineTo(b.x * W, b.y * H);
    ink.stroke();
  }
  function dot(p) {
    ink.fillStyle = "rgba(" + LIME + ",0.7)";
    ink.beginPath(); ink.arc(p.x * W, p.y * H, 1.8, 0, Math.PI * 2); ink.fill();
  }

  function redraw() {
    ink.clearRect(0, 0, W, H);
    strokesRef.forEach((s) => {
      if (s.points.length === 1) dot(s.points[0]);
      for (let i = 1; i < s.points.length; i++) segment(s.points[i - 1], s.points[i]);
    });
  }

  function frame() {
    fx.clearRect(0, 0, W, H);
    const now = performance.now();
    for (let i = ripples.length - 1; i >= 0; i--) {
      const r = ripples[i], age = (now - r.t) / 1000, life = 0.9;
      if (age > life) { ripples.splice(i, 1); continue; }
      const k = age / life;
      const x = r.x * W, y = r.y * H;
      // 中心亮點
      const g = fx.createRadialGradient(x, y, 0, x, y, 26);
      g.addColorStop(0, "rgba(255,255,255," + (0.9 * (1 - k)).toFixed(3) + ")");
      g.addColorStop(0.35, "rgba(" + LIME + "," + (0.5 * (1 - k)).toFixed(3) + ")");
      g.addColorStop(1, "rgba(" + LIME + ",0)");
      fx.fillStyle = g; fx.fillRect(x - 26, y - 26, 52, 52);
      // 散開的圓圈；亂畫時圈比較抖
      fx.strokeStyle = "rgba(" + LIME + "," + (0.6 * (1 - k)).toFixed(3) + ")";
      fx.lineWidth = 1;
      fx.beginPath();
      const rad = 6 + k * (40 + r.curve * 30);
      for (let a = 0; a <= 40; a++) {
        const th = a / 40 * Math.PI * 2;
        const wob = 1 + r.curve * 0.18 * Math.sin(th * 7 + r.seed);
        const px = x + Math.cos(th) * rad * wob, py = y + Math.sin(th) * rad * wob;
        if (a === 0) fx.moveTo(px, py); else fx.lineTo(px, py);
      }
      fx.stroke();
    }
    requestAnimationFrame(frame);
  }

  window.addEventListener("resize", resize);
  resize();
  requestAnimationFrame(frame);

  return {
    /** 要畫的筆畫（與 gesture.js 共用同一份資料） */
    use: function (strokes) { strokesRef = strokes; redraw(); },
    /** 手指移動時，只補畫最後一筆新增的部分 */
    drawTail: function () {
      const s = strokesRef[strokesRef.length - 1];
      if (!s) return;
      const from = s.drawn || 0;
      if (s.points.length === 1 && from === 0) dot(s.points[0]);
      for (let i = Math.max(1, from); i < s.points.length; i++) segment(s.points[i - 1], s.points[i]);
      s.drawn = s.points.length;
    },
    ripple: function (n) { ripples.push({ x: n.x, y: n.y, curve: n.curve, t: performance.now(), seed: Math.random() * 6 }); },
    clear: function () { ripples.length = 0; redraw(); },
    size: () => ({ w: W, h: H })
  };
};
