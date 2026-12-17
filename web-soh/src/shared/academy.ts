/**
 * Expandable EV High-Voltage (HV) Academy Knowledge Base.
 *
 * HOW TO EXPAND:
 * To publish a new article, simply append a new `AcademyArticle` entry to
 * `ACADEMY_ARTICLES` below with a unique `id` slug, sequential `index` (`09`, `10`, ...),
 * `category`, and bilingual `en` / `ro` blocks. The table of contents index,
 * category tabs, keyword search, deep-link hashes, and SEO text automatically include it.
 */
import type { Locale } from './report.js';

export type AcademyCategory = 'all' | 'architecture' | 'diagnostics' | 'charging' | 'troubleshooting';

export interface AcademyMetricRef {
  label: Record<Locale, string>;
  value: string;
  note?: Record<Locale, string>;
}

export interface AcademySection {
  heading: Record<Locale, string>;
  paragraphs: Record<Locale, string[]>;
  metrics?: AcademyMetricRef[];
}

export interface AcademyChecklist {
  title: Record<Locale, string>;
  items: Record<Locale, string[]>;
}

export interface AcademyArticle {
  id: string;
  index: string;
  category: Exclude<AcademyCategory, 'all'>;
  readMinutes: number;
  level: Record<Locale, string>;
  title: Record<Locale, string>;
  summary: Record<Locale, string>;
  keyTakeaways: Record<Locale, string[]>;
  sections: AcademySection[];
  checklist?: AcademyChecklist;
  relatedArticleIds?: string[];
  relatedFaqId?: string;
}

export const ACADEMY_CATEGORY_LABELS: Record<AcademyCategory, Record<Locale, string>> = {
  all: { en: 'All guides', ro: 'Toate ghidurile' },
  architecture: { en: 'HV Architecture & BMS', ro: 'Arhitectură HV & BMS' },
  diagnostics: { en: 'Cells & Thermal Telemetry', ro: 'Celule & Management Termic' },
  charging: { en: 'Charging & Isolation Safety', ro: 'Încărcare & Siguranță Izolație' },
  troubleshooting: { en: 'HV Troubleshooting', ro: 'Depanare Probleme HV' },
};

