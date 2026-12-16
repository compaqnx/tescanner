import { useEffect, useMemo, useState } from 'react';
import type { Locale } from '../../shared/report';
import { usePreferences } from '../app/preferences';
import { Icon } from '../components/ui';

type FaqCategory = 'all' | 'setup' | 'troubleshooting' | 'metrics' | 'privacy';

interface FaqItem {
  id: string;
  category: Exclude<FaqCategory, 'all'>;
  q: { en: string; ro: string };
  a: { en: string; ro: string };
  steps?: { en: string[]; ro: string[] };
}

const FAQ_ITEMS: FaqItem[] = [
  {
    id: 'adapter-not-found',
    category: 'troubleshooting',
    q: {
      en: 'My OBD-II adapter does not appear in the Bluetooth picker or fails to connect',
      ro: 'Adaptorul OBD-II nu apare în fereastra Bluetooth sau conectarea eșuează',
    },
    a: {
      en: 'Browser Web Bluetooth connects directly to Bluetooth Low Energy (BLE) adapters without OS-level pairing.',
      ro: 'Web Bluetooth din browser se conectează direct la adaptoare Bluetooth Low Energy (BLE), fără asociere prealabilă din setările telefonului.',
    },
    steps: {
      en: [
        'Do not pair the BLE adapter in Android/macOS/Windows Bluetooth settings (unpair/forget it if already paired, then refresh the page).',
        'Switch the EV completely ON (READY mode / green car icon), not just accessory mode, and keep it in Park.',
        'Unplug the OBD dongle for 5 seconds and plug it firmly back into the 16-pin diagnostic socket.',
        'Force-close other OBD apps (Car Scanner, ABRP, Torque, LeafSpy) that hold an exclusive Bluetooth lock on the adapter.',
      ],
      ro: [
        'Nu asocia adaptorul BLE din setările Bluetooth ale sistemului (dacă l-ai asociat deja, elimină-l/Forget și reîncarcă pagina).',
        'Pornește mașina complet (modul READY / contact pus), nu doar pe accesorii, și las-o în Park (P).',
        'Scoate adaptorul OBD timp de 5 secunde și introdu-l ferm la loc în mufa cu 16 pini.',
        'Închide complet alte aplicații OBD (Car Scanner, ABRP, Torque, LeafSpy) care pot bloca conexiunea Bluetooth.',
      ],
    },
  },
  {
    id: 'scan-stops-drops',
    category: 'troubleshooting',
    q: {
      en: 'The scan drops partway through or shows "The session stopped"',
      ro: 'Scanarea se oprește pe parcurs sau afișează „Sesiunea s-a oprit”',
    },
    a: {
      en: 'Mobile browsers suspend Bluetooth packets immediately if you switch apps or lock the screen. Budget ELM327 clones can also drop multi-frame ISO-TP responses under heavy traffic.',
      ro: 'Browserele mobile întrerup imediat pachetele Bluetooth dacă schimbi aplicația sau blochezi ecranul. De asemenea, clonele ieftine ELM327 pot pierde răspunsuri multi-cadru.',
    },
    steps: {
      en: [
        'Keep this browser tab in the foreground with the screen awake for the full 1–3 minutes.',
        'Turn off battery-saver / low-power mode on phones and laptops.',
        'Stay inside the cabin or within 2 meters of the OBD port while scanning.',
        'For large cell tables (Hyundai/Kia/VW MEB), prefer a genuine vLinker MC+/BM+ or OBDLink CX/MX+ adapter.',
      ],
      ro: [
        'Ține această filă în prim-plan și ecranul aprins pe toată durata scanării (1–3 minute).',
        'Dezactivează modul de economisire a bateriei pe telefon sau laptop.',
        'Rămâi în mașină sau la mai puțin de 2 metri de portul OBD în timpul citirii.',
        'Pentru citirea tuturor celulelor (Hyundai/Kia/VW MEB), folosește un adaptor original vLinker MC+/BM+ sau OBDLink CX/MX+.',
      ],
    },
  },
  {
    id: 'auto-detect-failed',
    category: 'troubleshooting',
    q: {
      en: 'Error: "The vehicle could not be identified automatically"',
      ro: 'Eroare: „Vehiculul nu a putut fi identificat automat”',
    },
    a: {
      en: 'Some EVs (for example Tesla via diagnostic harness, older Nissan Leaf trims, or certain VWs when sleeping) do not answer standard Mode 09 VIN queries on the OBD port.',
      ro: 'Unele vehicule electrice (de ex. Tesla prin cablu adaptor, generații mai vechi Nissan Leaf sau anumite modele VW) nu răspund la interogarea VIN standard Mode 09.',
    },
    steps: {
      en: [
        'Go back to Step 1 (Prepare) and select your vehicle brand/family manually from the Vehicle cards instead of "Detect automatically".',
        'Ensure the car is in READY mode rather than sleeping on the 12V bus.',
        'You can enter your 17-character VIN after the scan finishes in the "Complete the report" section.',
      ],
      ro: [
        'Revino la Pasul 1 (Pregătire) și alege manual modelul/familia din lista de vehicule în locul opțiunii automate.',
        'Asigură-te că vehiculul este în modul READY și nu are magistrala CAN adormită.',
        'Poți introduce seria VIN de 17 caractere după scanare în secțiunea „Completează raportul”.',
      ],
    },
  },
  {
    id: 'unknown-soh-missing-data',
    category: 'troubleshooting',
    q: {
      en: 'Results show "Not enough data", Unknown SOH, or missing battery capacity / cell voltages',
      ro: 'Rezultatul arată „Date insuficiente”, SOH necunoscut sau lipsesc tensiunile celulelor',
    },
    a: {
      en: 'Some EVs report current usable energy (kWh) without broadcasting factory pack size or direct SOH %, or pause telemetry if the wrong profile/ignition state is active.',
      ro: 'Unele mașini raportează energia utilizabilă curentă (kWh) fără a transmite capacitatea originală din fabrică ori procentul SOH direct, sau nu răspund fără contactul pus.',
    },
    steps: {
      en: [
        'Check the "Complete the report" box on the Results page and select your car’s original battery size (kWh) — SOH recalculates immediately.',
        'Confirm you chose the matching vehicle profile in Prepare (for example Hyundai/Kia vs. VW MEB vs. Generic OBD-II).',
        'For Tesla Model 3/Y/S/X, make sure the specialized Tesla CAN diagnostic harness is connected (the standard passenger OBD port does not exist without it).',
        'If scanning during active DC/AC charging, cell balance and pack current reflect live charging rather than resting equilibrium.',
      ],
      ro: [
        'Folosește cardul „Completează raportul” din pagina de rezultate și alege capacitatea originală a bateriei (kWh) — SOH-ul se recalculează instantaneu.',
        'Verifică dacă ai selectat profilul corect de vehicul în pasul Pregătire (ex. Hyundai/Kia vs. VW MEB vs. Generic OBD-II).',
        'Pentru Tesla Model 3/Y/S/X este necesar cablul adaptor CAN dedicat Tesla.',
        'Dacă scanezi în timpul încărcării AC/DC, echilibrul celulelor și curentul reflectă încărcarea activă, nu repausul.',
      ],
    },
  },
  {
    id: 'serial-baud-issues',
    category: 'troubleshooting',
    q: {
      en: 'USB / Bluetooth Classic serial adapter connects but returns timeouts or garbled responses',
      ro: 'Adaptorul USB / Bluetooth Classic se conectează, dar returnează timeout-uri sau caractere eronate',
    },
    a: {
      en: 'Web Serial requires matching the interface’s UART baud rate and having an OS USB-serial driver (FTDI / CP2102 / CH340) active.',
      ro: 'Web Serial necesită selectarea vitezei UART (baud rate) corecte a interfeței și prezența driverului USB-serial în sistemul de operare.',
    },
    steps: {
      en: [
        'Try changing the Baud rate dropdown on the Connect step: most Bluetooth Classic / ELM327 USB adapters use 38400 or 115200, while CAN-FD USB adapters often use 115200 or 500000.',
        'Replug the USB cable and verify no other terminal/diagnostic tool has the COM or /dev/tty port open.',
      ],
      ro: [
        'Schimbă viteza (Baud rate) în pasul Conectare: majoritatea adaptoarelor folosesc 38400 sau 115200, iar interfețele rapide USB CAN-FD pot folosi 115200 sau 500000.',
        'Reconectează cablul USB și asigură-te că niciun alt program nu folosește portul COM / tty.',
      ],
    },
  },
  {
    id: 'ios-bluefy-browser',
    category: 'setup',
    q: {
      en: 'Which browsers and devices are supported? Can I use an iPhone or iPad?',
      ro: 'Ce browsere și dispozitive sunt suportate? Funcționează pe iPhone sau iPad?',
    },
    a: {
      en: 'Use Google Chrome or Microsoft Edge on Android, Windows, macOS, Linux, or ChromeOS over HTTPS. Apple Safari does not implement Web Bluetooth — on iPhone or iPad, install the free Bluefy browser from the App Store and open this site inside Bluefy.',
      ro: 'Folosește Google Chrome sau Microsoft Edge pe Android, Windows, macOS, Linux sau ChromeOS prin HTTPS. Safari pe iOS nu suportă Web Bluetooth — pe iPhone/iPad instalează browserul gratuit Bluefy din App Store și deschide site-ul acolo.',
    },
  },
  {
    id: 'supported-adapters',
    category: 'setup',
    q: {
      en: 'Which OBD-II adapters work best with EVs?',
      ro: 'Ce adaptoare OBD-II funcționează cel mai bine cu mașinile electrice?',
    },
    a: {
      en: 'Genuine Bluetooth Low Energy (BLE 4.x/5.0) adapters with full ISO-TP multi-frame support — such as vGate vLinker MC+, vLinker BM+, OBDLink CX, OBDLink MX+, or Veepeak OBDCheck BLE+ — give fast, reliable cell-by-cell reads. Ultra-cheap v2.1 ELM327 clones often fail on long BMS frames.',
      ro: 'Adaptoarele originale Bluetooth Low Energy (BLE 4.x/5.0) cu suport complet ISO-TP multi-cadru — precum vGate vLinker MC+, vLinker BM+, OBDLink CX, OBDLink MX+ sau Veepeak BLE+ — oferă citiri rapide ale tuturor celulelor. Clonele ieftine ELM327 v2.1 eșuează adesea la mesajele BMS lungi.',
    },
  },
  {
    id: 'supported-vehicles',
    category: 'setup',
    q: {
      en: 'Which electric vehicles are supported right now?',
      ro: 'Ce modele de vehicule electrice sunt suportate momentan?',
    },
    a: {
      en: 'Verified and community profiles cover Hyundai & Kia EVs (Kona Electric, Ioniq, Ioniq 5/6, Niro EV, Soul EV, EV6), Tesla Model 3/Y/S/X (with diagnostic harness), Nissan Leaf & e-NV200, VW Group MEB/MQB EVs (ID.3, ID.4, ID.5, ID.7, Skoda Enyaq, Cupra Born, Audi Q4 e-tron, e-Golf, e-Up), smart EQ, Mercedes-Benz EQA/EQB passive telemetry, plus generic OBD-II.',
      ro: 'Profilurile verificate și comunitare acoperă Hyundai & Kia EV (Kona Electric, Ioniq, Ioniq 5/6, Niro EV, Soul EV, EV6), Tesla Model 3/Y/S/X (cu cablu diagnostic), Nissan Leaf & e-NV200, grupul VW MEB/MQB (ID.3, ID.4, ID.5, ID.7, Skoda Enyaq, Cupra Born, Audi Q4 e-tron, e-Golf, e-Up), smart EQ, Mercedes-Benz EQA/EQB și OBD-II generic.',
    },
  },
  {
    id: 'soh-calculation',
    category: 'metrics',
    q: {
      en: 'How is State of Health (SOH %) calculated and why can it fluctuate slightly?',
      ro: 'Cum se calculează Starea de Sănătate (SOH %) și de ce poate varia ușor?',
    },
    a: {
      en: 'When the vehicle BMS publishes SOH directly, we display that OEM value and note it. Otherwise, SOH is derived by comparing current usable full-pack energy (kWh) against the factory reference capacity. Small upward or downward shifts (±1–2%) after deep cycles or full AC top-balancing happen as the BMS recalibrates its internal capacity model.',
      ro: 'Când BMS-ul mașinii raportează direct SOH, afișăm valoarea producătorului. Altfel, SOH se calculează comparând energia utilizabilă curentă (kWh) cu capacitatea de referință din fabrică. Mici variații (±1–2%) după cicluri complete sau echilibrare la 100% AC apar din recalibrarea estimării BMS.',
    },
  },
  {
    id: 'cell-delta-20mv',
    category: 'metrics',
    q: {
      en: 'What is a healthy cell voltage spread (mV), and why do Hyundai/Kia cells move in 20 mV steps?',
      ro: 'Ce diferență între celule (mV) este normală și de ce la Hyundai/Kia apar pași de 20 mV?',
    },
    a: {
      en: 'At rest, a healthy balanced pack usually shows 0–30 mV spread between the highest and lowest cells. Values above 50–80 mV at rest warrant attention, especially under high load. On Hyundai/Kia BMS hardware, individual cell voltages are quantized to 20 mV increments (0.02 V), so showing 0 mV or 20 mV spread is completely normal.',
      ro: 'În repaus, un pachet echilibrat are de regulă o diferență de 0–30 mV între cea mai mare și cea mai mică celulă. Diferențele peste 50–80 mV în repaus merită urmărite. La sistemele Hyundai/Kia, BMS-ul măsoară tensiunea celulelor în trepte de 20 mV (0,02 V), astfel încât 0 mV sau 20 mV sunt valori absolut normale.',
    },
  },
  {
    id: 'sticker-and-passport',
    category: 'privacy',
    q: {
      en: 'How do Listing Stickers, social sharing, and QR Battery Passports work?',
      ro: 'Cum funcționează Autocolantul rezumat, distribuirea pe social și Pașaportul QR?',
    },
    a: {
      en: 'After any scan (and anytime from your Account history), you can generate a 1600×1200 high-resolution summary sticker PNG to download, copy, or share directly to WhatsApp, Facebook, X, Telegram, or car listings. When signed in, activating a live Battery Passport links the sticker’s QR code to a verifiable online report where buyers see authentic BMS data — and you choose whether the full VIN or cell chart is visible.',
      ro: 'După orice scanare (și oricând din contul tău), poți genera un autocolant PNG de rezumat 1600×1200 pentru descărcare, copiere sau distribuire directă pe WhatsApp, Facebook, X, Telegram ori anunțuri auto. Dacă ești autentificat, activarea unui Pașaport de Baterie leagă codul QR de un raport verificabil online, unde tu decizi dacă seria VIN completă și graficul de celule sunt publice.',
    },
  },
  {
    id: 'privacy-gdpr',
    category: 'privacy',
    q: {
      en: 'Is my VIN or vehicle data stored without my permission?',
      ro: 'Sunt stocate seria VIN sau datele vehiculului fără acordul meu?',
    },
    a: {
      en: 'No. Public visitors see live diagnostic results locally in the browser and nothing personal is retained on the server. When you sign in with a free account to keep scan history or PDF certificates, you can revoke shared passports or permanently delete individual scans or your entire account at any time in compliance with EU GDPR.',
      ro: 'Nu. Vizitatorii publici văd rezultatele exclusiv local în browser, fără salvarea datelor personale pe server. Când te autentifici cu un cont gratuit pentru istoric și rapoarte PDF, poți revoca pașapoartele sau șterge definitiv orice scanare ori întregul cont oricând, conform GDPR.',
    },
  },
];

