"""Read Renault Twizy instrument-cluster fault codes (DTCs) through a PEAK PCAN-USB adapter.

The cluster (Renault "TDB") is reached with ISO-TP on 11-bit IDs: requests on 0x743, responses on 0x763,
500 kbit/s. Two request methods are known:

  ovms  (default) - as used by OVMS:  10 C0 (session), 21 13 (DTC block, Renault format),
                    decoded with the OVMS layout (vehicle_renaulttwizy/src/rt_obd2.h)
  uds             - as used by CanZE: 10 03 (session), 19 02 FF (UDS ReadDTCInformation)
  both            - run both, one after the other

Requirements (Windows):
  1. PEAK device driver for the PCAN-USB (installs PCANBasic.dll).
  2. Python 3.8+ and python-can:   python -m pip install python-can

Examples:
  python twizy_cluster_dtc.py                       # OVMS method, decoded table
  python twizy_cluster_dtc.py --method both --ident # both methods plus identification/VIN
  python twizy_cluster_dtc.py --raw "21 80"         # one raw request, hex dump of the reply
  python twizy_cluster_dtc.py --json dtc.json       # also save the decoded result

Every CAN frame sent and received is written to a log file (default twizy_cluster_<time>.log)
so the raw evidence is kept. Use --no-log to disable.

Safety: the tool only sends read requests. Services that change the ECU (clear DTCs 0x14,
writes 0x2E/0x3B, routines 0x31, reset 0x11, security 0x27, programming sessions, ...) are refused
in --raw unless --allow-write is given. Run it with the key on and the car stationary.

Licence: MIT (see LICENSE in the repository root). The DTC block layout is taken from OVMS
(Michael Balzer, MIT licence).
"""
import argparse
import datetime
import json
import sys
import time

try:
    import can
except ImportError:  # pragma: no cover - message for users without python-can
    sys.exit('python-can is not installed. Install it with:  python -m pip install python-can')

TX_ID = 0x743   # tester -> cluster
RX_ID = 0x763   # cluster -> tester

# ---------------------------------------------------------------------------------------------
# Negative response codes (ISO 14229-1 / KWP2000 common subset)
NRC = {
    0x10: 'generalReject', 0x11: 'serviceNotSupported', 0x12: 'subFunctionNotSupported',
    0x13: 'incorrectMessageLengthOrInvalidFormat', 0x14: 'responseTooLong', 0x21: 'busyRepeatRequest',
    0x22: 'conditionsNotCorrect', 0x24: 'requestSequenceError', 0x25: 'noResponseFromSubnetComponent',
    0x26: 'failurePreventsExecutionOfRequestedAction', 0x31: 'requestOutOfRange',
    0x33: 'securityAccessDenied', 0x35: 'invalidKey', 0x36: 'exceedNumberOfAttempts',
    0x37: 'requiredTimeDelayNotExpired', 0x72: 'generalProgrammingFailure',
    0x78: 'requestCorrectlyReceived-ResponsePending', 0x7E: 'subFunctionNotSupportedInActiveSession',
    0x7F: 'serviceNotSupportedInActiveSession',
}

# Services allowed without --allow-write (read-only diagnostics)
READ_ONLY_SIDS = {0x10, 0x3E, 0x17, 0x18, 0x19, 0x1A, 0x21, 0x22}
READ_ONLY_SESSIONS = {0x01, 0x03, 0x81, 0xC0}   # default / extended (UDS) and KWP default / Renault extended


class DiagError(Exception):
    pass


class NegativeResponse(DiagError):
    def __init__(self, sid, nrc):
        self.sid, self.nrc = sid, nrc
        super().__init__(f'negative response to service 0x{sid:02X}: 0x{nrc:02X} {NRC.get(nrc, "unknown")}')


def hexs(data):
    return ' '.join(f'{b:02X}' for b in data)


def parse_hex(text):
    text = text.replace(',', ' ').replace('0x', ' ').replace('0X', ' ')
    parts = text.split()
    if len(parts) == 1 and len(parts[0]) > 2:          # "2113" style
        p = parts[0]
        parts = [p[i:i + 2] for i in range(0, len(p), 2)]
    return bytes(int(p, 16) for p in parts)


