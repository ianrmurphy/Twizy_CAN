# Renault Twizy CAN bus: source index and quality review

Compiled 2026-11-26. This folder collects every public Renault Twizy CAN definition I could find: DBC files, CAN ID lists, decoder source code, spreadsheets and real captures. Each source is graded for quality and checked against the known model-year variants.

---

## 1. Key findings

1. **No genuine Twizy DBC file is published anywhere.** I searched GitHub repositories and code, GitHub topics, opendbc-style collections, CanZE, OVMS, Battery-Emulator, twizy-forum.de, goingelectric.de, openvehicles.com, Hackaday, endless-sphere and university theses. The only project with "dbc" in its name, `twizy-dbc-for-torque-pro`, contains just a CSV export of the community object list.
2. **Almost all public knowledge traces back to two related primary sources**, both from Michael Balzer ("dexter"), who reverse-engineered a **2012 Twizy 80** in 2012/13:
   - The **"Twizy CANBUS Objektverzeichnis"** Google Sheet (German), a community object list.
   - The **OVMS Renault Twizy module** (v2 2012–2019, v3 2017–today).

   The independent implementations (Battery-Emulator, hobby displays, the tuner apps) agree with these sources wherever they overlap.
3. I built **[`derived/Renault_Twizy_consolidated.dbc`](derived/Renault_Twizy_consolidated.dbc)** from the cross-checked sources. It has 29 messages and 113 signals, and every signal is tagged with a confidence level (A/B/C). Version 0.2 added SEVCON fault decoding: the CANopen EMCY layout, error-register bits, and value tables for the CiA 301 error codes and the 160 SEVCON fault IDs from OVMS.
   - It loads in cantools with `strict=True`.
   - It decodes **32 of 32** reference frames to their documented values.
   - On a 2021 capture it agrees **100 %** with the dataset authors' own decoded SOC, speed, exact speed and odometer. See [`derived/validation_report.md`](derived/validation_report.md).
4. **The broadcast layout appears unchanged across model years.** The real differences between cars are:
   - Twizy 45 vs Twizy 80: different SEVCON controller and gearbox, which changes the rpm-to-speed ratio.
   - The SEVCON firmware lock from about June 2016 (`0712.0003`), which blocks SDO tuning writes only.
   - Battery "V1" vs "V2", visible in the BMS power limits.
   - Charger revisions, visible in `0x597` byte 4.

   Production moved to Busan in 2019. The only recent-build data point is a low-mileage Moroccan car (captures from 2021 and 2025). It shows the same ID set and decodes perfectly, but it is **one car** and its build year is unconfirmed.
5. **The main traps** (details in §5):
   - **Current sign:** sources disagree on the sign convention for `0x155` current.
   - **`0x55E` bytes 6–7:** labelled "battery km", but they appear to mirror the vehicle odometer.
   - **`0x425` voltage fields:** the scaling is unknown.
   - **`rakkipe/Twizy-pb-bt`:** the original repository decodes several frames wrongly.

---

## 2. Folder layout

