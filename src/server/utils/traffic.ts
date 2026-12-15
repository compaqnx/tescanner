/**
 * Privacy-safe traffic classification: detects bots / non-human visitors from
 * User-Agent strings and normalizes traffic sources without storing raw URLs or IPs.
 */

export type BotKind =
  | 'search_crawler'
  | 'ai_crawler'
  | 'preview_bot'
  | 'monitor_seo'
  | 'headless'
  | 'script'
  | 'bot';

export type TrafficSourceCategory =
  | 'search'
  | 'ai'
  | 'social'
  | 'referral'
  | 'paid'
  | 'direct'
  | 'bot';

export interface TrafficClassification {
  isBot: boolean;
  botKind: BotKind | null;
  botLabel: string | null;
}

export interface TrafficSource {
  source: string;
  category: TrafficSourceCategory;
}

const BOT_RULES: ReadonlyArray<{ re: RegExp; kind: BotKind; label: string }> = [
  // AI search & training crawlers
  { re: /OAI-SearchBot/i, kind: 'ai_crawler', label: 'OAI-SearchBot' },
  { re: /ChatGPT-User/i, kind: 'ai_crawler', label: 'ChatGPT-User' },
  { re: /\bGPTBot\b/i, kind: 'ai_crawler', label: 'GPTBot' },
  { re: /Google-Extended/i, kind: 'ai_crawler', label: 'Google-Extended' },
  { re: /PerplexityBot/i, kind: 'ai_crawler', label: 'PerplexityBot' },
  { re: /Perplexity-User/i, kind: 'ai_crawler', label: 'Perplexity-User' },
  { re: /ClaudeBot|Claude-Web|anthropic-ai/i, kind: 'ai_crawler', label: 'ClaudeBot' },
  { re: /Meta-ExternalAgent|Meta-ExternalFetcher/i, kind: 'ai_crawler', label: 'Meta AI' },
  { re: /Amazonbot/i, kind: 'ai_crawler', label: 'Amazonbot' },
  { re: /Bytespider/i, kind: 'ai_crawler', label: 'Bytespider' },
  { re: /\bCCBot\b/i, kind: 'ai_crawler', label: 'CCBot' },
  { re: /DuckAssistBot/i, kind: 'ai_crawler', label: 'DuckAssistBot' },
  { re: /cohere-ai|YouBot|Diffbot/i, kind: 'ai_crawler', label: 'AI Crawler' },

  // Search engine crawlers
  { re: /Googlebot|Google-InspectionTool|AdsBot-Google|Mediapartners-Google/i, kind: 'search_crawler', label: 'Googlebot' },
  { re: /Bingbot|bingpreview|msnbot/i, kind: 'search_crawler', label: 'Bingbot' },
  { re: /Applebot/i, kind: 'search_crawler', label: 'Applebot' },
  { re: /DuckDuckBot/i, kind: 'search_crawler', label: 'DuckDuckBot' },
  { re: /YandexBot|YandexImages/i, kind: 'search_crawler', label: 'YandexBot' },
  { re: /Baiduspider/i, kind: 'search_crawler', label: 'Baiduspider' },
  { re: /PetalBot/i, kind: 'search_crawler', label: 'PetalBot' },
  { re: /SeznamBot|Qwantify|Sogou|MojeekBot/i, kind: 'search_crawler', label: 'Search Crawler' },

  // Social / messaging link previews
  { re: /facebookexternalhit|Facebot/i, kind: 'preview_bot', label: 'Meta Preview' },
  { re: /WhatsApp/i, kind: 'preview_bot', label: 'WhatsApp' },
  { re: /TelegramBot/i, kind: 'preview_bot', label: 'Telegram' },
  { re: /Discordbot/i, kind: 'preview_bot', label: 'Discord' },
  { re: /Slackbot/i, kind: 'preview_bot', label: 'Slackbot' },
  { re: /Twitterbot/i, kind: 'preview_bot', label: 'X / Twitter' },
  { re: /LinkedInBot/i, kind: 'preview_bot', label: 'LinkedIn' },
  { re: /Pinterestbot|redditbot|Embedly|SkypeUriPreview|Viber/i, kind: 'preview_bot', label: 'Link Preview' },

  // SEO tools & uptime monitors
  { re: /AhrefsBot/i, kind: 'monitor_seo', label: 'AhrefsBot' },
  { re: /SemrushBot/i, kind: 'monitor_seo', label: 'SemrushBot' },
  { re: /MJ12bot|DotBot|Screaming Frog|SiteAuditBot|DataForSeoBot/i, kind: 'monitor_seo', label: 'SEO Audit' },
  { re: /UptimeRobot|Pingdom|Better Uptime|BetterStack|StatusCake|Checkly|Datadog|kube-probe|GoogleHC|Prometheus|Freshping|HetrixTools/i, kind: 'monitor_seo', label: 'Monitor' },

  // Headless / browser automation
  { re: /HeadlessChrome|Chrome-Lighthouse/i, kind: 'headless', label: 'HeadlessChrome' },
  { re: /Playwright/i, kind: 'headless', label: 'Playwright' },
  { re: /Puppeteer/i, kind: 'headless', label: 'Puppeteer' },
  { re: /PhantomJS|Selenium|WebDriver|Cypress/i, kind: 'headless', label: 'Automation' },

  // CLI tools & HTTP libraries
  { re: /^curl\b|curl\//i, kind: 'script', label: 'curl' },
  { re: /^Wget\b|Wget\//i, kind: 'script', label: 'wget' },
  { re: /python-requests|python-urllib|httpx|aiohttp/i, kind: 'script', label: 'Python HTTP' },
  { re: /Go-http-client|fasthttp/i, kind: 'script', label: 'Go HTTP' },
  { re: /\b(axios|node-fetch|undici|got|superagent)\b/i, kind: 'script', label: 'Node HTTP' },
  { re: /PostmanRuntime|Insomnia|HTTPie/i, kind: 'script', label: 'API Client' },
  { re: /libwww-perl|okhttp|Java\/\d|Ruby|GuzzleHttp/i, kind: 'script', label: 'HTTP Script' },
];

export function classifyTraffic(uaRaw: unknown): TrafficClassification {
  if (typeof uaRaw !== 'string' || !uaRaw.trim()) {
    return { isBot: true, botKind: 'script', botLabel: 'Empty UA' };
  }
  const ua = uaRaw.trim();
  for (const rule of BOT_RULES) {
    if (rule.re.test(ua)) {
      return { isBot: true, botKind: rule.kind, botLabel: rule.label };
    }
  }
  const generic = /\b([a-z0-9_-]*(?:bot|crawler|spider|scraper|slurp|archiver|fetcher|monitor))[\/\s;)]/i.exec(ua);
  if (generic) {
    const rawLabel = (generic[1] ?? '').trim().slice(0, 32);
    return { isBot: true, botKind: 'bot', botLabel: rawLabel || 'Bot' };
  }
  if (/\b(bot|crawler|spider|scraper)\b/i.test(ua)) {
    return { isBot: true, botKind: 'bot', botLabel: 'Automated Bot' };
  }
  return { isBot: false, botKind: null, botLabel: null };
}

function normalizeHost(raw: string): string | null {
  const clean = raw.trim().toLowerCase().replace(/:\d+$/, '');
  if (!clean) return null;
  return clean.startsWith('www.') ? clean.slice(4) : clean;
}

function referrerHost(referrer: string | null | undefined): string | null {
  if (!referrer || typeof referrer !== 'string') return null;
  const trimmed = referrer.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return normalizeHost(url.hostname);
  } catch {
    return null;
  }
}

