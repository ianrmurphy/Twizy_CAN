// ISO-TP (ISO 15765-2) client on 11-bit IDs, for the Twizy diagnostic ECUs
// (cluster 0x743/0x763, BMS 0x79B/0x7BB, charger 0x792/0x793).
// Unlike the Arduino iso-tp library, it keeps waiting after a "response pending" (7F xx 78).
(function () {
  const N_BS_MS = 1000;   // wait for flow control
  const N_CR_MS = 1000;   // wait between consecutive frames
  const MAX_FC_WAIT = 10;

  // Queue every frame from rxId from the moment the request starts, so no reply is missed.
  function openQueue(rxId) {
    const queue = [];
    let waiter = null;
    const remove = window.CanBus.addListener((f) => {
      if (f.id !== rxId) return;
      if (waiter) {
        const w = waiter;
        waiter = null;
        clearTimeout(w.timer);
        w.resolve(f);
      } else {
        queue.push(f);
      }
    });
    return {
      next(timeoutMs) {
        if (queue.length) return Promise.resolve(queue.shift());
        return new Promise((resolve) => {
          const w = { resolve, timer: 0 };
          w.timer = setTimeout(() => {
            if (waiter === w) waiter = null;
            resolve(null);
          }, timeoutMs);
          waiter = w;
        });
      },
      close() {
        remove();
        if (waiter) {
          clearTimeout(waiter.timer);
          waiter.resolve(null);
          waiter = null;
        }
      },
    };
  }

  function padded(bytes, pad) {
    const out = bytes.slice();
    while (out.length < 8) out.push(pad);
    return out;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function stminMs(v) {
    if (v <= 0x7f) return v;
    if (v >= 0xf1 && v <= 0xf9) return 1;
    return 127;
  }

  async function sendMessage(txId, payload, queue, pad) {
    if (payload.length <= 7) {
      await window.CanBus.send(txId, padded([payload.length, ...payload], pad));
      return;
    }
    if (payload.length > 4095) throw new Error("request longer than 4095 bytes");
    await window.CanBus.send(txId, [0x10 | (payload.length >> 8), payload.length & 0xff, ...payload.slice(0, 6)]);
    let offset = 6;
    let seq = 1;
    while (offset < payload.length) {
      // wait for flow control
      let fc = null;
      for (let waits = 0; waits <= MAX_FC_WAIT; waits++) {
        const f = await queue.next(N_BS_MS);
        if (!f) throw new Error("no flow control from ECU");
        if ((f.data[0] & 0xf0) !== 0x30) continue;
        const fs = f.data[0] & 0x0f;
        if (fs === 1) continue;          // wait
        if (fs === 2) throw new Error("ECU flow control: overflow");
        fc = f;
        break;
      }
      if (!fc) throw new Error("ECU kept sending flow control WAIT");
      const bs = fc.data[1] || Infinity;
      const st = stminMs(fc.data[2] || 0);
      for (let n = 0; n < bs && offset < payload.length; n++) {
        if (st) await sleep(st);
        const chunk = payload.slice(offset, offset + 7);
        const frame = [0x20 | (seq & 0x0f), ...chunk];
        await window.CanBus.send(txId, offset + 7 >= payload.length ? padded(frame, pad) : frame);
        offset += 7;
        seq = (seq + 1) & 0x0f;
      }
    }
  }

  async function receiveMessage(txId, queue, timeoutMs, pad) {
    for (;;) {
      const f = await queue.next(timeoutMs);
      if (!f) return null;
      const pci = f.data[0] & 0xf0;
      if (pci === 0x00) {
        const len = f.data[0] & 0x0f;
        if (len === 0 || len > 7) continue;
        return f.data.slice(1, 1 + len);
      }
      if (pci === 0x10) {
        const len = ((f.data[0] & 0x0f) << 8) | f.data[1];
        const out = f.data.slice(2, 8);
        await window.CanBus.send(txId, padded([0x30, 0x00, 0x00], pad));
        let seq = 1;
        while (out.length < len) {
          const cf = await queue.next(N_CR_MS);
          if (!cf) throw new Error(`multi-frame reply stopped after ${out.length} of ${len} bytes`);
          if ((cf.data[0] & 0xf0) !== 0x20) continue;
          if ((cf.data[0] & 0x0f) !== (seq & 0x0f)) throw new Error("consecutive frame out of sequence");
          out.push(...cf.data.slice(1, 8));
          seq++;
        }
        return out.slice(0, len);
      }
      // flow control or stray frame: ignore
    }
  }

  // Returns { ok: true, data } or { ok: false, error }. onPending() is called for each 7F xx 78.
  async function request(txId, rxId, payload, opts = {}) {
    const cfg = window.APP_CONFIG.diag;
    const pad = opts.pad ?? cfg.padByte;
    const p2 = opts.timeoutMs ?? cfg.responseTimeoutMs;
    const p2ext = opts.pendingTimeoutMs ?? cfg.pendingTimeoutMs;
    const queue = openQueue(rxId);
    try {
      await sendMessage(txId, payload, queue, pad);
      let timeout = p2;
      for (;;) {
        const resp = await receiveMessage(txId, queue, timeout, pad);
        if (!resp) return { ok: false, error: "no reply" };
        if (resp[0] === 0x7f && resp[1] === payload[0] && resp[2] === 0x78) {
          opts.onPending?.();
          timeout = p2ext;
          continue;
        }
        return { ok: true, data: resp };
      }
    } catch (e) {
      return { ok: false, error: e?.message ?? String(e) };
    } finally {
      queue.close();
    }
  }

  window.IsoTp = { request };
})();
