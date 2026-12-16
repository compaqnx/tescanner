# EVxScanner EV Health — browser battery SOH scanner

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
| Hyundai / Kia / Genesis — Kona Electric, e-Niro, e-Soul, Ioniq 5/6, EV6, GV60 | UDS `22 01xx` on BMS 7E4/7EC; odometer `22 B002` on cluster 7C6/7CE; VIN `1A 80` on VMCU 7E2/7EA | SOH (BMS), SOC, pack V/A, max/min cell + all cells (98 / up to 192), module & inlet temps, isolation, 12 V, power limits (only while READY), most-deteriorated cell, cumulative Ah/kWh, operating hours, odometer | Community data (EVNotiPi, JejuSoul, OVMS cross-checked) |
| Volkswagen group MEB — ID.3/4/5/7, ID.Buzz, Enyaq, Born, Q4 e-tron | UDS on BMS 17FC007B/17FE007B (29-bit), gateway 17FC0076 and 710/77A | SOH from the gateway's maximum energy content (`2AB2`) vs. usable energy when new, SOC, pack V/A, 96/108 cells, 24 module + coolant temps, lifetime Ah/kWh, odometer | Experimental (evDash, id3esp32obd2, OVMS, WiCAN, OBDb cross-checked) |
| VW e-up! / Citigo-e iV / Mii electric, e-Golf | UDS on BMS 7E5/7ED (e-Golf: extended session) | e-up: SOH from the BMS capacity (`74CB`, OVMS); e-Golf: capacity from `2AB2`; SOC, pack V/A, 84–102 cells, temps, lifetime Ah/kWh, odometer | Experimental |
| smart EQ fortwo/forfour (453), fortwo ED (451) | KWP `21 xx` on LBC 79B/7BB (453), UDS on 7E7/7EF (451) | SOH and usable Ah (BMS), SOC (BMS + display), pack V/A, 96 cells, 27 temps, battery odometer, HV contactor cycles left | Experimental (OVMS vehicle_smarteq / smarted) |
| Mercedes EQA / EQB | UDS on 7E5/7ED | SOC, pack voltage, coolant temp, 12 V only — Mercedes gives SOH and cells only to its dealer tool; EQC/EQE/EQS need certificate-based diagnostics | Experimental (OBDb captures) |
| Nissan Leaf / e-NV200 (24/30/40/62 kWh) | KWP `21 xx` on LBC 79B/7BB, VCM 797/79A, broadcast 0x1DB/0x5BC | SOH, Hx, Ah capacity, 96 cell pairs, temps, pack V/A, **DC quick-charge and AC charge counts** | Community data (OVMS) |
| Tesla Model 3 / Y | Passive CAN (harness) | Usable vs. beginning-of-life capacity (SOH), cells, brick min/max, temps, isolation, pack V/A, total / AC / DC charged kWh | Reuses the mobile app's DBC |
| Tesla Model S / X 2012–2021 | Passive CAN (powertrain harness) | Capacity, 84/96 bricks, 28–32 module temps, pack V/A, total / AC / DC kWh, battery odometer | Verified on a 2018 Model X (mobile app) |
| Renault ZOE (2019+, ZE50), Dacia Spring | UDS on LBC 18DADBF1/18DAF1DB (29-bit), EVC 18DADAF1 | SOH (BMS), SOC (BMS + display), pack V, cell min/max + 96 cells, temps, available energy, lifetime charged/discharged kWh | Experimental (OBDb; verified there on a 2021 ZOE, Spring not yet) |
| Stellantis e-CMP — Peugeot e-208/e-2008, Opel Corsa-e/Mokka-e, Citroën ë-C4, DS 3 | UDS on BMS 6B4/694 | SOH (BMS), SOC (raw + calibrated), pack V, cell min/max, energy | Experimental (OBDb; verified there on the 2020/2022 e-208, 2020 Corsa-e) |
| MG4, MG ZS EV, MG5 | UDS on BMS 7E5/7ED (2021+) or 781/789 (ZS EV 2019–21) | SOH (BMS), SOC, pack V, cell min/max, battery + coolant temp | Experimental (OBDb; verified there on ZS EV 2020–22, MG5 2021–23) |
| Ford Mustang Mach-E, F-150 Lightning | UDS on BECM 7E4/7EC | SOH (BMS), SOC (BMS + display), pack V, energy, Ah capacity, temps | Experimental (OBDb; verified there on Mach-E 2021–24) |
| FIAT 500e (2020+) | UDS on BPCM 18DA44F1/18DAF144 (29-bit) | SOH (BMS, used only when it matches the present/nominal Ah in the same reply), Ah capacity, SOC, pack V, cell min/max, temps | Experimental (OBDb, not yet verified there) |
| BYD Atto 3, Dolphin, Seal, Sealion | UDS on BMS 7E7/7EF (little-endian) | Live values only: SOC, pack V, cell min/max, temps, lifetime Ah/kWh — no SOH is known for generic adapters | Experimental (OBDb, not yet verified there) |
| Any OBD-II car | Standard SAE J1979 | VIN, odometer, 12 V, PID 5B, confirmed / pending / permanent DTCs | Standard |

