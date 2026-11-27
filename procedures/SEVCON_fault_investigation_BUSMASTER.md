# Procedure: investigating SEVCON motor-controller faults on a Renault Twizy with BUSMASTER

| | |
|---|---|
| Applies to | Renault Twizy 45 and 80, all years (SEVCON Gen4, CANopen node 1) |
| Tool | BUSMASTER 3.2.x on Windows, with a CAN interface supported by BUSMASTER |
| Database | [`derived/Renault_Twizy_consolidated.dbf`](../derived/Renault_Twizy_consolidated.dbf) (BUSMASTER) or [`.dbc`](../derived/Renault_Twizy_consolidated.dbc) (other tools) |
| Fault lookup | [`derived/sevcon_fault_codes.csv`](../derived/sevcon_fault_codes.csv): the 160 SEVCON fault IDs, each with severity, description and recommended action (from OVMS, MIT licence) |
| Background | [`INDEX.md`](../INDEX.md) §5–6; the DBC comments on `0x081`, `0x701` and the SDO frames |

The procedure has four stages:

- **Stage A:** listen and record.
- **Stage B:** decode and correlate the faults.
- **Stage C** (optional): query the controller directly, by hand in BUSMASTER or with the Twizy-Cfg Arduino shell.
- **Stage D:** analyse the log offline.

Stages A, B and D only listen to the bus. Stage C transmits requests and is optional.

---

## 1. Where SEVCON fault information appears

| Source | Frame | Kind | What it gives you |
|---|---|---|---|
| **Emergency (EMCY)** | `0x081`, sent when a fault occurs or clears | Standard CANopen frame carrying a SEVCON fault ID | **The fault ID** (bytes 3–4), its CANopen category (bytes 0–1) and the error-register bits (byte 2). This is the primary evidence. |
| **Heartbeat** | `0x701`, every 500 ms | Standard CANopen | Controller state: `05` operational, `7F` pre-operational (configuration mode), `00` boot-up, `04` stopped. A gap means the controller reset or lost power. |
| **SYNC** | `0x080`, every 20 ms | Standard CANopen | Produced by the SEVCON. If it stops, the controller is offline. |
| **Drive state** | `0x59B`, every 100 ms | Twizy-specific | `CON_ControllerNibble` = 8 means a controller fault (no detail); `CON_Go`, gear, throttle and brake. |
| **SEVCON status** | `0x629`, every 100 ms | Twizy-specific | 3-byte status, normally `00 00 00`. **Not decoded yet**: record any non-zero value. |
| **Temperatures** | `0x196` byte 5, `0x59E` byte 5 | Twizy-specific | Motor and controller temperature (raw − 40 °C), for thermal-cutback faults. |
| **Controller memory** | SDO `0x601` → `0x581` (on request) | SEVCON objects | Active fault list, fault text, fault and event logs, event counters (Stage C). |

Faults that look like controller faults but come from elsewhere:

- **Battery power limits:** the battery controller (BMS) can cut power without any SEVCON fault. Watch `0x424` (`BMS_MaxDrivePower`, `BMS_MaxRecupPower`) and the BMS alerts in `0x628`.
- **Cluster fault codes:** Renault's own fault codes, kept by the instrument cluster, need a UDS request on `0x743`/`0x763`, which BUSMASTER doesn't do easily. Read them with [`tools/twizy_cluster_dtc.py`](../tools/twizy_cluster_dtc.py), which uses the same PEAK adapter (close BUSMASTER first so the channel is free), with a Twizy-Cfg Arduino ([`Cluster_fault_codes_Arduino_TwizyCfg.md`](Cluster_fault_codes_Arduino_TwizyCfg.md)), or with OVMS (`xrt dtc show`).

---

## 2. Safety and ground rules

