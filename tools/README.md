# Twizy cluster fault-code reader (PEAK PCAN-USB, Windows)

[`twizy_cluster_dtc.py`](twizy_cluster_dtc.py) reads the fault codes (DTCs) stored in the Renault Twizy instrument cluster, using a PEAK PCAN-USB adapter on the OBD socket. It is a command-line tool and needs no DDT4ALL or Renault software. To read the same data with a Twizy-Cfg Arduino instead, see [`procedures/Cluster_fault_codes_Arduino_TwizyCfg.md`](../procedures/Cluster_fault_codes_Arduino_TwizyCfg.md).

## Install (once)

1. Install the PEAK device driver for the PCAN-USB. It provides `PCANBasic.dll`. If the tool later reports that it can't find that DLL, also install **PCAN-Basic** from PEAK.
2. Install Python 3.8 or later, then python-can:

```powershell
python -m pip install python-can
```

3. Optional: check your installation without a car. This runs the tool against a simulated cluster and should end with `ALL PASSED`:

```powershell
python tools\test_twizy_cluster_dtc.py
```

## Use

Connect the adapter to the OBD socket (pin 6 CAN-H, pin 14 CAN-L), switch the key on, and leave the car stationary.

```powershell
python tools\twizy_cluster_dtc.py --method both --ident --json cluster_dtc.json
```

| Option | Effect |
|---|---|
| `--method ovms` (default) | `10 C0` session, then `21 13`: the cluster's fault-code block in Renault format, decoded as OVMS does (10 slots) |
| `--method uds` | `10 03` session, then `19 02 FF`: the standard UDS fault-code list (the method CanZE uses) |
| `--method both` | Runs both. Use this the first time, to see which one your cluster answers |
| `--ident` | Also reads identification: `21 80` and the VIN `21 81` (ovms), or `22 F18A/F194/F195/F1A0` (uds) |
| `--raw "21 80" [--session "10 C0"]` | Sends one raw request and prints the reply in hex and ASCII |
| `--dtc-names file.csv` | Labels faults using a CSV with columns `EcuName,NumDTC,Description`. Start from [`cluster_dtc_names_template.csv`](cluster_dtc_names_template.csv) |
| `--json file` | Saves the decoded result |
| `--channel PCAN_USBBUS2` | Selects another PEAK channel (default `PCAN_USBBUS1`) |
| `-v` | Prints every request and response |

Every CAN frame sent and received is written to `twizy_cluster_<date>_<time>.log` in the current folder; keep it as evidence. Use `--no-log` to turn this off.

## Reading the output (ovms method)

Each stored fault shows:

- **ECU / DTC:** the `EcuName` and `NumDTC` bytes, which identify the fault. They are Renault-internal numbers. A community list mapping them to DF codes exists on [twizy-forum.de](https://www.twizy-forum.de/ovms/86362-liste-df-codes-dtc) (login required); put what you find into the `--dtc-names` CSV.
- **Flags:**
  - `FailPresent`: the fault is active now.
  - `G1` / `G2`: first or second gravity telltale.
  - `ServKey`: service-key telltale.
  - `Customer`: whether the fault is shown to the driver. OVMS isn't sure which value means shown.
  - `Memorize`: stored.
  - `Bt`, `Ef`, `Dc`, `DNS`: meaning unknown.
- **Freeze-frame data:** odometer (km), speed, battery SOC (%) and 12 V battery voltage at the time the fault was recorded, plus a time counter and ignition cycle.

## Safety

The tool only reads. Requests that can change the ECU are refused unless you add `--allow-write`. These include:

- clearing fault codes (`14`);
- writing data (`2E`, `3B`);
- routines (`31`);
- resets (`11`);
- security access (`27`);
- sessions other than default or extended.

Record the fault codes before you clear anything with another tool.

## Limitations

- Tested only against a simulated cluster (`test_twizy_cluster_dtc.py`). Real-car testing is still to do; send `-v` output and the frame log if something doesn't match.
- The UDS fault-code numbers are shown in hex and in SAE J2012 form (e.g. `U0100-00`). Renault's own "DF" names aren't included.
- There is no TesterPresent keep-alive. The requests run back to back, well within the usual session time-out.
