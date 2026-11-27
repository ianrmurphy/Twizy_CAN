// Offline tests: run the CLI against the built-in simulator in Node (no browser, no adapter).
//   node pwa/test/run_tests.js
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const SCRIPTS = [
  "config.js", "globals.js", "sevcon-faults.js", "sim-dictionary.js", "canbus.js",
  "diag-tables.js", "slcan.js", "sdo.js", "isotp.js", "tuning.js", "cli.js", "sim.js",
];

function makeContext() {
  const store = {};
  const ctx = {
    console, setTimeout, clearTimeout, setInterval, clearInterval, performance,
    btoa, atob, TextEncoder, TextDecoder, Event,
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
    },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of SCRIPTS) vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: f });
  return ctx;
}

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failed++;
    console.log(`  FAIL ${name}${detail ? `\n       ${detail}` : ""}`);
  }
}

async function main() {
  const w = makeContext();
  w.APP_CONFIG.sevcon.sdoTimeoutMs = 80;
  const out = [];
  w.Cli.setOutput((l) => out.push(l));
  w.Sdo.onNotify((l) => out.push(l));
  w.Tuning.init();
  w.Cli.startMonitor();
  const sim = w.Simulator.create({ latencyMs: 0 });
  sim.start();

  async function run(line) {
    const from = out.length;
    for (const part of line.split(";")) if (part.trim()) await w.Cli.enqueue(part.trim());
    await new Promise((r) => setTimeout(r, 5));
    return out.slice(from);
  }
  const has = (lines, re) => lines.some((l) => re.test(l));
  const val = (i, s) => sim.value(i, s);

  console.log("SLCAN frame parser");
  const pf = w.Slcan.parseFrame;
  let f = pf("t5818431810022D301207");
  check("standard frame", f && f.id === 0x581 && f.data.length === 8 && f.data[4] === 0x2d && !f.ext);
  f = pf("t70110513A4");
  check("frame with a timestamp suffix", f && f.id === 0x701 && f.data.length === 1 && f.data[0] === 0x05);
  f = pf("T18DAF1103021113");
  check("extended frame", f && f.id === 0x18daf110 && f.ext && f.data.join(",") === "2,17,19");
  check("frame shorter than its DLC rejected", pf("T18DAF1108021113") === null);
  check("short or bad lines rejected", pf("t58") === null && pf("t5819") === null && pf("x123") === null);

  console.log("SEVCON registers");
  let o = await run("r 1018 02");
  check("login message on first read", has(o, /^Logged into SEVCON, car type: Twizy80$/), o.join(" | "));
  check("r 1018 02 output format", has(o, /^R:  SDO 0x1018\.02: 0x0712302D = 118632493$/), o.join(" | "));
  o = await run("rs 100a 00");
  check("rs 100a 00 reads the firmware string", has(o, /^RS: 0x100A\.00=0712\.0002$/), o.join(" | "));
  o = await run("rs 1008 00");
  check("segmented string read (device name)", has(o, /^RS: 0x1008\.00=Gen4 \(Renault Twizy\)/), o.join(" | "));
  o = await run("r 100a 00");
  check("numeric read of a string object reports a segmented transfer", has(o, /^R:  ERROR 0004/), o.join(" | "));
  o = await run("r 1234 00");
  check("missing object gives an abort", has(o, /OBJECT DOES NOT EXIST/), o.join(" | "));

  console.log("Write guard");
  o = await run("w 2920 03 200");
  check("writes refused while writes are off", has(o, /refused/) && val(0x2920, 3) === 182, o.join(" | "));
  o = await run("w 5300 02 0");
  check("selector write allowed while writes are off", has(o, /^W: OLD: SDO 0x5300\.02/), o.join(" | "));
  o = await run("dr 14FFFFFF");
  check("dr clear-codes request refused while writes are off", has(o, /refused/), o.join(" | "));
  o = await run("writes on");
  check("writes on", has(o, /^WRITES: ON/));
  o = await run("w 2920 03 200");
  check("w shows old and new value", has(o, /^W: OLD: SDO 0x2920\.03: 0x00B6 = 182 => NEW: 200$/) && val(0x2920, 3) === 200, o.join(" | "));
  o = await run("wo 2920 03 182");
  check("wo output", has(o, /^WO: OK:  SDO 0x2920\.03/) && val(0x2920, 3) === 182, o.join(" | "));
  o = await run("w 2920 03 -1");
  check("negative write value refused", has(o, /two's complement/), o.join(" | "));

  console.log("Pre-op, faults and EMCY");
  o = await run("p");
  check("p enters pre-op", has(o, /^P: OK$/) && sim.state.nmt === 127, o.join(" | "));
  check("EMCY 0x4681 shown", has(o, /^EMCY: 0x4681 Warning: Unit in preoperational/), o.join(" | "));
  o = await run("faults");
  check("faults lists the pre-op fault with controller text",
    has(o, /^FAULTS: 1 active fault\(s\)$/) && has(o, /#0 0x4681 Warning: Unit in preoperational {2}\[controller: "Unit in preoperational"\]/), o.join(" | "));
  o = await run("o");
  check("o returns to operational and EMCY reset", has(o, /^O: OK$/) && has(o, /^EMCY: error reset/) && sim.state.nmt === 5, o.join(" | "));
  o = await run("ftext 4981");
  check("ftext", has(o, /^FTEXT: 0x4981="Throttle Fault"/), o.join(" | "));
  o = await run("logs fault");
  check("fault log walk", has(o, /fault log, 3 entries/) && has(o, /#00 0x4681 Warning: Unit in preoperational {2}at 12 h/), o.join(" | "));
  o = await run("logs counters");
  check("event counters", has(o, /#0 0x488E Drive inhibit: Mom dir fault {2}count 65/), o.join(" | "));
  o = await run("logs minmax");
  check("min/max monitor", has(o, /#0 battery V 331\.\.929/), o.join(" | "));

  console.log("Tuning macros");
  o = await run("speed 100 110");
  check("speed: power cycle message", has(o, /^SPEED: OK, power cycle to activate!$/), o.join(" | "));
  check("speed: forward rpm 9062, reverse 900", val(0x2920, 5) === 9062 && val(0x2920, 6) === 900);
  check("speed: warn on 9949 / off 9399", val(0x3813, 0x34) === 9949 && val(0x3813, 0x3c) === 9399);
  check("speed: braking points", val(0x3813, 0x33) === 9462 && val(0x3813, 0x35) === 9862 && val(0x3813, 0x3b) === 10312
    && val(0x3813, 0x2d) === 11812 && val(0x4624, 0) === 12812);
  check("speed: controller back in operational", sim.state.nmt === 5);
  check("speed: power map ends at the new max rpm", val(0x4611, 0x12) === 9062, `0x4611.12 = ${val(0x4611, 0x12)}`);
  o = await run("power 120 120 120");
  check("power: torque 66000 mNm", val(0x6076, 0) === 66000 && val(0x2916, 1) === 66000);
  check("power: motor power 5506", val(0x3813, 0x23) === 5506, `0x3813.23 = ${val(0x3813, 0x23)}`);
  const trq = [];
  const rpm = [];
  for (let i = 0; i < 9; i++) { trq.push(val(0x4611, 1 + 2 * i)); rpm.push(val(0x4611, 2 + 2 * i)); }
  // hand-calculated from the Twizy-Cfg formulas: rpm0 = 2115, trq = 1056, point 3 = 918 @ 2446 rpm
  check("power: constant-torque part and first power point", val(0x4611, 3) === 1056 && val(0x4611, 4) === 2115
    && val(0x4611, 5) === 918 && val(0x4611, 6) === 2446, `${val(0x4611, 3)} ${val(0x4611, 4)} ${val(0x4611, 5)} ${val(0x4611, 6)}`);
  check("power: map torque falls and rpm rises", trq.every((t, i) => i < 2 || t <= trq[i - 1]) && rpm.every((r, i) => i === 0 || r >= rpm[i - 1]),
    `trq ${trq} rpm ${rpm}`);
  check("power: default flux map kept at 120 % torque", val(0x4610, 0x11) === 1122, `0x4610.11 = ${val(0x4610, 0x11)}`);
  o = await run("power 140 120 120 110");
  check("power: extended flux map above the default map torque", val(0x4610, 0x11) === 2240 && val(0x6075, 0) === 495000, o.join(" | "));
  await run("power 120 120 120");
  o = await run("recup 30 40; drive 90; smooth 50; ramps 50 30 25 45 45; rampl 40 40");
  check("recup / drive / smooth / ramps / rampl", val(0x2920, 3) === 303 && val(0x2920, 4) === 404 && val(0x2920, 1) === 900
    && val(0x290a, 1) === 6 && val(0x290a, 3) === 571 && val(0x291c, 2) === 500 && val(0x2920, 0x0f) === 8000, o.join(" | "));
  o = await run("tsmap D 100@40 90@50 80@60 70@70");
  check("tsmap D: points placed in a safe order", has(o, /^TSMAP: OK$/) && val(0x3813, 0x25) === 3636 && val(0x3813, 0x27) === 4487
    && val(0x3813, 0x29) === 5400 && val(0x3813, 0x2b) === 6363 && val(0x3813, 0x26) === 29490, o.join(" | "));
  o = await run("tsmap D 100@60 100@40");
  check("tsmap with falling speeds is refused", has(o, /^TSMAP: MAP D ERROR 003F INVALID PARAM 15$/), o.join(" | "));
  o = await run("tsmap 100 80");
  check("tsmap needs the map letters first", has(o, /first argument must be the maps/), o.join(" | "));
  o = await run("brakelight 60 50");
  check("brakelight sets levels and control bit", val(0x3813, 6) === 614 && val(0x3813, 5) === 512 && (val(0x2910, 1) & 0x2000) !== 0);
  o = await run("info");
  check("info shows the working set", has(o, /^INFO: #0\/WS SPEED 100 110 POWER 120 120 120 -1 DRIVE 90 -1 -1 RECUP 30 40 -1 -1 RAMPS 50 30 25 45 45 SMOOTH 50$/), o.join(" | "));
  o = await run("power 300");
  check("value above profile range refused", has(o, /out of range/), o.join(" | "));

  console.log("Profiles");
  o = await run("save 1");
  check("save 1", has(o, /^SAVE: OK saved as #1$/));
  o = await run("get 1");
  const b64 = (o.find((l) => l.startsWith("GET: #1= ")) || "").slice(9);
  check("get 1 returns 64 base64 characters", b64.length === 64, o.join(" | "));
  const writesBefore = sim.state.writes.length;
  o = await run("reset");
  check("reset applies defaults", has(o, /^RESET: WS OK: SPEED -1 -1 POWER -1 -1 -1 -1 DRIVE -1 -1 -1 RECUP -1 -1 -1 -1$/), o.join(" | "));

  // every SDO-list register that the reset wrote must be back at its Twizy 80 default
  const written = new Set(sim.state.writes.slice(writesBefore).map(([i, s]) => `${i}.${s}`));
  const sdoList = fs.readFileSync(path.join(ROOT, "..", "sources", "05_Twizy-Cfg_SEVCON-CANopen", "csv", "Twizy-SDO-List__Tabelle1.csv"), "utf8")
    .split(/\r?\n/).slice(1).filter(Boolean).map((l) => l.split(","));
  const mismatches = [];
  let compared = 0;
  for (const [idx, sub, def80] of sdoList) {
    if (!idx || !def80 || !/^\d+$/.test(def80)) continue;
    const i = parseInt(idx, 16);
    const s = parseInt(sub, 16);
    if (!written.has(`${i}.${s}`)) continue;
    compared++;
    if (val(i, s) !== parseInt(def80, 10)) mismatches.push(`${idx}.${sub}=${val(i, s)} (default ${def80})`);
  }
  check(`reset writes Twizy 80 defaults to all ${compared} SDO-list registers it touches`, compared > 40 && mismatches.length === 0, mismatches.join(", "));
  const pmap = [];
  for (let i = 1; i <= 18; i++) pmap.push(val(0x4611, i));
  check("reset restores the default power map", pmap.join(",") === w.Tuning.PARAMS[0].DefaultPMAP.join(","), pmap.join(","));

  o = await run("load 1");
  check("load 1 re-applies the saved profile", has(o, /^LOAD: #1 OK: SPEED 100 110 POWER 120 120 120 -1/) && val(0x2920, 5) === 9062, o.join(" | "));
  o = await run(`set 0 3m9wg295ABozAAAAAAAAAAAuOkVbZVNFNRUrRVtlNSMbJGUAAAABAABlZQAAAAAA`);
  check("set with the Twizy-Cfg README example profile", has(o, /^SET: WS OK: SPEED/), o.join(" | "));
  o = await run("set 2 AAAA");
  check("set with a bad checksum is refused", has(o, /wrong checksum/), o.join(" | "));
  sim.setInGo(true);
  o = await run("load 0");
  check("apply while in GO reports partial success", has(o, /^LOAD: #0 PARTIAL: retry at stop!/), o.join(" | "));
  sim.setInGo(false);
  o = await run("speed 90");
  check("pre-op command fails cleanly in GO? (not in GO now: succeeds)", has(o, /^SPEED: OK/), o.join(" | "));
  sim.setInGo(true);
  o = await run("speed 90");
  check("pre-op command refused in GO", has(o, /^SPEED: ERROR 002\d NOT IN STOP .*CANNOT GO PRE-OP$/), o.join(" | "));
  sim.setInGo(false);
  await run("reset");

  console.log("Cluster diagnostics");
  o = await run("dtc");
  check("dtc: 6 stored, 2 present", has(o, /^DTC: 6 stored fault\(s\), 2 present now$/), o.join(" | "));
  check("dtc: first slot decoded", has(o, /#01 ECU 4 \/ DTC 1 {2}FailPresent G1 Memorize {2}rev0/) && has(o, /50438 km, speed n\/a, SOC 94 %, 12 V 13 V/), o.join(" | "));
  o = await run("dtc uds");
  check("dtc uds", has(o, /U0100-00 {2}status 0x09 testFailed confirmed/), o.join(" | "));
  o = await run("vin");
  check("vin", has(o, /^VIN: VF1SIM00000000001$/), o.join(" | "));
  o = await run("da 743 763; dr 2180");
  check("dr waits through response pending", has(o, /response pending/) && has(o, /^DR: 6180/), o.join(" | "));
  o = await run("da 601 581");
  check("da refuses IDs outside 700..7FF", has(o, /outside the diagnostic range/), o.join(" | "));
  o = await run("dr 211");
  check("dr odd-length hex", has(o, /invalid hex string length/), o.join(" | "));
  o = await run("dr 2199");
  check("dr negative reply decoded", has(o, /^DR: 7F2131 \(refused: requestOutOfRange\)$/), o.join(" | "));
  o = await run("dtc clear");
  check("dtc clear (writes on) empties the block", has(o, /^DTC: cleared$/), o.join(" | "));
  o = await run("dtc");
  check("dtc after clear: none stored", has(o, /^DTC: 0 stored fault\(s\)/), o.join(" | "));

  console.log("Options and errors");
  o = await run("logout; autologin off");
  check("logout and autologin off", has(o, /^LOGOUT: OK, access level 0$/) && has(o, /^AUTOLOGIN: OFF/), o.join(" | "));
  o = await run("r 1018 02");
  check("read without login", !has(o, /Logged into/) && has(o, /= 118632493$/), o.join(" | "));
  o = await run("w 2920 03 190");
  check("writes still log in (access level 4)", has(o, /Logged into SEVCON/) && val(0x2920, 3) === 190, o.join(" | "));
  await run("w 2920 03 182; autologin on");
  o = await run("bogus");
  check("unknown command", has(o, /^BOGUS: Unknown command/));
  w.APP_CONFIG.sevcon.nodeId = 2;
  o = await run("r 1018 02");
  check("no reply gives SEVCON OFFLINE", has(o, /SEVCON OFFLINE/), o.join(" | "));
  w.APP_CONFIG.sevcon.nodeId = 1;
  sim.stop();
  o = await run("r 1018 02");
  check("not connected", has(o, /^R: ERROR: not connected$/), o.join(" | "));

  console.log(failed ? `\n${passed} passed, ${failed} FAILED` : `\nALL PASSED (${passed})`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
