/**
 * Simulated cars for demo mode and tests. Payloads are built with the same
 * byte layouts the real drivers decode, filled with plausible values for a
 * used car (a few years old, mild degradation, one slightly weak cell).
 */
import type { ProfileId } from '../../../shared/profiles';
import { negative, obdResponder, PayloadBuilder, type SimCar } from './simulatedElm';

/** Deterministic pseudo-random sequence so demo results are stable. */
function wobble(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state / 0x7fffffff - 0.5;
  };
}

// ---------------------------------------------------------------- Hyundai Kona

function konaCells(): number[] {
  const rand = wobble(7);
  return Array.from({ length: 98 }, (_, i) => (i === 36 ? 3.82 : 3.88 + Math.round(rand() * 2) * 0.02));
}

export function simulatedKona(): SimCar {
  const cells = konaCells();
  const cellPage = (pid: number, from: number) => {
    const p = new PayloadBuilder(39, [0x62, 0x01, pid]).u32(3, 0xffffffff);
    for (let i = 0; i < 32; i += 1) p.u8(7 + i, cells[from + i] * 50);
    return p.build();
  };
  const p0101 = new PayloadBuilder(62, [0x62, 0x01, 0x01])
    .u8(7, 72.5 * 2)
    .u16(8, 9800)
    .u16(10, 9800)
    .u8(12, 0x03)
    .u16(13, 15) // +1.5 A (12 V loads while parked)
    .u16(15, 3684)
    .u8(17, 19)
    .u8(18, 17)
    .u8(19, 18)
    .u8(20, 19)
    .u8(21, 17)
    .u8(22, 18)
    .u8(25, 18)
    .u8(26, Math.max(...cells) * 50)
    .u8(27, cells.indexOf(Math.max(...cells)) + 1)
    .u8(28, Math.min(...cells) * 50)
    .u8(29, cells.indexOf(Math.min(...cells)) + 1)
    .u8(32, 126)
    .u32(33, 412345)
    .u32(37, 401123)
    .u32(41, 148724)
    .u32(45, 145201)
    .u32(49, 3_123_456)
    .u16(60, 1000)
    .build();
  const p0105 = new PayloadBuilder(46, [0x62, 0x01, 0x05])
    .u16(28, 913)
    .u8(30, 37)
    .u16(31, 32)
    .u8(33, 5)
    .u8(34, 70 * 2)
    .u8(37, cells[96] * 50)
    .u8(38, cells[97] * 50)
    .build();

  const bms = (request: Uint8Array) => {
    const did = (request[1] << 8) | request[2];
    if (request[0] !== 0x22) return negative(request[0], 0x11);
    switch (did) {
      case 0x0101:
        return p0101;
      case 0x0102:
        return cellPage(0x02, 0);
      case 0x0103:
        return cellPage(0x03, 32);
      case 0x0104:
        return cellPage(0x04, 64);
      case 0x0105:
        return p0105;
      default:
        return negative(0x22, 0x31);
    }
  };

  return {
    id: 'kona',
    label: 'Hyundai Kona Electric 64 kWh',
    ecus: [
      {
        tx: 0x7e0,
        rx: 0x7e8,
        // Like the real car: no OBD odometer (PID A6); the cluster has it.
        respond: obdResponder({
          vin: 'KMHK581GFLU000123',
          pids: { 0x42: [0x31, 0x38], 0x51: [0x08] },
        }),
      },
      { tx: 0x7e4, rx: 0x7ec, respond: (request) => (request[0] === 0x22 ? bms(request) : null) },
      {
        tx: 0x7c6,
        rx: 0x7ce,
        respond: (request) =>
          request[0] === 0x22 && request[1] === 0xb0 && request[2] === 0x02
            ? new PayloadBuilder(16, [0x62, 0xb0, 0x02]).u24(9, 48213).build()
            : negative(request[0], 0x31),
      },
    ],
  };
}

// ---------------------------------------------------------------- Nissan Leaf