| Path | Contents |
|---|---|
| [`INDEX.md`](INDEX.md) | This document. |
| [`derived/Renault_Twizy_consolidated.dbc`](derived/Renault_Twizy_consolidated.dbc) | Consolidated DBC (my work, built from the sources below). Signal comments carry the confidence tag and source notes. |
| [`derived/signal_source_matrix.csv`](derived/signal_source_matrix.csv) | Signal-by-signal matrix showing which source defines what, whether they agree, and the confidence level. |
| [`derived/validation_report.md`](derived/validation_report.md) | Results of decoding the reference frames and the two capture sets with the DBC. |
| [`derived/tools/validate_dbc.py`](derived/tools/validate_dbc.py) | Script that produces the report (stdlib + cantools). |
| [`sources/01_OVMS-v3_vehicle_renaulttwizy/`](sources/01_OVMS-v3_vehicle_renaulttwizy/) | OVMS v3 Twizy module. [`rt_can.cpp`](sources/01_OVMS-v3_vehicle_renaulttwizy/src/rt_can.cpp) is the reference decoder; also UDS (`rt_obd2.cpp`), SEVCON CANopen, test frames and docs. |
| [`sources/02_OVMS-v2_vehicle_twizy/`](sources/02_OVMS-v2_vehicle_twizy/) | Legacy OVMS v2 firmware (`vehicle_twizy.c`, change log 2012–2019), the **old** object-list `.ods`, the SDO list and the user guide. |
| [`sources/03_Twizy-CANBUS-Objektverzeichnis_GoogleSheet/`](sources/03_Twizy-CANBUS-Objektverzeichnis_GoogleSheet/) | **Newest** export of the live object list (`.xlsx`, `.ods`, one CSV per sheet). |
| [`sources/04_Twizy-Virtual-BMS/`](sources/04_Twizy-Virtual-BMS/) | BMS emulator. Frame layouts are in `src/TwizyVirtualBMS.h`; `Protocol.ods` holds the BMS–charger–SEVCON state machine with traces and the `0x628` error codes. |
| [`sources/05_Twizy-Cfg_SEVCON-CANopen/`](sources/05_Twizy-Cfg_SEVCON-CANopen/) | SEVCON Gen4 SDO tool, SDO register list and a full DCF for firmware `0712.0002`. |
| [`sources/06_Battery-Emulator_RENAULT-TWIZY/`](sources/06_Battery-Emulator_RENAULT-TWIZY/) | Independent decoder for the battery pack's frames. |
| [`sources/07_CanZE_Twizy-profile/`](sources/07_CanZE_Twizy-profile/) | CanZE Twizy profile: diagnostic ECU addresses only. |
| [`sources/08_twizy-dbc-for-torque-pro/`](sources/08_twizy-dbc-for-torque-pro/) | "DBC" repository that actually holds only a CSV copy of the object list. |
| [`sources/09_Twizy-ChargeThrottle/`](sources/09_Twizy-ChargeThrottle/) | Charge-current throttling by overwriting `0x155` byte 0. |
| [`sources/10_third-party-decoders/`](sources/10_third-party-decoders/) | CanDisplay, TwizyDisplay, twizy-tuner (`Frames.kt`), rakkipe original and fixed, batteryWatch. |
| [`sources/11_forum-and-web-extracts/`](sources/11_forum-and-web-extracts/) | Text extracts of twizy-forum.de threads, the Hackaday table, Dexter's FAQ and other pages. |
| [`sources/12_capture-samples/`](sources/12_capture-samples/) | Real CAN captures: the RSK EV dataset (2021) and the V2X project (2025). |

Each `sources/*` folder has a `SOURCE.txt` with the URL, commit or revision, date and licence. The spreadsheets have CSV conversions alongside so they can be diffed.

> **Public repository note.** Copies whose upstream publishes no licence that allows redistribution are kept only in the local working copy and are git-ignored (see `.gitignore`). These are:
>
> - folder 03 (the Google Sheet export);
> - folder 08 (the torque-pro CSV);
> - five of the six decoders in folder 10 (everything except Bytewerk);
> - folder 11 (the forum and web text extracts);
> - the V2X captures in folder 12.
>
> In the public repo those folders hold only their `SOURCE.txt`, so you can fetch the originals from the listed URLs. Everything else is published under its upstream licence (MIT, LGPL-3.0, GPL-3.0 or CC BY 4.0, with licence files included). The analysis in this index and in `derived/` was done with all files present.

---

## 3. Source catalogue and quality grades

**Grades:**

- **A**: authoritative; widely deployed and/or validated on real cars.
- **B**: good but limited in scope, or derived from A.
- **C**: partial, outdated or misleading packaging.
- **D**: unreliable; do not use.

