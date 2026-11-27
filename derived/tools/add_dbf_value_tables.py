"""Restore DBC value tables that the BUSMASTER converter left out of the .dbf.

Usage: python -I add_dbf_value_tables.py <in.dbc> <in.dbf> <out.dbf> [--check]

Why: BUSMASTER's DBC-to-DBF converter reads the DBC with a 6,000-character
line buffer (defCON_MAX_LINE_LEN in DBFTagDefinitions.h). The SEVCON_FaultId
VAL_ line is about 7,600 characters, so the read fails there and every VAL_
after it is lost too (SEVCON_FaultId and VBMS_Type). The converter's log
doesn't mention it.

What it does: for every VAL_ in the DBC, it finds the signal in the .dbf by
message ID and signal name. A signal with no [VALUE_DESCRIPTION] lines gets
them inserted after its [START_SIGNALS] line, in DBC order and in the
converter's own format ([VALUE_DESCRIPTION] "text",value, CRLF). Signals that
already have descriptions are only compared, so the script is safe to run
again. --check reports without writing. <out.dbf> may be the same file as
<in.dbf>.
"""
import re
import sys

MAX_DESC = 64  # defVTAB_MAX_DESC_LEN is 65, including the terminating NUL

args = [a for a in sys.argv[1:] if a != "--check"]
if len(args) != 3:
    sys.exit(__doc__.split("\n\n")[1])
dbc_path, dbf_path, out_path = args
check_only = "--check" in sys.argv

dbc = open(dbc_path, encoding="ascii", newline="").read()
tables = {}
for m in re.finditer(r'^VAL_ (\d+) (\w+) (.*?);\s*$', dbc, re.M):
    tables[(int(m.group(1)), m.group(2))] = re.findall(r'(-?\d+) "([^"]*)"', m.group(3))

raw = open(dbf_path, "rb").read()
if b"\n" in raw.replace(b"\r\n", b""):
    sys.exit(f"{dbf_path}: expected CRLF line endings throughout")
lines = raw.decode("ascii").split("\r\n")

# (message ID, signal name) -> (index of its [START_SIGNALS] line, existing descriptions)
index = {}
msg_id = None
for i, line in enumerate(lines):
    if line.startswith("[START_MSG] "):
        msg_id = int(line.split(" ", 1)[1].split(",")[1])
    elif line.startswith("[END_MSG]"):
        msg_id = None
    elif line.startswith("[START_SIGNALS] ") and msg_id is not None:
        name = line.split(" ", 1)[1].split(",")[0]
        descs = []
        j = i + 1
        while lines[j].startswith("[VALUE_DESCRIPTION] "):
            m = re.fullmatch(r'\[VALUE_DESCRIPTION\] "(.*)",(-?\d+)', lines[j])
            if not m:
                sys.exit(f"{dbf_path}:{j + 1}: unexpected line {lines[j]!r}")
            descs.append((m.group(2), m.group(1)))
            j += 1
        index[(msg_id, name)] = (i, descs)

inserts = {}
for (mid, name), pairs in tables.items():
    if (mid, name) not in index:
        sys.exit(f"signal {name} in message 0x{mid:03X} not found in {dbf_path}")
    pos, existing = index[(mid, name)]
    if existing:
        status = "ok" if existing == pairs else "DIFFERS"
        print(f"{status:8} 0x{mid:03X} {name}: {len(existing)} of {len(pairs)} present")
        continue
    for value, desc in pairs:
        if len(desc) > MAX_DESC:
            sys.exit(f"{name} {value}: description longer than {MAX_DESC} characters: {desc!r}")
        if "," in desc:
            sys.exit(f"{name} {value}: description contains a comma: {desc!r}")
    print(f"missing  0x{mid:03X} {name}: adding {len(pairs)}")
    inserts[pos] = [f'[VALUE_DESCRIPTION] "{desc}",{value}' for value, desc in pairs]

if check_only or not inserts:
    print("no changes written" if inserts else "nothing to add")
    sys.exit(0)

out = []
for i, line in enumerate(lines):
    out.append(line)
    out.extend(inserts.get(i, []))
with open(out_path, "wb") as f:
    f.write("\r\n".join(out).encode("ascii"))
print(f"wrote {out_path}: {sum(map(len, inserts.values()))} value descriptions added")