# ---------------------------------------------------------------------------------------------
# Frame log
class FrameLog:
    def __init__(self, path):
        self.f = open(path, 'w', encoding='utf-8') if path else None
        self.t0 = time.time()
        if self.f:
            self.f.write(f'# Twizy cluster diagnostic log, started {datetime.datetime.now().isoformat(timespec="seconds")}\n')
            self.f.write('# time_s  dir  id   dlc  data\n')

    def frame(self, direction, arb_id, data):
        if self.f:
            self.f.write(f'{time.time() - self.t0:9.4f}  {direction}  {arb_id:03X}  {len(data)}  {hexs(data)}\n')
            self.f.flush()

    def note(self, text):
        if self.f:
            self.f.write(f'# {text}\n')
            self.f.flush()

    def close(self):
        if self.f:
            self.f.close()


# ---------------------------------------------------------------------------------------------
# Minimal ISO-TP (ISO 15765-2) on normal 11-bit addressing
class IsoTp:
    def __init__(self, bus, tx_id=TX_ID, rx_id=RX_ID, pad=0x00, stmin=0, log=None, timeout=1.0):
        self.bus, self.tx_id, self.rx_id = bus, tx_id, rx_id
        self.pad, self.stmin, self.log, self.timeout = pad, stmin, log or FrameLog(None), timeout

    def _send_frame(self, data):
        if self.pad is not None:
            data = bytes(data) + bytes([self.pad]) * (8 - len(data))
        msg = can.Message(arbitration_id=self.tx_id, data=data, is_extended_id=False)
        self.bus.send(msg)
        self.log.frame('TX', self.tx_id, msg.data)

    def _recv_frame(self, timeout):
        end = time.monotonic() + timeout
        while True:
            left = end - time.monotonic()
            if left <= 0:
                return None
            msg = self.bus.recv(left)
            if msg is None:
                return None
            if msg.arbitration_id == self.rx_id and not msg.is_extended_id and not msg.is_error_frame:
                self.log.frame('RX', msg.arbitration_id, msg.data)
                return bytes(msg.data)

    @staticmethod
    def _stmin_seconds(v):
        if v <= 0x7F:
            return v / 1000.0
        if 0xF1 <= v <= 0xF9:
            return (v - 0xF0) / 10000.0
        return 0.127

    def send(self, payload):
        payload = bytes(payload)
        if len(payload) <= 7:
            self._send_frame(bytes([len(payload)]) + payload)
            return
        if len(payload) > 4095:
            raise DiagError('payload too long for ISO-TP')
        self._send_frame(bytes([0x10 | (len(payload) >> 8), len(payload) & 0xFF]) + payload[:6])
        pos, seq = 6, 1
        while pos < len(payload):
            fc = self._recv_frame(self.timeout)
            if fc is None:
                raise DiagError('no flow control from the cluster')
            if fc[0] >> 4 != 3:
                continue
            fs = fc[0] & 0x0F
            if fs == 1:          # wait
                continue
            if fs != 0:
                raise DiagError(f'flow control overflow/abort (0x{fc[0]:02X})')
            bs, st = fc[1], self._stmin_seconds(fc[2])
            sent = 0
            while pos < len(payload) and (bs == 0 or sent < bs):
                time.sleep(st)
                self._send_frame(bytes([0x20 | (seq & 0x0F)]) + payload[pos:pos + 7])
                pos += 7
                seq += 1
                sent += 1

    def recv(self, timeout):
        """Receive one ISO-TP message; returns bytes or None on timeout."""
        end = time.monotonic() + timeout
        while True:
            left = end - time.monotonic()
            if left <= 0:
                return None
            fr = self._recv_frame(left)
            if fr is None:
                return None
            pci = fr[0] >> 4
            if pci == 0:                                  # single frame
                n = fr[0] & 0x0F
                return fr[1:1 + n]
            if pci == 1:                                  # first frame
                total = ((fr[0] & 0x0F) << 8) | fr[1]
                data = bytearray(fr[2:8])
                self._send_frame(bytes([0x30, 0x00, self.stmin]))   # CTS, no block limit
                seq = 1
                while len(data) < total:
                    cf = self._recv_frame(self.timeout)
                    if cf is None:
                        raise DiagError(f'timeout in multi-frame response ({len(data)}/{total} bytes)')
                    if cf[0] >> 4 != 2:
                        continue
                    if (cf[0] & 0x0F) != (seq & 0x0F):
                        raise DiagError(f'consecutive frame out of sequence (got {cf[0] & 0x0F}, expected {seq & 0x0F})')
                    data += cf[1:8]
                    seq += 1
                return bytes(data[:total])
            # flow control or other frames are ignored while waiting for a response


