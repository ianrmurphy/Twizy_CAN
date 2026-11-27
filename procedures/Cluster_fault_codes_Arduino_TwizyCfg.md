# Procedure: reading the instrument-cluster fault codes with the Twizy-Cfg Arduino shell

| | |
|---|---|
| Applies to | Renault Twizy 45 and 80, all years (instrument cluster, diagnostic IDs `0x743` / `0x763`) |
| Tool | Twizy-Cfg **V2.1 or later** on an Arduino with an MCP2515 CAN module, already built, flashed and working on the car; a serial terminal on the PC |
| Source | Twizy-Cfg README, *Examples*: "Read DTC from instrument cluster: `da 743 763`, then `dr 2113`" ([`sources/05_Twizy-Cfg_SEVCON-CANopen/README.md`](../sources/05_Twizy-Cfg_SEVCON-CANopen/README.md)). The `da`/`dr` code is in the upstream sketch, [`TwizyCfg/TwizyCfg.ino`](https://github.com/dexterbg/Twizy-Cfg/blob/684150a/TwizyCfg/TwizyCfg.ino) (revision `684150a`, V2.1.1). |
| Decoding | Fault-record layout from OVMS (`vehicle_renaulttwizy/src/rt_obd2.h`, Michael Balzer, MIT licence). The same decoder is in [`tools/twizy_cluster_dtc.py`](../tools/twizy_cluster_dtc.py). |
| Alternative | [`tools/twizy_cluster_dtc.py`](../tools/twizy_cluster_dtc.py) reads and decodes the same data with a PEAK PCAN-USB adapter |

The sketch sends one diagnostic request and prints the raw reply in hex. It doesn't decode anything. This procedure covers which requests to send, how to tell a good reply from a bad one, and how to decode the fault block by hand or on the PC.

---

## 1. What the cluster stores

- The instrument cluster (Renault "TDB") keeps the car's fault records: **up to 10 slots of 11 bytes**. Each slot has:
  - the fault identifier (`EcuName`, `NumDTC`);
  - status flags;
  - a freeze frame: odometer, speed, battery SOC and 12 V voltage when the fault was recorded.
- The cluster is reached with ISO-TP on 11-bit IDs: requests on `0x743`, replies on `0x763`, 500 kbit/s.
- The Renault request `21 13` (read data block `0x13`) returns all ten slots: `61 13` followed by 110 bytes.
- OVMS opens the Renault diagnostic session `10 C0` before `21 13`; the Twizy-Cfg README example doesn't. This procedure opens the session first and carries on if the cluster refuses it.

Faults kept elsewhere:

- **SEVCON motor controller:** see [`SEVCON_fault_investigation_BUSMASTER.md`](SEVCON_fault_investigation_BUSMASTER.md).
- **Battery (BMS):** not covered here. The Twizy-Cfg README reads the battery health estimate with `da 79b 7bb`, then `dr 2161`.

---

## 2. Safety and ground rules

1. **Set the address first, every time.** After the Arduino starts or resets, `dr` has no address and transmits on CAN ID `0x000`, which is the CANopen network-management (NMT) ID.
   - Opening the serial monitor resets most Arduino boards.
   - Until the address is set, a request that starts with `01`, such as the generic OBD request `dr 0100`, goes out as `02 01 00 …`. The SEVCON may read that as "stop node 1": stop the motor controller.
   - Always send `da 743 763` first and check that the reply is `DA: OK`.
2. **`dr` sends whatever you type.** It has no read-only check, so send only the requests in §4. Never send:
   - `14…`: clears the fault codes, and the records are lost (OVMS clears with `14 FF FF FF`);
   - `11…`: resets the ECU;
   - `2E…` or `3B…`: writes data;
   - `31…` (routines) or `27…` (security access);
   - `10` followed by anything other than `C0`, `81`, `03` or `01`.
3. **Send one command at a time.** Wait for the reply and the `>` prompt before sending the next line. Don't paste several lines at once: the sketch joins lines that arrive together into one command, and the request it sends is then garbled.
4. **Each successful `dr` also sends two requests to the SEVCON.** After printing a reply, the sketch sends the SEVCON a "go operational" request: an SDO write of 0 to object `0x2800`, then a read of `0x5110`.
   - The controller is normally operational already, so this changes nothing.
   - If you have put the SEVCON into pre-operational mode with `p`, the first successful `dr` returns it to operational.
   - `da` and `dr` don't log in to the SEVCON, so they add no login entry to its event log.
5. **Car stationary, key on, not in GO.** Put the handbrake on. The cluster only answers with the key on.
6. **Only one tester on the bus.** Unplug any other diagnostic device, such as an OVMS module (it polls the cluster every 10 s with the key on) or an ELM327 / CanZE dongle. Two testers on `0x743` get each other's replies. A listen-only logger, such as BUSMASTER with a PCAN-USB in listen-only mode, is fine and gives you frame-level evidence.
7. **Record before you clear.** This procedure doesn't clear anything. Copy every reply into the findings record (§8) before anyone clears the faults with another tool.

---

## 3. Serial terminal set-up

The sketch talks at **1,000,000 baud** and ends a command at CR or LF. It echoes each command back, so you don't need local echo.

| Terminal | Settings |
|---|---|
| Arduino IDE Serial Monitor | Baud **1000000**, line ending **New Line**. Select the text and copy it (Ctrl+C) into the findings record. |
| PuTTY (keeps a log file) | Connection type **Serial**, the Arduino's COM port, speed **1000000**. Under *Session → Logging*, choose *All session output* and a file name. |

A session looks like this (the reply is abbreviated):

```
> da 743 763
DA: OK

> dr 10C0
DR: 50C0

> dr 2113
DR: 61130401260A00C506FF005EFF01252A4A…
```

---

## 4. Read the fault codes

| Step | Action or command | Expected reply | If not |
|---|---|---|---|
| 1 | Switch the key on and wait about 10 s for the cluster to start up. | | |
| 2 | Open the terminal, or press the Arduino's reset button. If the help screen doesn't appear, type `?`. | The help screen, listing `da` and `dr`, then `>` | `setup: waiting for CAN connection...` repeating: the CAN module isn't starting. No `da`/`dr` in the list: the sketch is older than V2.1. |
| 3 | `da 743 763` | `DA: OK` | Retype it. Don't go on without `DA: OK` (§2.1). |
| 4 | `dr 10C0` | `DR: 50C0` | `DR: 7F10…`: the cluster refused the session. Note the reply and carry on with step 5. |
| 5 | `dr 2113`, sent straight after step 4 | `DR: 6113` followed by 220 hex digits (224 in all) | See §5. If the reply is `7F21…`, send `dr 10C0` and then `dr 2113` again without a pause. |
| 6 | `dr 2113` again | The same reply as step 5 | If the slots differ, record both replies. A fault may have been set or cleared in between. |
| 7 (optional) | `dr 2181` | `DR: 6181` followed by 38 hex digits: the VIN, then a 2-byte checksum | |
| 8 (optional) | `dr 2180` | `DR: 6180…`: identification data, whose layout isn't documented here | If the Arduino resets or prints garbage, the reply was too long (§9). Start again from step 2. |
| 9 | `dr 1081` | `DR: 5081`: back to the default session | If it's refused, switching the key off ends the session anyway. |
| 10 | Copy all the replies into the findings record (§8). | | |

The sketch sends no "tester present" keep-alive, so the `10 C0` session can time out while you type. Type each next command while you wait for the reply, and send it as soon as the reply appears.

If the cluster refuses `21 13` in both the default and the `10 C0` session, try the standard UDS method that CanZE uses:

| Command | Expected reply | Meaning |
|---|---|---|
| `dr 1003` | `DR: 5003…` | UDS extended session |
| `dr 1902FF` | `DR: 5902…` | Fault-code list: `59 02`, an availability-mask byte, then 4 bytes per fault: a 3-byte fault code and a status byte. If nothing follows the mask byte, no faults are stored. |
| `dr 1001` | `DR: 5001…` | Back to the default session |

To read a UDS fault code, the top two bits of the first byte give the letter (`00` P, `01` C, `10` B, `11` U), and the remaining digits follow in hex. For example, `C1 00 00` is `U0100-00`. In the status byte, bit 0 (`0x01`) means the fault is failing now and bit 3 (`0x08`) means it is confirmed and stored.

To decode the list on the PC (Python and python-can needed, see §6.1), paste the hex that follows `DR: `, starting with `5902`:

```powershell
python -c "import sys; sys.path.insert(0, 'tools'); import twizy_cluster_dtc as t; t.print_uds(t.decode_uds_dtcs(t.parse_hex(sys.argv[1])))" PASTE_HEX_HERE
```

---

## 5. Recognising the reply

The sketch prints `DR: ` followed by the reply bytes in upper-case hex with no spaces.

| Reply | Meaning | What to do |
|---|---|---|
| `50…` | Session accepted | Carry on. |
| `61 13…`, `61 81…`, `61 80…` | Data | Decode it (§6). |
| `7F <service> <code>` | The cluster refused the request. `<service>` is the request's first byte. | Look up `<code>` below. |
| `ERROR: isotp.receive error code 0` | No complete reply within 0.5 s | Is the key on? Was step 3 done since the last reset? Check the OBD connection. Then repeat. |
| `ERROR: isotp.receive error code` 6 or 8 | A reply started but didn't finish, or was malformed | Is another tester still on the bus (§2.6)? Repeat. |
| `ERROR: isotp.send error code <n>` | The CAN module couldn't transmit | Check the OBD connection and that the key is on. |
| `ERROR: invalid hex string length` | Odd number of hex digits | Retype the command. |

Negative-response codes (`7F <service> <code>`):

| Code | Meaning | What to do |
|---|---|---|
| `11` | Service not supported | Try the other method (§4). |
| `12` | Sub-function not supported | For `10 C0`: carry on without the session. |
| `13` | Wrong length or format | Check what you typed. |
| `21` | Busy | Repeat after a second. |
| `22` | Conditions not correct | Key on, car stationary, not in GO. |
| `31` | Request out of range | That data block doesn't exist on this cluster. |
| `33` | Security access denied | Stop. This procedure doesn't use security access. |
| `78` | Response pending | See below. |
| `7E`, `7F` | Not supported in the active session | Send `dr 10C0`, then repeat the request at once. |

**Response pending (`7F … 78`):** the cluster will send the real answer later, but the sketch stops listening after the first reply. The late answer may then be printed as the reply to your next command. Send the same request again. If a reply no longer matches its request (for example `61 13…` in reply to `dr 10C0`), reset the Arduino and start again from step 2.

---

## 6. Decoding the replies

### 6.1 The fault block (`21 13`)

1. Check the length. A complete reply is 224 hex digits: `6113` and then 10 slots of 22 hex digits (11 bytes). If the length is different, record the reply as it is and decode the whole slots that are there. OVMS logs a "DTC size mismatch" in that case.
2. Drop the leading `6113`, and cut the rest into ten groups of 22 hex digits.
3. A slot whose bytes 0 and 1 are both `00` is empty. Usually the whole group is zeros.
4. Decode each non-empty slot with the table below. Bytes are numbered 0 to 10.

| Byte | Field | How to decode it |
|---|---|---|
| 0 | `EcuName` | Fault identifier, first part (a Renault-internal number) |
| 1 | `NumDTC` | Fault identifier, second part |
| 2 | Status flags | Bits 7–6 `Revision` (normally 0), bit 5 (`0x20`) `Memorize`, bit 4 (`0x10`) `ServKey`, bit 3 (`0x08`) `Customer`, bit 2 (`0x04`) `FailPresent`, bit 1 (`0x02`) `G1`, bit 0 (`0x01`) `G2` |
| 3 | Flags and 12 V | Bit 7 `Bt`, bit 6 `Ef`, bit 5 `Dc`, bit 4 `DNS` (meanings unknown). Bits 3–0 plus 3 = 12 V battery voltage in volts. |
| 4–6 | Odometer | (byte 4 AND 3) × 65536 + byte 5 × 256 + byte 6, in km |
| 7 | `IgnitionCycle` | Meaning unconfirmed. OVMS notes that `FF` means off. |
| 8 | `TimeCounter` | Meaning unconfirmed; OVMS suggests a reoccurrence count. Normally 0. |
| 9 | SOC | Battery state of charge in %, signed |
| 10 | Speed | km/h, signed. `FF` means not available. |

The status flags mean:

- `FailPresent`: the fault is active now.
- `G1` / `G2`: the first or second gravity (severity) telltale.
- `ServKey`: the service-key telltale.
- `Customer`: whether the fault is shown to the driver. OVMS isn't sure which value means shown.
- `Memorize`: the fault is stored.

**Worked example:** the first slot of the OVMS test vector, `0401260A00C506FF005EFF`.

| Bytes | Value | Result |
|---|---|---|
| `04` `01` | 4, 1 | ECU 4, DTC 1 |
| `26` | `0010 0110` | Revision 0. `Memorize`, `FailPresent` and `G1` set. |
| `0A` | `0000 1010` | No `Bt`/`Ef`/`Dc`/`DNS`. 12 V: 10 + 3 = 13 V. |
| `00` `C5` `06` | 0 × 65536 + 197 × 256 + 6 | 50,438 km |
| `FF` | 255 | Ignition cycle `FF` |
| `00` | 0 | Time counter 0 |
| `5E` | 94 | SOC 94 % |
| `FF` | | Speed not available |

**Decoding on the PC (optional).** If Python and python-can are installed (see [`tools/README.md`](../tools/README.md)), the PEAK tool's decoder can decode the reply. No adapter is needed. In a PowerShell window in the repository folder, paste the hex that follows `DR: `, starting with `6113`, in place of `PASTE_HEX_HERE`:

```powershell
python -c "import sys; sys.path.insert(0, 'tools'); import twizy_cluster_dtc as t; t.print_ovms(t.decode_ovms_block(t.parse_hex(sys.argv[1])[2:]), {})" PASTE_HEX_HERE
```

For the OVMS test vector, the first lines of the output are:

```
6 stored fault(s), 2 currently present
  #01  ECU   4 / DTC   1  rev0  FailPresent G1 Memorize
        at 50438 km, n/a, SOC 94 %, 12V 13 V, time counter 0, ignition cycle 255
        raw 04 01 26 0A 00 C5 06 FF 00 5E FF
```

### 6.2 The VIN (`21 81`)

Drop the leading `6181` and take the next 34 hex digits. Each pair is one ASCII character; a Renault VIN normally starts `VF1` (`564631`). The last 4 hex digits are a checksum. To convert the pairs in PowerShell, paste the 34 digits in place of `PASTE_34_HEX_DIGITS`:

```powershell
$h = 'PASTE_34_HEX_DIGITS'; -join ($h -split '(..)' | Where-Object { $_ } | ForEach-Object { [char][Convert]::ToByte($_, 16) })
```

Convert the `21 80` identification reply the same way to see any readable text in it.

---

## 7. Interpreting the result

- **Active or stored:** a slot with `FailPresent` set is active now; the others are history. To see which faults come back, switch the key off and on, then read again from step 2.
- **What the fault is:** `EcuName` / `NumDTC` are Renault-internal numbers. A community list mapping them to Renault DF codes is on [twizy-forum.de](https://www.twizy-forum.de/ovms/86362-liste-df-codes-dtc) (login required). Record what you find in a copy of [`tools/cluster_dtc_names_template.csv`](../tools/cluster_dtc_names_template.csv); the PEAK tool can then label faults with `--dtc-names`.
- **When and how it happened:** the odometer in each slot puts the faults in order. Speed and SOC show the driving state at the time. A low 12 V reading points to the 12 V supply.
- **Cross-checks:** compare the odometer and conditions with any SEVCON faults (see the BUSMASTER procedure) and with what the driver noticed. If you use `da` to address another ECU, send `da 743 763` again before you next read the cluster.
- **Ten slots only:** it isn't known how the cluster chooses which record to replace when all ten are full, so read the faults soon after a problem appears.

---

## 8. Findings record

| Item | Value |
|---|---|
| Date and time | |
| Car: VIN, odometer on the display, Twizy 45 or 80 | |
| Warning lights shown and symptoms | |
| Twizy-Cfg version (top of the help screen) | |
| Terminal log file (if any) | |
| Reply to `dr 10C0` | |
| Reply to `dr 2113` (first) | |
| Reply to `dr 2113` (second) | |
| Reply to `dr 2181` | |
| Reply to `dr 2180` | |
| Reply to `dr 1081` | |

| Slot | Raw (22 hex digits) | ECU / DTC | Flags set | Odometer (km) | Speed (km/h) | SOC (%) | 12 V (V) | Ignition cycle | Time counter | Description, if known |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | | | | | | | | | | |

---

## 9. Limitations

- **Not yet tried on a car.** The steps follow the Twizy-Cfg source code and README and the OVMS code. Real-car results, including the exact replies, should be added here.
- **The `10 C0` session:** OVMS sends it and the README example doesn't. It isn't known which clusters need it.
- **No keep-alive:** the sketch sends no "tester present", so a session can time out between commands (§4).
- **Unconfirmed fields:** the meanings of `Bt`, `Ef`, `Dc`, `DNS`, `IgnitionCycle` and `TimeCounter`, and the polarity of `Customer`, are marked uncertain in OVMS.
- **Reply length:** recent versions of the iso-tp library (2026) cut a reply to 128 bytes. Older versions may not check the length, so a reply longer than the sketch's 200-byte buffer could crash the sketch. The 112-byte `21 13` reply fits both.
- **The address is lost on every reset** (§2.1).
- **Response pending:** the sketch doesn't wait for a late reply after `7F … 78` (§5).