| # | Source | Type | Coverage | Vehicle / year basis | Grade | Assessment |
|---|---|---|---|---|---|---|
| 01 | OVMS v3 `vehicle_renaulttwizy` (dexter) | C++ decoder, MIT | 0x155, 196, 19F, 424, 425, 554–55F, 597, 599, 59B, 59E, 5D7, 627–629, 700. SDO to SEVCON. UDS to cluster for VIN and DTCs | Developed on the author's 2012 T80. In use by many owners 2017–2026 (T45 and T80, pre- and post-2016 SEVCON) | **A** | The best single reference. Includes validity gating (`0x155` byte 3 = 0x54, 0xFF fillers) and test frames. It does not document unknown bytes. |
| 02 | OVMS v2 `vehicle_twizy.c` | C decoder, MIT | Same as 01 plus `0x69F` VIN and `0x081` EMCY | Same car. Change log 11/2012–05/2019 | **A** (legacy) | Same decoding as v3. The bundled `CANBUS-Objektverzeichnis.ods` is an **older** snapshot of 03: it still marks 0x425 byte 1 as "Temperatur?". |
| 03 | Twizy CANBUS Objektverzeichnis (Google Sheet) | Spreadsheet (DE) | Every ID observed on the bus, byte by byte, with a "confirmed" flag. Also the charge protocol, BMS replay template and status-bit sheets | 2012/13 cars (twizy-forum.de community), updated since | **A** | The only list that includes the unknown and unconfirmed bytes. Byte numbers are **1-based** and units sometimes implicit, so cross-check against 01. |
| 04 | Twizy-Virtual-BMS (dexter) | Arduino lib, LGPL-3.0 | Generates all BMS frames (155, 424, 425, 554–55F, 628, 659, 700). Reacts to 423, 597, 599 | Proven in practice: the car accepts its frames in place of the original BMS (KlausBMS and others) | **A** for the BMS side | Strong evidence for BMS frame layouts. The 0x425 voltage scaling is explicitly an approximation. |
| 05 | Twizy-Cfg (dexter) | CANopen SDO tool, LGPL | SDO 0x601/0x581, register list, full DCF for SC firmware 0712.0002 | Pre-lock SEVCONs (≤ 0712.0002) | **A** for SDO | Not broadcast data. Its tuning registers are write-locked on 0712.0003+ SEVCONs. |
| 06 | Battery-Emulator `RENAULT-TWIZY.cpp` | C++, GPL-3.0 | 155, 424, 425, 554, 556, 557, 55E, 55F | Twizy pack on the bench (year unknown) | **B** | Independent, and agrees with 01 and 04. Uses the charge-positive current sign. |
| 07 | CanZE Twizy profile | CSV, GPL | Diagnostic addresses: cluster 743/763, LBC 79B/7BB, charger 792/793 | 2021 | **B** (narrow) | No broadcast signals. Useful as an ISO-TP/UDS address map. |
| 08 | `twizy-dbc-for-torque-pro` | CSV only | Copy of sheet 03 | – | **C** | Despite the name there is **no DBC**. The content matches the live sheet. |
| 09 | Twizy-ChargeThrottle (dexter) | Arduino | Overwrites `0x155` byte 0 | – | B | Confirms the meaning of the charge-level byte by active use. |
| 10a | bishibashiB Twizy_CanDisplay (2018) | Arduino | 155, 424, 425, 196, 597, 59E, 55F | Unknown year | B | The comments contain **real sample frames**, used as test vectors. It still uses the old 0x425 "temperature" naming. |
| 10b | normen TwizyDisplay (2023) | ESP32 | 424, 155, 196, 597, 59E, 55F, 19F | Unknown year | B | Consistent with 01. Contains the T80 rpm-to-kph formula. |
| 10c | drdeoc twizy-tuner `Frames.kt` (2026) | Kotlin | 155, 196, 424, 554–55F, 597, 599, 59B, 59E, 5D7, 69F | Ported from 01 and 03 | B | A faithful port with unit tests. Not independent evidence. |
| 10d | rakkipe Twizy-pb-bt **original** (2026) | ESP32 | Claims SOC in 0x424, speed in 0x155, current and voltage in 0x59E, "0x3F2 battery temperature" | None | **D** | **Wrong**, and contradicted by every other source and both captures. It also claims without evidence that "byte order varies per model year". |
| 10e | rakkipe Twizy-pb-bt-**fixed** | ESP32 + md | Curated subset of 03 | – | B | Explicitly corrects 10d. |
| 10f | Bytewerk twizy-batteryWatch | AVR | 0x423 as a charger/wake indicator | – | C | Narrow scope. |
| 11 | twizy-forum.de threads | Forum (DE) | Origin of the object list, SOH and battery V1/V2 hints, LBC diag `21 61` decode | 2012–2019 owners | B | High signal-to-noise when the author is dexter. One user's claim that 0x155 has a 100 ms period is wrong (it is 10 ms). |
| 11 | Hackaday CrunchTrack log (2015) | Web page | Example table: 0x155, "0x55" (typo for 0x554), 0x556 | – | **D** | Illustrative only; contains a typo. |
| 12a | RSK_Twizy_EV_Dataset (2021, CC BY 4.0) | Raw CAN + decoded columns | 24 IDs, about 31 k frames per trip | Moroccan Twizy (T80 gearbox), **≈1958 km in 04/2021**, so most likely a 2019+ Busan build (unconfirmed) | **A** as validation data | The decoded columns let the scaling be checked independently. Logging is sparse for the 1 Hz frames. |
| 12b | V2X_Twizy_project (2025) | Raw CAN | 19 IDs, about 3 k frames | **The same car as 12a** (VIN suffix `0816703`, odometer 3501–3599 km) | B | Adds charging-state frames (0x597 = B1, 0xFFFF speed markers). Not independent of 12a. |