1. **Secure the vehicle.** Park it on level ground with the handbrake on. Do Stages A–C stationary unless the fault only appears while driving. In that case a second person runs the laptop, and the interface stays in **listen-only** mode.
2. **Stages A, B and D are passive.** Don't open the Transmit window or start node simulation for them. If your interface driver offers a listen-only (silent) mode in *Channel Configuration*, enable it.
3. **Stage C transmits.** Send only the read requests and "selector" writes listed in §7, one at a time, with the key on and the car stationary (not in GO). **Never**:
   - send NMT commands (CAN ID `0x000`);
   - write any other SEVCON object;
   - write the login object `0x5000`;
   - write the log-reset flags (`0x4100.01`, `0x4110.01`, `0x4300.01`). Clearing the logs destroys evidence.
4. **Logins are recorded.** Every login to the SEVCON is recorded in its event log (Twizy-Cfg README). The BUSMASTER route doesn't log in. The optional Twizy-Cfg route for Stage C (§7.3) does, and so does OVMS: that access will show in the controller's history. Consider this if the car or battery is leased or under warranty.
5. **Don't add bus termination.** The vehicle bus is already terminated; switch off the interface's 120 Ω terminator if it has one.
6. **Bus speed is 500 kbit/s.** The wrong bit rate causes error frames, which can disturb the car.

---

## 3. Equipment and connections

- **BUSMASTER 3.2.x**, and a CAN interface whose driver BUSMASTER supports (e.g. PEAK PCAN-USB, Kvaser, Vector, IXXAT, ETAS).
- **OBD-II to DB9 cable.** The OBD port is behind a plastic cover near the handbrake.

| OBD-II pin | Signal | DB9 pin (CiA 303-1, used by most interfaces) |
|---|---|---|
| 6 | CAN-H | 7 |
| 14 | CAN-L | 2 |
| 5 (4) | Signal (chassis) ground | 3 |

- **Files from this repository:**
  - `derived/Renault_Twizy_consolidated.dbf`.
  - `derived/sevcon_fault_codes.csv`.
  - Optionally `derived/Renault_Twizy_consolidated.dbc`, for the Python analysis in Stage D.

> **Fault names in the DBF.** The BUSMASTER file decodes all 11 signals of the EMCY frame `0x081`. It names the CANopen error categories and the 160 SEVCON fault IDs, and shows each ID with its hex code, message and severity, e.g. `0x4681 Unit in preoperational [Warning]`. The CSV adds the description and recommended action. An ID that isn't in the list shows as a number: read its text from the controller (C3).
>
> **If you reconvert the DBC yourself,** BUSMASTER's converter silently drops the fault-ID names and the `VBMS_Type` names again, because the fault-ID line is too long for it. Restore them with `python -I derived\tools\add_dbf_value_tables.py <dbc> <dbf> <dbf>`.

---

## 4. One-time BUSMASTER set-up

BUSMASTER menu labels vary slightly between versions. The paths below are for 3.2.x.

1. **Driver:** *CAN → Driver Selection* → choose your interface.
2. **Channel:** *CAN → Channel Configuration* → 500 kbit/s; enable listen-only/silent if offered.
3. **Database:** *CAN → Database → Associate…* → `derived/Renault_Twizy_consolidated.dbf`.
4. **Message window:** switch on *Interpret* so frames are decoded with the database. Use *Overwrite* mode for a live view (one line per ID) and *Append* mode to see each EMCY event.
5. **Filters:** *CAN → Filter Configuration* (or *Configure → App Filters*). Create:
   - `SEVCON`: IDs `0x080 0x081 0x196 0x19F 0x59B 0x59E 0x629 0x701 0x581 0x601`.
   - `Context`: IDs `0x155 0x424 0x55F 0x597 0x599 0x628`.

   Apply these to the **message display only**, never to logging.
