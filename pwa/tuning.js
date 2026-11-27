// SEVCON tuning macros and profiles, ported from Twizy-Cfg Tuning.ino / TwizyCfg.ino
// (Michael Balzer, LGPL-3.0), which is a port of the OVMS Twizy firmware.
// Integer arithmetic follows the Arduino original (16-bit UINT where the original uses it).
//
// Deliberate differences from the original:
//  - tsmap gives up after 10 passes instead of looping forever when points can't be placed;
//  - applying a profile while pre-op mode is impossible reports "PARTIAL: retry at stop!"
//    (the original overwrote that error and reported full success);
//  - profiles are kept in browser storage instead of the Arduino EEPROM.
(function () {
  const G = () => window.AppGlobals;
  const S = () => window.Sdo;
  const ERR = () => window.Sdo.ERR;

  const u16 = (v) => (Math.trunc(v) & 0xffff) >>> 0;
  const trunc = Math.trunc;

  // ---------------------------------------------------------------- model parameters
  const PARAMS = [
    { // Twizy 80
      DefaultKphMax: 80, DefaultRpmMax: 7250, DefaultRpmRev: 900,
      DeltaBrkStart: 400, DeltaBrkEnd: 800, DeltaBrkDown: 1250,
      DefaultKphWarn: 89, DefaultRpmWarn: 8050, DeltaWarnOff: 550,
      DefaultTrq: 55000, DefaultTrqRated: 57000, DefaultTrqLim: 70125, DeltaMapTrq: 0,
      DefaultCurrLim: 450000, DefaultCurrStatorMax: 450, BoostCurr: 540,
      DefaultFMAP: [964, 9728, 1122, 9984], ExtendedFMAP: [1122, 10089, 2240, 11901],
      DefaultPwrLo: 12182, DefaultPwrLoLim: 17000, DefaultPwrHi: 13000, DefaultPwrHiLim: 17000,
      DefaultMaxMotorPwr: 4608,
      DefaultRecup: 182, DefaultRecupPrc: 18,
      DefaultRampStart: 400, DefaultRampStartPrm: 40, DefaultRampAccel: 2500, DefaultRampAccelPrc: 25,
      DefaultPMAP: [880, 0, 880, 2115, 659, 2700, 608, 3000, 516, 3500, 421, 4500, 360, 5500, 307, 6500, 273, 7250],
      DefaultMapSpd: [3000, 3500, 4500, 6000],
    },
    { // Twizy 45
      DefaultKphMax: 45, DefaultRpmMax: 5814, DefaultRpmRev: 1307,
      DeltaBrkStart: 686, DeltaBrkEnd: 1386, DeltaBrkDown: 2686,
      DefaultKphWarn: 56, DefaultRpmWarn: 7200, DeltaWarnOff: 900,
      DefaultTrq: 32500, DefaultTrqRated: 33000, DefaultTrqLim: 36000, DeltaMapTrq: 500,
      DefaultCurrLim: 270000, DefaultCurrStatorMax: 290, BoostCurr: 330,
      DefaultFMAP: [480, 8192, 576, 8960], ExtendedFMAP: [656, 9600, 1328, 11901],
      DefaultPwrLo: 7050, DefaultPwrLoLim: 10000, DefaultPwrHi: 7650, DefaultPwrHiLim: 10000,
      DefaultMaxMotorPwr: 2688,
      DefaultRecup: 209, DefaultRecupPrc: 21,
      DefaultRampStart: 300, DefaultRampStartPrm: 30, DefaultRampAccel: 2083, DefaultRampAccelPrc: 21,
      DefaultPMAP: [520, 0, 520, 2050, 437, 2500, 363, 3000, 314, 3500, 279, 4000, 247, 4500, 226, 5000, 195, 6000],
      DefaultMapSpd: [4357, 5083, 6535, 8714],
    },
  ];
  const CFG = () => PARAMS[G().sevconType] || PARAMS[0];
  const PMAP_FIB = [1, 2, 3, 5, 8, 13, 21];

  function scale(deflt, from, to, min, max) {
    if (to === from) return deflt;
    const val = Math.floor((deflt * to) / from);
    if (val < min) return min;
    if (val > max) return max;
    return val;
  }

  const rd = (i, s) => S().readsdo(i, s);
  const wr = (i, s, v) => S().writesdo(i, s, v);
  const data = () => S().sdo.data;

  // ---------------------------------------------------------------- power map (0x4611 / 0x4610)
  async function makepowermap() {
    const c = CFG();
    const g = G();
    let e;
    if (g.maxRpm === c.DefaultRpmMax && g.maxTrq === c.DefaultTrq
      && g.maxPwrLo === c.DefaultPwrLo && g.maxPwrHi === c.DefaultPwrHi) {
      for (let i = 0; i < 18; i++) if ((e = await wr(0x4611, 0x01 + i, c.DefaultPMAP[i]))) return e;
      for (let i = 0; i < 4; i++) if ((e = await wr(0x4610, 0x0f + i, c.DefaultFMAP[i]))) return e;
    } else {
      const rpm0 = u16(Math.floor((g.maxPwrLo * 9549 + Math.floor(g.maxTrq / 2)) / g.maxTrq));
      let trq = u16(Math.floor((g.maxTrq * 16 + 500) / 1000));
      if ((e = await wr(0x4611, 0x01, trq))) return e;
      if ((e = await wr(0x4611, 0x02, 0))) return e;
      if ((e = await wr(0x4611, 0x03, trq))) return e;
      if ((e = await wr(0x4611, 0x04, rpm0))) return e;

      const fmap = trq > c.DefaultFMAP[2] ? c.ExtendedFMAP : c.DefaultFMAP;
      for (let i = 0; i < 4; i++) if ((e = await wr(0x4610, 0x0f + i, fmap[i]))) return e;

      const rpmD = g.maxRpm > rpm0 ? Math.floor((g.maxRpm - rpm0 + (PMAP_FIB[6] >> 1)) / PMAP_FIB[6]) : 0;
      const pwrD = trunc((g.maxPwrHi - g.maxPwrLo + (PMAP_FIB[5] >> 1)) / PMAP_FIB[5]);
      for (let i = 0; i < 7; i++) {
        const rpm = i < 6 ? u16(rpm0 + PMAP_FIB[i] * rpmD) : g.maxRpm;
        const pwr = i < 5 ? u16(g.maxPwrLo + PMAP_FIB[i] * pwrD) : g.maxPwrHi;
        trq = u16(Math.floor((Math.floor((pwr * 9549 + (rpm >> 1)) / rpm) * 16 + 500) / 1000));
        if ((e = await wr(0x4611, 0x05 + (i << 1), trq))) return e;
        if ((e = await wr(0x4611, 0x06 + (i << 1), rpm))) return e;
      }
    }
    if ((e = await wr(0x4641, 0x01, 1))) return e; // commit map changes
    await S().delay(50);
    return 0;
  }

  // the controller doesn't store max power: derive it from the power map points
  async function readmaxpwr() {
    const c = CFG();
    const g = G();
    let e;
    if (g.maxPwrLo === 0) {
      if ((e = await rd(0x4611, 0x04))) return e;
      const rpm = data();
      if ((e = await rd(0x4611, 0x03))) return e;
      if (data() === c.DefaultPMAP[2] && rpm === c.DefaultPMAP[3]) g.maxPwrLo = c.DefaultPwrLo;
      else g.maxPwrLo = u16(Math.floor((Math.floor((data() * 1000) / 16) * rpm + (9549 >> 1)) / 9549));
    }
    if (g.maxPwrHi === 0) {
      if ((e = await rd(0x4611, 0x12))) return e;
      const rpm = data();
      if ((e = await rd(0x4611, 0x11))) return e;
      if (data() === c.DefaultPMAP[16] && rpm === c.DefaultPMAP[17]) g.maxPwrHi = c.DefaultPwrHi;
      else g.maxPwrHi = u16(Math.floor((Math.floor((data() * 1000) / 16) * rpm + (9549 >> 1)) / 9549));
    }
    return 0;
  }

  // ---------------------------------------------------------------- macros
  async function speed(maxKph, warnKph) {
    const c = CFG();
    const g = G();
    let e;
    if (maxKph === -1) maxKph = c.DefaultKphMax;
    else if (maxKph < 6) return ERR().Range + 1;
    if (warnKph === -1) warnKph = c.DefaultKphWarn;
    else if (warnKph < 6) return ERR().Range + 2;

    if (g.maxTrq === 0) {
      if ((e = await rd(0x6076, 0x00))) return e;
      g.maxTrq = data() - c.DeltaMapTrq;
    }
    if ((e = await readmaxpwr())) return e;

    let rpm = u16(scale(c.DefaultRpmWarn, c.DefaultKphWarn, warnKph, 400, 65535));
    if ((e = await wr(0x3813, 0x34, rpm))) return e;                     // STOP lamp on
    if ((e = await wr(0x3813, 0x3c, u16(rpm - c.DeltaWarnOff)))) return e; // STOP lamp off

    rpm = u16(scale(c.DefaultRpmMax, c.DefaultKphMax, maxKph, 400, 65535));
    if ((e = await wr(0x2920, 0x05, rpm))) return e;                     // forward rpm
    if ((e = await wr(0x2920, 0x06, Math.min(rpm, c.DefaultRpmRev)))) return e; // reverse rpm
    if ((e = await wr(0x3813, 0x33, u16(rpm + c.DeltaBrkStart)))) return e;     // neutral braking start
    if ((e = await wr(0x3813, 0x35, u16(rpm + c.DeltaBrkEnd)))) return e;       // neutral braking end
    if ((e = await wr(0x3813, 0x3b, u16(rpm + c.DeltaBrkDown)))) return e;      // drive brakedown trigger
    if ((e = await wr(0x3813, 0x2d, u16(rpm + c.DeltaBrkDown + 1500)))) return e; // neutral max speed
    if ((e = await wr(0x4624, 0x00, u16(rpm + c.DeltaBrkDown + 2500)))) return e; // severe overspeed fault
    g.maxRpm = rpm;
    return 0;
  }

  async function power(trqPrc, pwrLoPrc, pwrHiPrc, currPrc) {
    const c = CFG();
    const g = G();
    let e;
    let limited = false;
    if (currPrc === -1) { currPrc = 100; limited = true; }
    else if (currPrc < 10 || currPrc > 123) return ERR().Range + 4;
    if (trqPrc === -1) trqPrc = 100;
    else if (trqPrc < 10 || (limited && trqPrc > 130)) return ERR().Range + 1;
    if (pwrLoPrc === -1) pwrLoPrc = 100;
    else if (pwrLoPrc < 10 || (limited && pwrLoPrc > 139)) return ERR().Range + 2;
    if (pwrHiPrc === -1) pwrHiPrc = 100;
    else if (pwrHiPrc < 10 || (limited && pwrHiPrc > 130)) return ERR().Range + 3;

    if (g.maxRpm === 0) {
      if ((e = await rd(0x2920, 0x05))) return e;
      g.maxRpm = u16(data());
    }
    if ((e = await wr(0x4641, 0x02, scale(c.DefaultCurrStatorMax, 100, currPrc, 0, c.BoostCurr)))) return e;
    if ((e = await wr(0x6075, 0x00, scale(c.DefaultCurrLim, 100, currPrc, 0, c.BoostCurr * 1000)))) return e;

    g.maxTrq = scale(c.DefaultTrq, 100, trqPrc, 10000, limited ? c.DefaultTrqLim : 200000);
    if ((e = await wr(0x6076, 0x00, g.maxTrq + c.DeltaMapTrq))) return e;
    if ((e = await wr(0x2916, 0x01, trqPrc === 100 ? c.DefaultTrqRated : g.maxTrq + c.DeltaMapTrq))) return e;

    g.maxPwrLo = u16(scale(c.DefaultPwrLo, 100, pwrLoPrc, 500, limited ? c.DefaultPwrLoLim : 200000));
    g.maxPwrHi = u16(scale(c.DefaultPwrHi, 100, pwrHiPrc, 500, limited ? c.DefaultPwrHiLim : 200000));
    const motorPwr = pwrLoPrc === 100 && pwrHiPrc === 100
      ? c.DefaultMaxMotorPwr : trunc(Math.max(g.maxPwrLo, g.maxPwrHi) * 0.353);
    if ((e = await wr(0x3813, 0x23, motorPwr))) return e;
    return 0;
  }

  // map: "D" drive, "N" neutral, "B" footbrake; prc -1 = default, spd -1 = default
  async function tsmap(map, prc, spd) {
    const c = CFG();
    let e;
    if (map !== "D" && map !== "N" && map !== "B") return ERR().Range + 1;
    for (let i = 0; i < 4; i++) {
      if (prc[i] !== -1 && (prc[i] < 0 || prc[i] > 100)) return ERR().Range + 2 + i;
    }
    for (let i = 0; i < 4; i++) {
      if (spd[i] !== -1 && spd[i] < 0) return ERR().Range + 6 + i;
    }
    const base = map === "B" ? 0x07 : map === "N" ? 0x1b : 0x24;
    const refKph = [33, 39, 50, 66];
    const defSpdD = [3000, 3500, 4500, 6000];
    const defPrcNB = [32767, 26214, 16383, 6553];

    // adjust point by point so a new speed never conflicts with its neighbours
    let todo = 0x0f;
    for (let pass = 0; todo && pass < 10; pass++) {
      for (let p = 0; p < 4; p++) {
        const bit = 1 << p;
        if (!(todo & bit)) continue;
        let bndlo = 0;
        let bndhi = 65535;
        if (p > 0) {
          if ((e = await rd(0x3813, base + 2 * p - 1))) return e;
          bndlo = data();
        }
        if (p < 3) {
          if ((e = await rd(0x3813, base + 2 * p + 3))) return e;
          bndhi = data();
        }
        let val = spd[p] >= 0 ? scale(c.DefaultMapSpd[p], refKph[p], spd[p], 0, 65535)
          : (map === "D" ? defSpdD[p] : c.DefaultMapSpd[p]);
        if (val >= bndlo && val <= bndhi) {
          if ((e = await wr(0x3813, base + 2 * p + 1, val))) return e;
          val = prc[p] >= 0 ? scale(32767, 100, prc[p], 0, 32767) : (map === "D" ? 32767 : defPrcNB[p]);
          if ((e = await wr(0x3813, base + 2 * p, val))) return e;
          todo &= ~bit;
        }
      }
    }
    if (todo) return ERR().Range + 15; // points could not be ordered (speeds must rise)
    return 0;
  }

  async function drive(maxPrc /* , autodriveRef, autodriveMinPrc: not used without battery monitor */) {
    if (maxPrc === -1) maxPrc = 100;
    else if (maxPrc < 10 || maxPrc > 100) return ERR().Range + 1;
    return wr(0x2920, 0x01, Math.min(maxPrc * 10, 1000));
  }

  async function recup(neutralPrc, brakePrc /* , autorecupRef, autorecupMinPrc: not used */) {
    const c = CFG();
    let e;
    if (neutralPrc === -1) neutralPrc = c.DefaultRecupPrc;
    else if (neutralPrc < 0 || neutralPrc > 100) return ERR().Range + 1;
    if (brakePrc === -1) brakePrc = c.DefaultRecupPrc;
    else if (brakePrc < 0 || brakePrc > 100) return ERR().Range + 2;
    if ((e = await wr(0x2920, 0x03, scale(c.DefaultRecup, c.DefaultRecupPrc, neutralPrc, 0, 1000)))) return e;
    if ((e = await wr(0x2920, 0x04, scale(c.DefaultRecup, c.DefaultRecupPrc, brakePrc, 0, 1000)))) return e;
    return 0;
  }

  async function ramps(startPrm, accelPrc, decelPrc, neutralPrc, brakePrc) {
    const c = CFG();
    let e;
    if (startPrm === -1) startPrm = c.DefaultRampStartPrm;
    else if (startPrm < 1 || startPrm > 250) return ERR().Range + 1;
    if (accelPrc === -1) accelPrc = c.DefaultRampAccelPrc;
    else if (accelPrc < 1 || accelPrc > 100) return ERR().Range + 2;
    if (decelPrc === -1) decelPrc = 20;
    else if (decelPrc < 0 || decelPrc > 100) return ERR().Range + 3;
    if (neutralPrc === -1) neutralPrc = 40;
    else if (neutralPrc < 0 || neutralPrc > 100) return ERR().Range + 4;
    if (brakePrc === -1) brakePrc = 40;
    else if (brakePrc < 0 || brakePrc > 100) return ERR().Range + 5;
    if ((e = await wr(0x291c, 0x02, scale(c.DefaultRampStart, c.DefaultRampStartPrm, startPrm, 10, 10000)))) return e;
    if ((e = await wr(0x2920, 0x07, scale(c.DefaultRampAccel, c.DefaultRampAccelPrc, accelPrc, 10, 10000)))) return e;
    if ((e = await wr(0x2920, 0x0b, scale(2000, 20, decelPrc, 10, 10000)))) return e;
    if ((e = await wr(0x2920, 0x0d, scale(4000, 40, neutralPrc, 10, 10000)))) return e;
    if ((e = await wr(0x2920, 0x0e, scale(4000, 40, brakePrc, 10, 10000)))) return e;
    return 0;
  }

  async function rampl(accelPrc, decelPrc) {
    let e;
    if (accelPrc === -1) accelPrc = 30;
    else if (accelPrc < 1 || accelPrc > 100) return ERR().Range + 1;
    if (decelPrc === -1) decelPrc = 30;
    else if (decelPrc < 0 || decelPrc > 100) return ERR().Range + 2;
    if ((e = await wr(0x2920, 0x0f, scale(6000, 30, accelPrc, 0, 20000)))) return e;
    if ((e = await wr(0x2920, 0x10, scale(6000, 30, decelPrc, 0, 20000)))) return e;
    return 0;
  }

  async function smoothing(prc) {
    let e;
    if (prc === -1) prc = 70;
    else if (prc < 0 || prc > 100) return ERR().Range + 1;
    if ((e = await wr(0x290a, 0x01, 1 + trunc(prc / 10)))) return e;
    if ((e = await wr(0x290a, 0x03, scale(800, 70, prc, 0, 1000)))) return e;
    return 0;
  }

  // Needs a hardware modification to work: the SEVCON can't control the Twizy brake lights.
  async function brakelight(onLev, offLev) {
    let e;
    if (onLev === -1) onLev = 100;
    else if (onLev < 0 || onLev > 100) return ERR().Range + 1;
    if (offLev === -1) offLev = 100;
    else if (offLev < 0 || offLev > 100) return ERR().Range + 2;
    if (onLev < offLev) return ERR().Range + 3;
    if ((e = await wr(0x3813, 0x05, scale(1024, 100, offLev, 64, 1024)))) return e;
    if ((e = await wr(0x3813, 0x06, scale(1024, 100, onLev, 64, 1024)))) return e;
    if ((e = await rd(0x2910, 0x01))) return e;
    let v = data();
    if (onLev !== 100 || offLev !== 100) v |= 0x2000;
    else v &= ~0x2000;
    if ((e = await wr(0x2910, 0x01, v >>> 0))) return e;
    return 0;
  }

  // ---------------------------------------------------------------- profiles (48 bytes)
  const PROFILE_SIZE = 48;
  const FIELDS = {
    checksum: 0, speed: 1, warn: 2, torque: 3, power_low: 4, power_high: 5,
    drive: 6, neutral: 7, brake: 8,
    // tsmap[m] at 9 + 8*m: spd1..spd4, prc1..prc4 (m: 0 = D, 1 = N, 2 = B)
    ramp_start: 33, ramp_accel: 34, ramp_decel: 35, ramp_neutral: 36, ramp_brake: 37,
    smooth: 38, brakelight_on: 39, brakelight_off: 40, ramplimit_accel: 41, ramplimit_decel: 42,
    autorecup_minprc: 43, autorecup_ref: 44, autodrive_minprc: 45, autodrive_ref: 46, current: 47,
  };
  const tsmapOffset = (m, kind, n) => 9 + 8 * m + (kind === "spd" ? 0 : 4) + (n - 1);

  let ws = new Array(PROFILE_SIZE).fill(0); // working set

  const cfgparam = (name) => ws[FIELDS[name]] - 1;
  const setparam = (name, v) => { ws[FIELDS[name]] = (v + 1) & 0xff; };
  const tsparam = (m, kind, n) => ws[tsmapOffset(m, kind, n)] - 1;
  const settsparam = (m, kind, n, v) => { ws[tsmapOffset(m, kind, n)] = (v + 1) & 0xff; };

  function checksum(p) {
    let sum = 0x0101; // version tag
    for (let i = 1; i < PROFILE_SIZE; i++) sum += p[i] & 0xff;
    if ((sum & 0xff) === 0) sum >>= 8;
    return sum & 0xff;
  }

  function b64encode(bytes) {
    return btoa(String.fromCharCode(...bytes));
  }

  function b64decode(text) {
    try {
      const bin = atob(text.trim());
      const out = new Array(PROFILE_SIZE).fill(0);
      for (let i = 0; i < bin.length && i < PROFILE_SIZE; i++) out[i] = bin.charCodeAt(i);
      return { bytes: out, length: bin.length };
    } catch {
      return null;
    }
  }

  // browser storage stands in for the Arduino EEPROM
  const memoryStore = {};
  function storeGet(key) {
    try { return window.localStorage.getItem(key); } catch { return memoryStore[key] ?? null; }
  }
  function storeSet(key, value) {
    try { window.localStorage.setItem(key, value); } catch { memoryStore[key] = value; }
  }
  const slotKey = (n) => `twizy-cfg.profile.${n}`;

  function slotBytes(key) {
    const text = storeGet(slotKey(key));
    if (!text) return null;
    return b64decode(text)?.bytes ?? null;
  }

  function putSlot(key, bytes) {
    storeSet(slotKey(key), b64encode(bytes));
  }

  // load slot 1..3 into the working set (checksum checked); anything else = defaults
  function readProfile(key) {
    if (key >= 1 && key <= 3) {
      const p = slotBytes(key);
      if (p && p[0] === checksum(p)) {
        ws = p.slice();
        return true;
      }
      ws = new Array(PROFILE_SIZE).fill(0);
      return false;
    }
    ws = new Array(PROFILE_SIZE).fill(0);
    return true;
  }

  function writeProfile(key) {
    if (key < 1 || key > 3) return false;
    ws[0] = checksum(ws);
    putSlot(key, ws);
    return true;
  }

  function saveCurrentSlot(n) {
    storeSet("twizy-cfg.profile_user", String(n));
  }

  function init() {
    const n = parseInt(storeGet("twizy-cfg.profile_user") ?? "0", 10);
    G().profileUser = n >= 0 && n <= 3 ? n : 0;
    G().profileCfgmode = G().profileUser;
    readProfile(G().profileUser);
    G().profileUnsaved = false;
  }

  async function applyProfile(key) {
    const g = G();
    let e;
    if ((e = await S().login(true))) return e;
    if ((e = await drive(cfgparam("drive")))) return e;
    if ((e = await recup(cfgparam("neutral"), cfgparam("brake")))) return e;
    if ((e = await ramps(cfgparam("ramp_start"), cfgparam("ramp_accel"), cfgparam("ramp_decel"),
      cfgparam("ramp_neutral"), cfgparam("ramp_brake")))) return e;
    if ((e = await rampl(cfgparam("ramplimit_accel"), cfgparam("ramplimit_decel")))) return e;
    if ((e = await smoothing(cfgparam("smooth")))) return e;
    g.profileUser = key;

    e = await S().configmode(true);
    if (!e) {
      e = await speed(cfgparam("speed"), cfgparam("warn"));
      if (!e) e = await power(cfgparam("torque"), cfgparam("power_low"), cfgparam("power_high"), cfgparam("current"));
      if (!e) e = await makepowermap();
      for (const [m, name] of [[0, "D"], [1, "N"], [2, "B"]]) {
        if (e) break;
        e = await tsmap(name, [1, 2, 3, 4].map((n) => tsparam(m, "prc", n)), [1, 2, 3, 4].map((n) => tsparam(m, "spd", n)));
      }
      if (!e) e = await brakelight(cfgparam("brakelight_on"), cfgparam("brakelight_off"));
      if (!e) g.profileCfgmode = key;
      for (let k = 5; (await S().configmode(false)) !== 0;) {
        if (--k === 0) break;
        await S().delay(100);
      }
    } else {
      // pre-op mode not possible now (car in GO?): only set the speed limit
      const c = CFG();
      let pval = cfgparam("speed");
      if (pval === -1) pval = c.DefaultKphMax;
      e = await wr(0x2920, 0x05, scale(c.DefaultRpmMax, c.DefaultKphMax, pval, 0, 65535));
      if (!e) e = await wr(0x2920, 0x06, scale(c.DefaultRpmMax, c.DefaultKphMax, pval, 0, c.DefaultRpmRev));
      if (!e) e = ERR().CfgModeFailed;
    }
    return e;
  }

  async function switchProfile(key) {
    if (key > 3 || key < 0) return ERR().Range + 1;
    readProfile(key);
    G().profileUnsaved = false;
    return applyProfile(key);
  }

  function fmtSwitchResult(profilenr, err) {
    if (err && err !== ERR().CfgModeFailed) return S().fmtErr(err);
    let s = profilenr === -1 ? "WS" : `#${profilenr}`;
    if (profilenr !== -1) saveCurrentSlot(profilenr);
    if (err === ERR().CfgModeFailed) {
      s += " PARTIAL: retry at stop!";
    } else {
      s += ` OK: SPEED ${cfgparam("speed")} ${cfgparam("warn")}`;
      s += ` POWER ${cfgparam("torque")} ${cfgparam("power_low")} ${cfgparam("power_high")} ${cfgparam("current")}`;
    }
    s += ` DRIVE ${cfgparam("drive")} ${cfgparam("autodrive_ref")} ${cfgparam("autodrive_minprc")}`;
    s += ` RECUP ${cfgparam("neutral")} ${cfgparam("brake")} ${cfgparam("autorecup_ref")} ${cfgparam("autorecup_minprc")}`;
    return s;
  }

  function info() {
    const g = G();
    let s = `#${g.profileUser}${g.profileUnsaved ? "/WS" : ""}`;
    s += ` SPEED ${cfgparam("speed")} ${cfgparam("warn")}`;
    s += ` POWER ${cfgparam("torque")} ${cfgparam("power_low")} ${cfgparam("power_high")} ${cfgparam("current")}`;
    s += ` DRIVE ${cfgparam("drive")} ${cfgparam("autodrive_ref")} ${cfgparam("autodrive_minprc")}`;
    s += ` RECUP ${cfgparam("neutral")} ${cfgparam("brake")} ${cfgparam("autorecup_ref")} ${cfgparam("autorecup_minprc")}`;
    s += ` RAMPS ${cfgparam("ramp_start")} ${cfgparam("ramp_accel")} ${cfgparam("ramp_decel")} ${cfgparam("ramp_neutral")} ${cfgparam("ramp_brake")}`;
    s += ` SMOOTH ${cfgparam("smooth")}`;
    return s;
  }

  // full working set as an object, for the GUI
  function snapshot() {
    const o = {};
    for (const name of Object.keys(FIELDS)) if (name !== "checksum") o[name] = cfgparam(name);
    o.tsmap = [0, 1, 2].map((m) => ({
      prc: [1, 2, 3, 4].map((n) => tsparam(m, "prc", n)),
      spd: [1, 2, 3, 4].map((n) => tsparam(m, "spd", n)),
    }));
    return o;
  }

  window.Tuning = {
    PARAMS,
    CFG,
    scale,
    makepowermap,
    speed,
    power,
    tsmap,
    drive,
    recup,
    ramps,
    rampl,
    smoothing,
    brakelight,
    checksum,
    b64encode,
    b64decode,
    readProfile,
    writeProfile,
    slotBytes,
    putSlot,
    saveCurrentSlot,
    applyProfile,
    switchProfile,
    fmtSwitchResult,
    info,
    snapshot,
    init,
    cfgparam,
    setparam,
    settsparam,
    getWorkingSet: () => ws.slice(),
    setWorkingSet: (bytes) => { ws = bytes.slice(0, PROFILE_SIZE); while (ws.length < PROFILE_SIZE) ws.push(0); },
    PROFILE_SIZE,
  };
})();
