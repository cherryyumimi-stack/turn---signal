/* =========================================================
 * 帶走（keep.js）
 * ---------------------------------------------------------
 * 觀眾按「帶走」：
 *   1. 一張卡片圖：他畫的線、筆的顏色、日期，可以存進相簿。
 *   2. 一個重播連結（keep.html#…）：打開就能重播他的方向燈聲音。
 *      線條資料直接藏在連結的 # 後面，不經過任何伺服器，也不會過期。
 * 畫畫版（draw.html）和陀螺儀版（tilt.html）共用。
 * ========================================================= */
window.DS = window.DS || {};

DS.Keep = (function () {
  const MAX_STROKES = 16, MAX_PTS = 48;

  /* ---------- 編碼：筆畫 → 很短的文字（放在連結 # 後面） ----------
   * 格式（位元組）：版本 1｜筆色｜日期（自 2020-01-01 起第幾天，2 bytes）｜畫面寬高比×100｜
   *   每一筆：點數｜速度｜彎曲度｜旗標（陀螺儀筆＝1）｜每個點 x、y 各 1 byte */
  function encode(strokes, pen) {
    const list = strokes.filter((s) => s.points && s.points.length).slice(-MAX_STROKES);
    const bytes = [1, pen & 255];
    const day = Math.floor((Date.now() - Date.UTC(2020, 0, 1)) / 864e5);
    bytes.push(day >> 8 & 255, day & 255, Math.max(10, Math.min(255, Math.round(innerWidth / innerHeight * 100))));
    list.forEach((s) => {
      const f = DS.strokeFeatures(s), P = s.points, step = Math.max(1, Math.ceil(P.length / MAX_PTS));
      const pts = [];
      for (let i = 0; i < P.length; i += step) pts.push(P[i]);
      if ((P.length - 1) % step) pts.push(P[P.length - 1]);
      bytes.push(pts.length, Math.round(f.speed * 255), Math.round(f.curve * 255), s.stereo ? 1 : 0);
      pts.forEach((p) => bytes.push(Math.round(p.x * 255), Math.round(p.y * 255)));
    });
    let bin = "";
    bytes.forEach((b) => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function decode(str) {
    const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/"));
    const b = Array.from(bin, (c) => c.charCodeAt(0));
    if (b[0] !== 1) throw new Error("version");
    const pen = Math.min(DS.PENS.length - 1, b[1]);
    const date = new Date(Date.UTC(2020, 0, 1) + ((b[2] << 8) | b[3]) * 864e5);
    const aspect = b[4] / 100, strokes = [];
    let i = 5;
    while (i + 4 <= b.length && strokes.length < MAX_STROKES) {
      const n = b[i], speed = b[i + 1] / 255, curve = b[i + 2] / 255, stereo = b[i + 3] === 1;
      i += 4;
      const points = [];
      for (let k = 0; k < n && i + 1 < b.length; k++, i += 2) points.push({ x: b[i] / 255, y: b[i + 1] / 255, speed: speed, curve: curve });
      if (points.length) strokes.push({ id: "k" + strokes.length, points: points, stereo: stereo, done: true });
    }
    return { pen: pen, date: date, aspect: aspect, strokes: strokes };
  }
  function link(strokes, pen) { return new URL("keep.html", location.href).href.split("#")[0].split("?")[0] + "#" + encode(strokes, pen); }

  /* ---------- 卡片圖 ---------- */
  function card(strokes, pen, date, aspect) {
    aspect = aspect || innerWidth / innerHeight;   // 畫的時候螢幕的寬高比，用來還原線的形狀
    const W = 1080, H = 1350, c = document.createElement("canvas");
    c.width = W; c.height = H;
    const g = c.getContext("2d"), rgb = DS.PENS[pen].rgb.join(",");
    g.fillStyle = "#050505"; g.fillRect(0, 0, W, H);
    // 把所有筆畫縮放進中間的方框
    const all = strokes.flatMap((s) => s.points);
    let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
    all.forEach((p) => { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); });
    const box = { x: 90, y: 120, w: W - 180, h: H - 380 };
    const sw = Math.max(0.05, x1 - x0), sh = Math.max(0.05, y1 - y0);
    const k = Math.min(box.w / (sw * aspect), box.h / sh);
    const ox = box.x + (box.w - sw * aspect * k) / 2, oy = box.y + (box.h - sh * k) / 2;
    const X = (p) => ox + (p.x - x0) * aspect * k, Y = (p) => oy + (p.y - y0) * k;
    g.lineCap = "round"; g.lineJoin = "round";
    strokes.forEach((s) => {
      const P = s.points;
      [[`rgba(${rgb},0.16)`, 22], [`rgba(${rgb},0.95)`, 4]].forEach(([style, w]) => {
        g.strokeStyle = style; g.lineWidth = w;
        g.beginPath(); g.moveTo(X(P[0]), Y(P[0]));
        if (P.length === 1) g.lineTo(X(P[0]) + 0.5, Y(P[0]));
        for (let i = 1; i < P.length; i++) g.lineTo(X(P[i]), Y(P[i]));
        g.stroke();
      });
    });
    // 文字
    const d = date || new Date(), pad = (n) => String(n).padStart(2, "0");
    g.fillStyle = "#a3a8ad"; g.font = '28px "IBM Plex Mono", ui-monospace, monospace';
    g.fillText("SOUND PAPER", 90, H - 170);
    g.fillText(d.getFullYear() + "." + pad(d.getMonth() + 1) + "." + pad(d.getDate()), 90, H - 120);
    g.textAlign = "right";
    g.fillText(strokes.length + " SIGNALS", W - 90, H - 120);
    g.fillStyle = `rgb(${rgb})`; g.font = '34px "Noto Sans TC", "PingFang TC", sans-serif';
    g.fillText(DS.PENS[pen].name, W - 90, H - 170);
    return c;
  }

  /* ---------- 手機上的「帶走」畫面 ---------- */
  let sheet = null;
  function open(strokes) {
    const done = strokes.filter((s) => s.done && s.points.length);
    if (!done.length) return false;
    const pen = DS.penIndex(), url = link(done, pen), cv = card(done, pen);
    if (!sheet) {
      sheet = document.createElement("section");
      sheet.className = "keep"; sheet.hidden = true;
      sheet.innerHTML = '<p class="label">take it home</p><img alt="你畫的線">' +
        '<p class="note">長按圖片可以存進相簿</p>' +
        '<div class="keep-buttons"><button class="btn" type="button" data-k="save">存成圖片</button>' +
        '<button class="btn" type="button" data-k="link">重播連結</button></div>' +
        '<p class="note keep-msg" aria-live="polite"></p><button class="link" type="button" data-k="close">回去繼續畫</button>';
      document.body.appendChild(sheet);
    }
    const img = sheet.querySelector("img"), msg = sheet.querySelector(".keep-msg");
    img.src = cv.toDataURL("image/png");
    msg.textContent = "";
    const say = (t) => { msg.textContent = t; };
    sheet.onclick = (e) => {
      const k = e.target.getAttribute && e.target.getAttribute("data-k");
      if (k === "close") sheet.hidden = true;
      if (k === "save") {
        cv.toBlob((blob) => {
          const file = new File([blob], "sound-paper.png", { type: "image/png" });
          if (navigator.canShare && navigator.canShare({ files: [file] })) navigator.share({ files: [file] }).catch(() => {});
          else { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "sound-paper.png"; a.click(); }
        });
      }
      if (k === "link") {
        if (navigator.share) navigator.share({ title: "我的方向燈", url: url }).catch(() => {});
        else if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => say("連結已複製"), () => say(url));
        else say(url);
      }
    };
    sheet.dataset.url = url;
    sheet.hidden = false;
    return true;
  }

  return { encode: encode, decode: decode, link: link, card: card, open: open };
})();