**Considered and excluded:**

- Autonomous-driving research Twizys use their own drive-by-wire CAN or Apollo protos rather than the stock bus, so they don't help with the stock signals: StreetDrone SD-VehicleInterface, AIR-UFG, Chalmers autonomous-twizy / AutonomousTwizy / Twizy-Security, Monash twizy-hil.
- KlausBMS and Twizy_BMS_richie reuse 04.
- sero85 twizy-diagnose, TwizyPitPro and twizy-diag-tuning only use SEVCON SDO (TwizyPitPro has T45/T80 × 0712.0001/0002 profiles) and Zoe or Leaf diag maps.

---

## 4. Model-year and variant differences, and how they qualify each source

### 4.1 Timeline

| Period | Change | CAN impact | Evidence |
|---|---|---|---|
| 03/2012 | Launch. Built in Valladolid, Spain. **Twizy 45** (L6e, SEVCON **G4827**, product code `0x0712301B`) and **Twizy 80** (L7e, SEVCON **G4845**, `0x0712302D`). Battery rental | Same broadcast frames. The controllers can be told apart via SDO `0x1018.02` | OVMS `rt_sevcon.h` / `rt_sevcon.cpp` |
| 2012–2016 | SEVCON firmware `0712.0001`, then `0712.0002` | Fully readable and writable via SDO | Twizy-Cfg DCF 0712.0002; TwizyPitPro profiles for both |
| 12/2014 → 10/2019 | Twizy 45 **Cargo** (L6e-BU) | No CAN difference reported | ADAC catalogue |
| **~06–07/2016** | SEVCON firmware **`0712.0003`+, locked against tuning** | **SDO writes to tuning and battery-limit registers are refused.** Reads and all broadcast frames are unaffected | Twizy-Cfg README; OVMS docs ("tuning only SC firmware ≤ 0712.0002 / ~07/2016"); Dexter FAQ; TwizyX |
| undated | Battery **"V1" vs "V2"** (LG pack) | V2: `0x424` byte 2 recup limit can exceed **10 kW**. V1: outer cells (1 and 14) slightly higher when full | Dexter on twizy-forum 86005 (2019) |
| undated | **Charger revisions** | `0x597` byte 4: `0x29` (early), `0x2F` ("new charger"), **`0x2D`** on the 2021–25 Moroccan car | Object list note; capture samples 12a/12b |
| 2019 | Production moved to **Busan, Korea** (Dongshin Motech in the Renault Samsung plant). Cargo dropped; Bluetooth added later | **No change detected**: the 2021 and 2025 captures show exactly the 2012/13 ID set with plausible values | Wikipedia; NamuWiki (user-edited); captures 12a/12b |
| 2020 | UK sales with the battery included (no rental) | None (commercial) | Wikipedia |
| 2023 | End of production (09/2023 per Wikipedia, 12/2023 per NamuWiki) | – | – |

### 4.2 Variant effects that matter for decoding

| Variant | What differs | How to detect on CAN |
|---|---|---|
| T45 vs T80 | Gearbox and controller. OVMS defaults: T80 7250 rpm = 80 km/h (**90.6 rpm/kph**); T45 5814 rpm = 45 km/h (**129.2 rpm/kph**). Peak current 450 A vs 270 A | Ratio of `0x19F` rpm to `0x599`/`0x5D7` speed, or SDO `0x1018.02`. The 2021 capture gives 90.1 rpm/kph, so that car has a T80 gearbox |
| Locked SEVCON (≥ 0712.0003) | Tuning is impossible, but broadcast decoding is unchanged | SDO read `0x100A` (software version) |
| Battery V1/V2 | BMS power limits and cell spread | `0x424` byte 2 > 20 (> 10 kW) |
| Replacement packs (VirtualBMS, eDriver, Blazej…) | Up to 16 cells and 8 temperature sensors, plus an extra `0x700` frame | Presence of `0x700`; `0x554` byte 7 ≠ 0 |
| Swapped or "married" battery | `0x55E` odometer field shows the **vehicle** km, not the pack's own | Pack km only via LBC diag `21 61` on `0x79B/0x7BB` |