# ---------------------------------------------------------------------------------------------
# Diagnostic request / response
class Cluster:
    def __init__(self, tp, p2=1.0, p2_ext=5.0, verbose=False):
        self.tp, self.p2, self.p2_ext, self.verbose = tp, p2, p2_ext, verbose

    def request(self, payload):
        payload = bytes(payload)
        sid = payload[0]
        if self.verbose:
            print(f'  -> {hexs(payload)}')
        self.tp.log.note(f'request {hexs(payload)}')
        self.tp.send(payload)
        timeout = self.p2
        while True:
            resp = self.tp.recv(timeout)
            if resp is None:
                raise DiagError(f'no response to {hexs(payload)}')
            if self.verbose:
                print(f'  <- {hexs(resp)}')
            if len(resp) >= 3 and resp[0] == 0x7F and resp[1] == sid:
                if resp[2] == 0x78:                   # response pending: keep waiting
                    timeout = self.p2_ext
                    continue
                raise NegativeResponse(sid, resp[2])
            if resp and resp[0] == (sid | 0x40):
                return resp
            # anything else is not for us: keep waiting


def check_allowed(payload, allow_write):
    sid = payload[0]
    if allow_write:
        return
    if sid not in READ_ONLY_SIDS:
        raise DiagError(f'service 0x{sid:02X} can change the ECU and is refused; add --allow-write if you really mean it')
    if sid == 0x10 and (len(payload) < 2 or payload[1] not in READ_ONLY_SESSIONS):
        raise DiagError('only default/extended diagnostic sessions are allowed without --allow-write')


# ---------------------------------------------------------------------------------------------
# Decoders
ENTRY_LEN = 11
ENTRY_COUNT = 10


