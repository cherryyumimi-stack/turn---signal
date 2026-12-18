/* =========================================================
 * 陀螺儀筆（motion.js）
 * ---------------------------------------------------------
 * 手機的傾斜控制一支「筆」在畫面上移動，筆走過的地方留下線。
 * 跟畫畫版一樣，每一筆線＝一盞方向燈，只是筆不是手指，而是整支手機。
 *
 *   左右傾斜（gamma）→ 筆往左／右  → 方向燈在左邊或右邊（聲音也偏左／偏右）
 *   前後傾斜（beta） → 筆往上／下  → 音高（越上面越高）
 *   傾斜的快慢       → 筆的速度    → 閃爍快慢
 *   搖晃的強度       → 搖晃        → 音色（越搖越亮、越金屬），也讓閃爍變快
 *
 * 什麼時候算「一筆」（預設）：手指按住螢幕 → 下筆，放開 → 這一筆畫完。手指沒按時，光點照樣跟著傾斜移動，但不留線、不出聲。
 * 網址加 ?mode=auto：不用按，手機開始動 → 下筆；拿穩不動約 0.7 秒 → 畫完。
 * 按「開始」那一刻手機的角度＝正中間（之後可以按「置中」重新設定）。
 *
 * 輸出的筆畫格式和 gesture.js 一樣：{ points: [{ x, y, speed, curve }] }，
 * 所以 ink.js、voice.js、投影頁都可以直接共用。
 * ========================================================= */
window.DS = window.DS || {};

DS.TILT_CONFIG = {
  range: 28,          // 傾斜幾度就到畫面邊緣
  smoothPos: 0.09,    // 筆位置的平滑時間（秒），越大越穩、越慢
  speedFull: 1.6,     // 每秒移動「畫面的 1.6 倍」就算最快
  smoothSpeed: 0.12,
  shakeFull: 14,      // 加速度（m/s²，不含重力）多大算「搖到最大」
  shakeAttack: 0.05,  // 搖晃變大的反應時間（秒）
  shakeRelease: 0.6,  // 停止搖晃後，慢慢退回的時間（秒）
  moveOn: 0.07,       // 速度超過這個值＝開始一筆
  moveOff: 0.035,     // 速度低於這個值……
  stillTime: 0.7,     // ……持續這麼多秒＝這一筆畫完
  minStep: 0.003,     // 移動小於這個距離就不記錄
  maxPoints: 6000
};

