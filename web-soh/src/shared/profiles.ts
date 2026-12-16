/**
 * Vehicle catalog: metadata the UI and the PDF need about each supported car
 * family. The code that actually talks to the car lives in
 * src/client/vehicles/<id>.ts and is registered under the same id.
 */

export type ProfileId = 'generic' | 'hyundai-kia' | 'nissan-leaf' | 'tesla-3y' | 'tesla-sx' | 'vw-ev' | 'smart' | 'mercedes-eq' | 'renault-ev' | 'stellantis-ecmp' | 'mg-ev' | 'ford-ev' | 'fiat-500e' | 'byd';
export type SupportStatus = 'verified' | 'community' | 'experimental';
export type CoverageKey =
  | 'soh'
  | 'cells'
  | 'temps'
  | 'isolation'
  | 'current'
  | 'counts'
  | 'energy'
  | 'degradation'
  | 'dtc';

export interface ProfileInfo {
  id: ProfileId;
  make: string;
  name: string;
  years: string;
  status: SupportStatus;
  /** 'request' = asks the ECUs (UDS/KWP); 'passive' = listens to broadcast CAN. */
  acquisition: 'request' | 'passive';
  /** Typical gross/usable capacities to offer in the UI, in kWh. */
  capacitiesKwh: number[];
  coverage: CoverageKey[];
  /** World manufacturer identifiers (first 3 VIN chars) and optional 4th-char filter. */
  vinPrefixes: string[];
  note?: string;
}

