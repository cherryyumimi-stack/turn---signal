/* =========================================================
 * 展場連線（exhibit-link.js）
 * ---------------------------------------------------------
 * 投影電腦（host）和觀眾手機（guest）之間的即時連線。
 *
 * 兩種模式：
 *   "peer"  ：用 PeerJS（WebRTC）。手機直接連到投影電腦，
 *             只靠 PeerJS 免費的公開伺服器「牽線」，不需要申請帳號。
 *   "local" ：同一台電腦、同一個瀏覽器的分頁互相傳訊（BroadcastChannel），
 *             只用來在一台電腦上測試，不需要網路。
 *
 * 訊息格式（JSON 物件）：
 *   手機 → 投影：{ type: "hello" | "update", id, scores, answers }
 *                { type: "ping", id }   每 3 秒一次，證明還在
 *                { type: "bye", id }    按「離開」或關閉頁面
 *   投影 → 手機：{ type: "welcome", hue }、{ type: "pulse", audible }
 * ========================================================= */
window.TS = window.TS || {};

TS.Link = (function () {
  const PREFIX = "turnsignal-exhibit-";

  /** 由網址取得房間名稱與模式：?room=xxx&local=1 */
  function fromUrl() {
    const q = new URLSearchParams(location.search);
    const room = (q.get("room") || "main").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || "main";
    return { room: room, mode: q.get("local") === "1" ? "local" : "peer" };
  }

  /** PeerJS 設定。預設用 PeerJS 免費的公開伺服器；
   *  網址加上 ?peerhost=主機:埠 可以改用自己架的伺服器（測試或備援用） */
  function peerOptions() {
    const ph = new URLSearchParams(location.search).get("peerhost");
    if (!ph) return { debug: 1 };
    const [host, port] = ph.split(":");
    return { debug: 1, host: host, port: +(port || 443), path: "/", secure: location.protocol === "https:" };
  }

  /* ---------------- 投影端 ---------------- */
  function host(room, mode, h) {
    if (mode === "local") return localHost(room, h);
    const conns = {};           // 訪客 id → PeerJS 連線
    let peer = null, retry = null;

    function open() {
      h.onStatus("connecting");
      peer = new Peer(PREFIX + room, peerOptions());
      peer.on("open", () => h.onStatus("ready"));
      peer.on("connection", (conn) => {
        let id = null;
        conn.on("data", (msg) => {
          if (!msg || typeof msg !== "object") return;
          if (!id && msg.id) { id = String(msg.id); conns[id] = conn; }
          if (id) h.onMessage(id, msg);
        });
        conn.on("close", () => { if (id && conns[id] === conn) { delete conns[id]; h.onClose(id); } });
        conn.on("error", () => {});
      });
      peer.on("disconnected", () => {
        // 和「牽線伺服器」斷線：已連上的手機不受影響，但新的人連不進來，所以重新連
        h.onStatus("reconnecting");
        setTimeout(() => { if (peer && !peer.destroyed) peer.reconnect(); }, 2000);
      });
      peer.on("error", (err) => {
        if (err.type === "unavailable-id") {
          // 同一個房間名稱還被上一次開的投影頁佔著（例如剛重新整理），等一下再試
          h.onStatus("busy");
          peer.destroy();
          clearTimeout(retry); retry = setTimeout(open, 5000);
        } else if (err.type === "network" || err.type === "server-error" || err.type === "socket-error") {
          h.onStatus("offline");
          peer.destroy();
          clearTimeout(retry); retry = setTimeout(open, 5000);
        }
      });
    }
    open();
    window.addEventListener("beforeunload", () => { if (peer) peer.destroy(); });

    return {
      send: function (id, msg) {
        const c = conns[id];
        if (c && c.open) { try { c.send(msg); } catch (e) {} }
      },
      drop: function (id) {
        const c = conns[id];
        delete conns[id];
        if (c) try { c.close(); } catch (e) {}
      }
    };
  }

  function localHost(room, h) {
    const ch = new BroadcastChannel(PREFIX + room);
    ch.onmessage = (e) => { const m = e.data; if (m && m.to === "host" && m.id) h.onMessage(String(m.id), m); };
    setTimeout(() => h.onStatus("ready"), 0);
    return {
      send: function (id, msg) { ch.postMessage(Object.assign({ to: id }, msg)); },
      drop: function () {}
    };
  }

  /* ---------------- 手機端 ---------------- */
  function guest(room, mode, h) {
    if (mode === "local") return localGuest(room, h);
    let peer = null, conn = null, closed = false, retry = null;

    function connect() {
      if (closed) return;
      h.onStatus("connecting");
      if (!peer || peer.destroyed) {
        peer = new Peer(peerOptions());
        peer.on("open", dial);
        peer.on("error", (err) => {
          if (closed) return;
          // peer-unavailable：投影頁還沒開或正在重新整理
          h.onStatus(err.type === "peer-unavailable" ? "no-display" : "offline");
          clearTimeout(retry); retry = setTimeout(err.type === "peer-unavailable" ? dial : reset, 4000);
        });
        peer.on("disconnected", () => { if (!closed) setTimeout(() => peer && !peer.destroyed && peer.reconnect(), 2000); });
      } else dial();
    }
    function reset() { if (peer) peer.destroy(); peer = null; connect(); }
    function dial() {
      if (closed || !peer || peer.destroyed) return;
      conn = peer.connect(PREFIX + room, { reliable: true, serialization: "json" });
      conn.on("open", () => { h.onStatus("open"); h.onOpen(); });
      conn.on("data", (msg) => h.onMessage(msg));
      conn.on("close", () => {
        if (closed) return;
        h.onStatus("lost");
        clearTimeout(retry); retry = setTimeout(dial, 3000);
      });
    }
    connect();

    return {
      send: function (msg) { if (conn && conn.open) { try { conn.send(msg); } catch (e) {} } },
      close: function () {
        closed = true; clearTimeout(retry);
        if (conn) try { conn.close(); } catch (e) {}
        if (peer) setTimeout(() => peer.destroy(), 300);
      },
      reopen: function () { closed = false; connect(); }
    };
  }

  function localGuest(room, h) {
    const ch = new BroadcastChannel(PREFIX + room);
    let myId = null, closed = false;
    ch.onmessage = (e) => { const m = e.data; if (!closed && m && m.to === myId) h.onMessage(m); };
    function open() { h.onStatus("open"); h.onOpen(); }
    setTimeout(open, 0);
    return {
      send: function (msg) { if (closed) return; myId = msg.id; ch.postMessage(Object.assign({ to: "host" }, msg)); },
      close: function () { closed = true; },
      reopen: function () { closed = false; setTimeout(open, 0); }
    };
  }

  return { fromUrl: fromUrl, host: host, guest: guest };
})();
