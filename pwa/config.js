// Editable application config.
window.APP_CONFIG = {
  serial: {
    // SLCAN bitrate code (S0..S8). The Twizy bus runs at 500 kbit/s (S6).
    slcanBitrate: 6,
    // Default serial baud for the port open (USB-CDC adapters ignore it).
    defaultBaud: 2000000,
  },

  sevcon: {
    // CANopen node ID of the SEVCON Gen4 motor controller.
    nodeId: 1,
    // SDO reply timeout per try, and number of tries (Twizy-Cfg: 50 ms x 3).
    sdoTimeoutMs: 300,
    sdoTries: 3,
    // Log in (access level 4) before SDO reads, as Twizy-Cfg does.
    // The controller records every login in its event log.
    loginBeforeRead: true,
  },

  diag: {
    // Default ISO-TP address for "dr" (instrument cluster). Change with "da".
    txId: "0x743",
    rxId: "0x763",
    // ISO-TP padding byte and timeouts.
    padByte: 0x00,
    responseTimeoutMs: 1000,
    pendingTimeoutMs: 5000,
  },

  // Commands that change an ECU (tuning, writes, pre-op, clearing codes) are
  // refused until writes are enabled in the page or with "writes on".
  writesEnabledAtStart: false,

  ui: {
    maxConsoleLines: 2000,
    maxSerialLogLines: 300,
  },
};