6. **Signal Watch:** *CAN → Signal Watch → Configure*. Add:

   | Message | Signals |
   |---|---|
   | `SEVCON_EMCY` | `SEVCON_FaultId`, `SEVCON_EMCY_ErrorCode`, the eight `SEVCON_ErrReg_*` bits |
   | `SEVCON_Heartbeat` | `SEVCON_NMT_State` |
   | `CON_59B_Drive` | `CON_ControllerNibble`, `CON_Go`, `CON_Gear`, `CON_ThrottlePedal` |
   | `CON_629_Status` | `CON_StatusCode` |
   | `CON_196_Motor` | `CON_MotorTemp` |
   | `CON_59E_Distance` | `CON_ControllerTemp` |
   | `BMS_424_Limits` | `BMS_MaxDrivePower`, `BMS_MaxRecupPower` |
   | `BMS_155_Status` | `BMS_Current`, `BMS_SOC` |
   | `BMS_55F_PackVoltage` | `BMS_PackVoltage1` |
   | `BMS_628_Status` | the three `BMS_Alert*` bits |
   | `CHG_597_Status` | `CHG_KeyOn` |
7. **Graph (optional):** *CAN → Graph Window*. Plot `CON_MotorTemp`, `CON_ControllerTemp`, `BMS_Current`, `BMS_PackVoltage1` and `BMS_MaxDrivePower`.
8. **Logging:** *CAN → Logging → Configure*:
   - log file `Twizy_<VIN-suffix>_<date>.log`;
   - **all IDs, no filter**;
   - absolute (system) time stamps;
   - hex numbers.
9. **Save** the whole set-up with *File → Configuration → Save As* `Twizy_SEVCON.cfx`, so later sessions start identically.

---

## 5. Stage A: passive capture

1. With the **key off**, connect the cable and *Connect* BUSMASTER (the bus is silent while the car is off). **Start logging.**
2. **Key on.** Check that start-up looks normal:
   - SYNC `0x080` appears every 20 ms.
   - Heartbeat `0x701` goes `00` (boot-up) → `05` (operational), then repeats every 500 ms.
   - `0x59B`, `0x59E` and `0x629` begin.
   - `0x628` and `0x629` read `00 00 00`.
3. **Press GO.** `CON_Go` = 1 and `CON_ControllerNibble` = 4.
4. **Reproduce the symptom**, e.g. select D/R, apply throttle, drive or charge as the complaint requires. Note the wall-clock time and what you did at each step; a spoken note on a phone is fine.
5. Watch for **`0x081` frames**: each fault produces at least one. Per CANopen, a frame with error code `0x0000` ("error reset") should follow when the fault clears; this hasn't been confirmed on the Twizy yet, so note whether it appears.
6. Key off, wait 10 s for the bus to go quiet, then **stop logging**. Keep the log file unchanged as the original record.

**A normal car shows:**

- Heartbeat `05`.
- No `0x081` frames, except **`0x488E` "Mom dir"**, which appears whenever D or R is pressed without GO. That is a normal event, not a defect.
- `0x629` and `0x628` at `00 00 00`.
- `CON_ControllerNibble` 4 while in GO.

---

## 6. Stage B: decode and correlate each fault

For every `0x081` frame in the log or message window, fill in a row of the findings record (§9).

1. **Is it a clear?** `SEVCON_EMCY_ErrorCode` = `0x0000` means "error reset": the previous fault cleared. Note the time.
2. **Fault ID:** read `SEVCON_FaultId` (or raw bytes 3–4, low byte first). BUSMASTER shows its hex code, message and severity. Look it up in `sevcon_fault_codes.csv` for the description and recommended action.
3. **Category and register:** note `SEVCON_EMCY_ErrorCode`, e.g. `0x1000` generic, `0x5000` device hardware. Note which `SEVCON_ErrReg_*` bits are set: generic, current, voltage, temperature, communication.
4. **Extra data:** note bytes 5–7 (`SEVCON_EMCY_ExtraData`) raw. Their meaning isn't known, so recording them helps decode them later.

**Worked examples** (from the community object list):

