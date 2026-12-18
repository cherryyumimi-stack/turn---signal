/* =========================================================
 * 手勢（gesture.js）
 * ---------------------------------------------------------
 * 把手指在畫布上的移動，整理成三個「特徵」：
 *   y      ：垂直位置，0＝最上面、1＝最下面          → 音高
 *   speed  ：移動速度，0＝不動、1＝很快                → 節奏
 *   curve  ：軌跡的彎曲／轉折程度，0＝直線、1＝很亂   → 音色
 * 同時把每一筆存起來（座標用 0～1 的比例，換螢幕方向也不會變形），
 * 放開手指後，聲音會「讀」這些筆畫繼續演奏。
 * ========================================================= */
window.DS = window.DS || {};

DS.GESTURE_CONFIG = {
  speedFull: 2.2,     // 每秒移動「畫面短邊的 2.2 倍」就算最快（speed＝1）
  curveFull: 18,      // 每移動一個畫面短邊，累積轉了 18 弧度就算最亂（curve＝1）
  smoothSpeed: 0.08,  // 速度的平滑時間（秒），越大越穩、反應越慢
  smoothCurve: 0.18,  // 彎曲度的平滑時間（秒）
  minStep: 0.004,     // 移動小於這個距離（畫面短邊的比例）就不記錄，避免手抖的雜訊
  maxPoints: 6000     // 最多記住多少點，超過就丟掉最舊的筆畫
};

DS.Gesture = function (canvas, on) {
  const G = DS.GESTURE_CONFIG;
  const strokes = [];             // [{ points: [{x, y, speed, curve}] }]
  let pointerId = null, last = null, lastDir = null;
  let live = { x: 0.5, y: 0.5, speed: 0, curve: 0, touching: false };
  const clamp01 = (v) => Math.min(1, Math.max(0, v));

  function pos(e) {
    const r = canvas.getBoundingClientRect();
    return { px: e.clientX - r.left, py: e.clientY - r.top, w: r.width, h: r.height, t: e.timeStamp / 1000 };
  }

  function down(e) {
    if (pointerId !== null) return;          // 只追蹤一根手指
    pointerId = e.pointerId;
    canvas.setPointerCapture(e.pointerId);
    const p = pos(e);
    last = p; lastDir = null;
    live = { x: p.px / p.w, y: p.py / p.h, speed: 0, curve: live.curve * 0.5, touching: true };
    strokes.push({ points: [{ x: live.x, y: live.y, speed: 0, curve: live.curve, t: performance.now() }] });
    on.start(live);
    e.preventDefault();
  }

  function move(e) {
    if (e.pointerId !== pointerId) return;
    // 一次畫面更新之間，手機可能收到好幾個觸控點；全部拿來用，線才會順
    const list = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    (list.length ? list : [e]).forEach(step);
    on.move(live);
    e.preventDefault();
  }

  function step(e) {
    const p = pos(e), unit = Math.min(p.w, p.h);
    const dx = (p.px - last.px) / unit, dy = (p.py - last.py) / unit;
    const dist = Math.hypot(dx, dy);
    if (dist < G.minStep) return;
    const dt = Math.max(0.004, p.t - last.t);

    // 速度：距離 ÷ 時間，再做平滑
    const kS = 1 - Math.exp(-dt / G.smoothSpeed);
    live.speed += (clamp01(dist / dt / G.speedFull) - live.speed) * kS;

    // 彎曲度：方向改變了幾度（每單位距離），再做平滑
    const dir = Math.atan2(dy, dx);
    if (lastDir !== null) {
      let turn = Math.abs(dir - lastDir);
      if (turn > Math.PI) turn = 2 * Math.PI - turn;
      const kC = 1 - Math.exp(-dt / G.smoothCurve);
      live.curve += (clamp01(turn / dist / G.curveFull) - live.curve) * kC;
    }
    lastDir = dir;

    live.x = clamp01(p.px / p.w); live.y = clamp01(p.py / p.h);
    last = p;
    strokes[strokes.length - 1].points.push({ x: live.x, y: live.y, speed: live.speed, curve: live.curve, t: performance.now() });   // t：匯出影片時照原本的速度重畫
    trim();
  }

  function up(e) {
    if (e.pointerId !== pointerId) return;
    pointerId = null;
    live.touching = false;
    on.end(live, strokes[strokes.length - 1]);
  }

  function trim() {
    let n = strokes.reduce((s, k) => s + k.points.length, 0);
    while (n > G.maxPoints && strokes.length > 1) n -= strokes.shift().points.length;
  }

  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);

  return {
    strokes: strokes,
    live: () => live,
    clear: function () { strokes.length = 0; }
  };
};
