// Shared mutable runtime state. Kept as plain globals for clarity, as in PWA_SLCAN_Gamepad.
window.AppGlobals = {
  // connection
  transportName: "none",          // "slcan" | "simulator" | "none"
  adapterVersion: "-",

  // command options (also set from the CLI: "writes", "autologin")
  writesEnabled: false,
  loginBeforeRead: true,

  // ISO-TP diagnostic address used by "dr" (set with "da")
  diagTxId: 0x743,
  diagRxId: 0x763,

  // SEVCON state (Twizy-Cfg twizy_cfg / twizy_sdo equivalents)
  sevconType: 0,                  // 0 = Twizy 80, 1 = Twizy 45 (from 0x1018.02 at login)
  sevconTypeKnown: false,
  sevconLoginLevel: null,         // last read of 0x5000.01
  sevconNmtState: null,           // from heartbeat 0x701
  sevconLastHeartbeat: 0,
  sevconFirmware: "",             // from "rs 100a 00"

  // tuning working set (48-byte profile) and status
  profileUser: 0,                 // 0 = default, 1..3 = custom slot
  profileCfgmode: 0,
  profileUnsaved: false,

  // tuning limits remembered between macro commands (Twizy-Cfg twizy_max_*)
  maxRpm: 0,
  maxTrq: 0,
  maxPwrLo: 0,
  maxPwrHi: 0,

  // monitor
  emcyMonitor: true,
  rxFrameCount: 0,
  rxFramesPerSecond: 0,
  lastEmcy: null,
};
