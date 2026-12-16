import { useEffect, useMemo, useState } from 'react';
import {
  ACADEMY_ARTICLES,
  ACADEMY_CATEGORY_LABELS,
  filterAcademyArticles,
  findAcademyArticle,
  type AcademyCategory,
} from '../../shared/academy';
import { usePreferences } from '../app/preferences';
import { Icon } from '../components/ui';

const CATEGORY_ORDER: AcademyCategory[] = [
  'all',
  'architecture',
  'diagnostics',
  'charging',
  'troubleshooting',
];

export function AcademyPage({
  onStartScan,
  onStartDemo,
  onOpenFaq,
  shopEnabled,
  onOpenShop,
}: {
  onStartScan(): void;
  onStartDemo(): void;
  onOpenFaq(hash?: string): void;
  shopEnabled?: boolean;
  onOpenShop?(): void;
}) {
  const { t, locale } = usePreferences();
  const [category, setCategory] = useState<AcademyCategory>('all');
  const [query, setQuery] = useState('');
  const [openIds, setOpenIds] = useState<Set<string>>(
    () => new Set(['hv-pack-architecture', 'troubleshooting-dtcs-no-ready-12v']),
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    if (hash === 'troubleshooting') {
      setCategory('troubleshooting');
      setOpenIds(
        new Set(ACADEMY_ARTICLES.filter((a) => a.category === 'troubleshooting').map((a) => a.id)),
      );
      requestAnimationFrame(() => {
        document.getElementById('academy-articles')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      return;
    }
    const matched = findAcademyArticle(hash);
    if (matched) {
      setCategory('all');
      setOpenIds((prev) => new Set([...prev, matched.id]));
      requestAnimationFrame(() => {
        document.getElementById(matched.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }, []);

  const filtered = useMemo(
    () => filterAcademyArticles(category, query, locale),
    [category, query, locale],
  );

  const toggleArticle = (id: string) => {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const jumpToArticle = (id: string) => {
    setCategory('all');
    setQuery('');
    setOpenIds((prev) => new Set([...prev, id]));
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', `#${id}`);
    }
    requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const allExpanded = filtered.length > 0 && filtered.every((a) => openIds.has(a.id));

  return (
    <div className="space-y-8">
      {/* Page Hero */}
      <section className="space-y-4">
        <div className="flex items-center gap-2.5 text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
          <Icon name="book" size={16} />
          <span>{t('academy.navLabel')}</span>
        </div>
        <h1 className="text-3xl sm:text-4xl font-bold tracking-[-0.03em] text-[var(--text)]">
          {t('academy.title')}
        </h1>
        <p className="text-base sm:text-lg text-[var(--text-2)] max-w-3xl leading-relaxed">
          {t('academy.subtitle')}
        </p>
      </section>

      {/* Content Index Directory */}
      <section className="surface-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border)]">
          <div>
            <h2 className="text-base font-semibold text-[var(--text)]">{t('academy.indexTitle')}</h2>
            <p className="text-xs sm:text-sm text-[var(--text-2)] mt-0.5">{t('academy.indexSubtitle')}</p>
          </div>
          <span className="text-xs font-semibold mono tabular-nums text-[var(--text-3)]">
            {t('academy.articleCount', { n: ACADEMY_ARTICLES.length })}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {ACADEMY_ARTICLES.map((article) => (
            <button
              key={article.id}
              type="button"
              onClick={() => jumpToArticle(article.id)}
              className="surface-inset p-3.5 sm:p-4 text-left hover:border-[var(--accent)] transition-colors flex items-start gap-3.5 group"
            >
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[5px] border border-[var(--border)] bg-[var(--surface)] text-xs font-bold mono tabular-nums text-[var(--accent)]">
                {article.index}
              </span>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-3)]">
                  <span className="text-[var(--accent)]">
                    {ACADEMY_CATEGORY_LABELS[article.category][locale]}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="mono">{t('academy.readMinutes', { min: article.readMinutes })}</span>
                </div>
                <div className="text-sm font-semibold text-[var(--text)] leading-snug group-hover:text-[var(--accent)] transition-colors">
                  {article.title[locale]}
                </div>
              </div>
              <Icon
                name="arrowRight"
                size={15}
                className="text-[var(--text-3)] group-hover:text-[var(--accent)] shrink-0 mt-1 transition-colors"
              />
            </button>
          ))}
        </div>
      </section>

      {/* Search & Category Controls */}
      <div id="academy-articles" className="space-y-4 scroll-mt-24">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="relative flex-1">
            <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-3)]">
              <Icon name="search" size={16} />
            </span>
            <input
              type="search"
              className="input-control !pl-10"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('academy.searchPlaceholder')}
              aria-label={t('academy.searchPlaceholder')}
            />
          </div>
          {filtered.length > 0 && (
            <button
              type="button"
              className="btn-base btn-secondary !min-h-[42px] shrink-0"
              onClick={() => {
                if (allExpanded) {
                  setOpenIds(new Set());
                } else {
                  setOpenIds(new Set(filtered.map((a) => a.id)));
                }
              }}
            >
              {allExpanded ? t('faq.collapseAll') : t('faq.expandAll')}
            </button>
          )}
        </div>

        <div
          className="flex flex-wrap items-center gap-1.5 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-1"
          role="tablist"
        >
          {CATEGORY_ORDER.map((catId) => (
            <button
              key={catId}
              type="button"
              role="tab"
              aria-selected={category === catId}
              onClick={() => setCategory(catId)}
              className={`px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-[6px] whitespace-nowrap transition-colors ${
                category === catId
                  ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs'
                  : 'text-[var(--text-2)] hover:text-[var(--text)]'
              }`}
            >
              {ACADEMY_CATEGORY_LABELS[catId][locale]}
            </button>
          ))}
        </div>
      </div>

      {/* Expandable Article List */}
      {filtered.length === 0 ? (
        <div className="surface-card p-6 text-sm text-[var(--text-2)] text-center">
          {t('academy.empty')}
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((article) => {
            const expanded = openIds.has(article.id);
            return (
              <article
                key={article.id}
                id={article.id}
                className="surface-card overflow-hidden scroll-mt-24"
              >
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={`academy-panel-${article.id}`}
                  onClick={() => toggleArticle(article.id)}
                  className="w-full flex items-start justify-between gap-4 p-5 sm:p-6 text-left hover:bg-[var(--surface-2)] transition-colors"
                >
                  <div className="flex items-start gap-3.5 sm:gap-4 min-w-0">
                    <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] text-xs font-bold mono tabular-nums text-[var(--accent)] mt-0.5">
                      {article.index}
                    </span>
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-3)]">
                        <span className="text-[var(--accent)]">
                          {ACADEMY_CATEGORY_LABELS[article.category][locale]}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{article.level[locale]}</span>
                        <span aria-hidden="true">·</span>
                        <span className="mono">{t('academy.readMinutes', { min: article.readMinutes })}</span>
                      </div>
                      <h3 className="text-base sm:text-lg font-bold text-[var(--text)] leading-snug">
                        {article.title[locale]}
                      </h3>
                      <p className="text-xs sm:text-sm text-[var(--text-2)] leading-relaxed">
                        {article.summary[locale]}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-2)] transition-transform duration-150 mt-1 ${
                      expanded ? 'rotate-180 text-[var(--accent)]' : ''
                    }`}
                  >
                    <Icon name="chevronDown" size={16} />
                  </span>
                </button>

                {expanded && (
                  <div
                    id={`academy-panel-${article.id}`}
                    className="px-5 sm:px-6 pb-6 pt-5 border-t border-[var(--border)] space-y-6"
                  >
                    {/* Key Takeaways */}
                    <div className="surface-inset p-4 space-y-2.5">
                      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
                        <Icon name="bolt" size={14} />
                        <span>{t('academy.keyTakeaways')}</span>
                      </div>
                      <ul className="space-y-1.5 text-sm text-[var(--text-2)] leading-relaxed">
                        {article.keyTakeaways[locale].map((point, idx) => (
                          <li key={idx} className="flex items-start gap-2.5">
                            <span className="text-[var(--good)] mt-1 shrink-0">
                              <Icon name="check" size={14} />
                            </span>
                            <span>{point}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    {/* Technical Sections */}
                    <div className="space-y-5">
                      {article.sections.map((section, sIdx) => (
                        <div key={sIdx} className="space-y-2.5">
                          <h4 className="text-sm sm:text-base font-semibold text-[var(--text)]">
                            {section.heading[locale]}
                          </h4>
                          <div className="space-y-2.5 text-sm text-[var(--text-2)] leading-relaxed">
                            {section.paragraphs[locale].map((p, pIdx) => (
                              <p key={pIdx}>{p}</p>
                            ))}
                          </div>
                          {section.metrics && section.metrics.length > 0 && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2">
                              {section.metrics.map((metric, mIdx) => (
                                <div key={mIdx} className="surface-inset px-3.5 py-3 space-y-1">
                                  <div className="text-[11px] font-medium text-[var(--text-3)]">
                                    {metric.label[locale]}
                                  </div>
                                  <div className="text-sm font-bold mono text-[var(--text)]">
                                    {metric.value}
                                  </div>
                                  {metric.note && (
                                    <div className="text-[11px] text-[var(--text-2)]">
                                      {metric.note[locale]}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* Diagnostic / Troubleshooting Checklist */}
                    {article.checklist && article.checklist.items[locale].length > 0 && (
                      <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-4 sm:p-5 space-y-3">
                        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text)]">
                          <Icon name="alert" size={15} className="text-[var(--watch)]" />
                          <span>{article.checklist.title[locale]}</span>
                        </div>
                        <ol className="space-y-2 text-sm text-[var(--text-2)] leading-relaxed">
                          {article.checklist.items[locale].map((stepText, idx) => (
                            <li key={idx} className="flex items-start gap-2.5">
                              <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] bg-[var(--surface)] border border-[var(--border)] text-[11px] font-bold mono text-[var(--text)]">
                                {idx + 1}
                              </span>
                              <span>{stepText}</span>
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}

                    {/* Related Guides & Quick Actions */}
                    {(article.relatedArticleIds?.length || article.relatedFaqId) && (
                      <div className="pt-3 border-t border-[var(--border)] flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                        {article.relatedArticleIds && article.relatedArticleIds.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold uppercase tracking-wider text-[var(--text-3)]">
                              {t('academy.relatedGuides')}:
                            </span>
                            {article.relatedArticleIds.map((relId) => {
                              const rel = findAcademyArticle(relId);
                              if (!rel) return null;
                              return (
                                <button
                                  key={rel.id}
                                  type="button"
                                  onClick={() => jumpToArticle(rel.id)}
                                  className="font-semibold text-[var(--accent)] hover:underline underline-offset-4 text-left"
                                >
                                  #{rel.index} {rel.title[locale].split(':')[0]}
                                </button>
                              );
                            })}
                          </div>
                        )}
                        {article.relatedFaqId && (
                          <button
                            type="button"
                            onClick={() => onOpenFaq(`#${article.relatedFaqId}`)}
                            className="font-semibold text-[var(--text-2)] hover:text-[var(--accent)] underline underline-offset-4 ml-auto"
                          >
                            {t('academy.openRelatedFaq')} →
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* CTA Footer Strip */}
      <div className="surface-card p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-base font-semibold text-[var(--text)]">{t('academy.ctaTitle')}</div>
          <p className="text-xs sm:text-sm text-[var(--text-2)]">{t('academy.ctaBody')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn-base btn-ink" onClick={onStartScan}>
            <span>{t('how.cta.scan')}</span>
            <Icon name="arrowRight" size={15} />
          </button>
          <button type="button" className="btn-base btn-secondary" onClick={onStartDemo}>
            <span>{t('how.cta.demo')}</span>
            <Icon name="play" size={14} />
          </button>
          {shopEnabled && onOpenShop && (
            <button type="button" className="btn-base btn-secondary" onClick={onOpenShop}>
              <Icon name="bag" size={14} />
              <span>{t('shop.browse')}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
