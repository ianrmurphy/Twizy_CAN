// Command-line interpreter. The Twizy-Cfg commands keep their names, arguments and output
// format ("CMD: result"); the extra commands are marked "+" in the help text.
(function () {
  const G = () => window.AppGlobals;
  const S = () => window.Sdo;
  const T = () => window.Tuning;
  const D = () => window.DiagTables;
  const hex = (v, n) => (v >>> 0).toString(16).toUpperCase().padStart(n, "0");
  const bytesHex = (b) => b.map((x) => hex(x, 2)).join("");

  let output = (line) => console.log(line);
  const print = (line) => output(String(line));

  // selector objects: writing them only picks an entry to read, so no "writes on" needed
  const SELECTORS = new Set(["5300.02", "4101.00", "4111.00", "5610.01"]);
  const key = (i, s) => `${hex(i, 4)}.${hex(s, 2)}`;

  class ArgError extends Error {}

  function parseHexArg(text, what = "hex number") {
    if (text === undefined) throw new ArgError("Too few args");
    if (!/^(0x)?[0-9a-f]+$/i.test(text)) throw new ArgError(`invalid ${what} "${text}"`);
    return parseInt(text.replace(/^0x/i, ""), 16);
  }

  function parseDecArg(text, def = -1) {
    if (text === undefined || text === "") return def;
    if (/^0x[0-9a-f]+$/i.test(text)) return parseInt(text, 16);
    if (!/^-?\d+$/.test(text)) throw new ArgError(`invalid number "${text}"`);
    return parseInt(text, 10);
  }

  // macro values are stored in one profile byte as value + 1
  function profileArg(text, def = -1) {
    const v = parseDecArg(text, def);
    if (v < -1 || v > 254) throw new ArgError(`value ${v} out of range (-1 = default, max 254)`);
    return v;
  }

  // ---------------------------------------------------------------- command table
  // mode: "offline" (no SEVCON access), "login" (log in first), "preop" (log in + pre-op mode)
  // writes(args): true if the command changes an ECU
  const COMMANDS = [
    { names: ["?", "HELP"], mode: "offline", run: cmdHelp },
    { names: ["R", "READ"], mode: "login", read: true, run: cmdRead },
    { names: ["RS", "READS"], mode: "login", read: true, run: cmdReadString },
    { names: ["W", "WRITE"], mode: "login", writes: writesObject, run: cmdWrite },
    { names: ["WO", "WRITEO"], mode: "login", writes: writesObject, run: cmdWriteOnly },
    { names: ["P", "PRE"], mode: "login", writes: () => true, run: cmdPreOp },
    { names: ["O", "OP"], mode: "login", writes: () => true, run: cmdOp },
    { names: ["SET"], mode: "offline", writes: writesProfileTarget, run: cmdSet },
    { names: ["RESET"], mode: "offline", writes: writesProfileTarget, run: cmdSet },
    { names: ["GET"], mode: "offline", run: cmdGet },
    { names: ["INFO"], mode: "offline", run: cmdInfo },
    { names: ["SAVE"], mode: "offline", run: cmdSave },
    { names: ["LOAD"], mode: "login", writes: () => true, run: cmdLoad },
    { names: ["DRIVE"], mode: "login", writes: () => true, run: cmdDrive },
    { names: ["RECUP"], mode: "login", writes: () => true, run: cmdRecup },
    { names: ["RAMPS"], mode: "login", writes: () => true, run: cmdRamps },
    { names: ["RAMPL"], mode: "login", writes: () => true, run: cmdRampl },
    { names: ["SMOOTH"], mode: "login", writes: () => true, run: cmdSmooth },
    { names: ["SPEED"], mode: "preop", writes: () => true, run: cmdSpeed },
    { names: ["POWER"], mode: "preop", writes: () => true, run: cmdPower },
    { names: ["TSMAP"], mode: "preop", writes: () => true, run: cmdTsmap },
    { names: ["BRAKELIGHT"], mode: "preop", writes: () => true, run: cmdBrakelight },
    { names: ["DA"], mode: "offline", run: cmdDiagAddress },
    { names: ["DR"], mode: "offline", writes: writesDiag, run: cmdDiagRequest },
    // additions
    { names: ["WRITES"], mode: "offline", run: cmdWrites },
    { names: ["AUTOLOGIN"], mode: "offline", run: cmdAutologin },
    { names: ["LOGIN"], mode: "offline", run: cmdLogin },
    { names: ["LOGOUT"], mode: "offline", run: cmdLogout },
    { names: ["DTC"], mode: "offline", writes: (a) => (a[0] || "").toUpperCase() === "CLEAR", run: cmdDtc },
    { names: ["VIN"], mode: "offline", run: cmdVin },
    { names: ["FAULTS"], mode: "login", read: true, run: cmdFaults },
    { names: ["FTEXT"], mode: "login", read: true, run: cmdFaultText },
    { names: ["LOGS"], mode: "login", read: true, run: cmdLogs },
    { names: ["EMCY"], mode: "offline", run: cmdEmcy },
    { names: ["STATUS"], mode: "offline", run: cmdStatus },
  ];

  function findCommand(name) {
    const upper = name.toUpperCase();
    return COMMANDS.find((c) => c.names.includes(upper)) || null;
  }

  function writesObject(args) {
    try {
      return !SELECTORS.has(key(parseHexArg(args[0]), parseHexArg(args[1])));
    } catch {
      return true;
    }
  }

  function writesProfileTarget(args) {
    const n = parseInt(args[0] ?? "-1", 10);
    return !(n >= 1 && n <= 3);
  }

  function writesDiag(args) {
    try {
      return !D().diagRequestIsReadOnly(parseHexString(args.join("")));
    } catch {
      return false; // malformed: let the command report the parse error
    }
  }

  // ---------------------------------------------------------------- exec
  async function exec(line) {
    const parts = line.trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return;
    const name = parts[0].toUpperCase();
    const args = parts.slice(1);
    const cmd = findCommand(name);
    const intro = `${name}: `;
    if (!cmd) {
      print(`${intro}Unknown command (type ? for help)`);
      return;
    }
    if (cmd.writes && cmd.writes(args) && !G().writesEnabled) {
      print(`${intro}ERROR: refused, this changes an ECU. Enable writes first ("writes on").`);
      return;
    }
    const needsSevcon = cmd.mode !== "offline";
    if (needsSevcon && !window.CanBus.isOpen()) {
      print(`${intro}ERROR: not connected`);
      return;
    }
    let err = 0;
    try {
      if (cmd.mode === "login" || cmd.mode === "preop") {
        if (!cmd.read || G().loginBeforeRead) {
          if ((err = await S().login(true))) {
            print(intro + S().fmtErr(err).trimStart());
            return;
          }
        }
      }
      let enteredPreop = false;
      if (cmd.mode === "preop") {
        if ((err = await S().configmode(true))) {
          print(intro + S().fmtErr(err).trimStart());
          return;
        }
        enteredPreop = true;
      }
      try {
        const result = await cmd.run(args, name);
        if (result !== undefined) print(intro + result);
      } finally {
        if (enteredPreop) {
          const e = await S().configmode(false);
          if (e) print(`${intro}WARNING: SEVCON may still be in pre-op mode (${S().fmtErr(e).trim()}). Send "o".`);
        }
      }
    } catch (e) {
      if (e instanceof ArgError) print(`${intro}ERROR: ${e.message}`);
      else {
        print(`${intro}ERROR: ${e?.message ?? e}`);
        console.error(e);
      }
    }
  }

  // serialise commands from the console and the GUI
  let chain = Promise.resolve();
  function enqueue(line) {
    const p = chain.then(() => exec(line));
    chain = p.catch(() => {});
    return p;
  }

  // ---------------------------------------------------------------- original commands
  function cmdHelp() {
    [
      "",
      "Twizy diagnostics console (commands from Twizy-Cfg V2.1; + = added here)",
      "",
      "SEVCON registers:",
      " r <id> <sub>              -- read SDO register (numerical)",
      " rs <id> <sub>             -- read SDO register (string)",
      " w <id> <sub> <val>        -- write SDO register & show old value",
      " wo <id> <sub> <val>       -- write-only SDO register",
      " p / o                     -- pre-op mode / op mode",
      "SEVCON tuning (firmware 0712.0002 or earlier; later ones refuse writes):",
      " set <prf> <b64>           -- set profile from base64",
      " reset <prf>               -- reset profile",
      " get <prf>                 -- get profile base64",
      " info                      -- show main profile values",
      " save <prf> / load <prf>   -- save working set to slot / load and apply slot",
      " drive <prc>               -- set drive level",
      " recup <ntr> <brk>         -- set recuperation levels neutral & brake",
      " ramps <st> <ac> <dc> <nt> <br> -- set ramp levels",
      " rampl <ac> <dc>           -- set ramp limits",
      " smooth <prc>              -- set smoothing",
      " speed <max> <warn>        -- set max & warn speed (kph)",
      " power <trq> <pw1> <pw2> <cur> -- set torque, power & current levels (%)",
      " tsmap <DNB> <prc@kph> x4  -- set torque speed maps",
      " brakelight <on> <off>     -- set brakelight accel levels",
      "Diagnostic requests (ISO-TP):",
      " da <sendid> <recvid>      -- set device address (default 743 763 = cluster)",
      " dr <hexstring>            -- send request, show reply in hex",
      "+ dtc [uds|clear]          -- read (or clear) the cluster fault codes, decoded",
      "+ vin                      -- read the VIN from the cluster",
      "SEVCON diagnostics:",
      "+ faults                   -- active faults with descriptions",
      "+ ftext <id>               -- controller's text for a fault ID (hex)",
      "+ logs fault|system|counters|minmax -- read the controller's logs",
      "+ emcy [on|off]            -- show EMCY fault frames as they arrive",
      "Options:",
      "+ writes [on|off]          -- allow commands that change an ECU (default off)",
      "+ autologin [on|off]       -- log in before SDO reads (default on, as Twizy-Cfg)",
      "+ login / logout           -- SEVCON access level 4 / 0 (logins are logged by the controller)",
      "+ status                   -- connection and state summary",
      "",
      "Notes: <id> <sub> and da IDs are hex; <val> and macro values are decimal (0x... also accepted).",
      "Macro values: -1 = default. Several commands can be given on one line, separated by ';'.",
    ].forEach(print);
    return undefined;
  }

  async function cmdRead(args) {
    const idx = parseHexArg(args[0]);
    const sub = parseHexArg(args[1]);
    const e = await S().readsdo(idx, sub);
    if (e) return S().fmtErr(e);
    return `${S().fmtSdo()} = ${S().sdo.data}`;
  }

  async function cmdReadString(args) {
    const idx = parseHexArg(args[0]);
    const sub = parseHexArg(args[1]);
    const r = await S().readsdoBuf(idx, sub, 139);
    if (r.err) return S().fmtErr(r.err);
    const text = String.fromCharCode(...r.bytes).replace(/\0+$/, "");
    if (idx === 0x100a && sub === 0) G().sevconFirmware = text.trim();
    return `0x${hex(idx, 4)}.${hex(sub, 2)}=${text}`;
  }

  function writeValue(text) {
    const v = parseDecArg(text, NaN);
    if (Number.isNaN(v)) throw new ArgError("Too few args");
    if (v < 0) throw new ArgError("negative value: use the two's complement (Integer16 -1 = 65535)");
    if (v > 0xffffffff) throw new ArgError("value larger than 32 bits");
    return v;
  }

  async function cmdWrite(args) {
    const idx = parseHexArg(args[0]);
    const sub = parseHexArg(args[1]);
    const val = writeValue(args[2]);
    let e = await S().readsdo(idx, sub);
    if (e) return S().fmtErr(e);
    let s = `OLD:${S().fmtSdo()} = ${S().sdo.data}`;
    e = await S().writesdo(idx, sub, val);
    if (e) return s + S().fmtErr(e);
    return `${s} => NEW: ${val}`;
  }

  async function cmdWriteOnly(args) {
    const idx = parseHexArg(args[0]);
    const sub = parseHexArg(args[1]);
    const val = writeValue(args[2]);
    const e = await S().writesdo(idx, sub, val);
    if (e) return S().fmtErr(e);
    return `OK: ${S().fmtSdo()}`;
  }

  async function cmdPreOp() {
    const e = await S().configmode(true);
    return e ? S().fmtErr(e) : "OK";
  }

  async function cmdOp() {
    const e = await S().configmode(false);
    return e ? S().fmtErr(e) : "OK";
  }

  async function cmdSet(args, name) {
    const n = args[0] === undefined ? -1 : parseDecArg(args[0]);
    let bytes = new Array(T().PROFILE_SIZE).fill(0);
    bytes[0] = 1; // checksum of a cleared profile
    let decodedLen = 0;
    if (name === "SET" && args[1] !== undefined) {
      const d = T().b64decode(args[1]);
      if (!d) return "ERROR: invalid base64";
      bytes = d.bytes;
      decodedLen = d.length;
    }
    if (bytes[0] !== T().checksum(bytes)) return "ERROR: wrong checksum";
    if (n >= 1 && n <= 3) {
      T().putSlot(n, bytes);
      if (n === G().profileUser) G().profileUnsaved = true;
      return `OK #${n}`;
    }
    if (!window.CanBus.isOpen()) return "ERROR: not connected";
    T().setWorkingSet(bytes);
    G().profileUnsaved = decodedLen > 0 || G().profileUser > 0;
    const e = await T().applyProfile(G().profileUser);
    return T().fmtSwitchResult(-1, e);
  }

  function cmdGet(args) {
    const n = args[0] === undefined ? -1 : parseDecArg(args[0]);
    if (n >= 1 && n <= 3) {
      const p = T().slotBytes(n);
      if (!p) return `#${n}= (empty)`;
      return `#${n}= ${T().b64encode(p)}`;
    }
    const ws = T().getWorkingSet();
    ws[0] = T().checksum(ws);
    T().setWorkingSet(ws);
    return `WS= ${T().b64encode(ws)}`;
  }

  function cmdInfo() {
    return T().info();
  }

  function cmdSave(args) {
    const n = args[0] === undefined ? G().profileUser : parseDecArg(args[0]);
    if (!T().writeProfile(n)) return `ERROR: wrong key #${n}`;
    T().saveCurrentSlot(n);
    G().profileUser = n;
    G().profileCfgmode = n;
    G().profileUnsaved = false;
    return `OK saved as #${n}`;
  }

  async function cmdLoad(args) {
    const n = args[0] === undefined ? G().profileUser : parseDecArg(args[0]);
    const e = await T().switchProfile(n);
    return T().fmtSwitchResult(n, e);
  }

  async function cmdDrive(args) {
    const a = [profileArg(args[0]), profileArg(args[1]), profileArg(args[2])];
    const e = await T().drive(a[0], a[1], a[2]);
    if (e) return S().fmtErr(e);
    T().setparam("drive", a[0]);
    T().setparam("autodrive_ref", a[1]);
    T().setparam("autodrive_minprc", a[2]);
    G().profileUnsaved = true;
    return "OK";
  }

  async function cmdRecup(args) {
    const n = profileArg(args[0]);
    const b = args[1] === undefined ? n : profileArg(args[1]);
    const ref = profileArg(args[2]);
    const min = profileArg(args[3]);
    const e = await T().recup(n, b, ref, min);
    if (e) return S().fmtErr(e);
    T().setparam("neutral", n);
    T().setparam("brake", b);
    T().setparam("autorecup_ref", ref);
    T().setparam("autorecup_minprc", min);
    G().profileUnsaved = true;
    return "OK";
  }

  async function cmdRamps(args) {
    const a = [0, 1, 2, 3, 4].map((i) => profileArg(args[i]));
    const e = await T().ramps(...a);
    if (e) return S().fmtErr(e);
    ["ramp_start", "ramp_accel", "ramp_decel", "ramp_neutral", "ramp_brake"].forEach((f, i) => T().setparam(f, a[i]));
    G().profileUnsaved = true;
    return "OK";
  }

  async function cmdRampl(args) {
    const a = [profileArg(args[0]), profileArg(args[1])];
    const e = await T().rampl(a[0], a[1]);
    if (e) return S().fmtErr(e);
    T().setparam("ramplimit_accel", a[0]);
    T().setparam("ramplimit_decel", a[1]);
    G().profileUnsaved = true;
    return "OK";
  }

  async function cmdSmooth(args) {
    const v = profileArg(args[0]);
    const e = await T().smoothing(v);
    if (e) return S().fmtErr(e);
    T().setparam("smooth", v);
    G().profileUnsaved = true;
    return "OK";
  }

  async function cmdSpeed(args) {
    const a = [profileArg(args[0]), profileArg(args[1])];
    let e = await T().speed(a[0], a[1]);
    if (!e) e = await T().makepowermap();
    if (e) return S().fmtErr(e);
    T().setparam("speed", a[0]);
    T().setparam("warn", a[1]);
    G().profileUnsaved = true;
    return "OK, power cycle to activate!";
  }

  async function cmdPower(args) {
    const trq = profileArg(args[0]);
    const lo = args[1] === undefined ? trq : profileArg(args[1]);
    const hi = args[2] === undefined ? lo : profileArg(args[2]);
    const cur = profileArg(args[3]);
    let e = await T().power(trq, lo, hi, cur);
    if (!e) e = await T().makepowermap();
    if (e) return S().fmtErr(e);
    T().setparam("torque", trq);
    T().setparam("power_low", lo);
    T().setparam("power_high", hi);
    T().setparam("current", cur);
    G().profileUnsaved = true;
    return "OK, power cycle to activate!";
  }

  async function cmdTsmap(args) {
    // as in Twizy-Cfg, the first argument is always the map selection
    if (!args[0] || !/^[dnb]{1,3}$/i.test(args[0])) {
      throw new ArgError(`first argument must be the maps: D, N, B or a combination such as DNB`);
    }
    const maps = args[0].toUpperCase();
    const rest = args.slice(1);
    const prc = [-1, -1, -1, -1];
    const spd = [-1, -1, -1, -1];
    for (let i = 0; i < 4; i++) {
      if (rest[i] === undefined) continue;
      const [p, s] = rest[i].split("@");
      prc[i] = profileArg(p);
      if (s !== undefined) spd[i] = profileArg(s);
    }
    for (const m of maps) {
      const e = await T().tsmap(m, prc, spd);
      if (e) return `MAP ${m}${S().fmtErr(e)}`;
      const mi = "DNB".indexOf(m);
      for (let n = 1; n <= 4; n++) {
        T().settsparam(mi, "prc", n, prc[n - 1]);
        T().settsparam(mi, "spd", n, spd[n - 1]);
      }
    }
    G().profileUnsaved = true;
    return "OK";
  }

  async function cmdBrakelight(args) {
    const on = profileArg(args[0]);
    const off = args[1] === undefined ? on : profileArg(args[1]);
    const e = await T().brakelight(on, off);
    if (e) return S().fmtErr(e);
    T().setparam("brakelight_on", on);
    T().setparam("brakelight_off", off);
    G().profileUnsaved = true;
    return "OK";
  }

  function cmdDiagAddress(args) {
    const tx = parseHexArg(args[0], "send ID");
    const rx = parseHexArg(args[1], "receive ID");
    for (const id of [tx, rx]) {
      if (id < 0x700 || id > 0x7ff) throw new ArgError(`ID 0x${hex(id, 3)} outside the diagnostic range 700..7FF`);
    }
    G().diagTxId = tx;
    G().diagRxId = rx;
    return "OK";
  }

  function parseHexString(text) {
    const clean = text.replace(/\s+/g, "");
    if (!clean) throw new ArgError("Too few args");
    if (!/^[0-9a-f]*$/i.test(clean)) throw new ArgError("invalid hex string");
    if (clean.length & 1) throw new ArgError("invalid hex string length");
    const out = [];
    for (let i = 0; i < clean.length; i += 2) out.push(parseInt(clean.substr(i, 2), 16));
    return out;
  }

  function describeReply(data) {
    if (data[0] === 0x7f) return ` (refused: ${D().NRC[data[2]] || "unknown code"})`;
    return "";
  }

  async function diagRequest(tx, rx, bytes) {
    if (!window.CanBus.isOpen()) return { ok: false, error: "not connected" };
    return window.IsoTp.request(tx, rx, bytes, { onPending: () => print("   (response pending...)") });
  }

  async function cmdDiagRequest(args) {
    const bytes = parseHexString(args.join(""));
    const r = await diagRequest(G().diagTxId, G().diagRxId, bytes);
    if (!r.ok) return `ERROR: ${r.error}`;
    return bytesHex(r.data) + describeReply(r.data);
  }

  // ---------------------------------------------------------------- additions
  function onOff(args, current) {
    const a = (args[0] || "").toLowerCase();
    if (a === "on") return true;
    if (a === "off") return false;
    if (a === "") return current;
    throw new ArgError(`use "on" or "off"`);
  }

  function cmdWrites(args) {
    G().writesEnabled = onOff(args, G().writesEnabled);
    window.dispatchEvent?.(new Event("twizy-options"));
    return G().writesEnabled ? "ON: commands that change an ECU are allowed" : "OFF: commands that change an ECU are refused";
  }

  function cmdAutologin(args) {
    G().loginBeforeRead = onOff(args, G().loginBeforeRead);
    window.dispatchEvent?.(new Event("twizy-options"));
    return G().loginBeforeRead ? "ON: SDO reads log in first" : "OFF: SDO reads don't log in (some objects may be refused)";
  }

  async function cmdLogin() {
    if (!window.CanBus.isOpen()) return "ERROR: not connected";
    const e = await S().login(true);
    return e ? S().fmtErr(e) : `OK, access level ${G().sevconLoginLevel}`;
  }

  async function cmdLogout() {
    if (!window.CanBus.isOpen()) return "ERROR: not connected";
    const e = await S().login(false);
    return e ? S().fmtErr(e) : "OK, access level 0";
  }

  const CLUSTER_TX = 0x743;
  const CLUSTER_RX = 0x763;

  async function clusterStep(name, bytes) {
    const r = await diagRequest(CLUSTER_TX, CLUSTER_RX, bytes);
    const text = r.ok ? bytesHex(r.data) + describeReply(r.data) : `ERROR: ${r.error}`;
    print(`${name}: ${bytesHex(bytes)} -> ${text}`);
    return r;
  }

  async function cmdDtc(args, name) {
    const mode = (args[0] || "").toUpperCase();
    if (!window.CanBus.isOpen()) return "ERROR: not connected";
    if (mode === "CLEAR") {
      await clusterStep(name, [0x10, 0xc0]);
      const r = await clusterStep(name, [0x14, 0xff, 0xff, 0xff]);
      await clusterStep(name, [0x10, 0x81]);
      return r.ok && r.data[0] === 0x54 ? "cleared" : "ERROR: not cleared";
    }
    if (mode === "UDS") {
      await clusterStep(name, [0x10, 0x03]);
      const r = await clusterStep(name, [0x19, 0x02, 0xff]);
      await clusterStep(name, [0x10, 0x01]);
      if (!r.ok || r.data[0] !== 0x59) return "ERROR: no fault list";
      const d = D().decodeUdsDtcs(r.data);
      print(`${name}: ${d.dtcs.length} fault code(s), availability mask 0x${hex(d.mask ?? 0, 2)}`);
      for (const x of d.dtcs) print(`  ${x.code}  status 0x${hex(x.status, 2)} ${x.bits.join(" ")}`);
      return undefined;
    }
    if (mode) throw new ArgError(`use "dtc", "dtc uds" or "dtc clear"`);
    await clusterStep(name, [0x10, 0xc0]);
    const r = await clusterStep(name, [0x21, 0x13]);
    await clusterStep(name, [0x10, 0x81]);
    if (!r.ok || r.data[0] !== 0x61) return "ERROR: no fault block";
    const entries = D().decodeClusterBlock(r.data.slice(2));
    const stored = entries.filter((e) => !e.empty);
    print(`${name}: ${stored.length} stored fault(s), ${stored.filter((e) => e.present).length} present now`);
    if (r.data.length !== 112) print(`${name}: WARNING: block is ${r.data.length - 2} bytes, expected 110`);
    for (const e of stored) {
      print(`  #${String(e.slot).padStart(2, "0")} ECU ${e.ecu} / DTC ${e.dtc}  ${e.flags.join(" ") || "-"}  rev${e.revision}`);
      print(`      ${e.odometerKm} km, speed ${e.speedKph === null ? "n/a" : e.speedKph + " km/h"}, SOC ${e.socPct} %, 12 V ${e.batt12V} V, ignition cycle ${e.ignitionCycle}, time counter ${e.timeCounter}`);
      print(`      raw ${bytesHex(e.raw)}`);
    }
    return undefined;
  }

  async function cmdVin(args, name) {
    if (!window.CanBus.isOpen()) return "ERROR: not connected";
    await clusterStep(name, [0x10, 0xc0]);
    const r = await clusterStep(name, [0x21, 0x81]);
    await clusterStep(name, [0x10, 0x81]);
    if (!r.ok || r.data[0] !== 0x61) return "ERROR: no VIN";
    return String.fromCharCode(...r.data.slice(2, 19));
  }

  async function readValue(idx, sub) {
    const e = await S().readsdo(idx, sub);
    if (e) throw new Error(S().fmtErr(e).trim());
    return S().sdo.data;
  }

  async function writeSelector(idx, sub, v) {
    const e = await S().writesdo(idx, sub, v);
    if (e) throw new Error(S().fmtErr(e).trim());
  }

  async function controllerText(id) {
    await writeSelector(0x5610, 0x01, id);
    const r = await S().readsdoBuf(0x5610, 0x02, 139);
    if (r.err) return "";
    return String.fromCharCode(...r.bytes).replace(/\0+$/, "").trim();
  }

  function faultLabel(id) {
    const f = D().faultInfo(id);
    return `0x${hex(id, 4)} ${f.severity}: ${f.message}`;
  }

  async function cmdFaults(args, name) {
    const cnt = await readValue(0x5300, 0x01);
    print(`${name}: ${cnt} active fault(s)`);
    for (let n = 0; n < cnt && n < 32; n++) {
      await writeSelector(0x5300, 0x02, n);
      const id = await readValue(0x5300, 0x03);
      const text = await controllerText(id);
      print(`  #${n} ${faultLabel(id)}${text ? `  [controller: "${text}"]` : ""}`);
    }
    if (cnt) {
      const main = await readValue(0x5320, 0x00);
      print(`  main fault (0x5320): ${faultLabel(main)}`);
    }
    return undefined;
  }

  async function cmdFaultText(args) {
    const id = parseHexArg(args[0], "fault ID");
    const text = await controllerText(id);
    const f = D().faultInfo(id);
    return `0x${hex(id, 4)}="${text}"  (table: ${f.severity}: ${f.message}${f.description ? ". " + f.description : ""})`;
  }

  async function cmdLogs(args, name) {
    const which = (args[0] || "fault").toLowerCase();
    const start = parseDecArg(args[1], 0);
    const hours = await readValue(0x5200, 0x01);
    const minsec = await readValue(0x5200, 0x02);
    print(`${name}: controller key-on clock ${hours} h, min/sec byte ${minsec}`);
    if (which === "fault" || which === "system") {
      const [cntIdx, selIdx, recIdx] = which === "fault" ? [0x4110, 0x4111, 0x4112] : [0x4100, 0x4101, 0x4102];
      const cnt = await readValue(cntIdx, 0x02);
      print(`${name}: ${which} log, ${cnt} entr${cnt === 1 ? "y" : "ies"}`);
      for (let n = start; n < cnt && n < start + 64; n++) {
        await writeSelector(selIdx, 0x00, n);
        const v = [];
        for (let s = 1; s <= 6; s++) v.push(await readValue(recIdx, s));
        print(`  #${String(n).padStart(2, "0")} ${faultLabel(v[0])}  at ${v[1]} h, min/sec ${v[2]}, data ${v[3]} ${v[4]} ${v[5]}`);
      }
      return undefined;
    }
    if (which === "counters") {
      print(`${name}: event counters`);
      for (let n = 0; n < 10; n++) {
        let id;
        try { id = await readValue(0x4201 + n, 0x01); } catch { break; }
        const v = [];
        for (const s of [0x02, 0x03, 0x04, 0x05, 0x06]) v.push(await readValue(0x4201 + n, s));
        print(`  #${n} ${faultLabel(id)}  count ${v[4]}, first ${v[0]} h ${v[1]}, last ${v[2]} h ${v[3]}`);
      }
      return undefined;
    }
    if (which === "minmax") {
      const s16 = (x) => (x > 0x7fff ? x - 0x10000 : x);
      for (let n = 0; n < 2; n++) {
        const v = [];
        for (const s of [0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x0a, 0x0b, 0x0c, 0x0d]) v.push(await readValue(0x4300 + n, s));
        print(`  #${n} battery V ${v[0]}..${s16(v[1])}, capacitor V ${s16(v[2])}..${s16(v[3])}, motor current ${s16(v[4])}..${s16(v[5])}, motor speed ${s16(v[6])}..${s16(v[7])}, device temp ${s16(v[8])}..${s16(v[9])} (raw)`);
      }
      return undefined;
    }
    throw new ArgError(`use "logs fault", "logs system", "logs counters" or "logs minmax"`);
  }

  function cmdEmcy(args) {
    G().emcyMonitor = onOff(args, G().emcyMonitor);
    return G().emcyMonitor ? "ON: EMCY frames are shown" : "OFF";
  }

  function cmdStatus() {
    const g = G();
    const nmt = { 0: "boot-up", 4: "stopped", 5: "operational", 127: "pre-operational" };
    [
      `connection: ${g.transportName}${g.adapterVersion !== "-" ? ` (${g.adapterVersion})` : ""}`,
      `writes: ${g.writesEnabled ? "on" : "off"}, autologin: ${g.loginBeforeRead ? "on" : "off"}, emcy: ${g.emcyMonitor ? "on" : "off"}`,
      `diag address: ${hex(g.diagTxId, 3)} ${hex(g.diagRxId, 3)}`,
      `SEVCON: ${g.sevconNmtState === null ? "no heartbeat seen" : nmt[g.sevconNmtState] ?? `state 0x${hex(g.sevconNmtState, 2)}`}` +
        `, ${g.sevconTypeKnown ? `Twizy ${g.sevconType ? 45 : 80}` : "type unknown"}` +
        `${g.sevconFirmware ? `, firmware ${g.sevconFirmware}` : ""}` +
        `${g.sevconLoginLevel !== null ? `, access level ${g.sevconLoginLevel}` : ""}`,
      `profile: ${T().info()}`,
    ].forEach((l) => print(`STATUS: ${l}`));
    return undefined;
  }

  // ---------------------------------------------------------------- passive monitor
  const NMT_NAMES = { 0: "boot-up", 4: "stopped", 5: "operational", 127: "pre-operational" };
  let monitorStarted = false;

  function startMonitor() {
    if (monitorStarted) return;
    monitorStarted = true;
    window.CanBus.addListener((f) => {
      const node = window.APP_CONFIG.sevcon.nodeId;
      const g = G();
      if (f.id === 0x700 + node && f.data.length >= 1) {
        const state = f.data[0] & 0x7f;
        g.sevconLastHeartbeat = f.time ?? Date.now();
        if (state !== g.sevconNmtState) {
          g.sevconNmtState = state;
          if (g.emcyMonitor) print(`NMT: SEVCON ${NMT_NAMES[state] ?? `state 0x${hex(state, 2)}`}`);
        }
      } else if (f.id === 0x80 + node && f.data.length >= 5) {
        const code = f.data[0] | (f.data[1] << 8);
        const reg = f.data[2];
        const id = f.data[3] | (f.data[4] << 8);
        const extra = f.data.slice(5);
        g.lastEmcy = { code, reg, id, extra, time: Date.now() };
        if (!g.emcyMonitor) return;
        if (code === 0) print(`EMCY: error reset${id ? ` (${faultLabel(id)})` : ""}`);
        else print(`EMCY: ${faultLabel(id)}  (error code 0x${hex(code, 4)}, register 0x${hex(reg, 2)}, data ${bytesHex(extra) || "-"})`);
      }
    });
  }

  window.Cli = {
    exec,
    enqueue,
    print,
    setOutput(fn) { output = fn; },
    startMonitor,
    COMMANDS,
    parseHexString,
  };
})();
