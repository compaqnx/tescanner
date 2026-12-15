import { usePreferences } from '../app/preferences';
import { Banner, Card, Icon, type IconName } from '../components/ui';

export function HowItWorksPage({
  onStartScan,
  onStartDemo,
  shopEnabled,
  onOpenShop,
}: {
  onStartScan(): void;
  onStartDemo(): void;
  shopEnabled: boolean;
  onOpenShop(): void;
}) {
  const { t } = usePreferences();

  const steps: Array<{ num: string; icon: IconName; titleKey: 'how.step1.title' | 'how.step2.title' | 'how.step3.title' | 'how.step4.title'; bodyKey: 'how.step1.body' | 'how.step2.body' | 'how.step3.body' | 'how.step4.body' }> = [
    { num: '01', icon: 'usb', titleKey: 'how.step1.title', bodyKey: 'how.step1.body' },
    { num: '02', icon: 'bolt', titleKey: 'how.step2.title', bodyKey: 'how.step2.body' },
    { num: '03', icon: 'bluetooth', titleKey: 'how.step3.title', bodyKey: 'how.step3.body' },
    { num: '04', icon: 'battery', titleKey: 'how.step4.title', bodyKey: 'how.step4.body' },
  ];

  return (
    <div className="space-y-8">
      <section className="pt-2 pb-8 border-b border-[var(--border)] flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        <div className="max-w-3xl space-y-3">
          <h1 className="text-3xl sm:text-4xl lg:text-[2.75rem] font-bold text-[var(--text)] leading-[1.06] tracking-[-0.035em]">
            {t('how.title')}
          </h1>
          <p className="text-base sm:text-lg text-[var(--text-2)] leading-relaxed max-w-2xl">
            {t('how.subtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button type="button" className="btn-base btn-ink" onClick={onStartScan}>
            <span>{t('how.cta.scan')}</span>
            <Icon name="arrowRight" size={15} />
          </button>
          <button type="button" className="btn-base btn-secondary" onClick={onStartDemo}>
            <span>{t('how.cta.demo')}</span>
            <Icon name="arrowRight" size={15} />
          </button>
          {shopEnabled && (
            <button type="button" className="btn-base btn-secondary" onClick={onOpenShop}>
              <Icon name="bag" size={15} />
              <span>{t('nav.shop')}</span>
            </button>
          )}
        </div>
      </section>

      <section className="grid grid-cols-1 md:grid-cols-2 gap-5" aria-label={t('how.title')}>
        {steps.map((step) => (
          <Card key={step.num} className="flex flex-col justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] bg-[var(--accent-soft)] text-[var(--accent)]">
                <Icon name={step.icon} size={19} />
              </span>
              <div className="min-w-0 space-y-1.5">
                <div className="mono text-[11px] font-semibold tracking-wider text-[var(--text-3)] uppercase">
                  STEP {step.num}
                </div>
                <h2 className="text-base font-semibold text-[var(--text)] leading-snug">
                  {t(step.titleKey)}
                </h2>
                <p className="text-sm text-[var(--text-2)] leading-relaxed">
                  {t(step.bodyKey)}
                </p>
              </div>
            </div>
          </Card>
        ))}
      </section>

      <Card title={t('how.browsers.title')} icon="globe">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-4 space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text)]">
              <Icon name="bluetooth" size={16} className="text-[var(--accent)]" />
              <span>{t('how.browsers.ble')}</span>
            </div>
            <p className="text-sm text-[var(--text-2)] leading-relaxed">
              {t('how.browsers.bleDesc')}
            </p>
          </div>

          <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-4 space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text)]">
              <Icon name="usb" size={16} className="text-[var(--accent)]" />
              <span>{t('how.browsers.serial')}</span>
            </div>
            <p className="text-sm text-[var(--text-2)] leading-relaxed">
              {t('how.browsers.serialDesc')}
            </p>
          </div>
        </div>
      </Card>

      <Banner kind="info" icon="lock" title={t('how.privacy.title')}>
        {t('how.privacy.body')}
      </Banner>
    </div>
  );
}
