// Transport-independent CAN layer.
// A transport (SLCAN serial or the simulator) calls CanBus.deliver(frame) for every received
// frame and implements sendFrame(id, bytes). Protocol code waits for replies with CanBus.request().
(function () {
  const listeners = new Set();
  let transport = null;

  function attach(t) {
    transport = t;
  }

  function detach(t) {
    if (!t || transport === t) transport = null;
  }

  function isOpen() {
    return !!transport;
  }

  function addListener(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  // frame: { id: number, data: number[], ext: boolean, time: number }
  function deliver(frame) {
    for (const fn of Array.from(listeners)) {
      try {
        fn(frame);
      } catch (e) {
        console.error(e);
      }
    }
  }

  async function send(id, data) {
    if (!transport) throw new Error("CAN not connected");
    const bytes = Array.from(data, (b) => b & 0xff);
    if (bytes.length > 8) throw new Error("CAN frame longer than 8 bytes");
    await transport.sendFrame(id & 0x7ff, bytes);
  }

  // Wait for the first frame matching match(frame) within timeoutMs. Resolves null on timeout.
  function waitFor(match, timeoutMs) {
    let remove = null;
    let timer = 0;
    const promise = new Promise((resolve) => {
      remove = addListener((frame) => {
        if (!match(frame)) return;
        remove();
        clearTimeout(timer);
        resolve(frame);
      });
      timer = setTimeout(() => {
        remove();
        resolve(null);
      }, timeoutMs);
    });
    return { promise, cancel: () => { remove(); clearTimeout(timer); } };
  }

  // Register the waiter first, then send, so a fast reply is never missed.
  async function request(id, data, match, timeoutMs) {
    const w = waitFor(match, timeoutMs);
    try {
      await send(id, data);
    } catch (e) {
      w.cancel();
      throw e;
    }
    return w.promise;
  }

  window.CanBus = { attach, detach, isOpen, addListener, deliver, send, waitFor, request };
})();