export const PROFILES: ProfileInfo[] = [
  {
    id: 'hyundai-kia',
    make: 'Hyundai / Kia',
    name: 'Kona Electric, Ioniq 5/6, Kia e-Niro, e-Soul, EV6, Genesis GV60',
    years: '2018+',
    status: 'community',
    acquisition: 'request',
    capacitiesKwh: [39.2, 58, 64, 72.6, 77.4, 84],
    coverage: ['soh', 'cells', 'temps', 'isolation', 'current', 'energy', 'degradation', 'dtc'],
    vinPrefixes: ['KMH', 'KM8', 'KMT', 'TMA', 'KNA', 'KNC', 'KND', 'KNE', 'U5Y', 'U6Y', '5XY'],
  },
  {
    id: 'nissan-leaf',
    make: 'Nissan',
    name: 'Leaf / e-NV200',
    years: '2011+',
    status: 'community',
    acquisition: 'request',
    capacitiesKwh: [24, 30, 40, 62],
    coverage: ['soh', 'cells', 'temps', 'current', 'counts', 'dtc'],
    vinPrefixes: ['SJN', 'JN1', '1N4', 'VSK'],
  },
  {
    id: 'tesla-3y',
    make: 'Tesla',
    name: 'Model 3 / Model Y',
    years: '2017+',
    status: 'verified',
    acquisition: 'passive',
    capacitiesKwh: [50, 54, 57.5, 60, 75, 78.1, 82],
    coverage: ['soh', 'cells', 'temps', 'isolation', 'current', 'energy'],
    vinPrefixes: ['5YJ3', '5YJY', 'LRW3', 'LRWY', 'XP7Y', '7SAY'],
    note: 'Needs a Tesla diagnostic harness (adapter on the vehicle CAN bus).',
  },
  {
    id: 'tesla-sx',
    make: 'Tesla',
    name: 'Model S / Model X (pre-2021)',
    years: '2012–2021',
    status: 'verified',
    acquisition: 'passive',
    capacitiesKwh: [60, 70, 75, 85, 90, 100],
    coverage: ['soh', 'cells', 'temps', 'current', 'energy'],
    vinPrefixes: ['5YJS', '5YJX'],
    note: 'Needs a powertrain-bus harness (as used by Scan My Tesla).',
  },
  {
    id: 'vw-ev',
    make: 'Volkswagen group',
    name: 'ID.3, ID.4, ID.5, ID.7, ID.Buzz, Skoda Enyaq, Cupra Born, Audi Q4 e-tron, e-Golf, e-up!',
    years: '2013+',
    status: 'experimental',
    acquisition: 'request',
    // Usable (net) energy when new: what the gateway's energy content is compared with.
    capacitiesKwh: [16.4, 21.2, 32, 32.3, 45, 52, 58, 59, 77, 79],
    coverage: ['soh', 'cells', 'temps', 'current', 'energy', 'dtc'],
    vinPrefixes: ['WVW', 'WVG', 'WV1', 'WV2', 'TMB', 'VSS', 'WAU', 'WA1'],
    note: 'Capacities are usable kWh (ID.3 Pro = 58, Pro S = 77). The car must be switched on. Audi e-tron (GE), e-tron GT and Porsche Taycan are not supported.',
  },
  {
    id: 'smart',
    make: 'smart (Mercedes-Benz)',
    name: 'EQ fortwo / forfour (453), fortwo electric drive (451)',
    years: '2012–2024',
    status: 'experimental',
    acquisition: 'request',
    capacitiesKwh: [17.6],
    coverage: ['soh', 'cells', 'temps', 'current', 'dtc'],
    vinPrefixes: ['WME'],
    note: 'Scan with the car switched on and unplug the adapter afterwards: the battery controller is sensitive to OBD traffic while the car shuts down.',
  },
  {
    id: 'mercedes-eq',
    make: 'Mercedes-Benz',
    name: 'EQA / EQB (live values only)',
    years: '2021+',
    status: 'experimental',
    acquisition: 'request',
    capacitiesKwh: [66.5, 70.5],
    coverage: ['temps', 'dtc'],
    vinPrefixes: ['W1N243'],
    note: 'Mercedes gives battery health and cell data only to its dealer tool: this profile shows state of charge, voltage and temperature. EQC, EQE and EQS are not readable with a generic adapter.',
  },
  {
    id: 'renault-ev',
    make: 'Renault / Dacia',
    name: 'ZOE (2019+, ZE50), Dacia Spring',
    years: '2019+',
    status: 'experimental',
    acquisition: 'request',
    capacitiesKwh: [26.8, 52],
    coverage: ['soh', 'cells', 'temps', 'energy', 'dtc'],
    vinPrefixes: ['VF1', 'UU1'],
    note: 'The battery controller reports the state of health itself. Identifiers verified by OBDb on a 2021 ZOE; the Spring uses the same ones but is not yet verified. ZOE ZE20 / ZE40 (before 2019) is not supported.',
  },
  {
    id: 'stellantis-ecmp',
    make: 'Peugeot / Opel / Citroën / DS',
    name: 'e-208, e-2008, Corsa-e, Mokka-e, ë-C4, DS 3 E-Tense',
    years: '2020+',
    status: 'experimental',
    acquisition: 'request',
    capacitiesKwh: [50, 54],
    coverage: ['soh', 'energy', 'dtc'],
    vinPrefixes: ['VR3', 'VF3', 'VXK', 'W0V', 'VR7', 'VF7', 'VR1'],
    note: 'The battery controller reports the state of health itself (verified by OBDb on the 2020 / 2022 e-208 and 2020 Corsa-e). Cell-by-cell voltages are not available, only the lowest and highest cell.',
  },
  {
    id: 'mg-ev',
    make: 'MG',
    name: 'MG4, ZS EV, MG5',
    years: '2019+',
    status: 'experimental',
    acquisition: 'request',
    capacitiesKwh: [44.5, 51, 61.1, 64, 72.6, 77],
    coverage: ['soh', 'temps', 'dtc'],
    vinPrefixes: ['LSJ'],
    note: 'The battery controller reports the state of health itself (verified by OBDb on the ZS EV and MG5). Only the lowest and highest cell voltages are available.',
  },
  {
    id: 'ford-ev',
    make: 'Ford',
    name: 'Mustang Mach-E, F-150 Lightning',
    years: '2021+',
    status: 'experimental',
    acquisition: 'request',
    capacitiesKwh: [68, 70, 88, 91, 98, 131],
    coverage: ['soh', 'temps', 'energy', 'dtc'],
    vinPrefixes: ['3FMTK', '1FTVW'],
    note: 'The battery controller (BECM) reports the state of health itself (verified by OBDb on the Mach-E 2021–2024). Cell voltages are not available.',
  },
  {
    id: 'fiat-500e',
    make: 'FIAT',
    name: '500e (2020+)',
    years: '2020+',
    status: 'experimental',
    acquisition: 'request',
    capacitiesKwh: [23.8, 42],
    coverage: ['soh', 'temps', 'dtc'],
    vinPrefixes: [],
    note: 'Pick this profile by hand. The state of health is used only when it matches the capacity the same controller reports. Not yet verified on a car by OBDb.',
  },
  {
    id: 'byd',
    make: 'BYD',
    name: 'Atto 3, Dolphin, Seal, Sealion (live values only)',
    years: '2022+',
    status: 'experimental',
    acquisition: 'request',
    capacitiesKwh: [44.9, 49.9, 60.5, 82.5],
    coverage: ['temps', 'energy', 'dtc'],
    vinPrefixes: ['LGX', 'LC0'],
    note: 'BYD gives no battery health to OBD adapters: this profile shows charge level, voltage, cell extremes, temperatures and lifetime counters, without an SOH rating.',
  },
  {
    id: 'generic',
    make: 'Any',
    name: 'Generic OBD-II (any EV / hybrid)',
    years: '',
    status: 'verified',
    acquisition: 'request',
    capacitiesKwh: [],
    coverage: ['dtc'],
    vinPrefixes: [],
    note: 'Only standard OBD-II data: VIN, odometer and fault codes. No SOH rating: the standard has no reliable battery-health value (PID 5B is listed as a note).',
  },
];

export function getProfileInfo(id: string): ProfileInfo | undefined {
  return PROFILES.find((profile) => profile.id === id);
}

/** Best profile for a VIN, by manufacturer prefix (longest prefix wins). */
export function profileForVin(vin: string | undefined): ProfileId | null {
  if (!vin) return null;
  let best: { id: ProfileId; length: number } | null = null;
  for (const profile of PROFILES) {
    for (const prefix of profile.vinPrefixes) {
      if (vin.startsWith(prefix) && (!best || prefix.length > best.length)) {
        best = { id: profile.id, length: prefix.length };
      }
    }
  }
  return best?.id ?? null;
}
