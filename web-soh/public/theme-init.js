(function () {
  try {
    var pref = localStorage.getItem('theme') || 'system';
    var dark = pref === 'dark' || (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.classList.toggle('dark', dark);
    var tz = '';
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    } catch (e) {}
    var savedLang = localStorage.getItem('lang');
    var lang =
      savedLang === 'en' || savedLang === 'ro'
        ? savedLang
        : (navigator.language || '').toLowerCase().indexOf('ro') === 0 || tz === 'Europe/Bucharest'
          ? 'ro'
          : 'en';
    document.documentElement.lang = lang;

    var rawBrand = localStorage.getItem('evxscanner_branding_v1');
    if (rawBrand) {
      var parsed = JSON.parse(rawBrand);
      if (parsed && typeof parsed.brandColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.brandColor)) {
        document.documentElement.style.setProperty('--accent', parsed.brandColor);
      }
    }
  } catch (e) {
    document.documentElement.dataset.theme = 'light';
    document.documentElement.classList.remove('dark');
  }
})();
