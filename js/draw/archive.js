/* =========================================================
 * 紀錄（archive.js）
 * ---------------------------------------------------------
 * 投影電腦把每一位觀眾畫完的每一筆線記下來，存在這台電腦的瀏覽器裡
 * （localStorage），關掉網頁、隔天再開都還在。
 *   - 下次開投影時，從「之前幾場」的線隨機挑幾筆回來（見 display.js 的 ghosts）。
 *   - 控制面板可以匯出成 .json 檔（整場的存檔，也可以搬到別台電腦再匯入）。
 * 只存線的座標、聲音特徵、顏色和時間，沒有任何觀眾的個人資料。
 * ========================================================= */
window.DS = window.DS || {};

DS.Archive = (function () {
  const KEY = "ds-archive-v1";
  const MAX = 1500;                         // 最多記幾筆（約 3 MB），超過就丟掉最舊的
  const session = Date.now().toString(36);  // 這一場的編號（每次打開投影頁算一場）
  let list = [];
  try { list = JSON.parse(localStorage.getItem(KEY) || "[]"); } catch (e) { list = []; }
  if (!Array.isArray(list)) list = [];

  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try { localStorage.setItem(KEY, JSON.stringify(list)); }
      catch (e) { list.splice(0, Math.ceil(list.length / 5)); try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e2) {} }
    }, 400);
  }
  function valid(r) { return r && typeof r.key === "string" && Array.isArray(r.pts) && r.pts.length && r.f && Array.isArray(r.rgb); }

  return {
    session: session,
    /** rec：{ key, pts, f, rgb }。同一個 key（同一支手機的同一筆）重送時只更新，不重複記 */
    add: function (rec) {
      const r = { key: rec.key, pts: rec.pts, f: rec.f, rgb: rec.rgb, t: Date.now(), session: session };
      // 投影頁重新整理時，手機會把線重送一次：同一個 key 就更新原本那筆，不算新的一筆
      const i = list.findIndex((x) => x.key === r.key);
      if (i >= 0) { r.t = list[i].t; r.session = list[i].session; list[i] = r; } else list.push(r);
      if (list.length > MAX) list.splice(0, list.length - MAX);
      save();
    },
    /** 之前幾場的線（不含這一場） */
    past: function () { return list.filter((r) => r.session !== session); },
    count: () => list.length,
    sessions: () => new Set(list.map((r) => r.session)).size,
    clear: function () { list = []; try { localStorage.removeItem(KEY); } catch (e) {} },
    /** 匯出：下載一個 .json 檔 */
    exportFile: function () {
      const d = new Date(), pad = (n) => String(n).padStart(2, "0");
      const name = "sound-paper-" + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + "-" + pad(d.getHours()) + pad(d.getMinutes()) + ".json";
      const blob = new Blob([JSON.stringify({ app: "sound-paper", version: 1, exported: d.toISOString(), strokes: list })], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    },
    /** 匯入：和現有的紀錄合併，回傳新增了幾筆 */
    importText: function (text) {
      const data = JSON.parse(text);
      const incoming = (Array.isArray(data) ? data : data.strokes || []).filter(valid);
      const seen = new Set(list.map((r) => r.session + "|" + r.key));
      let n = 0;
      incoming.forEach((r) => {
        const id = (r.session || "imported") + "|" + r.key;
        if (seen.has(id)) return;
        seen.add(id); n++;
        list.push({ key: r.key, pts: r.pts.slice(0, 400), f: r.f, rgb: r.rgb.slice(0, 3), t: +r.t || 0, session: String(r.session || "imported") });
      });
      list.sort((a, b) => a.t - b.t);
      if (list.length > MAX) list.splice(0, list.length - MAX);
      save();
      return n;
    }
  };
})();
