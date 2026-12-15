// ff-preload.js — Minimal synchronous pre-paint setup (document_start)
// Applies veil and cached theme/UI classes before first paint with zero heavy work.
(function() {
    'use strict';
    try {
        const path = location.pathname.toLowerCase();
        if (path.startsWith('/cdn-cgi/')) return;

        const root = document.documentElement;
        if (!root) return;

        let uiEnabled = true;
        try {
            uiEnabled = localStorage.getItem('ff_ui_enabled') !== 'false';
        } catch (e) {}

        if (uiEnabled) {
            root.classList.add('ff-enabled');
            const url = location.href.toLowerCase();
            const route = (location.pathname + location.hash)
                .replace(/#/g, '')
                .replace(/^\/+/, '')
                .replace(/\/+$/, '')
                .split('?')[0]
                .toLowerCase();
            const isMarks = route === 'student/marks' || route === 'student/studentmarks' || (route.includes('marks') && !route.includes('plo'));
            const isTranscript = route === 'student/transcript' || route === 'transcript';
            if (isMarks || isTranscript) {
                root.classList.add('ff-veil-native');
            }
            if (!path.includes('/login') && !url.includes('/login')) {
                try {
                    if (localStorage.getItem('ff_sidebar_collapsed') === 'true') {
                        root.classList.add('ff-sidebar-collapsed');
                    }
                    if (localStorage.getItem('ff_sidebar_fixed_mode') !== 'false') {
                        root.classList.add('ff-sidebar-fixed-mode');
                    }
                } catch (e) {}
            }
        }

        try {
            if (localStorage.getItem('ff_theme') === 'dark') {
                root.classList.add('ff-dark');
            }
        } catch (e) {}

        // Cloudflare Turnstile on the sign-in page reads data-theme when it first
        // renders. Set it as soon as the widget's placeholder exists so the check
        // matches the page instead of following the OS theme.
        if (path.includes('/login') && uiEnabled) {
            const setTheme = () => {
                const t = root.classList.contains('ff-dark') ? 'dark' : 'light';
                document.querySelectorAll('.cf-turnstile').forEach((el) => {
                    if (el.getAttribute('data-theme') !== t && !el.querySelector('iframe')) el.setAttribute('data-theme', t);
                });
            };
            const mo = new MutationObserver(setTheme);
            mo.observe(root, { childList: true, subtree: true });
            document.addEventListener('DOMContentLoaded', () => { setTheme(); setTimeout(() => mo.disconnect(), 4000); });
        }
    } catch (e) {}
})();
