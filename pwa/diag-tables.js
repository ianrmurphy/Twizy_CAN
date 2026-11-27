// Lookup tables and decoders: SDO abort codes, SEVCON reason codes (0x5310), UDS/KWP negative
// response codes, the cluster fault block (OVMS rt_obd2.h layout) and UDS DTC records.
(function () {
  const SDO_ABORT = {
    0x05030000: "TOGGLE BIT NOT ALTERNATED",
    0x05040000: "SEVCON OFFLINE",
    0x05040001: "COMMAND SPECIFIER NOT VALID",
    0x05040005: "OUT OF MEMORY",
    0x06010000: "UNSUPPORTED ACCESS",
    0x06010001: "WRITE-ONLY OBJECT",
    0x06010002: "READ-ONLY OBJECT",
    0x06020000: "OBJECT DOES NOT EXIST",
    0x06090011: "SUB-INDEX DOES NOT EXIST",
    0x06090030: "VALUE RANGE EXCEEDED",
    0x08000020: "DATA CANNOT BE STORED",
    0x08000022: "DEVICE STATE",
  };

  // SEVCON reason codes in 0x5310 (OVMS rt_sevcon_faults.cpp)
  const SEVCON_REASON = {
    0: "NO ERROR", 1: "GENERAL ERROR", 2: "NOTHING TO TRANSMIT", 3: "INVALID SERVICE",
    4: "NEEDS PRE-OP MODE", 5: "NOT IN OPERATIONAL", 6: "CANNOT GO PRE-OP", 7: "CANNOT GO OPERATIONAL",
    8: "ACCESS LEVEL TOO LOW", 9: "LOGIN FAILED", 10: "INVALID VALUE", 11: "INVALID VALUE",
    12: "INVALID VALUE", 13: "EEPROM WRITE FAILED", 14: "UNABLE TO RESET SERVICE TIME",
    15: "CANNOT RESET LOG", 16: "CANNOT READ LOG", 17: "INVALID STORE COMMAND", 18: "BOOTLOADER FAILURE",
    19: "DSP UPDATE FAILED", 20: "GIO MODULE ERROR", 21: "BACKDOOR WRITE FAILED",
    23: "CANNOT WRITE TO DSP", 24: "CANNOT READ FROM DSP", 25: "PEEK TIME-OUT",
    32: "CHECKSUM CALCULATION FAILED", 33: "PDO NOT COPIED",
  };

  function sdoAbortText(code) {
    code >>>= 0;
    if ((code & 0xffffff00) === 0x08000000 && code !== 0x08000000) {
      return SEVCON_REASON[code & 0xff] || `SEVCON REASON ${code & 0xff}`;
    }
    return SDO_ABORT[code] || "";
  }

  const NRC = {
    0x10: "generalReject", 0x11: "serviceNotSupported", 0x12: "subFunctionNotSupported",
    0x13: "incorrectMessageLengthOrInvalidFormat", 0x14: "responseTooLong", 0x21: "busyRepeatRequest",
    0x22: "conditionsNotCorrect", 0x24: "requestSequenceError", 0x25: "noResponseFromSubnetComponent",
    0x26: "failurePreventsExecutionOfRequestedAction", 0x31: "requestOutOfRange",
    0x33: "securityAccessDenied", 0x35: "invalidKey", 0x36: "exceedNumberOfAttempts",
    0x37: "requiredTimeDelayNotExpired", 0x72: "generalProgrammingFailure",
    0x78: "requestCorrectlyReceived-ResponsePending", 0x7e: "subFunctionNotSupportedInActiveSession",
    0x7f: "serviceNotSupportedInActiveSession",
  };

  // Diagnostic services "dr" may send without "writes on": reads and session control only.
  const READ_SERVICES = new Set([0x01, 0x02, 0x03, 0x06, 0x07, 0x09, 0x10, 0x17, 0x18, 0x19, 0x1a, 0x21, 0x22, 0x3e]);
  // Sessions allowed: UDS default/extended, KWP default, Renault extended diagnostic (C0).
  const READ_SESSIONS = new Set([0x01, 0x03, 0x81, 0xc0]);

  function diagRequestIsReadOnly(bytes) {
    if (!bytes.length) return false;
    const sid = bytes[0];
    if (!READ_SERVICES.has(sid)) return false;
    if (sid === 0x10) return READ_SESSIONS.has(bytes[1] ?? -1);
    return true;
  }

  // ---------------------------------------------------------------- cluster fault block (21 13)
  function decodeClusterBlock(payload) {
    const entries = [];
    for (let i = 0; i + 11 <= payload.length; i += 11) {
      const b = payload.slice(i, i + 11);
      const e = { slot: i / 11 + 1, raw: b };
      if (b[0] === 0 && b[1] === 0) {
        e.empty = true;
        entries.push(e);
        continue;
      }
      const s8 = (v) => (v > 127 ? v - 256 : v);
      Object.assign(e, {
        empty: false,
        ecu: b[0],
        dtc: b[1],
        revision: b[2] >> 6,
        flags: [
          ["FailPresent", 0x04], ["G1", 0x02], ["G2", 0x01], ["ServKey", 0x10],
          ["Customer", 0x08], ["Memorize", 0x20],
        ].filter(([, m]) => b[2] & m).map(([n]) => n).concat(
          [["Bt", 0x80], ["Ef", 0x40], ["Dc", 0x20], ["DNS", 0x10]].filter(([, m]) => b[3] & m).map(([n]) => n)
        ),
        present: !!(b[2] & 0x04),
        batt12V: (b[3] & 0x0f) + 3,
        odometerKm: ((b[4] & 0x03) << 16) | (b[5] << 8) | b[6],
        ignitionCycle: b[7],
        timeCounter: b[8],
        socPct: s8(b[9]),
        speedKph: b[10] === 0xff ? null : s8(b[10]),
      });
      entries.push(e);
    }
    return entries;
  }

  function j2012(d) {
    const letters = "PCBU";
    const h = (v) => v.toString(16).toUpperCase();
    return `${letters[d[0] >> 6]}${(d[0] >> 4) & 3}${h(d[0] & 0xf)}${h(d[1] >> 4)}${h(d[1] & 0xf)}-${d[2].toString(16).toUpperCase().padStart(2, "0")}`;
  }

  const UDS_STATUS_BITS = ["testFailed", "testFailedThisCycle", "pending", "confirmed",
    "notCompletedSinceClear", "failedSinceClear", "notCompletedThisCycle", "warningLamp"];

  function decodeUdsDtcs(resp) {
    const out = { mask: resp[2], dtcs: [] };
    for (let i = 3; i + 4 <= resp.length; i += 4) {
      const d = resp.slice(i, i + 3);
      const st = resp[i + 3];
      out.dtcs.push({
        raw: d,
        code: j2012(d),
        status: st,
        bits: UDS_STATUS_BITS.filter((_, k) => (st >> k) & 1),
      });
    }
    return out;
  }

  function faultInfo(id) {
    const f = window.SEVCON_FAULTS?.[id];
    if (!f) return { severity: "?", message: "unknown fault", description: "", action: "" };
    return { severity: f[0], message: f[1], description: f[2], action: f[3] };
  }

  window.DiagTables = {
    NRC,
    SEVCON_REASON,
    sdoAbortText,
    diagRequestIsReadOnly,
    decodeClusterBlock,
    decodeUdsDtcs,
    j2012,
    faultInfo,
  };
})();
