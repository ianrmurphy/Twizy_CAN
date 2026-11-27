"""Build derived/sevcon_fault_codes.csv from the OVMS v3 SEVCON fault table.

Usage: python -I make_fault_csv.py <rt_sevcon_faults.cpp> <out.csv>

Source: OVMS v3 vehicle_renaulttwizy/src/rt_sevcon_faults.cpp
(c) Michael Balzer, MIT licence - see sources/01_OVMS-v3_vehicle_renaulttwizy/LICENSE.txt
"""
import csv, re, sys

SEVERITY = {
    'Warning': 'Warning',
    'DriveInhibit': 'Drive inhibit',
    'Severe': 'Severe',
    'VerySevere': 'Very severe',
    'ReturnToBase': 'Return to base',
}
STR = r'"((?:[^"\\]|\\.)*)"'
pat = re.compile(r'\{\s*0x([0-9A-Fa-f]{4}),\s*FCT_(\w+),\s*' + STR + r',\s*' + STR + r',\s*' + STR + r'\s*\}', re.S)

src = open(sys.argv[1], encoding='utf-8').read()
rows = sorted((int(c, 16), t, m, d, a) for c, t, m, d, a in pat.findall(src))
with open(sys.argv[2], 'w', newline='', encoding='utf-8') as f:
    w = csv.writer(f)
    w.writerow(['FaultId_hex', 'FaultId_dec', 'EMCY_bytes_3_4', 'Severity', 'Message', 'Description', 'Action'])
    for code, t, m, d, a in rows:
        w.writerow([f'0x{code:04X}', code, f'{code & 0xFF:02X} {code >> 8:02X}', SEVERITY.get(t, t),
                    m.strip(), d.strip(), a.strip()])
print(len(rows), 'fault codes written to', sys.argv[2])
