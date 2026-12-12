import type { ProfileId } from '../../shared/profiles';
import { hyundaiKiaDriver } from './hyundaiKia';
import { nissanLeafDriver } from './nissanLeaf';
import { genericDriver } from './obd2';
import { tesla3yDriver, teslaSxDriver } from './tesla';
import type { VehicleDriver } from './types';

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
};