const QUICK_FIX_ITEMS: Array<{ title: Record<Locale, string>; tip: Record<Locale, string>; targetId: string }> = [
  {
    title: { en: 'BLE not listed in picker', ro: 'Adaptorul BLE nu apare în listă' },
    tip: {
      en: 'Unpair from OS Bluetooth settings, switch car to READY, close other OBD apps.',
      ro: 'Elimină-l din Bluetooth-ul telefonului, pornește mașina în READY, închide alte aplicații OBD.',
    },
    targetId: 'adapter-not-found',
  },
  {
    title: { en: 'Scan freezes or disconnects', ro: 'Scanarea se oprește brusc' },
    tip: {
      en: 'Keep tab active with screen on; disable battery-saver mode.',
      ro: 'Ține fila deschisă cu ecranul aprins; dezactivează economisirea bateriei.',
    },
    targetId: 'scan-stops-drops',
  },
  {
    title: { en: 'Unknown SOH / Not enough data', ro: 'SOH necunoscut / Date insuficiente' },
    tip: {
      en: 'Pick vehicle profile manually & select pack kWh in "Complete the report".',
      ro: 'Alege manual vehiculul și selectează capacitatea în „Completează raportul”.',
    },
    targetId: 'unknown-soh-missing-data',
  },
];