### 4.3 Which model years each source has actually been validated on

| Source | Validated on | Safe to apply to |
|---|---|---|
| 03 object list, 01/02 OVMS, 04 Virtual-BMS | 2012 T80 (author), plus a wide OVMS user base 2012–2016+ (T45 and T80, locked and unlocked) | All Spanish-built cars 2012–2018 (high confidence) |
| 12a/12b captures | One recent car, probably 2019+ Busan (unconfirmed), T80 gearbox | Evidence that the layout carries over to late production. **One sample only** |
| 05 Twizy-Cfg tuning tables | SEVCON 0712.0001/0002 | Read-only on post-06/2016 cars |
| 06 Battery-Emulator | One pack, year unknown | BMS frames only |
| 10x hobby decoders | Owners' cars, years unstated | Only where they agree with 01/03 |

**Gaps to close with your own logging:**

- A pre-2016 car and a confirmed 2019+ Busan car (compare `0x597` byte 4, `0x55F` bytes 0–4 and `0x425`).
- A **Twizy 45** capture, to confirm the 129 rpm/kph ratio and frame identity.

---

## 5. Cross-source discrepancies found

1. **`0x155` current sign.** All sources agree on 12 bits with raw 2000 = 0 A and 0.25 A per bit, but not on the sign:
   - **Discharge positive:** OVMS, drdeoc, normen and rakkipe-fixed.
   - **Charge positive:** Virtual-BMS and Battery-Emulator.
   - **Self-contradictory:** the object list's wording says "negativ=Entnahme" (negative = discharge), but its own sample table shows discharge as positive.

   The DBC uses charge-positive and documents this choice.
2. **`0x55E` bytes 6–7, "Akku-Kilometerstand" (battery km).** In the forum example `0x1008` = 41 040 km, against 41 043 km on the dashboard, on a car with a swapped battery. In the 2021 capture the values are 1950, 1960 and 1970 against 1958–1973 km on the dashboard. Virtual-BMS also copies `0x599`/10 into this field. Conclusion: it **mirrors the vehicle odometer**. True pack mileage needs UDS `21 61` (the forum decode gives 45 290 km).
3. **`0x425` byte 1.** The old ODS (in 02, 04 and CanDisplay) says "Temperatur?"; the live sheet, OVMS and Battery-Emulator read it as **available energy (0.1 kWh)**. The old copies are outdated.
4. **`0x425` bytes 4–7.** These look like voltages, but **no source knows the scaling**. Virtual-BMS uses a linear approximation (V ≈ raw/6.981 + 13.051), which gives 57.5 V for raw 310 and matches the sheet's example.
5. **`0x5D7` odometer.** The sheet says "32-bit / 1600", while OVMS uses the upper 28 bits × 0.01 km. These are mathematically identical, and both match the 2021 dataset's Odometer column to 0.01 km.
6. **`0x69F` VIN.** The last 7 digits are stored as reversed nibbles. OVMS v3 **disabled** this decoder (`#if 0`) and reads the full VIN from the cluster over UDS (`0x743/0x763`, `21 81`) instead.
7. **`0x155` period.** It is 10 ms per the object list, OVMS and the captures. A forum post says 100 ms, which is wrong.
8. **`0x5D7`/`0x599` speed.** `0xFFFF` means invalid; it is seen while charging in the 2025 capture. The object list states this only for `0x599`.
9. **Hackaday table:** "0x55" should be `0x554`. **rakkipe original:** wrong frame assignments throughout (see 10d).
10. **Unknown or unconfirmed bytes.** None of these have a known meaning; the DBC exposes some as raw signals marked [C]:
    - `0x155` byte 7.
    - `0x196` power request (9-bit).
    - `0x19F` bytes 0, 1 and 4–7.
    - `0x423` (except byte 0).
    - `0x55F` bytes 0–4.
    - `0x597` bytes 4–6.
    - `0x59B` bytes 2, 5, 6 and 7.
    - `0x627`, `0x629` and `0x659` content.

---

## 6. Quick reference: message list (stock bus)

The bus runs at 500 kbit/s with 11-bit IDs: OBD pin 6 = CAN-H, pin 14 = CAN-L. It is a single bus with no gateway, and it goes silent when the car is off. Byte numbers below are 0-based.

