/* =========================================================
 * 筆跡與光點（ink.js）
 * ---------------------------------------------------------
 * 兩層畫布：
 *   ink：筆跡本身。像在試寫紙上用筆：慢慢畫較粗，快速畫較細。
 *   fx ：每一筆是一盞方向燈，閃的時候整筆亮起來，再慢慢暗回去。
 * 筆跡用 0～1 的比例座標存，轉螢幕或改變大小時整張重畫。
 * ========================================================= */
window.DS = window.DS || {};

DS.Ink = function (inkCanvas, fxCanvas, penIdx) {
  const ink = inkCanvas.getContext("2d"), fx = fxCanvas.getContext("2d");
  const PEN = DS.PENS[penIdx == null ? DS.penIndex() : penIdx].rgb;   // 這支手機的筆的顏色（重播頁由連結指定）
  const LIME = PEN.join(",");
  let W = 0, H = 0, dpr = 1, strokesRef = [];
  const flashes = new Map();   // 線的 id → { t, len, sounding }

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
    ink.strokeStyle = "rgb(" + PEN.map((v) => Math.round(v * k)).join(",") + ")";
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

  function path(ctx, pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x * W, pts[0].y * H);
    if (pts.length === 1) ctx.lineTo(pts[0].x * W + 0.1, pts[0].y * H);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x * W, pts[i].y * H);
  }

  // 每一閃：整筆線亮起來，再慢慢暗回去，像方向燈
  function frame() {
    fx.clearRect(0, 0, W, H);
    const now = performance.now();
    fx.lineCap = "round"; fx.lineJoin = "round";
    flashes.forEach((f, id) => {
      const k = Math.max(0, 1 - (now - f.t) / 1000 / f.len);
      if (k <= 0) { flashes.delete(id); return; }
      const s = strokesRef.find((x) => x.id === id);
      if (!s || !s.points.length) { flashes.delete(id); return; }
      const a = f.sounding ? 1 : 0.35;
      path(fx, s.points);
      fx.strokeStyle = "rgba(" + LIME + "," + (0.22 * k * a).toFixed(3) + ")"; fx.lineWidth = 12; fx.stroke();
      fx.strokeStyle = "rgba(" + PEN.map((v) => Math.round(v + (255 - v) * 0.6)).join(",") + "," + (0.95 * k * a).toFixed(3) + ")"; fx.lineWidth = 2.2; fx.stroke();
    });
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
    /** 這一筆閃一下；len：亮多久（秒），約半個週期 */
    flash: function (id, len, sounding) { flashes.set(id, { t: performance.now(), len: len, sounding: sounding }); },
    clear: function () { flashes.clear(); redraw(); },
    size: () => ({ w: W, h: H })
  };
};