const KNOWN_AI_DOMAINS: ReadonlyArray<[RegExp, string]> = [
  [/^(?:chatgpt\.com|chat\.openai\.com|openai\.com)$/i, 'ChatGPT'],
  [/^(?:perplexity\.ai|labs\.perplexity\.ai)$/i, 'Perplexity'],
  [/^(?:claude\.ai)$/i, 'Claude'],
  [/^(?:gemini\.google\.com|bard\.google\.com)$/i, 'Google Gemini'],
  [/^(?:copilot\.microsoft\.com)$/i, 'Microsoft Copilot'],
  [/^(?:you\.com)$/i, 'You.com'],
  [/^(?:phind\.com)$/i, 'Phind'],
];

const KNOWN_SEARCH_DOMAINS: ReadonlyArray<[RegExp, string]> = [
  [/^(?:[a-z0-9-]+\.)?google\.[a-z.]{2,}$/i, 'Google'],
  [/^(?:[a-z0-9-]+\.)?bing\.com$/i, 'Bing'],
  [/^(?:[a-z0-9-]+\.)?duckduckgo\.com$/i, 'DuckDuckGo'],
  [/^(?:[a-z0-9-]+\.)?yahoo\.[a-z.]{2,}$/i, 'Yahoo'],
  [/^(?:[a-z0-9-]+\.)?yandex\.[a-z.]{2,}$/i, 'Yandex'],
  [/^(?:[a-z0-9-]+\.)?ecosia\.org$/i, 'Ecosia'],
  [/^(?:[a-z0-9-]+\.)?search\.brave\.com$/i, 'Brave Search'],
  [/^(?:[a-z0-9-]+\.)?qwant\.com$/i, 'Qwant'],
  [/^(?:[a-z0-9-]+\.)?baidu\.com$/i, 'Baidu'],
];