| ID | Sender | Period | DLC | Content | Conf. |
|---|---|---|---|---|---|
| 0x080 | SEVCON | 20 ms | 0 | CANopen SYNC | A |
| 0x081 | SEVCON | event | 8 | Standard CANopen EMCY: CiA 301 error code, error register, SEVCON fault ID in bytes 3–4 (little-endian, 160 IDs named in the DBC) | A/B |
| 0x155 | BMS | 10 ms | 8 | Charge level (×300 W), current, data-valid flag (0x54), SOC (/400) | A |
| 0x196 | SEVCON | 10 ms | 8 | Motor temperature (byte 5 − 40); power request (unconfirmed) | A/C |
| 0x19F | SEVCON | 10 ms | 8 | Motor rpm = (12-bit − 2000) × 10 | A |
| 0x423 | Charger | 100 ms | 8 | Charger → BMS on (03) / off (00) | B |
| 0x424 | BMS | 100 ms | 8 | Protocol state, max recup and drive power (×500 W), min/max temperature, SOH | A |
| 0x425 | BMS | 100 ms | 8 | Protocol state, available energy (0.1 kWh), voltage-like fields | A/C |
| 0x426 | Charger | 100 ms | 7 | Odometer copy (km) | B |
| 0x436 | Display | 100 ms | 6 | Minutes since the clock got power | B |
| 0x554 | BMS | 1 s | 8 | Module temperatures 1–7 (8) | A |
| 0x556 | BMS | 100 ms | 8 | Cell voltages 1–5 (12-bit × 5 mV) | A |
| 0x557 | BMS | 1 s | 8 | Cell voltages 6–10 | A |
| 0x55E | BMS | 1 s | 8 | Cell voltages 11–14 and odometer / 10 km | A/B |
| 0x55F | BMS | 1 s | 8 | Two pack voltages (12-bit × 0.1 V) | A |
| 0x597 | Charger | 100 ms | 8 | Plugged in, key on, charging, offline, DC/DC current, charger state, charger temperature | A |
| 0x599 | Display | 100 ms | 8 | Odometer (km), range (km), speed (0.01 km/h) | A |
| 0x59B | SEVCON | 100 ms | 8 | Gear (D/N/R), footbrake, GO, throttle pedal | A |
| 0x59E | SEVCON | 100 ms | 8 | Cyclic distance counter (0.1 m), controller temperature | A |
| 0x5D7 | Display | 100 ms | 7 | Exact speed, exact odometer (0.01 km) | A |
| 0x627 / 0x628 / 0x629 | Charger / BMS / SEVCON | 100 ms | 3 | Status and error codes (0x628: 12V, battery and temperature alert bits) | B/A/B |
| 0x659 | BMS | 3 s | 4 | Unknown (FF FF FF FF) | C |
| 0x69F | Display | 1 s | 4 | Last 7 VIN digits (reversed nibbles) | B |
| 0x701 | SEVCON | 500 ms | 1 | NMT heartbeat (05 = operational, 7F = pre-operational) | A |

**Request/response (not broadcast):**

- SEVCON SDO on `0x601` → `0x581` (CANopen node 1).
- UDS/ISO-TP pairs:
  - Cluster (TDB): `0x743` → `0x763`.
  - Battery controller (LBC): `0x79B` → `0x7BB`. `21 61` returns full capacity, SOH, mileage and kWh.
  - Charger (BCB): `0x792` → `0x793`.
- **Not stock:** `0x700` (Virtual-BMS extension) and `0x705` (eDriver BMS command).

---

## 7. Sources I couldn't obtain, and leads for further work

- **HAW thesis "Bus Protocol Learning"**, which uses a Twizy as its test vehicle and generates DBC files from bus learning: <https://opus4.kobv.de/opus4-haw/frontdoor/deliver/index/docId/3592/file/I001318501Thesis.pdf>. The repository sits behind bot protection (Anubis), so I didn't fetch it. Download it manually in a browser and add it to `sources/`.
- **Renault DDT2000 / DDT4ALL ECU database**: the X09 ECU XMLs, e.g. `X09_EV_BMS….xml`, which are the source of the `21 61` decode. These are proprietary Renault data that the ddt4all project does not distribute.
- **SEVCON master object dictionary** (DVT package): proprietary. 05 covers the registers relevant to the Twizy.
- **twizy-forum.de thread 17976** ("ODB2 und CAN beim Twizy…") runs to more than 110 posts; only the page at start=110 is saved here. The earlier pages hold the original 2012/13 reverse-engineering discussion: <https://www.twizy-forum.de/tipps-und-tricks-twizy/17976-odb2-und-can-beim-twizy-es-geht-voran>.
- **Recommended captures:** see the gaps listed at the end of §4.3.

