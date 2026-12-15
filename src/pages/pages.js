// Theme for the standalone Inflex pages: follows the extension setting when
// available (welcome page), otherwise the OS preference (hosted goodbye page).
(function () {
    'use strict';
    const root = document.documentElement;
    const logo = document.getElementById('logo');
    const btn = document.getElementById('themeBtn');
    const sun = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
    const moon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';
    const hasExt = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync;
    const logoBase = logo ? logo.getAttribute('src').replace(/inflex-logo-(light|dark)\.svg$/, '') : '';

    function paint(dark) {
        root.classList.toggle('dark', dark);
        if (logo) logo.src = logoBase + (dark ? 'inflex-logo-dark.svg' : 'inflex-logo-light.svg');
        if (btn) {
            btn.innerHTML = dark ? sun : moon;
            btn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
        }
    }

    const osDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    paint(osDark);
    if (hasExt) {
        try {
            chrome.storage.sync.get(['ffTheme'], (res) => {
                if (res && (res.ffTheme === 'dark' || res.ffTheme === 'light')) paint(res.ffTheme === 'dark');
            });
        } catch (e) {}
    }
    if (btn) btn.addEventListener('click', () => {
        const dark = !root.classList.contains('dark');
        paint(dark);
        if (hasExt) { try { chrome.storage.sync.set({ ffTheme: dark ? 'dark' : 'light' }); } catch (e) {} }
    });

    const ver = document.getElementById('ver');
    if (ver && typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest) {
        try { ver.textContent = chrome.runtime.getManifest().version.replace(/\.0$/, ''); } catch (e) {}
    }
})();
