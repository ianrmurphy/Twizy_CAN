"""Offline test for twizy_cluster_dtc.py: a simulated cluster on a python-can virtual bus.

Usage:  python test_twizy_cluster_dtc.py [extra_sys_path ...]
(extra paths are added to sys.path, e.g. a folder where python-can was installed with pip --target)

No CAN hardware is needed. The simulated cluster answers 0x743 requests on 0x763 with ISO-TP,
including a multi-frame DTC block (the OVMS test vector from rt_obd2.cpp), a response-pending
(0x78) reply and negative responses.
"""
import json
import os
import sys
import tempfile
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
for p in [HERE] + sys.argv[1:]:
    sys.path.insert(0, p)

import can                       # noqa: E402
import twizy_cluster_dtc as t    # noqa: E402

# DTC block test vector from OVMS vehicle_renaulttwizy/src/rt_obd2.cpp (#if 0 test section)
OVMS_TEST = bytes([
    0x04, 0x01, 0x26, 0x0A, 0x00, 0xC5, 0x06, 0xFF, 0x00, 0x5E, 0xFF,
    0x01, 0x25, 0x2A, 0x4A, 0x00, 0xC5, 0x06, 0xFF, 0x00, 0x5E, 0xFF,
    0x03, 0x3B, 0x29, 0x0B, 0x00, 0xC5, 0x53, 0xFF, 0x00, 0x30, 0x22,
    0x04, 0x28, 0x25, 0x4B, 0x00, 0xC5, 0x53, 0xFF, 0x00, 0x30, 0x22,
    0x04, 0x15, 0x2A, 0x4B, 0x00, 0xC7, 0x2B, 0xFF, 0x00, 0x2D, 0x1B,
    0x03, 0x3A, 0x29, 0x0B, 0x00, 0xCC, 0x1E, 0xFF, 0x00, 0x27, 0x39,
] + [0x00] * 44)

FAKE_VIN = b'TESTVIN0000000001'
CHANNEL = 'twizy_cluster_test'


def simulator(stop, seen):
    bus = can.Bus(interface='virtual', channel=CHANNEL)
    bus.set_filters([{'can_id': t.TX_ID, 'can_mask': 0x7FF, 'extended': False}])
    tp = t.IsoTp(bus, tx_id=t.RX_ID, rx_id=t.TX_ID)
    fixed = {
        b'\x10\xC0': b'\x50\xC0', b'\x10\x81': b'\x50\x81',
        b'\x10\x03': b'\x50\x03', b'\x10\x01': b'\x50\x01',
        b'\x21\x13': b'\x61\x13' + OVMS_TEST,
        b'\x21\x81': b'\x61\x81' + FAKE_VIN + b'\x12\x34',
        b'\x19\x02\xFF': b'\x59\x02\xFF' + bytes([0xC1, 0x00, 0x00, 0x09, 0x90, 0x12, 0x34, 0x08]),
    }
    try:
        while not stop.is_set():
            req = tp.recv(0.05)
            if req is None:
                continue
            seen.append(req)
            if req == b'\x21\x80':                       # response pending first, then multi-frame reply
                tp.send(b'\x7F\x21\x78')
                time.sleep(0.2)
                tp.send(b'\x61\x80' + b'CLUSTER-IDENT-TEST')
            elif req in fixed:
                tp.send(fixed[req])
            elif req[0] == 0x22:
                tp.send(bytes([0x7F, 0x22, 0x31]))       # requestOutOfRange
            else:
                tp.send(bytes([0x7F, req[0], 0x11]))     # serviceNotSupported
    finally:
        bus.shutdown()


def run_case(argv):
    bus = can.Bus(interface='virtual', channel=CHANNEL)
    try:
        return t.main(argv, bus=bus)
    finally:
        bus.shutdown()


def main():
    stop, seen = threading.Event(), []
    th = threading.Thread(target=simulator, args=(stop, seen), daemon=True)
    th.start()
    time.sleep(0.1)
    failures = []

    def check(cond, text):
        print(('PASS ' if cond else 'FAIL ') + text)
        if not cond:
            failures.append(text)

    tmp = tempfile.mkdtemp()
    js = os.path.join(tmp, 'out.json')
    log = os.path.join(tmp, 'frames.log')

    # 1. both methods with identification; the 22 xx DIDs are refused by the simulator -> rc 2
    rc = run_case(['--method', 'both', '--ident', '--json', js, '--log', log])
    res = json.load(open(js, encoding='utf-8'))
    ent = res.get('ovms_dtcs', [])
    stored = [e for e in ent if not e['empty']]
    check(rc == 2, 'rc 2 because the simulated DIDs answer requestOutOfRange')
    check(len(ent) == 10 and len(stored) == 6, '21 13 block: 10 slots, 6 stored faults')
    e0 = stored[0] if stored else {}
    check(e0.get('EcuName') == 4 and e0.get('NumDTC') == 1, 'slot 1 = ECU 4 / DTC 1')
    check(e0.get('FailPresent') and e0.get('G1') and e0.get('Memorize') and not e0.get('G2'),
          'slot 1 flags: FailPresent, G1, Memorize')
    check(e0.get('Odometer_km') == 50438 and e0.get('BattV12') == 13 and e0.get('SOC_pct') == 94
          and e0.get('Speed_kph') is None, 'slot 1: 50438 km, 13 V, SOC 94 %, speed n/a')
    check(res.get('vin') == FAKE_VIN.decode(), 'VIN from 21 81')
    check(res.get('ident_2180') == t.hexs(b'CLUSTER-IDENT-TEST'), '21 80 after response-pending (0x78)')
    u = res.get('uds_dtcs', {}).get('dtcs', [])
    check([x['dtc_j2012'] for x in u] == ['U0100-00', 'B1012-34'], 'UDS 19 02 FF: two DTCs decoded')
    check(u and 'confirmed' in u[0]['status_bits'] and 'testFailed' in u[0]['status_bits'],
          'UDS status 0x09 = testFailed + confirmed')
    lines = open(log, encoding='utf-8').read().splitlines()
    check(any(' TX  743 ' in l for l in lines) and any(' RX  763 ' in l for l in lines), 'frame log has TX and RX frames')
    check(any(l.split()[-8:-7] == ['30'] or ' 743  8  30 ' in l for l in lines), 'flow control sent for multi-frame reply')

    # 2. writes are refused before anything is sent
    n = len(seen)
    rc = run_case(['--raw', '14 FF FF FF', '--no-log'])
    check(rc == 1 and len(seen) == n, 'clear-DTC request refused without --allow-write, nothing sent')
    rc = run_case(['--raw', '21 13', '--session', '10 02', '--no-log'])
    check(rc == 1 and len(seen) == n, 'programming session refused without --allow-write')

    # 3. raw read with session
    rc = run_case(['--raw', '21 81', '--session', '10 C0', '--no-log'])
    check(rc == 0 and seen[-1] == b'\x21\x81', 'raw 21 81 after session 10 C0')

    # 4. multi-frame request (exercises our first frame / flow control / consecutive frames)
    long_req = '22 F1 8A F1 94 F1 95 F1 A0 F1 90'
    rc = run_case(['--raw', long_req, '--no-log'])
    check(rc == 2 and seen[-1] == t.parse_hex(long_req), 'multi-frame request received intact, NRC reported')

    stop.set()
    th.join(1)
    import shutil
    shutil.rmtree(tmp, ignore_errors=True)
    print()
    print('ALL PASSED' if not failures else f'{len(failures)} FAILED')
    return 1 if failures else 0


if __name__ == '__main__':
    sys.exit(main())
