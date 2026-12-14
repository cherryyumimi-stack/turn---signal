/* =========================================================
 * 畫面流程（app.js）
 * 開始 → 畫畫（即時聲音）→ 放開後聲音繼續 → 清除
 * ========================================================= */
(function () {
  const $ = (id) => document.getElementById(id);
  const voice = DS.Voice();
  const ink = DS.Ink($("ink"), $("fx"));
  let started = false;

  const gesture = DS.Gesture($("fx"), {
    start: (f) => { voice.setLive(f); ink.drawTail(); $("hint").classList.add("gone"); },
    move: (f) => { voice.setLive(f); ink.drawTail(); },
    end: (f) => {
      voice.setLive(f);
      const s = ink.size();
      voice.setStrokes(gesture.strokes, s.w / s.h);
    }
  });
  ink.use(gesture.strokes);
  voice.onNote((n) => ink.ripple(n));

  // 瀏覽器規定：要點一下才能出聲
  $("start").addEventListener("click", () => {
    voice.start();
    started = true;
    $("intro").hidden = true;
  });

  $("clear").addEventListener("click", () => {
    gesture.clear();
    voice.clear();
    ink.clear();
    $("hint").classList.remove("gone");
  });

  // 離開（切到別的 App、鎖螢幕）就停；回來再繼續
  document.addEventListener("visibilitychange", () => {
    if (!started) return;
    if (document.hidden) voice.pause(); else voice.start();
  });
})();
