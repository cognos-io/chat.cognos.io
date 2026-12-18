(function () {
  try {
    var pref = localStorage.getItem('cognos:theme');
    if (pref !== 'light' && pref !== 'dark' && pref !== 'system') {
      pref = 'system';
    }
    var resolved = pref;
    if (pref === 'system') {
      resolved =
        window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light';
    }
    document.documentElement.setAttribute('data-theme', resolved);
    document.documentElement.style.colorScheme = resolved;
  } catch (e) {
    /* localStorage/matchMedia unavailable — fall back to the static default. */
  }
})();
