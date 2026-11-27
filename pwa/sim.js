// Built-in simulator: a SEVCON Gen4 (node 1) seeded from the Twizy-Cfg DCF dump (firmware
// 0712.0002) and an instrument cluster on 0x743/0x763. It lets the page and the tests run
// without a car. It models only what this app uses; it is not a faithful controller model.
(function () {
  const TYPE_SIZE = { B: 1, U8: 1, I8: 1, U16: 2, I16: 2, U32: 4, I32: 4 };
  const PREOP_ONLY = new Set([0x3813, 0x4610, 0x4611, 0x4624, 0x6075, 0x6076, 0x2916, 0x2910]);
  const PREOP_ONLY_SUBS = { 0x4641: new Set([0x02]) };
  const SELECTORS = new Set(["5300.02", "4101.00", "4111.00", "5610.01"]);
  const PASSWORD = 0x4bdf;

  // OVMS rt_obd2.cpp test vector: 6 stored cluster faults
  const CLUSTER_BLOCK = [
    0x04, 0x01, 0x26, 0x0a, 0x00, 0xc5, 0x06, 0xff, 0x00, 0x5e, 0xff,
    0x01, 0x25, 0x2a, 0x4a, 0x00, 0xc5, 0x06, 0xff, 0x00, 0x5e, 0xff,
    0x03, 0x3b, 0x29, 0x0b, 0x00, 0xc5, 0x53, 0xff, 0x00, 0x30, 0x22,
    0x04, 0x28, 0x25, 0x4b, 0x00, 0xc5, 0x53, 0xff, 0x00, 0x30, 0x22,
    0x04, 0x15, 0x2a, 0x4b, 0x00, 0xc7, 0x2b, 0xff, 0x00, 0x2d, 0x1b,
    0x03, 0x3a, 0x29, 0x0b, 0x00, 0xcc, 0x1e, 0xff, 0x00, 0x27, 0x39,
  ].concat(new Array(44).fill(0));
  const VIN = "VF1SIM00000000001";

  const key = (i, s) => `${i.toString(16).toUpperCase().padStart(4, "0")}.${s.toString(16).toUpperCase().padStart(2, "0")}`;
  const le = (v, n) => Array.from({ length: n }, (_, k) => (v >>> (8 * k)) & 0xff);

  function create(options = {}) {
    const latency = options.latencyMs ?? 1;
    const dict = new Map();
    const indexes = new Set();
    for (const [i, s, t, a, v] of window.SIM_DICTIONARY || []) {
      dict.set(key(i, s), { type: t, access: a, value: v });
      indexes.add(i);
    }
    const st = {
      level: 0,
      nmt: 5,
      inGo: !!options.inGo,
      faults: [],
      reason: 0,
      upload: null,
      faultSel: 0,
      faultTextId: 0x4681,
      faultLogSel: 0,
      sysLogSel: 0,
      writes: [],          // [index, sub, value] for tests
      clusterBlock: CLUSTER_BLOCK.slice(),
      clusterTx: null,     // pending multi-frame reply
      pendingOnce: true,   // 21 80 answers "response pending" once
    };
    const set = (i, s, v) => { const o = dict.get(key(i, s)); if (o) o.value = v; };
    set(0x5000, 0x01, 0);
    set(0x5110, 0x00, 5);
    set(0x2800, 0x00, 0);
    set(0x5300, 0x01, 0);

    const faultLog = [
      [0x4681, 12, 40, 0, 0, 0], [0x488e, 13, 2, 0, 0, 0], [0x45c3, 13, 195, 1, 0, 0],
    ];
    const sysLog = [[0x2401, 12, 40, 0, 0, 0]];

    let logCallback = () => {};
    let heartbeat = 0;

    function emit(id, data) {
      const bytes = data.slice();
      setTimeout(() => {
        const line = `t${id.toString(16).toUpperCase().padStart(3, "0")}${bytes.length}${bytes.map((b) => b.toString(16).toUpperCase().padStart(2, "0")).join("")}`;
        const frame = { id, data: bytes, ext: false, time: performance.now() };
        window.AppGlobals.rxFrameCount += 1;
        logCallback("RX", line, frame);
        window.CanBus.deliver(frame);
      }, latency);
    }

    function emcy(code, reg, faultId) {
      emit(0x081, [code & 0xff, code >> 8, reg, faultId & 0xff, faultId >> 8, 0, 0, 0]);
    }

    // ------------------------------------------------------------ SEVCON object access
    function readObject(i, s) {
      switch (key(i, s)) {
        case "5000.01": return { v: st.level, n: 1 };
        case "5110.00": return { v: st.nmt === 127 ? 127 : 5, n: 1 };
        case "5300.01": return { v: st.faults.length, n: 2 };
        case "5300.02": return { v: st.faultSel, n: 2 };
        case "5300.03": return { v: st.faults[st.faultSel] ?? 0, n: 2 };
        case "5320.00": return { v: st.faults[0] ?? 0, n: 2 };
        case "5310.00": return { v: st.reason, n: 2 };
        case "1001.00": return { v: st.faults.length ? 1 : 0, n: 1 };
        case "5610.01": return { v: st.faultTextId, n: 2 };
        case "5610.02": return { s: window.SEVCON_FAULTS?.[st.faultTextId]?.[1] ?? "Unknown fault" };
        case "4110.02": return { v: faultLog.length, n: 2 };
        case "4111.00": return { v: st.faultLogSel, n: 2 };
        case "4100.02": return { v: sysLog.length, n: 2 };
        case "4101.00": return { v: st.sysLogSel, n: 2 };
        default: break;
      }
      if (i === 0x4112 || i === 0x4102) {
        const rec = (i === 0x4112 ? faultLog[st.faultLogSel] : sysLog[st.sysLogSel]) || [0, 0, 0, 0, 0, 0];
        if (s >= 1 && s <= 6) return { v: rec[s - 1], n: s === 1 || s === 2 ? 2 : 1 };
      }
      const o = dict.get(key(i, s));
      if (!o) return { abort: indexes.has(i) ? 0x06090011 : 0x06020000 };
      if (o.access === "WO") return { abort: 0x06010001 };
      if (o.type === "S" || o.type === "D") return { s: String(o.value ?? "") };
      return { v: Number(o.value) >>> 0, n: TYPE_SIZE[o.type] || 4 };
    }

    function generalError(reason) {
      st.reason = reason;
      return { abort: 0x08000000 };
    }

    function writeObject(i, s, v) {
      const k = key(i, s);
      if (k === "5000.03") return {};
      if (k === "5000.02") {
        if (v === PASSWORD) st.level = 4;
        else if (v === 0) st.level = 0;
        else return generalError(9);
        return {};
      }
      if (SELECTORS.has(k)) {
        if (k === "5300.02") st.faultSel = v;
        else if (k === "4111.00") st.faultLogSel = v;
        else if (k === "4101.00") st.sysLogSel = v;
        else if (k === "5610.01") st.faultTextId = v;
        return {};
      }
      const o = dict.get(k);
      if (!o) return { abort: indexes.has(i) ? 0x06090011 : 0x06020000 };
      if (o.access === "RO" || o.access === "CONST") return { abort: 0x06010002 };
      if (st.level < 4) return generalError(8);
      if (k === "2800.00") {
        if (v === 1) {
          if (st.inGo) return generalError(6);
          if (st.nmt !== 127) {
            st.nmt = 127;
            if (!st.faults.includes(0x4681)) st.faults.unshift(0x4681);
            emcy(0x1000, 0x01, 0x4681);
          }
        } else {
          if (st.nmt !== 5) {
            st.nmt = 5;
            st.faults = st.faults.filter((f) => f !== 0x4681);
            emcy(0x0000, 0x00, 0x4681);
          }
        }
        o.value = v;
        return {};
      }
      if ((PREOP_ONLY.has(i) || PREOP_ONLY_SUBS[i]?.has(s)) && st.nmt !== 127) return generalError(4);
      const size = TYPE_SIZE[o.type] || 4;
      o.value = size === 4 ? v >>> 0 : v & ((1 << (8 * size)) - 1);
      st.writes.push([i, s, o.value]);
      return {};
    }

    // ------------------------------------------------------------ SDO server
    function sdoReply(bytes) {
      emit(0x581, bytes.concat(new Array(8).fill(0)).slice(0, 8));
    }

    function abort(i, s, code) {
      st.upload = null;
      sdoReply([0x80, i & 0xff, i >> 8, s, ...le(code, 4)]);
    }

    function handleSdo(b) {
      const cmd = b[0] & 0xe0;
      const i = b[1] | (b[2] << 8);
      const s = b[3];
      const value = (b[4] | (b[5] << 8) | (b[6] << 16) | (b[7] << 24)) >>> 0;
      if (cmd === 0x80) { st.upload = null; return; } // abort from client
      if (cmd === 0x40) {
        const r = readObject(i, s);
        if (r.abort) return abort(i, s, r.abort);
        if (r.s !== undefined) {
          const bytes = Array.from(r.s, (c) => c.charCodeAt(0) & 0xff);
          st.upload = { bytes, pos: 0, toggle: 0 };
          return sdoReply([0x41, i & 0xff, i >> 8, s, ...le(bytes.length, 4)]);
        }
        const n = r.n || 4;
        return sdoReply([0x43 | ((4 - n) << 2), i & 0xff, i >> 8, s, ...le(r.v, n)]);
      }
      if (cmd === 0x60) {
        const up = st.upload;
        if (!up) return abort(0, 0, 0x05040001);
        const toggle = b[0] & 0x10;
        if (toggle !== up.toggle) return abort(0, 0, 0x05030000);
        const chunk = up.bytes.slice(up.pos, up.pos + 7);
        up.pos += chunk.length;
        const last = up.pos >= up.bytes.length;
        const ctrl = toggle | ((7 - chunk.length) << 1) | (last ? 1 : 0);
        up.toggle ^= 0x10;
        if (last) st.upload = null;
        return sdoReply([ctrl, ...chunk]);
      }
      if (cmd === 0x20) {
        if (!(b[0] & 0x02)) return abort(i, s, 0x05040001); // only expedited supported here
        const r = writeObject(i, s, value);
        if (r.abort) return abort(i, s, r.abort);
        return sdoReply([0x60, i & 0xff, i >> 8, s, 0, 0, 0, 0]);
      }
      abort(i, s, 0x05040001);
    }

    // ------------------------------------------------------------ cluster (ISO-TP server)
    function clusterSend(payload) {
      if (payload.length <= 7) {
        emit(0x763, [payload.length, ...payload].concat(new Array(8).fill(0)).slice(0, 8));
        return;
      }
      st.clusterTx = { payload, pos: 6, seq: 1 };
      emit(0x763, [0x10 | (payload.length >> 8), payload.length & 0xff, ...payload.slice(0, 6)]);
    }

    function clusterRequest(req) {
      const sid = req[0];
      const respond = (p) => clusterSend(p);
      if (sid === 0x10) {
        const sub = req[1];
        if ([0xc0, 0x81].includes(sub)) return respond([0x50, sub]);
        if ([0x01, 0x03].includes(sub)) return respond([0x50, sub, 0x00, 0x32, 0x01, 0xf4]);
        return respond([0x7f, 0x10, 0x12]);
      }
      if (sid === 0x21) {
        if (req[1] === 0x13) return respond([0x61, 0x13, ...st.clusterBlock]);
        if (req[1] === 0x81) return respond([0x61, 0x81, ...Array.from(VIN, (c) => c.charCodeAt(0)), 0x12, 0x34]);
        if (req[1] === 0x80) {
          if (st.pendingOnce) {
            st.pendingOnce = false;
            respond([0x7f, 0x21, 0x78]);
            setTimeout(() => respond([0x61, 0x80, ...Array.from("SIMCLUSTER 001", (c) => c.charCodeAt(0))]), 150);
            return;
          }
          return respond([0x61, 0x80, ...Array.from("SIMCLUSTER 001", (c) => c.charCodeAt(0))]);
        }
        return respond([0x7f, 0x21, 0x31]);
      }
      if (sid === 0x19 && req[1] === 0x02) return respond([0x59, 0x02, 0xff, 0xc1, 0x00, 0x00, 0x09, 0x56, 0x12, 0x34, 0x08]);
      if (sid === 0x14) {
        st.clusterBlock = new Array(110).fill(0);
        return respond([0x54]);
      }
      if (sid === 0x3e) return respond([0x7e, 0x00]);
      return respond([0x7f, sid, 0x11]);
    }

    function handleCluster(b) {
      const pci = b[0] & 0xf0;
      if (pci === 0x00) return clusterRequest(b.slice(1, 1 + (b[0] & 0x0f)));
      if (pci === 0x30 && st.clusterTx) {
        const tx = st.clusterTx;
        st.clusterTx = null;
        while (tx.pos < tx.payload.length) {
          emit(0x763, [0x20 | (tx.seq & 0x0f), ...tx.payload.slice(tx.pos, tx.pos + 7)]);
          tx.pos += 7;
          tx.seq++;
        }
      }
    }

    // ------------------------------------------------------------ transport
    const transport = {
      name: "simulator",
      async sendFrame(id, bytes) {
        const line = `t${id.toString(16).toUpperCase().padStart(3, "0")}${bytes.length}${bytes.map((b) => b.toString(16).toUpperCase().padStart(2, "0")).join("")}`;
        logCallback("TX", line, null);
        setTimeout(() => {
          if (id === 0x601) handleSdo(bytes.concat(new Array(8).fill(0)).slice(0, 8));
          else if (id === 0x743) handleCluster(bytes);
        }, latency);
      },
    };

    return {
      transport,
      state: st,
      dict,
      start() {
        window.CanBus.attach(transport);
        window.AppGlobals.transportName = "simulator";
        window.AppGlobals.adapterVersion = "simulated car";
        heartbeat = setInterval(() => emit(0x701, [st.nmt]), 500);
        emit(0x701, [st.nmt]);
      },
      stop() {
        clearInterval(heartbeat);
        window.CanBus.detach(transport);
        if (window.AppGlobals.transportName === "simulator") window.AppGlobals.transportName = "none";
        window.AppGlobals.adapterVersion = "-";
      },
      onLog(cb) { logCallback = cb; },
      setInGo(v) { st.inGo = !!v; },
      value: (i, s) => dict.get(key(i, s))?.value,
    };
  }

  window.Simulator = { create };
})();