export function simulatedLeaf(): SimCar {
  const rand = wobble(11);
  const cellsMv = Array.from({ length: 96 }, (_, i) => Math.round(3852 + rand() * 14 - (i === 58 ? 21 : 0)));
  const packMv = cellsMv.reduce((a, b) => a + b, 0);
  const temps = [20.5, 21.0, 19.8, 20.9];

  const g2101 = new PayloadBuilder(53, [0x61, 0x01]).u16(30, 88.5 * 102.4).u24(33, 625000).u24(37, 1012000).build();
  const g2161 = new PayloadBuilder(10, [0x61, 0x61]).u16(4, 8760).build();
  const g2102 = new PayloadBuilder(198, [0x61, 0x02]);
  cellsMv.forEach((mv, i) => g2102.u16(2 + 2 * i, mv));
  g2102.u16(194, packMv / 10).u16(196, packMv / 10);
  const g2104 = new PayloadBuilder(16, [0x61, 0x04]);
  temps.forEach((t, k) => g2104.u16(2 + 3 * k, 710 - t / 0.102).u8(4 + 3 * k, t));

  const lbc = (request: Uint8Array) => {
    if (request[0] !== 0x21) return negative(request[0], 0x11);
    switch (request[1]) {
      case 0x01:
        return g2101;
      case 0x02:
        return g2102.build();
      case 0x04:
        return g2104.build();
      case 0x61:
        return g2161;
      default:
        return negative(0x21, 0x12);
    }
  };
  const vcm = (request: Uint8Array) => {
    if (request[0] !== 0x22) return null;
    const did = (request[1] << 8) | request[2];
    if (did === 0x1203) return Uint8Array.from([0x62, 0x12, 0x03, 0x00, 0x2a]);
    if (did === 0x1205) return Uint8Array.from([0x62, 0x12, 0x05, 0x01, 0x3b]);
    return negative(0x22, 0x31);
  };

  // 0x1DB: current = −raw / 2, so raw −1 encodes +0.5 A (discharge); 369.5 V.
  const currentRaw = -1 & 0x7ff;
  const voltageRaw = Math.round(369.5 * 2);
  return {
    id: 'leaf',
    label: 'Nissan Leaf 40 kWh (ZE1)',
    ecus: [
      {
        tx: 0x7e0,
        rx: 0x7e8,
        respond: obdResponder({
          vin: 'SJNFAAZE1U0012345',
          pids: { 0x42: [0x30, 0x70], 0x51: [0x08] },
          dtcs: { pending: [[0xd0, 0x00]] },
        }),
      },
      { tx: 0x79b, rx: 0x7bb, respond: lbc },
      { tx: 0x797, rx: 0x79a, respond: vcm },
    ],
    broadcast: {
      0x1db: () =>
        Uint8Array.from([currentRaw >> 3, (currentRaw & 7) << 5, voltageRaw >> 2, (voltageRaw & 3) << 6, 0, 0, 0, 0]),
      0x5bc: () => Uint8Array.from([0x30, 0x40, 0, 0, 88 << 1, 0, 0, 0]),
    },
  };
}

// ------------------------------------------------------- VW ID.3 (MEB)

