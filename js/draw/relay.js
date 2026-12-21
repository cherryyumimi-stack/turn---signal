/* =========================================================
 * 真實方向燈：投影頁 → Arduino 繼電器（relay.js）
 * ---------------------------------------------------------
 * 投影上的線每閃一下，就讓 Arduino 上的繼電器「喀」一下（吸合），
 * 過半個週期再「噠」一下（放開），跟真的車子方向燈一樣。
 *
 * 連線方式：投影電腦用 USB 接 Arduino，投影頁用 Chrome／Edge 開，
 * 在控制面板按「連接 Arduino」，選 Arduino 的連接埠（Web Serial）。
 *
 * 規則（控制面板可切換）：
 *   newest：最新的 2 條線各控制一顆繼電器（第 1 路＝最新、第 2 路＝第二新）
 *   mixed ：所有線混在一起，任何一條閃就喀一下（2 路輪流用）
 *
 * 傳給 Arduino 的指令（一個字元）：
 *   A／a＝第 1 路吸合／放開　B／b＝第 2 路吸合／放開
 * Arduino 程式在 arduino/turn-signal-relay/turn-signal-relay.ino
 * ========================================================= */
window.DS = window.DS || {};

DS.Relay = (function () {
  const RELAY = {
    channels: 2,
    baud: 115200,
    holdRatio: 0.5,   // 吸合多久：週期的幾成（0.5＝亮一半、暗一半）
    minHold: 0.08,    // 最短吸合時間（秒），太短繼電器來不及動
    maxHold: 0.6,     // 最長吸合時間（秒）
    minGap: 0.12,     // 同一路兩次吸合之間至少隔幾秒（機械繼電器不能切太快）
    mixedHold: 0.12   // 混在一起模式：每次吸合多久（短一點，密集時才聽得出一下一下）
  };
  const ON = ["A", "B"], OFF = ["a", "b"];

  let port = null, writer = null, mode = "newest", status = "未連接";
  const offTimer = [null, null], lastOn = [0, 0], isOn = [false, false];
  let rr = 0;   // mixed 模式輪流用哪一路
  const listeners = [];

  const supported = () => "serial" in navigator;
  function setStatus(s) { status = s; listeners.forEach((fn) => fn(s)); }

  function send(ch) {
    if (!writer) return;
    writer.write(new TextEncoder().encode(ch)).catch(() => disconnect("連線中斷"));
  }

  async function connect() {
    if (!supported()) { setStatus("這個瀏覽器不支援，請用電腦版 Chrome 或 Edge"); return; }
    try {
      port = await navigator.serial.requestPort();
      await port.open({ baudRate: RELAY.baud });
      writer = port.writable.getWriter();
      setStatus("已連接");
      // Arduino 接上後會自己重新開機，等它醒來再測試喀一下
      setTimeout(() => test(), 1800);
    } catch (e) {
      port = null; writer = null;
      setStatus(e && e.name === "NotFoundError" ? "未連接" : "連不上：可能被 Arduino IDE 的序列埠監控窗占用了");
    }
  }

  async function disconnect(msg) {
    allOff();
    const p = port, w = writer;
    port = null; writer = null;
    try { if (w) { await w.ready; w.releaseLock(); } if (p) await p.close(); } catch (e) { /* 已經斷了 */ }
    setStatus(msg || "未連接");
  }

  // 吸合一下，過 holdSec 秒放開。這一路還吸著、或剛放開沒多久，就不動（回傳 false）：
  // 已經吸著的繼電器再收到「吸合」不會發出聲音，所以要等它放開才能再喀一次
  function pulse(ch, holdSec) {
    const now = performance.now() / 1000;
    if (isOn[ch] || now - lastOn[ch] < RELAY.minGap) return false;
    lastOn[ch] = now; isOn[ch] = true;
    send(ON[ch]);
    const hold = Math.min(RELAY.maxHold, Math.max(RELAY.minHold, holdSec));
    offTimer[ch] = setTimeout(() => { isOn[ch] = false; send(OFF[ch]); }, hold * 1000);
    return true;
  }

  function allOff() {
    for (let ch = 0; ch < RELAY.channels; ch++) { clearTimeout(offTimer[ch]); isOn[ch] = false; send(OFF[ch]); }
  }

  /**
   * 每一閃時由投影頁呼叫
   * key：哪一條線　periodSec：它的週期（秒）　rank：它在「最新的線」裡排第幾（0＝最新）
   */
  function tick(key, periodSec, rank) {
    if (!writer || rank < 0) return;
    const hold = periodSec * RELAY.holdRatio;
    if (mode === "newest") {
      if (rank < RELAY.channels) pulse(rank, hold);
    } else {
      // 輪流用；這一路還吸著就換另一路，兩路都在忙就跳過這一閃
      for (let i = 0; i < RELAY.channels; i++) {
        const ch = (rr + i) % RELAY.channels;
        if (pulse(ch, RELAY.mixedHold)) { rr = (ch + 1) % RELAY.channels; break; }
      }
    }
  }

  function test() { for (let ch = 0; ch < RELAY.channels; ch++) setTimeout(() => pulse(ch, 0.25), ch * 450); }

  window.addEventListener("pagehide", allOff);
  if (supported()) navigator.serial.addEventListener("disconnect", (e) => { if (e.target === port) disconnect("Arduino 被拔掉了"); });

  return {
    config: RELAY,
    supported: supported,
    connect: connect,
    disconnect: () => disconnect(),
    connected: () => !!writer,
    tick: tick,
    test: test,
    allOff: allOff,
    setMode: (m) => { mode = m === "mixed" ? "mixed" : "newest"; },
    status: () => status,
    onStatus: (fn) => { listeners.push(fn); fn(status); }
  };
})();
