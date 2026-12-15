import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TrafficFilter, VisitLocationStat, VisitStats } from '../../server/store/visits';
import { usePreferences } from '../../client/app/preferences';
import { Card, Icon } from '../../client/components/ui';
import { countryName, fmtDuration, fmtNumber } from '../format';
import { useAdminT } from '../i18n';
import { VisitorList, type VisitorListScope } from './VisitorList';

/** Fallback country centroids when only country/timezone is resolved (no city coords). */
const COUNTRY_COORDS: Record<string, [number, number]> = {
  RO: [45.94, 24.97],
  MD: [47.41, 28.37],
  BG: [42.73, 25.49],
  HU: [47.16, 19.5],
  PL: [51.92, 19.15],
  CZ: [49.82, 15.47],
  SK: [48.67, 19.7],
  AT: [47.52, 14.55],
  DE: [51.17, 10.45],
  CH: [46.82, 8.23],
  NL: [52.13, 5.29],
  BE: [50.5, 4.47],
  LU: [49.82, 6.13],
  FR: [46.23, 2.21],
  GB: [55.38, -3.44],
  IE: [53.41, -8.24],
  ES: [40.46, -3.75],
  PT: [39.4, -8.22],
  IT: [41.87, 12.57],
  GR: [39.07, 21.82],
  TR: [38.96, 35.24],
  UA: [48.38, 31.17],
  RS: [44.02, 21.01],
  HR: [45.1, 15.2],
  SI: [46.15, 14.99],
  BA: [43.92, 17.68],
  ME: [42.71, 19.37],
  MK: [41.61, 21.75],
  AL: [41.15, 20.17],
  DK: [56.26, 9.5],
  SE: [60.13, 18.64],
  NO: [60.47, 8.47],
  FI: [61.92, 25.75],
  EE: [58.6, 25.01],
  LV: [56.88, 24.6],
  LT: [55.17, 23.88],
  BY: [53.71, 27.95],
  RU: [61.52, 105.32],
  IS: [64.96, -19.02],
  US: [37.09, -95.71],
  CA: [56.13, -106.35],
  MX: [23.63, -102.55],
  BR: [-14.24, -51.93],
  AR: [-38.42, -63.62],
  CL: [-35.68, -71.54],
  CO: [4.57, -74.3],
  PE: [-9.19, -75.02],
  AE: [23.42, 53.85],
  SA: [23.89, 45.08],
  IL: [31.05, 34.85],
  JO: [30.59, 36.24],
  QA: [25.35, 51.18],
  IN: [20.59, 78.96],
  JP: [36.2, 138.25],
  KR: [35.91, 127.77],
  CN: [35.86, 104.2],
  HK: [22.32, 114.17],
  TW: [23.7, 120.96],
  SG: [1.35, 103.82],
  TH: [15.87, 100.99],
  ID: [-0.79, 113.92],
  PH: [12.88, 121.77],
  MY: [4.21, 101.98],
  VN: [14.06, 108.28],
  AU: [-25.27, 133.78],
  NZ: [-40.9, 174.89],
  ZA: [-30.56, 22.94],
  EG: [26.82, 30.8],
  MA: [31.79, -7.09],
  NG: [9.08, 8.68],
  KE: [-0.02, 37.91],
};


function locationKey(loc: Pick<VisitLocationStat, 'country' | 'region' | 'city'>): string {
  return `${loc.country}|${loc.region ?? ''}|${loc.city ?? ''}`;
}

interface MappableLocation extends VisitLocationStat {
  key: string;
  mapLat: number;
  mapLon: number;
  isCityPrecision: boolean;
}

