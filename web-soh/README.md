# TeScanner EV Health — browser battery SOH scanner

A web app that reads an electric car's high-voltage battery data **directly from the
browser** through an ELM327-compatible OBD adapter (vGate iCar / vLinker, OBDLink CX,
Veepeak, …), shows a state-of-health (SOH) assessment, and generates a detailed **PDF
report** through a small, secured report service.

- UI in **English and Romanian**, **light / dark / system** theme.
- Reads SOH, cell voltages and balance, module temperatures, isolation resistance, pack
  current / voltage, deterioration, cumulative charged energy and AC/DC charge counts —
  whatever the car exposes (see [Supported vehicles](#supported-vehicles)).
- **Demo mode** with a simulated adapter and car, so the whole flow can be tried without
  a vehicle.

It lives in its own folder (`web-soh/`) on the `feature/web-soh-scanner` branch and does
not touch the Expo mobile app. It reuses the mobile app's CAN frame parser, DBC parser and
decoder, Tesla DBC files and battery-health logic (ported, see file headers).

---

## Is it possible? Feasibility in short

**Yes, with known limits.**

| Topic | Reality |
| --- | --- |
| Browser ↔ adapter | **Web Bluetooth** (BLE adapters) works in Chrome / Edge on Android, Windows, macOS, Linux and ChromeOS. **Web Serial** (desktop Chrome / Edge) covers USB cables and Bluetooth *Classic* adapters, which the OS exposes as a COM port after pairing. |
| iPhone / iPad | Safari has no Web Bluetooth. Users must use the free **Bluefy** browser. Firefox has neither API. |
| HTTPS | Both APIs need a secure context: HTTPS (or `localhost`). |
| Focus | Browsers throttle background tabs and can drop the BLE link, so the page asks users to keep it in front, holds a **screen wake lock**, warns when focus is lost and before leaving mid-scan. |
| What data exists | **There is no standard OBD-II PID for battery SOH, cells or charge counts.** Each manufacturer has its own diagnostic identifiers, so support is *per vehicle family* (a driver per family). Unknown cars still get standard OBD-II data (VIN, odometer, fault codes, PID 5B if supported). |
| Tesla | No OBD answers; the BMS broadcasts everything on CAN, so the app listens passively through a Tesla diagnostic harness (same technique as the mobile app). |

## Supported vehicles

| Profile | Method | Data | Status |
| --- | --- | --- | --- |
| Hyundai / Kia / Genesis — Kona Electric, e-Niro, e-Soul, Ioniq 5/6, EV6, GV60 | UDS `22 01xx` on BMS 7E4/7EC | SOH (BMS), SOC, pack V/A, max/min cell + all cells (98 / up to 192), module & inlet temps, isolation, 12 V, power limits, deterioration, cumulative Ah/kWh, operating hours | Community data (EVNotiPi, JejuSoul, OVMS cross-checked) |
| Nissan Leaf / e-NV200 (24/30/40/62 kWh) | KWP `21 xx` on LBC 79B/7BB, VCM 797/79A, broadcast 0x1DB/0x5BC | SOH, Hx, Ah capacity, 96 cell pairs, temps, pack V/A, **DC quick-charge and AC charge counts** | Community data (OVMS) |
| Tesla Model 3 / Y | Passive CAN (harness) | Usable vs. beginning-of-life capacity (SOH), cells, brick min/max, temps, isolation, pack V/A, total / AC / DC charged kWh | Reuses the mobile app's DBC |
| Tesla Model S / X 2012–2021 | Passive CAN (powertrain harness) | Capacity, 84/96 bricks, 28–32 module temps, pack V/A, total / AC / DC kWh, battery odometer | Verified on a 2018 Model X (mobile app) |
| Any OBD-II car | Standard SAE J1979 | VIN, odometer, 12 V, PID 5B, confirmed / pending / permanent DTCs | Standard |

Values marked *community data* come from open-source research and are flagged as
indicative in the app and the PDF. Verify each family on a real car before relying on it
commercially (see [Verify on real cars](#verify-on-real-cars)).

AC/DC **session counts** are only exposed by Nissan. Hyundai/Kia expose cumulative charged
energy instead; Tesla exposes AC vs. DC *energy*, from which the PDF shows the DC share.

---

## Architecture

```
web-soh/
├── src/shared/             Contract + logic used by BOTH browser and server
│   ├── report.ts           ScanReport schema (zod) — also the API input validation
│   ├── health.ts           SOH assessment: verdict, factors (balance, weakest cell, …)
│   ├── presentation.ts     Labelled/formatted rows (same text on screen and in the PDF)
│   ├── profiles.ts         Vehicle catalog (names, coverage, VIN prefixes, status)
│   └── i18n/               en.ts, ro.ts (typed: ro must define every en key)
├── src/client/             Browser app (React + Vite)
│   ├── obd/transport/      Transport interface + Web Bluetooth, Web Serial
│   ├── obd/elm327.ts       ELM327/STN driver: queue, prompt, ECU addressing, passive monitor
│   ├── obd/isotp.ts        ISO-TP reassembly from ELM output (11/29-bit)
│   ├── obd/simulator/      Emulated ELM327 + simulated Kona and Leaf (demo + tests)
│   ├── can/                CAN frame + DBC parser/decoder (ported from the mobile app)
│   ├── vehicles/           One driver per car family + registry + standard OBD-II
│   ├── session/            ScanSession orchestrator (framework-free) + React hook
│   ├── panels/, components/, app/   UI
├── src/server/             Report service (Fastify)
│   ├── app.ts              Routes, CSP/headers, CSRF guard, rate limits, static app
│   ├── auth.ts             Optional access codes → signed HttpOnly session cookie
│   ├── config.ts           Validated env config (refuses weak security settings)
│   └── pdf/                pdfmake document + SVG gauge / cell chart
└── test/                   ISO-TP, decoding, full scans on the simulator, API + PDF
```

Data flow: **adapter → Transport → Elm327 → vehicle driver → ScanReport → (assess) → UI**,
then **POST /api/report → zod validation → PDF**. Talking to the car happens entirely in
the browser; the server only renders the report.

Layers depend downward only, so extending is local:

- **New adapter link** (e.g. WebUSB, a WebSocket bridge): implement `Transport`.
- **New car family**: write `src/client/vehicles/<family>.ts` (a `VehicleDriver` with pure
  `decodeXxx(payload)` functions), add its metadata to `src/shared/profiles.ts`, register it
  in `src/client/vehicles/registry.ts`, and add a simulated car + test.
- **New language**: add `src/shared/i18n/<code>.ts` (the type forces every key) and the
  locale to `LOCALES` in `report.ts`.

## Security

- **HTTPS** required in production (Web Bluetooth also requires it). HSTS is sent over HTTPS.
- **Strict CSP**: `default-src 'self'`, no inline scripts, `frame-ancestors 'none'`,
  `object-src 'none'`; `Permissions-Policy` allows only Bluetooth, Serial and wake lock.
- **Optional access codes** (`ACCESS_CODES`): exchanged for an HMAC-signed, expiring,
  `HttpOnly; SameSite=Strict; Secure` cookie. Codes are compared in constant time. Weak
  settings (short secret / short codes) stop the server at startup.
- **CSRF**: state-changing API calls must be same-origin (`Sec-Fetch-Site`, Origin check).
- **Input validation**: the whole report is validated with a strict zod schema (unknown
  fields rejected, all numbers bounded, arrays capped, 512 KB body limit).
- **Rate limits**: 300 req/min per IP overall, 5 login attempts/min, 10 PDFs/min (configurable).
- **PDF engine sandboxed**: pdfmake may not fetch URLs and may only read the bundled fonts.
- **Privacy by design**: no database; reports are rendered in memory and streamed back
  (`Cache-Control: no-store`). Logs contain only a report id and fingerprint, never VINs or
  measurements, and cookies are redacted from logs. Each PDF carries a report id and a
  SHA-256 fingerprint of its data.
- Demo-mode PDFs are watermarked **DEMO** so simulated data cannot pass as a real report.

---

## Run it

### Prerequisites

- **Node.js 20.12+** (22 LTS or newer recommended). On this machine a portable Node is in
  `%USERPROFILE%\tools\node-v26.15.0-win-x64` — add it to `PATH` or install Node normally.
- Chrome or Edge to use it.

### Install

```powershell
cd web-soh
npm install
```

### Development (hot reload)

```powershell
npm run dev
```

Opens the UI at <http://localhost:5173> (Vite) with the API on port 8787 behind Vite's
proxy. `localhost` counts as secure, so Web Bluetooth works on this computer.

**Testing from a phone on the same Wi-Fi** needs HTTPS:

```powershell
npm run cert
```

```powershell
npx vite --host
```

(run `npm run dev:server` in a second terminal), then open `https://<your-PC-IP>:5173` on
the phone and accept the self-signed certificate warning once.

### Tests and type checks

```powershell
npm test
```

```powershell
npm run typecheck
```

The tests run complete scans of the simulated Kona and Leaf through the real ELM327 driver,
check every decoded value, and render PDFs in both languages into `test/output/`.

### Production

```powershell
npm run build
```

```powershell
npm start
```

Configuration comes from environment variables or a `.env` file in `web-soh/`; see
[`.env.example`](.env.example). Typical setups:

- **Behind a reverse proxy** (recommended): run on `127.0.0.1:8787` with `TRUST_PROXY=true`
  and let Caddy / nginx terminate TLS. Caddy example: `soh.example.com { reverse_proxy 127.0.0.1:8787 }`.
- **Direct TLS**: set `TLS_CERT_FILE` and `TLS_KEY_FILE`, and `HOST=0.0.0.0`.
- **Docker**: `docker build -t tescanner-web-soh .` then
  `docker run -p 8787:8787 --env-file .env tescanner-web-soh` (behind a TLS proxy).

To require a login, set for example:

```
ACCESS_CODES=WORKSHOP-2026-A,WORKSHOP-2026-B
SESSION_SECRET=<48+ random characters>
COMPANY_NAME=Your Workshop SRL
```

---

## Using it (client instructions)

1. Plug the OBD adapter into the car's diagnostic socket. Switch the car **on** (ready /
   ignition on), parked. For Teslas, connect through the Tesla diagnostic harness.
2. Open the site in **Chrome or Edge** (Android / desktop) or **Bluefy** (iPhone). Keep the
   page **in front with the screen on** for the whole session (1–3 minutes).
3. **Prepare**: choose the vehicle or leave *Detect automatically* (works from the VIN for
   Hyundai/Kia/Nissan; choose Tesla models manually). Optionally set the original capacity.
4. **Connect**: *Bluetooth LE adapter* → pick the adapter in the browser dialog (do not pair
   it in system settings first). Desktop users with a USB or Bluetooth Classic adapter use
   *USB or Bluetooth Classic* and pick its COM port. *Demo mode* needs no hardware.
5. **Read data**: progress and live values are shown; the session log is available for support.
6. **Results**: SOH gauge and verdict, health factors, measurements, cell chart, charging
   history and fault codes. **Download PDF report** produces the detailed report in the
   current UI language.

### How the verdict works

SOH (capacity retention) sets the base grade: ≥ 90 % excellent, ≥ 80 % good, ≥ 70 % fair,
below that poor. The grade is lowered one level when cells age unevenly (wide cell spread,
one weak cell, or a wide BMS deterioration spread), and becomes *needs inspection* when
isolation resistance is below 100 Ω/V (UN ECE R100) or the HV interlock reports a fault.
Lifetime usage (equivalent full cycles) and the DC fast-charging share are shown as context.

---

## Verify on real cars

Decoders that come from community research should be checked once per family / model
year before commercial use:

- **Hyundai/Kia**: SOH (220105 bytes 28–29), isolation (220101 bytes 60–61), signedness of
  max/min/inlet temperatures, E-GMP pages 22010A–C. Byte maps and sources are documented
  in `src/client/vehicles/hyundaiKia.ts`.
- **Nissan Leaf**: ZE1 SOH via `21 61`, 24/30 kWh SOH from broadcast 0x5BC (needs the EV-CAN
  frames visible on the port), QC / L1-L2 counts via `22 1203` / `22 1205`.
- **Tesla**: see `../docs/research/model-sx-can.md` for the S/X fields still to confirm.

Use the session log (Read data → Session log) to capture raw replies when something is off.

## Limitations

- One adapter type family: ELM327 / STN command set (covers vGate, vLinker, OBDLink,
  Veepeak and clones). Proprietary-protocol dongles are not supported.
- Snapshot values (cell balance, temperatures, isolation) depend on SOC, temperature and load
  at scan time; the report says so.
- Licensing of the Tesla S/X DBC follows the mobile app's note in
  `../docs/research/model-sx-can.md`.