| Frame `0x081` | Error code | Register | Fault ID | Meaning |
|---|---|---|---|---|
| `00 10 01 8E 48 00 00 00` | `0x1000` generic | `0x01` generic | `0x488E` | Mom dir: D/R pressed before GO [Drive inhibit]. Normal. |
| `00 50 40 02 51 03 03 00` | `0x5000` device hardware | `0x40` (bit 6) | `0x5102` | Line contactor welded [Very severe]: contactor closed with the coil off. Check the contactor and its wiring. |

**Severity classes** (SEVCON Gen4 general meaning; check the Gen4 manual for exact reset rules):

| Severity | Typical effect |
|---|---|
| Warning | Information only, or reduced performance (cutback). Driving continues. |
| Drive inhibit | Drive is blocked until the condition is removed (e.g. release the throttle or direction switch). |
| Severe | Drive stops; usually needs a key cycle. |
| Very severe | Contactor opens; needs a key cycle and usually a repair. |
| Return to base | Needs service attention before the controller will run normally. |

**Correlate each fault with the surrounding ±2 s of the log:**

| Check | Signals | Points to |
|---|---|---|
| Controller state | `SEVCON_NMT_State` | `7F` together with fault `0x4681` means the controller was left in configuration mode, e.g. by a tuning tool. A heartbeat gap means a controller reset or supply dip. |
| Fault flag | `CON_ControllerNibble` = 8, `CON_Go` drops | Confirms the controller acted on the fault. |
| Temperatures | `CON_MotorTemp`, `CON_ControllerTemp` | Thermal cutback faults (`0x4603`, `0x49C2`, `0x4A01`). |
| Battery voltage | `BMS_PackVoltage1`, `BMS_Current` | Low/high battery cut (`0x45C3`, `0x45C4`), critical supply (`0x4DC3`), precharge failure (`0x51C2`). |
| Battery limits | `BMS_MaxDrivePower`, `BMS_MaxRecupPower`, `BMS_628_*` alerts | A power loss caused by the **battery** rather than the controller (no EMCY frame). |
| Throttle at start-up | `CON_ThrottlePedal`, `CON_Gear` | Throttle fault `0x4981` (> 20 % at power-up), sequence fault `0x4884` (drive switch active at power-up), Twizy throttle warning `0x4581`. |
| Key and charger | `CHG_KeyOn`, `CHG_PluggedIn` | Faults raised during power-up or power-down transitions. |
| Twizy status | `CON_StatusCode` (`0x629`) | Record any non-zero value next to the fault ID. These values are undecoded so far. |

---

## 7. Stage C: query the SEVCON directly (optional, transmits)

Use this stage when the fault is no longer active, or when you need the controller's own history. Preconditions:

- Key on, car stationary, not in GO.
- Listen-only mode **off** (for this BUSMASTER route; with Twizy-Cfg, §7.3, it stays on).
- Logging still running, so the exchange is recorded.

Open *CAN → Transmit Window*, add message `0x601`, standard frame, DLC 8, single shot. Send one request, wait for the `0x581` reply, then send the next.

### 7.1 SDO frame primer (CANopen, all values little-endian)

| Purpose | `0x601` bytes 0–7 | `0x581` reply |
|---|---|---|
| Read object `IIII.SS` | `40 Il Ih SS 00 00 00 00` | `4F`/`4B`/`47`/`43` `Il Ih SS d0 d1 d2 d3`: 1, 2, 3 or 4 data bytes |
| Write a 2-byte selector | `2B Il Ih SS v0 v1 00 00` | `60 Il Ih SS 00 00 00 00`: write accepted |
| Read a string (segmented) | `40 Il Ih SS 00…` | `41 Il Ih SS n0 n1 n2 n3` = length. Then send `60 00 00 00 00 00 00 00` and `70 00…` alternately; each reply carries 7 bytes. A reply with bit 0 of byte 0 set is the last. |
| Refused | – | `80 Il Ih SS a0 a1 a2 a3` = abort code (Appendix B) |