/** A 2021 ID.3 Pro S (77 kWh usable, 96 cells) that holds 72 kWh. */
export function simulatedMeb(): SimCar {
  const rand = wobble(23);
  const cells = Array.from({ length: 96 }, (_, i) => Math.round((3.861 + rand() * 0.006 - (i === 41 ? 0.012 : 0)) * 1000) / 1000);
  const did = (request: Uint8Array) => (request[1] << 8) | request[2];
  const reply = (id: number, length: number) => new PayloadBuilder(3 + length, [0x62, id >> 8, id & 0xff]);
  const bms = (request: Uint8Array): Uint8Array => {
    if (request[0] !== 0x22) return negative(request[0], 0x11);
    const id = did(request);
    if (id >= 0x1e40 && id <= 0x1eab) {
      const n = id - 0x1e40;
      return reply(id, 2).u16(3, n < cells.length ? (cells[n] - 1) * 1000 : 0x0ffe).build();
    }
    if (id >= 0x1eae && id <= 0x1ebd) return reply(id, 2).u16(3, (12 + (id % 3) * 0.5 + 40) * 8).build();
    switch (id) {
      case 0x028c:
        return reply(id, 1).u8(3, 154).build(); // 61.6 %
      case 0x1e3b:
        return reply(id, 2).u16(3, 371.4 * 4).build();
      case 0x1e3d:
        return reply(id, 4).u32(3, 150_000 - 1234).build(); // 12.34 A out of the pack
      case 0x1e33:
        return reply(id, 4).u16(3, Math.max(...cells) * 4096).u16(5, cells.indexOf(Math.max(...cells)) + 1).build();
      case 0x1e34:
        return reply(id, 4).u16(3, Math.min(...cells) * 4096).u16(5, 42).build();
      case 0x1e32:
        return reply(id, 16)
          .u32(3, 61_000 / 0.0018204441)
          .u32(7, -58_000 / 0.0018204441)
          .u32(11, 22_500 * 8583.07123641215)
          .u32(15, -21_300 * 8583.07123641215)
          .build();
      case 0x189d:
        return reply(id, 4).u16(3, 14 * 64).u16(5, 13 * 64).build();
      case 0x7448:
        return reply(id, 1).u8(3, 0).build();
      default:
        return negative(0x22, 0x31);
    }
  };
  const gateway29 = (request: Uint8Array): Uint8Array => {
    if (request[0] === 0x22 && did(request) === 0x295a) return reply(0x295a, 3).u24(3, 38_412).build();
    return negative(request[0], 0x31);
  };
  const gateway = (request: Uint8Array): Uint8Array => {
    if (request[0] === 0x22 && did(request) === 0x2ab2) return reply(0x2ab2, 4).u16(3, 72_000 / 50).build();
    if (request[0] === 0x22 && did(request) === 0x2ab8) return reply(0x2ab8, 4).u16(5, 44_000 / 25).build();
    return negative(request[0], 0x31);
  };
  return {
    id: 'meb',
    label: 'Volkswagen ID.3 Pro S (MEB)',
    ecus: [
      { tx: 0x7e0, rx: 0x7e8, respond: obdResponder({ vin: 'WVWZZZE1ZMP012345', pids: { 0x42: [0x38, 0x9c] } }) },
      { tx: 0x17fc007b, rx: 0x17fe007b, respond: bms },
      { tx: 0x17fc0076, rx: 0x17fe0076, respond: gateway29 },
      { tx: 0x710, rx: 0x77a, respond: gateway },
    ],
  };
}

// ---------------------------------------------------------- smart EQ (453)

/** A smart EQ fortwo with 93.5 % SOH and one slightly low cell. */
export function simulatedSmartEq(): SimCar {
  const rand = wobble(31);
  const cells = Array.from({ length: 96 }, (_, i) => 3.871 + rand() * 0.008 - (i === 63 ? 0.018 : 0));
  const kwp = (pid: number, length: number) => new PayloadBuilder(2 + length, [0x61, pid]);
  const lbc = (request: Uint8Array): Uint8Array => {
    if (request[0] !== 0x21) return negative(request[0], 0x11);
    switch (request[1]) {
      case 0x61:
        return kwp(0x61, 18).u16(8, 50.2 * 360).u8(10, 93.5 * 2).u32(11, 41_230).build();
      case 0x07:
        return kwp(0x07, 24)
          .u16(2, Math.min(...cells) * 1024)
          .u16(4, Math.max(...cells) * 1024)
          .u16(10, 371.2 * 64)
          .u16(12, 3.5 * 32) // the controller counts charging as positive: 3.5 A in
          .u8(24, 12.9 * 8)
          .build();
      case 0x08:
        return kwp(0x08, 16).u16(8, 76.4 * 16).build();
      case 0x25:
        return kwp(0x25, 4).u16(3, 78 * 16).build();
      case 0x04: {
        const p = kwp(0x04, 60);
        for (let w = 0; w < 30; w += 1) p.u16(2 + 2 * w, (17 + (w % 4) * 0.5) * 64);
        return p.build();
      }
      case 0x02:
        return kwp(0x02, 8).u32(2, 297_000).u32(6, 300_000).build();
      case 0x41:
      case 0x42: {
        const from = request[1] === 0x41 ? 0 : 48;
        const p = kwp(request[1], 96);
        for (let i = 0; i < 48; i += 1) p.u16(2 + 2 * i, cells[from + i] * 1024);
        return p.build();
      }
      default:
        return negative(0x21, 0x12);
    }
  };
  return {
    id: 'smart-eq',
    label: 'smart EQ fortwo (453)',
    ecus: [
      { tx: 0x7e0, rx: 0x7e8, respond: obdResponder({ vin: 'WME4530421K123456', pids: { 0x42: [0x32, 0x64] } }) },
      { tx: 0x79b, rx: 0x7bb, respond: lbc },
    ],
  };
}


