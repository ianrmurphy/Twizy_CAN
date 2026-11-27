// WebSerial SLCAN transport (LAWICEL / CANable style), following PWA_SLCAN_Gamepad.
// Connect sequence: V, C, S<n>, M00000000, mFFFFFFFF, X1, O, then "A" polling until the
// adapter shows it forwards frames by itself ("z" feedback).
(function () {
  const ACK_TIMEOUT_MS = 750;
  const INIT_ACK_TIMEOUT_MS = 2000;
  const RX_POLL_INTERVAL_MS = 20;

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  let port = null;
  let writer = null;
  let reader = null;
  let readLoopPromise = null;
  let readBuffer = "";
  let writeChain = Promise.resolve();
  let ackWaiters = [];
  let autoForward = false;
  let pollTimer = 0;
  let stateCallback = () => {};
  let logCallback = () => {};

  const transport = { name: "slcan", sendFrame };

  function hex2(b) {
    return (b & 0xff).toString(16).toUpperCase().padStart(2, "0");
  }

  function isConnected() {
    return !!(port && writer);
  }

  function setState(text, cls) {
    stateCallback(text, cls);
  }

  function log(direction, text) {
    logCallback(direction, text, null);
  }

  // ---------------------------------------------------------------- writes
  function writeLine(line, logIt = true) {
    if (!writer) return Promise.reject(new Error("SLCAN writer is not available"));
    if (logIt) log("TX", line);
    const bytes = encoder.encode(`${line}\r`);
    writeChain = writeChain.then(() => writer.write(bytes)).catch((e) => {
      void disconnect(`serial write failed: ${e?.message ?? e}`, "warn", false);
      throw e;
    });
    return writeChain;
  }

  function command(line, { waitForAck = false, allowAckError = false, timeoutMs = ACK_TIMEOUT_MS } = {}) {
    let ackPromise = null;
    if (waitForAck) {
      ackPromise = new Promise((resolve, reject) => {
        const waiter = { line, allowAckError, resolve, reject, timer: 0 };
        waiter.timer = setTimeout(() => {
          ackWaiters = ackWaiters.filter((w) => w !== waiter);
          reject(new Error(`SLCAN command "${line}" timed out`));
        }, timeoutMs);
        ackWaiters.push(waiter);
      });
    }
    const written = writeLine(line);
    return ackPromise ? written.then(() => ackPromise) : written;
  }

  async function sendFrame(id, bytes) {
    const line = `t${(id & 0x7ff).toString(16).toUpperCase().padStart(3, "0")}${bytes.length}${bytes.map(hex2).join("")}`;
    await writeLine(line);
  }

  // ---------------------------------------------------------------- acknowledgements
  function settleAck(success, value) {
    const w = ackWaiters.shift();
    if (!w) return;
    clearTimeout(w.timer);
    if (success || w.allowAckError) w.resolve(value ?? success);
    else w.reject(new Error(`SLCAN command "${w.line}" rejected by adapter`));
  }

  function matchAckLine(line) {
    const w = ackWaiters[0];
    if (!w) return false;
    const upper = line.toUpperCase();
    if (upper === "OK") { settleAck(true); return true; }
    if (upper === "ERROR" || upper === "ERR") { settleAck(false); return true; }
    if (w.line === "V") {
      const c = line[0];
      if (c === "t" || c === "T" || c === "r" || c === "R" || upper === "Z" || upper === "A") return false;
      settleAck(true, line);
      return true;
    }
    if (upper === w.line.toUpperCase()) { settleAck(true); return true; }
    return false;
  }

  // ---------------------------------------------------------------- receive
  function parseFrame(line) {
    const type = line[0];
    let id, dlcIndex;
    if (type === "t") {
      if (line.length < 5) return null;
      id = parseInt(line.slice(1, 4), 16);
      dlcIndex = 4;
    } else if (type === "T") {
      if (line.length < 10) return null;
      id = parseInt(line.slice(1, 9), 16);
      dlcIndex = 9;
    } else {
      return null;
    }
    const dlc = parseInt(line[dlcIndex], 16);
    if (Number.isNaN(id) || Number.isNaN(dlc) || dlc > 8) return null;
    if (line.length < dlcIndex + 1 + dlc * 2) return null;
    const data = [];
    for (let i = 0; i < dlc; i++) {
      const v = parseInt(line.substr(dlcIndex + 1 + i * 2, 2), 16);
      if (Number.isNaN(v)) return null;
      data.push(v);
    }
    return { id, data, ext: type === "T", time: performance.now() };
  }

  function processLine(raw) {
    const line = raw.trim();
    if (!line) {
      if (ackWaiters.length) log("RX", "<CR>");
      settleAck(true);
      return;
    }

    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c !== "t" && c !== "T") continue;
      const frame = parseFrame(line.slice(i));
      if (!frame) continue;
      window.AppGlobals.rxFrameCount += 1;
      logCallback("RX", line.slice(i), frame);
      if (!frame.ext) window.CanBus.deliver(frame);
      return;
    }

    log("RX", line);
    if (matchAckLine(line)) return;
    if (line === "z" || line === "Z") {
      if (!autoForward) {
        autoForward = true;
        stopPolling();
      }
    }
  }

  function consume(chunk) {
    const text = decoder.decode(chunk, { stream: true });
    for (const ch of text) {
      if (ch === "\r" || ch === "\n") {
        if (ch === "\r" || readBuffer.length) processLine(readBuffer);
        readBuffer = "";
      } else if (ch === "\u0007") {
        if (readBuffer.length) processLine(readBuffer);
        readBuffer = "";
        log("RX", "<BEL>");
        settleAck(false);
      } else {
        readBuffer += ch;
      }
    }
  }

  function startReadLoop() {
    const r = port.readable.getReader();
    reader = r;
    readBuffer = "";
    readLoopPromise = (async () => {
      let error = "";
      try {
        while (reader === r) {
          const { value, done } = await r.read();
          if (done) break;
          if (value?.length) consume(value);
        }
      } catch (e) {
        if (reader === r) error = e?.message ?? String(e);
      } finally {
        if (reader === r) reader = null;
        try { r.releaseLock(); } catch {}
        readLoopPromise = null;
        if (error) void disconnect(`serial read failed: ${error}`, "warn", false);
      }
    })();
  }

  // ---------------------------------------------------------------- polling
  function stopPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = 0;
  }

  function startPolling() {
    stopPolling();
    if (autoForward) return;
    pollTimer = setInterval(() => {
      if (!isConnected() || autoForward) return stopPolling();
      void writeLine("A", false).catch(() => {});
    }, RX_POLL_INTERVAL_MS);
  }

  // ---------------------------------------------------------------- connect / disconnect
  async function connect(baudRate, bitrateCode) {
    if (!("serial" in navigator)) {
      setState("WebSerial not supported (use Chrome or Edge)", "warn");
      return false;
    }
    if (isConnected()) return true;
    try {
      setState("requesting port...", "warn");
      const p = await navigator.serial.requestPort();
      await p.open({ baudRate });
      const w = p.writable?.getWriter();
      if (!w) throw new Error("serial port is not writable");
      port = p;
      writer = w;
      writeChain = Promise.resolve();
      ackWaiters = [];
      autoForward = false;
      window.AppGlobals.rxFrameCount = 0;
      startReadLoop();

      setState("querying adapter...", "warn");
      const version = await command("V", { waitForAck: true, timeoutMs: INIT_ACK_TIMEOUT_MS });
      window.AppGlobals.adapterVersion = String(version || "-");
      try {
        await command("C", { waitForAck: true, allowAckError: true, timeoutMs: 150 });
      } catch {}
      await new Promise((r) => setTimeout(r, 50));
      await command(`S${bitrateCode}`);
      await new Promise((r) => setTimeout(r, 50));
      await command("M00000000");
      await command("mFFFFFFFF");
      await command("X1");
      await command("O");
      startPolling();
      window.CanBus.attach(transport);
      window.AppGlobals.transportName = "slcan";
      setState("connected (channel open)", "ok");
      return true;
    } catch (e) {
      await disconnect(`connect failed: ${e?.message ?? e}`, "warn");
      return false;
    }
  }

  async function disconnect(stateText = "not connected", stateClass = "warn", sendClose = true) {
    stopPolling();
    window.CanBus.detach(transport);
    if (window.AppGlobals.transportName === "slcan") window.AppGlobals.transportName = "none";
    const p = port, w = writer, r = reader, loop = readLoopPromise;
    if (sendClose && w && r) {
      try { await command("C", { waitForAck: true, allowAckError: true, timeoutMs: 150 }); } catch {}
    }
    port = null;
    writer = null;
    reader = null;
    for (const waiter of ackWaiters) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error("serial disconnected"));
    }
    ackWaiters = [];
    if (r) { try { await r.cancel(); } catch {} }
    if (loop) { try { await loop; } catch {} }
    if (w) { try { w.releaseLock(); } catch {} }
    if (p) { try { await p.close(); } catch {} }
    window.AppGlobals.adapterVersion = "-";
    setState(stateText, stateClass);
  }

  if (typeof navigator !== "undefined" && navigator.serial) {
    navigator.serial.addEventListener("disconnect", (event) => {
      if (port && event.port === port) void disconnect("device disconnected", "warn", false);
    });
  }

  window.Slcan = {
    connect,
    disconnect,
    isConnected,
    parseFrame,
    onState(cb) { stateCallback = cb; },
    onLog(cb) { logCallback = cb; },
  };
})();
