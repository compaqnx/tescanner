import type { ProfileId } from '../../shared/profiles';
import { bydDriver } from './byd';
import { fiatDriver } from './fiat';
import { fordDriver } from './ford';
import { hyundaiKiaDriver } from './hyundaiKia';
import { mercedesEqDriver, smartDriver } from './mercedes';
import { mgDriver } from './mg';
import { nissanLeafDriver } from './nissanLeaf';
import { genericDriver } from './obd2';
import { renaultDriver } from './renault';
import { stellantisDriver } from './stellantis';
import { tesla3yDriver, teslaSxDriver } from './tesla';
import type { VehicleDriver } from './types';
import { vwDriver } from './vw';

/**
 * Every supported car family. To add one: write a driver (see hyundaiKia.ts),
 * add its metadata to src/shared/profiles.ts and register it here.
 */
export const DRIVERS: Record<ProfileId, VehicleDriver> = {
  generic: genericDriver,
  'hyundai-kia': hyundaiKiaDriver,
  'nissan-leaf': nissanLeafDriver,
  'tesla-3y': tesla3yDriver,
  'tesla-sx': teslaSxDriver,
  'vw-ev': vwDriver,
  smart: smartDriver,
  'mercedes-eq': mercedesEqDriver,
  'renault-ev': renaultDriver,
  'stellantis-ecmp': stellantisDriver,
  'mg-ev': mgDriver,
  'ford-ev': fordDriver,
  'fiat-500e': fiatDriver,
  byd: bydDriver,
};
