// CANopen SDO client for the SEVCON Gen4 (node 1), ported from Twizy-Cfg CANopen.ino
// (Michael Balzer, LGPL-3.0). Error codes and output formats follow the original.
(function () {
  const G = () => window.AppGlobals;
  const C = () => window.APP_CONFIG.sevcon;

  // SDO command bytes
  const SDO_CommandMask = 0xe0;
  const SDO_ExpeditedUnusedMask = 0x0c;
  const SDO_Expedited = 0x02;
  const SDO_SizeIndicated = 0x01;
  const SDO_Abort = 0x80;
  const SDO_Abort_SegMismatch = 0x05030000;
  const SDO_Abort_Timeout = 0x05040000;
  const SDO_Abort_OutOfMemory = 0x05040005;
  const SDO_InitUploadRequest = 0x40;
  const SDO_InitUploadResponse = 0x40;
  const SDO_UploadSegmentRequest = 0x60;
  const SDO_UploadSegmentResponse = 0x00;
  const SDO_InitDownloadRequest = 0x20;
  const SDO_InitDownloadResponse = 0x60;
  const SDO_SegmentToggle = 0x10;
  const SDO_SegmentUnusedMask = 0x0e;
  const SDO_SegmentEnd = 0x01;
  const CAN_GeneralError = 0x08000000;

  // Twizy-Cfg error codes
  const ERR = {
    NoCANWrite: 0x0001, ReadSDO: 0x0002, ReadSDO_Timeout: 0x0003, ReadSDO_SegXfer: 0x0004,
    ReadSDO_SegMismatch: 0x0005, WriteSDO: 0x0008, WriteSDO_Timeout: 0x0009, Timeout: 0x000a,
    ComponentOffline: 0x000b, LoginFailed: 0x0010, CfgModeFailed: 0x0020, Range: 0x0030,
    UnknownHardware: 0x0040,
  };

  const TWIZY80_ID = 0x0712302d;
  const TWIZY45_ID = 0x0712301b;
  const LOGIN_PASSWORD = 0x4bdf; // SEVCON access level 4 (Twizy-Cfg / OVMS)

  // twizy_sdo equivalent: the last request / response
  const sdo = { control: 0, index: 0, subindex: 0, data: 0 };
  let notify = () => {};

  const delay = (ms) => new Promise((r) => setTimeout(r, ms));
  const txId = () => 0x600 + C().nodeId;
  const rxId = () => 0x580 + C().nodeId;

  function pack() {
    const d = sdo.data >>> 0;
    return [sdo.control & 0xff, sdo.index & 0xff, (sdo.index >> 8) & 0xff, sdo.subindex & 0xff,
      d & 0xff, (d >>> 8) & 0xff, (d >>> 16) & 0xff, (d >>> 24) & 0xff];
  }

  function unpack(bytes) {
    const b = bytes.concat([0, 0, 0, 0, 0, 0, 0, 0]).slice(0, 8);
    sdo.control = b[0];
    sdo.index = b[1] | (b[2] << 8);
    sdo.subindex = b[3];
    sdo.data = (b[4] | (b[5] << 8) | (b[6] << 16) | (b[7] << 24)) >>> 0;
    sdo.raw = b;
  }

  async function sendAsync() {
    await window.CanBus.send(txId(), pack());
  }

  // synchronous SDO request: send, wait for the 0x58x reply; on time-out send an abort and retry
  async function sendReqSync() {
    const control = sdo.control;
    const data = sdo.data;
    for (let tries = C().sdoTries; tries > 0; tries--) {
      sdo.control = control;
      sdo.data = data;
      let frame;
      try {
        frame = await window.CanBus.request(txId(), pack(), (f) => f.id === rxId(), C().sdoTimeoutMs);
      } catch (e) {
        return ERR.NoCANWrite;
      }
      if (frame) {
        unpack(frame.data);
        return 0;
      }
      sdo.control = SDO_Abort;
      sdo.data = SDO_Abort_Timeout;
      try { await sendAsync(); } catch {}
      if (tries > 1) await delay(10);
    }
    sdo.control = SDO_Abort;
    sdo.data = SDO_Abort_Timeout;
    return ERR.Timeout;
  }

  async function addSevconReason(index, subindex) {
    if (sdo.data === CAN_GeneralError && index !== 0x5310) {
      const control = sdo.control;
      await readsdo(0x5310, 0x00);
      const reason = sdo.data;
      sdo.control = control;
      sdo.index = index;
      sdo.subindex = subindex;
      sdo.data = (reason | CAN_GeneralError) >>> 0;
    }
  }

  async function readsdo(index, subindex) {
    sdo.control = SDO_InitUploadRequest;
    sdo.index = index;
    sdo.subindex = subindex;
    sdo.data = 0;
    const e = await sendReqSync();
    if (e === ERR.NoCANWrite) return ERR.NoCANWrite;
    if (e) return ERR.ReadSDO_Timeout;

    if ((sdo.control & SDO_CommandMask) !== SDO_InitUploadResponse) {
      await addSevconReason(index, subindex);
      return ERR.ReadSDO;
    }
    if (sdo.control & SDO_Expedited) {
      if (sdo.control & SDO_SizeIndicated) {
        const n = 4 - ((sdo.control & SDO_ExpeditedUnusedMask) >> 2);
        if (n < 4) sdo.data = (sdo.data & ((1 << (8 * n)) - 1)) >>> 0;
      }
      if (index === 0x5000 && subindex === 0x01) G().sevconLoginLevel = sdo.data;
      return 0;
    }
    // segmented transfer necessary: abort, caller must use readsdoBuf ("rs")
    sdo.control = SDO_Abort;
    sdo.data = SDO_Abort_OutOfMemory;
    try { await sendAsync(); } catch {}
    return ERR.ReadSDO_SegXfer;
  }

  // read into a byte buffer, supporting segmented transfers (strings)
  async function readsdoBuf(index, subindex, maxlen = 139) {
    const out = [];
    sdo.control = SDO_InitUploadRequest;
    sdo.index = index;
    sdo.subindex = subindex;
    sdo.data = 0;
    let e = await sendReqSync();
    if (e === ERR.NoCANWrite) return { err: ERR.NoCANWrite, bytes: out };
    if (e) return { err: ERR.ReadSDO_Timeout, bytes: out };

    if ((sdo.control & SDO_CommandMask) !== SDO_InitUploadResponse) {
      await addSevconReason(index, subindex);
      return { err: ERR.ReadSDO, bytes: out };
    }
    if (sdo.control & SDO_Expedited) {
      const dlen = 8 - ((sdo.control & SDO_ExpeditedUnusedMask) >> 2);
      for (let n = 4; n < dlen && out.length < maxlen; n++) out.push(sdo.raw[n]);
      return { err: 0, bytes: out };
    }

    let toggle = 0;
    for (;;) {
      sdo.control = SDO_UploadSegmentRequest | toggle;
      sdo.index = 0;
      sdo.subindex = 0;
      sdo.data = 0;
      e = await sendReqSync();
      if (e) return { err: ERR.ReadSDO_Timeout, bytes: out };
      if ((sdo.control & (SDO_CommandMask | SDO_SegmentToggle)) !== (SDO_UploadSegmentResponse | toggle)) {
        sdo.control = SDO_Abort;
        sdo.data = SDO_Abort_SegMismatch;
        try { await sendAsync(); } catch {}
        return { err: ERR.ReadSDO_SegMismatch, bytes: out };
      }
      const dlen = 8 - ((sdo.control & SDO_SegmentUnusedMask) >> 1);
      for (let n = 1; n < dlen && out.length < maxlen; n++) out.push(sdo.raw[n]);
      if (sdo.control & SDO_SegmentEnd) return { err: 0, bytes: out };
      if (out.length >= maxlen) {
        sdo.control = SDO_Abort;
        sdo.data = SDO_Abort_OutOfMemory;
        try { await sendAsync(); } catch {}
        return { err: 0, bytes: out };
      }
      toggle = toggle ? 0 : SDO_SegmentToggle;
    }
  }

  async function writesdo(index, subindex, data) {
    sdo.control = SDO_InitDownloadRequest | SDO_Expedited; // no size needed
    sdo.index = index;
    sdo.subindex = subindex;
    sdo.data = data >>> 0;
    const e = await sendReqSync();
    if (e === ERR.NoCANWrite) return ERR.NoCANWrite;
    if (e) return ERR.WriteSDO_Timeout;
    if ((sdo.control & SDO_CommandMask) !== SDO_InitDownloadResponse) {
      await addSevconReason(index, subindex);
      return ERR.WriteSDO;
    }
    return 0;
  }

  // log in (access level 4) or out; detects Twizy 80 / 45 from the product code
  async function login(on) {
    let e;
    if ((e = await readsdo(0x1018, 0x02))) return ERR.UnknownHardware + e;
    if (sdo.data === TWIZY80_ID) G().sevconType = 0;
    else if (sdo.data === TWIZY45_ID) G().sevconType = 1;
    else {
      notify(`ERROR: Unknown controller type: 0x${(sdo.data >>> 0).toString(16).toUpperCase()}`);
      notify("(Twizy80 = 0x0712302D, Twizy45 = 0x0712301B)");
      return ERR.UnknownHardware;
    }
    G().sevconTypeKnown = true;

    if ((e = await readsdo(0x5000, 0x01))) return ERR.LoginFailed + e;

    if (on && sdo.data !== 4) {
      await writesdo(0x5000, 0x03, 0);
      if ((e = await writesdo(0x5000, 0x02, LOGIN_PASSWORD))) return ERR.LoginFailed + e;
      if ((e = await readsdo(0x5000, 0x01))) return ERR.LoginFailed + e;
      if (sdo.data !== 4) return ERR.LoginFailed;
      notify(`Logged into SEVCON, car type: Twizy${G().sevconType === 0 ? 80 : 45}`);
    } else if (!on && sdo.data !== 0) {
      await writesdo(0x5000, 0x03, 0);
      if ((e = await writesdo(0x5000, 0x02, 0))) return ERR.LoginFailed + e;
      if ((e = await readsdo(0x5000, 0x01))) return ERR.LoginFailed + e;
      if (sdo.data !== 0) return ERR.LoginFailed;
      notify("Logged out of SEVCON");
    }
    return 0;
  }

  // operational (on=false) / pre-operational (on=true) via 0x2800, checked in 0x5110
  async function configmode(on) {
    let e;
    if (!on) {
      if ((e = await writesdo(0x2800, 0, 0))) return ERR.CfgModeFailed + e;
      await delay(10);
      if ((e = await readsdo(0x5110, 0))) return ERR.CfgModeFailed + e;
      if (sdo.data !== 5) return ERR.CfgModeFailed;
    } else {
      if ((e = await readsdo(0x5110, 0))) return ERR.CfgModeFailed + e;
      if (sdo.data !== 127) {
        if ((e = await writesdo(0x2800, 0, 1))) return ERR.CfgModeFailed + e;
        await delay(10);
        if ((e = await readsdo(0x5110, 0))) return ERR.CfgModeFailed + e;
        if (sdo.data !== 127) return ERR.CfgModeFailed;
      }
    }
    return 0;
  }

  // ---------------------------------------------------------------- formatting
  const hex = (v, n) => (v >>> 0).toString(16).toUpperCase().padStart(n, "0");

  function fmtSdo() {
    let s = " SDO ";
    if ((sdo.control & 0xe0) === 0x80) s += "ABORT ";
    s += `0x${hex(sdo.index, 4)}.${hex(sdo.subindex, 2)}`;
    s += sdo.data > 0xffff ? `: 0x${hex(sdo.data, 8)}` : `: 0x${hex(sdo.data, 4)}`;
    if ((sdo.control & 0xe0) === 0x80 || sdo.data === SDO_Abort_Timeout) {
      const text = window.DiagTables.sdoAbortText(sdo.data);
      if (text) s += `: ${text}`;
    }
    return s;
  }

  function fmtErr(err) {
    const detail = err & 0x000f;
    let s = ` ERROR ${hex(err, 4)}`;
    switch (err & 0xfff0) {
      case ERR.Range:
        s += ` INVALID PARAM ${detail}`;
        return s;
      case ERR.CfgModeFailed:
        s += " NOT IN STOP";
        break;
      case ERR.LoginFailed:
        s += " LOGIN FAILED";
        break;
      case ERR.UnknownHardware:
        s += " UNKNOWN CONTROLLER";
        break;
      default:
        break;
    }
    if (detail === ERR.NoCANWrite) s += " NO CANWRITE";
    else if (detail === ERR.ComponentOffline) s += " SEVCON OFFLINE";
    return s + fmtSdo();
  }

  window.Sdo = {
    ERR,
    sdo,
    readsdo,
    readsdoBuf,
    writesdo,
    login,
    configmode,
    fmtSdo,
    fmtErr,
    delay,
    hex,
    onNotify(cb) { notify = cb; },
  };
})();