export const ACADEMY_ARTICLES: AcademyArticle[] = [
  {
    id: 'hv-pack-architecture',
    index: '01',
    category: 'architecture',
    readMinutes: 5,
    level: { en: 'Foundation', ro: 'Bază' },
    title: {
      en: 'High-Voltage Pack Architecture: 400V vs 800V, Contactors, Pre-Charge & HVIL',
      ro: 'Arhitectura bateriei HV: 400V vs 800V, contactoare, pre-încărcare și HVIL',
    },
    summary: {
      en: 'How modules, series/parallel cell strings, main contactors, pre-charge resistors, pyrofuses, and the high-voltage interlock loop safely deliver hundreds of amps to the inverter.',
      ro: 'Cum modulele, celulele în serie/paralel, contactoarele principale, rezistența de pre-încărcare, siguranța pirotehnică și bucla HVIL alimentează invertorul în siguranță.',
    },
    keyTakeaways: {
      en: [
        '400V EV packs typically wire 96–108 lithium cells in series; 800V platforms double that (~180–216 cells) to cut charging current in half for the same kW.',
        'The pre-charge contactor & resistor gently charge the inverter’s DC-link capacitors before the main positive contactor closes, preventing contact welding.',
        'The HVIL (High-Voltage Interlock Loop) is a low-voltage 12V sense wire looping through every orange HV connector; any unplugged connector immediately locks out the HV pack.',
      ],
      ro: [
        'Pachetele EV de 400V leagă de obicei 96–108 celule în serie; platformele de 800V dublează numărul (~180–216 celule) pentru a înjumătăți curentul la aceeași putere kW.',
        'Contactorul și rezistența de pre-încărcare încarcă treptat condensatorii invertorului înaintea cuplării contactorului principal, prevenind sudarea contactelor.',
        'HVIL (High-Voltage Interlock Loop) este o buclă de joasă tensiune prin fiecare mufă portocalie HV; orice mufă slăbită oprește instantaneu sistemul.',
      ],
    },
    sections: [
      {
        heading: {
          en: '1. Series vs. parallel pack topology (s/p notation)',
          ro: '1. Topologia serie vs. paralel (notația s/p)',
        },
        paragraphs: {
          en: [
            'Individual NMC/NCA pouch or cylindrical cells operate between roughly 3.0 V (empty) and 4.2 V (full), while LFP cells sit around 2.5–3.65 V. Connecting cells in series (e.g., 96s) adds voltage up to ~350–400 V (or ~700–800 V on E-GMP/Taycan platforms). Connecting cells in parallel (e.g., 2p or 3p) multiplies amp-hour capacity and current capability.',
            'During an Sohastic EV read, each reported cell bar represents one series group (brick). A healthy 96s pack reports 96 synchronized voltages whose sum equals the measured Pack Voltage.',
          ],
          ro: [
            'Celulele individuale NMC/NCA funcționează între aproximativ 3,0 V (descărcat) și 4,2 V (plin), iar celulele LFP între 2,5 și 3,65 V. Legarea în serie (ex. 96s) însumează tensiunea până la ~350–400 V (sau ~700–800 V pe platformele E-GMP/800V). Legarea în paralel (2p, 3p) multiplică capacitatea în Ah și curentul suportat.',
            'În timpul scanării cu Sohastic EV, fiecare bară de celulă reprezintă un grup serie. Într-un pachet de 96s, suma celor 96 de tensiuni individuale este egală cu tensiunea totală a pachetului.',
          ],
        },
        metrics: [
          {
            label: { en: 'Nominal 400V pack', ro: 'Pachet nominal 400V' },
            value: '320 – 450 V DC',
            note: { en: 'Typically 96s–108s NMC/LFP', ro: 'De regulă 96s–108s NMC/LFP' },
          },
          {
            label: { en: 'Nominal 800V pack', ro: 'Pachet nominal 800V' },
            value: '600 – 900 V DC',
            note: { en: 'Halves DC fast-charge heat', ro: 'Înjumătățește curentul DC' },
          },
          {
            label: { en: 'NMC / NCA cell range', ro: 'Plajă celulă NMC / NCA' },
            value: '3.00 – 4.20 V',
            note: { en: 'Nominal ~3.65 V', ro: 'Nominal ~3,65 V' },
          },
          {
            label: { en: 'LFP cell range', ro: 'Plajă celulă LFP' },
            value: '2.50 – 3.65 V',
            note: { en: 'Very flat mid-curve', ro: 'Curbă foarte plată la mijloc' },
          },
        ],
      },
      {
        heading: {
          en: '2. Contactors, pre-charge sequence & pyrofuse',
          ro: '2. Contactoare, secvența de pre-încărcare și siguranța pirotehnică',
        },
        paragraphs: {
          en: [
            'When the EV is parked and asleep, the HV battery terminals outside the pack are completely dead (0 V) because high-power electromechanical contactors disconnect both Positive (+) and Negative (−) rails. Even the 12V coil supply that holds those contactors closed comes from the 12V auxiliary battery.',
            'When you press Start / READY: (1) BMS verifies isolation resistance and HVIL continuity, (2) Negative contactor closes, (3) Pre-charge contactor closes through a power resistor for ~200–500 ms until inverter bus voltage reaches >90% of pack voltage, (4) Main Positive contactor closes and pre-charge opens. In severe collisions, a pyrotechnic fuse irreversibly severs the main bus in under 2 ms.',
          ],
          ro: [
            'Când mașina este parcată și oprită, bornele exterioare ale bateriei HV au 0 V deoarece contactoarele electromecanice decuplează ambele linii: Pozitiv (+) și Negativ (−). Chiar și alimentarea bobinelor lor provine de la bateria auxiliară de 12V.',
            'La apăsarea butonului READY: (1) BMS verifică rezistența de izolație și continuitatea buclei HVIL, (2) se închide contactorul Negativ, (3) contactorul de pre-încărcare trece curentul printr-o rezistență timp de 200–500 ms până când tensiunea pe invertor depășește 90% din cea a bateriei, (4) se cuplează contactorul Pozitiv principal. În caz de accident grav, siguranța pirotehnică întrerupe definitiv circuitul în sub 2 ms.',
          ],
        },
      },
    ],
    relatedArticleIds: ['bms-soh-soc-buffers', 'hv-isolation-safety', 'troubleshooting-dtcs-no-ready-12v'],
  },
  {
    id: 'bms-soh-soc-buffers',
    index: '02',
    category: 'architecture',
    readMinutes: 5,
    level: { en: 'Foundation', ro: 'Bază' },
    title: {
      en: 'How the BMS Works: SOH %, Display SoC vs BMS SoC & Usable Energy Buffers',
      ro: 'Cum funcționează BMS-ul: SOH %, SoC afișat vs. SoC BMS și rezervele ascunse',
    },
    summary: {
      en: 'Why dashboard percentage never reaches true 0% or 100% cell limits, how Sohastic EV calculates State of Health (SOH), and why SOH can jump slightly after calibration.',
      ro: 'De ce procentul din bord nu atinge limitele fizice reale 0% sau 100%, cum calculează Sohastic EV starea de sănătate (SOH) și de ce SOH poate varia ușor după recalibrare.',
    },
    keyTakeaways: {
      en: [
        'Manufacturers hide upper and lower safety buffers (typically 4–10% of gross kWh) so 100% on the dashboard actually sits safely below cell overvoltage.',
        'Display SoC is smoothed for the driver, while BMS SoC reflects raw internal charge state.',
        'SOH is read straight from the BMS when broadcast, or computed as Usable Full Pack kWh ÷ Original Reference kWh.',
      ],
      ro: [
        'Producătorii păstrează rezerve (buffers) sus și jos (4–10% din capacitatea brută), astfel încât 100% în bord este sub pragul critic de supratensiune.',
        'SoC-ul afișat este netezit pentru șofer, în timp ce SoC-ul BMS arată starea reală internă a celulelor.',
        'SOH este preluat direct din BMS când mașina îl publică sau calculat ca Energie Utilizabilă ÷ Capacitate Originală.',
      ],
    },
    sections: [
      {
        heading: {
          en: '1. Gross capacity vs. Net usable capacity & buffers',
          ro: '1. Capacitate brută vs. capacitate netă utilizabilă și buffere',
        },
        paragraphs: {
          en: [
            'Every EV battery has a gross (nominal factory) energy and a net usable energy. For example, a 64 kWh usable pack may physically contain ~67.5 kWh of cells. Keeping cells out of the very top (>4.18 V) and bottom (<2.8 V) regions dramatically slows chemical ageing.',
            'Some automakers slowly release part of the top/bottom buffer in the first 1–2 years to compensate for early SEI-layer ageing, which is why certain cars read 99–100% SOH even after 30,000 km before later following a linear decline.',
          ],
          ro: [
            'Fiecare baterie EV are o capacitate brută și una netă utilizabilă. De exemplu, un pachet cu 64 kWh utilizabili are fizic ~67,5 kWh de celule. Protejarea celulelor față de extremele de încărcare/descărcare încetinește semnificativ degradarea chimică.',
            'Unele mărci eliberează treptat o mică parte din buffer în primii ani pentru a compensa îmbătrânirea inițială, motiv pentru care anumite mașini afișează 99–100% SOH chiar și la 30.000 km.',
          ],
        },
      },
      {
        heading: {
          en: '2. How the BMS estimates SOH & why recalibration shifts it',
          ro: '2. Cum estimează BMS-ul SOH și de ce se schimbă după recalibrare',
        },
        paragraphs: {
          en: [
            'The BMS cannot measure amp-hours cleanly unless it tracks integrated current (Coulomb counting) across a wide voltage swing paired with resting open-circuit voltage (OCV) measurements. On LFP batteries especially, flat mid-pack voltage curves cause SoC/SOH drift if the car only cycles between 30% and 80% for months.',
            'A full slow AC charge to 100% plus allowing cell balancing to finish resets the BMS anchor point — often correcting an artificially low SOH or uneven usable kWh reading by 1–3%.',
          ],
          ro: [
            'BMS-ul nu poate măsura precis capacitatea fără să integreze curentul (numărare Coulomb) pe o plajă largă, corelată cu tensiuni în repaus (OCV). Mai ales la bateriile LFP, curba plată de tensiune face ca estimarea să deriveze dacă mașina este încărcată luni la rând doar între 30% și 80%.',
            'O încărcare completă lentă pe AC până la 100%, urmată de echilibrare, resetează punctul de referință al BMS — corectând adesea un SOH subestimat cu 1–3%.',
          ],
        },
      },
    ],
    relatedArticleIds: ['cell-balance-voltage-delta', 'troubleshooting-low-soh-imbalance'],
  },
  {
    id: 'cell-balance-voltage-delta',
    index: '03',
    category: 'diagnostics',
    readMinutes: 5,
    level: { en: 'Diagnostic', ro: 'Diagnoză' },
    title: {
      en: 'Cell Voltage Balance, mV Spread & Identifying Weak Cells',
      ro: 'Echilibrul tensiunilor pe celule (mV) și identificarea unei celule slabe',
    },
    summary: {
      en: 'How to read Sohastic EV’s cell voltage bar chart, healthy vs. warning mV thresholds, resting vs. load sag behavior, and why Hyundai/Kia read in 20 mV steps.',
      ro: 'Cum citești graficul de celule din Sohastic EV, pragurile normale vs. problematice în mV, căderea de tensiune în sarcină și pasul de 20 mV la Hyundai/Kia.',
    },
    keyTakeaways: {
      en: [
        'Healthy resting packs sit at 0–30 mV spread between highest and lowest cells.',
        'At low State of Charge (<15%) or under heavy acceleration/DC charging, weak cells diverge noticeably more than at 60% SoC at rest.',
        'Hyundai/Kia BMS hardware reports individual cell voltages in discrete 20 mV (0.02 V) steps, so 0 mV or 20 mV delta is completely normal.',
      ],
      ro: [
        'Un pachet sănătos în repaus are o diferență de 0–30 mV între cea mai mare și cea mai mică celulă.',
        'La SoC scăzut (<15%) sau în sarcină mare, celulele slabe se abat mult mai vizibil decât la 60% în repaus.',
        'BMS-ul Hyundai/Kia măsoară celulele în trepte de 20 mV (0,02 V), deci o diferență de 0 mV sau 20 mV este perfect normală.',
      ],
    },
    sections: [
      {
        heading: {
          en: '1. Interpreting cell voltage spread (Delta mV)',
          ro: '1. Interpretarea diferenței între celule (Delta mV)',
        },
        paragraphs: {
          en: [
            'Because cells in a series string act like links in a chain, the entire pack stops discharging as soon as the single weakest cell hits the lower voltage cutoff — and stops charging when the highest cell hits the upper cutoff. That is why cell balance is just as important as total SOH %.',
            'Always evaluate Delta mV together with SoC and active load. A 40 mV spread during 120 kW DC fast charging can be completely normal internal-resistance drop, whereas >60 mV sitting idle at 50% SoC signals passive balancing hasn’t kept up or a cell has elevated self-discharge.',
          ],
          ro: [
            'Deoarece celulele legate în serie funcționează ca verigile unui lanț, întregul pachet oprește descărcarea când prima celulă atinge pragul minim — și oprește încărcarea când cea mai sus ajunge la maxim. De aceea echilibrul celulelor este la fel de important ca SOH %.',
            'Evaluează întotdeauna Delta mV împreună cu nivelul SoC și curentul instantaneu. 40 mV în timpul încărcării rapide la 120 kW pot fi normali, pe când >60 mV în repaus la 50% SoC indică un dezechilibru real sau o celulă cu autodescărcare crescută.',
          ],
        },
        metrics: [
          {
            label: { en: 'Healthy resting spread', ro: 'Diferență normală în repaus' },
            value: '0 – 30 mV',
            note: { en: 'Ideal pack equilibrium', ro: 'Echilibru optim' },
          },
          {
            label: { en: 'Watch / rebalance needed', ro: 'Atenție / necesită echilibrare' },
            value: '35 – 70 mV',
            note: { en: 'Run 100% AC balance cycle', ro: 'Efectuează o încărcare AC 100%' },
          },
          {
            label: { en: 'Likely weak / failing cell', ro: 'Celulă probabil slăbită' },
            value: '> 80 – 100 mV',
            note: { en: 'Especially if repeatable at rest', ro: 'Mai ales dacă persistă în repaus' },
          },
          {
            label: { en: 'Hyundai / Kia step size', ro: 'Rezoluție Hyundai / Kia' },
            value: '20 mV steps',
            note: { en: 'Hardware ADC quantization', ro: 'Cuantizare normală BMS' },
          },
        ],
      },
      {
        heading: {
          en: '2. Passive balancing vs. genuine cell fault',
          ro: '2. Echilibrarea pasivă vs. defect real de celulă',
        },
        paragraphs: {
          en: [
            'Almost all production EVs use passive bleed resistors (~50–150 mA per cell) that bleed off tiny amounts of excess energy from higher-voltage cells near the top of an AC charge. If a car rarely charges to 100%, small capacity tolerances slowly drift cells apart — causing the BMS to underestimate usable kWh.',
            'By contrast, a truly failing cell shows both low resting voltage AND drops precipitously under discharge current (high internal resistance / low Hx %), or loses voltage overnight while parked.',
          ],
          ro: [
            'Aproape toate EV-urile folosesc echilibrare pasivă cu rezistențe mici (~50–150 mA), activă spre finalul încărcării AC aproape de 100%. Dacă mașina este încărcată rar la 100%, toleranțele mici acumulate pot crea un decalaj de câteva zeci de mV.',
            'În schimb, o celulă cu defect real scade brusc în sarcină (rezistență internă crescută / Hx % mic) sau își pierde tensiunea peste noapte în staționare.',
          ],
        },
      },
    ],
    relatedArticleIds: ['bms-soh-soc-buffers', 'troubleshooting-low-soh-imbalance'],
    relatedFaqId: 'cell-delta-20mv',
  },
  {
    id: 'thermal-management-cooling',
    index: '04',
    category: 'diagnostics',
    readMinutes: 4,
    level: { en: 'Diagnostic', ro: 'Diagnoză' },
    title: {
      en: 'HV Thermal Management, Module Temperature Spread & Cold-Soak Effects',
      ro: 'Managementul termic HV, diferența între module și efectul frigului',
    },
    summary: {
      en: 'Why EVs circulate dielectric coolant through battery baseplates, normal module temperature spreads (°C), faulty NTC sensors, and winter reversible capacity dips.',
      ro: 'Cum funcționează circuitul de răcire/încălzire al bateriei, diferențele normale de temperatură între module (°C), senzorii NTC și scăderea temporară pe timp de iarnă.',
    },
    keyTakeaways: {
      en: [
        'Healthy module temperature spread across the pack is under 4–5 °C; spreads >8–10 °C point to air pockets in coolant, clogged chiller valves, or an NTC thermistor fault.',
        'Below 5 °C cell temperature, internal lithium-ion resistance rises sharply, restricting regen braking and DC charging speed.',
        'Coolant leaks inside the HV pack case are a top trigger for sudden HV isolation faults.',
      ],
      ro: [
        'Diferența normală între module este sub 4–5 °C; peste 8–10 °C indică bule de aer în circuit, electrovalvă blocată sau senzor NTC defect.',
        'Sub 5 °C, rezistența internă a celulelor crește puternic, limitând regenerarea și puterea de încărcare rapidă DC.',
        'Scurgerile de antigel în interiorul carcasei bateriei sunt una dintre principalele cauze ale erorilor de izolație HV.',
      ],
    },
    sections: [
      {
        heading: {
          en: '1. Optimal temperature window & delta limits',
          ro: '1. Fereastra optimă de temperatură și diferența între module',
        },
        paragraphs: {
          en: [
            'Lithium-ion chemistry ages fastest when stored hot (>40 °C at high SoC) and loses temporary power when cold (<5 °C). Modern thermal loops link a coolant pump, radiator, AC refrigerant chiller, and PTC heater or heat pump to keep modules close to 15–35 °C.',
            'Check Sohastic EV’s "Module temperatures" section after a drive or fast charge: uniform temperatures within 2–4 °C confirm healthy coolant flow across every module.',
          ],
          ro: [
            'Chimia Li-Ion îmbătrânește cel mai repede când stă caldă (>40 °C la SoC ridicat) și pierde putere temporar la rece (<5 °C). Buclele moderne combină pompa de antigel, schimbătorul AC (chiller) și încălzitorul PTC/pompa de căldură pentru a menține celulele între 15 și 35 °C.',
            'Verifică secțiunea „Temperaturi” din Sohastic EV: valori apropiate în 2–4 °C confirmă o circulație uniformă a lichidului de răcire.',
          ],
        },
        metrics: [
          {
            label: { en: 'Ideal operating window', ro: 'Temperatură optimă de lucru' },
            value: '18 – 35 °C',
            note: { en: 'Full power & fast DC curve', ro: 'Putere maximă & DC rapid' },
          },
          {
            label: { en: 'Normal module spread', ro: 'Diferență normală module' },
            value: '0 – 4 °C',
            note: { en: 'Even coolant flow', ro: 'Flux uniform de răcire' },
          },
          {
            label: { en: 'Thermal spread warning', ro: 'Avertizare diferență termică' },
            value: '> 8 °C',
            note: { en: 'Check pump, valve, or NTC', ro: 'Verifică pompă, valvă sau NTC' },
          },
        ],
      },
      {
        heading: {
          en: '2. Why winter range drops without battery degradation',
          ro: '2. De ce scade autonomia iarna fără degradare reală',
        },
        paragraphs: {
          en: [
            'Cold electrolyte slows lithium-ion diffusion, increasing internal resistance and voltage sag under acceleration. The BMS responds by temporarily masking part of the energy remaining until the pack warms up — this is completely reversible and does not reduce permanent SOH %.',
          ],
          ro: [
            'Electrolitul rece încetinește mobilitatea ionilor de litiu, crescând căderea de tensiune în sarcină. BMS-ul ascunde temporar o parte din energia disponibilă până când pachetul se încălzește — acest efect este complet reversibil și nu înseamnă degradare permanentă SOH.',
          ],
        },
      },
    ],
    relatedArticleIds: ['ac-dc-charging-degradation', 'hv-isolation-safety'],
  },
  {
    id: 'ac-dc-charging-degradation',
    index: '05',
    category: 'charging',
    readMinutes: 5,
    level: { en: 'Intermediate', ro: 'Intermediar' },
    title: {
      en: 'AC vs DC Fast Charging, On-Board Chargers (OBC) & Ageing Factors',
      ro: 'Încărcare AC vs. DC rapidă, On-Board Charger (OBC) și factorii de uzură',
    },
    summary: {
      en: 'The electrical path difference between AC Type-2 and DC CCS charging, why high C-rate DC charging stresses cold packs, and how to read cumulative energy counters.',
      ro: 'Diferența de traseu electric între AC Type-2 și DC CCS, de ce încărcarea rapidă la rece accelerează uzura și cum citești contoarele de energie kWh.',
    },
    keyTakeaways: {
      en: [
        'During AC charging, the car’s On-Board Charger (OBC) converts grid AC to HV DC (3.7–22 kW); during DC fast charging, the station bypasses the OBC via dedicated DC contactors.',
        'Using equivalent full cycles (Total Charged kWh ÷ Pack kWh) and DC charging % in Sohastic EV reveals how hard a used EV was driven or fleet-charged.',
        'Repeatedly fast-charging while cold or sitting at 100% in summer heat causes more ageing than odometer kilometers alone.',
      ],
      ro: [
        'La AC, încărcătorul intern OBC convertește curentul alternativ în DC (3,7–22 kW); la DC rapid, stația ocolește OBC-ul prin contactoarele directe DC.',
        'Ciclurile echivalente (Total kWh încărcați ÷ Capacitate pachet) și ponderea DC din Sohastic EV arată cât de intens a fost exploatată bateria unui EV second-hand.',
        'Încărcările rapide dese pe baterie rece sau staționarea la 100% în căldură degradează mai mult decât kilometrajul în sine.',
      ],
    },
    sections: [
      {
        heading: {
          en: '1. AC OBC path vs. Direct DC path',
          ro: '1. Traseul AC prin OBC vs. traseul direct DC',
        },
        paragraphs: {
          en: [
            'If an EV charges fine on DC fast chargers (CCS/CHAdeMO) but fails on AC wallboxes, the high-voltage pack itself is almost always healthy — the fault lies in the On-Board Charger (OBC), ICCU, or AC charge port lock/pilot resistor (CP/PP). Conversely, DC-only failures often involve DC contactor feedback, CCS communication (PLC), or isolation checks under high charger voltage.',
          ],
          ro: [
            'Dacă un EV se încarcă normal la stații DC rapide (CCS), dar nu încarcă AC acasă, bateria HV este aproape sigur bună — defectul este în On-Board Charger (OBC), ICCU sau senzorul/actuatorul prizei Type-2. Invers, erorile exclusiv pe DC țin de contactoarele DC, comunicarea CCS sau izolarea circuitului.',
          ],
        },
      },
      {
        heading: {
          en: '2. Reading cycle life & DC share in Sohastic EV',
          ro: '2. Interpretarea ciclurilor și a ponderii DC în Sohastic EV',
        },
        paragraphs: {
          en: [
            'Divide Cumulative Charged kWh by original pack kWh to get equivalent full cycles. Modern EV packs typically retain >80–85% SOH beyond 800–1,500 cycles. Occasional DC fast charging on road trips is completely fine when preconditioned; keeping DC share below ~35–40% preserves peak pack longevity.',
          ],
          ro: [
            'Împărțind energia totală încărcată (kWh) la capacitatea originală obții ciclurile complete echivalente. Bateriile moderne își păstrează de regulă >80–85% SOH peste 800–1.500 de cicluri. Încărcarea rapidă DC ocazională la drum lung este sigură când bateria este preîncălzită; o pondere DC sub ~35–40% protejează durata de viață.',
          ],
        },
      },
    ],
    relatedArticleIds: ['hv-pack-architecture', 'hv-isolation-safety', 'troubleshooting-dtcs-no-ready-12v'],
  },
  {
    id: 'hv-isolation-safety',
    index: '06',
    category: 'charging',
    readMinutes: 5,
    level: { en: 'Diagnostic', ro: 'Diagnoză' },
    title: {
      en: 'High-Voltage Isolation Resistance & Ground Fault Diagnostics',
      ro: 'Rezistența de izolație HV și diagnosticarea defectelor la masă',
    },
    summary: {
      en: 'Why the HV bus must float cleanly from chassis ground, what kΩ thresholds trigger dashboard warnings or BMS lockouts, and the most common leaking HV components.',
      ro: 'De ce sistemul HV trebuie izolat complet față de caroserie, ce praguri în kΩ declanșează avertizări sau blocare și care sunt componentele cu probleme frecvente.',
    },
    keyTakeaways: {
      en: [
        'Neither HV+ nor HV− touches the car chassis; both float above chassis ground by megaohms of insulation resistance.',
        'ECE R100 requires ≥500 Ω per Volt (~200 kΩ minimum on 400V, ~400 kΩ on 800V), though healthy packs normally measure >1,000–5,000+ kΩ.',
        'Most isolation faults stem from PTC cabin heaters, HV A/C compressors, orange cable chaffing, or internal battery coolant leaks.',
      ],
      ro: [
        'Nici polul HV+, nici HV− nu sunt legate la șasiu; ambele sunt izolate electric cu o rezistență de ordinul megaohmilor.',
        'Norma ECE R100 cere minimum 500 Ω per Volt (~200 kΩ la 400V, ~400 kΩ la 800V), iar un sistem sănătos măsoară uzual peste 1.000–5.000+ kΩ.',
        'Cele mai frecvente pierderi de izolație provin de la încălzitoarele PTC, compresorul AC HV, cabluri portocalii roase sau scurgeri de antigel în baterie.',
      ],
    },
    sections: [
      {
        heading: {
          en: '1. Understanding kΩ isolation readings in Sohastic EV',
          ro: '1. Interpretarea valorilor de izolație (kΩ) în Sohastic EV',
        },
        paragraphs: {
          en: [
            'The BMS periodically pulses a high-impedance sense circuit between both HV rails and chassis ground. If moisture, coolant, or cracked insulation creates a conductive bridge anywhere on the HV bus, isolation drops.',
            'Because the HV loop connects multiple accessories in parallel (pack, inverter/motor, DC-DC converter, OBC, PTC coolant/cabin heater, A/C compressor), a fault reported by the BMS might actually live in an external HV accessory rather than inside the battery cells!',
          ],
          ro: [
            'BMS-ul testează periodic izolația dintre ambele linii HV și caroserie. Dacă pătrunde umezeală, lichid de răcire sau o izolație este fisurată, rezistența scade.',
            'Deoarece toate componentele de înaltă tensiune sunt pe aceeași magistrală (baterie, invertor, convertor DC-DC, OBC, rezistență PTC, compresor AC), o eroare de izolație raportată de BMS poate veni din exteriorul bateriei!',
          ],
        },
        metrics: [
          {
            label: { en: 'Healthy HV bus', ro: 'Sistem HV sănătos' },
            value: '> 1,000 kΩ (1 MΩ+)',
            note: { en: 'Many OEMs cap display at 5,000+ kΩ', ro: 'Deseori plafonat la 5.000+ kΩ' },
          },
          {
            label: { en: 'Marginal / moisture watch', ro: 'Atenție / umezeală' },
            value: '250 – 800 kΩ',
            note: { en: 'Inspect HV accessories & seals', ro: 'Verifică mufe HV & etanșări' },
          },
          {
            label: { en: 'Critical safety lockout', ro: 'Blocaj critic de siguranță' },
            value: '< 100 – 200 kΩ',
            note: { en: 'Contactors locked; do not bypass', ro: 'Contactoare blocate; necesită service' },
          },
        ],
      },
    ],
    checklist: {
      title: { en: 'Safety note before any HV inspection', ro: 'Notă de siguranță înainte de verificări HV' },
      items: {
        en: [
          'Never touch, unplug, or probe orange high-voltage connectors without certified CAT III 1000V insulating gloves, HV shutdown verification (MSD pulled + 10 min capacitor discharge), and proper training.',
          'OBD-II diagnostics via Sohastic EV are 100% passive/low-voltage and read isolation values safely from the cabin without touching any HV components.',
        ],
        ro: [
          'Nu atinge și nu deconecta niciodată cabluri portocalii de înaltă tensiune fără mănuși izolante certificate (1000V), procedură de deconectare MSD + așteptare descărcare condensatori și pregătire de specialitate.',
          'Scanarea OBD-II prin Sohastic EV lucrează exclusiv pe magistrala sigură de joasă tensiune din habitaclu.',
        ],
      },
    },
    relatedArticleIds: ['hv-pack-architecture', 'troubleshooting-dtcs-no-ready-12v'],
  },
  {
    id: 'troubleshooting-low-soh-imbalance',
    index: '07',
    category: 'troubleshooting',
    readMinutes: 6,
    level: { en: 'Troubleshooting', ro: 'Depanare' },
    title: {
      en: 'Troubleshooting Low SOH, Sudden Range Drops & Cell Imbalance',
      ro: 'Depanare: SOH scăzut, scădere bruscă de autonomie și dezechilibru celule',
    },
    summary: {
      en: 'Step-by-step workflow to verify whether an alarming SOH % or high mV cell delta comes from BMS drift, wrong profile capacity, or a genuinely degraded battery module.',
      ro: 'Pași practici pentru a verifica dacă un SOH mic sau o diferență mare în mV provine din decalibrare BMS, capacitate selectată greșit sau un modul realmente slăbit.',
    },
    keyTakeaways: {
      en: [
        'First verify the car’s original pack kWh and ensure you did not scan mid-charge or immediately after a heavy DC session.',
        'If cell spread is 35–70 mV at rest and SOH looks low, perform a slow AC top-balance cycle before assuming hardware failure.',
        'A repeatable single cell dragging the pack down under both load and rest (>80–100 mV delta) confirms physical cell degradation or a high-resistance busbar.',
      ],
      ro: [
        'Verifică mai întâi capacitatea originală selectată (kWh) și asigură-te că scanarea nu a fost făcută în timpul încărcării.',
        'Dacă diferența între celule este 35–70 mV și SOH-ul pare mic, fă o echilibrare completă AC la 100% înainte de concluzii grave.',
        'O celulă care rămâne constant jos atât în repaus cât și în sarcină (>80–100 mV) confirmă degradare fizică sau contact imperfect pe modul.',
      ],
    },
    sections: [
      {
        heading: {
          en: '1. Rule out measurement & reporting artifacts first',
          ro: '1. Elimină mai întâi erorile de interpretare',
        },
        paragraphs: {
          en: [
            'Some models (like older VW e-Golf / Nissan Leaf / generic OBD) report current usable kWh without broadcasting original factory net size. If Sohastic EV says "Not enough data" or an implausible SOH, use the "Complete the report" box to pick your exact trim kWh.',
            'Also note cold-soak: scanning a 0 °C pack reduces live energy remaining compared to 20 °C, though direct BMS SOH counters are usually temperature-compensated.',
          ],
          ro: [
            'Unele modele raportează doar energia actuală utilizabilă (kWh), fără capacitatea originală din fabrică. Dacă apare „Date insuficiente”, selectează capacitatea corectă a variantei tale în cardul „Completează raportul”.',
            'De asemenea, la 0 °C energia imediat disponibilă pare mai mică din cauza rezistenței interne crescute.',
          ],
        },
      },
      {
        heading: {
          en: '2. When is battery warranty replacement justified?',
          ro: '2. Când se califică bateria pentru garanție sau reparație?',
        },
        paragraphs: {
          en: [
            'Most EV manufacturers guarantee ≥70% capacity retention for 8 years / 160,000 km. If SOH drops below ~72–75% within warranty, or if one module causes premature turtle-mode cutoffs at 15–20% SoC accompanied by DTCs, save your Sohastic EV PDF report + scan history trend before visiting an authorized service center.',
          ],
          ro: [
            'Majoritatea producătorilor garantează minim 70% capacitate timp de 8 ani sau 160.000 km. Dacă SOH scade sub ~72–75% în perioada de garanție sau o celulă slabă oprește mașina prematur la 15–20% SoC cu erori stocate, salvează raportul PDF Sohastic EV și istoricul scanărilor pentru prezentarea la service.',
          ],
        },
      },
    ],
    checklist: {
      title: { en: 'Diagnostic verification checklist', ro: 'Listă de verificare pas cu pas' },
      items: {
        en: [
          'Drive the EV safely down below 15% SoC (avoid deep 0% drain) and inspect cell delta under light acceleration — note the lowest cell number.',
          'Slow-charge on AC (not DC) continuously to 100% and keep plugged in 2–4 extra hours so passive BMS bleed resistors balance high cells.',
          'Wait 30 minutes unplugged in READY/Park at ~20 °C and run a second Sohastic EV scan to compare SOH % and Delta mV.',
          'If one cell remains >80 mV lower or shows elevated BMS cell deterioration % and fault codes (e.g. P0A80 / P1B7x), schedule a specialist pack/module inspection.',
        ],
        ro: [
          'Coboară în siguranță nivelul bateriei sub 15% SoC și notează numărul celulei cu tensiunea cea mai mică în sarcină ușoară.',
          'Încarcă lent pe AC continuu până la 100% și lasă mașina conectată încă 2–4 ore pentru echilibrarea pasivă completă.',
          'Deconectează încărcătorul, așteaptă 30 de minute la temperatură moderată și repetă scanarea Sohastic EV pentru a compara SOH % și Delta mV.',
          'Dacă aceeași celulă rămâne constant cu >80 mV mai jos sau apar coduri DTC (ex. P0A80 / P1B7x), programează o diagnoză de specialitate pe module.',
        ],
      },
    },
    relatedArticleIds: ['bms-soh-soc-buffers', 'cell-balance-voltage-delta'],
    relatedFaqId: 'unknown-soh-missing-data',
  },
  {
    id: 'troubleshooting-dtcs-no-ready-12v',
    index: '08',
    category: 'troubleshooting',
    readMinutes: 6,
    level: { en: 'Troubleshooting', ro: 'Depanare' },
    title: {
      en: 'Troubleshooting HV Lockouts, Fault Codes (DTCs), 12V Aux Failures & OBD Issues',
      ro: 'Depanare: Blocaj pornire READY, coduri DTC, baterie 12V și erori scanare OBD',
    },
    summary: {
      en: 'How a failing 12V battery mimics catastrophic HV failure, decoding common BMS fault codes, resolving contactor lockouts, and fixing OBD adapter communication drops.',
      ro: 'Cum o baterie de 12V slăbită poate imita o defecțiune majoră HV, interpretarea codurilor de eroare DTC și rezolvarea problemelor de comunicare OBD.',
    },
    keyTakeaways: {
      en: [
        'Every EV still depends on a 12V auxiliary battery to boot the BMS and pull HV contactors closed — if 12V rests below 11.8–12.0 V, the car refuses READY mode.',
        'Fault codes prefixed with P0Axx / P1Bxx / U01xx indicate hybrid/EV battery, isolation, contactor welding, or BMS CAN loss.',
        'Tesla Model 3/Y/S/X require a dedicated 16-pin CAN harness; cheap v2.1 ELM327 clones frequently fail multi-frame BMS cell queries.',
      ],
      ro: [
        'Fiecare mașină electrică depinde de bateria de 12V pentru a porni BMS-ul și contactoarele HV — sub 11,8–12,0 V, mașina poate refuza modul READY cu zeci de alarme false.',
        'Codurile P0Axx / P1Bxx / U01xx indică probleme pe sistemul HV, izolație, contactoare sau pierdere comunicație CAN cu BMS.',
        'Modelele Tesla necesită cablu adaptor CAN 16 pini; clonele ieftine ELM327 v2.1 pierd adesea răspunsurile multi-cadru de la celule.',
      ],
    },
    sections: [
      {
        heading: {
          en: '1. The #1 hidden culprit: weak 12V auxiliary battery',
          ro: '1. Principalul vinovat ascuns: bateria auxiliară de 12V',
        },
        paragraphs: {
          en: [
            'When an EV wakes up and shows sudden cascades of HV warnings, ABS/brake errors, or fails to enter READY mode, always check the "12 V battery" row in Sohastic EV or test with a multimeter first. Below ~11.8 V, low-voltage modules drop off the CAN bus mid-boot, causing BMS interlock timeouts even when the HV pack is 100% healthy.',
            'While the car is in READY mode, the DC-DC converter charges the 12V battery at ~13.5–14.8 V. If 12V voltage stays at 12.2 V even in READY mode, check the DC-DC converter fuse/output.',
          ],
          ro: [
            'Când un EV afișează brusc o cascadă de erori (sistem electric, frâne, imobilizator) și refuză să intre în READY, verifică întâi tensiunea bateriei de 12V. Sub ~11,8 V, calculatoarele pierd sincronizarea CAN și blochează închiderea contactoarelor HV chiar dacă bateria mare este impecabilă.',
            'În modul READY, convertorul DC-DC trebuie să ridice tensiunea pe 12V la ~13,5–14,8 V. Dacă rămâne sub 12,4 V în READY, verifică funcționarea convertorului DC-DC.',
          ],
        },
        metrics: [
          {
            label: { en: '12V healthy at rest', ro: '12V sănătoasă în repaus' },
            value: '12.4 – 12.8 V',
            note: { en: 'Car off / accessory', ro: 'Mașina oprită' },
          },
          {
            label: { en: '12V DC-DC charging (READY)', ro: '12V încărcată în READY' },
            value: '13.4 – 14.8 V',
            note: { en: 'Confirms healthy DC-DC', ro: 'Confirmă convertor DC-DC bun' },
          },
          {
            label: { en: '12V danger threshold', ro: 'Prag critic baterie 12V' },
            value: '< 11.9 V',
            note: { en: 'Triggers random CAN/HV DTCs', ro: 'Generează erori CAN/HV în lanț' },
          },
        ],
      },
      {
        heading: {
          en: '2. Decoding common EV HV fault families',
          ro: '2. Familii frecvente de coduri de eroare HV (DTC)',
        },
        paragraphs: {
          en: [
            '• P0AA6 / P0AA1 / P0AA4: Hybrid/EV Battery Voltage System Isolation Fault or Contactor Stuck Closed/Open — inspect HV accessories, coolant leaks, and contactor weld history.',
            '• P0A80 / P1B70–P1B96 / P0Bxx: Cell block weak, voltage sensor sense-wire open, or pack replacement warning — inspect Sohastic EV cell bar chart for outliers.',
            '• U0111 / U0100: Lost communication with Battery Energy Control Module (BMS) — verify 12V power, CAN termination, and adapter vehicle profile selection.',
          ],
          ro: [
            '• P0AA6 / P0AA1 / P0AA4: Defect de izolație HV sau contactor blocat închis/deschis — verifică accesoriile HV, posibile scurgeri și istoricul contactoarelor.',
            '• P0A80 / P1B70–P1B96 / P0Bxx: Bloc/celulă slabă sau fir de măsură întrerupt — verifică în Sohastic EV celula cu tensiunea ieșită din comun.',
            '• U0111 / U0100: Lipsă comunicare cu modulul BMS — verifică alimentarea 12V, magistrala CAN și profilul vehiculului selectat.',
          ],
        },
      },
    ],
    checklist: {
      title: { en: 'OBD communication & HV fault triage steps', ro: 'Pași rapizi pentru erori de scanare și coduri HV' },
      items: {
        en: [
          'Verify vehicle is fully in READY mode (green car icon), in Park, with all other phone OBD apps force-closed.',
          'Check 12V battery voltage (>12.3 V key-on / >13.4 V READY) before replacing expensive HV components.',
          'Save confirmed vs. pending DTC codes and export a full Sohastic EV PDF report before clearing codes, so technicians keep exact freeze-frame evidence.',
          'If Web Bluetooth drops mid-read or returns 2101 / NO DATA, switch to manual vehicle selection and use a genuine vLinker / OBDLink BLE or USB-C CAN-FD adapter.',
        ],
        ro: [
          'Asigură-te că vehiculul este în modul READY, în Park, și închide alte aplicații OBD de pe telefon.',
          'Măsoară bateria de 12V (>12,3 V în repaus / >13,4 V în READY) înainte de a schimba piese scumpe de înaltă tensiune.',
          'Salvează codurile DTC confirmate și descarcă raportul PDF din Sohastic EV înainte de ștergerea erorilor.',
          'Dacă conexiunea OBD cade sau returnează 2101 / NO DATA, alege manual modelul și folosește un adaptor original vLinker / OBDLink BLE sau USB-C CAN-FD.',
        ],
      },
    },
    relatedArticleIds: ['hv-isolation-safety', 'troubleshooting-low-soh-imbalance'],
    relatedFaqId: 'scan-stops-drops',
  },
];

export function findAcademyArticle(id: string): AcademyArticle | undefined {
  return ACADEMY_ARTICLES.find((article) => article.id === id);
}

export function filterAcademyArticles(
  category: AcademyCategory,
  query: string,
  locale: Locale,
): AcademyArticle[] {
  const q = query.trim().toLowerCase();
  return ACADEMY_ARTICLES.filter((article) => {
    if (category !== 'all' && article.category !== category) return false;
    if (!q) return true;
    const haystack = [
      article.index,
      article.title[locale],
      article.summary[locale],
      ...article.keyTakeaways[locale],
      ...article.sections.flatMap((s) => [s.heading[locale], ...s.paragraphs[locale]]),
      ...(article.checklist?.items[locale] ?? []),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}
