/* ═══════════════════════════════════════════════════════════════════════════
   Inflex — motion
   One small engine for every page:
   · blocks rise into place in reading order as Inflex renders them
   · each page has its own entrance (marks / attendance / transcript / home)
   · headline numbers count up, meters grow from zero
   · leaving a page slides the content out before the next one loads
   · the sign-in page gets today's date and a footer
   Everything is skipped when the UI is off or the user prefers reduced motion.
   ═══════════════════════════════════════════════════════════════════════════ */
(function () {
    'use strict';
    if (window.__ffMotion) return;
    window.__ffMotion = true;

    const root = document.documentElement;
    let reduce = false;
    try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
    const enabled = () => root.classList.contains('ff-enabled');

    // ── Which page are we on ───────────────────────────────────────────────
    function pageKind() {
        const p = location.pathname.toLowerCase();
        if (p.includes('/login')) return 'login';
        if (p.includes('marks')) return 'marks';
        if (p.includes('attendance')) return 'attendance';
        if (p.includes('transcript')) return 'transcript';
        if (p === '/' || p.endsWith('/home') || p.endsWith('/student')) return 'home';
        return 'portal';
    }
    root.dataset.ffPage = pageKind();

    // ── Sign-in page decor ─────────────────────────────────────────────────
    function decorateLogin() {
        const content = document.querySelector('.m-login .m-login__content');
        if (content && !content.querySelector('.ff-login-date')) {
            const d = new Date();
            const box = document.createElement('div');
            box.className = 'ff-login-date';
            const day = document.createElement('span');
            day.className = 'ff-ld-day';
            day.textContent = String(d.getDate()).padStart(2, '0');
            const meta = document.createElement('span');
            meta.className = 'ff-ld-meta';
            const wd = document.createElement('span');
            wd.textContent = d.toLocaleDateString('en-GB', { weekday: 'long' });
            const my = document.createElement('span');
            my.textContent = d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
            meta.append(wd, my);
            box.append(day, meta);
            content.prepend(box);
        }
        // Keep "Flex-Student" on one line in the big welcome heading
        const wel = document.querySelector('.m-login .m-login__welcome');
        if (wel && !wel.querySelector('.ff-nowrap') && /Flex-Student/.test(wel.textContent)) {
            wel.innerHTML = wel.textContent.trim().replace('Flex-Student', '<span class="ff-nowrap" style="white-space:nowrap">Flex-Student</span>');
        }
        const aside = document.querySelector('.m-login .m-login__aside');
        if (aside && !aside.querySelector('.ff-login-foot')) {
            const foot = document.createElement('div');
            foot.className = 'ff-login-foot';
            foot.innerHTML = '<b>Inflex</b><span>· Unofficial add-on, not affiliated with FAST-NUCES</span>';
            aside.appendChild(foot);
        }
    }

    // ── Entrances ──────────────────────────────────────────────────────────
    // Blocks that rise in. Order in the DOM = order on screen = order of delay.
    const BLOCKS = [
        '#ff-root .ff-header',
        '#ff-root .ff-course-tabs > *',
        '#ff-root .ff-overall-card',
        '#ff-root .ff-rel-row',
        '#ff-root .ff-cards-grid > *',
        '#ff-root .ff-grand-total-card',
        '#ff-root .ff-record',
        '#ff-root .ff-sem-tab',
        '#ff-root .ff-sem-header',
        '#ff-root .ff-transcript-card',
        '#ff-root .ff-semester-card',
        '.ff-att-overview > *',
        '.ff-hd-head', '.ff-hd-tile', '.ff-hd-panel', '.ff-hd-links > *',
        '.m-content > .row > [class*="col"] > .m-portlet',
        '.m-content > .m-portlet',
    ].join(',');
    const ROWS = '.ff-att-table tbody tr, .m-content table.ff-att-enhanced tbody tr, #ff-root .ff-transcript-card tbody tr';
    const NUMBERS = '.ff-hd-tile-value, #ff-root .ff-record-cgpa, .ff-att-pct, #ff-root .ff-score, #ff-root .ff-big-score';
    const METERS = '.ff-cat-meter > *, .ff-tab-meter > *, .ff-tab-meter, .ff-hd-course-bar > *, .ff-att-meter > *, #ff-root [class*="progress"] > [style*="width"], #ff-root [class*="-fill"][style*="width"]';

    function onEnd(el, fn) {
        const h = (e) => { if (e.target !== el) return; el.removeEventListener('animationend', h); fn(); };
        el.addEventListener('animationend', h);
        setTimeout(() => { el.removeEventListener('animationend', h); fn(); }, 2200);
    }

    const seen = new WeakSet();
    let batch = [];
    let raf = 0;

    function inView(el) {
        const r = el.getBoundingClientRect();
        return r.bottom > -40 && r.top < window.innerHeight + 120;
    }

    function flush() {
        raf = 0;
        if (!enabled() || reduce) { batch = []; return; }
        let i = 0;
        const now = batch;
        batch = [];
        for (const el of now) {
            if (!el.isConnected) continue;
            if (inView(el)) {
                el.style.setProperty('--ff-d', Math.min(i, 10) * 40 + 'ms');
                el.classList.add('ff-in');
                i++;
                onEnd(el, () => { el.classList.remove('ff-in'); el.style.removeProperty('--ff-d'); });
            } else {
                lazy.observe(el);
            }
            el.querySelectorAll(METERS).forEach(growMeter);
            el.querySelectorAll(NUMBERS).forEach(countUp);
            if (el.matches(NUMBERS)) countUp(el);
        }
    }

    const lazy = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
        entries.forEach((en) => {
            if (!en.isIntersecting) return;
            lazy.unobserve(en.target);
            en.target.style.setProperty('--ff-d', '0ms');
            en.target.classList.add('ff-in');
            onEnd(en.target, () => en.target.classList.remove('ff-in'));
        });
    }, { rootMargin: '0px 0px -8% 0px' }) : { observe() {}, unobserve() {} };

    function queue(el) {
        if (seen.has(el)) return;
        seen.add(el);
        batch.push(el);
        if (!raf) raf = requestAnimationFrame(flush);
    }

    function scan(rootEl) {
        if (!rootEl || rootEl.nodeType !== 1) return;
        if (rootEl.matches && rootEl.matches(BLOCKS)) queue(rootEl);
        rootEl.querySelectorAll && rootEl.querySelectorAll(BLOCKS).forEach(queue);
        // Table rows cascade (attendance + transcript)
        const rows = rootEl.querySelectorAll ? rootEl.querySelectorAll(ROWS) : [];
        let k = 0;
        rows.forEach((tr) => {
            if (seen.has(tr) || reduce || !enabled()) return;
            seen.add(tr);
            if (k > 40) return;
            tr.style.setProperty('--ff-r', (k++) * 18 + 'ms');
            tr.classList.add('ff-row-in');
            onEnd(tr, () => tr.classList.remove('ff-row-in'));
        });
    }

    // ── Count-up for headline numbers ──────────────────────────────────────
    function firstNumberNode(el) {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = walker.nextNode())) { if (/\d/.test(n.nodeValue)) return n; }
        return null;
    }
    function countUp(el) {
        if (reduce || el.__ffCounted) return;
        el.__ffCounted = true;
        const node = firstNumberNode(el);
        if (!node) return;
        const src = node.nodeValue;
        const m = src.match(/-?\d+(?:\.(\d+))?/);
        if (!m) return;
        const target = parseFloat(m[0]);
        if (!isFinite(target) || target === 0) return;
        const dec = m[1] ? m[1].length : 0;
        const before = src.slice(0, m.index), after = src.slice(m.index + m[0].length);
        const dur = 900;
        const t0 = performance.now();
        let last = null;
        const ease = (x) => 1 - Math.pow(1 - x, 4);
        function step(t) {
            // Someone else (live recalculation) changed the text: stop and leave theirs.
            if (last !== null && node.nodeValue !== last) return;
            const k = Math.min(1, (t - t0) / dur);
            last = k >= 1 ? src : before + (target * ease(k)).toFixed(dec) + after;
            node.nodeValue = last;
            if (k < 1) requestAnimationFrame(step);
        }
        requestAnimationFrame(step);
    }

    // ── Meters grow from zero ──────────────────────────────────────────────
    function growMeter(el) {
        if (reduce || el.__ffGrown) return;
        const inline = el.getAttribute('style') || '';
        if (/transform/.test(inline)) return;
        el.__ffGrown = true;
        el.classList.add('ff-grow');
        onEnd(el, () => el.classList.remove('ff-grow'));
    }

    // ── Leaving a page ─────────────────────────────────────────────────────
    function onClick(e) {
        if (!enabled() || reduce) return;
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        const a = e.target.closest && e.target.closest('a[href]');
        if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
        const href = a.getAttribute('href') || '';
        if (!href || href.startsWith('#') || href.startsWith('javascript')) return;
        let url;
        try { url = new URL(a.href, location.href); } catch (err) { return; }
        if (url.origin !== location.origin || (url.pathname === location.pathname && url.search === location.search)) return;
        // Browsers with cross-document view transitions animate this natively.
        if ('onpagereveal' in window) return;
        root.classList.add('ff-leaving');
        setTimeout(() => root.classList.remove('ff-leaving'), 2500);
    }
    window.addEventListener('pageshow', () => root.classList.remove('ff-leaving'));

    // ── Boot ───────────────────────────────────────────────────────────────
    function boot() {
        if (root.dataset.ffPage === 'login') decorateLogin();
        scan(document.body);
        const mo = new MutationObserver((muts) => {
            for (const m of muts) {
                for (const n of m.addedNodes) {
                    if (n.nodeType !== 1) continue;
                    if (n.closest && n.closest('#ff-study-tools, #ff-update-note, .ff-toast')) continue;
                    scan(n);
                }
            }
            if (root.dataset.ffPage === 'login') decorateLogin();
        });
        mo.observe(document.body, { childList: true, subtree: true });
        document.addEventListener('click', onClick);
    }
    if (document.body) boot();
    else document.addEventListener('DOMContentLoaded', boot);

    window.ffMotion = { countUp, growMeter, scan };
})();
