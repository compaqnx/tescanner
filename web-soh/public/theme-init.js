(function () {
  try {
    var pref = localStorage.getItem('theme') || 'system';
    var dark = pref === 'dark' || (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.classList.toggle('dark', dark);
    var themeColor = dark ? '#111114' : '#ffffff';
    var themeMetas = document.querySelectorAll('meta[name="theme-color"]');
    if (themeMetas.length > 0) {
      themeMetas[0].removeAttribute('media');
      themeMetas[0].setAttribute('content', themeColor);
      for (var i = 1; i < themeMetas.length; i++) {
        themeMetas[i].parentNode && themeMetas[i].parentNode.removeChild(themeMetas[i]);
      }
    }
    var iosBar = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
    if (iosBar) iosBar.setAttribute('content', dark ? 'black' : 'default');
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
  try {
    window.__evxInstallPrompt = null;
    window.addEventListener('beforeinstallprompt', function (event) {
      event.preventDefault();
      window.__evxInstallPrompt = event;
      window.dispatchEvent(new Event('evx:install-prompt-ready'));
    });
    window.addEventListener('appinstalled', function () {
      window.__evxInstallPrompt = null;
      window.dispatchEvent(new Event('evx:app-installed'));
    });
  } catch (e) {}
})();