Values marked *community data* come from open-source research and are flagged as
indicative in the app and the PDF. Verify each family on a real car before relying on it
commercially (see [Verify on real cars](#verify-on-real-cars)).

The Renault/Dacia, Stellantis, MG, Ford, FIAT and BYD profiles are built from the
[OBDb](https://github.com/OBDb) signal sets (CC BY-SA 4.0); each driver names the signal
sets it uses. OBDb asks products that ship its data to get in touch before launch.
BMW (i3/iX3/i4/iX) and Polestar/Volvo need extended or non-standard CAN addressing that
the adapter layer does not support yet.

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
│   ├── tiers.ts            What a visitor, an account holder and an access code may do
│   └── i18n/               en.ts, ro.ts (typed: ro must define every en key)
├── src/client/             Browser app (React + Vite)
│   ├── obd/transport/      Transport interface + Web Bluetooth, Web Serial
│   ├── obd/elm327.ts       ELM327/STN driver: queue, prompt, ECU addressing, passive monitor
│   ├── obd/isotp.ts        ISO-TP reassembly from ELM output (11/29-bit)
│   ├── obd/simulator/      Emulated ELM327 + simulated Kona and Leaf (demo + tests)
│   ├── can/                CAN frame + DBC parser/decoder (ported from the mobile app)
│   ├── vehicles/           One driver per car family + registry + standard OBD-II
│   ├── session/            ScanSession orchestrator (framework-free) + React hook
│   ├── account/            Sign in / sign up, the account page, passports
│   ├── panels/, components/, app/   UI
├── src/admin/              Admin web app (/admin): dashboard, codes, users, reports, log, settings
├── src/server/             Report service (Fastify)
│   ├── app.ts              CSP/headers, CSRF guard, rate limits, static pages, retention timer
│   ├── routes/client.ts    /api/session, /api/scans, /api/report, /api/events (scanner)
│   ├── routes/account.ts   Accounts: sign up/in, Google & Apple, history, passports
│   ├── routes/passport.ts  The public battery passport page (/p/:link)
│   ├── oauth.ts            OpenID Connect (Google with PKCE, Apple with an ES256 secret)
│   ├── email.ts            Small SMTP client: confirm an address, reset a password
│   ├── admin/              /api/admin/* routes + the admin account
│   ├── store/              SQLite (node:sqlite): codes, settings, events, reports, stats,
│   │                       users, passports, visits
│   ├── auth.ts             Scoped HMAC session tokens, scrypt password hashing
│   ├── config.ts           Validated env config (refuses weak security settings)
│   ├── cli.ts              set-password / status / create-code
│   └── pdf/                pdfmake document + SVG gauge / cell chart
└── test/                   ISO-TP, decoding, full scans on the simulator, API + PDF
```

Data flow: **adapter → Transport → Elm327 → vehicle driver → ScanReport → (assess) → UI**,
then **POST /api/report → zod validation → PDF**. Talking to the car happens entirely in
the browser; the server renders the report and keeps only what the admin chose.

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
- **Access codes**, managed in the admin area: random 60-bit codes shown once and stored only
  as a SHA-256 digest. A code is exchanged for an HMAC-signed, expiring
  `HttpOnly; SameSite=Strict; Secure` cookie bound to that code, so revoking or deleting a
  code (or "sign out all clients") ends its sessions at once. Weak settings stop the server.
- **Admin area** (`/admin`): one admin password (scrypt), separate admin cookie whose
  signature is scoped so a client cookie can never act as one, IP lockout after 5 failed
  attempts, optional IP allow-list (`ADMIN_ALLOW_IPS`), every admin action in the log.
- **Accounts**: passwords hashed with scrypt, minimum 10 characters, never logged; the same
  "wrong e-mail or password" answer whether or not the address exists; 10 failed attempts per
  IP in 15 minutes locks sign-in, sign-up and reset; verification and reset links are random
  32-byte tokens stored only as a digest, single-use and short-lived. Each account carries an
  epoch, so changing the password or "sign out everywhere" ends every existing session, and a
  blocked or deleted account is refused on its next request. Google and Apple sign-in use the
  authorization-code flow (PKCE for Google) with state and nonce in a short-lived cookie.
- **Passports** are opt-in, carry a random 144-bit link, can hide the VIN, are `noindex` and
  `no-store`, and stop resolving the moment the owner switches the link off.
- **Visitor statistics** keep no address and set no cookie: a visit is counted under a daily
  HMAC of address and browser, which cannot be turned back into either.
- **CSRF**: state-changing API calls must be same-origin (`Sec-Fetch-Site`, Origin check).
- **Input validation**: the whole report is validated with a strict zod schema (unknown
  fields rejected, all numbers bounded, arrays capped, 512 KB body limit).
- **Rate limits**: 300 req/min per IP overall, 5 login attempts/min, 10 PDFs/min (configurable).
- **PDF engine sandboxed**: pdfmake may not fetch URLs and may only read the bundled fonts.
- **Privacy controls**: the admin chooses what the server keeps of each report: nothing,
  a summary (make, model, SOH, verdict, last 6 VIN characters; the default) or the full
  report (for re-downloading PDFs). Reports and log entries are deleted after the retention
  period (default 365 days). Scan events sent by the browser carry no VIN or measurements,
  and cookies are redacted from server logs. Each PDF carries a report id and a SHA-256
  fingerprint of its data.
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
- **Docker**: `docker build -t evxscanner-web-soh .` then
  `docker run -p 8787:8787 --env-file .env evxscanner-web-soh` (behind a TLS proxy).

Minimal production settings:

```
SESSION_SECRET=<48+ random characters>
DATA_DIR=/var/lib/soh
PUBLIC_URL=https://soh.example.com
```

`PUBLIC_URL` is what account e-mails and shareable passport links are built from. Set
`ACCOUNTS=false` to run the service as access-code-only, as before. Google and Apple sign-in
(`GOOGLE_*`, `APPLE_*`) and password-reset mail (`SMTP_*`, `MAIL_FROM`) are optional and
independent; see [`.env.example`](.env.example).

`DATA_DIR` holds `soh.db` (access codes, settings, report history, activity log): back it
up. Then set the admin password and sign in at `/admin` to create access codes, set the
company name, choose what is kept of each report, and so on:

```powershell
npm run admin -- set-password
```

From a build: `node dist/server/server/cli.js set-password`; in Docker:
`docker exec soh-web node dist/server/server/cli.js set-password`. The same tool has
`status` and `create-code <label>`. `ACCESS_CODES`, `COMPANY_NAME` and `SESSION_TTL_HOURS`
only provide first values; after that the admin settings win.

### Admin area

| Page | What it does |
|---|---|
| Dashboard | Reports, completed and failed scans, sign-ins, rejected codes, average SOH, activity per day, verdicts, most scanned models, use per access code, visitors and new accounts, system status |
| Access codes | One code per client (optional expiry date and sign-in limit), a ready-to-send message, edit, revoke/restore, delete, sign out all clients |
| Users | Everyone with an account: scans, last seen, how they signed up; block, send a password reset link, delete (their reports and passports go with them) |
| Reports | Search and filter the report history, export CSV, re-download PDFs (with full storage), delete entries |
| Activity log | Sign-ins, rejected codes, scans started/completed/failed with adapter and error, connection failures, reports, admin actions; filters, search, auto-refresh |
| Settings | Company name, access code on/off (on also shuts out personal accounts), client session length, report storage level, retention (+ apply now), maintenance mode with a message, admin password |

---

## Who gets what

The same scan serves three kinds of people, so nobody is stopped at the door:

| | Visitor (no account) | Account | Access code |
|---|---|---|---|
| Scan and read the verdict | yes | yes | yes |
| Cell, temperature and charging detail | no | yes | yes |
| PDF report | no | yes | yes |
| Saved history, per-car trend | no | yes | kept under the code |
| Shareable battery passport | no | yes | — |

A visitor sees the result and a short note on what an account adds; the scan is not stored
and nothing identifies them — the dashboard counts visitors from a daily one-way key over
the address and browser, never the address itself.

An account (e-mail and password, or Google or Apple) keeps every scan, groups them by VIN
with the trend over time, and can publish a **battery passport**: a read-only page at
`/p/<link>` with the current SOH, the verdict, the scan history and the measurements —
useful when selling the car. The owner picks how many scans it shows, can hide the VIN, and
can switch the link off or delete it at any time. Passport pages are `noindex` and are never
cached.

Access codes are unchanged: a workshop signs in with its code and gets everything, with the
reports kept under that code.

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
