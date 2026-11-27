// UI orchestration: connection, console, command builders, status display, service worker.
const APP_BUILD_VERSION = "2026-11-27.1";

(function () {
  const $ = (id) => document.getElementById(id);
  const G = window.AppGlobals;
  const CFG = window.APP_CONFIG;
  const hex = (v, n) => (v >>> 0).toString(16).toUpperCase().padStart(n, "0");

  let simulator = null;

  // ---------------------------------------------------------------- console
  const consoleEl = $("cliConsole");
  const logLines = [];

  function classify(line) {
    if (line.startsWith("> ")) return "cmd";
    if (/^(EMCY|NMT):/.test(line)) return "evt";
    if (/\bERROR\b|\brefused\b|\bFAIL/i.test(line)) return "err";
    if (/^(Logged|---)/.test(line)) return "sys";
    return "";
  }

  function consoleAppend(text, cls) {
    const stamp = new Date();
    logLines.push(`${stamp.toISOString()} ${text}`);
    const span = document.createElement("span");
    const c = cls ?? classify(text);
    if (c) span.className = c;
    span.textContent = `${text}\n`;
    const atBottom = consoleEl.scrollTop + consoleEl.clientHeight >= consoleEl.scrollHeight - 4;
    consoleEl.appendChild(span);
    while (consoleEl.childNodes.length > CFG.ui.maxConsoleLines) consoleEl.removeChild(consoleEl.firstChild);
    if (logLines.length > CFG.ui.maxConsoleLines * 2) logLines.splice(0, logLines.length - CFG.ui.maxConsoleLines * 2);
    if (atBottom) consoleEl.scrollTop = consoleEl.scrollHeight;
    captureOutput(text);
  }

  // copy a profile from "get" output into the base64 field
  function captureOutput(text) {
    const m = /^GET: (?:WS|#\d)= ([A-Za-z0-9+/=]{60,})$/.exec(text);
    if (m) $("profileB64").value = m[1];
  }

  window.Cli.setOutput((line) => consoleAppend(line));
  window.Sdo.onNotify((line) => consoleAppend(line, "sys"));

  // run one or more ';'-separated lines, one after another
  let chain = Promise.resolve();
  function runLine(text) {
    const parts = text.split(";").map((s) => s.trim()).filter(Boolean);
    for (const part of parts) {
      chain = chain.then(async () => {
        consoleAppend(`> ${part}`, "cmd");
        if (/^(cls|clear)$/i.test(part)) {
          consoleEl.textContent = "";
          return;
        }
        await window.Cli.exec(part);
        refreshStatus();
      }).catch((e) => consoleAppend(`ERROR: ${e?.message ?? e}`, "err"));
    }
    return chain;
  }

  // history
  const HISTORY_KEY = "twizy-diag.history";
  let history = [];
  let historyPos = -1;
  try { history = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]"); } catch { history = []; }
  function remember(line) {
    if (!line || history[history.length - 1] === line) return;
    history.push(line);
    if (history.length > 100) history.shift();
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history)); } catch {}
  }

  function setupConsole() {
    const input = $("cliInput");
    const submit = () => {
      const line = input.value.trim();
      if (!line) return;
      remember(line);
      historyPos = -1;
      input.value = "";
      void runLine(line);
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submit();
      } else if (e.key === "ArrowUp") {
        if (!history.length) return;
        e.preventDefault();
        historyPos = historyPos < 0 ? history.length - 1 : Math.max(0, historyPos - 1);
        input.value = history[historyPos];
      } else if (e.key === "ArrowDown") {
        if (historyPos < 0) return;
        e.preventDefault();
        historyPos += 1;
        if (historyPos >= history.length) { historyPos = -1; input.value = ""; } else input.value = history[historyPos];
      }
    });
    $("cliRun").addEventListener("click", submit);
    $("cliClear").addEventListener("click", () => { consoleEl.textContent = ""; });
    $("cliSave").addEventListener("click", () => {
      const blob = new Blob([logLines.join("\n") + "\n"], { type: "text/plain" });
      const a = document.createElement("a");
      const d = new Date();
      const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}_${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}${String(d.getSeconds()).padStart(2, "0")}`;
      a.href = URL.createObjectURL(blob);
      a.download = `twizy_console_${stamp}.txt`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
  }

  // ---------------------------------------------------------------- serial traffic log
  const serialLines = [];
  function interesting(id) {
    return id === 0x581 || id === 0x081 || id === G.diagRxId || id === 0x763 || id === 0x7bb || id === 0x793;
  }
  function serialLog(direction, line, frame) {
    if (direction === "RX" && frame && !$("serialAllRx").checked && !interesting(frame.id)) return;
    const d = new Date();
    const ts = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}.${String(d.getMilliseconds()).padStart(3, "0")}`;
    serialLines.push(`${ts} ${direction} ${line}`);
    if (serialLines.length > CFG.ui.maxSerialLogLines) serialLines.splice(0, serialLines.length - CFG.ui.maxSerialLogLines);
    renderSerial();
  }
  let serialRenderPending = false;
  function renderSerial(force = false) {
    if (!force && !$("serialConsolePanel").open) return;
    if (serialRenderPending) return;
    serialRenderPending = true;
    requestAnimationFrame(() => {
      serialRenderPending = false;
      const el = $("serialConsole");
      el.textContent = serialLines.length ? serialLines.join("\n") : "waiting for serial traffic...";
      el.scrollTop = el.scrollHeight;
    });
  }

  // ---------------------------------------------------------------- connection
  function setCode(id, text, cls = "") {
    const el = $(id);
    el.textContent = text;
    el.className = cls;
  }

  function isConnected() {
    return window.CanBus.isOpen();
  }

  function updateConnectionUi() {
    const connected = isConnected();
    $("serialConnect").disabled = connected;
    $("simConnect").disabled = connected;
    $("serialDisconnect").disabled = !connected;
    $("serialBaudRate").disabled = connected;
    setCode("adapterVersion", G.adapterVersion, connected ? "ok" : "");
  }

  async function connectSlcan() {
    consoleAppend("--- connecting SLCAN adapter", "sys");
    const ok = await window.Slcan.connect(parseInt($("serialBaudRate").value, 10), CFG.serial.slcanBitrate);
    if (ok) consoleAppend(`--- connected: ${G.adapterVersion}, CAN 500 kbit/s (S${CFG.serial.slcanBitrate})`, "sys");
    resetSessionState();
    updateConnectionUi();
  }

  function connectSimulator() {
    if (isConnected()) return;
    simulator = window.Simulator.create();
    simulator.onLog(serialLog);
    simulator.start();
    setCode("serialState", "simulator running (no car)", "warn");
    consoleAppend("--- simulator started: a simulated SEVCON (firmware 0712.0002) and cluster. Nothing is sent to a car.", "sys");
    resetSessionState();
    updateConnectionUi();
  }

  async function disconnect() {
    if (simulator) {
      simulator.stop();
      simulator = null;
      setCode("serialState", "not connected", "warn");
      consoleAppend("--- simulator stopped", "sys");
    } else {
      await window.Slcan.disconnect();
      consoleAppend("--- disconnected", "sys");
    }
    updateConnectionUi();
  }

  function resetSessionState() {
    G.sevconNmtState = null;
    G.sevconLastHeartbeat = 0;
    G.sevconTypeKnown = false;
    G.sevconLoginLevel = null;
    G.sevconFirmware = "";
    G.lastEmcy = null;
    G.maxRpm = G.maxTrq = G.maxPwrLo = G.maxPwrHi = 0;
  }

  function setupConnection() {
    window.Slcan.onState((text, cls) => {
      setCode("serialState", text, cls);
      updateConnectionUi();
    });
    window.Slcan.onLog(serialLog);
    $("serialBaudRate").value = String(CFG.serial.defaultBaud);
    $("serialConnect").addEventListener("click", () => void connectSlcan());
    $("simConnect").addEventListener("click", connectSimulator);
    $("serialDisconnect").addEventListener("click", () => void disconnect());
    if (!("serial" in navigator)) {
      setCode("serialState", "WebSerial not available: use Chrome or Edge on a desktop (the simulator still works)", "warn");
      $("serialConnect").disabled = true;
    }
    $("serialConsolePanel").addEventListener("toggle", () => renderSerial(true));
  }

  // ---------------------------------------------------------------- status
  const NMT = { 0: "boot-up", 4: "stopped", 5: "operational", 127: "pre-operational" };
  let lastRxCount = 0;
  let lastRxTime = performance.now();

  function refreshStatus() {
    const now = performance.now();
    if (now - lastRxTime >= 1000) {
      G.rxFramesPerSecond = Math.round(((G.rxFrameCount - lastRxCount) * 1000) / (now - lastRxTime));
      lastRxCount = G.rxFrameCount;
      lastRxTime = now;
    }
    setCode("rxRate", isConnected() ? `${G.rxFramesPerSecond} frames/s` : "-", "");

    const hbAge = G.sevconLastHeartbeat ? now - G.sevconLastHeartbeat : Infinity;
    if (!isConnected()) setCode("sevconState", "-", "");
    else if (G.sevconNmtState === null || hbAge > 2000) setCode("sevconState", "no heartbeat (key off?)", "warn");
    else setCode("sevconState", NMT[G.sevconNmtState] ?? `state 0x${hex(G.sevconNmtState, 2)}`, G.sevconNmtState === 5 ? "ok" : "warn");

    const info = [];
    if (G.sevconTypeKnown) info.push(`Twizy ${G.sevconType ? 45 : 80}`);
    if (G.sevconFirmware) info.push(`fw ${G.sevconFirmware}${G.sevconFirmware >= "0712.0003" ? " (locked)" : ""}`);
    if (G.sevconLoginLevel !== null) info.push(`access ${G.sevconLoginLevel}`);
    setCode("sevconInfo", info.join(", ") || "-", "");

    if (G.lastEmcy) {
      const e = G.lastEmcy;
      const f = window.DiagTables.faultInfo(e.id);
      const t = new Date(e.time).toLocaleTimeString();
      setCode("lastEmcy", e.code === 0 ? `${t} reset` : `${t} 0x${hex(e.id, 4)} ${f.message}`, e.code === 0 ? "ok" : "bad");
    } else setCode("lastEmcy", "-", "");

    setCode("diagAddress", `${hex(G.diagTxId, 3)} ${hex(G.diagRxId, 3)}`, "");
  }

  // ---------------------------------------------------------------- options
  function syncOptions() {
    $("writesEnabled").checked = G.writesEnabled;
    $("autoLogin").checked = G.loginBeforeRead;
    $("emcyMonitor").checked = G.emcyMonitor;
    document.body.classList.toggle("writes-off", !G.writesEnabled);
    $("writesLabel").classList.toggle("on", G.writesEnabled);
  }

  function setupOptions() {
    G.writesEnabled = !!CFG.writesEnabledAtStart;
    G.loginBeforeRead = !!CFG.sevcon.loginBeforeRead;
    G.diagTxId = parseInt(CFG.diag.txId, 16);
    G.diagRxId = parseInt(CFG.diag.rxId, 16);
    syncOptions();
    window.addEventListener("twizy-options", syncOptions);
    $("writesEnabled").addEventListener("change", (e) => {
      if (e.target.checked && !confirm("Allow commands that change the motor controller or other ECUs (tuning, writes, clearing fault codes)?\n\nUse this only on your own car, stationary, with the key on and not in GO.")) {
        e.target.checked = false;
        return;
      }
      void runLine(e.target.checked ? "writes on" : "writes off");
    });
    $("autoLogin").addEventListener("change", (e) => void runLine(`autologin ${e.target.checked ? "on" : "off"}`));
    $("emcyMonitor").addEventListener("change", (e) => void runLine(`emcy ${e.target.checked ? "on" : "off"}`));
  }

  // ---------------------------------------------------------------- builders
  function confirmed(el) {
    const msg = el.getAttribute("data-confirm");
    return !msg || confirm(msg);
  }

  function setupQuickButtons() {
    document.querySelectorAll("button[data-cli]").forEach((b) => {
      b.title = b.title ? `${b.title}\nCLI: ${b.dataset.cli}` : `CLI: ${b.dataset.cli}`;
      b.addEventListener("click", () => {
        if (confirmed(b)) void runLine(b.dataset.cli);
      });
    });
  }

  function setupDiagBuilder() {
    const tx = $("diagTx"), rx = $("diagRx"), req = $("diagReq"), preset = $("diagPreset");
    const build = () => `da ${tx.value.trim()} ${rx.value.trim()}; dr ${req.value.replace(/\s+/g, "")}`;
    const update = () => { $("diagPreview").textContent = build(); };
    preset.addEventListener("change", () => {
      if (preset.value !== "custom") [tx.value, rx.value] = preset.value.split(" ");
      update();
    });
    [tx, rx, req].forEach((el) => el.addEventListener("input", () => {
      if (el !== req) preset.value = "custom";
      update();
    }));
    $("diagRun").addEventListener("click", () => void runLine(build()));
    update();
  }

  function setupSdoBuilder() {
    const idx = $("sdoIndex"), sub = $("sdoSub"), value = $("sdoValue");
    const build = (verb) => {
      const base = `${verb} ${idx.value.trim()} ${sub.value.trim()}`;
      return verb.startsWith("w") ? `${base} ${value.value.trim()}` : base;
    };
    const update = () => { $("sdoPreview").textContent = value.value.trim() ? build("w") : build("r"); };
    [idx, sub, value].forEach((el) => el.addEventListener("input", update));
    document.querySelectorAll("button[data-sdo]").forEach((b) => {
      b.addEventListener("click", () => void runLine(build(b.dataset.sdo)));
    });
    $("ftextRun").addEventListener("click", () => void runLine(`ftext ${$("ftextId").value.trim()}`));
    update();
  }

  const TUNING_ROWS = [
    { cmd: "speed", label: "Speed", fields: [["max", "kph"], ["warn", "kph"]] },
    { cmd: "power", label: "Power", copy: true, fields: [["torque", "%"], ["power low", "%"], ["power high", "%"], ["current", "%"]] },
    { cmd: "drive", label: "Drive level", fields: [["level", "%"]] },
    { cmd: "recup", label: "Recuperation", copy: true, fields: [["neutral", "%"], ["brake", "%"]] },
    { cmd: "ramps", label: "Ramps", fields: [["start", "‰"], ["accel", "%"], ["decel", "%"], ["neutral", "%"], ["brake", "%"]] },
    { cmd: "rampl", label: "Ramp limits", fields: [["accel", "%"], ["decel", "%"]] },
    { cmd: "smooth", label: "Smoothing", fields: [["level", "%"]] },
    { cmd: "tsmap", label: "Torque / speed map", map: true, fields: [1, 2, 3, 4].flatMap((n) => [[`P${n} torque`, "%"], [`P${n} speed`, "kph"]]) },
    { cmd: "brakelight", label: "Brake light", copy: true, fields: [["on", "%"], ["off", "%"]] },
  ];

  function buildTuningLine(row) {
    const v = row.inputs.map((i) => i.value.trim());
    let args;
    if (row.map) {
      args = [];
      for (let n = 0; n < 4; n++) {
        const p = v[2 * n], s = v[2 * n + 1];
        args.push(`${p || "-1"}${s ? `@${s}` : ""}`);
      }
      while (args.length && args[args.length - 1] === "-1") args.pop();
      return `tsmap ${row.mapSelect.value}${args.length ? " " + args.join(" ") : ""}`;
    }
    args = v.map((x) => x || "-1");
    // commands that copy a missing argument from the previous one get every argument
    if (!row.copy) while (args.length && args[args.length - 1] === "-1") args.pop();
    return `${row.cmd}${args.length ? " " + args.join(" ") : ""}`;
  }

  function setupTuning() {
    const table = $("tuningTable");
    for (const row of TUNING_ROWS) {
      const tr = document.createElement("div");
      tr.className = "tune-row";
      const label = document.createElement("div");
      label.className = "tune-label";
      label.textContent = row.label;
      tr.appendChild(label);
      const fieldsTd = document.createElement("div");
      fieldsTd.className = "tune-fields";
      row.inputs = [];
      if (row.map) {
        const sel = document.createElement("select");
        for (const m of ["D", "N", "B", "DNB"]) {
          const o = document.createElement("option");
          o.value = m;
          o.textContent = { D: "D drive", N: "N neutral", B: "B brake", DNB: "all" }[m];
          sel.appendChild(o);
        }
        const wrap = document.createElement("span");
        wrap.className = "field";
        wrap.append("map", sel);
        fieldsTd.appendChild(wrap);
        row.mapSelect = sel;
        sel.addEventListener("change", () => { row.preview.textContent = buildTuningLine(row); });
      }
      for (const [name, unit] of row.fields) {
        const wrap = document.createElement("span");
        wrap.className = "field";
        const input = document.createElement("input");
        input.className = "num";
        input.inputMode = "numeric";
        input.placeholder = "default";
        input.addEventListener("input", () => { row.preview.textContent = buildTuningLine(row); });
        wrap.append(`${name} (${unit})`, input);
        fieldsTd.appendChild(wrap);
        row.inputs.push(input);
      }
      tr.appendChild(fieldsTd);
      const btn = document.createElement("button");
      btn.className = "write";
      btn.textContent = "Apply";
      btn.addEventListener("click", () => void runLine(buildTuningLine(row)));
      tr.appendChild(btn);
      const previewDiv = document.createElement("div");
      previewDiv.className = "tune-preview";
      row.preview = document.createElement("code");
      row.preview.className = "cli-preview";
      previewDiv.appendChild(row.preview);
      tr.appendChild(previewDiv);
      table.appendChild(tr);
      row.preview.textContent = buildTuningLine(row);
    }
    $("tuningFromWs").addEventListener("click", fillTuningFromWorkingSet);
  }

  function fillTuningFromWorkingSet() {
    const s = window.Tuning.snapshot();
    const show = (v) => (v === -1 ? "" : String(v));
    const values = {
      speed: [s.speed, s.warn],
      power: [s.torque, s.power_low, s.power_high, s.current],
      drive: [s.drive],
      recup: [s.neutral, s.brake],
      ramps: [s.ramp_start, s.ramp_accel, s.ramp_decel, s.ramp_neutral, s.ramp_brake],
      rampl: [s.ramplimit_accel, s.ramplimit_decel],
      smooth: [s.smooth],
      brakelight: [s.brakelight_on, s.brakelight_off],
    };
    for (const row of TUNING_ROWS) {
      if (row.map) {
        const mi = Math.max(0, "DNB".indexOf(row.mapSelect.value === "DNB" ? "D" : row.mapSelect.value));
        const t = s.tsmap[mi];
        for (let n = 0; n < 4; n++) {
          row.inputs[2 * n].value = show(t.prc[n]);
          row.inputs[2 * n + 1].value = show(t.spd[n]);
        }
      } else {
        values[row.cmd].forEach((v, i) => { row.inputs[i].value = show(v); });
      }
      row.preview.textContent = buildTuningLine(row);
    }
    consoleAppend("--- tuning fields filled from the working set", "sys");
  }

  function setupProfiles() {
    const slot = $("profileSlot"), b64 = $("profileB64");
    const build = (verb) => {
      const n = slot.value;
      switch (verb) {
        case "info": return "info";
        case "set": return `set ${n || "0"} ${b64.value.trim()}`;
        default: return n === "" ? verb : `${verb} ${n}`;
      }
    };
    const update = () => { $("profilePreview").textContent = build("set"); };
    [slot, b64].forEach((el) => el.addEventListener("input", update));
    slot.addEventListener("change", update);
    document.querySelectorAll("button[data-profile]").forEach((b) => {
      b.addEventListener("click", () => {
        if (confirmed(b)) void runLine(build(b.dataset.profile));
      });
    });
    update();
  }

  // ---------------------------------------------------------------- PWA
  async function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    const ok = window.isSecureContext || location.hostname === "localhost" || location.hostname === "127.0.0.1";
    if (!ok) return;
    try {
      await navigator.serviceWorker.register("sw.js");
    } catch (e) {
      console.warn("service worker registration failed", e);
    }
  }

  function main() {
    setCode("appVersion", APP_BUILD_VERSION, "ok");
    window.Tuning.init();
    window.Cli.startMonitor();
    setupConsole();
    setupConnection();
    setupOptions();
    setupQuickButtons();
    setupDiagBuilder();
    setupSdoBuilder();
    setupTuning();
    setupProfiles();
    updateConnectionUi();
    refreshStatus();
    setInterval(refreshStatus, 500);
    void registerServiceWorker();
    consoleAppend(`Twizy SLCAN Diagnostics ${APP_BUILD_VERSION}. Type ? for the command list. Writes are ${G.writesEnabled ? "ON" : "off"}.`, "sys");
  }

  main();
})();