`Il Ih` is the object index, low byte first: index `0x5300` is sent as `00 53`.

### 7.2 Requests

| Step | Purpose | Send to `0x601` | Read the reply as |
|---|---|---|---|
| C1 | Identify the controller | `40 18 10 02 00 00 00 00` (`0x1018.02`) | `43 18 10 02 2D 30 12 07` = `0x0712302D` G4845 (**Twizy 80**); `0x0712301B` = G4827 (**Twizy 45**) |
| C1 | Error register | `40 01 10 00 00 00 00 00` (`0x1001`) | 1 byte; same bits as EMCY byte 2. 0 = no error. |
| C1 | Software version (string) | `40 0A 10 00 …` (`0x100A`), then segments | e.g. `0712.0002`. **`0712.0003` or higher = tuning-locked** (from ~06/2016) |
| C2 | Number of active faults | `40 00 53 01 …` (`0x5300.01`) | U16 count *N* |
| C2 | Select active fault *n* (0 … *N*−1) | `2B 00 53 02 nn 00 00 00` | `60 …` |
| C2 | Read the selected fault ID | `40 00 53 03 …` (`0x5300.03`) | U16 fault ID → look it up in the CSV |
| C2 | Main fault ID | `40 20 53 00 …` (`0x5320`) | U16 (inferred meaning: the current main fault) |
| C3 | Fault text, select ID | `2B 10 56 01 Fl Fh 00 00` (`0x5610.01` = fault ID) | `60 …` |
| C3 | Fault text, read | `40 10 56 02 …` (`0x5610.02`), then segments | Description string from the controller; useful for IDs not in the CSV |
| C4 | Fault log, number of entries | `40 10 41 02 …` (`0x4110.02`) | U16 count |
| C4 | Fault log, select entry *n* | `2B 11 41 00 nn 00 00 00` (`0x4111`) | `60 …` |
| C4 | Fault log, read entry | `40 12 41 01` … `40 12 41 06` (`0x4112.01–.06`) | `.01` fault ID (U16), `.02` hour (U16), `.03` minute/second (U8), `.04–.06` data 1–3 (U8) |
| C5 | System log | as C4 with `0x4100.02` (count), `0x4101` (select), `0x4102.01–.06` | Same layout; includes events such as logins |
| C6 | Event counter *n* | `40 01+n 42 01` … `.06` (`0x4201+n`) | `.01` fault ID, `.02` first hour, `.03` first min/sec, `.04` last hour, `.05` last min/sec, `.06` count |
| C7 | Time base | `40 00 52 01 …` / `40 00 52 02 …` (`0x5200.01/.02`) | Key-on hours and minute/second of the controller clock: use this to place log entries in time |
| C8 | Why a request was refused | `40 10 53 00 …` (`0x5310`) | SEVCON reason code (Appendix B), e.g. 8 = access level too low |

Notes:

- The log time stamps use the controller's key-on clock (C7), not the calendar. The exact minute/second byte encoding isn't documented here; OVMS reports it raw.
- **The standard CANopen error history (`0x1003`) is not implemented on this controller.** Use the logs instead.
- **If the log objects are refused** (abort `0x08000000`, then `0x5310` = 8 "access level too low"), they need a higher access level. OVMS (`xrt cfg showlogs`) and Twizy-Cfg (§7.3) log in automatically. The BUSMASTER route deliberately stops here, because a login is recorded in the controller (§2.4).
- Live values for context, as named in the fault descriptions: battery voltage `0x5100.01`, capacitor voltage `0x5100.03`, motor temperature `0x4600.03`, throttle `0x2620.00`. These are raw values; see the Gen4 manual or OVMS `rt_sevcon_mon.cpp` for scaling.

### 7.3 Alternative: Stage C with the Twizy-Cfg Arduino shell

If you have a working Twizy-Cfg Arduino (V2 or later, with an MCP2515 CAN module), it can make the Stage C requests from typed commands instead of hand-built frames:

- Text objects (fault text, software version) take one command, where the Transmit window needs the segmented transfer done by hand.
- When the controller refuses a request, the sketch reads the reason code from `0x5310` itself and prints it.

It is an SDO shell only. It can't capture EMCY frames or any other broadcast, so Stages A, B and D still need BUSMASTER. Command details are in the Twizy-Cfg README ([`sources/05_Twizy-Cfg_SEVCON-CANopen/README.md`](../sources/05_Twizy-Cfg_SEVCON-CANopen/README.md)).

**Before you choose this route:**

1. **It logs in to the controller.** Before its first `r` or `rs`, Twizy-Cfg logs in at access level 4: it writes the password to `0x5000`.
   - The login is recorded in the controller's event logs (see C5).
   - Twizy-Cfg has no logout command.
   - If the login record matters (leased car or battery, warranty claim), use §7.2 instead.
2. **If the login fails, nothing is read.** For example, the sketch stops with "Unknown controller type" if `0x1018.02` isn't one of the two Twizy controllers.
3. **The same shell holds the tuning commands.** Type only the commands in the table below. In particular never type:
   - `set`, `reset`, `load`, `drive`, `recup`, `ramps`, `rampl`, `smooth`, `speed`, `power`, `tsmap` or `brakelight`. On a controller with firmware `0712.0002` or earlier these can change its tuning. `reset` with no argument tries to apply the default profile.
   - `p` or `o` (they change the controller's state);
   - `w` or `wo` on any object other than the four selectors in the table.
4. **A mistyped command also sends a request.** The sketch then sends the controller its "go operational" request (`0x2800` = 0). That changes nothing while the controller is operational.

**Set-up:**

1. Keep BUSMASTER logging as in Stage A, **in listen-only mode**. The Arduino transmits and its CAN module acknowledges frames, so BUSMASTER doesn't need to. The log then holds the whole SDO exchange with timestamps, next to the EMCY frames.
2. Connect the Arduino to the same bus, for example with an OBD Y-splitter cable.
3. Use a serial terminal at **1,000,000 baud** with line ending **New Line**. Send one command at a time and wait for the `>` prompt. Pasting several lines at once garbles them.
4. Key on, car stationary, not in GO.

`<index>` and `<sub>` are hexadecimal. The value in a `w` command is **decimal**: to convert a fault ID, type it into PowerShell as a hex number, e.g. `0x4681` prints `18049`.

| Step | Twizy-Cfg command | Purpose (as in §7.2) |
|---|---|---|
| C1 | `r 1018 02` | Controller type: `0x0712302D` Twizy 80, `0x0712301B` Twizy 45 |
| C1 | `r 1001 00` | Error register |
| C1 | `rs 100a 00` | Software version. `0712.0003` or higher = tuning-locked. |
| C2 | `r 5300 01` | Number of active faults *N* |
| C2 | `w 5300 02 <n>` | Select active fault *n* (0 … *N*−1) |
| C2 | `r 5300 03` | ID of the selected active fault |
| C2 | `r 5320 00` | Main fault ID |
| C3 | `w 5610 01 <id>` | Select a fault ID for its text (decimal) |
| C3 | `rs 5610 02` | Fault text, e.g. `Preop` for `0x4681` |
| C4 | `r 4110 02` | Fault log: number of entries |
| C4 | `w 4111 00 <n>` | Select fault-log entry *n* |
| C4 | `r 4112 01` … `r 4112 06` | Entry: fault ID, hour, minute/second, data 1–3 |
| C5 | `r 4100 02`, `w 4101 00 <n>`, `r 4102 01` … `r 4102 06` | System log, same layout as C4 |
| C6 | `r 4201 01` … `r 4201 06`, then `r 4202 01` … | Event counters 0, 1, … |
| C7 | `r 5200 01`, `r 5200 02` | Controller key-on clock (hours, minute/second) |
| – | `r 5100 01`, `r 5100 03`, `r 4600 03`, `r 2620 00` | Live values (raw), as in the §7.2 notes |

C8 isn't needed: the sketch reads `0x5310` itself when the controller refuses a request.

**Reading the output.** Each reply shows the object, the value in hex and, for numbers, the value in decimal. The first read also confirms the login:

```
> r 1018 02
Logged into SEVCON, car type: Twizy80
R:  SDO 0x1018.02: 0x0712302D = 118632493

> rs 100a 00
RS: 0x100A.00=0712.0002

> w 5300 02 0
W: OLD: SDO 0x5300.02: 0x0000 = 0 => NEW: 0
```

| Reply contains | Meaning |
|---|---|
| `= <number>` | The value. Fault IDs are shown in hex (`0x4681 = 18049`), so look up the hex form in `sevcon_fault_codes.csv`. |
| `ABORT … 0x080000xx` | Refused. `xx` is the SEVCON reason code from `0x5310`, in hex (Appendix B): e.g. `0x08000010` is reason 16, cannot read log. The sketch also prints a few in words, such as `ACCESS LEVEL TOO LOW`. |
| `ABORT …` with any other code | A standard abort code (Appendix B) |
| `SEVCON OFFLINE` | No reply from the controller: check that the key is on. |

Copy the terminal output into the findings record (§9), or use PuTTY with session logging so you keep a file. With many log entries, OVMS (`xrt cfg showlogs`) reads C2 to C7 in one command. It also logs in to the controller.

---

## 8. Stage D: offline analysis

1. **In BUSMASTER:**
   - *CAN → Replay → Configure* with your log file. Associate the `.dbf`, apply the `SEVCON` display filter and step through.
   - Use *Append* mode to list every `0x081` with its time stamp.
2. **Tabulate:** for each EMCY frame, record:
   - the time;
   - the fault ID with its CSV message and severity;
   - the clear time (the next `0x081` with error code `0x0000`);
   - the correlated signals from §6.
3. **Spot patterns:**
   - a fault that appears only after a temperature or voltage threshold;
   - only at key-on (sequence or throttle faults);
   - only during charging;
   - repeated contactor faults;
   - heartbeat gaps (supply dips).
4. **Optional, scripted analysis via the DBC:** export the log to ASC (*Tools → Format Converter*, BUSMASTER log → ASC) and decode it with Python. The DBC gives the same fault-ID names as the DBF:

```python
import can, cantools
db = cantools.database.load_file("derived/Renault_Twizy_consolidated.dbc")
for msg in can.ASCReader("Twizy_log.asc"):
    if msg.arbitration_id == 0x081:
        d = db.decode_message(0x081, msg.data, decode_choices=True)
        print(f"{msg.timestamp:.3f}  {d['SEVCON_EMCY_ErrorCode']}  {d['SEVCON_FaultId']}")
```

---

## 9. Findings record

| # | Time | `0x081` raw | Fault ID | Severity / message (CSV) | Category / register bits | Cleared at | NMT state | Ctrl nibble / GO | T motor / T ctrl | Pack V / current | BMS limits / alerts | `0x629` | Operator action at the time |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | | | | | | | | | | | | | |

Also record:

- the car: VIN suffix (`0x69F`), odometer (`0x599`) and Twizy 45/80 (C1);
- the SEVCON software version (C1);
- the BUSMASTER log file name;
- the active fault list (C2) and fault log entries (C4);
- if Stage C used Twizy-Cfg: that a login was made, at what time, and the terminal log file name.

---

## 10. Limitations of this procedure

- The fault-ID list (160 IDs) comes from OVMS. If an ID isn't in the CSV, read its text from the controller (C3).
- EMCY bytes 5–7, error-register bit 6, and the content of `0x629` are not decoded yet. Recording them in §9 is how they will eventually be decoded.
- The SEVCON logs may need a login (§7.2 notes). The BUSMASTER route doesn't log in; the Twizy-Cfg route (§7.3) does.
- The Twizy-Cfg route hasn't been tried on a car yet. Its commands and the example output come from the sketch's source code.
- Renault's own fault codes (the cluster codes) need UDS via `0x743`/`0x763`; use [`tools/twizy_cluster_dtc.py`](../tools/twizy_cluster_dtc.py) or OVMS.

---

## Appendix A: SEVCON fault IDs most relevant to the Twizy

The full list is in [`derived/sevcon_fault_codes.csv`](../derived/sevcon_fault_codes.csv).

| ID | Severity | Message | Note |
|---|---|---|---|
| `0x488E` | Drive inhibit | Mom dir fault | D/R pressed before GO; **normal event** |
| `0x4681` | Warning | Unit in preoperational | Controller in configuration mode (tool session, or left there) |
| `0x4F01` | Severe | Unexpected slave state | A CANopen node changed state unexpectedly |
| `0x4884` | Drive inhibit | Sequence fault | Drive switch active at power-up |
| `0x4981` | Drive inhibit | Throttle fault | Throttle > 20 % at power-up |
| `0x4581` | Warning | Throttle fault (warn) | Throttle warning, used on the Twizy |
| `0x4582` / `0x4583` | Warning | Safety case 1 / 2 | Throttle appears stuck (case 2 latches until repair and power cycle) |
| `0x4603` | Warning | Motor in thermal cutback | High motor temperature reduced power |
| `0x49C2` / `0x4A01` | Drive inhibit | Entering cutback / Cutback | Thermal or voltage cutback |
| `0x45C3` / `0x45C4` | Warning | Low / High battery cut | Battery voltage outside limits |
| `0x4DC3` | Severe | Power supply critical | Battery voltage below critical level |
| `0x51C2` | Very severe | Capacitor precharge failure | Capacitor voltage did not rise at power-up: check power wiring |
| `0x5101` / `0x5102` | Very severe | Line contactor open / welded | Check the line contactor and wiring |
| `0x54C1` | Return to base | DP overvoltage | B+ voltage above the controller rating |

## Appendix B: why a request was refused

Standard CANopen SDO abort codes (bytes 4–7 of an `0x80` reply, little-endian):

| Abort code | Meaning |
|---|---|
| `0x05030000` | Toggle bit not alternated (segmented transfer out of step: restart it) |
| `0x05040000` | SDO protocol timed out |
| `0x05040001` | Command specifier not valid |
| `0x06010000` | Unsupported access to the object |
| `0x06010001` | Attempt to read a write-only object |
| `0x06010002` | Attempt to write a read-only object |
| `0x06020000` | Object does not exist |
| `0x06090011` | Sub-index does not exist |
| `0x06090030` | Value range exceeded |
| `0x08000000` | General error: read `0x5310` for the SEVCON reason |
| `0x08000020` | Data cannot be transferred or stored |
| `0x08000022` | Data cannot be transferred because of the device state |

SEVCON reason codes in `0x5310` (from OVMS `rt_sevcon_faults.cpp`):

| Code | Reason | Code | Reason |
|---|---|---|---|
| 0 | No error | 13 | EEPROM write failed |
| 1 | General error | 14 | Unable to reset service time |
| 2 | Nothing to transmit | 15 | Cannot reset log |
| 3 | Invalid service | 16 | Cannot read log |
| 4 | Not in pre-operational | 17 | Invalid store command |
| 5 | Not in operational | 18 | Bootloader failure |
| 6 | Can't go to pre-operational | 19 | DSP update failed |
| 7 | Can't go to operational | 20 | GIO module error |
| 8 | Access level too low | 21 | Backdoor write failed |
| 9 | Login failed | 23 / 24 | Cannot write to / read from DSP |
| 10 | Range underflow | 25 | Peek time-out |
| 11 | Range overflow | 32 | Checksum calculation failed |
| 12 | Invalid value | 33 | PDO not copied |