// ------------------------------------------- cars built from OBDb signal sets

const didOf = (request: Uint8Array) => (request[1] << 8) | request[2];
const uds = (id: number, length: number) => new PayloadBuilder(3 + length, [0x62, id >> 8, id & 0xff]);

/** Answers UDS 22 requests from a table of payload builders, else NRC 0x31. */
function udsResponder(table: Record<number, () => Uint8Array>): (request: Uint8Array) => Uint8Array {
  return (request) => {
    if (request[0] !== 0x22) return negative(request[0], 0x11);
    const build = table[didOf(request)];
    return build ? build() : negative(0x22, 0x31);
  };
}

/**
 * A Dacia Spring with 94.12 % SOH (battery controller's own value) and 72
 * cells. With `lbc: false` the battery controller stays silent, like a real
 * 2023 Spring did: only the standard 29-bit OBD PIDs 0x5B / 0xB2 answer.
 */
export function simulatedSpring(options: { lbc?: boolean } = {}): SimCar {
  const rand = wobble(41);
  const cells = Array.from({ length: 72 }, (_, i) => 3.752 + rand() * 0.006 - (i === 20 ? 0.014 : 0));
  const table: Record<number, () => Uint8Array> = {
    0x9003: () => uds(0x9003, 2).u16(3, 9412).build(),
    0x9002: () => uds(0x9002, 2).u16(3, 6350).build(),
    0x9005: () => uds(0x9005, 2).u16(3, 2704).build(),
    0x9007: () => uds(0x9007, 2).u16(3, Math.max(...cells) * 1024).build(),
    0x9009: () => uds(0x9009, 2).u16(3, Math.min(...cells) * 1024).build(),
    0x9013: () => uds(0x9013, 2).u16(3, (17 + 40) * 16).build(),
    0x9014: () => uds(0x9014, 2).u16(3, (19.5 + 40) * 16).build(),
    0x91c8: () => uds(0x91c8, 3).u24(3, 16_200).build(),
    0x9243: () => uds(0x9243, 4).u32(3, 12_345_678).build(),
    0x9245: () => uds(0x9245, 4).u32(3, 11_002_500).build(),
  };
  cells.forEach((v, i) => {
    const id = 0x9021 + i + Math.floor(i / 31);
    table[id] = () => uds(id, 2).u16(3, v * 1024).build();
  });
  return {
    id: 'spring',
    label: 'Dacia Spring',
    ecus: [
      { tx: 0x7e0, rx: 0x7e8, respond: obdResponder({ vin: 'UU1DBG004NU123456', pids: { 0x42: [0x32, 0xc8] } }) },
      ...(options.lbc === false ? [] : [{ tx: 0x18dadbf1, rx: 0x18daf1db, respond: udsResponder(table) }]),
      {
        tx: 0x18dadaf1,
        rx: 0x18daf1da,
        respond: (request: Uint8Array) =>
          request[0] === 0x01
            ? springObd(request)
            : udsResponder({ 0x2002: () => uds(0x2002, 2).u16(3, 65 * 50).build() })(request),
      },
    ],
  };
}