export function FaqPage({
  onStartScan,
  onStartDemo,
  shopEnabled,
  onOpenShop,
}: {
  onStartScan(): void;
  onStartDemo(): void;
  shopEnabled?: boolean;
  onOpenShop?(): void;
}) {
  const { t, locale } = usePreferences();
  const [category, setCategory] = useState<FaqCategory>('all');
  const [query, setQuery] = useState('');
  const [openIds, setOpenIds] = useState<Set<string>>(
    () => new Set(['adapter-not-found', 'scan-stops-drops', 'unknown-soh-missing-data']),
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const hash = window.location.hash.replace(/^#/, '');
    if (hash === 'troubleshooting') {
      setCategory('troubleshooting');
      setOpenIds(new Set(FAQ_ITEMS.filter((i) => i.category === 'troubleshooting').map((i) => i.id)));
      const el = document.getElementById('troubleshooting');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (hash) {
      const matched = FAQ_ITEMS.find((i) => i.id === hash);
      if (matched) {
        setCategory('all');
        setOpenIds((prev) => new Set([...prev, matched.id]));
        const el = document.getElementById(matched.id);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return FAQ_ITEMS.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (!q) return true;
      const haystack = [
        item.q[locale],
        item.a[locale],
        ...(item.steps?.[locale] ?? []),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [category, query, locale]);

  const toggleItem = (id: string) => {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const jumpToQuestion = (id: string) => {
    setCategory('all');
    setQuery('');
    setOpenIds((prev) => new Set([...prev, id]));
    requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  };

  const categories: Array<{ id: FaqCategory; label: string }> = [
    { id: 'all', label: t('faq.cat.all') },
    { id: 'troubleshooting', label: t('faq.cat.troubleshooting') },
    { id: 'setup', label: t('faq.cat.setup') },
    { id: 'metrics', label: t('faq.cat.metrics') },
    { id: 'privacy', label: t('faq.cat.privacy') },
  ];

  const allExpanded = filtered.length > 0 && filtered.every((item) => openIds.has(item.id));

  return (
    <div className="space-y-8">
      {/* Page Hero */}
      <section className="space-y-4">
        <div className="flex items-center gap-2.5 text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
          <Icon name="help" size={16} />
          <span>{t('faq.navLabel')}</span>
        </div>
        <h1 className="text-3xl sm:text-4xl font-bold tracking-[-0.03em] text-[var(--text)]">
          {t('faq.title')}
        </h1>
        <p className="text-base sm:text-lg text-[var(--text-2)] max-w-3xl leading-relaxed">
          {t('faq.subtitle')}
        </p>
      </section>

      {/* Highlighted Troubleshooting Quick Fixes */}
      <section id="troubleshooting" className="surface-card p-5 sm:p-6 space-y-4 scroll-mt-24">
        <div className="flex items-start gap-3">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] bg-[var(--watch-soft)] text-[var(--watch)]">
            <Icon name="alert" size={18} />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[var(--text)]">{t('faq.quickFixesTitle')}</h2>
            <p className="text-xs sm:text-sm text-[var(--text-2)] mt-0.5">{t('faq.quickFixesSubtitle')}</p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {QUICK_FIX_ITEMS.map((item) => (
            <button
              key={item.targetId}
              type="button"
              onClick={() => jumpToQuestion(item.targetId)}
              className="surface-inset p-4 text-left hover:border-[var(--accent)] transition-colors space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2 text-sm font-semibold text-[var(--text)]">
                <span>{item.title[locale]}</span>
                <Icon name="arrowRight" size={14} className="text-[var(--accent)] shrink-0" />
              </div>
              <p className="text-xs text-[var(--text-2)] leading-relaxed">{item.tip[locale]}</p>
            </button>
          ))}
        </div>
      </section>

      {/* Search & Category Controls */}
      <div className="space-y-4">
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
              placeholder={t('faq.searchPlaceholder')}
              aria-label={t('faq.searchPlaceholder')}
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
                  setOpenIds(new Set(filtered.map((i) => i.id)));
                }
              }}
            >
              {allExpanded ? t('faq.collapseAll') : t('faq.expandAll')}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-1" role="tablist">
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              role="tab"
              aria-selected={category === cat.id}
              onClick={() => setCategory(cat.id)}
              className={`px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-[6px] whitespace-nowrap transition-colors ${
                category === cat.id
                  ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs'
                  : 'text-[var(--text-2)] hover:text-[var(--text)]'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>
      </div>

      {/* Accordion FAQ List */}
      {filtered.length === 0 ? (
        <div className="surface-card p-6 text-sm text-[var(--text-2)] text-center">
          {t('faq.empty')}
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((item) => {
            const expanded = openIds.has(item.id);
            const steps = item.steps?.[locale];
            return (
              <article
                key={item.id}
                id={item.id}
                className="surface-card overflow-hidden scroll-mt-24 transition-colors"
              >
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={`faq-panel-${item.id}`}
                  onClick={() => toggleItem(item.id)}
                  className="w-full flex items-center justify-between gap-4 p-5 text-left hover:bg-[var(--surface-2)] transition-colors"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--accent)]">
                      {t(`faq.cat.${item.category}` as const)}
                    </div>
                    <h3 className="text-sm sm:text-base font-semibold text-[var(--text)] leading-snug">
                      {item.q[locale]}
                    </h3>
                  </div>
                  <span
                    className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-2)] transition-transform duration-150 ${
                      expanded ? 'rotate-180 text-[var(--accent)]' : ''
                    }`}
                  >
                    <Icon name="chevronDown" size={16} />
                  </span>
                </button>

                {expanded && (
                  <div
                    id={`faq-panel-${item.id}`}
                    className="px-5 pb-5 pt-3 border-t border-[var(--border)] space-y-3 text-sm text-[var(--text-2)] leading-relaxed"
                  >
                    <p>{item.a[locale]}</p>
                    {steps && steps.length > 0 && (
                      <ol className="space-y-2 pt-1">
                        {steps.map((stepText, idx) => (
                          <li key={idx} className="flex items-start gap-2.5">
                            <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] border border-[var(--border)] text-[11px] font-bold mono text-[var(--text)]">
                              {idx + 1}
                            </span>
                            <span>{stepText}</span>
                          </li>
                        ))}
                      </ol>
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
          <div className="text-base font-semibold text-[var(--text)]">{t('how.cta.scan')}</div>
          <p className="text-xs sm:text-sm text-[var(--text-2)]">{t('hero.lead')}</p>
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
