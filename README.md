# Twizy_CAN

A collection of Renault Twizy CAN bus definitions (CAN IDs, signal encodings and capture data), graded for quality and checked against the known model-year differences.

- **[INDEX.md](INDEX.md)**: start here. It catalogues the sources, gives each a quality grade, covers the model-year and variant differences, lists the discrepancies between sources and has a message quick-reference.
- **[derived/Renault_Twizy_consolidated.dbc](derived/Renault_Twizy_consolidated.dbc)**: a consolidated DBC (29 messages, 113 signals), with every signal tagged for confidence. It includes a value table naming the 160 SEVCON fault IDs. No public Twizy DBC existed before this one.
- **[derived/validation_report.md](derived/validation_report.md)**: the DBC checked against reference frames and real captures.
- **[tools/twizy_cluster_dtc.py](tools/twizy_cluster_dtc.py)**: reads the instrument cluster's fault codes over a PEAK PCAN-USB adapter on Windows (Python + python-can). See [tools/README.md](tools/README.md).
- **[pwa/](pwa/README.md)**: a browser app (PWA) for an SLCAN adapter, with a console and GUI. It reads the cluster fault codes, reads SEVCON diagnostics and tunes the SEVCON, using the Twizy-Cfg commands. It has a built-in simulator. Hosted at <https://ianrmurphy.github.io/Twizy_CAN/> (Chrome or Edge on a desktop).
- **[procedures/Cluster_fault_codes_Arduino_TwizyCfg.md](procedures/Cluster_fault_codes_Arduino_TwizyCfg.md)**: how to read the same cluster fault codes with the Twizy-Cfg Arduino shell (Arduino + MCP2515), and how to decode them.
- **[procedures/SEVCON_fault_investigation_BUSMASTER.md](procedures/SEVCON_fault_investigation_BUSMASTER.md)**: how to investigate SEVCON motor-controller faults with BUSMASTER, using the BUSMASTER database and the fault-code lookup [derived/sevcon_fault_codes.csv](derived/sevcon_fault_codes.csv).
- **[sources/](sources/)**: third-party material. Each folder has a `SOURCE.txt` with the origin and licence, and the licence files are included. Copies without a redistribution licence are not published; their folders contain only the `SOURCE.txt` with the link.

## Licence

The original work in this repository is released under the [MIT License](LICENSE). That covers `README.md`, `INDEX.md` and everything under `derived/`, `procedures/` and `tools/`. `derived/sevcon_fault_codes.csv` is generated from the MIT-licensed OVMS fault table (Michael Balzer).

The exception is `pwa/`, which is a port of Twizy-Cfg and is therefore released under the LGPL-3.0 or later (see [`pwa/README.md`](pwa/README.md)).

Files under `sources/` are third-party copies and remain under their own upstream licences (MIT, LGPL-3.0, GPL-3.0 or CC BY 4.0). See the `SOURCE.txt` and licence file in each folder.

Most signal definitions were reverse-engineered by the OVMS / twizy-forum.de community (Michael Balzer et al.). Verify against your own vehicle before relying on any signal, especially those tagged `[C]`.