/** 29-bit mode 01: 0x5B SoC 63.5 % and 0xB2 SOH 94.1 % (A × 100 / 255). */
const springObd = obdResponder({ vin: 'UU1DBG004NU123456', pids: { 0x5b: [162], 0xb2: [240] } });

/** A Peugeot e-208 (e-CMP) with 94.5 % SOH. */
export function simulatedEcmp(): SimCar {
  const table: Record<number, () => Uint8Array> = {
    0xd860: () => uds(0xd860, 4).u8(3, 0x01).u16(4, 94.5 * 16).build(),
    0xd810: () => uds(0xd810, 2).u16(3, 71.2 * 512).build(),
    0xd410: () => uds(0xd410, 2).u16(3, 72 * 512).build(),
    0xd815: () => uds(0xd815, 2).u16(3, 352.3 * 16).build(),
    0xd86f: () => uds(0xd86f, 2).u16(3, 3712).build(),
    0xd870: () => uds(0xd870, 2).u16(3, 3741).build(),
    0xd865: () => uds(0xd865, 2).u16(3, 33.1 * 64).build(),
  };
  return {
    id: 'ecmp',
    label: 'Peugeot e-208 (e-CMP)',
    ecus: [
      { tx: 0x7e0, rx: 0x7e8, respond: obdResponder({ vin: 'VR3UHZKXZMT123456', pids: { 0x42: [0x33, 0x0e] } }) },
      { tx: 0x6b4, rx: 0x694, respond: udsResponder(table) },
    ],
  };
}

/** An MG4 with 96.3 % SOH. */
export function simulatedMg4(): SimCar {
  const table: Record<number, () => Uint8Array> = {
    0xb061: () => uds(0xb061, 2).u16(3, 9630).build(),
    0xb046: () => uds(0xb046, 2).u16(3, 584).build(),
    0xb042: () => uds(0xb042, 2).u16(3, 391.5 * 4).build(),
    0xb056: () => uds(0xb056, 1).u8(3, (21 + 40) * 2).build(),
    0xb05c: () => uds(0xb05c, 1).u8(3, (19.5 + 40) * 2).build(),
    0xb058: () => uds(0xb058, 2).u16(3, 3912).build(),
    0xb059: () => uds(0xb059, 2).u16(3, 3897).build(),
  };
  return {
    id: 'mg4',
    label: 'MG4 Electric',
    ecus: [
      { tx: 0x7e0, rx: 0x7e8, respond: obdResponder({ vin: 'LSJW74C96PZ123456', pids: { 0x42: [0x33, 0x90] } }) },
      { tx: 0x7e5, rx: 0x7ed, respond: udsResponder(table) },
    ],
  };
}

/** A Ford Mustang Mach-E with 97 % SOH. */
export function simulatedMachE(): SimCar {
  const table: Record<number, () => Uint8Array> = {
    0x490c: () => uds(0x490c, 1).u8(3, 97 * 2).build(),
    0x4801: () => uds(0x4801, 2).u16(3, 64.2 * 500).build(),
    0x4845: () => uds(0x4845, 1).u8(3, 66 * 2).build(),
    0x480d: () => uds(0x480d, 2).u16(3, 36_842).build(),
    0x4848: () => uds(0x4848, 2).u16(3, 55.6 * 500).build(),
    0x485c: () => uds(0x485c, 2).u16(3, 2334).build(),
    0x4808: () => uds(0x4808, 4).u8(3, 24 + 50).u8(4, 21 + 50).u8(5, 3 + 50).u8(6, 22 + 50).build(),
  };
  return {
    id: 'mache',
    label: 'Ford Mustang Mach-E',
    ecus: [
      { tx: 0x7e0, rx: 0x7e8, respond: obdResponder({ vin: '3FMTK3SU1MMA12345', pids: { 0x42: [0x33, 0x54] } }) },
      { tx: 0x7e4, rx: 0x7ec, respond: udsResponder(table) },
    ],
  };
}

