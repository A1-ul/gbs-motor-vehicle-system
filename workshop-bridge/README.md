# GBS UIMDES — Local Workshop VCI Hardware Bridge

Connect real physical vehicle diagnostic adapters (USB OBD-II ELM327, Bluetooth BLE OBD-II, Wi-Fi ELM327, and Windows SAE J2534 Pass-Thru adapters) straight into **GBS UIMDES** for one-click **Auto Full-System Scan** with real ECU DTCs and live engine sensors.

## Option 1 — Zero-Install Browser Direct Connection (Recommended for USB & Bluetooth)
1. Plug your **USB ELM327 / OBD-II** cable or pair your **Bluetooth BLE OBD-II** dongle to your laptop or Android tablet (Chrome or Edge).
2. Open GBS UIMDES → **Engineer**, **Mechanic**, **OEM Tech**, or **Admin Dashboard** → **Live VCI Hardware Bridge**.
3. Click **Connect USB Cable (WebSerial)** or **Connect Bluetooth OBD-II (BLE)** → click **Run Live Auto Full-System Scan**.

## Option 2 — Local Workshop Bridge Agent (For Wi-Fi ELM327 & Windows J2534 Pass-Thru)
1. Connect your laptop or Android tablet (via Termux + Node.js) to your Wi-Fi OBD-II adapter (`192.168.0.10:35000`) or plug in your J2534 Pass-Thru cable.
2. Start the local bridge agent:
   ```bash
   node workshop-bridge/gbs-vci-bridge.js
   ```
3. GBS UIMDES automatically detects the local bridge at `http://127.0.0.1:47891` and streams decoded Mode `01` live PIDs, Mode `03`/`07` DTCs, and Mode `0902` VIN directly into PostgreSQL diagnostics & 3D fault localization.