DS.Tilt = function (on) {
  const T = DS.TILT_CONFIG;
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  const strokes = [];
  let raw = null, neutral = null, shakeRaw = 0, gravity = null;
  let pen = { x: 0.5, y: 0.5 }, target = { x: 0.5, y: 0.5 };
  let speed = 0, shake = 0, drawing = false, stillFor = 0, lastT = 0, last = null;
  let source = "none";            // "sensor"｜"pointer"
  let running = false, lastAngle = null;
  const auto = new URLSearchParams(location.search).get("mode") === "auto";
  let holding = false, holdId = null;

  /* ---------- 感測器 ---------- */
  function screenAngle() {
    const a = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
    return ((a % 360) + 360) % 360;
  }
  // 依螢幕方向，把 beta/gamma 換成「畫面上的左右、上下」
  function screenTilt(e) {
    const b = e.beta || 0, g = e.gamma || 0;
    switch (screenAngle()) {
      case 90: return { x: b, y: -g };
      case 270: return { x: -b, y: g };
      case 180: return { x: -g, y: -b };
      default: return { x: g, y: b };
    }
  }
  function onOrient(e) {
    if (e.beta == null && e.gamma == null) return;
    source = "sensor";
    const ang = screenAngle();
    if (ang !== lastAngle) { lastAngle = ang; neutral = null; }   // 轉了螢幕：重新置中
    raw = screenTilt(e);
    if (!neutral) neutral = { x: raw.x, y: raw.y };
  }
  function onMotion(e) {
    let a = e.acceleration;
    let m;
    if (a && a.x != null) m = Math.hypot(a.x, a.y, a.z);
    else if (e.accelerationIncludingGravity && e.accelerationIncludingGravity.x != null) {
      // 有些手機只給「含重力」的加速度：用低通濾波估計重力再扣掉
      const g = e.accelerationIncludingGravity;
      if (!gravity) gravity = { x: g.x, y: g.y, z: g.z };
      gravity.x += (g.x - gravity.x) * 0.1; gravity.y += (g.y - gravity.y) * 0.1; gravity.z += (g.z - gravity.z) * 0.1;
      m = Math.hypot(g.x - gravity.x, g.y - gravity.y, g.z - gravity.z);
    } else return;
    shakeRaw = Math.max(shakeRaw, clamp01(m / T.shakeFull));   // 取兩次畫面更新之間的最大值
  }

  /* ---------- 沒有陀螺儀（電腦）：用滑鼠或手指位置代替 ---------- */
  let pointerOk = false, lastPtr = null;
  function onDown(e) {
    if (auto || holdId !== null || (e.target.closest && e.target.closest("button, a"))) return;
    holdId = e.pointerId; holding = true;
    onPointer(e);
  }
  function onUp(e) { if (e.pointerId === holdId) { holdId = null; holding = false; } }
  function onPointer(e) {
    if (!pointerOk || source === "sensor") return;
    source = "pointer";
    const x = e.clientX / innerWidth, y = e.clientY / innerHeight;
    target = { x: clamp01(x), y: clamp01(y) };
    // 滑鼠很快地來回甩＝搖晃
    if (lastPtr) {
      const dt = Math.max(0.004, (e.timeStamp - lastPtr.t) / 1000);
      const v = Math.hypot(x - lastPtr.x, y - lastPtr.y) / dt;
      shakeRaw = Math.max(shakeRaw, clamp01((v - 2) / 6));
    }
    lastPtr = { x: x, y: y, t: e.timeStamp };
  }

  /* ---------- 每一格畫面：更新筆的位置、判斷下筆／收筆 ---------- */
  function frame(now) {
    if (!running) return;
    const t = now / 1000, dt = Math.min(0.1, lastT ? t - lastT : 0.016);
    lastT = t;
    if (source === "sensor" && raw && neutral) {
      target = { x: clamp01(0.5 + (raw.x - neutral.x) / (2 * T.range)),
                 y: clamp01(0.5 + (raw.y - neutral.y) / (2 * T.range)) };
    }
    // 搖晃：變大很快，變小很慢
    const kShake = 1 - Math.exp(-dt / (shakeRaw > shake ? T.shakeAttack : T.shakeRelease));
    shake += (shakeRaw - shake) * kShake;
    shakeRaw = 0;

    const kPos = 1 - Math.exp(-dt / T.smoothPos);
    const nx = pen.x + (target.x - pen.x) * kPos, ny = pen.y + (target.y - pen.y) * kPos;
    const dist = Math.hypot(nx - pen.x, ny - pen.y);
    pen = { x: nx, y: ny };
    const kS = 1 - Math.exp(-dt / T.smoothSpeed);
    speed += (clamp01(dist / dt / T.speedFull) - speed) * kS;

    const f = features();
    if (!drawing) {
      if (auto ? (speed > T.moveOn || shake > 0.35) : holding) {
        drawing = true; stillFor = 0; last = { x: pen.x, y: pen.y };
        strokes.push({ points: [point()], stereo: true });
        trim();
        on.start(f);
      }
    } else {
      if (Math.hypot(pen.x - last.x, pen.y - last.y) >= T.minStep || shake > 0.2) {
        strokes[strokes.length - 1].points.push(point());
        last = { x: pen.x, y: pen.y };
        trim();
      }
      on.move(f);
      if (auto) {
        stillFor = speed < T.moveOff && shake < 0.15 ? stillFor + dt : 0;
        if (stillFor > T.stillTime) end();
      } else if (!holding) end();
    }
    on.frame(pen, shake, drawing);
    requestAnimationFrame(frame);
  }
  function features() {
    // 搖晃會讓閃爍變快（取筆速和搖晃中較大的）
    return { x: pen.x, y: pen.y, speed: Math.max(speed, shake * 0.9), curve: shake, pan: (pen.x - 0.5) * 2 };
  }
  function point() {
    // 搖晃時，線也跟著抖
    const j = shake * 0.012;
    return { x: clamp01(pen.x + (Math.random() - 0.5) * j), y: clamp01(pen.y + (Math.random() - 0.5) * j),
             speed: Math.max(speed, shake * 0.9), curve: shake, t: performance.now() };
  }
  function end() {
    if (!drawing) return;
    drawing = false;
    on.end(features(), strokes[strokes.length - 1]);
  }
  function trim() {
    let n = strokes.reduce((s, k) => s + k.points.length, 0);
    while (n > T.maxPoints && strokes.length > 1) n -= strokes.shift().points.length;
  }

  return {
    strokes: strokes,
    /** 要在使用者點擊時呼叫：iPhone 需要詢問「動作與方向」權限 */
    requestPermission: function () {
      const asks = [];
      if (window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === "function") asks.push(DeviceOrientationEvent.requestPermission());
      if (window.DeviceMotionEvent && typeof DeviceMotionEvent.requestPermission === "function") asks.push(DeviceMotionEvent.requestPermission());
      return Promise.all(asks.map((p) => p.catch(() => "denied"))).then((r) => r.every((x) => x === "granted"));
    },
    start: function () {
      if (running) return;
      running = true; lastT = 0;
      window.addEventListener("deviceorientation", onOrient);
      window.addEventListener("devicemotion", onMotion);
      window.addEventListener("pointermove", onPointer);
      window.addEventListener("pointerdown", onDown);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
      requestAnimationFrame(frame);
    },
    stop: function () { running = false; holding = false; holdId = null; end(); },
    auto: auto,
    /** 現在的角度當作正中間 */
    recenter: function () { if (raw) neutral = { x: raw.x, y: raw.y }; },
    /** 沒有陀螺儀時，允許用滑鼠／手指位置代替 */
    allowPointer: function () { pointerOk = true; },
    source: () => source,
    clear: function () { strokes.length = 0; drawing = false; }
  };
};