/** A FIAT 500e (2021, 42 kWh) at 95 % SOH; capacity 114 of 120 Ah agrees. */
export function simulatedFiat500e(sohPct = 95): SimCar {
  const table: Record<number, () => Uint8Array> = {
    0xa029: () => uds(0xa029, 7).u16(3, sohPct * 655.35).u16(6, 1200).u16(8, 1140).build(),
    0xa009: () => uds(0xa009, 12).u8(3, 12).u8(4, 77).u16(5, 3805).u16(7, 3790).u16(11, 24 + 32768).u16(13, 21 + 32768).build(),
    0xa010: () => uds(0xa010, 5).u8(6, 179).build(),
    0xa011: () => uds(0xa011, 2).u16(3, 3556).build(),
  };
  return {
    id: 'fiat500e',
    label: 'FIAT 500e (2020+)',
    ecus: [
      { tx: 0x7e0, rx: 0x7e8, respond: obdResponder({ vin: 'ZFAEFAC39MX123456', pids: { 0x42: [0x32, 0xfa] } }) },
      { tx: 0x18da44f1, rx: 0x18daf144, respond: udsResponder(table) },
    ],
  };
}

/** A BYD Atto 3: live values and counters (little-endian), no SOH. */
export function simulatedByd(): SimCar {
  const le = (id: number, bytes: number[]) => Uint8Array.from([0x62, id >> 8, id & 0xff, ...bytes]);
  const table: Record<number, () => Uint8Array> = {
    0x0005: () => le(0x0005, [81]),
    0x0008: () => le(0x0008, [398 & 0xff, 398 >> 8]),
    0x002a: () => le(0x002a, [40]),
    0x002b: () => le(0x002b, [3301 & 0xff, 3301 >> 8]),
    0x002c: () => le(0x002c, [5]),
    0x002d: () => le(0x002d, [3312 & 0xff, 3312 >> 8]),
    0x002f: () => le(0x002f, [18 + 40]),
    0x0031: () => le(0x0031, [22 + 40]),
    0x000f: () => le(0x000f, [25_000 & 0xff, (25_000 >> 8) & 0xff, 25_000 >> 16]),
    0x0010: () => le(0x0010, [23_100 & 0xff, (23_100 >> 8) & 0xff, 23_100 >> 16]),
    0x0011: () => le(0x0011, [9100 & 0xff, 9100 >> 8]),
    0x0012: () => le(0x0012, [8400 & 0xff, 8400 >> 8]),
  };
  return {
    id: 'byd',
    label: 'BYD Atto 3',
    ecus: [
      { tx: 0x7e0, rx: 0x7e8, respond: obdResponder({ vin: 'LGXCE4CB6P0123456', pids: { 0x42: [0x33, 0x40] } }) },
      { tx: 0x7e7, rx: 0x7ef, respond: udsResponder(table) },
    ],
  };
}

export const SIMULATED_CARS = {
  kona: { label: 'Hyundai Kona Electric 64 kWh', profile: 'hyundai-kia' as ProfileId, create: simulatedKona },
  leaf: { label: 'Nissan Leaf 40 kWh (ZE1)', profile: 'nissan-leaf' as ProfileId, create: simulatedLeaf },
  meb: { label: 'Volkswagen ID.3 Pro S (MEB, 77 kWh)', profile: 'vw-ev' as ProfileId, create: simulatedMeb },
  smartEq: { label: 'smart EQ fortwo (453)', profile: 'smart' as ProfileId, create: simulatedSmartEq },
  spring: { label: 'Dacia Spring', profile: 'renault-ev' as ProfileId, create: simulatedSpring },
  ecmp: { label: 'Peugeot e-208', profile: 'stellantis-ecmp' as ProfileId, create: simulatedEcmp },
  mg4: { label: 'MG4 Electric', profile: 'mg-ev' as ProfileId, create: simulatedMg4 },
  mache: { label: 'Ford Mustang Mach-E', profile: 'ford-ev' as ProfileId, create: simulatedMachE },
} as const;
export type SimulatedCarId = keyof typeof SIMULATED_CARS;
