# Twizy SLCAN Diagnostics (PWA)

A browser app for the Renault Twizy that talks to the car through an SLCAN serial CAN adapter. It reads the instrument cluster's fault codes, reads SEVCON motor-controller diagnostics and tunes the SEVCON.

It works like the Twizy-Cfg Arduino shell ([`sources/05_Twizy-Cfg_SEVCON-CANopen`](../sources/05_Twizy-Cfg_SEVCON-CANopen/)): the same commands, arguments and output format, run in a console. The panels under the console build those command lines from form fields and run them, so everything the GUI does is visible as a command.

No build step and no framework: plain scripts, as in [PWA_SLCAN_Gamepad](https://github.com/ianrmurphy/PWA_SLCAN_Gamepad).

## Run

**Hosted:** <https://ianrmurphy.github.io/Twizy_CAN/>. It is published by [`.github/workflows/pages.yml`](../.github/workflows/pages.yml) on every push to `main` that changes `pwa/`, after the offline tests pass.

1. Open the hosted page, or serve this folder yourself over HTTPS or from `localhost` (WebSerial needs a secure context). Locally: `python -m http.server 8765 --directory pwa`, then open <http://localhost:8765>.
2. Open it in **Chrome or Edge on a desktop**. WebSerial isn't available in Firefox, Safari or on phones.
3. Optional: install it from the browser's install button. After one online visit it opens offline.

## Connect

- **Adapter:** any SLCAN (LAWICEL-style) USB adapter, e.g. CANable with slcan firmware or a CANUSB. Connect CAN-H to OBD pin 6 and CAN-L to pin 14. Don't switch on the adapter's 120 Ω terminator: the car's bus is already terminated.
- **Connect SLCAN:** choose the serial baud (USB-CDC adapters ignore it), click *Connect SLCAN* and pick the port. The app sends `V`, `C`, `S6` (500 kbit/s), `M00000000`, `mFFFFFFFF`, `X1` and `O`. It polls with `A` until the adapter shows it forwards frames by itself.
- **Simulator:** runs a simulated SEVCON (seeded from the Twizy-Cfg DCF dump of firmware `0712.0002`) and cluster in the page, to try the app without a car. Nothing is sent to an adapter.

## Commands

Type `?` in the console for the full list. Hex: SDO index / sub-index and `da` IDs. Decimal: values and macro arguments; `0x…` is also accepted. `-1` means default. Several commands can be given on one line, separated by `;`.

| Command | Twizy-Cfg | What it does |
|---|---|---|
| `r <id> <sub>`, `rs <id> <sub>` | yes | Read a SEVCON register (number / string). Logs in first unless `autologin off`. |
| `w <id> <sub> <val>`, `wo …` | yes | Write a register (`w` shows the old value). |
| `p`, `o` | yes | Pre-operational / operational mode. |
| `speed`, `power`, `drive`, `recup`, `ramps`, `rampl`, `smooth`, `tsmap`, `brakelight` | yes | Tuning macros, ported from Twizy-Cfg / OVMS. |
| `set`, `reset`, `get`, `info`, `save`, `load` | yes | Profiles: 48-byte base64, compatible with Twizy-Cfg and OVMS. Slots 1–3 are stored in the browser. |
| `da <tx> <rx>`, `dr <hex>` | yes | ISO-TP diagnostic address and raw request. |
| `dtc`, `dtc uds`, `dtc clear`, `vin` | added | Cluster fault codes, decoded with the OVMS layout (`21 13`) or UDS (`19 02 FF`); clear; VIN. |
| `faults`, `ftext <id>`, `logs fault\|system\|counters\|minmax` | added | SEVCON active faults, fault text and logs, with descriptions from the OVMS fault table. |
| `emcy on\|off` | added | Show SEVCON EMCY fault frames and NMT state changes as they arrive. |
| `writes on\|off`, `autologin on\|off`, `login`, `logout`, `status` | added | Options and state. |

## Safety

- **Writes are off by default.** Commands that change an ECU are refused until you tick *Allow writes* or type `writes on`. This covers writes, pre-op, tuning, applying profiles, `dtc clear`, and `dr` requests other than reads and session changes.
- **Selector writes are always allowed.** Writing `0x5300.02`, `0x4101`, `0x4111` or `0x5610.01` only picks the log entry to read.
- **Logins are recorded.** Reading registers logs in to the SEVCON at access level 4, as Twizy-Cfg does, and the controller records every login. Untick *Log in before SDO reads* (`autologin off`) to read without one. Some objects may then be refused.
- **Pre-op commands need the car on but not in GO.** `speed`, `power`, `tsmap` and `brakelight` put the controller in pre-op mode and always try to return it to operational afterwards, even when the command fails.
- **Locked controllers refuse tuning.** Firmware `0712.0003` or later (from about 06/2016) refuses tuning writes. `rs 100a 00` shows the version.

## Differences from Twizy-Cfg

- **No CAN ID `0x000` hazard.** The diagnostic address defaults to the cluster (`743 763`), and `da` only accepts IDs `700`–`7FF`. Twizy-Cfg sends `dr` requests on CAN ID `0x000` (the CANopen NMT ID) until `da` is set.
- **No stray "go operational".** `dr` and mistyped commands don't send the SEVCON a "go operational" request.
- **Response pending handled.** `dr` keeps waiting after a "response pending" reply (`7F xx 78`).
- **Numbers are checked.** A mistyped argument is refused instead of becoming 0.
- **Partial applies are reported.** Applying a profile while pre-op mode is impossible reports `PARTIAL: retry at stop!`. Twizy-Cfg reported full success in that case.
- **`tsmap` can't loop forever.** It stops with `INVALID PARAM 15` if the speed points can't be ordered.
- **Profile values are limited to −1…254**, so they fit the profile byte.
- **Not ported:** as in Twizy-Cfg, there is no automatic drive / recuperation power adjustment (the OVMS battery-monitor feature).

## Files

| File | Role |
|---|---|
| `index.html` | Page layout and styles |
| `config.js` | Editable settings (`window.APP_CONFIG`): bit rate, SDO timeouts, default diagnostic address, writes at start-up |
| `globals.js` | Shared state (`window.AppGlobals`) |
| `canbus.js` | Transport-independent CAN layer: listeners, send, wait-for-reply |
| `slcan.js` | WebSerial SLCAN transport |
| `sdo.js` | CANopen SDO client, login, pre-op / op: port of Twizy-Cfg `CANopen.ino` |
| `isotp.js` | ISO-TP client for the diagnostic ECUs |
| `tuning.js` | Tuning macros and profiles: port of Twizy-Cfg `Tuning.ino` |
| `cli.js` | Command interpreter, help, EMCY / NMT monitor |
| `diag-tables.js` | Abort, reason and negative-response codes; cluster and UDS fault-code decoding |
| `sevcon-faults.js` | SEVCON fault table (generated) |
| `sim.js`, `sim-dictionary.js` | Simulator and its object dictionary (generated) |
| `app.js` | UI: console, panels, connection, status, service worker |
| `sw.js`, `manifest.webmanifest`, `icons/` | PWA shell |
| `tools/make_tables.py` | Regenerates the two generated files from `derived/sevcon_fault_codes.csv` and the Twizy-Cfg DCF CSV |
| `test/run_tests.js` | Offline tests: the CLI against the simulator in Node |

Run the tests from the repository root with `node pwa/test/run_tests.js`.

## Limitations

- **Not yet tried on a car or a real SLCAN adapter.** The protocol logic is tested against the simulator, including a check that `reset` writes the Twizy 80 default to every register in the Twizy-Cfg SDO list that it touches. The serial path follows PWA_SLCAN_Gamepad.
- **The simulator is not a controller model.** It doesn't simulate the firmware lock or real access levels.
- **SEVCON log timestamps are shown raw.** The minute/second byte encoding isn't documented here.
- **High bus load at low baud.** All bus traffic reaches the browser, because the adapter's acceptance filter is left open. At low serial baud on a busy bus, use a USB-CDC adapter or a higher baud.

## Licence

The code in this folder is a port of Twizy-Cfg (Michael Balzer, LGPL-3.0), so it is released under the **GNU Lesser General Public License v3.0 or later**: see [`COPYING.LESSER.md`](COPYING.LESSER.md) and [`COPYING`](COPYING) (GPL-3.0, which the LGPL builds on). `sevcon-faults.js` is generated from the OVMS fault table (MIT). The rest of this repository is MIT-licensed.