def decode_ovms_block(payload):
    """Decode the 21 13 reply payload (after '61 13'): 10 entries of 11 bytes (OVMS rt_obd2.h)."""
    entries = []
    for i in range(len(payload) // ENTRY_LEN):
        b = payload[i * ENTRY_LEN:(i + 1) * ENTRY_LEN]
        e = {'slot': i + 1, 'raw': hexs(b)}
        if b[0] == 0 and b[1] == 0:
            e['empty'] = True
            entries.append(e)
            continue
        speed = b[10] - 256 if b[10] > 127 else b[10]
        soc = b[9] - 256 if b[9] > 127 else b[9]
        e.update({
            'empty': False,
            'EcuName': b[0], 'NumDTC': b[1],
            'Revision': b[2] >> 6,
            'Memorize': bool(b[2] & 0x20), 'ServKey': bool(b[2] & 0x10), 'Customer': bool(b[2] & 0x08),
            'FailPresent': bool(b[2] & 0x04), 'G1': bool(b[2] & 0x02), 'G2': bool(b[2] & 0x01),
            'Bt': bool(b[3] & 0x80), 'Ef': bool(b[3] & 0x40), 'Dc': bool(b[3] & 0x20), 'DNS': bool(b[3] & 0x10),
            'BattV12': (b[3] & 0x0F) + 3,
            'Odometer_km': ((b[4] & 0x03) << 16) | (b[5] << 8) | b[6],
            'IgnitionCycle': b[7], 'TimeCounter': b[8],
            'SOC_pct': soc, 'Speed_kph': None if b[10] == 0xFF else speed,
        })
        entries.append(e)
    return entries


UDS_STATUS_BITS = ['testFailed', 'testFailedThisCycle', 'pending', 'confirmed',
                   'notCompletedSinceClear', 'failedSinceClear', 'notCompletedThisCycle', 'warningLamp']


def j2012(dtc3):
    letters = 'PCBU'
    hi, lo = dtc3[0], dtc3[1]
    return f'{letters[hi >> 6]}{(hi >> 4) & 3}{hi & 0xF:X}{lo >> 4:X}{lo & 0xF:X}-{dtc3[2]:02X}'


def decode_uds_dtcs(resp):
    """Decode a 59 02 reply: 59 02 <availability mask> then 4-byte records."""
    out = {'availability_mask': resp[2] if len(resp) > 2 else None, 'dtcs': []}
    body = resp[3:]
    for i in range(0, len(body) - 3, 4):
        d, st = body[i:i + 3], body[i + 3]
        out['dtcs'].append({
            'dtc_hex': f'0x{d[0]:02X}{d[1]:02X}{d[2]:02X}', 'dtc_j2012': j2012(d),
            'status': f'0x{st:02X}', 'status_bits': [n for k, n in enumerate(UDS_STATUS_BITS) if st >> k & 1],
        })
    return out


def printable(data):
    return ''.join(chr(c) if 32 <= c < 127 else '.' for c in data)


def load_names(path):
    names = {}
    if not path:
        return names
    import csv
    with open(path, newline='', encoding='utf-8') as f:
        for row in csv.DictReader(f):
            try:
                names[(int(row['EcuName']), int(row['NumDTC']))] = row.get('Description', '')
            except (KeyError, ValueError):
                continue
    return names


# ---------------------------------------------------------------------------------------------
def run(args, bus):
    log = FrameLog(None if args.no_log else args.log)
    tp = IsoTp(bus, pad=None if args.no_pad else args.pad, stmin=args.stmin, log=log)
    cl = Cluster(tp, verbose=args.verbose)
    names = load_names(args.dtc_names)
    result = {'tool': 'twizy_cluster_dtc', 'time': datetime.datetime.now().isoformat(timespec='seconds')}
    rc = 0

    def try_req(label, payload):
        nonlocal rc
        try:
            return cl.request(payload)
        except DiagError as e:
            print(f'{label}: {e}')
            result.setdefault('errors', []).append(f'{label}: {e}')
            rc = 2
            return None

    try:
        if args.raw:
            payload = parse_hex(args.raw)
            check_allowed(payload, args.allow_write)
            if args.session:
                s = parse_hex(args.session)
                check_allowed(s, args.allow_write)
                try_req('session', s)
            resp = try_req('raw', payload)
            if resp is not None:
                print(f'Request : {hexs(payload)}')
                print(f'Response: {hexs(resp)}')
                print(f'ASCII   : {printable(resp)}')
                result['raw'] = {'request': hexs(payload), 'response': hexs(resp)}
            return rc, result

        methods = ['ovms', 'uds'] if args.method == 'both' else [args.method]
        for m in methods:
            if m == 'ovms':
                print('== OVMS method: 10 C0 + 21 13 ==')
                if try_req('session 10 C0', b'\x10\xC0') is None:
                    continue
                if args.ident:
                    r = try_req('ident 21 80', b'\x21\x80')
                    if r is not None:
                        print(f'Identification (21 80): {hexs(r[2:])}  |{printable(r[2:])}|')
                        result['ident_2180'] = hexs(r[2:])
                    r = try_req('VIN 21 81', b'\x21\x81')
                    if r is not None:
                        vin = printable(r[2:19])
                        print(f'VIN (21 81): {vin}')
                        result['vin'] = vin
                r = try_req('DTC block 21 13', b'\x21\x13')
                if r is not None:
                    payload = r[2:]
                    if len(payload) != ENTRY_LEN * ENTRY_COUNT:
                        print(f'Note: block is {len(payload)} bytes, OVMS expects {ENTRY_LEN * ENTRY_COUNT}')
                    entries = decode_ovms_block(payload)
                    result['ovms_block_raw'] = hexs(payload)
                    result['ovms_dtcs'] = entries
                    print_ovms(entries, names)
                try_req('default session 10 81', b'\x10\x81')
            else:
                print('== UDS method: 10 03 + 19 02 FF ==')
                if try_req('session 10 03', b'\x10\x03') is None:
                    continue
                if args.ident:
                    for did in (b'\xF1\x8A', b'\xF1\x94', b'\xF1\x95', b'\xF1\xA0'):
                        r = try_req(f'ident 22 {hexs(did)}', b'\x22' + did)
                        if r is not None:
                            print(f'DID {hexs(did)}: {hexs(r[3:])}  |{printable(r[3:])}|')
                            result[f'did_{did.hex().upper()}'] = hexs(r[3:])
                r = try_req('DTC 19 02 FF', b'\x19\x02\xFF')
                if r is not None:
                    d = decode_uds_dtcs(r)
                    result['uds_dtcs'] = d
                    print_uds(d)
                try_req('default session 10 01', b'\x10\x01')
        return rc, result
    finally:
        log.close()


def print_ovms(entries, names):
    stored = [e for e in entries if not e['empty']]
    print(f'{len(stored)} stored fault(s), {sum(e["FailPresent"] for e in stored)} currently present')
    for e in entries:
        if e['empty']:
            continue
        flags = [k for k in ('FailPresent', 'G1', 'G2', 'ServKey', 'Customer', 'Memorize', 'Bt', 'Ef', 'Dc', 'DNS') if e[k]]
        name = names.get((e['EcuName'], e['NumDTC']), '')
        spd = 'n/a' if e['Speed_kph'] is None else f'{e["Speed_kph"]} km/h'
        print(f'  #{e["slot"]:02d}  ECU {e["EcuName"]:3d} / DTC {e["NumDTC"]:3d}  rev{e["Revision"]}  '
              f'{" ".join(flags) or "-"}{"  " + name if name else ""}')
        print(f'        at {e["Odometer_km"]} km, {spd}, SOC {e["SOC_pct"]} %, 12V {e["BattV12"]} V, '
              f'time counter {e["TimeCounter"]}, ignition cycle {e["IgnitionCycle"]}')
        print(f'        raw {e["raw"]}')


def print_uds(d):
    print(f'{len(d["dtcs"])} DTC(s), availability mask {d["availability_mask"]}')
    for x in d['dtcs']:
        print(f'  {x["dtc_hex"]}  ({x["dtc_j2012"]})  status {x["status"]}  {", ".join(x["status_bits"])}')


def build_parser():
    p = argparse.ArgumentParser(description='Read Renault Twizy cluster fault codes via a PEAK PCAN adapter.')
    p.add_argument('--method', choices=['ovms', 'uds', 'both'], default='ovms')
    p.add_argument('--ident', action='store_true', help='also read identification / VIN')
    p.add_argument('--raw', help='send one raw request, e.g. "21 80" (read services only unless --allow-write)')
    p.add_argument('--session', help='session request to send before --raw, e.g. "10 C0"')
    p.add_argument('--allow-write', action='store_true', help='permit services that change the ECU (use with care)')
    p.add_argument('--interface', default='pcan', help='python-can interface (default: pcan)')
    p.add_argument('--channel', default='PCAN_USBBUS1', help='PCAN channel (default: PCAN_USBBUS1)')
    p.add_argument('--bitrate', type=int, default=500000)
    p.add_argument('--pad', type=lambda s: int(s, 0), default=0x00, help='ISO-TP padding byte (default 0x00)')
    p.add_argument('--no-pad', action='store_true', help='send frames without padding to 8 bytes')
    p.add_argument('--stmin', type=lambda s: int(s, 0), default=0, help='STmin in our flow-control frames (ms)')
    p.add_argument('--dtc-names', help='CSV with columns EcuName,NumDTC,Description to label OVMS-method DTCs')
    p.add_argument('--json', help='save the decoded result to this JSON file')
    p.add_argument('--log', default=f'twizy_cluster_{datetime.datetime.now():%Y%m%d_%H%M%S}.log',
                   help='frame log file (default twizy_cluster_<time>.log)')
    p.add_argument('--no-log', action='store_true')
    p.add_argument('-v', '--verbose', action='store_true', help='print every request and response')
    return p


def main(argv=None, bus=None):
    args = build_parser().parse_args(argv)
    for text in (args.raw, args.session):
        if not text:
            continue
        try:
            payload = parse_hex(text)
            if not payload:
                raise ValueError('empty request')
            check_allowed(payload, args.allow_write)
        except (DiagError, ValueError) as e:
            print(f'Refused: {e}')
            return 1
    own_bus = bus is None
    if own_bus:
        try:
            bus = can.Bus(interface=args.interface, channel=args.channel, bitrate=args.bitrate)
        except Exception as e:  # driver missing, adapter unplugged, ...
            print(f'Cannot open {args.interface}/{args.channel}: {e}')
            return 1
    try:
        bus.set_filters([{'can_id': RX_ID, 'can_mask': 0x7FF, 'extended': False}])
    except Exception:
        pass
    try:
        rc, result = run(args, bus)
    finally:
        if own_bus:
            bus.shutdown()
    if args.json:
        with open(args.json, 'w', encoding='utf-8') as f:
            json.dump(result, f, indent=2)
        print(f'Saved {args.json}')
    if not args.no_log:
        print(f'Frame log: {args.log}')
    return rc


if __name__ == '__main__':
    sys.exit(main())
