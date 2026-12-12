import type { MessageKey } from '../../shared/i18n';
import { getProfileInfo, PROFILES, type ProfileId } from '../../shared/profiles';
import { usePreferences } from '../app/preferences';
import { Banner, Card, Icon } from '../components/ui';

export interface Compat {
  secure: boolean;
  bluetooth: boolean;
  serial: boolean;
  wakeLock: boolean;
  ios: boolean;
}

export function detectCompat(): Compat {
  const ua = navigator.userAgent;
  return {
    secure: window.isSecureContext,
    bluetooth: 'bluetooth' in navigator,
    serial: 'serial' in navigator,
    wakeLock: 'wakeLock' in navigator,
    ios: /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1),
  };
}

const STATUS_CLASS = { verified: 'state-good', community: 'state-info', experimental: 'state-watch' } as const;

interface Props {
  compat: Compat;
  profile: ProfileId | 'auto';
  onProfile(profile: ProfileId | 'auto'): void;
  capacity: number | null;
  onCapacity(capacity: number | null): void;
  onContinue(): void;
}

export function PreparePanel({ compat, profile, onProfile, capacity, onCapacity, onContinue }: Props) {
  const { t, locale } = usePreferences();
  const info = profile === 'auto' ? undefined : getProfileInfo(profile);
  const usable = compat.secure && (compat.bluetooth || compat.serial);

  return (
    <div className="grid grid-2">
      <Card title={t('prepare.title')} icon="car">
        <ol className="checklist">
          {(['prepare.item1', 'prepare.item2', 'prepare.item3', 'prepare.item4'] as MessageKey[]).map((key, i) => (
            <li key={key}>
              <span className="dot">{i + 1}</span>
              <span>{t(key)}</span>
            </li>
          ))}
        </ol>
        <div style={{ marginTop: 16 }}>
          <Banner kind="info" icon="eye" title={t('focus.title')}>
            {t('focus.body')}
          </Banner>
        </div>
      </Card>

      <div className="stack">
        <Card title={t('compat.title')} icon="globe">
          <ul className="compat">
            {(
              [
                ['compat.secure', compat.secure],
                ['compat.bluetooth', compat.bluetooth],
                ['compat.serial', compat.serial],
                ['compat.wakeLock', compat.wakeLock],
              ] as Array<[MessageKey, boolean]>
            ).map(([key, ok]) => (
              <li key={key}>
                <span className={ok ? 'state-good' : 'state-unknown'}>
                  <Icon name={ok ? 'check' : 'alert'} size={18} />
                </span>
                <span className={ok ? '' : 'muted'}>{t(key)}</span>
              </li>
            ))}
          </ul>
          {!usable && (
            <div style={{ marginTop: 14 }}>
              <Banner kind="warn" icon="alert">
                {compat.ios ? t('compat.ios') : t('compat.unsupported')}
              </Banner>
            </div>
          )}
        </Card>

        <Card title={t('prepare.vehicle')} icon="battery">
          <div className="stack">
            <div className="field">
              <label htmlFor="profile">{t('prepare.vehicle')}</label>
              <select
                id="profile"
                className="select"
                value={profile}
                onChange={(event) => {
                  onProfile(event.target.value as ProfileId | 'auto');
                  onCapacity(null);
                }}
              >
                <option value="auto">{t('prepare.vehicle.auto')}</option>
                {PROFILES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.make === 'Any' ? p.name : `${p.make} — ${p.name}`}
                  </option>
                ))}
              </select>
            </div>

            {info && (
              <div className="stack" style={{ gap: 10 }}>
                <div className="row">
                  <span className={`badge ${STATUS_CLASS[info.status]}`}>{t(`prepare.supportStatus.${info.status}` as MessageKey)}</span>
                  {info.years && <span className="faint">{info.years}</span>}
                </div>
                <div>
                  <div className="faint" style={{ marginBottom: 6 }}>
                    {t('prepare.coverage')}
                  </div>
                  <div className="chips">
                    {info.coverage.map((key) => (
                      <span key={key} className="chip">
                        {t(`coverage.${key}` as MessageKey)}
                      </span>
                    ))}
                  </div>
                </div>
                {info.note && <p className="faint">{info.note}</p>}
              </div>
            )}

            {info && info.capacitiesKwh.length > 0 && (
              <div className="field">
                <label htmlFor="capacity">{t('prepare.capacity')}</label>
                <select
                  id="capacity"
                  className="select"
                  value={capacity ?? ''}
                  onChange={(event) => onCapacity(event.target.value ? Number(event.target.value) : null)}
                >
                  <option value="">{t('prepare.capacity.auto')}</option>
                  {info.capacitiesKwh.map((kwh) => (
                    <option key={kwh} value={kwh}>
                      {kwh.toLocaleString(locale)} kWh
                    </option>
                  ))}
                </select>
                <span className="faint">{t('prepare.capacity.hint')}</span>
              </div>
            )}
          </div>
        </Card>

        <div className="actions">
          <button type="button" className="btn btn-primary btn-lg" onClick={onContinue}>
            {t('common.continue')} <Icon name="play" size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}
