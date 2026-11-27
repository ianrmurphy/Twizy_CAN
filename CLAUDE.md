# CLAUDE.md

Context for Claude Code sessions in this repository. Start with [INDEX.md](INDEX.md) (sources, grades, model-year differences, message quick reference) and [README.md](README.md).

## What this repo is

Renault Twizy CAN bus research plus diagnostic tooling, published at github.com/ianrmurphy/Twizy_CAN (branch `main`):

| Path | What it is |
|---|---|
| `INDEX.md` | Source catalogue with A–D grades, model-year timeline, discrepancies, message quick reference |
| `derived/Renault_Twizy_consolidated.dbc` | Consolidated DBC v0.2: 29 messages, 113 signals, confidence tags `[A]/[B]/[C]` in signal comments; SEVCON EMCY fault decoding |
| `derived/*.dbf`, `*.log` | BUSMASTER database. **The user converts it themselves** (BUSMASTER 3.2.2); don't regenerate it. The `SEVCON_FaultId` and `VBMS_Type` value descriptions were added afterwards with `derived/tools/add_dbf_value_tables.py` |
| `derived/validation_report.md`, `derived/tools/` | DBC validation and the fault-CSV generator |
| `procedures/` | BUSMASTER SEVCON fault procedure (§7.3: Twizy-Cfg option for Stage C); Twizy-Cfg Arduino cluster DTC procedure |
| `tools/twizy_cluster_dtc.py` | Read-only cluster DTC reader for PEAK PCAN-USB (python-can) |
| `pwa/` | SLCAN WebSerial PWA: Twizy-Cfg style console + GUI panels that build command lines; simulator; hosted at https://ianrmurphy.github.io/Twizy_CAN/ |
| `sources/01…12` | Third-party copies, each with `SOURCE.txt` (URL, revision, licence) |

## Status and open items (as of 2026-11-27, commit 924ef81)

- **Nothing has been tried on a real car or adapter yet**: not the DBC on live traffic, the procedures, the PEAK tool or the PWA. Say so in any summary, and treat first real results as the thing to check against.
- The BUSMASTER converter reads the DBC with a 6,000-character line buffer. It stopped at the ~7,600-character `SEVCON_FaultId` `VAL_` line, so that table and `VBMS_Type` (the line after it) were missing from the `.dbf`. Both were restored with `derived/tools/add_dbf_value_tables.py` (insert-only, idempotent). Rerun it after any reconversion. Loading the restored `.dbf` in BUSMASTER hasn't been tried yet.
- The user's hardware: PEAK PCAN-USB, SLCAN serial adapters, a working Twizy-Cfg Arduino (Arduino + MCP2515), BUSMASTER. Host is Windows/PowerShell.

## Conventions

- **Commits:** author email `ianrmurphy@hotmail.com`. It is set in the original clone's local git config only, so on a new clone run `git config user.email ianrmurphy@hotmail.com` first. Imperative subject line, a body that explains what and why, and the Claude attribution trailer.
- **Commit and push only when asked.** The user usually asks for each step separately ("commit…", then "push it").
- **Pushing** needs `gh` logged in as `ianrmurphy` (`gh auth login`, `gh auth setup-git`). A 403 means the wrong account is active; ask the user to switch rather than changing the remote.
- **Licences:** MIT for `README.md`, `INDEX.md`, `derived/`, `procedures/`, `tools/`. `pwa/` is LGPL-3.0-or-later because it ports Twizy-Cfg. `sources/` keep their upstream licences.
- **Third-party copies without a redistribution licence stay out of git** (see `.gitignore`): `sources/03`, `sources/08`, five of the six decoders in `sources/10`, `sources/11`, and the V2X captures in `sources/12`. A clone has only their `SOURCE.txt`; fetch the originals from the URLs there. New copies follow the same rule: link, don't copy, unless the licence allows redistribution.
- **GUI style:** minimal and engineering-focused, modelled on github.com/ianrmurphy/PWA_SLCAN_Gamepad. Plain scripts, no build step or framework, `config.js`, light cards with a dark console, and every GUI action visible as a CLI command.
- **Docs:** British spelling ("licence"), plain step-by-step procedures, with safety rules up front.

## Key technical facts