---

## 8. How to re-run the validation

```powershell
python -m pip install --target .\derived\tools\pylib cantools
```
```powershell
python -I derived\tools\validate_dbc.py derived\tools\pylib . derived\validation_report.md
```

The script loads the DBC in strict mode and decodes the reference frames and both capture sets. It writes the report in §2. If the git-ignored V2X captures are missing, section C of the report is skipped; download them from the V2X_Twizy_project repository to restore it.

---

## 9. Source URLs

- OVMS v3 Twizy module: <https://github.com/openvehicles/Open-Vehicle-Monitoring-System-3/tree/master/vehicle/OVMS.V3/components/vehicle_renaulttwizy>
- OVMS v3 Twizy documentation: <https://docs.openvehicles.com/en/latest/components/vehicle_renaulttwizy/docs/index.html>
- OVMS DBC primer (uses Twizy 0x155 as its example): <https://docs.openvehicles.com/en/latest/components/vehicle_dbc/docs/dbc-primer.html>
- OVMS v2 (legacy): <https://github.com/openvehicles/Open-Vehicle-Monitoring-System> (`vehicle/OVMS.X/vehicle_twizy.c`, `docs/Renault-Twizy/`)
- Twizy CANBUS Objektverzeichnis: <https://docs.google.com/spreadsheets/d/1gOrG9rnGR9YuMGakAbl4s97a6irHF6UNFV1TS5Ll7MY>
- Twizy-Virtual-BMS: <https://github.com/dexterbg/Twizy-Virtual-BMS>
- Twizy-Cfg: <https://github.com/dexterbg/Twizy-Cfg>
- Twizy-ChargeThrottle: <https://github.com/dexterbg/Twizy-ChargeThrottle>
- KlausBMS: <https://github.com/dexterbg/KlausBMS>
- Battery-Emulator: <https://github.com/dalathegreat/Battery-Emulator>
- CanZE: <https://github.com/fesch/CanZE/tree/master/app/src/main/assets/Twizy>
- twizy-dbc-for-torque-pro: <https://github.com/yeongrokgim/twizy-dbc-for-torque-pro>
- Twizy_CanDisplay: <https://github.com/bishibashiB/Twizy_CanDisplay>
- TwizyDisplay: <https://github.com/normen/TwizyDisplay>
- twizy-tuner: <https://github.com/drdeoc/twizy-tuner>
- Twizy-pb-bt: <https://github.com/rakkipe/Twizy-pb-bt>
- Twizy-pb-bt-fixed: <https://github.com/rakkipe/Twizy-pb-bt-fixed>
- twizy-batteryWatch: <https://github.com/Bytewerk/twizy-batteryWatch>
- RSK_Twizy_EV_Dataset: <https://github.com/NaitMalekYoussef/RSK_Twizy_EV_Dataset>
- V2X_Twizy_project: <https://github.com/MOHAMEDELHALOUA/V2X_Twizy_project>
- twizy-forum.de threads: <https://www.twizy-forum.de/bms/86005-can-bus-profis-kilometerstand-soh-geladene-energie-auslesen>, <https://www.twizy-forum.de/projekte-twizy/80767-can-bus-und-andere-ideen>, <https://www.twizy-forum.de/projekte-twizy/89878-akku-ladestand-auslesen>, <https://www.twizy-forum.de/tipps-und-tricks-twizy/83222-obd-can-software>
- Dexter's FAQ (SEVCON lock): <https://dexters-web.de/faq/en>
- Hackaday CrunchTrack log: <https://hackaday.io/project/7134-crunchtrack/log/22413-the-website>
- Production history: <https://en.wikipedia.org/wiki/Renault_Twizy>, <https://insideevs.com/news/340629/renault-twizy-assembly-moving-to-south-korea/>, <https://en.namu.wiki/w/%EB%A5%B4%EB%85%B8%20%ED%8A%B8%EC%9C%84%EC%A7%80>
- ADAC model catalogue (Cargo dates): <https://www.adac.de/rund-ums-fahrzeug/autokatalog/marken-modelle/renault/twizy/1generation/244240>
- Post-2016 lock (commercial): <https://en.twizyx.com/post-2016>