const KNOWN_SOCIAL_DOMAINS: ReadonlyArray<[RegExp, string]> = [
  [/^(?:l\.|m\.|lm\.)?(?:facebook\.com|fb\.com)$/i, 'Facebook'],
  [/^(?:l\.)?instagram\.com$/i, 'Instagram'],
  [/^(?:t\.co|twitter\.com|x\.com)$/i, 'X / Twitter'],
  [/^(?:lnkd\.in|(?:[a-z]{2}\.)?linkedin\.com)$/i, 'LinkedIn'],
  [/^(?:www\.|old\.|out\.)?reddit\.com$/i, 'Reddit'],
  [/^(?:m\.|youtu\.be|youtube\.com)$/i, 'YouTube'],
  [/^(?:vm\.|vt\.|www\.)?tiktok\.com$/i, 'TikTok'],
  [/^(?:t\.me|telegram\.org)$/i, 'Telegram'],
  [/^(?:wa\.me|whatsapp\.com)$/i, 'WhatsApp'],
  [/^(?:discord\.com|discordapp\.com)$/i, 'Discord'],
];

function cleanLabel(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 48);
}

export function classifyTrafficSource(input: {
  referrer?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  hasGclid?: boolean;
  hasFbclid?: boolean;
  hasMsclkid?: boolean;
  isBot?: boolean;
  botLabel?: string | null;
  siteHost?: string | null;
}): TrafficSource {
  const site = input.siteHost ? normalizeHost(input.siteHost) : null;
  const utmSrc = typeof input.utmSource === 'string' ? cleanLabel(input.utmSource).toLowerCase() : '';
  const utmMed = typeof input.utmMedium === 'string' ? cleanLabel(input.utmMedium).toLowerCase() : '';

  // 1. Ad click parameters / paid UTM medium
  if (input.hasGclid || (utmSrc === 'google' && /^(cpc|ppc|paid|ads)$/.test(utmMed))) {
    return { source: 'Google Ads', category: 'paid' };
  }
  if (input.hasFbclid || ((utmSrc === 'facebook' || utmSrc === 'instagram' || utmSrc === 'meta') && /^(cpc|ppc|paid|paid_social|ads)$/.test(utmMed))) {
    return { source: 'Meta Ads', category: 'paid' };
  }
  if (input.hasMsclkid || (utmSrc === 'bing' && /^(cpc|ppc|paid|ads)$/.test(utmMed))) {
    return { source: 'Microsoft Ads', category: 'paid' };
  }

  // 2. Explicit UTM source
  if (utmSrc) {
    if (/^(chatgpt|openai)$/.test(utmSrc)) return { source: 'ChatGPT', category: 'ai' };
    if (/^perplexity/.test(utmSrc)) return { source: 'Perplexity', category: 'ai' };
    if (/^claude/.test(utmSrc)) return { source: 'Claude', category: 'ai' };
    if (/^google$/.test(utmSrc)) return { source: 'Google', category: 'search' };
    if (/^bing$/.test(utmSrc)) return { source: 'Bing', category: 'search' };
    if (/^(facebook|fb|instagram|ig|linkedin|twitter|x|tiktok|reddit|youtube)$/.test(utmSrc)) {
      const pretty: Record<string, string> = {
        facebook: 'Facebook',
        fb: 'Facebook',
        instagram: 'Instagram',
        ig: 'Instagram',
        linkedin: 'LinkedIn',
        twitter: 'X / Twitter',
        x: 'X / Twitter',
        tiktok: 'TikTok',
        reddit: 'Reddit',
        youtube: 'YouTube',
      };
      return { source: pretty[utmSrc] ?? utmSrc, category: 'social' };
    }
    if (/^(cpc|ppc|paid|ads|display)$/.test(utmMed)) {
      return { source: cleanLabel(input.utmSource!), category: 'paid' };
    }
    if (utmMed === 'social') {
      return { source: cleanLabel(input.utmSource!), category: 'social' };
    }
    return { source: cleanLabel(input.utmSource!), category: 'referral' };
  }

  // 3. External referrer domain
  const ref = referrerHost(input.referrer);
  if (ref && ref !== site && ref !== 'localhost' && ref !== '127.0.0.1') {
    for (const [re, label] of KNOWN_AI_DOMAINS) {
      if (re.test(ref)) return { source: label, category: 'ai' };
    }
    for (const [re, label] of KNOWN_SEARCH_DOMAINS) {
      if (re.test(ref)) return { source: label, category: 'search' };
    }
    for (const [re, label] of KNOWN_SOCIAL_DOMAINS) {
      if (re.test(ref)) return { source: label, category: 'social' };
    }
    return { source: cleanLabel(ref), category: 'referral' };
  }

  // 4. Bot / crawler with no external referrer
  if (input.isBot) {
    return { source: input.botLabel ? cleanLabel(input.botLabel) : 'Bot Crawler', category: 'bot' };
  }

  return { source: 'Direct', category: 'direct' };
}