const SOURCE_BADGE: Record<string, string> = {
  search: 'bg-[var(--good-soft)] text-[var(--good)] border-[color-mix(in_srgb,var(--good)_30%,transparent)]',
  ai: 'bg-[var(--accent-soft)] text-[var(--accent)] border-[color-mix(in_srgb,var(--accent)_30%,transparent)]',
  social: 'bg-[var(--info-soft,var(--surface-2))] text-[var(--info)] border-[var(--border)]',
  paid: 'bg-[var(--watch-soft)] text-[var(--watch)] border-[color-mix(in_srgb,var(--watch)_30%,transparent)]',
  referral: 'bg-[var(--surface-2)] text-[var(--text-2)] border-[var(--border)]',
  direct: 'bg-[var(--surface-2)] text-[var(--text-3)] border-[var(--border)]',
  bot: 'bg-[var(--bad-soft,var(--watch-soft))] text-[var(--watch)] border-[color-mix(in_srgb,var(--watch)_30%,transparent)]',
};

export function VisitorInsights({
  visits,
  traffic = 'all',
  onTrafficChange,
  mapApiKey,
  mapTileUrl,
  days = 30,
}: {
  visits: VisitStats;
  traffic?: TrafficFilter;
  onTrafficChange?: (next: TrafficFilter) => void;
  mapApiKey?: string;
  mapTileUrl?: string;
  /** The dashboard period, used when the visitor list opens for the whole period. */
  days?: number;
}) {
  const t = useAdminT();
  const { locale, theme } = usePreferences();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [listScope, setListScope] = useState<VisitorListScope | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const refTileLayerRef = useRef<L.TileLayer | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);

  const peakVisitors = Math.max(1, ...visits.perDay.map((d) => d.visitors));
  const chartWidth = 760;
  const chartHeight = 148;
  const slot = chartWidth / Math.max(1, visits.perDay.length);
  const bar = Math.max(2, Math.min(14, slot * 0.65));
  const yOf = (v: number) => chartHeight - (v / peakVisitors) * (chartHeight - 12);

  // Backward-safe list: fall back to country entries if locations array is absent in older cached payloads
  const rawLocations = useMemo<VisitLocationStat[]>(() => {
    if (Array.isArray(visits.locations) && visits.locations.length > 0) return visits.locations;
    return visits.countries.map((c) => ({
      country: c.country,
      region: null,
      city: null,
      lat: null,
      lon: null,
      visitors: c.visitors,
      scanned: c.scanned,
      reported: c.reported,
      avgDurationSec: c.avgDurationSec,
      sharePct: c.sharePct,
    }));
  }, [visits.locations, visits.countries]);

  const mappableLocations = useMemo<MappableLocation[]>(() => {
    const list: MappableLocation[] = [];
    for (const loc of rawLocations) {
      const hasExact = loc.lat !== null && loc.lon !== null && Number.isFinite(loc.lat) && Number.isFinite(loc.lon);
      const fallback = loc.country !== 'UN' ? COUNTRY_COORDS[loc.country] : undefined;
      if (!hasExact && !fallback) continue;
      list.push({
        ...loc,
        key: locationKey(loc),
        mapLat: hasExact ? loc.lat! : fallback![0],
        mapLon: hasExact ? loc.lon! : fallback![1],
        isCityPrecision: hasExact && Boolean(loc.city),
      });
    }
    return list;
  }, [rawLocations]);

  const maxLocVisitors = Math.max(1, ...mappableLocations.map((l) => l.visitors));
  const activeLocation =
    mappableLocations.find((l) => l.key === selectedKey) ??
    mappableLocations[0] ??
    null;

  // Helper to determine if dark mode is active for tile selection
  const isDarkMode = () =>
    theme === 'dark' ||
    (theme === 'system' && typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches) ||
    (typeof document !== 'undefined' && document.documentElement.classList.contains('dark'));

  const trimmedKey = mapApiKey?.trim() || '';
  const trimmedCustomUrl = mapTileUrl?.trim() || '';

  const getTileConfig = (dark: boolean) => {
    // 1. Custom tile URL template if provided
    if (trimmedCustomUrl) {
      const url = trimmedCustomUrl.replace(/\{apiKey\}|\{key\}/g, trimmedKey);
      return {
        url,
        refUrl: null,
        subdomains: 'abcd',
        maxZoom: 19,
        attribution: '&copy; Map contributors',
      };
    }

    // 2. CARTO basemap with API key (no watermark)
    if (trimmedKey) {
      const keyParam = `?key=${encodeURIComponent(trimmedKey)}`;
      const url = dark
        ? `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png${keyParam}`
        : `https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png${keyParam}`;
      return {
        url,
        refUrl: null,
        subdomains: 'abcd',
        maxZoom: 19,
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions" target="_blank" rel="noreferrer">CARTO</a>',
      };
    }

    // 3. Clean, reliable fallback: Esri World Canvas (100% free, NO API key required, NO watermark)
    const url = dark
      ? 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}'
      : 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}';
    const refUrl = dark
      ? 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}'
      : 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}';
    return {
      url,
      refUrl,
      subdomains: '',
      maxZoom: 16,
      attribution: 'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ',
    };
  };

  // Initialize Leaflet map once on mount
  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [46.5, 16.0],
      zoom: 3,
      minZoom: 2,
      maxZoom: 14,
      worldCopyJump: true,
      scrollWheelZoom: false,
    });

    const config = getTileConfig(isDarkMode());
    const tiles = L.tileLayer(config.url, {
      subdomains: config.subdomains || 'abc',
      maxZoom: config.maxZoom,
      attribution: config.attribution,
    }).addTo(map);

    tileLayerRef.current = tiles;

    if (config.refUrl) {
      const refLayer = L.tileLayer(config.refUrl, {
        maxZoom: config.maxZoom,
        pane: 'shadowPane',
      }).addTo(map);
      refTileLayerRef.current = refLayer;
    }

    const layer = L.layerGroup().addTo(map);
    mapRef.current = map;
    markersLayerRef.current = layer;

    const ro = new ResizeObserver(() => map.invalidateSize({ animate: false }));
    ro.observe(el);

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      refTileLayerRef.current = null;
      markersLayerRef.current = null;
    };
  }, []);

  // Update map tile basemap when dark/light mode or map settings change
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const config = getTileConfig(isDarkMode());
    if (tileLayerRef.current) {
      tileLayerRef.current.setUrl(config.url);
    }
    if (config.refUrl) {
      if (refTileLayerRef.current) {
        refTileLayerRef.current.setUrl(config.refUrl);
      } else {
        const refLayer = L.tileLayer(config.refUrl, {
          maxZoom: config.maxZoom,
          pane: 'shadowPane',
        }).addTo(map);
        refTileLayerRef.current = refLayer;
      }
    } else if (refTileLayerRef.current) {
      map.removeLayer(refTileLayerRef.current);
      refTileLayerRef.current = null;
    }
  }, [theme, trimmedKey, trimmedCustomUrl]);

  // Re-plot markers & fit bounds whenever locations or selection/theme updates
  useEffect(() => {
    const map = mapRef.current;
    const layer = markersLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    const styles = getComputedStyle(document.documentElement);
    const accent = styles.getPropertyValue('--accent').trim() || '#1e50ff';
    const surface = styles.getPropertyValue('--surface').trim() || '#ffffff';

    for (const loc of mappableLocations) {
      const ratio = loc.visitors / maxLocVisitors;
      const radius = 6 + Math.sqrt(ratio) * 12;
      const isActive = activeLocation?.key === loc.key;
      const cName = countryName(locale, loc.country, t('dash.unknownCountry'));
      const primaryTitle = loc.city
        ? [loc.city, loc.region && loc.region !== loc.city ? loc.region : null, cName].filter(Boolean).join(', ')
        : `${cName} (${t('dash.approxCountry')})`;

      const marker = L.circleMarker([loc.mapLat, loc.mapLon], {
        radius: isActive ? radius + 2 : radius,
        color: isActive ? surface : accent,
        weight: isActive ? 2.5 : 1.5,
        fillColor: accent,
        fillOpacity: isActive ? 0.9 : loc.isCityPrecision ? 0.72 : 0.45,
        dashArray: loc.isCityPrecision ? undefined : '3 3',
      });

      marker.bindTooltip(
        `${primaryTitle} · ${fmtNumber(locale, loc.visitors)} (${fmtNumber(locale, loc.sharePct, 1)}%)`,
        { direction: 'top', opacity: 0.96, className: 'soh-osm-tooltip' },
      );

      marker.on('click', () => {
        setSelectedKey(loc.key);
      });

      marker.addTo(layer);
    }
  }, [mappableLocations, maxLocVisitors, activeLocation?.key, locale, theme, t]);

  // Fit bounds when location dataset changes
  const datasetFingerprint = useMemo(
    () => mappableLocations.map((l) => `${l.key}:${l.mapLat}:${l.mapLon}`).join(';'),
    [mappableLocations],
  );

  const fitAllMarkers = () => {
    const map = mapRef.current;
    if (!map) return;
    if (mappableLocations.length === 0) {
      map.setView([46.5, 16.0], 3);
      return;
    }
    if (mappableLocations.length === 1) {
      const only = mappableLocations[0]!;
      map.setView([only.mapLat, only.mapLon], only.isCityPrecision ? 8 : 5);
      return;
    }
    const bounds = L.latLngBounds(mappableLocations.map((l) => [l.mapLat, l.mapLon] as [number, number]));
    map.fitBounds(bounds, { padding: [36, 36], maxZoom: 8 });
  };

  useEffect(() => {
    fitAllMarkers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasetFingerprint]);

  const focusLocation = (loc: MappableLocation) => {
    setSelectedKey(loc.key);
    const map = mapRef.current;
    if (map) {
      map.flyTo([loc.mapLat, loc.mapLon], loc.isCityPrecision ? 9 : 5, { duration: 0.45 });
    }
  };

  const audienceTotal = Math.max(1, visits.kinds.visitor + visits.kinds.user + visits.kinds.code);

  const formatLocationLabel = (loc: VisitLocationStat) => {
    const cName = countryName(locale, loc.country, t('dash.unknownCountry'));
    if (loc.city) {
      const sub = [loc.region && loc.region !== loc.city ? loc.region : null, cName].filter(Boolean).join(', ');
      return { primary: loc.city, secondary: sub };
    }
    return { primary: cName, secondary: t('dash.unknownCity') };
  };

  return (
    <div className="space-y-6">
      {listScope && <VisitorList scope={listScope} onClose={() => setListScope(null)} />}
      <Card
        title={t('dash.visits')}
        icon="eye"
        actions={
          <div className="flex flex-wrap items-center gap-3">
            {onTrafficChange && (
              <div
                className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-0.5"
                role="group"
                aria-label={t('dash.visitors')}
              >
                {(
                  [
                    ['all', t('dash.traffic.all'), visits.breakdown.allVisitors],
                    ['human', t('dash.traffic.human'), visits.breakdown.humanVisitors],
                    ['bot', t('dash.traffic.bot'), visits.breakdown.botVisitors],
                  ] as const
                ).map(([mode, label, count]) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={traffic === mode}
                    onClick={() => onTrafficChange(mode)}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${
                      traffic === mode
                        ? 'bg-[var(--surface)] text-[var(--text)] shadow-sm'
                        : 'text-[var(--text-2)] hover:text-[var(--text)]'
                    }`}
                  >
                    {label} ({fmtNumber(locale, count)})
                  </button>
                ))}
              </div>
            )}
            <span className="text-xs font-medium text-[var(--text-3)] tabular-nums">
              {visits.conversion.scanned === null
                ? t('dash.noData')
                : t('dash.conversion', { scanned: visits.conversion.scanned, reported: visits.conversion.reported ?? 0 })}
            </span>
          </div>
        }
      >
        <div className="space-y-5">
          {/* Top-line visitor behavioral & engagement metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pb-4 border-b border-[var(--border)]">
            <button
              type="button"
              onClick={() => setListScope({ days, traffic: 'human' })}
              title={t('visits.openList')}
              className="text-left rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 hover:border-[var(--good)] transition-colors"
            >
              <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-[var(--text-3)]">
                {t('dash.humanVisitors')}
                <Icon name="list" size={12} />
              </div>
              <div className="mt-1 text-lg font-bold mono tabular-nums text-[var(--good)]">
                {fmtNumber(locale, visits.breakdown.humanVisitors)}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setListScope({ days, traffic: 'bot' })}
              title={t('visits.openList')}
              className="text-left rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 hover:border-[var(--watch)] transition-colors"
            >
              <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-[var(--text-3)]">
                {t('dash.botVisitors')}
                <Icon name="list" size={12} />
              </div>
              <div className="mt-1 text-lg font-bold mono tabular-nums text-[var(--watch)]">
                {fmtNumber(locale, visits.breakdown.botVisitors)}
              </div>
            </button>

            <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-3)]">
                {t('dash.avgTime')}
              </div>
              <div className="mt-1 text-lg font-bold mono tabular-nums text-[var(--text)]">
                {visits.totals.avgDurationSec > 0 ? fmtDuration(visits.totals.avgDurationSec) : '0s'}
              </div>
            </div>

            <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-3)]">
                {t('dash.totalTime')}
              </div>
              <div className="mt-1 text-lg font-bold mono tabular-nums text-[var(--text)]">
                {visits.totals.totalDurationSec > 0 ? fmtDuration(visits.totals.totalDurationSec) : '0s'}
              </div>
            </div>

            <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-3)]">
                {t('dash.pagesPerVisit')}
              </div>
              <div className="mt-1 text-lg font-bold mono tabular-nums text-[var(--text)]">
                {visits.totals.visitors > 0 ? fmtNumber(locale, visits.totals.avgPageViews, 1) : '—'}
              </div>
            </div>

            <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-3)]">
                {t('dash.signedInVisitors')}
              </div>
              <div className="mt-1 text-lg font-bold mono tabular-nums text-[var(--text)]">
                {fmtNumber(locale, visits.totals.signedIn)}
              </div>
            </div>
          </div>

          <p className="text-xs text-[var(--text-2)]">{t('dash.visitsHint')}</p>

          {/* Daily visits & scan conversion bar chart */}
          <div className="space-y-2">
            <div className="w-full overflow-x-auto">
              <svg
                className="block w-full min-w-[460px] h-auto"
                viewBox={`0 0 ${chartWidth} ${chartHeight + 8}`}
                role="img"
                aria-label={t('dash.visits')}
              >
                {[0.5, 1].map((f) => (
                  <line
                    key={f}
                    x1={0}
                    x2={chartWidth}
                    y1={yOf(peakVisitors * f)}
                    y2={yOf(peakVisitors * f)}
                    stroke="var(--border)"
                    strokeDasharray="3 4"
                  />
                ))}
                {visits.perDay.map((day, i) => {
                  const x = i * slot + (slot - bar) / 2;
                  const dwellLabel = day.avgDurationSec > 0 ? ` · ${fmtDuration(day.avgDurationSec)}` : '';
                  return (
                    <g
                      key={day.date}
                      role="button"
                      tabIndex={day.visitors > 0 ? 0 : -1}
                      aria-label={`${day.date}: ${fmtNumber(locale, day.visitors)} ${t('dash.visitors').toLowerCase()}`}
                      style={{ cursor: day.visitors > 0 ? 'pointer' : 'default' }}
                      onClick={() => day.visitors > 0 && setListScope({ day: day.date, days, traffic })}
                      onKeyDown={(e) => {
                        if ((e.key === 'Enter' || e.key === ' ') && day.visitors > 0) {
                          e.preventDefault();
                          setListScope({ day: day.date, days, traffic });
                        }
                      }}
                    >
                      {/* Full-height hit area so short bars are easy to click. */}
                      <rect x={i * slot} y={0} width={slot} height={chartHeight} fill="transparent" />
                      <title>
                        {`${day.date}: ${fmtNumber(locale, day.visitors)} ${t('dash.visitors').toLowerCase()} · ${fmtNumber(locale, day.scanned)} ${t('dash.legend.scans').toLowerCase()}${dwellLabel}`}
                      </title>
                      <rect
                        x={x}
                        y={yOf(day.visitors)}
                        width={bar}
                        height={chartHeight - yOf(day.visitors)}
                        fill="var(--accent)"
                        opacity={0.35}
                        rx={2}
                      />
                      <rect
                        x={x}
                        y={yOf(day.scanned)}
                        width={bar}
                        height={chartHeight - yOf(day.scanned)}
                        fill="var(--accent)"
                        rx={2}
                      />
                    </g>
                  );
                })}
                <text x={2} y={11} className="mono" style={{ fill: 'var(--text-3)', fontSize: 11 }}>
                  {peakVisitors}
                </text>
              </svg>
            </div>
            <div className="flex flex-wrap gap-5 text-xs text-[var(--text-2)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-[var(--accent)] opacity-40" /> {t('dash.visitors')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-[var(--accent)]" /> {t('dash.visitorsScanned')}
              </span>
              <span className="ml-auto text-[var(--text-3)]">{t('visits.chartHint')}</span>
            </div>
          </div>
        </div>
      </Card>

      {/* Real OpenStreetMap Visitor Geography + Granular City/Country Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card
          title={t('dash.locations')}
          subtitle={t('dash.mapSubtitle')}
          icon="globe"
          className="lg:col-span-7"
          actions={
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-mono text-[var(--text-3)] hidden sm:inline">
                {trimmedKey ? 'CARTO' : trimmedCustomUrl ? 'Custom' : 'Esri Canvas'}
              </span>
              {mappableLocations.length > 0 && (
                <button type="button" onClick={fitAllMarkers} className="btn-base btn-secondary px-2.5 py-1 min-h-8 text-xs">
                  {t('dash.fitMap')}
                </button>
              )}
            </div>
          }
        >
          <div className="space-y-4">
            <div className="soh-osm-map space-y-2.5">
              <div
                ref={mapContainerRef}
                className="w-full h-[320px] sm:h-[360px] rounded-[8px] border border-[var(--border)] overflow-hidden"
                aria-label={t('dash.locations')}
              />

              {activeLocation ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0 font-semibold text-[var(--text)]">
                    <span className="mono inline-flex h-5 items-center rounded-[4px] border border-[var(--border)] bg-[var(--surface)] px-1.5 text-[11px] font-bold shrink-0">
                      {activeLocation.country}
                    </span>
                    <span className="truncate">
                      {(() => {
                        const lbl = formatLocationLabel(activeLocation);
                        return activeLocation.city ? `${lbl.primary} · ${lbl.secondary}` : lbl.primary;
                      })()}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-[var(--text-2)] mono tabular-nums">
                    <span>
                      {fmtNumber(locale, activeLocation.visitors)} ({fmtNumber(locale, activeLocation.sharePct, 1)}%)
                    </span>
                    <span>
                      {t('dash.scans')}: {fmtNumber(locale, activeLocation.scanned)}
                    </span>
                    <span>
                      {t('dash.avgTime')}: {activeLocation.avgDurationSec > 0 ? fmtDuration(activeLocation.avgDurationSec) : '0s'}
                    </span>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[var(--text-3)] text-center">{t('dash.noData')}</p>
              )}
            </div>

            {/* Granular City / Country locations table */}
            {rawLocations.length === 0 ? (
              <p className="text-sm text-[var(--text-3)]">{t('dash.noData')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--border)] text-left text-xs uppercase tracking-wider text-[var(--text-3)]">
                      <th className="py-2 pr-3 font-semibold">{t('dash.city')}</th>
                      <th className="py-2 px-3 text-right font-semibold">{t('dash.visitors')}</th>
                      <th className="py-2 px-3 text-right font-semibold">{t('dash.scans')}</th>
                      <th className="py-2 pl-3 text-right font-semibold">{t('dash.avgTime')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {rawLocations.slice(0, 12).map((loc) => {
                      const key = locationKey(loc);
                      const mapped = mappableLocations.find((m) => m.key === key);
                      const lbl = formatLocationLabel(loc);
                      const isActive = activeLocation?.key === key;
                      return (
                        <tr
                          key={key}
                          onClick={() => {
                            if (mapped) focusLocation(mapped);
                          }}
                          className={`transition-colors ${
                            mapped ? 'cursor-pointer' : ''
                          } ${isActive ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--surface-2)]'}`}
                        >
                          <td className="py-2 pr-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="mono inline-flex w-7 shrink-0 items-center justify-center rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] py-0.5 text-[11px] font-semibold text-[var(--text-2)]">
                                {loc.country}
                              </span>
                              <div className="min-w-0">
                                <div className="truncate font-medium text-[var(--text)]">{lbl.primary}</div>
                                <div className="truncate text-xs text-[var(--text-3)]">{lbl.secondary}</div>
                              </div>
                            </div>
                          </td>
                          <td className="py-2 px-3 text-right mono tabular-nums text-[var(--text)] whitespace-nowrap">
                            {fmtNumber(locale, loc.visitors)}
                            <span className="text-xs text-[var(--text-3)] ml-1.5">
                              ({fmtNumber(locale, loc.sharePct, 0)}%)
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right mono tabular-nums text-[var(--text-2)]">
                            {fmtNumber(locale, loc.scanned)}
                          </td>
                          <td className="py-2 pl-3 text-right mono tabular-nums text-[var(--text-2)] whitespace-nowrap">
                            {loc.avgDurationSec > 0 ? fmtDuration(loc.avgDurationSec) : '0s'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </Card>

        {/* Right column: Device Form Factor + Audience Breakdown */}
        <div className="lg:col-span-5 space-y-6">
          <Card title={t('dash.devices')} icon="monitor">
            {visits.devices.length === 0 ? (
              <p className="text-sm text-[var(--text-3)]">{t('dash.noData')}</p>
            ) : (
              <div className="space-y-3.5">
                {visits.devices.map((d) => (
                  <div key={d.device} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <span className="inline-flex items-center gap-2 font-medium text-[var(--text)]">
                        <Icon
                          name={d.device === 'mobile' || d.device === 'tablet' ? 'battery' : 'monitor'}
                          size={14}
                          className="text-[var(--text-3)]"
                        />
                        <span>{t(`dash.device.${d.device}` as const)}</span>
                      </span>
                      <span className="mono tabular-nums text-xs text-[var(--text-2)]">
                        <strong className="text-[var(--text)]">{fmtNumber(locale, d.visitors)}</strong>
                        {' · '}
                        {fmtNumber(locale, d.sharePct, 1)}%
                        {d.avgDurationSec > 0 ? ` · ${fmtDuration(d.avgDurationSec)}` : ''}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[var(--surface-2)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[var(--accent)]"
                        style={{ width: `${Math.max(4, d.sharePct)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title={t('dash.audience')} icon="user">
            {visits.totals.visitors === 0 ? (
              <p className="text-sm text-[var(--text-3)]">{t('dash.noData')}</p>
            ) : (
              <div className="space-y-3">
                {(
                  [
                    ['visitor', visits.kinds.visitor, 'bg-[var(--info)]'],
                    ['user', visits.kinds.user, 'bg-[var(--good)]'],
                    ['code', visits.kinds.code, 'bg-[var(--accent)]'],
                  ] as const
                ).map(([kind, count, fill]) => {
                  const pct = Math.round((count / audienceTotal) * 1000) / 10;
                  return (
                    <div key={kind} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-sm">
                        <span className="font-medium text-[var(--text)]">{t(`dash.audience.${kind}` as const)}</span>
                        <span className="mono tabular-nums text-xs text-[var(--text-2)]">
                          <strong className="text-[var(--text)]">{fmtNumber(locale, count)}</strong> ({fmtNumber(locale, pct, 1)}%)
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[var(--surface-2)] overflow-hidden">
                        <div className={`h-full rounded-full ${fill}`} style={{ width: `${count > 0 ? Math.max(4, pct) : 0}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      </div>

      {/* Traffic Sources + Bots & Non-Human Visits */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <Card title={t('dash.sources')} subtitle={t('dash.sourcesSubtitle')} icon="chart">
          {visits.sources.length === 0 ? (
            <p className="text-sm text-[var(--text-3)]">{t('dash.noSources')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border)] text-left text-xs uppercase tracking-wider text-[var(--text-3)]">
                    <th className="py-2 pr-3 font-semibold">{t('dash.source')}</th>
                    <th className="py-2 px-3 text-right font-semibold">{t('dash.visitors')}</th>
                    <th className="py-2 px-3 text-right font-semibold">{t('dash.scans')}</th>
                    <th className="py-2 pl-3 text-right font-semibold">{t('dash.share')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {visits.sources.slice(0, 14).map((src) => (
                    <tr key={`${src.category}:${src.source}`}>
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-medium text-[var(--text)] truncate">{src.source}</span>
                          <span
                            className={`inline-flex shrink-0 items-center rounded-[4px] border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                              SOURCE_BADGE[src.category] ?? SOURCE_BADGE.direct
                            }`}
                          >
                            {t(`dash.sourceCat.${src.category}` as const)}
                          </span>
                        </div>
                        {src.botVisitors > 0 && src.humanVisitors > 0 && (
                          <div className="text-[11px] text-[var(--text-3)] tabular-nums">
                            {fmtNumber(locale, src.humanVisitors)} {t('dash.humanShort')} · {fmtNumber(locale, src.botVisitors)}{' '}
                            {t('dash.botShort')}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right mono tabular-nums text-[var(--text)]">
                        {fmtNumber(locale, src.visitors)}
                      </td>
                      <td className="py-2.5 px-3 text-right mono tabular-nums text-[var(--text-2)]">
                        {fmtNumber(locale, src.scanned)}
                      </td>
                      <td className="py-2.5 pl-3 text-right mono tabular-nums text-[var(--text-2)]">
                        {fmtNumber(locale, src.sharePct, 1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card title={t('dash.bots')} subtitle={t('dash.botsSubtitle')} icon="shield">
          {visits.bots.length === 0 ? (
            <p className="text-sm text-[var(--text-3)]">{t('dash.noBots')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border)] text-left text-xs uppercase tracking-wider text-[var(--text-3)]">
                    <th className="py-2 pr-3 font-semibold">{t('dash.botName')}</th>
                    <th className="py-2 px-3 font-semibold">{t('dash.botKind')}</th>
                    <th className="py-2 px-3 text-right font-semibold">{t('dash.visitors')}</th>
                    <th className="py-2 pl-3 text-right font-semibold">{t('dash.share')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {visits.bots.slice(0, 14).map((b) => (
                    <tr key={`${b.kind}:${b.label}`}>
                      <td className="py-2.5 pr-3 font-medium text-[var(--text)] mono text-xs">{b.label}</td>
                      <td className="py-2.5 px-3">
                        <span className="inline-flex items-center rounded-[4px] border border-[color-mix(in_srgb,var(--watch)_30%,transparent)] bg-[var(--watch-soft)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--watch)] whitespace-nowrap">
                          {t(`dash.botKind.${b.kind}` as const)}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right mono tabular-nums text-[var(--text)]">
                        {fmtNumber(locale, b.visitors)}
                      </td>
                      <td className="py-2.5 pl-3 text-right mono tabular-nums text-[var(--text-2)]">
                        {fmtNumber(locale, b.sharePct, 1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
