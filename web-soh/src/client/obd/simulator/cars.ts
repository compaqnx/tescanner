/**
 * Simulated cars for demo mode and tests. Payloads are built with the same
 * byte layouts the real drivers decode, filled with plausible values for a
 * used car (a few years old, mild degradation, one slightly weak cell).
 */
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
        respond: obdResponder({
          vin: 'KMHK581GFLU000123',
          pids: { 0x42: [0x31, 0x38], 0x51: [0x08], 0xa6: [0x00, 0x07, 0x5b, 0x56] },
        }),
      },
      { tx: 0x7e4, rx: 0x7ec, respond: (request) => (request[0] === 0x22 ? bms(request) : null) },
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

export const SIMULATED_CARS = {
  kona: { label: 'Hyundai Kona Electric 64 kWh', create: simulatedKona },
  leaf: { label: 'Nissan Leaf 40 kWh (ZE1)', create: simulatedLeaf },
} as const;
export type SimulatedCarId = keyof typeof SIMULATED_CARS;