- **Bus:** 500 kbit/s, 11-bit IDs, a single bus with no gateway. OBD pin 6 is CAN-H, pin 14 CAN-L. Don't add termination. `0x155` runs at 10 ms.
- **SEVCON Gen4 (node 1):** SYNC `0x080` (20 ms), EMCY `0x081`, heartbeat `0x701` (00/04/05/7F), SDO `0x601`→`0x581`.
  - EMCY layout: bytes 0–1 are the CiA 301 error code, byte 2 the error register, bytes 3–4 the SEVCON fault ID (little-endian). The fault table is `derived/sevcon_fault_codes.csv` (160 IDs, from OVMS).
  - Fault objects are `0x5300`, `0x5310` (reason code), `0x5320` and `0x5610` (fault text). Logs are `0x4100–0x4102`, `0x4110–0x4112`, `0x4201+n`, `0x4300+n` and `0x5200`. The standard `0x1003` isn't implemented.
  - **Logging in writes `0x5000` (access level 4), and the SEVCON records every login in its event log.** The BUSMASTER procedure forbids it. Twizy-Cfg logs in on every `r`/`rs`.
  - T45 is G4827 (`0x0712301B`), T80 is G4845 (`0x0712302D`); read `0x1018.02` to tell them apart. Firmware `0712.0003`+ (from about 06/2016) refuses tuning writes; `0x100A` gives the version.
  - `0x196`, `0x19F`, `0x59B`, `0x59E` and `0x629` are Twizy application frames from Renault firmware, not CANopen PDOs.
- **Cluster diagnostics:** ISO-TP `0x743`→`0x763`.
  - OVMS method: `10 C0`, then `21 13` (10 Renault DTC slots of 11 bytes each). `21 80` gives the ident and `21 81` the VIN. Finish with `10 81`.
  - UDS fallback: `10 03`, then `19 02 FF`.
  - Other ECUs: LBC `0x79B`/`0x7BB` (`21 61`), charger `0x792`/`0x793`.
- **Twizy-Cfg `dr` hazard:** until `da` is set it transmits on `0x000` (CANopen NMT). It has no read-only check, and it sends the SEVCON "go operational" after each request. The PWA removes all three hazards.
- **Traps (INDEX §5):**
  - the `0x155` current sign differs between sources;
  - `0x55E` bytes 6–7 mirror the vehicle odometer;
  - the `0x425` voltage scaling is unknown;
  - the `rakkipe/Twizy-pb-bt` original decodes several frames wrongly (grade D);
  - both capture sets (`sources/12`) come from the same Moroccan car, so they are one sample only.

## Safety rules for any new tooling

Read-only by default. Anything that changes an ECU needs an explicit opt-in: the PEAK tool's `--allow-write`, the PWA's *Allow writes* / `writes on`. That covers SDO writes, pre-op, tuning macros, profiles, DTC clear (`14`), `2E`/`3B`/`31`/`11`/`27` and non-default sessions. Selector writes that only pick a log entry are the exception: `0x5300.02`, `0x4101`, `0x4111` and `0x5610.01`. Pre-op commands must always try to return the controller to operational.

## Tests and generated files

Run these from the repo root:

```powershell
node pwa/test/run_tests.js
```
PWA CLI against the simulator: 72 tests. The Pages workflow runs it before every deploy.

```powershell
python tools\test_twizy_cluster_dtc.py
```
PEAK tool against a simulated cluster on a python-can virtual bus. Needs `python -m pip install python-can`, and should end with `ALL PASSED`.

```powershell
python -m pip install --target .\derived\tools\pylib cantools
python -I derived\tools\validate_dbc.py derived\tools\pylib . derived\validation_report.md
```
DBC validation. `pylib` is git-ignored. Section C of the report is skipped when the V2X captures are missing.

- `python pwa/tools/make_tables.py` regenerates `pwa/sevcon-faults.js` and `pwa/sim-dictionary.js`.
- `python -I derived/tools/make_fault_csv.py <rt_sevcon_faults.cpp> <out.csv>` regenerates the fault CSV.
- `python -I derived/tools/add_dbf_value_tables.py <dbc> <dbf> <out.dbf> [--check]` adds any DBC value tables missing from a BUSMASTER `.dbf`, by inserting lines only.
- The DBC must load in cantools with `strict=True`, so there can be no overlapping signals.
- `python -I` ignores `PYTHONIOENCODING`, so on Windows (cp1252) write the output to a file or call `sys.stdout.reconfigure(encoding="utf-8")`. From Git Bash, pass Windows paths to Python (`cygpath -w`).

## Deployment

`.github/workflows/pages.yml` runs on every push to `main` that touches `pwa/**` or the workflow, and can also be started by hand. It runs the PWA tests and then publishes the `pwa/` folder to GitHub Pages; Pages is set to build from GitHub Actions. Changes outside `pwa/` don't redeploy the site. WebSerial needs HTTPS or localhost; locally, use `python -m http.server 8765 --directory pwa`. After an update, reload the page once, because the service worker caches the old version.
