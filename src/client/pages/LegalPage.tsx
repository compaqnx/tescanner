import { usePreferences } from '../app/preferences';
import { Card, Icon } from '../components/ui';

export function LegalPage({ type, onStartScan, onStartDemo }: { type: 'gdpr' | 'terms'; onStartScan(): void; onStartDemo(): void }) {
  const { t } = usePreferences();

  const isGdpr = type === 'gdpr';
  const prefix = isGdpr ? 'legal.gdpr' : 'legal.terms';

  return (
    <div className="space-y-8 max-w-4xl mx-auto py-2">
      <section className="pt-2 pb-6 border-b border-[var(--border)] flex flex-col sm:flex-row sm:items-end justify-between gap-6">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 text-xs font-mono font-semibold text-[var(--accent)] uppercase tracking-wider">
            <Icon name={isGdpr ? 'eye' : 'key'} size={15} />
            <span>{isGdpr ? 'Data Privacy & GDPR' : 'Legal Compliance'}</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold text-[var(--text)] leading-tight tracking-[-0.03em]">
            {t(`${prefix}.title` as any)}
          </h1>
          <p className="text-base text-[var(--text-2)] max-w-2xl leading-relaxed">
            {t(`${prefix}.subtitle` as any)}
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button type="button" className="btn-base btn-ink text-xs py-2 px-3.5" onClick={onStartScan}>
            <span>{t('hero.startScan')}</span>
            <Icon name="arrowRight" size={14} />
          </button>
          <button type="button" className="btn-base btn-secondary text-xs py-2 px-3.5" onClick={onStartDemo}>
            <span>{t('hero.tryDemo')}</span>
          </button>
        </div>
      </section>

      <div className="space-y-6">
        <Card className="space-y-4">
          <h2 className="text-lg font-bold text-[var(--text)]">{t(`${prefix}.section1.title` as any)}</h2>
          <p className="text-sm text-[var(--text-2)] leading-relaxed">{t(`${prefix}.section1.body` as any)}</p>
        </Card>

        <Card className="space-y-4">
          <h2 className="text-lg font-bold text-[var(--text)]">{t(`${prefix}.section2.title` as any)}</h2>
          <p className="text-sm text-[var(--text-2)] leading-relaxed">{t(`${prefix}.section2.body` as any)}</p>
        </Card>

        <Card className="space-y-4">
          <h2 className="text-lg font-bold text-[var(--text)]">{t(`${prefix}.section3.title` as any)}</h2>
          <p className="text-sm text-[var(--text-2)] leading-relaxed">{t(`${prefix}.section3.body` as any)}</p>
        </Card>

        <Card className="space-y-4">
          <h2 className="text-lg font-bold text-[var(--text)]">{t(`${prefix}.section4.title` as any)}</h2>
          <p className="text-sm text-[var(--text-2)] leading-relaxed">{t(`${prefix}.section4.body` as any)}</p>
        </Card>
      </div>
    </div>
  );
}
