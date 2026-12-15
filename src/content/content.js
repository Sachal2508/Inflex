// content.js — Inflex dashboard renderer + topbar controls
// Depends on: ff-observer.js (ffDiffAndSave), runMarks.js (runMarks), runTranscript.js (runTranscript)

(function() {
    'use strict';
    // ══════════════════════════════════════════════════════════════════════════
    // 1. STATE INIT — Apply persisted theme & UI preference before any render
    // ══════════════════════════════════════════════════════════════════════════

    let ffUIEnabled = (() => {
        try { return localStorage.getItem('ff_ui_enabled') !== 'false'; }
        catch (e) { return true; }
    })(); // Default: Inflex UI on
    let _outsideClickHandler = null; // Hoisted ref for drawer outside-click listener
    let _semDropdownCloseHandler = null; // Hoisted ref for semester dropdown listener
    let _overlayEscapeHandler = null; // Hoisted ref for Escape dismissal across overlays
    let _tabArrowNavHandler = null; // Hoisted ref for page-wide Left/Right tab navigation
    let _activeCustomSelect = null; // Active custom select dropdown state
    let _gpaSidebarOpen = false; // Hoisted ref before initInflex runs ffTearDownMarks
    let _gpaCloseTimer = null; // Pending GPA drawer DOM removal timer
    let _initialBarTimer = null; // Pending initial Marks bar animation timer
    let _syncFailsafeTimer = null; // Recovery timer if manual sync response stalls
    let _lastMarksSemId = null; // Tracks semester ID across same-semester re-renders

    function resetSyncButtonState() {
        clearTimeout(_syncFailsafeTimer);
        _syncFailsafeTimer = null;
        const syncBtnSvg = document.querySelector('#ff-sync-marks-btn svg');
        const syncBtn = document.querySelector('#ff-sync-marks-btn');
        if (syncBtnSvg) syncBtnSvg.style.transform = `rotate(${(parseInt(syncBtnSvg.dataset.rot || 0, 10) + 0)}deg)`;
        if (syncBtn) syncBtn.classList.remove('is-busy');
    }

    function extractStudentIdFromDoc(doc) {
        try {
            if (!doc || typeof doc.querySelector !== 'function') return null;
            const emailEl = doc.querySelector('#m_header_topbar .m-card-user__email, .m-topbar__user-profile .m-card-user__email, .m-card-user__email');
            if (emailEl) {
                const email = (emailEl.textContent || '').trim().toLowerCase();
                if (email && email.includes('@')) return email;
            }
            const nameEl = doc.querySelector('#m_header_topbar .m-topbar__username, .m-topbar__username, .m-topbar .username');
            if (nameEl) {
                const cleaned = (nameEl.textContent || '')
                    .replace(/^(hello|hi|welcome)[,:\s]+/i, '')
                    .replace(/\s+/g, ' ')
                    .trim()
                    .toLowerCase();
                if (cleaned && cleaned !== 'student' && cleaned !== 'user') {
                    const slug = cleaned.replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
                    if (slug) return slug;
                }
            }
        } catch (e) {}
        return null;
    }

    function extractFastRollCanonical(raw) {
        if (!raw || typeof raw !== 'string') return null;
        const s = raw.trim().toLowerCase();
        let m = s.match(/^(\d{2})([a-z])-?(\d{4})$/);
        if (m) return `${m[2]}${m[1]}${m[3]}`;
        m = s.match(/^([a-z])(\d{2})(\d{4})@/);
        if (m) return `${m[1]}${m[2]}${m[3]}`;
        return null;
    }

    function isSameStudentAlias(scopeA, scopeB) {
        const a = String(scopeA || '').trim();
        const b = String(scopeB || '').trim();
        if (!a || !b || a === 'default' || b === 'default') return false;
        if (a === b) return true;
        const ca = extractFastRollCanonical(a);
        const cb = extractFastRollCanonical(b);
        return Boolean(ca && cb && ca === cb);
    }

    function getCurrentStudentId() {
        if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return null;
        return extractStudentIdFromDoc(document);
    }
    window.ffGetCurrentStudentId = getCurrentStudentId;

function initState() {
    if (window.ffIsCloudflareChallenge && window.ffIsCloudflareChallenge()) return;
    try {
        chrome.storage.sync.get(['ffTheme', 'flexUiEnabled'], data => {
            if (chrome.runtime.lastError) {
                console.warn('Inflex: Could not load settings.', chrome.runtime.lastError.message);
                return;
            }
            if (window.ffIsCloudflareChallenge && window.ffIsCloudflareChallenge()) return;

            // Theme — sync with cached localStorage and only notify if state actually changed
            const prevDark = document.documentElement.classList.contains('ff-dark');
            const wantDark = data.ffTheme === 'dark';
            try { localStorage.setItem('ff_theme', wantDark ? 'dark' : 'light'); } catch (e) {}

            if (wantDark) {
                document.documentElement.classList.add('ff-dark');
            } else {
                document.documentElement.classList.remove('ff-dark');
            }
            if (wantDark !== prevDark) {
                window.dispatchEvent(new CustomEvent('ff-theme-changed', { detail: { isDark: wantDark } }));
            }

            // UI enabled state
            const prevUiEnabled = ffUIEnabled;
            ffUIEnabled = data.flexUiEnabled !== false;
            try { localStorage.setItem('ff_ui_enabled', ffUIEnabled); } catch (e) {}
            const uiSwitch = document.querySelector('#ff-topbar-controls .ff-switch');
            if (uiSwitch) {
                uiSwitch.classList.toggle('on', ffUIEnabled);
                uiSwitch.title = ffUIEnabled ? 'Switch to Original UI' : 'Switch to Inflex UI';
                uiSwitch.setAttribute('aria-checked', String(ffUIEnabled));
                uiSwitch.setAttribute('aria-label', uiSwitch.title);
            }
            if (ffUIEnabled !== prevUiEnabled && window.ffSetUiEnabled) {
                window.ffSetUiEnabled(ffUIEnabled);
                if (ffUIEnabled) startVisibilityAwarePolling();
            } else if (ffUIEnabled) {
                document.documentElement.classList.add('ff-enabled');
            } else {
                document.documentElement.classList.remove('ff-enabled');
            }
        });
    } catch (e) {
        console.warn('Inflex: Extension context invalidated. Please refresh the page.');
    }
}


const FF_PENDING_TUTORIAL_KEY = 'ff_pending_tutorial_replay';
const FF_PENDING_TUTORIAL_TTL_MS = 20000;
let _cachedMarksUrl = null;

function normalizeFlexRoute(url) {
    try {
        const u = new URL(url, location.origin);
        let path = u.pathname + u.hash;
        path = path.replace(/#/g, '').replace(/^\/+/, '').replace(/\/+$/, '').split('?')[0].toLowerCase();
        if (path === '' || path === 'student') return 'student/home';
        return path;
    } catch (e) {
        return '';
    }
}

function findSidebarMarksLink() {
    let found = null;
    document.querySelectorAll('.m-menu__item a[href], #m_aside_left a[href]').forEach(a => {
        if (found) return;
        const rawHref = a.getAttribute('href') || '';
        if (!rawHref || rawHref === '#' || rawHref.startsWith('javascript:')) return;
        const r = normalizeFlexRoute(a.href);
        if (r === 'student/marks' || r === 'student/studentmarks') {
            found = a;
        }
    });
    return found;
}

function cacheSidebarMarksUrl() {
    if (window.ffIsCloudflareChallenge && window.ffIsCloudflareChallenge()) return;
    if (isLoginOrLoggedOutPage()) return;
    const marksLink = findSidebarMarksLink();
    if (marksLink && marksLink.href && marksLink.href.startsWith('https://flexstudent.nu.edu.pk/')) {
        if (_cachedMarksUrl === marksLink.href) return;
        _cachedMarksUrl = marksLink.href;
        try {
            chrome.storage.local.set({ ff_marks_url: marksLink.href });
        } catch (e) {}
    }
}

function isMarksPageRoute() {
    if (typeof window.ffIsMarksRoute === 'function') {
        return window.ffIsMarksRoute(location.href);
    }
    const route = normalizeFlexRoute(location.href);
    return route === 'student/marks' || route === 'student/studentmarks' || (route.includes('marks') && !route.includes('plo'));
}

function isLoginOrLoggedOutPage() {
    const path = (location.pathname + location.hash).toLowerCase();
    if (path.includes('/login')) return true;
    if (document.querySelector('.m-login')) return true;
    if (!document.querySelector('#m_aside_left, #m_header, #ff-root') && document.querySelector('form[action*="login" i], input[type="password"]')) {
        return true;
    }
    return false;
}

function clearPendingTutorialReplay() {
    try { sessionStorage.removeItem(FF_PENDING_TUTORIAL_KEY); } catch (e) {}
    window._ffReplayPending = false;
    if (window._ffPendingTutorialTimer) {
        clearTimeout(window._ffPendingTutorialTimer);
        window._ffPendingTutorialTimer = null;
    }
}

// Listener for messages from popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'REPLAY_TUTORIAL') {
        if (window.ffIsCloudflareChallenge && window.ffIsCloudflareChallenge()) {
            clearPendingTutorialReplay();
            sendResponse({ ok: false, reason: 'cloudflare' });
            return;
        }

        if (isLoginOrLoggedOutPage()) {
            clearPendingTutorialReplay();
            sendResponse({ ok: false, reason: 'not_logged_in' });
            return;
        }

        if (!ffUIEnabled) {
            clearPendingTutorialReplay();
            sendResponse({ ok: false, reason: 'ui_disabled' });
            return;
        }

        if (isMarksPageRoute()) {
            if (document.querySelector('#ff-root .ff-marks-empty-state')) {
                clearPendingTutorialReplay();
                sendResponse({ ok: false, reason: 'no_marks' });
                return;
            }

            const hasCoursePanels = Boolean(document.querySelector('#ff-root .ff-course-panel'));
            if (!hasCoursePanels) {
                const emptyAlert = document.querySelector('.m-alert--outline.alert-danger');
                if (emptyAlert && emptyAlert.textContent.includes('No Record Found')) {
                    sendResponse({ ok: false, reason: 'no_marks' });
                } else {
                    sendResponse({ ok: false, reason: 'marks_loading' });
                }
                return;
            }

            if (document.getElementById('ff-tutorial-overlay')) {
                sendResponse({ ok: true, status: 'already_open' });
                return;
            }

            clearPendingTutorialReplay();
            try {
                chrome.storage.local.set({ ff_tutorial_v2_status: 'in_progress' });
            } catch (e) {}
            if (window.ffRunTutorial) {
                window.ffRunTutorial();
                sendResponse({ ok: true, status: 'started' });
            } else {
                sendResponse({ ok: false, reason: 'not_on_marks' });
            }
            return;
        }

        // Not on Marks: if user is on an authenticated Flex portal page, navigate to Marks and auto-start
        const isAuthenticatedPortal = Boolean(document.querySelector('#m_aside_left, .m-page'));
        if (!isAuthenticatedPortal) {
            clearPendingTutorialReplay();
            sendResponse({ ok: false, reason: 'not_on_marks' });
            return;
        }

        try {
            sessionStorage.setItem(FF_PENDING_TUTORIAL_KEY, String(Date.now()));
        } catch (e) {}

        const marksLink = findSidebarMarksLink();
        if (marksLink && marksLink.href) {
            _cachedMarksUrl = marksLink.href;
        }

        sendResponse({ ok: true, status: 'navigating_to_marks' });
        setTimeout(() => {
            if (marksLink) {
                marksLink.click();
            } else {
                window.location.assign(_cachedMarksUrl || 'https://flexstudent.nu.edu.pk/');
            }
        }, 50);
    } else if (request.action === 'NEW_MARKS_DATA' || request.action === 'SYNC_COMPLETED') {
        if (request.action === 'SYNC_COMPLETED') {
            resetSyncButtonState();
            if (request.error) {
                ffShowToast('Could not sync marks right now. Please try again.', 'error');
                return;
            }
        }
        if (!ffUIEnabled || !isMarksPageRoute()) return;
        if (request.semId && request.semId === window._ffCurrentSemesterId && request.marksData) {
            // Background worker sent fresh data for the active semester
            // The raw background fetch lacks the lazy-loaded Grand Totals, so we graft them from the live DOM!
            document.querySelectorAll('tr.GrandtotalColumn').forEach(gtRow => {
                if (!gtRow.textContent.trim().match(/\d/)) return;
                const gtContainer = gtRow.closest('[id$="-Grand_Total_Marks"]') || gtRow.closest('table')?.closest('[id$="-Grand_Total_Marks"]');
                if (gtContainer) {
                    const code = gtContainer.id.split('-')[0].trim();
                    const targetCourse = request.marksData.find(c => c.courseName.includes(code));
                    if (targetCourse) {
                        const tds = Array.from(gtRow.querySelectorAll('td'));
                        const extractVal = (className, idx) => {
                            const el = gtRow.querySelector('.' + className);
                            const text = (el || tds[idx])?.textContent.trim() || '';
                            const match = text.match(/[-+]?[0-9]*\.?[0-9]+/);
                            return match ? parseFloat(match[0]) : null;
                        };
                        targetCourse.grandTotal = {
                            totalMarks: extractVal('GrandtotalColMarks', 0),
                            obtainedMarks: extractVal('GrandtotalObtMarks', 1),
                            classAverage: extractVal('GrandtotalClassAvg', 2),
                            min: extractVal('GrandtotalClassMin', 3),
                            max: extractVal('GrandtotalClassMax', 4),
                            stdDev: extractVal('GrandtotalClassStdDev', 5) || extractVal('GrandtotalClassStd', 5)
                        };
                    }
                }
            });
            
            // We hot-swap it without reloading the page!
            window._ffBackgroundMarksCache = request.marksData;
        }
        if (window.ffRunMarks) window.ffRunMarks(false);
    }
});

window.ffSyncPoller = null;
function startVisibilityAwarePolling() {
    if (window.ffIsCloudflareChallenge && window.ffIsCloudflareChallenge()) return;
    if (!ffUIEnabled) return;
    if (window.ffSyncPoller) clearInterval(window.ffSyncPoller);
    window.ffSyncPoller = setInterval(() => {
        if (!ffUIEnabled || document.visibilityState !== 'visible') return;
        if (isMarksPageRoute()) {
            try {
                chrome.runtime.sendMessage({ action: 'triggerBackgroundCheck' }).catch(()=>{});
            } catch(e){}
        }
    }, 4 * 60 * 1000); // 4 minutes
}
window.ffStartVisibilityAwarePolling = startVisibilityAwarePolling;


// ══════════════════════════════════════════════════════════════════════════
// 2. THEME & TOPBAR TOGGLE — Instant single-frame switch + topbar injection
// ══════════════════════════════════════════════════════════════════════════

function getThemeIconSvg(isDark) {
    if (isDark) {
        return `<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2"></path><path d="M12 20v2"></path><path d="m4.93 4.93 1.41 1.41"></path><path d="m17.66 17.66 1.41 1.41"></path><path d="M2 12h2"></path><path d="M20 12h2"></path><path d="m6.34 17.66-1.41 1.41"></path><path d="m19.07 4.93-1.41 1.41"></path></svg>`;
    }
    return `<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"></path></svg>`;
}

function ffShowToast(message, type = 'info') {
    document.querySelectorAll('.ff-toast').forEach(t => t.remove());
    const toast = document.createElement('div');
    toast.className = `ff-toast ff-toast-${type}`;
    toast.setAttribute('role', 'status');
    toast.textContent = message;
    document.body.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('open'));
    setTimeout(() => {
        toast.classList.remove('open');
        setTimeout(() => toast.remove(), 220);
    }, 3600);
}
window.ffShowToast = ffShowToast;

let _themeTransitionRaf = null;
let _themeTransitionTimeout = null;

// Theme switch: a circular reveal from wherever the click happened (View Transitions API).
let _ffLastPointer = null;
try { document.addEventListener('pointerdown', (e) => { _ffLastPointer = { x: e.clientX, y: e.clientY }; }, true); } catch (e) {}
function ffToggleTheme() {
    let reduce = false;
    try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
    if (typeof document.startViewTransition !== 'function' || reduce || document.hidden) return ffApplyThemeToggle();
    const p = _ffLastPointer || { x: window.innerWidth - 40, y: 30 };
    _ffLastPointer = null;
    const r = Math.hypot(Math.max(p.x, window.innerWidth - p.x), Math.max(p.y, window.innerHeight - p.y));
    const root = document.documentElement;
    root.classList.add('ff-vt-theme');
    let vt;
    try { vt = document.startViewTransition(() => ffApplyThemeToggle()); } catch (e) { root.classList.remove('ff-vt-theme'); return ffApplyThemeToggle(); }
    vt.ready.then(() => {
        root.animate(
            { clipPath: [`circle(0px at ${p.x}px ${p.y}px)`, `circle(${r}px at ${p.x}px ${p.y}px)`] },
            { duration: 620, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', pseudoElement: '::view-transition-new(root)' }
        );
    }).catch(() => {});
    vt.finished.finally(() => root.classList.remove('ff-vt-theme'));
}

function ffApplyThemeToggle() {
    if (_themeTransitionRaf) {
        cancelAnimationFrame(_themeTransitionRaf);
        _themeTransitionRaf = null;
    }
    if (_themeTransitionTimeout) {
        clearTimeout(_themeTransitionTimeout);
        _themeTransitionTimeout = null;
    }

    const removeLock = () => {
        const el = document.getElementById('ff-transition-lock');
        if (el) el.remove();
        _themeTransitionRaf = null;
        if (_themeTransitionTimeout) {
            clearTimeout(_themeTransitionTimeout);
            _themeTransitionTimeout = null;
        }
    };

    // Single-frame transition-lock: Temporarily suppress all transitions across the entire DOM
    let lock = document.getElementById('ff-transition-lock');
    if (!lock) {
        lock = document.createElement('style');
        lock.id = 'ff-transition-lock';
        lock.textContent = `
            *, *::before, *::after {
                -webkit-transition: none !important;
                -moz-transition: none !important;
                -o-transition: none !important;
                -ms-transition: none !important;
                transition: none !important;
            }
        `;
        (document.head || document.documentElement).appendChild(lock);
    }

    const nowDark = document.documentElement.classList.toggle('ff-dark');

    // Synchronize all theme switch buttons on the page
    document.querySelectorAll('.ff-theme-switch').forEach(btn => {
        btn.classList.toggle('dark', nowDark);
        const icon = btn.querySelector('.ff-theme-icon');
        if (icon) icon.innerHTML = getThemeIconSvg(nowDark);
        btn.title = nowDark ? 'Switch to Light Mode' : 'Switch to Dark Mode';
        btn.setAttribute('aria-label', btn.title);
    });

    // Force synchronous reflow so every element commits and renders in this exact single frame
    void (document.documentElement ? document.documentElement.offsetHeight : 0);

    // Re-enable normal UI transitions after paint flushes
    _themeTransitionRaf = requestAnimationFrame(() => {
        _themeTransitionRaf = requestAnimationFrame(removeLock);
    });

    // Fallback timer: guarantees removal within 200ms even if tab is switched/inactive
    _themeTransitionTimeout = setTimeout(removeLock, 200);

    // Persist theme state
    try { localStorage.setItem('ff_theme', nowDark ? 'dark' : 'light'); } catch (e) {}
    try {
        chrome.storage.sync.set({ ffTheme: nowDark ? 'dark' : 'light' }, () => {
            if (chrome.runtime.lastError) { /* ignore */ }
        });
    } catch (e) {
        console.warn('Inflex: Could not save theme state (Extension context invalidated). Please refresh the page.');
    }

    // Dispatch event for other components (e.g. recaptcha-themer)
    window.dispatchEvent(new CustomEvent('ff-theme-changed', { detail: { isDark: nowDark } }));
}
window.ffToggleTheme = ffToggleTheme;

// Follow theme / UI switches made from the toolbar popup (or another tab) live
try {
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'sync') return;
        if (changes.ffTheme && (changes.ffTheme.newValue === 'dark' || changes.ffTheme.newValue === 'light')) {
            const wantDark = changes.ffTheme.newValue === 'dark';
            if (document.documentElement.classList.contains('ff-dark') !== wantDark) ffToggleTheme();
        }
        if (changes.flexUiEnabled && typeof changes.flexUiEnabled.newValue === 'boolean') {
            const on = changes.flexUiEnabled.newValue;
            const sw = document.querySelector('#ff-topbar-controls .ff-switch');
            if (sw && on !== ffUIEnabled) sw.click();
        }
    });
} catch (e) {}

function ffEnsureBrandLogoLabel() {
    document.querySelectorAll('a.m-brand__logo-wrapper').forEach(a => {
        if (!a.getAttribute('aria-label')) a.setAttribute('aria-label', 'Flex Home');
    });
}

function ffScrollActiveSidebarItem() {
    const activeItem = document.querySelector('#m_aside_left .m-menu__item--active');
    if (activeItem && typeof activeItem.scrollIntoView === 'function') {
        try { activeItem.scrollIntoView({ block: 'nearest' }); } catch (e) {}
    }
}

function ffInjectTopbarToggle() {
    ffEnsureBrandLogoLabel();
    ffScrollActiveSidebarItem();
    if (window.ffIsCloudflareChallenge && window.ffIsCloudflareChallenge()) return;
    if (isLoginOrLoggedOutPage()) return;
    cacheSidebarMarksUrl();
    if (document.getElementById('ff-topbar-controls')) return;

    // Try multiple topbar nav selectors in priority order
    const nav = document.querySelector(
        '.m-topbar__nav.m-nav,' +
        '.m-topbar .m-nav,' +
        '#m_header_topbar .m-nav,' +
        '.m-topbar__nav'
    );
    
    if (!nav) {
        // Retry if not found (SPA might still be rendering)
        if (!window.ffTopbarRetry) {
            let retryCount = 0;
            window.ffTopbarRetry = setInterval(() => {
                retryCount++;
                if (retryCount > 30 || isLoginOrLoggedOutPage()) { // 15 seconds max or logged out
                    clearInterval(window.ffTopbarRetry);
                    window.ffTopbarRetry = null;
                    return;
                }
                if (document.getElementById('ff-topbar-controls')) {
                    clearInterval(window.ffTopbarRetry);
                    window.ffTopbarRetry = null;
                } else if (document.querySelector('.m-topbar__nav.m-nav, .m-topbar .m-nav, #m_header_topbar .m-nav, .m-topbar__nav')) {
                    clearInterval(window.ffTopbarRetry);
                    window.ffTopbarRetry = null;
                    ffInjectTopbarToggle();
                }
            }, 500);
        }
        return;
    }

    const wrapper = document.createElement('li');
    wrapper.id = 'ff-topbar-controls';
    wrapper.className = 'm-nav__item ff-topbar-controls';

    // ── UI Toggle (Inflex on / Original off) ────────────────────────────
    const sw = document.createElement('button');
    sw.type = 'button';
    sw.className = 'ff-switch' + (ffUIEnabled ? ' on' : '');
    sw.title = ffUIEnabled ? 'Switch to Original UI' : 'Switch to Inflex UI';
    sw.setAttribute('role', 'switch');
    sw.setAttribute('aria-checked', String(ffUIEnabled));
    sw.setAttribute('aria-label', sw.title);
    const iconUrl = chrome.runtime.getURL('assets/icons/inflex-logo-dark.svg');
    sw.innerHTML = `<span class="ff-switch-thumb"><img src="${iconUrl}" width="10" height="10" alt=""></span>`;
    sw.addEventListener('click', () => {
        ffUIEnabled = !ffUIEnabled;
        sw.classList.toggle('on', ffUIEnabled);
        sw.title = ffUIEnabled ? 'Switch to Original UI' : 'Switch to Inflex UI';
        sw.setAttribute('aria-checked', String(ffUIEnabled));
        sw.setAttribute('aria-label', sw.title);
        
        localStorage.setItem('ff_ui_enabled', ffUIEnabled);
        
        // ONLY the storage call goes in the try-catch
        try {
            chrome.storage.sync.set({ flexUiEnabled: ffUIEnabled }, () => {
                if (chrome.runtime.lastError) { /* ignore */ }
            });
        } catch (e) {
            console.warn('Inflex: Could not save UI state (Extension context invalidated). Please refresh the page.');
        }
        if (!ffUIEnabled) {
            if (window.ffSetUiEnabled) {
                window.ffSetUiEnabled(false);
            } else {
                document.getElementById('ff-root')?.remove();
                document.documentElement.classList.remove('ff-veil-native', 'ff-enabled');
                document.querySelectorAll('[data-ff-hidden]').forEach(el => {
                    el.style.display = '';
                    delete el.dataset.ffHidden;
                });
                window.ffSyncSidebarState && window.ffSyncSidebarState();
            }
        } else {
            document.documentElement.classList.add('ff-enabled');
            if (window.ffSetUiEnabled) {
                window.ffSetUiEnabled(true);
            } else {
                const url = location.href.toLowerCase();
                if (url.includes('marks'))      window.ffRunMarks      && window.ffRunMarks();
                else if (url.includes('transcript')) window.ffRunTranscript && window.ffRunTranscript();
                else if (url.includes('attendance')) window.ffRunAttendance && window.ffRunAttendance();
                window.ffInjectSidebarToggle && window.ffInjectSidebarToggle();
            }
        }
    });

    // ── Theme Toggle (Sun / Moon SVG) ────────────────────────────────────
    const isDark = document.documentElement.classList.contains('ff-dark');
    const themeBtn = document.createElement('button');
    themeBtn.type = 'button';
    themeBtn.className = 'ff-theme-switch' + (isDark ? ' dark' : '');
    themeBtn.title = isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode';
    themeBtn.setAttribute('aria-label', themeBtn.title);
    themeBtn.innerHTML = `<span class="ff-theme-icon" aria-hidden="true">${getThemeIconSvg(isDark)}</span>`;
    themeBtn.addEventListener('click', () => {
        ffToggleTheme();
    });

    const swLabel = document.createElement('span');
    swLabel.className = 'ff-switch-label';
    swLabel.textContent = 'Inflex';
    swLabel.setAttribute('aria-hidden', 'true');

    wrapper.appendChild(swLabel);
    wrapper.appendChild(sw);
    wrapper.appendChild(themeBtn);
    nav.prepend(wrapper);
}
window.ffInjectTopbarToggle = ffInjectTopbarToggle;

// ══════════════════════════════════════════════════════════════════════════
// 2.5. LOGIN PAGE TOGGLE & RECAPTCHA THEMING
// ══════════════════════════════════════════════════════════════════════════

function ffInjectLoginToggle() {
    if (!window.location.pathname.toLowerCase().includes('/login')) return;
    if (document.getElementById('ff-login-theme-toggle')) return;

    const isDark = document.documentElement.classList.contains('ff-dark');
    const themeBtn = document.createElement('button');
    themeBtn.type = 'button';
    themeBtn.id = 'ff-login-theme-toggle';
    themeBtn.className = 'ff-theme-switch ff-login-theme-switch' + (isDark ? ' dark' : '');
    themeBtn.title = isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode';
    themeBtn.setAttribute('aria-label', themeBtn.title);
    themeBtn.innerHTML = `<span class="ff-theme-icon" aria-hidden="true">${getThemeIconSvg(isDark)}</span>`;
    
    themeBtn.addEventListener('click', () => {
        ffToggleTheme();
    });

    document.body.appendChild(themeBtn);
}
window.ffInjectLoginToggle = ffInjectLoginToggle;

function ffInjectRecaptchaThemer() {
    if (!window.location.pathname.toLowerCase().includes('/login')) return;

    // Inject main-world script to intercept grecaptcha
    const script = document.createElement('script');
    script.src = chrome.runtime.getURL('src/content/recaptcha-themer.js');
    (document.head || document.documentElement).appendChild(script);

    // DOM Observer for existing/new recaptcha elements
    const observer = new MutationObserver((mutations) => {
        const isDark = document.documentElement.classList.contains('ff-dark');
        if (!isDark) return;
        
        let shouldReset = false;
        mutations.forEach(m => {
            if (m.target && m.target.nodeType === 1 && m.target.closest && m.target.closest('.g-recaptcha')) return;
            m.addedNodes.forEach(n => {
                if (n.nodeType === 1) {
                    if (n.classList && n.classList.contains('g-recaptcha')) {
                        if (!n.hasAttribute('data-theme')) {
                            n.setAttribute('data-theme', 'dark');
                            shouldReset = true;
                        }
                    } else if (n.querySelectorAll) {
                        n.querySelectorAll('.g-recaptcha:not([data-theme="dark"])').forEach(el => {
                            el.setAttribute('data-theme', 'dark');
                            shouldReset = true;
                        });
                    }
                }
            });
        });
        
        if (shouldReset) {
             window.dispatchEvent(new CustomEvent('ff-theme-changed', { detail: { isDark: true } }));
        }
    });

    observer.observe(document.body, { childList: true, subtree: true });
    window.ffRecaptchaObserver = observer;
}
window.ffInjectRecaptchaThemer = ffInjectRecaptchaThemer;

// ══════════════════════════════════════════════════════════════════════════
// 2.6. POST-LOGIN UPDATE ANNOUNCEMENT NOTE (v3.0)
// ══════════════════════════════════════════════════════════════════════════

// ── Release note pop-up ──────────────────────────────────────────────────
// Edit this block for each release. Bump `storageKey` so everyone sees the
// new note once; "Got it" hides it for good, "Later" folds it into a small tab.
const FF_UPDATE_CONFIG = {
    versionKey: 'v400',
    storageKey: 'ff_update_v400_note_dismissed',
    version: '4.0',
    eyebrow: 'Release notes',
    title: 'Inflex, redrawn.',
    intro: 'A new design for every page, plus a few things you asked for:',
    highlights: [
        { title: 'One clean system', desc: 'One typeface, one blue, a proper grid. Light and dark both rebuilt, the sign-in page too.' },
        { title: 'Things move now', desc: 'Pages slide in, numbers count up, and the sidebar folds its sections like a stack.' },
        { title: 'Share your week', desc: 'Timetable, exam schedule and free rooms as an image, a calendar file or plain text, or straight to WhatsApp.' },
        { title: 'Kind jokes', desc: 'Fresh lines on every attendance row, and one-liners on Marks and Transcript.' },
        { title: 'Straight from FlexPro', desc: 'Relative grading on the class mean, the official FAST timetable with exact class times, and exam date sheets.' }
    ],
    signature: '— Sachal',
    feedbackUrl: (globalThis.INFLEX_CONFIG && globalThis.INFLEX_CONFIG.FEEDBACK_URL) || 'https://github.com/Sachal2508/Inflex/issues/new'
};

function ffInjectUpdateNote() {
    if (window.ffIsCloudflareChallenge && window.ffIsCloudflareChallenge()) return;
    if (isLoginOrLoggedOutPage()) return;
    if (document.getElementById('ff-update-note')) return;

    const markUrl = (() => { try { return chrome.runtime.getURL('assets/icons/inflex-mark.svg'); } catch (e) { return ''; } })();

    const showNote = (startCollapsed) => {
        if (document.getElementById('ff-update-note')) return;

        const note = document.createElement('div');
        note.id = 'ff-update-note';
        note.className = 'ff-update-note ' + (startCollapsed ? 'ff-pill-collapsed' : 'ff-pill-expanded');
        note.setAttribute('role', 'dialog');
        note.setAttribute('aria-label', `Inflex ${FF_UPDATE_CONFIG.version} release notes`);

        const listItemsHtml = FF_UPDATE_CONFIG.highlights
            .map((h, n) => `<li><span class="ff-note-num">${n + 1}</span><span><strong>${h.title}</strong>${h.desc}</span></li>`)
            .join('');

        note.innerHTML = `
            <button type="button" class="ff-note-pill-bar" id="ff-note-pill-bar" style="${startCollapsed ? '' : 'display:none;'}">
                ${markUrl ? `<img class="ff-note-mark" src="${markUrl}" alt="">` : ''}
                <span class="ff-note-pill-text">Inflex ${FF_UPDATE_CONFIG.version} is here</span>
                <span class="ff-note-pill-cta">Read &rarr;</span>
            </button>
            <div class="ff-note-card-body" id="ff-note-card-body" style="${startCollapsed ? 'display:none;' : ''}">
                <div class="ff-note-header">
                    ${markUrl ? `<img class="ff-note-mark" src="${markUrl}" alt="">` : ''}
                    <span class="ff-note-badge">${FF_UPDATE_CONFIG.eyebrow} <b>v${FF_UPDATE_CONFIG.version}</b></span>
                    <button type="button" class="ff-note-close" title="Later" aria-label="Fold release notes" id="ff-note-close-btn">&minus;</button>
                </div>
                <h3 class="ff-note-title">${FF_UPDATE_CONFIG.title}</h3>
                <p class="ff-note-subtitle">${FF_UPDATE_CONFIG.intro}</p>
                <ol class="ff-note-list">${listItemsHtml}</ol>
                <p class="ff-note-sign">${FF_UPDATE_CONFIG.signature}</p>
                <div class="ff-note-actions">
                    <button type="button" class="ff-note-btn-gotit" id="ff-note-got-it-btn">Got it</button>
                    <a href="${FF_UPDATE_CONFIG.feedbackUrl}" target="_blank" rel="noopener noreferrer" class="ff-note-btn-primary">Send feedback</a>
                </div>
            </div>
        `;

        const pillBar = note.querySelector('#ff-note-pill-bar');
        const cardBody = note.querySelector('#ff-note-card-body');
        const closeBtn = note.querySelector('#ff-note-close-btn');
        const gotItBtn = note.querySelector('#ff-note-got-it-btn');

        const expand = () => {
            pillBar.style.display = 'none';
            cardBody.style.display = 'block';
            note.classList.remove('ff-pill-collapsed');
            note.classList.add('ff-pill-expanded');
        };
        const collapse = () => {
            cardBody.style.display = 'none';
            pillBar.style.display = '';
            note.classList.remove('ff-pill-expanded');
            note.classList.add('ff-pill-collapsed');
            try { sessionStorage.setItem(FF_UPDATE_CONFIG.storageKey + '_folded', '1'); } catch (e) {}
        };
        if (pillBar) pillBar.addEventListener('click', expand);
        if (closeBtn) closeBtn.addEventListener('click', (e) => { e.stopPropagation(); collapse(); });

        const dismiss = (e) => {
            if (e) e.stopPropagation();
            note.classList.add('ff-note-out');
            setTimeout(() => {
                if (note.parentNode) note.remove();
            }, 220);
            try {
                chrome.storage.local.set({ [FF_UPDATE_CONFIG.storageKey]: true });
            } catch (err) {
                sessionStorage.setItem(FF_UPDATE_CONFIG.storageKey, '1');
            }
        };
        if (gotItBtn) gotItBtn.addEventListener('click', dismiss);
        note.addEventListener('keydown', (e) => { if (e.key === 'Escape' && note.classList.contains('ff-pill-expanded')) collapse(); });

        document.body.appendChild(note);
    };

    let folded = false;
    try { folded = sessionStorage.getItem(FF_UPDATE_CONFIG.storageKey + '_folded') === '1'; } catch (e) {}
    try {
        chrome.storage.local.get([FF_UPDATE_CONFIG.storageKey, 'ff_tutorial_v2_status'], (res) => {
            if (res && res[FF_UPDATE_CONFIG.storageKey]) return;
            // Don't stack on top of the first-run tour
            const tourRunning = res && res.ff_tutorial_v2_status === 'in_progress';
            showNote(folded || tourRunning);
        });
    } catch (e) {
        if (!sessionStorage.getItem(FF_UPDATE_CONFIG.storageKey)) {
            showNote(folded);
        }
    }
}
window.ffInjectUpdateNote = ffInjectUpdateNote;

// ══════════════════════════════════════════════════════════════════════════
// 2.7. RETRACTABLE DESKTOP SIDEBAR
// ══════════════════════════════════════════════════════════════════════════

const FF_SIDEBAR_STORAGE_KEY = 'ff_sidebar_collapsed';
const FF_SIDEBAR_FIXED_KEY = 'ff_sidebar_fixed_mode';
let _ffSidebarAnimTimer = null;
let _ffSidebarResizeTimer = null;
let _ffSidebarListenersBound = false;

function measureAndConfigureSidebar() {
    const aside = document.getElementById('m_aside_left');
    if (!aside) {
        document.getElementById('ff-sidebar-toggle')?.remove();
        return null;
    }

    const root = document.documentElement;
    const computed = window.getComputedStyle(aside);
    const isFixed = computed.position === 'fixed' || document.body.classList.contains('m-aside-left--fixed');
    root.classList.toggle('ff-sidebar-fixed-mode', isFixed);
    try {
        localStorage.setItem(FF_SIDEBAR_FIXED_KEY, String(isFixed));
    } catch (e) {}

    if (window.innerWidth >= 1025) {
        const w = aside.offsetWidth;
        if (w >= 60 && w <= 400) {
            root.style.setProperty('--ff-sidebar-width', w + 'px');
        }
    }

    return aside;
}

function ffSyncSidebarState() {
    const aside = document.getElementById('m_aside_left');
    const btn = document.getElementById('ff-sidebar-toggle');
    const root = document.documentElement;
    const isDesktop = window.innerWidth >= 1025;
    const effectiveCollapsed = Boolean(
        isDesktop &&
        root.classList.contains('ff-enabled') &&
        root.classList.contains('ff-sidebar-collapsed')
    );

    if (aside) {
        aside.inert = effectiveCollapsed;
    }

    if (btn) {
        const label = effectiveCollapsed ? 'Expand sidebar' : 'Collapse sidebar';
        btn.setAttribute('aria-expanded', String(!effectiveCollapsed));
        btn.setAttribute('aria-label', label);
        btn.title = label;
    }
}
window.ffSyncSidebarState = ffSyncSidebarState;

function ffToggleSidebar(forceCollapsed) {
    const root = document.documentElement;
    if (window.innerWidth < 1025 || !root.classList.contains('ff-enabled')) return;
    if (!measureAndConfigureSidebar()) return;

    const nextCollapsed = typeof forceCollapsed === 'boolean'
        ? forceCollapsed
        : !root.classList.contains('ff-sidebar-collapsed');

    if (_ffSidebarAnimTimer) {
        clearTimeout(_ffSidebarAnimTimer);
        _ffSidebarAnimTimer = null;
    }

    root.classList.add('ff-sidebar-animating');
    void root.offsetHeight;
    root.classList.toggle('ff-sidebar-collapsed', nextCollapsed);

    try {
        localStorage.setItem(FF_SIDEBAR_STORAGE_KEY, String(nextCollapsed));
    } catch (e) {}

    ffSyncSidebarState();

    _ffSidebarAnimTimer = setTimeout(() => {
        root.classList.remove('ff-sidebar-animating');
        _ffSidebarAnimTimer = null;
        window.dispatchEvent(new Event('resize'));
    }, 310);
}

function ffInjectSidebarToggle() {
    if (window.ffIsCloudflareChallenge && window.ffIsCloudflareChallenge()) return;
    if (isLoginOrLoggedOutPage()) return;

    const aside = measureAndConfigureSidebar();
    if (!aside) return;

    const root = document.documentElement;
    if (root.classList.contains('ff-enabled')) {
        try {
            const savedCollapsed = localStorage.getItem(FF_SIDEBAR_STORAGE_KEY) === 'true';
            root.classList.toggle('ff-sidebar-collapsed', savedCollapsed);
        } catch (e) {}
    }

    if (!document.getElementById('ff-sidebar-toggle')) {
        const btn = document.createElement('button');
        btn.id = 'ff-sidebar-toggle';
        btn.type = 'button';
        btn.setAttribute('aria-controls', 'm_aside_left');
        btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"></polyline></svg>';
        btn.addEventListener('click', (e) => {
            ffToggleSidebar();
            if (e.detail > 0) btn.blur();
        });
        document.body.appendChild(btn);
    }

    if (!_ffSidebarListenersBound) {
        _ffSidebarListenersBound = true;
        window.addEventListener('resize', () => {
            if (_ffSidebarResizeTimer) clearTimeout(_ffSidebarResizeTimer);
            _ffSidebarResizeTimer = setTimeout(() => {
                _ffSidebarResizeTimer = null;
                if (window.innerWidth >= 1025) {
                    measureAndConfigureSidebar();
                }
                ffSyncSidebarState();
            }, 120);
        });
    }

    ffSyncSidebarState();
}
window.ffInjectSidebarToggle = ffInjectSidebarToggle;

// ══════════════════════════════════════════════════════════════════════════
// 3. SHARED HELPERS
// ══════════════════════════════════════════════════════════════════════════

// HTML escape helper — prevents XSS from DOM-sourced strings
const _ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function esc(str) {
    return String(str).replace(/[&<>"']/g, c => _ESC_MAP[c]);
}

// Stable ID helper — strips characters invalid in HTML id attributes
function safeId(str) {
    return String(str).replace(/[^a-zA-Z0-9_-]/g, '_');
}

// Grade badge colours live in styles.css, keyed by data-grade-tier (see getGradeTierKey)

function getGradeTierKey(grade) {
    const g = (grade || '').toUpperCase().trim();
    if (g === 'A+' || g === 'A' || g === 'A-') return 'a';
    if (g === 'B+' || g === 'B' || g === 'B-') return 'b';
    if (g === 'C+' || g === 'C' || g === 'C-') return 'c';
    if (g === 'D+' || g === 'D' || g === 'F' || g === 'U') return 'd';
    if (g === 'S') return 's';
    return 'i';
}

// Non-GPA grades — excluded from SGPA/CGPA calculation (pass/fail, non-credit, incomplete, withdrawn)
const NON_GPA_GRADES = new Set(['-', 'I', 'W', 'NC', 'S', 'U']);

// Dynamic non-credit course registry (populated from transcript portal metadata & persisted in storage)
let _ncCache = {};

function isNonCreditCourse(c) {
    if (!c) return false;
    const type = (c.type || '').replace(/[-_]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
    const remarks = (c.remarks || '').replace(/[-_]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
    const grade = (c.grade || '').trim().toUpperCase();
    const name = (c.name || c.courseName || '').replace(/\s+/g, ' ').trim().toUpperCase();
    const rawCode = (c.code || '').trim().toUpperCase();
    const code = rawCode || ((c.name || c.courseName || '').match(/([A-Z]{2,4}\d{4})/i) || [])[1]?.toUpperCase() || '';

    // 1. Explicit Portal Type column flags
    if (type.includes('NON CREDIT') || type === 'NC' || type === 'AUDIT') return true;

    // 2. Explicit Portal Remarks column flags
    if (/\bNC\b/.test(remarks) || remarks.includes('NON CREDIT')) return true;

    // 3. Explicit Portal Grade flags (S = Satisfactory, U = Unsatisfactory, NC = Non-Credit)
    if (grade === 'S' || grade === 'U' || grade === 'NC') return true;

    // 4. Explicit 0 Credit Hours or 'NC' in CrdHrs
    const rawCr = c.crhrs ?? c.cr;
    if (rawCr !== undefined && rawCr !== null && rawCr !== '') {
        const parsed = parseFloat(rawCr);
        if (parsed === 0 || (typeof rawCr === 'string' && rawCr.toUpperCase() === 'NC')) return true;
    }

    // 5. Course heading / text markers on Marks page (e.g. "Course (NC)" or "Course (Non-Credit)")
    if (name.includes('(NC)') || name.includes('(NON-CREDIT)') || name.includes('(NON CREDIT)') || name.includes('NON-CREDIT') || name.includes('NON CREDIT')) return true;

    // 6. Registered in transcript non-credit cache
    if (code && _ncCache[code]) return true;

    return false;
}

function isGpaGrade(grade, remarks, type, course) {
    const g = (grade || '').trim().toUpperCase();
    if (!g || NON_GPA_GRADES.has(g)) return false;
    if (isNonCreditCourse(course || { grade, remarks, type })) return false;
    return true;
}

// GPA tiers (for projection)
const GPA_TIERS = [
    { label: 'A+',  gpa: 4.00, pct: 90 },
    { label: 'A',   gpa: 4.00, pct: 86 },
    { label: 'A-',  gpa: 3.67, pct: 82 },
    { label: 'B+',  gpa: 3.33, pct: 78 },
    { label: 'B',   gpa: 3.00, pct: 74 },
    { label: 'B-',  gpa: 2.67, pct: 70 },
    { label: 'C+',  gpa: 2.33, pct: 66 },
    { label: 'C',   gpa: 2.00, pct: 62 },
    { label: 'C-',  gpa: 1.67, pct: 58 },
    { label: 'D+',  gpa: 1.33, pct: 54 },
    { label: 'D',   gpa: 1.00, pct: 50 },
    { label: 'F',   gpa: 0.00, pct: 0  },
];
function pctToGrade(pct) {
    const rounded = Math.round(pct);
    return GPA_TIERS.find(t => rounded >= t.pct) || GPA_TIERS[GPA_TIERS.length - 1];
}

function mountRoot() {
    let root = document.getElementById('ff-root');
    if (root) root.remove();
    root = document.createElement('div');
    root.id = 'ff-root';
    // Check each selector separately: .m-body is an ancestor of .m-content, so a
    // combined selector would match .m-body first and leave native content beside #ff-root.
    const content = document.querySelector('.m-content') || document.querySelector('#m-content') || document.querySelector('.m-body');
    if (content) content.prepend(root);
    else document.body.appendChild(root);
    return root;
}

function hideNative() {
    document.querySelectorAll('.m-portlet, .m-subheader, .m-alert').forEach(el => {
        if (!el.closest('#ff-root')) {
            el.dataset.ffHidden = '1';
            el.style.display = 'none';
        }
    });
    // Native semester <select> (Marks/Attendance) sits outside .m-portlet. Hide its
    // wrapper but keep the select in the DOM so form submission still works.
    const sem = document.querySelector('select#SemId');
    const semWrap = sem && (sem.closest('.row') || sem.closest('form'));
    const existingRoot = document.getElementById('ff-root');
    const contentHost = document.querySelector('.m-content') || document.querySelector('#m-content') || document.querySelector('.m-body');
    if (semWrap && !semWrap.closest('#ff-root') && (!existingRoot || !semWrap.contains(existingRoot)) && (!contentHost || !semWrap.contains(contentHost))) {
        semWrap.dataset.ffHidden = '1';
        semWrap.style.display = 'none';
    }
}

// Credit-hour & CGPA baseline caches for attendance & GPA planner (scoped per student)
let _crCache = {};
let _cgpaBaseline = null;
let _activeStudentScope = null;
let _crCacheLoaded = false;
let _crCacheLoadPromise = null;
let _ghostTranscriptPromise = null;
const _ghostFetchedUrls = new Set();

function resetStudentMemoryCachesIfChanged() {
    const curSid = typeof getCurrentStudentId === 'function' ? getCurrentStudentId() : null;
    if (curSid && _activeStudentScope && curSid !== _activeStudentScope) {
        _crCache = {};
        _ncCache = {};
        _cgpaBaseline = null;
        _crCacheLoaded = false;
        _crCacheLoadPromise = null;
        _ghostFetchedUrls.clear();
        _activeStudentScope = curSid;
        return true;
    }
    if (curSid && !_activeStudentScope) {
        _activeStudentScope = curSid;
    }
    return false;
}

function resolveStudentCacheKey() {
    const curSid = typeof getCurrentStudentId === 'function' ? getCurrentStudentId() : null;
    return curSid || _activeStudentScope || 'default';
}

function normalizeCourseCode(raw) {
    const cleaned = String(raw || '').replace(/[\s-]+/g, '').trim().toUpperCase();
    const m = cleaned.match(/([A-Z]{2,4}\d{4})/);
    return m ? m[1] : '';
}

window.ffGetCreditHours = (code) => {
    const key = normalizeCourseCode(code);
    return key && _crCache[key] !== undefined ? _crCache[key] : null;
};

function dispatchCreditCacheUpdated() {
    try {
        window.dispatchEvent(new CustomEvent('ff-credit-cache-updated'));
    } catch (e) {}
}

function persistCreditAndNcCaches() {
    try {
        const sid = resolveStudentCacheKey();
        chrome.storage.local.get(['ff_student_caches'], (res) => {
            const allCaches = (res && res.ff_student_caches && typeof res.ff_student_caches === 'object')
                ? res.ff_student_caches
                : {};
            allCaches[sid] = {
                ...(allCaches[sid] || {}),
                creditCache: _crCache,
                ncCache: _ncCache
            };
            const payload = { ff_student_caches: allCaches };
            if (sid !== 'default') payload.ff_active_student_id = sid;
            chrome.storage.local.set(payload);
        });
    } catch (e) {}
}

function gradeToPoints(grade) {
    const g = (grade || '').trim().toUpperCase();
    const match = GPA_TIERS.find(t => t.label === g);
    return match ? match.gpa : null;
}

function buildCgpaBaselineFromCourseList(courseEntries) {
    const courses = {};
    (courseEntries || []).forEach(c => {
        if (!c) return;
        const code = normalizeCourseCode(c.code || c.name || c.courseName);
        const cr = parseFloat(c.crhrs ?? c.cr);
        const grade = (c.grade || '').trim().toUpperCase();
        const remarks = (c.remarks || '').trim().toUpperCase();
        const type = (c.type || '').trim().toUpperCase();
        if (!code || !(cr > 0) || cr > 12) return;
        if (!isGpaGrade(grade, remarks, type, { ...c, code })) return;

        const parsedPts = parseFloat(c.points);
        const pts = !isNaN(parsedPts) ? parsedPts : gradeToPoints(grade);
        if (pts === null || isNaN(pts) || pts < 0 || pts > 4.01) return;

        // Deduplicate by course code, keeping the latest finalized attempt
        courses[code] = { cr, pts };
    });

    let totalPoints = 0;
    let totalCrHrs = 0;
    Object.values(courses).forEach(entry => {
        totalPoints += entry.pts * entry.cr;
        totalCrHrs += entry.cr;
    });

    return {
        version: 1,
        courses,
        totalPoints,
        totalCrHrs,
        updatedAt: Date.now()
    };
}

function computeTranscriptSemesterMetrics(semesters) {
    const latestGpaCourses = new Map();
    const earnedCourses = new Set();
    const attemptCounts = new Map();
    let runningCalcAttempted = 0;

    (semesters || []).forEach(sem => {
        if (!sem || !Array.isArray(sem.courses)) return;
        let semPoints = 0;
        let semGpaCrHrs = 0;
        let semAttemptedCr = 0;
        let semEarnedCr = 0;

        sem.courses.forEach(c => {
            if (!c) return;
            const cr = parseFloat(c.crhrs) || 0;
            const parsedPts = parseFloat(c.points);
            const grade = (c.grade || '').trim().toUpperCase();
            const remarks = (c.remarks || '').trim().toUpperCase();
            const type = (c.type || '').trim().toUpperCase();
            const isNC = isNonCreditCourse(c);
            const isWithdrawn = grade === 'W';
            const code = normalizeCourseCode(c.code || c.name || c.courseName);
            const pts = !isNaN(parsedPts) ? parsedPts : (gradeToPoints(grade) ?? 0);

            const prevAttempts = code ? (attemptCounts.get(code) || 0) : 0;
            const remarkNumMatch = remarks.match(/\bR(?:EPEAT)?[-\s]?(\d+)\b/);
            const remarkRepeat = remarkNumMatch ? parseInt(remarkNumMatch[1], 10) : (/\bREPEAT\b/.test(remarks) ? 1 : 0);
            const repeatCount = !isWithdrawn ? Math.max(prevAttempts, remarkRepeat) : remarkRepeat;
            c._isRepeat = repeatCount > 0;
            c._repeatCount = repeatCount;
            if (code && !isWithdrawn) {
                attemptCounts.set(code, prevAttempts + 1);
            }

            if (cr > 0 && !isNC && !isWithdrawn) {
                semAttemptedCr += cr;
            }

            const isPassed = cr > 0 && !isNC && !isWithdrawn && grade !== 'F' && grade !== 'FA' && grade !== 'I' && grade !== 'U' && grade !== 'NC' && grade !== '-' && grade !== '—' && grade !== '';
            if (isPassed) {
                semEarnedCr += cr;
                if (code) earnedCourses.add(`${code}:${cr}`);
            }

            // Deduplicate repeated courses in cumulative CGPA by keeping the latest attempt
            if (cr > 0 && isGpaGrade(grade, remarks, type, c)) {
                semPoints += pts * cr;
                semGpaCrHrs += cr;
                const key = code || `${c.code || ''}_${c.name || ''}`;
                latestGpaCourses.set(key, { cr, pts });
            }
        });

        let runningPoints = 0;
        let runningGpaCrHrs = 0;
        latestGpaCourses.forEach(entry => {
            runningPoints += entry.pts * entry.cr;
            runningGpaCrHrs += entry.cr;
        });

        let runningCalcEarned = 0;
        earnedCourses.forEach(token => {
            const parts = token.split(':');
            runningCalcEarned += parseFloat(parts[parts.length - 1]) || 0;
        });

        runningCalcAttempted += semAttemptedCr;

        sem.sgpa = semGpaCrHrs > 0 ? (semPoints / semGpaCrHrs).toFixed(2) : '—';
        sem.cgpa = runningGpaCrHrs > 0 ? (runningPoints / runningGpaCrHrs).toFixed(2) : '—';
        sem.gpaCrHrs = semGpaCrHrs;
        sem.semCrHrs = semAttemptedCr;
        sem.semEarnedCrHrs = semEarnedCr;
        sem.cumCrHrs = (sem.portalCrAtt !== null && sem.portalCrAtt !== undefined) ? sem.portalCrAtt : runningCalcAttempted;
        sem.cumEarnedCrHrs = (sem.portalCrErnd !== null && sem.portalCrErnd !== undefined) ? sem.portalCrErnd : runningCalcEarned;
    });

    return semesters;
}

function persistCgpaBaseline(baseline) {
    if (!baseline || typeof baseline.courses !== 'object') return;
    _cgpaBaseline = baseline;
    try {
        const sid = resolveStudentCacheKey();
        chrome.storage.local.get(['ff_student_caches'], (res) => {
            const allCaches = (res && res.ff_student_caches && typeof res.ff_student_caches === 'object')
                ? res.ff_student_caches
                : {};
            allCaches[sid] = {
                ...(allCaches[sid] || {}),
                cgpaBaseline: baseline
            };
            const payload = { ff_student_caches: allCaches };
            if (sid !== 'default') payload.ff_active_student_id = sid;
            chrome.storage.local.set(payload);
        });
    } catch (e) {}
}

function applyCourseCreditEntry(c) {
    if (!c) return false;
    const upperCode = normalizeCourseCode(c.code || c.name || c.courseName);
    if (!upperCode) return false;

    const cr = parseFloat(c.crhrs);
    const grade = (c.grade || '').trim().toUpperCase();
    const isNC = isNonCreditCourse({ ...c, code: upperCode });

    if (isNC) {
        _crCache[upperCode] = (!isNaN(cr) && cr > 0) ? cr : 0;
        _ncCache[upperCode] = true;
        return true;
    }
    if (!isNaN(cr) && cr > 0 && cr <= 12 && grade !== 'NC' && grade !== 'S' && grade !== 'U') {
        _crCache[upperCode] = cr;
        _ncCache[upperCode] = false;
        return true;
    }
    return false;
}

function extractCreditHoursFromDoc(doc) {
    if (!doc) return 0;
    let updatedCount = 0;
    let foundTranscriptTable = false;
    const baselineEntries = [];
    const tables = doc.querySelectorAll('table');
    tables.forEach(table => {
        const rows = Array.from(table.querySelectorAll('tr'));
        let headerRowIdx = -1;
        let hCells = [];
        let codeIdx = -1;
        let crIdx = -1;

        for (let i = 0; i < Math.min(rows.length, 5); i++) {
            const cells = Array.from(rows[i].querySelectorAll('th, td'))
                .map(cell => cell.textContent.replace(/\s+/g, ' ').trim().toLowerCase());
            const cIdx = cells.findIndex(h => h === 'code' || h === 'course code');
            const hCrIdx = cells.findIndex(h =>
                h === 'crdhrs' || h === 'credit hours' || h === 'credits' ||
                h.includes('cr.') || h.includes('crd') || h.includes('credit') || /\bcr\b/.test(h)
            );
            if (cIdx !== -1 && hCrIdx !== -1) {
                headerRowIdx = i;
                hCells = cells;
                codeIdx = cIdx;
                crIdx = hCrIdx;
                break;
            }
        }
        if (headerRowIdx === -1) return;
        foundTranscriptTable = true;

        const exactNameIdx = hCells.findIndex(h => h === 'course name' || h === 'course title' || h === 'course');
        const nameIdx = exactNameIdx !== -1 ? exactNameIdx : hCells.findIndex((h, idx) => idx !== codeIdx && h.includes('course'));
        const gradeIdx = hCells.indexOf('grade');
        const pointsIdx = hCells.findIndex(h => h === 'points' || h.includes('point'));
        const typeIdx = hCells.findIndex(h => h === 'type' || h.includes('type'));
        const remarksIdx = hCells.findIndex(h => h === 'remarks' || h.includes('remark'));

        const readCell = (tds, idx) => (idx >= 0 && tds[idx])
            ? tds[idx].textContent.replace(/\s+/g, ' ').trim()
            : '';

        for (let i = headerRowIdx + 1; i < rows.length; i++) {
            const tds = rows[i].querySelectorAll('td');
            if (tds.length <= Math.max(codeIdx, crIdx)) continue;
            const code = readCell(tds, codeIdx);
            const crhrs = readCell(tds, crIdx);
            if (!code || !crhrs) continue;

            const entry = {
                code,
                name: readCell(tds, nameIdx),
                grade: readCell(tds, gradeIdx),
                points: readCell(tds, pointsIdx),
                crhrs,
                type: readCell(tds, typeIdx),
                remarks: readCell(tds, remarksIdx)
            };
            baselineEntries.push(entry);

            const ok = applyCourseCreditEntry(entry);
            if (ok) updatedCount++;
        }
    });
    if (foundTranscriptTable) {
        persistCgpaBaseline(buildCgpaBaselineFromCourseList(baselineEntries));
    }
    return updatedCount;
}

function findPortalMenuUrl(matcher) {
    let found = '';
    document.querySelectorAll('.m-menu__item a').forEach(a => {
        if (found) return;
        const rawHref = a.getAttribute('href');
        if (!rawHref || rawHref === '#' || rawHref.startsWith('javascript:')) return;
        if (!a.href || !a.href.startsWith('https://flexstudent.nu.edu.pk/')) return;
        const r = normalizeFlexRoute(a.href);
        if (matcher(r)) found = a.href;
    });
    return found;
}

async function fetchAndExtractCreditHours(url, opts = {}) {
    if (!url || (!opts.force && _ghostFetchedUrls.has(url))) return 0;
    if (window.ffIsCloudflareChallenge && window.ffIsCloudflareChallenge()) return 0;
    if (isLoginOrLoggedOutPage()) return 0;
    _ghostFetchedUrls.add(url);

    try {
        const res = await fetch(url, { credentials: 'same-origin' });
        if (!res.ok) return 0;
        const finalUrl = (res.url || '').toLowerCase();
        if (finalUrl.includes('/login') || finalUrl.includes('/cdn-cgi/')) return 0;
        const html = await res.text();
        if (!html || /\/cdn-cgi\/challenge-platform\/|id=["']challenge-form["']|class=["'][^"']*m-login|type=["']password["']/i.test(html)) {
            return 0;
        }
        const doc = new DOMParser().parseFromString(html, 'text/html');
        return extractCreditHoursFromDoc(doc);
    } catch (e) {
        return 0;
    }
}

function loadCreditAndNcCaches() {
    resetStudentMemoryCachesIfChanged();
    if (_crCacheLoadPromise) return _crCacheLoadPromise;
    _crCacheLoadPromise = new Promise((resolve) => {
        try {
            chrome.storage.local.get([
                'ff_student_caches', 'ff_active_student_id',
                'ff_credit_cache', 'ff_nc_cache', 'ff_cgpa_baseline', 'ff_marks_url'
            ], (res) => {
                const liveSid = getCurrentStudentId();
                const sid = liveSid || (res && res.ff_active_student_id) || 'default';
                if (sid !== 'default') _activeStudentScope = sid;

                const allCaches = (res && res.ff_student_caches && typeof res.ff_student_caches === 'object')
                    ? res.ff_student_caches
                    : {};
                const activeHint = (res && res.ff_active_student_id) || null;
                const isAliasMatch = Boolean(activeHint && isSameStudentAlias(activeHint, sid));
                const canAdoptLegacy = !activeHint || activeHint === sid || isAliasMatch;
                let scoped = allCaches[sid];
                if (!scoped && sid !== 'default') {
                    if (isAliasMatch && allCaches[activeHint]) {
                        scoped = allCaches[activeHint];
                    } else if (!activeHint && allCaches['default']) {
                        scoped = allCaches['default'];
                    }
                    if (scoped) {
                        allCaches[sid] = scoped;
                        if (isAliasMatch && activeHint !== sid) delete allCaches[activeHint];
                        if (!activeHint && allCaches['default']) delete allCaches['default'];
                        chrome.storage.local.set({ ff_student_caches: allCaches, ff_active_student_id: sid });
                    }
                }
                if (!scoped && canAdoptLegacy && (res?.ff_credit_cache || res?.ff_nc_cache || res?.ff_cgpa_baseline)) {
                    scoped = {
                        creditCache: res.ff_credit_cache || {},
                        ncCache: res.ff_nc_cache || {},
                        cgpaBaseline: res.ff_cgpa_baseline || null
                    };
                    allCaches[sid] = scoped;
                    const migratePayload = { ff_student_caches: allCaches };
                    if (sid !== 'default') migratePayload.ff_active_student_id = sid;
                    chrome.storage.local.set(migratePayload);
                }

                if (scoped && scoped.creditCache) {
                    Object.entries(scoped.creditCache).forEach(([k, v]) => {
                        const norm = normalizeCourseCode(k) || k.toUpperCase();
                        if (_crCache[norm] === undefined) _crCache[norm] = v;
                    });
                }
                if (scoped && scoped.ncCache) {
                    Object.entries(scoped.ncCache).forEach(([k, v]) => {
                        const norm = normalizeCourseCode(k) || k.toUpperCase();
                        if (_ncCache[norm] === undefined) _ncCache[norm] = v;
                    });
                }
                if (scoped && scoped.cgpaBaseline && typeof scoped.cgpaBaseline.courses === 'object') {
                    if (!_cgpaBaseline) _cgpaBaseline = scoped.cgpaBaseline;
                }
                if (res && typeof res.ff_marks_url === 'string' && res.ff_marks_url.startsWith('https://flexstudent.nu.edu.pk/')) {
                    _cachedMarksUrl = res.ff_marks_url;
                }
                _crCacheLoaded = true;
                dispatchCreditCacheUpdated();
                resolve();
            });
        } catch (e) {
            _crCacheLoaded = true;
            resolve();
        }
    });
    return _crCacheLoadPromise;
}

window.ffEnsureCreditHoursForCodes = async function(codes = [], opts = {}) {
    await loadCreditAndNcCaches();

    const normalized = (Array.isArray(codes) ? codes : [])
        .map(normalizeCourseCode)
        .filter(Boolean);
    const hasMissing = normalized.length > 0
        ? normalized.some(c => _crCache[c] === undefined)
        : Object.keys(_crCache).length === 0;
    const needBaseline = Boolean(opts && opts.ensureCgpaBaseline && !_cgpaBaseline);

    if (!hasMissing && !needBaseline) return false;

    if (_ghostTranscriptPromise) {
        return await _ghostTranscriptPromise;
    }

    _ghostTranscriptPromise = (async () => {
        const transcriptUrl = findPortalMenuUrl(r => r === 'student/transcript' || r === 'transcript')
            || `${location.origin}/Student/Transcript`;
        const added = await fetchAndExtractCreditHours(transcriptUrl, { force: needBaseline });

        if (added > 0) {
            persistCreditAndNcCaches();
            dispatchCreditCacheUpdated();
        }
        return added > 0 || Boolean(_cgpaBaseline);
    })();

    try {
        return await _ghostTranscriptPromise;
    } finally {
        _ghostTranscriptPromise = null;
    }
};

function clearGlobalTabArrowNav() {
    if (_tabArrowNavHandler) {
        document.removeEventListener('keydown', _tabArrowNavHandler);
        _tabArrowNavHandler = null;
    }
}

function attachGlobalTabArrowNav(tabListEl) {
    clearGlobalTabArrowNav();
    if (!tabListEl) return;
    _tabArrowNavHandler = (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        if (!tabListEl.isConnected) {
            clearGlobalTabArrowNav();
            return;
        }
        const active = document.activeElement;
        if (active && (
            active.tagName === 'INPUT' ||
            active.tagName === 'TEXTAREA' ||
            active.tagName === 'SELECT' ||
            active.isContentEditable ||
            tabListEl.contains(active)
        )) {
            return;
        }
        if (_activeCustomSelect || _gpaSidebarOpen) return;
        if (document.querySelector('.ff-updates-drawer.open, .ff-semester-dropdown.open, #ff-letter-modal-backdrop, #ff-tutorial-overlay')) {
            return;
        }
        const tabs = Array.from(tabListEl.querySelectorAll('.ff-tab'));
        if (tabs.length <= 1) return;
        let cur = tabs.findIndex(t => t.classList.contains('active'));
        if (cur === -1) cur = 0;
        const next = e.key === 'ArrowRight'
            ? (cur + 1) % tabs.length
            : (cur - 1 + tabs.length) % tabs.length;
        e.preventDefault();
        tabs[next].click();
    };
    document.addEventListener('keydown', _tabArrowNavHandler);
}

window.ffTearDownMarks = function() {
    if (_outsideClickHandler) {
        document.removeEventListener('click', _outsideClickHandler);
        _outsideClickHandler = null;
    }
    if (_semDropdownCloseHandler) {
        document.removeEventListener('click', _semDropdownCloseHandler);
        _semDropdownCloseHandler = null;
    }
    if (_overlayEscapeHandler) {
        document.removeEventListener('keydown', _overlayEscapeHandler);
        _overlayEscapeHandler = null;
    }
    clearGlobalTabArrowNav();
    closeActiveCustomSelect(false);
    clearTimeout(_initialBarTimer);
    _initialBarTimer = null;
    clearTimeout(_gpaCloseTimer);
    _gpaCloseTimer = null;
    if (window._ffGpaThemeHandler) {
        window.removeEventListener('ff-theme-changed', window._ffGpaThemeHandler);
        window._ffGpaThemeHandler = null;
    }
    document.getElementById('ff-gpa-backdrop')?.remove();
    _gpaSidebarOpen = false;
    _lastMarksSemId = null;
    window._ffBackgroundMarksCache = null;
    resetSyncButtonState();
    if (window.ffTearDownTutorial) {
        window.ffTearDownTutorial();
    }
    if (window._ffPendingTutorialTimer) {
        clearTimeout(window._ffPendingTutorialTimer);
        window._ffPendingTutorialTimer = null;
    }
    window._ffReplayPending = false;
};

// ══════════════════════════════════════════════════════════════════════════
// 4. MARKS DASHBOARD
// ══════════════════════════════════════════════════════════════════════════

// ─ Empty State Helper ─────────────────────────────────────────────────
function showMarksEmptyState(root, semesterName) {
    const existing = root.querySelector('.ff-marks-empty-state');
    if (existing) existing.remove();

    const empty = document.createElement('div');
    empty.className = 'ff-marks-empty-state';
    empty.innerHTML = `
        <div style="font-size: 3rem; margin-bottom: 16px;">📚</div>
        <h3 style="margin: 0 0 8px 0; font-size: 1.3rem; font-weight: 600; color: var(--text-color);">
            No assessments available${semesterName ? ' for ' + esc(semesterName) : ''}
        </h3>
        <p style="margin: 0 0 20px 0; color: var(--text-muted); font-size: 0.95rem; max-width: 400px;">
            Your marks will appear here once your instructors upload assessments. Check back soon!
        </p>
    `;
    root.appendChild(empty);
}

function applyBestOfNPreprocessing(marksData) {
    marksData.forEach(course => {
        if (!course.categories) return;
        course.categories.forEach(cat => {
            if (cat.items) {
                cat.items.forEach(item => { delete item._isDropped; });
            }
            if (cat.givenWeightage > 0 && cat.items && cat.items.length > 0) {
                let sumWeights = 0;
                let firstWeight = null;
                let allSameWeight = true;
                let gradedItems = [];
                
                cat.items.forEach(item => {
                    if (item.weight > 0) {
                        sumWeights += item.weight;
                        if (firstWeight === null) firstWeight = item.weight;
                        else if (item.weight !== firstWeight) allSameWeight = false;
                        
                        if (item.obtained !== null && item.obtained !== undefined && item.total > 0) {
                            gradedItems.push(item);
                        }
                    }
                });

                if (allSameWeight && firstWeight > 0 && sumWeights > (cat.givenWeightage + 0.01)) {
                    const N = Math.round(cat.givenWeightage / firstWeight);
                    if (N > 0 && gradedItems.length > N) {
                        gradedItems.sort((a, b) => {
                            const pctA = a.obtained / a.total;
                            const pctB = b.obtained / b.total;
                            return pctB - pctA;
                        });
                        
                        for (let i = N; i < gradedItems.length; i++) {
                            gradedItems[i]._isDropped = true;
                        }
                    }
                }
            }
        });
    });
}

function getItemWeight(item) {
    return (item && typeof item._effectiveWeight === 'number') ? item._effectiveWeight : (item?.weight || 0);
}

function isTwoDecimalMatch(exact, displayed) {
    if (!(exact > 0) || !(displayed > 0)) return false;
    if (Math.abs(exact - displayed) <= 1e-9) return false;
    const truncated = Math.floor(exact * 100 + 1e-9) / 100;
    const rounded = Math.round(exact * 100 + 1e-9) / 100;
    return Math.abs(truncated - displayed) < 1e-9 || Math.abs(rounded - displayed) < 1e-9;
}

function isNonQuarterTwoDecimal(val) {
    if (!(val > 0)) return false;
    const cents = Math.round(val * 100);
    return (cents % 10 !== 0) && (cents % 25 !== 0);
}

function scaleUnequalItems(activeItems, targetTotal, fractionalCandidates) {
    if (fractionalCandidates && fractionalCandidates.length > 0) {
        const candSet = new Set(fractionalCandidates);
        const fracSum = fractionalCandidates.reduce((acc, item) => acc + item.weight, 0);
        const fixedSum = activeItems.reduce((acc, item) => candSet.has(item) ? acc : acc + item.weight, 0);
        const targetFracSum = targetTotal - fixedSum;
        if (fracSum > 0 && targetFracSum > 0) {
            const scale = targetFracSum / fracSum;
            fractionalCandidates.forEach(item => { item._effectiveWeight = item.weight * scale; });
            return;
        }
    }
    const sumActive = activeItems.reduce((acc, item) => acc + item.weight, 0);
    if (sumActive > 0 && targetTotal > 0) {
        const scale = targetTotal / sumActive;
        activeItems.forEach(item => { item._effectiveWeight = item.weight * scale; });
    }
}

function reconcileCategoryWeights(marksData) {
    if (!Array.isArray(marksData)) return;
    marksData.forEach(course => {
        if (!course.categories) return;
        course.categories.forEach(cat => {
            if (!cat.items || cat.items.length === 0) return;

            // Reset prior reconciliation so repeated calls are idempotent
            cat.items.forEach(item => { delete item._effectiveWeight; });

            const allWeighted = cat.items.filter(item => item.weight > 0);
            const activeItems = allWeighted.filter(item => !item._isDropped);
            const k = activeItems.length;
            if (k === 0) return;

            const firstWeight = activeItems[0].weight;
            const allSameActive = activeItems.every(item => Math.abs(item.weight - firstWeight) < 1e-9);
            const sumActive = activeItems.reduce((acc, item) => acc + item.weight, 0);
            const minWeight = Math.min(...activeItems.map(item => item.weight));

            // 1. Best-of-N fractional split (handles partially graded and fully dropped states)
            if (cat.givenWeightage > 0 && allWeighted.length > 0) {
                const rawFirst = allWeighted[0].weight;
                const allSameRaw = allWeighted.every(item => Math.abs(item.weight - rawFirst) < 1e-9);
                const sumRaw = allWeighted.reduce((acc, item) => acc + item.weight, 0);
                if (allSameRaw && sumRaw > cat.givenWeightage + 0.01) {
                    const N = Math.round(cat.givenWeightage / rawFirst);
                    if (N > 0) {
                        const unit = cat.givenWeightage / N;
                        if (isTwoDecimalMatch(unit, rawFirst)) {
                            activeItems.forEach(item => { item._effectiveWeight = unit; });
                            return;
                        }
                    }
                }
            }

            // 2. Tier 1: Reconcile against explicit FLEX Total.Weightage when gap is pure rounding drift
            if (cat.givenWeightage > 0) {
                const diff = Math.abs(cat.givenWeightage - sumActive);
                if (diff > 1e-6) {
                    if (allSameActive && diff <= k * 0.01 + 1e-6 && isTwoDecimalMatch(cat.givenWeightage / k, firstWeight)) {
                        const unit = cat.givenWeightage / k;
                        activeItems.forEach(item => { item._effectiveWeight = unit; });
                        return;
                    }
                    if (!allSameActive) {
                        const fractionalItems = activeItems.filter(item => Math.abs(item.weight - Math.round(item.weight)) > 1e-9);
                        const driftCount = fractionalItems.length > 0 ? fractionalItems.length : k;
                        if (diff <= driftCount * 0.01 + 1e-6 && diff < minWeight * 0.5) {
                            scaleUnequalItems(activeItems, cat.givenWeightage, fractionalItems);
                            return;
                        }
                    }
                }
            }

            // 3. Tier 2: Fallback when givenWeightage is missing or itself truncated
            if (k >= 2 && allSameActive) {
                let candidateTarget = null;
                if (k <= 25) candidateTarget = Math.round(sumActive * 2) / 2;
                else if (k <= 50) candidateTarget = Math.round(sumActive);

                if (candidateTarget !== null) {
                    const diff = Math.abs(candidateTarget - sumActive);
                    if (diff > 1e-6 && diff <= k * 0.01 + 1e-6 && isTwoDecimalMatch(candidateTarget / k, firstWeight)) {
                        const unit = candidateTarget / k;
                        activeItems.forEach(item => { item._effectiveWeight = unit; });
                        return;
                    }
                }
            }

            if (k >= 2 && !allSameActive) {
                const nonQuarter2dp = activeItems.filter(item => isNonQuarterTwoDecimal(item.weight));
                if (nonQuarter2dp.length >= 2) {
                    const candidateTarget = Math.round(sumActive);
                    const diff = Math.abs(candidateTarget - sumActive);
                    if (diff > 1e-6 && diff <= nonQuarter2dp.length * 0.01 + 1e-6 && diff < minWeight * 0.5) {
                        scaleUnequalItems(activeItems, candidateTarget, nonQuarter2dp);
                    }
                }
            }
        });
    });
}

function computeCourseStats(course) {
    const categoryStats = new Map();
    let totalObtained = 0;
    let gradedWeight = 0;
    let totalAvgObtained = 0;
    let avgGradedWeight = 0;

    (course.categories || []).forEach(cat => {
        let catObtained = 0, catTotal = 0, catWeight = 0;
        let catAvgObtained = 0, catAvgTotal = 0, catAvgWeight = 0;
        let catTotalWeight = 0;
        let comparableObtained = 0, comparableAvg = 0;
        let catWtObtained = 0;
        let catAvgWtObtained = 0;
        let hasAvg = false;
        let gradedCount = 0;

        (cat.items || []).forEach(item => {
            if (!item._isDropped) {
                const w = getItemWeight(item);
                catTotalWeight += w;

                if (item.obtained !== null && item.obtained !== undefined) {
                    catObtained += item.obtained;
                    catTotal += item.total;
                    if (w > 0 && item.total > 0) {
                        catWeight += w;
                        catWtObtained += (item.obtained / item.total) * w;
                        gradedCount++;
                    }
                }
                if (item.avg !== null && item.avg !== undefined) {
                    catAvgObtained += item.avg;
                    catAvgTotal += item.total;
                    if (w > 0 && item.total > 0) {
                        catAvgWeight += w;
                        catAvgWtObtained += (item.avg / item.total) * w;
                    }
                    hasAvg = true;
                }
                if (item.obtained !== null && item.obtained !== undefined && item.avg !== null && item.avg !== undefined) {
                    comparableObtained += item.obtained;
                    comparableAvg += item.avg;
                }
            }
        });

        // Adopt FLEX's full-precision Total.Obtained Marks when consistent with reconciled item math
        if (gradedCount > 0 && cat.givenObtained !== null && cat.givenObtained !== undefined) {
            if (Math.abs(cat.givenObtained - catWtObtained) <= 0.005) {
                catWtObtained = cat.givenObtained;
            }
        }

        categoryStats.set(cat, {
            catObtained,
            catTotal,
            catWeight,
            catAvgObtained,
            catAvgTotal,
            catAvgWeight,
            catTotalWeight,
            comparableObtained,
            comparableAvg,
            catWtObtained,
            catAvgWtObtained,
            hasAvg
        });

        totalObtained += catWtObtained;
        gradedWeight += catWeight;
        totalAvgObtained += catAvgWtObtained;
        avgGradedWeight += catAvgWeight;
    });

    const ungradedWeight = Math.max(0, 100 - gradedWeight);
    const overallPct = gradedWeight > 0 ? (totalObtained / gradedWeight * 100) : 0;
    const classAvgPct = avgGradedWeight > 0 ? (totalAvgObtained / avgGradedWeight * 100) : 0;
    const isFullyGraded = ungradedWeight <= 0.01;

    return {
        totalObtained,
        totalWeight: gradedWeight,
        gradedWeight,
        ungradedWeight,
        totalAvgObtained,
        avgGradedWeight,
        overallPct,
        classAvgPct,
        isFullyGraded,
        categoryStats
    };
}

// Shared with Study Tools so the grade planner uses the same reconciled weights.
if (typeof window !== 'undefined') window.ffStMarksStats = function (marksData) {
    const list = Array.isArray(marksData) ? marksData : [];
    try {
        applyBestOfNPreprocessing(list);
        reconcileCategoryWeights(list);
    } catch (e) {}
    return list.map(course => computeCourseStats(course));
};

// Compact per-course standing for the Home dashboard (scoped per student)
function persistMarksSummary(marksData, semesterInfo) {
    try {
        if (!Array.isArray(marksData) || marksData.length === 0) return;
        const courses = marksData.map(course => {
            const st = computeCourseStats(course);
            const tier = pctToGrade(st.overallPct);
            const code = normalizeCourseCode(course.courseName) || '';
            const name = String(course.courseName || '')
                .replace(/^[A-Z]{2,4}\d{4}\s*[-–:]?\s*/i, '')
                .replace(/\s*\(.*\)$/, '')
                .trim();
            return {
                code, name,
                pct: Math.round(st.overallPct * 100) / 100,
                grade: st.gradedWeight > 0 ? tier.label : null,
                graded: Math.round(st.gradedWeight * 10) / 10,
                classPct: st.classAvgPct > 0 ? Math.round(st.classAvgPct * 10) / 10 : null
            };
        }).filter(c => c.code);
        const sid = resolveStudentCacheKey();
        const semName = (semesterInfo && semesterInfo.selectedName) || '';
        const isLatest = !semesterInfo || !semesterInfo.options || !semesterInfo.options.length || semesterInfo.selectedId === semesterInfo.options[0].id;
        if (!isLatest) return; // Home shows the current semester only
        chrome.storage.local.get(['ff_student_caches'], (res) => {
            const all = (res && res.ff_student_caches && typeof res.ff_student_caches === 'object') ? res.ff_student_caches : {};
            all[sid] = { ...(all[sid] || {}), marksSummary: { semester: semName, updatedAt: Date.now(), courses } };
            const payload = { ff_student_caches: all };
            if (sid !== 'default') payload.ff_active_student_id = sid;
            chrome.storage.local.set(payload);
        });
    } catch (e) {}
}

// ── Relative grading lab (FAST mean-class-average policy, from FlexPro) ──
function buildRelativeRow(overallPct, classAvgPct) {
    const rel = window.ffRelative;
    if (!rel || !(classAvgPct > 0)) return null;
    const wrap = document.createElement('details');
    wrap.className = 'ff-rel-row';
    fillRelativeRow(wrap, overallPct, classAvgPct);
    return wrap;
}

function fillRelativeRow(wrap, overallPct, classAvgPct) {
    const rel = window.ffRelative;
    if (!rel || !wrap) return;
    const relGrade = rel.relativeGradeFromScore(overallPct, classAvgPct);
    const absGrade = pctToGrade(overallPct).label;
    const ranges = rel.getRelativeGradeRanges(classAvgPct);
    const diff = GPA_TIERS.findIndex(t => t.label === absGrade) - GPA_TIERS.findIndex(t => t.label === relGrade);
    const verdict = relGrade === absGrade ? 'same as absolute'
        : diff > 0 ? 'better than absolute' : 'lower than absolute';
    const open = wrap.open;
    wrap.innerHTML = `
        <summary>
            <span class="ff-rel-label">If graded relatively</span>
            <span class="ff-rel-text">On a class mean of <b>${classAvgPct.toFixed(1)}%</b> you would get</span>
            <span class="ff-rel-grade" data-grade-tier="${getGradeTierKey(relGrade)}">${esc(relGrade)}</span>
            <span class="ff-rel-verdict ${diff > 0 ? 'is-up' : diff < 0 ? 'is-down' : ''}">${verdict}</span>
            <span class="ff-rel-toggle">Scale</span>
        </summary>
        <div class="ff-rel-scale" role="table" aria-label="Relative grade scale">
            ${ranges.map(r => `<div class="ff-rel-band${r.grade === relGrade ? ' is-you' : ''}${r.active ? '' : ' is-off'}" role="row"><span role="cell">${esc(r.grade)}</span><b role="cell">${esc(rel.rangeLabel(r))}</b></div>`).join('')}
        </div>
        <p class="ff-rel-note">FAST uses this when a course is graded on the mean class average (MCA). Your instructor decides which policy applies; the projection uses your marks so far.</p>
    `;
    wrap.open = open;
}

function renderMarksDashboard(marksData, changedKeys, options = {}) {
    if (!ffUIEnabled) return;
    try {
        if (window.ffStudyToolsCaptureMarks) {
            window.ffStudyToolsCaptureMarks(marksData, options.semesterInfo || window._ffSemesterInfo);
        }
    } catch (e) {}
    applyBestOfNPreprocessing(marksData);
    reconcileCategoryWeights(marksData);
    persistMarksSummary(marksData, options.semesterInfo || window._ffSemesterInfo);
    
    if (window.ffTearDownTutorial) {
        window.ffTearDownTutorial();
    }

    // Clear old click handler BEFORE wiping DOM to prevent detached closure leaks
    if (_outsideClickHandler) {
        document.removeEventListener('click', _outsideClickHandler);
        _outsideClickHandler = null;
    }
    if (_semDropdownCloseHandler) {
        document.removeEventListener('click', _semDropdownCloseHandler);
        _semDropdownCloseHandler = null;
    }
    if (_overlayEscapeHandler) {
        document.removeEventListener('keydown', _overlayEscapeHandler);
        _overlayEscapeHandler = null;
    }
    clearGlobalTabArrowNav();
    closeActiveCustomSelect(false);
    clearTimeout(_initialBarTimer);
    _initialBarTimer = null;
    clearTimeout(_gpaCloseTimer);
    _gpaCloseTimer = null;
    if (window._ffGpaThemeHandler) {
        window.removeEventListener('ff-theme-changed', window._ffGpaThemeHandler);
        window._ffGpaThemeHandler = null;
    }
    document.getElementById('ff-gpa-backdrop')?.remove();
    _gpaSidebarOpen = false;

    hideNative();

    const curSemId = options.semesterInfo?.selectedId || window._ffCurrentSemesterId || 'unknown';
    let preservedCourseCode = null;
    let preservedCourseIdx = null;
    if (options.activeCourseIdx === undefined && _lastMarksSemId === curSemId) {
        const existingTabs = Array.from(document.querySelectorAll('#ff-root .ff-course-tabs .ff-tab'));
        const activeIdx = existingTabs.findIndex(t => t.classList.contains('active'));
        if (activeIdx >= 0) {
            preservedCourseIdx = activeIdx;
            preservedCourseCode = existingTabs[activeIdx].querySelector('.ff-tab-code')?.textContent?.trim()?.toUpperCase() || null;
        }
    }
    _lastMarksSemId = curSemId;

    const root = mountRoot();

    // ─ Recent Updates Drawer ──────────────────────────────────────────
    let recentUpdates = [];
    if (options.allUpdates) {
        recentUpdates = options.allUpdates.map(upd => {
            const courseIdx = marksData.findIndex(c => c.courseName === upd.fullCourseName);
            return { ...upd, courseIdx };
        });
    } else {
        marksData.forEach((course, courseIdx) => {
            const codeMatch = course.courseName.match(/^([A-Z]{2,4}\d{4})/i);
            const courseCode = codeMatch ? codeMatch[1] : course.courseName.substring(0, 7);

            course.categories.forEach(cat => {
                cat.items.forEach(item => {
                    const courseKey = `${course.courseName}||${cat.name}||${item.label}`;
                    if (changedKeys && changedKeys.has(courseKey + '|NEW')) {
                        const qStr = `${courseKey.replace(/\|\|/g, ' > ')} (NEW)`;
                        const semId = window._ffCurrentSemesterId || 'unknown';
                        const semName = (window._ffSemesterInfo && window._ffSemesterInfo.selectedName) || semId;
                        recentUpdates.push({ semId, semName, courseCode, courseIdx, fullCourseName: course.courseName, catName: cat.name, item, type: 'NEW', courseKey: `${semId}::${courseKey}`, queueString: `[${semName}] ${qStr}` });
                    } else if (changedKeys && changedKeys.has(courseKey + '|UPDATED')) {
                        const qStr = `${courseKey.replace(/\|\|/g, ' > ')} (UPDATED)`;
                        const semId = window._ffCurrentSemesterId || 'unknown';
                        const semName = (window._ffSemesterInfo && window._ffSemesterInfo.selectedName) || semId;
                        recentUpdates.push({ semId, semName, courseCode, courseIdx, fullCourseName: course.courseName, catName: cat.name, item, type: 'UPDATED', courseKey: `${semId}::${courseKey}`, queueString: `[${semName}] ${qStr}` });
                    }
                });
            });
        });
    }

    // ─ Inline Updates Anchor & Popover ────────────────────────────────
    const updatesAnchor = document.createElement('div');
    updatesAnchor.className = 'ff-updates-anchor';

    const updatesBtn = document.createElement('button');
    updatesBtn.type = 'button';
    updatesBtn.id = 'ff-updates-trigger-btn';
    updatesBtn.className = 'ff-header-action-btn ff-updates-trigger-btn';
    updatesBtn.setAttribute('aria-expanded', options.drawerOpen ? 'true' : 'false');
    updatesBtn.setAttribute('aria-haspopup', 'true');
    updatesBtn.title = 'Recent Marks Updates';
    updatesBtn.innerHTML = `<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"></path><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"></path></svg><span>Updates</span><span class="ff-updates-count-badge${recentUpdates.length === 0 ? ' is-zero' : ''}">${recentUpdates.length}</span>`;

    const drawer = document.createElement('div');
    drawer.className = 'ff-updates-drawer';
    
    let updatesHtml = '';
    if (recentUpdates.length > 0) {
        recentUpdates.forEach(upd => {
            const badgeClass = upd.type === 'NEW' ? 'ff-badge-new' : 'ff-badge-upd';
            const obtainedStr = (upd.item.obtained !== null && upd.item.obtained !== undefined) ? upd.item.obtained : '-';
            let itemName = upd.item.label;
            if (!isNaN(itemName) || itemName.length <= 2) {
                itemName = upd.catName + ' #' + itemName;
            }
            
            let sName = upd.semName;
            if (/^\d{5}$/.test(sName)) {
                const nativeSelect = document.querySelector('select#SemId');
                if (nativeSelect) {
                    const opt = Array.from(nativeSelect.options).find(o => o.value === sName);
                    if (opt) sName = opt.textContent.trim();
                }
            }

            let semBadgeHtml = '';
            if (upd.semId && upd.semId !== window._ffCurrentSemesterId) {
                semBadgeHtml = `<span class="ff-updates-sem-badge">${esc(sName)}</span>`;
            }
            
            updatesHtml += `
                <div class="ff-updates-drawer-row" role="button" tabindex="0" data-course-idx="${upd.courseIdx}" data-sem-id="${esc(upd.semId)}" data-cat-name="${esc(upd.catName)}" data-item-label="${esc(upd.item.label)}">
                    <div class="ff-updates-drawer-row-left">
                        <span class="ff-updates-drawer-row-course">${esc(upd.courseCode)}</span>
                        ${semBadgeHtml}
                        <span class="ff-updates-drawer-row-item">${esc(itemName)} (${esc(upd.catName)})</span>
                    </div>
                    <div class="ff-updates-drawer-row-right">
                        <span class="ff-updates-drawer-row-score">${esc(String(obtainedStr))} / ${esc(String(upd.item.total))}</span>
                        <span class="${badgeClass}">${upd.type}</span>
                        <button type="button" class="ff-mark-read-btn" data-course-key="${esc(upd.courseKey)}" data-queue-string="${esc(upd.queueString)}" title="Mark as Read" aria-label="Mark as read">✓</button>
                    </div>
                </div>
            `;
        });
    } else {
        updatesHtml = `
            <div class="ff-updates-empty">
                <span class="ff-updates-empty-emoji">🎉</span>
                <span>No new updates. All your grades are up-to-date!</span>
            </div>
        `;
    }

    drawer.innerHTML = `
        <div class="ff-updates-drawer-content">
            <div class="ff-updates-drawer-header">
                <h3 class="ff-updates-drawer-title"><svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"></path><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"></path></svg> Recent Updates</h3>
                ${recentUpdates.length > 0 ? `<button type="button" id="ff-mark-all-read">Mark All ✓</button>` : ''}
            </div>
            <div class="ff-updates-list">
                ${updatesHtml}
            </div>
        </div>
    `;

    updatesAnchor.appendChild(updatesBtn);
    updatesAnchor.appendChild(drawer);

    // ─ Mark As Read Listeners ──────────────────────────────────────────
    const markAllBtn = drawer.querySelector('#ff-mark-all-read');
    if (markAllBtn) {
        markAllBtn.addEventListener('click', async (e) => {
            e.stopPropagation(); // prevent row click
            const uiKeys = recentUpdates.map(u => u.courseKey);
            const queueStrings = recentUpdates.map(u => u.queueString);
            markAllBtn.disabled = true;
            try {
                const semesterId = window._ffCurrentSemesterId || 'unknown';
                const studentId = getCurrentStudentId();
                const response = await chrome.runtime.sendMessage({ action: 'markAsRead', uiKeys, queueStrings, semesterId, studentId });
                if (!response || response.status !== 'processed') throw new Error('Mark as read failed');
            } catch (err) {
                markAllBtn.disabled = false;
                markAllBtn.classList.add('is-error');
                setTimeout(() => markAllBtn.classList.remove('is-error'), 2000);
                return;
            }
            
            // Instantly clear the UI visually without reloading
            drawer.querySelector('.ff-updates-list').innerHTML = `
                <div class="ff-updates-empty">
                    <span class="ff-updates-empty-emoji">🎉</span>
                    <span>No new updates. All your grades are up-to-date!</span>
                </div>
            `;
            const badgeEl = updatesBtn.querySelector('.ff-updates-count-badge');
            if (badgeEl) {
                badgeEl.textContent = '0';
                badgeEl.classList.add('is-zero');
            }
            markAllBtn.remove(); // hide the Mark All button
        });
    }

    drawer.querySelectorAll('.ff-mark-read-btn').forEach(btn => {
        btn.addEventListener('click', async (e) => {
            e.stopPropagation(); // prevent row click
            const uiKey = btn.getAttribute('data-course-key');
            const qStr = btn.getAttribute('data-queue-string');
            btn.disabled = true;
            try {
                const semesterId = window._ffCurrentSemesterId || 'unknown';
                const studentId = getCurrentStudentId();
                const response = await chrome.runtime.sendMessage({ action: 'markAsRead', uiKeys: [uiKey], queueStrings: [qStr], semesterId, studentId });
                if (!response || response.status !== 'processed') throw new Error('Mark as read failed');
            } catch (err) {
                btn.disabled = false;
                btn.classList.add('is-error');
                setTimeout(() => btn.classList.remove('is-error'), 2000);
                return;
            }
            
            // Instantly remove this specific row visually
            const row = btn.closest('.ff-updates-drawer-row');
            if (row) row.remove();
            
            // Update the header count dynamically
            const list = drawer.querySelector('.ff-updates-list');
            const remainingRows = list.querySelectorAll('.ff-updates-drawer-row').length;
            
            const badgeEl = updatesBtn.querySelector('.ff-updates-count-badge');
            if (remainingRows === 0) {
                list.innerHTML = `
                    <div class="ff-updates-empty">
                        <span class="ff-updates-empty-emoji">🎉</span>
                        <span>No new updates. All your grades are up-to-date!</span>
                    </div>
                `;
                if (badgeEl) {
                    badgeEl.textContent = '0';
                    badgeEl.classList.add('is-zero');
                }
                if (markAllBtn) markAllBtn.remove();
            } else if (badgeEl) {
                badgeEl.textContent = String(remainingRows);
                badgeEl.classList.remove('is-zero');
            }
        });
    });

    // Toggle updates popover open/close
    let semDropdownCloseFn = null;
    const syncUpdatesOpen = (isOpen) => {
        if (isOpen && semDropdownCloseFn) semDropdownCloseFn();
        drawer.classList.toggle('open', isOpen);
        updatesBtn.classList.toggle('open', isOpen);
        updatesBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    };
    updatesBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        syncUpdatesOpen(!drawer.classList.contains('open'));
    });
    
    // Restore preserved state
    if (options.drawerOpen) syncUpdatesOpen(true);

    // Click outside closes drawer
    _outsideClickHandler = (e) => {
        if (!updatesAnchor.contains(e.target) && drawer.classList.contains('open')) {
            syncUpdatesOpen(false);
        }
    };
    document.addEventListener('click', _outsideClickHandler);

    if (recentUpdates.length > 0) {
        // Click on update row handles navigation
        drawer.querySelectorAll('.ff-updates-drawer-row').forEach(row => {
            row.addEventListener('click', () => {
                const cIdx = parseInt(row.getAttribute('data-course-idx'));
                const updSemId = row.getAttribute('data-sem-id');
                const catName = row.getAttribute('data-cat-name');
                const itemLabel = row.getAttribute('data-item-label');

                if (updSemId && updSemId !== 'unknown' && updSemId !== window._ffCurrentSemesterId) {
                    // Update is from another semester! Switch semester and reload.
                    const nativeSelect = document.querySelector('select#SemId');
                    const form = nativeSelect?.closest('form');
                    if (nativeSelect && form) {
                        sessionStorage.setItem('ff_manual_sem', 'true');
                        nativeSelect.value = updSemId;
                        nativeSelect.dispatchEvent(new Event('change', { bubbles: true }));
                        if (typeof window.$ !== 'undefined') window.$(nativeSelect).trigger('change');
                        else form.submit();
                        
                        syncUpdatesOpen(false);
                        return; // Let the page reload
                    }
                }

                // 1. Switch tab
                if (cIdx >= 0) {
                    const tabs = root.querySelectorAll('.ff-course-tabs .ff-tab');
                    if (tabs[cIdx]) {
                        tabs[cIdx].click();
                    }

                    // 2. Scroll and highlight
                    setTimeout(() => {
                        const targetId = `item-${cIdx}-${safeId(catName)}-${safeId(itemLabel)}`;
                        const targetRow = document.getElementById(targetId);
                        if (targetRow) {
                            targetRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            targetRow.classList.add('ff-pulse-highlight');
                            setTimeout(() => {
                                targetRow.classList.remove('ff-pulse-highlight');
                            }, 2500);
                        }
                    }, 150);
                }

                // 3. Close drawer
                syncUpdatesOpen(false);
            });
            row.addEventListener('keydown', (e) => {
                if (e.target.closest('.ff-mark-read-btn')) return;
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    row.click();
                }
            });
        });
    }

    // ─ Header ─────────────────────────────────────────────────────────
    const header = document.createElement('div');
    header.className = 'ff-header';
    
    const headerBar = document.createElement('div');
    headerBar.className = 'ff-header-bar';

    const titleWrapper = document.createElement('div');
    titleWrapper.className = 'ff-header-left';

    const actionsWrapper = document.createElement('div');
    actionsWrapper.className = 'ff-header-actions';
    
    const title = document.createElement('h2');
    title.innerHTML = `Marks`;
    
    // ─ Semester Selector ──────────────────────────────────────────────
    const semesterInfo = options.semesterInfo || window._ffSemesterInfo || null;
    let semesterDropdownEl = null;

    if (semesterInfo && semesterInfo.options && semesterInfo.options.length > 1) {
        const semWrapper = document.createElement('div');
        semWrapper.className = 'ff-semester-wrapper';

        const currentSemName = semesterInfo.selectedName || semesterInfo.options[0]?.name || 'Current';
        const semBtn = document.createElement('button');
        semBtn.type = 'button';
        semBtn.className = 'ff-semester-selector';
        semBtn.setAttribute('aria-haspopup', 'listbox');
        semBtn.setAttribute('aria-expanded', 'false');
        semBtn.innerHTML = `<span>${esc(currentSemName)}</span><svg class="ff-semester-chevron" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>`;

        const dropdown = document.createElement('div');
        dropdown.className = 'ff-semester-dropdown';
        dropdown.setAttribute('role', 'listbox');
        semesterDropdownEl = dropdown;

        const syncSemOpen = (isOpen) => {
            if (isOpen) syncUpdatesOpen(false);
            dropdown.classList.toggle('open', isOpen);
            semBtn.classList.toggle('open', isOpen);
            semBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        };
        semDropdownCloseFn = () => syncSemOpen(false);

        semesterInfo.options.forEach(opt => {
            const isSelected = opt.id === semesterInfo.selectedId;
            const item = document.createElement('button');
            item.type = 'button';
            item.className = 'ff-semester-option' + (isSelected ? ' active' : '');
            item.setAttribute('role', 'option');
            item.setAttribute('aria-selected', isSelected ? 'true' : 'false');
            item.textContent = opt.name;
            item.addEventListener('click', () => {
                if (opt.id === semesterInfo.selectedId) {
                    syncSemOpen(false);
                    return;
                }
                
                // Mark that the user manually selected a semester to prevent auto-fallback later
                sessionStorage.setItem('ff_manual_sem', 'true');
                
                const nativeSelect = document.querySelector('select#SemId');
                const form = nativeSelect?.closest('form');
                if (nativeSelect && form) {
                    syncSemOpen(false);
                    
                    // Show loading on the button
                    const titleNode = semBtn.querySelector('span');
                    if (titleNode) titleNode.textContent = opt.name + ' (Loading...)';
                    
                    nativeSelect.value = opt.id;
                    nativeSelect.dispatchEvent(new Event('change', { bubbles: true }));
                    if (typeof window.$ !== 'undefined') window.$(nativeSelect).trigger('change');
                    else form.submit();
                }
            });
            dropdown.appendChild(item);
        });

        semBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            syncSemOpen(!dropdown.classList.contains('open'));
        });

        semWrapper.appendChild(semBtn);
        semWrapper.appendChild(dropdown);
        titleWrapper.appendChild(title);
        titleWrapper.appendChild(semWrapper);
    } else {
        titleWrapper.appendChild(title);
    }

    // Close semester dropdown when clicking outside — only register if the dropdown was actually created
    if (semesterDropdownEl) {
        _semDropdownCloseHandler = (e) => {
            if (!semesterDropdownEl.parentNode?.contains(e.target)) {
                if (semDropdownCloseFn) semDropdownCloseFn();
                else {
                    semesterDropdownEl.classList.remove('open');
                    const semBtn = document.querySelector('.ff-semester-selector');
                    if (semBtn) {
                        semBtn.classList.remove('open');
                        semBtn.setAttribute('aria-expanded', 'false');
                    }
                }
            }
        };
        document.addEventListener('click', _semDropdownCloseHandler);
    }

    _overlayEscapeHandler = (e) => {
        if (e.key !== 'Escape') return;
        if (_activeCustomSelect) {
            e.preventDefault();
            closeActiveCustomSelect(true);
            return;
        }
        const gpaSidebar = document.getElementById('ff-gpa-sidebar');
        if (_gpaSidebarOpen && gpaSidebar) {
            e.preventDefault();
            if (window.ffCloseGpaPlanner) window.ffCloseGpaPlanner(true);
            return;
        }
        if (drawer.classList.contains('open')) {
            e.preventDefault();
            syncUpdatesOpen(false);
            updatesBtn.focus();
            return;
        }
        if (semesterDropdownEl && semesterDropdownEl.classList.contains('open')) {
            e.preventDefault();
            if (semDropdownCloseFn) semDropdownCloseFn();
            const semBtnEl = document.querySelector('.ff-semester-selector');
            if (semBtnEl) semBtnEl.focus();
        }
    };
    document.addEventListener('keydown', _overlayEscapeHandler);

    const syncBtn = document.createElement('button');
    syncBtn.type = 'button';
    syncBtn.id = 'ff-sync-marks-btn';
    syncBtn.className = 'ff-header-action-btn';
    syncBtn.title = 'Sync Marks';
    syncBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg><span>Sync marks</span>`;

    syncBtn.addEventListener('click', () => {
        if (syncBtn.classList.contains('is-busy')) return;
        syncBtn.classList.add('is-busy');
        const svg = syncBtn.querySelector('svg');
        svg.style.transform = `rotate(${(parseInt(svg.dataset.rot || 0, 10) + 360)}deg)`;
        svg.dataset.rot = (parseInt(svg.dataset.rot || 0, 10) + 360);
        clearTimeout(_syncFailsafeTimer);
        _syncFailsafeTimer = setTimeout(() => {
            resetSyncButtonState();
            ffShowToast('Sync timed out. Please try again.', 'error');
        }, 16000);
        try {
            chrome.runtime.sendMessage({
                action: 'syncSpecificSemester',
                semId: window._ffCurrentSemesterId || 'unknown',
                studentId: getCurrentStudentId()
            }).then((res) => {
                if (res && res.status === 'locked') {
                    resetSyncButtonState();
                }
            }).catch(() => {});
        } catch (e) {}
    });

    const gpaBtn = document.createElement('button');
    gpaBtn.type = 'button';
    gpaBtn.id = 'ff-gpa-planner-btn';
    gpaBtn.className = 'ff-header-action-btn';
    gpaBtn.title = 'GPA Planner';
    gpaBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><circle cx="12" cy="12" r="6"></circle><circle cx="12" cy="12" r="2"></circle></svg><span>GPA Planner</span>`;

    gpaBtn.addEventListener('click', () => {
        if (window.ffToggleGpaPlanner) window.ffToggleGpaPlanner(marksData);
    });

    actionsWrapper.appendChild(syncBtn);
    actionsWrapper.appendChild(gpaBtn);
    actionsWrapper.appendChild(updatesAnchor);
    headerBar.appendChild(titleWrapper);
    headerBar.appendChild(actionsWrapper);
    header.appendChild(headerBar);
    
    root.appendChild(header);

    // ─ Empty Semester / New Student State ──────────────────────────────
    if (marksData.length === 0) {
        // Auto-fallback logic: if the current semester is empty, and the user hasn't
        // explicitly clicked a semester yet, find the most recent populated semester.
        if (semesterInfo && semesterInfo.options && semesterInfo.options.length > 1) {
            const isManual = sessionStorage.getItem('ff_manual_sem') === 'true';
            const currIndex = semesterInfo.options.findIndex(o => o.id === semesterInfo.selectedId);
            
            if (!isManual && currIndex !== -1 && currIndex < semesterInfo.options.length - 1) {
                const nativeSelect = document.querySelector('select#SemId');
                const form = nativeSelect?.closest('form');
                
                if (nativeSelect && form) {
                    // Temporarily show a notice that we are redirecting
                    const notice = document.createElement('div');
                    notice.className = 'ff-semester-notice';
                    notice.innerHTML = `
                        <span class="ff-notice-emoji">📋</span>
                        <span><strong>${esc(semesterInfo.selectedName || 'Current semester')}</strong> has no assessments yet. Searching for latest grades...</span>
                    `;
                    root.appendChild(notice);
                    
                    try {
                        chrome.storage.local.get(null, (data) => {
                            let targetOpt = null;
                            
                            // Look for the first older semester that has cached snapshots
                            for (let i = currIndex + 1; i < semesterInfo.options.length; i++) {
                                const checkId = semesterInfo.options[i].id;
                                if (Object.keys(data).some(k => k.startsWith(`ff_snap_${checkId}__`))) {
                                    targetOpt = semesterInfo.options[i];
                                    break;
                                }
                            }
                            
                            // If no snapshots found (e.g. fresh install), just cascade to the immediate next one
                            if (!targetOpt) {
                                targetOpt = semesterInfo.options[currIndex + 1];
                            }
                            
                            notice.innerHTML = `
                                <span class="ff-notice-emoji">📋</span>
                                <span><strong>${esc(semesterInfo.selectedName || 'Current semester')}</strong> has no assessments yet. Redirecting to <strong>${esc(targetOpt.name)}</strong>...</span>
                            `;
                            
                            nativeSelect.value = targetOpt.id;
                            nativeSelect.dispatchEvent(new Event('change', { bubbles: true }));
                            if (typeof window.$ !== 'undefined') window.$(nativeSelect).trigger('change');
                            else form.submit();
                        });
                        return;
                    } catch (e) {
                        const fallbackOpt = semesterInfo.options[currIndex + 1];
                        notice.innerHTML = `
                            <span class="ff-notice-emoji">📋</span>
                            <span><strong>${esc(semesterInfo.selectedName || 'Current semester')}</strong> has no assessments yet. Redirecting to <strong>${esc(fallbackOpt.name)}</strong>...</span>
                        `;
                        nativeSelect.value = fallbackOpt.id;
                        nativeSelect.dispatchEvent(new Event('change', { bubbles: true }));
                        if (typeof window.$ !== 'undefined') window.$(nativeSelect).trigger('change');
                        else form.submit();
                        return;
                    }
                }
            }
        }
        
        // Show the empty state.
        clearPendingTutorialReplay();
        showMarksEmptyState(root, semesterInfo?.selectedName);
        return;
    }

    // ─ Course tabs ────────────────────────────────────────────────────
    const tabBar = document.createElement('div');
    tabBar.className = 'ff-course-tabs';
    tabBar.setAttribute('role', 'tablist');
    tabBar.setAttribute('aria-label', 'Courses');
    tabBar.addEventListener('keydown', (e) => {
        if (document.getElementById('ff-tutorial-overlay')) {
            if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' '].includes(e.key)) {
                e.preventDefault();
            }
            return;
        }
        const tabs = Array.from(tabBar.querySelectorAll('.ff-tab'));
        const cur = tabs.indexOf(document.activeElement);
        if (cur === -1 || tabs.length === 0) return;
        let next = -1;
        if (e.key === 'ArrowRight') next = (cur + 1) % tabs.length;
        else if (e.key === 'ArrowLeft') next = (cur - 1 + tabs.length) % tabs.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = tabs.length - 1;
        if (next >= 0) {
            e.preventDefault();
            tabs[next].focus();
            tabs[next].click();
        }
    });
    header.appendChild(tabBar);
    attachGlobalTabArrowNav(tabBar);

    let activeCourse = 0;
    if (options.activeCourseIdx !== undefined) {
        activeCourse = Math.max(0, Math.min(options.activeCourseIdx, Math.max(0, marksData.length - 1)));
    } else if (preservedCourseCode) {
        const matchedIdx = marksData.findIndex(c => {
            const m = c.courseName.match(/^([A-Z]{2,4}\d{4})/i);
            const codeStr = (m ? m[1] : c.courseName.substring(0, 7)).trim().toUpperCase();
            return codeStr === preservedCourseCode;
        });
        if (matchedIdx !== -1) activeCourse = matchedIdx;
        else if (preservedCourseIdx !== null && preservedCourseIdx < marksData.length) activeCourse = preservedCourseIdx;
    } else if (preservedCourseIdx !== null && preservedCourseIdx < marksData.length) {
        activeCourse = preservedCourseIdx;
    }
    const panels = [];
    const getLivePct = (el, track, mode) => {
        if (!el) return null;
        const fallback = Math.min(Math.max(parseFloat(el.dataset.pct) || 0, 0), 100);
        if (!track) return fallback;
        const trackRect = track.getBoundingClientRect();
        if (trackRect.width <= 0) return fallback;
        const elRect = el.getBoundingClientRect();
        const pct = mode === 'width'
            ? (elRect.width / trackRect.width) * 100
            : ((elRect.left + elRect.width / 2 - trackRect.left) / trackRect.width) * 100;
        return Number.isFinite(pct) ? Math.min(Math.max(pct, 0), 100) : fallback;
    };

    marksData.forEach((course, idx) => {
        // Parse code and short name from full course title
        const codeMatch = course.courseName.match(/^([A-Z]{2,4}\d{4})/i);
        const code = codeMatch ? codeMatch[1] : course.courseName.substring(0, 7);
        // Strip code prefix and section suffix for display
        const displayName = course.courseName
            .replace(/^[A-Z]{2,4}\d{4}\s*[-–:]?\s*/i, '')
            .replace(/\s*\(.*\)$/, '')
            .trim();

        // --- BEST OF N & WEIGHT RECONCILIATION PREPROCESSING ---
        // (Handled globally by applyBestOfNPreprocessing + reconcileCategoryWeights at the start of renderMarksDashboard)

        // Compute overall & rolled-up category stats for this course
        const stats = computeCourseStats(course);
        const {
            totalObtained,
            gradedWeight,
            ungradedWeight,
            overallPct,
            isFullyGraded
        } = stats;
        let { totalAvgObtained, avgGradedWeight, classAvgPct } = stats;
        const tier = pctToGrade(overallPct);

        const tab = document.createElement('button');
        tab.type = 'button';
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-selected', idx === activeCourse ? 'true' : 'false');
        tab.className = 'ff-tab' + (idx === activeCourse ? ' active' : '') + (isFullyGraded ? ' ff-tab-golden' : '');
        tab.dataset.gradeTier = getGradeTierKey(tier.label);
        tab.innerHTML = `
            <span class="ff-tab-head">
                <span class="ff-tab-code">${esc(code)}</span>
                ${gradedWeight > 0 ? `<span class="ff-tab-grade" data-grade-tier="${getGradeTierKey(tier.label)}">${esc(tier.label)}</span>` : ''}
            </span>
            <span class="ff-tab-name">${esc(displayName)}</span>
            <span class="ff-tab-meter" aria-hidden="true"><span style="width:${Math.min(Math.max(overallPct, 0), 100).toFixed(1)}%"></span></span>
        `;
        tab.addEventListener('click', () => {
            if (idx === activeCourse) return;
            clearTimeout(_initialBarTimer);
            _initialBarTimer = null;

            const prevPanel = panels[activeCourse];
            const prevTrack = prevPanel?.querySelector('.ff-bar-track');
            const prevBar = prevPanel?.querySelector('.ff-bar-fill');
            const prevPtrAvg = prevPanel?.querySelector('.ff-ptr-avg');
            const prevBarPct = prevBar ? getLivePct(prevBar, prevTrack, 'width') : null;
            const prevAvgPct = prevPtrAvg ? getLivePct(prevPtrAvg, prevTrack, 'left') : null;

            tabBar.querySelectorAll('.ff-tab').forEach(t => {
                t.classList.remove('active');
                t.setAttribute('aria-selected', 'false');
            });
            tab.classList.add('active');
            tab.setAttribute('aria-selected', 'true');
            panels.forEach((p, i) => p.style.display = i === idx ? '' : 'none');
            activeCourse = idx;

            const nextPanel = panels[idx];
            const nextBar = nextPanel?.querySelector('.ff-bar-fill');
            const nextPtrMe = nextPanel?.querySelector('.ff-ptr-me');
            const nextPtrAvg = nextPanel?.querySelector('.ff-ptr-avg');
            if (nextBar && prevBarPct !== null) {
                const targetPct = Math.min(Math.max(parseFloat(nextBar.dataset.pct) || 0, 0), 100);
                const shouldMorphAvg = Boolean(nextPtrAvg && prevAvgPct !== null);
                const targetAvgPct = shouldMorphAvg
                    ? Math.min(Math.max(parseFloat(nextPtrAvg.dataset.pct) || 0, 0), 100)
                    : null;

                nextBar.classList.add('ff-bar-morph');
                nextBar.classList.remove('ff-bar-swerve');
                nextBar.style.transition = 'none';
                nextBar.style.width = `${prevBarPct.toFixed(1)}%`;

                if (nextPtrMe) {
                    nextPtrMe.classList.add('ff-bar-morph');
                    nextPtrMe.style.transition = 'none';
                    nextPtrMe.style.left = `${prevBarPct.toFixed(1)}%`;
                }
                if (shouldMorphAvg) {
                    nextPtrAvg.classList.add('ff-bar-morph');
                    nextPtrAvg.style.transition = 'none';
                    nextPtrAvg.style.left = `${prevAvgPct.toFixed(1)}%`;
                }

                void nextBar.offsetWidth;

                nextBar.style.transition = '';
                nextBar.classList.add('ff-bar-swerve');
                nextBar.style.width = `${targetPct.toFixed(1)}%`;
                if (nextPtrMe) {
                    nextPtrMe.style.transition = '';
                    nextPtrMe.style.left = `${targetPct.toFixed(1)}%`;
                }
                if (shouldMorphAvg) {
                    nextPtrAvg.style.transition = '';
                    nextPtrAvg.style.left = `${targetAvgPct.toFixed(1)}%`;
                }
            }
        });
        tabBar.appendChild(tab);

        // ─ Panel for this course ─────────────────────────────────────
        const panel = document.createElement('div');
        panel.className = 'ff-course-panel';
        panel.dataset.courseIdx = String(idx);
        panel.style.display = idx === activeCourse ? '' : 'none';
        root.appendChild(panel);
        panels.push(panel);

        // Build overall progress card
        const overallCard = document.createElement('div');
        overallCard.className = 'ff-progress-card ff-overall-card';

        // Use true class average from Grand Total if weightage is completely exhausted
        if (course.grandTotal && course.grandTotal.classAverage !== null && ungradedWeight <= 0.01) {
            classAvgPct = course.grandTotal.classAverage;
            totalAvgObtained = course.grandTotal.classAverage;
            avgGradedWeight = 100;
        }

        const tierGpa = tier.gpa.toFixed(2);

        const thresholdsHtml = `
            <div class="ff-thresholds">
                ${GPA_TIERS.filter(t => t.pct > 0).map(t => {
                    const hideLine = Math.abs(t.pct - overallPct) < 1.0 || (classAvgPct > 0 && Math.abs(t.pct - classAvgPct) < 1.0);
                    const isGolden = t.label === tier.label;
                    return `
                    <div class="ff-threshold" style="left: ${t.pct}%">
                        <div class="ff-threshold-line${hideLine ? ' is-hidden' : ''}"></div>
                        <span class="ff-threshold-pct ${isGolden ? 'ff-threshold-golden' : ''}">${t.pct}</span>
                        <span class="ff-threshold-label ${isGolden ? 'ff-threshold-golden' : ''}">${t.label}</span>
                    </div>
                    `;
                }).join('')}
            </div>
        `;

        const clampedPct = Math.min(Math.max(overallPct, 0), 100).toFixed(1);
        const clampedAvgPct = Math.min(Math.max(classAvgPct, 0), 100).toFixed(1);
        const isInitialActive = idx === activeCourse;

        const deltaPts = classAvgPct > 0 ? overallPct - classAvgPct : null;
        const deltaHtml = deltaPts === null ? '' : `<span class="ff-hero-delta ${deltaPts >= 0 ? 'is-up' : 'is-down'}">${deltaPts >= 0 ? '+' : '−'}${Math.abs(deltaPts).toFixed(1)} pts vs class</span>`;
        overallCard.innerHTML = `
            <div class="ff-hero-head">
                <div class="ff-hero-titles">
                    <span class="ff-hero-code">${esc(code)}</span>
                    <h3 class="ff-course-title">${esc(displayName)}</h3>
                    ${window.ffQuips ? `<p class="ff-quip">${esc(window.ffQuips.marksHero({ pct: overallPct, graded: gradedWeight, classAvg: classAvgPct, seed: code }))}</p>` : ''}
                </div>
                <div class="ff-oa-label">${isFullyGraded ? 'Final standing' : `Standing so far · ${gradedWeight.toFixed(0)}% graded`}</div>
            </div>
            <div class="ff-big-score-row">
                <div class="ff-big-score">${overallPct.toFixed(2)}% <span class="ff-gpa-badge" data-grade-tier="${getGradeTierKey(tier.label)}"><span class="ff-stamp-grade">${tier.label}</span><span class="ff-stamp-gpa">${tierGpa} GPA</span></span></div>
                <div class="ff-hero-side">
                    ${deltaHtml}
                    ${classAvgPct > 0 ? `
                    <div class="ff-right-avg-text">
                        Class average<br>
                        <strong>${classAvgPct.toFixed(2)}%</strong>
                    </div>` : ''}
                </div>
            </div>
            <div class="ff-bar-wrapper">
                <div class="ff-bar-track">
                    <div class="ff-bar-fill" style="width:${isInitialActive ? '0%' : clampedPct + '%'}" data-pct="${clampedPct}"></div>
                    <div class="ff-ptr ff-ptr-me" style="left:${isInitialActive ? '0%' : clampedPct + '%'}" data-pct="${clampedPct}">
                        <span class="ff-ptr-label-me">&#9660; ${overallPct.toFixed(2)}%</span>
                        <div class="ff-ptr-line-me"></div>
                    </div>
                    ${classAvgPct > 0 ? `
                    <div class="ff-ptr ff-ptr-avg" style="left:${clampedAvgPct}%" data-pct="${clampedAvgPct}">
                        <div class="ff-ptr-line-avg"></div>
                        <span class="ff-ptr-label">Class ${classAvgPct.toFixed(1)}%</span>
                    </div>` : ''}
                    ${thresholdsHtml}
                </div>
            </div>
            <div class="ff-stats-row">
                <span>Graded to date <strong>${totalObtained.toFixed(2)} / ${gradedWeight.toFixed(2)} wt</strong></span>
                ${classAvgPct > 0 ? `<span>Class on the same work <strong>${totalAvgObtained.toFixed(2)} / ${avgGradedWeight.toFixed(2)} wt</strong></span>` : ''}
            </div>

        `;

        // GPA projection row
        const gpaRow = buildGpaProjectionRow(overallPct, gradedWeight, ungradedWeight);
        overallCard.appendChild(gpaRow);
        const relRow = buildRelativeRow(overallPct, classAvgPct);
        if (relRow) overallCard.appendChild(relRow);
        panel.appendChild(overallCard);

        // Animate the bar fill for the initially visible course
        if (isInitialActive) {
            requestAnimationFrame(() => {
                clearTimeout(_initialBarTimer);
                _initialBarTimer = setTimeout(() => {
                    _initialBarTimer = null;
                    if (!panel.isConnected || panel.style.display === 'none') return;
                    const bar = overallCard.querySelector('.ff-bar-fill[data-pct]');
                    const ptrMe = overallCard.querySelector('.ff-ptr-me[data-pct]');
                    if (!bar) return;
                    const target = `${Math.min(Math.max(parseFloat(bar.dataset.pct) || 0, 0), 100).toFixed(1)}%`;
                    bar.classList.remove('ff-bar-swerve');
                    void bar.offsetWidth;
                    bar.classList.add('ff-bar-swerve');
                    bar.style.width = target;
                    if (ptrMe) ptrMe.style.left = target;
                }, 60);
            });
        }

        // ─ Category cards grid ───────────────────────────────────────
        const grid = document.createElement('div');
        grid.className = 'ff-cards-grid';
        panel.appendChild(grid);

        course.categories.forEach(cat => {
            if (!cat.items || cat.items.length === 0) return;

            const {
                catObtained,
                catTotal,
                catWeight,
                catAvgObtained,
                catAvgTotal,
                catAvgWeight,
                catTotalWeight,
                comparableObtained,
                comparableAvg,
                catWtObtained,
                catAvgWtObtained,
                hasAvg
            } = stats.categoryStats.get(cat);
            const catPct = catTotal > 0 ? (catObtained / catTotal * 100) : 0;
            const catAvgPct = (hasAvg && catAvgTotal > 0) ? (catAvgObtained / catAvgTotal * 100) : 0;
            const isBelow = hasAvg && catPct < catAvgPct;

            const catDiff = hasAvg ? (comparableObtained - comparableAvg) : null;
            const diffSign = catDiff !== null ? (catDiff >= 0 ? '+' : '') : '';
            const diffClass = catDiff !== null ? (catDiff >= 0 ? 'is-positive' : 'is-negative') : '';

            const card = document.createElement('div');
            card.className = 'ff-card' + (isBelow ? ' ff-alert' : '');

            card.innerHTML = `
                <div class="ff-card-top-row">
                    <span class="ff-card-weight-meta">${catTotalWeight.toFixed(1)}% of grade</span>
                    ${catDiff !== null ? `<span class="ff-card-diff ${diffClass}" title="Raw marks difference vs class average">${diffSign}${catDiff.toFixed(2)} vs class</span>` : ''}
                </div>
                <p class="ff-cat-title">${esc(cat.name)}</p>
                <div class="ff-card-scores">
                    <div class="ff-score-col ff-my-score-col" role="button" tabindex="0" title="Click to toggle between marks and weightage">
                        <span class="ff-score-label">You <span class="ff-swap-cue" aria-hidden="true">⇄</span></span>
                        <span class="ff-score ff-my-score-val">${catObtained.toFixed(2)} / ${catTotal.toFixed(2)}</span>
                    </div>
                    ${hasAvg ? `
                    <div class="ff-score-col right ff-avg-score-col" role="button" tabindex="0" title="Click to toggle between marks and weightage">
                        <span class="ff-score-label">Class avg <span class="ff-swap-cue" aria-hidden="true">⇄</span></span>
                        <span class="ff-score-avg ff-avg-score-val">${catAvgObtained.toFixed(2)} / ${catAvgTotal.toFixed(2)}</span>
                    </div>` : ''}
                </div>
                <div class="ff-cat-meter" aria-hidden="true">
                    <span class="ff-cat-meter-me" style="width:${Math.min(100, Math.max(0, catPct)).toFixed(1)}%"></span>
                    ${hasAvg ? `<span class="ff-cat-meter-avg" style="left:${Math.min(100, Math.max(0, catAvgPct)).toFixed(1)}%"></span>` : ''}
                </div>
                ${(() => { const q = window.ffQuips ? window.ffQuips.category({ pct: catPct, avgPct: catAvgPct, hasAvg, seed: cat.name }) : ''; return q ? `<p class="ff-cat-quip">${esc(q)}</p>` : ''; })()}
            `;

            let showMyWeightage = false;
            const myScoreCol = card.querySelector('.ff-my-score-col');
            const myScoreVal = card.querySelector('.ff-my-score-val');
            if (myScoreCol && myScoreVal) {
                myScoreCol.addEventListener('click', () => {
                    myScoreVal.style.opacity = '0';
                    setTimeout(() => {
                        showMyWeightage = !showMyWeightage;
                        myScoreVal.textContent = showMyWeightage 
                            ? `${catWtObtained.toFixed(2)} / ${catWeight.toFixed(1)} wt` 
                            : `${catObtained.toFixed(2)} / ${catTotal.toFixed(2)}`;
                        myScoreVal.style.opacity = '1';
                    }, 150);
                });
                myScoreCol.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); myScoreCol.click(); }
                });
            }

            if (hasAvg) {
                let showAvgWeightage = false;
                const avgScoreCol = card.querySelector('.ff-avg-score-col');
                const avgScoreVal = card.querySelector('.ff-avg-score-val');
                if (avgScoreCol && avgScoreVal) {
                    avgScoreCol.addEventListener('click', () => {
                        avgScoreVal.style.opacity = '0';
                        setTimeout(() => {
                            showAvgWeightage = !showAvgWeightage;
                            avgScoreVal.textContent = showAvgWeightage 
                                ? `${catAvgWtObtained.toFixed(2)} / ${catAvgWeight.toFixed(1)} wt` 
                                : `${catAvgObtained.toFixed(2)} / ${catAvgTotal.toFixed(2)}`;
                            avgScoreVal.style.opacity = '1';
                        }, 150);
                    });
                    avgScoreCol.addEventListener('keydown', (e) => {
                        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); avgScoreCol.click(); }
                    });
                }
            }

            // Item rows
            const itemsTable = document.createElement('div');
            itemsTable.className = 'ff-items-table';

            cat.items.forEach(item => {
                const obtainedStr = (item.obtained !== null && item.obtained !== undefined) ? item.obtained : '-';
                const itemPct = (item.total > 0 && item.obtained !== null && item.obtained !== undefined) ? (item.obtained / item.total * 100) : 0;
                const avgPct  = (item.avg !== null && item.avg !== undefined && item.total > 0) ? (item.avg / item.total * 100) : null;
                const isItemBelow = avgPct !== null && item.obtained !== null && item.obtained !== undefined && itemPct < avgPct;

                // Change detection badges
                const courseKey = `${course.courseName}||${cat.name}||${item.label}`;
                let badge = '';
                if (item._isDropped) {
                    badge = '<span class="ff-badge-dropped">DROPPED</span>';
                } else {
                    if (changedKeys && changedKeys.has(courseKey + '|NEW'))     badge = '<span class="ff-badge-new">NEW</span>';
                    if (changedKeys && changedKeys.has(courseKey + '|UPDATED')) badge = '<span class="ff-badge-upd">UPD</span>';
                }

                const minMaxHtml = (item.min !== null && item.max !== null)
                    ? `<span class="ff-item-minmax">Min ${esc(String(item.min))} | Max ${esc(String(item.max))}</span>` : '';

                const row = document.createElement('div');
                row.id = `item-${idx}-${safeId(cat.name)}-${safeId(item.label)}`;
                row.className = 'ff-item-row' + (isItemBelow ? ' ff-item-below' : '');
                if (item._isDropped) row.classList.add('is-dropped');
                let itemName = item.label;
                if (!isNaN(itemName) || itemName.length <= 2) {
                    itemName = cat.name + ' #' + itemName;
                }

                const effW = getItemWeight(item);
                const wtTitle = (typeof item._effectiveWeight === 'number')
                    ? `Contributes ${Number(effW.toFixed(3))}% to final grade (FLEX displays ${item.weight}%)`
                    : `Contributes ${item.weight}% to final grade`;

                row.innerHTML = `
                    <span class="ff-item-label ff-item-label-cell">
                        ${isItemBelow ? '<i class="ff-warn-icon">!</i>' : ''}
                        ${badge}<span class="ff-item-label-text" title="${esc(itemName)}">${esc(itemName)}</span>
                    </span>
                    <span class="ff-item-weightage ff-item-weightage-cell" title="${esc(wtTitle)}">${esc(String(item.weight))}%</span>
                    <span class="ff-item-val ff-item-val-cell">${esc(String(obtainedStr))} / ${esc(String(item.total))}</span>
                    <span class="ff-item-avg ff-item-avg-cell">${item.avg !== null && item.avg !== undefined ? `avg ${esc(String(item.avg.toFixed ? item.avg.toFixed(1) : item.avg))}` : ''}</span>
                    <span class="ff-item-minmax-cell">${minMaxHtml}</span>
                `;
                itemsTable.appendChild(row);
            });

            card.appendChild(itemsTable);
            grid.appendChild(card);
        });

        // ─ Grand Final Marks Card ─────────────────────────────────────
        if (course.grandTotal) {
            const gt = course.grandTotal;
            const gtCard = document.createElement('div');
            gtCard.className = 'ff-grand-total-card';
            gtCard.dataset.courseName = course.courseName;
            
            const totalStr = gt.totalMarks !== null ? gt.totalMarks : '-';
            const obtStr = gt.obtainedMarks !== null ? gt.obtainedMarks : '-';
            const avgStr = gt.classAverage !== undefined && gt.classAverage !== null ? gt.classAverage : '-';
            const minStr = gt.min !== null ? gt.min : '-';
            const maxStr = gt.max !== null ? gt.max : '-';
            const stdStr = gt.stdDev !== null ? gt.stdDev : '-';
            
            gtCard.innerHTML = `
                <div class="ff-gt-header">Grand total <span>as published on Flex</span></div>
                <div class="ff-gt-grid">
                    <div class="ff-gt-stat"><span class="ff-gt-label">TOTAL</span><span class="ff-gt-val">${esc(String(totalStr))}</span></div>
                    <div class="ff-gt-stat"><span class="ff-gt-label">OBTAINED</span><span class="ff-gt-val ff-gt-highlight">${esc(String(obtStr))}</span></div>
                    <div class="ff-gt-stat"><span class="ff-gt-label">CLASS AVG</span><span class="ff-gt-val">${esc(String(avgStr))}</span></div>
                    <div class="ff-gt-stat"><span class="ff-gt-label">MIN</span><span class="ff-gt-val">${esc(String(minStr))}</span></div>
                    <div class="ff-gt-stat"><span class="ff-gt-label">MAX</span><span class="ff-gt-val">${esc(String(maxStr))}</span></div>
                    <div class="ff-gt-stat"><span class="ff-gt-label">STD DEV</span><span class="ff-gt-val">${esc(String(stdStr))}</span></div>
                </div>
            `;
            
            panel.appendChild(gtCard);
        }
    });

    // Record explicit non-credit courses from Marks and background-sync missing credit hours from Transcript
    const marksCodes = [];
    marksData.forEach(course => {
        const upperCode = normalizeCourseCode(course.courseName);
        if (!upperCode) return;
        marksCodes.push(upperCode);
        if (_crCache[upperCode] === undefined && isNonCreditCourse({ code: upperCode, courseName: course.courseName })) {
            _crCache[upperCode] = 0;
            _ncCache[upperCode] = true;
        }
    });
    if (marksCodes.length > 0 && typeof window.ffEnsureCreditHoursForCodes === 'function') {
        window.ffEnsureCreditHoursForCodes(marksCodes);
    }

    // ── TRIGGER FIRST-TIME OR PENDING REPLAY TUTORIAL ──
    try {
        const rawPending = sessionStorage.getItem(FF_PENDING_TUTORIAL_KEY);
        if (rawPending) {
            sessionStorage.removeItem(FF_PENDING_TUTORIAL_KEY);
            const ts = parseInt(rawPending, 10);
            if (!isNaN(ts) && Date.now() - ts < FF_PENDING_TUTORIAL_TTL_MS) {
                window._ffReplayPending = true;
            }
        }
    } catch (e) {}

    const scheduleTutorialLaunch = () => {
        clearTimeout(window._ffPendingTutorialTimer);
        window._ffPendingTutorialTimer = setTimeout(() => {
            window._ffReplayPending = false;
            window._ffPendingTutorialTimer = null;
            if (ffUIEnabled && window.ffRunTutorial && document.querySelector('#ff-root .ff-course-panel')) {
                window.ffRunTutorial();
            }
        }, 800); // Wait for DOM injection and CSS animations to settle
    };

    if (window._ffReplayPending) {
        try { chrome.storage.local.set({ ff_tutorial_v2_status: 'in_progress' }); } catch (e) {}
        scheduleTutorialLaunch();
    } else {
        try {
            chrome.storage.local.get(['ff_tutorial_v2_status'], (res) => {
                if (!res.ff_tutorial_v2_status || res.ff_tutorial_v2_status === 'unseen') {
                    chrome.storage.local.set({ ff_tutorial_v2_status: 'in_progress' });
                    scheduleTutorialLaunch();
                }
            });
        } catch(e) {}
    }
}
window.ffRunMarks = (isSilent) => { if (typeof runMarks === 'function') runMarks(isSilent); };

window.updateGrandTotalCardsInDOM = (marksData) => {
    applyBestOfNPreprocessing(marksData);
    reconcileCategoryWeights(marksData);
    marksData.forEach(course => {
        if (!course.grandTotal) return;
        let gtCard = Array.from(document.querySelectorAll('.ff-grand-total-card')).find(el => el.dataset.courseName === course.courseName);
        if (!gtCard) {
            const panels = Array.from(document.querySelectorAll('#ff-root > div')).filter(div => !div.classList.contains('ff-header') && !div.classList.contains('ff-updates-drawer') && div.querySelector('.ff-progress-card'));
            const panel = panels[marksData.indexOf(course)];
            if (!panel) return;
            
            gtCard = document.createElement('div');
            gtCard.className = 'ff-grand-total-card';
            gtCard.dataset.courseName = course.courseName;
            panel.appendChild(gtCard);
        }
        
        const gt = course.grandTotal;
        const totalStr = gt.totalMarks !== null ? gt.totalMarks : '-';
        const obtStr = gt.obtainedMarks !== null ? gt.obtainedMarks : '-';
        const avgStr = gt.classAverage !== undefined && gt.classAverage !== null ? gt.classAverage : '-';
        const minStr = gt.min !== null ? gt.min : '-';
        const maxStr = gt.max !== null ? gt.max : '-';
        const stdStr = gt.stdDev !== null ? gt.stdDev : '-';
        
        gtCard.innerHTML = `
            <div class="ff-gt-header">Grand total <span>as published on Flex</span></div>
            <div class="ff-gt-grid">
                <div class="ff-gt-stat"><span class="ff-gt-label">TOTAL</span><span class="ff-gt-val">${esc(String(totalStr))}</span></div>
                <div class="ff-gt-stat"><span class="ff-gt-label">OBTAINED</span><span class="ff-gt-val ff-gt-highlight">${esc(String(obtStr))}</span></div>
                <div class="ff-gt-stat"><span class="ff-gt-label">CLASS AVG</span><span class="ff-gt-val">${esc(String(avgStr))}</span></div>
                <div class="ff-gt-stat"><span class="ff-gt-label">MIN</span><span class="ff-gt-val">${esc(String(minStr))}</span></div>
                <div class="ff-gt-stat"><span class="ff-gt-label">MAX</span><span class="ff-gt-val">${esc(String(maxStr))}</span></div>
                <div class="ff-gt-stat"><span class="ff-gt-label">STD DEV</span><span class="ff-gt-val">${esc(String(stdStr))}</span></div>
            </div>
        `;
        
        // ── SURGICAL UPDATE OF ENTIRE PERFORMANCE CARD ──
        // The panel is the direct parent of the grand total card (a plain div with no class)
        const panel = gtCard.parentElement;
        if (!panel) return;
        
        // Recompute the user's overall score from latest data
        const {
            totalObtained,
            gradedWeight,
            totalAvgObtained,
            avgGradedWeight,
            overallPct
        } = computeCourseStats(course);
        const tier = pctToGrade(overallPct);
        
        // Update big score text + GPA badge
        const bigScore = panel.querySelector('.ff-big-score');
        if (bigScore) {
            if (bigScore.firstChild && bigScore.firstChild.nodeType === 3) {
                bigScore.firstChild.nodeValue = overallPct.toFixed(2) + '% ';
            }
            const badge = bigScore.querySelector('.ff-gpa-badge');
            if (badge) {
                badge.dataset.gradeTier = getGradeTierKey(tier.label);
                badge.innerHTML = `<span class="ff-stamp-grade">${tier.label}</span><span class="ff-stamp-gpa">${tier.gpa.toFixed(2)} GPA</span>`;
            }
        }
        // Keep the course tab's grade + meter in step with live data
        try {
            const tabIdx = Number(panel.dataset.courseIdx);
            const tabEl = Number.isFinite(tabIdx) ? document.querySelectorAll('#ff-root .ff-course-tabs .ff-tab')[tabIdx] : null;
            if (tabEl) {
                tabEl.dataset.gradeTier = getGradeTierKey(tier.label);
                const g = tabEl.querySelector('.ff-tab-grade');
                if (g) { g.textContent = tier.label; g.dataset.gradeTier = getGradeTierKey(tier.label); }
                const m = tabEl.querySelector('.ff-tab-meter > span');
                if (m) m.style.width = Math.min(Math.max(overallPct, 0), 100).toFixed(1) + '%';
            }
        } catch (e) {}
        
        // Update bar fill
        const clampedPctStr = Math.min(Math.max(overallPct, 0), 100).toFixed(1);
        const barFill = panel.querySelector('.ff-bar-fill');
        if (barFill) {
            barFill.dataset.pct = clampedPctStr;
            barFill.style.width = `${clampedPctStr}%`;
        }
        
        // Update "me" pointer
        const ptrMe = panel.querySelector('.ff-ptr-me');
        if (ptrMe) {
            ptrMe.dataset.pct = clampedPctStr;
            ptrMe.style.left = `${clampedPctStr}%`;
        }
        
        const ptrLabelMe = panel.querySelector('.ff-ptr-label-me');
        if (ptrLabelMe) ptrLabelMe.innerHTML = `&#9660; ${overallPct.toFixed(2)}%`;
        
        // Update stats row — graded to date
        const statsRow = panel.querySelector('.ff-stats-row');
        if (statsRow) {
            const spans = statsRow.querySelectorAll('span');
            if (spans.length > 0) {
                spans[0].innerHTML = `Graded to date <strong>${totalObtained.toFixed(2)} / ${gradedWeight.toFixed(2)} wt</strong>`;
            }
        }
        
        // ── UPDATE CLASS AVERAGE IF WEIGHTAGE IS 100% ──
        let classAvgPct = avgGradedWeight > 0 ? (totalAvgObtained / avgGradedWeight * 100) : 0;
        let displayAvgObtained = totalAvgObtained;
        let displayAvgTotal = avgGradedWeight;
        
        if (gt.classAverage !== null && gt.classAverage !== undefined && (100 - gradedWeight) <= 0.01) {
            classAvgPct = gt.classAverage;
            displayAvgObtained = gt.classAverage;
            displayAvgTotal = 100;
        }
        
        if (classAvgPct > 0) {
            const rightAvgText = panel.querySelector('.ff-right-avg-text strong');
            if (rightAvgText) rightAvgText.textContent = classAvgPct.toFixed(2) + '%';
            const relEl = panel.querySelector('.ff-rel-row');
            if (relEl) fillRelativeRow(relEl, overallPct, classAvgPct);
            const deltaEl = panel.querySelector('.ff-hero-delta');
            if (deltaEl) {
                const d = overallPct - classAvgPct;
                deltaEl.className = 'ff-hero-delta ' + (d >= 0 ? 'is-up' : 'is-down');
                deltaEl.textContent = `${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(1)} pts vs class`;
            }
            
            const clampedAvgStr = Math.min(Math.max(classAvgPct, 0), 100).toFixed(1);
            const ptrAvg = panel.querySelector('.ff-ptr-avg');
            if (ptrAvg) {
                ptrAvg.dataset.pct = clampedAvgStr;
                ptrAvg.style.left = `${clampedAvgStr}%`;
            }
            
            const ptrLabel = panel.querySelector('.ff-ptr-avg .ff-ptr-label');
            if (ptrLabel) ptrLabel.textContent = 'Class ' + classAvgPct.toFixed(1) + '%';
            
            if (statsRow) {
                const spans = statsRow.querySelectorAll('span');
                if (spans.length > 1) {
                    spans[1].innerHTML = `Class on the same work <strong>${displayAvgObtained.toFixed(2)} / ${displayAvgTotal.toFixed(2)} wt</strong>`;
                }
            }
        }
    });
};

// ── GPA Projection Row ──────────────────────────────────────────────────
// ── Shared Custom Select Dropdown (matches Marks/Attendance selector) ───────
function closeActiveCustomSelect(restoreFocus = false) {
    if (!_activeCustomSelect) return;
    const state = _activeCustomSelect;
    _activeCustomSelect = null;

    document.removeEventListener('click', state.onOutsideClick);
    window.removeEventListener('resize', state.onResize);
    window.removeEventListener('scroll', state.onWindowScroll);
    document.removeEventListener('keydown', state.onMenuKeydown);
    if (state.scrollContainer && state.onScroll) {
        state.scrollContainer.removeEventListener('scroll', state.onScroll);
    }
    if (state.drawerEl && state.onDrawerTransitionEnd) {
        state.drawerEl.removeEventListener('transitionend', state.onDrawerTransitionEnd);
    }

    if (state.trigger) {
        state.trigger.classList.remove('open');
        state.trigger.setAttribute('aria-expanded', 'false');
    }
    if (state.menu) {
        state.menu.classList.remove('open');
        const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (reduced) {
            state.menu.remove();
        } else {
            setTimeout(() => {
                if (state.menu && state.menu.isConnected) state.menu.remove();
            }, 180);
        }
    }
    if (restoreFocus && state.trigger && state.trigger.isConnected) {
        state.trigger.focus();
    }
}

function enhanceCustomSelect(nativeSelect, opts = {}) {
    if (!nativeSelect) return null;
    const {
        triggerClass = '',
        menuClass = '',
        align = 'right',
        minMenuWidth = 136
    } = opts;

    nativeSelect.style.display = 'none';
    nativeSelect.setAttribute('aria-hidden', 'true');
    nativeSelect.tabIndex = -1;

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = ['ff-semester-selector', 'ff-custom-select-trigger', triggerClass].filter(Boolean).join(' ');
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');

    const labelSpan = document.createElement('span');
    labelSpan.className = 'ff-custom-select-label';
    trigger.appendChild(labelSpan);
    trigger.insertAdjacentHTML(
        'beforeend',
        '<svg class="ff-semester-chevron" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>'
    );

    const syncTrigger = (shouldClose = true) => {
        const selectedOpt = nativeSelect.selectedOptions[0] || Array.from(nativeSelect.options).find(o => !o.hidden) || nativeSelect.options[0];
        labelSpan.textContent = selectedOpt ? selectedOpt.textContent.trim() : '';
        trigger.disabled = Boolean(nativeSelect.disabled);
        trigger.classList.toggle('ff-gpa-select-f', nativeSelect.classList.contains('ff-gpa-select-f'));
        if (shouldClose && _activeCustomSelect && _activeCustomSelect.nativeSelect === nativeSelect) {
            closeActiveCustomSelect(false);
        }
    };

    const openMenu = (focusTarget = null) => {
        if (nativeSelect.disabled) return;
        if (_activeCustomSelect && _activeCustomSelect.nativeSelect === nativeSelect) {
            closeActiveCustomSelect(false);
            return;
        }
        closeActiveCustomSelect(false);

        const menu = document.createElement('div');
        menu.className = ['ff-semester-dropdown', 'ff-custom-select-menu', menuClass].filter(Boolean).join(' ');
        menu.setAttribute('role', 'listbox');
        menu.style.position = 'fixed';
        menu.style.zIndex = '10050';

        const visibleOpts = Array.from(nativeSelect.options).filter(o => !o.hidden);
        visibleOpts.forEach(opt => {
            const isSelected = opt.value === nativeSelect.value && !opt.disabled;
            const item = document.createElement('button');
            item.type = 'button';
            item.className = 'ff-semester-option' + (isSelected ? ' active' : '') + (opt.disabled ? ' is-disabled' : '');
            item.setAttribute('role', 'option');
            item.setAttribute('aria-selected', isSelected ? 'true' : 'false');
            if (opt.disabled) {
                item.disabled = true;
                item.setAttribute('aria-disabled', 'true');
            }
            item.textContent = opt.textContent.trim();
            item.addEventListener('click', (e) => {
                e.stopPropagation();
                if (opt.disabled) return;
                nativeSelect.value = opt.value;
                syncTrigger(false);
                nativeSelect.dispatchEvent(new Event('change', { bubbles: true }));
                closeActiveCustomSelect(e.detail === 0);
            });
            menu.appendChild(item);
        });

        document.body.appendChild(menu);

        const positionMenu = () => {
            const rect = trigger.getBoundingClientRect();
            const menuW = Math.max(rect.width, minMenuWidth);
            const vpW = document.documentElement.clientWidth || window.innerWidth;
            const vpH = document.documentElement.clientHeight || window.innerHeight;
            menu.style.width = menuW + 'px';
            menu.style.minWidth = menuW + 'px';

            const left = align === 'right'
                ? Math.max(8, Math.min(vpW - menuW - 8, rect.right - menuW))
                : Math.max(8, Math.min(vpW - menuW - 8, rect.left));

            menu.classList.remove('ff-drop-up');
            const naturalH = Math.min(menu.scrollHeight || 365, 365);
            const spaceBelow = vpH - rect.bottom - 10;
            const spaceAbove = rect.top - 10;

            if (spaceBelow < naturalH && spaceAbove > spaceBelow) {
                const maxH = Math.max(120, Math.min(365, spaceAbove));
                const usedH = Math.min(naturalH, maxH);
                menu.style.maxHeight = maxH + 'px';
                menu.style.top = Math.max(8, rect.top - usedH - 6) + 'px';
                menu.style.transformOrigin = align === 'right' ? 'bottom right' : 'bottom left';
                menu.classList.add('ff-drop-up');
            } else {
                menu.style.maxHeight = Math.max(120, Math.min(365, spaceBelow)) + 'px';
                menu.style.top = (rect.bottom + 6) + 'px';
                menu.style.transformOrigin = align === 'right' ? 'top right' : 'top left';
            }
            menu.style.left = left + 'px';
        };

        positionMenu();

        trigger.classList.add('open');
        trigger.setAttribute('aria-expanded', 'true');

        const scrollContainer = trigger.closest('.ff-gpa-list');
        const drawerEl = trigger.closest('.ff-gpa-sidebar');
        const onDrawerTransitionEnd = (e) => {
            if (e.target === drawerEl && _activeCustomSelect && _activeCustomSelect.menu === menu) {
                positionMenu();
            }
        };
        const onOutsideClick = (e) => {
            if (!menu.contains(e.target) && !trigger.contains(e.target)) {
                closeActiveCustomSelect(false);
            }
        };
        const onResize = () => closeActiveCustomSelect(false);
        const onWindowScroll = () => closeActiveCustomSelect(false);
        const onScroll = () => closeActiveCustomSelect(false);
        const onMenuKeydown = (e) => {
            const enabled = Array.from(menu.querySelectorAll('.ff-semester-option:not(:disabled)'));
            if (e.key === 'Tab') {
                closeActiveCustomSelect(false);
                return;
            }
            if (enabled.length === 0) return;
            const curIdx = enabled.indexOf(document.activeElement);
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                const next = curIdx === -1 ? 0 : (curIdx + 1) % enabled.length;
                enabled[next].focus();
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                const prev = curIdx === -1 ? enabled.length - 1 : (curIdx - 1 + enabled.length) % enabled.length;
                enabled[prev].focus();
            } else if (e.key === 'Home') {
                e.preventDefault();
                enabled[0].focus();
            } else if (e.key === 'End') {
                e.preventDefault();
                enabled[enabled.length - 1].focus();
            }
        };

        _activeCustomSelect = {
            nativeSelect,
            trigger,
            menu,
            scrollContainer,
            drawerEl,
            onDrawerTransitionEnd,
            onOutsideClick,
            onResize,
            onWindowScroll,
            onScroll,
            onMenuKeydown
        };

        document.addEventListener('click', onOutsideClick);
        window.addEventListener('resize', onResize);
        window.addEventListener('scroll', onWindowScroll, { passive: true });
        document.addEventListener('keydown', onMenuKeydown);
        if (scrollContainer) scrollContainer.addEventListener('scroll', onScroll, { passive: true });
        if (drawerEl) drawerEl.addEventListener('transitionend', onDrawerTransitionEnd);

        requestAnimationFrame(() => {
            if (_activeCustomSelect && _activeCustomSelect.menu === menu) {
                menu.classList.add('open');
                menu.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
                if (focusTarget === 'active-or-first') {
                    const targetEl = menu.querySelector('.ff-semester-option.active:not(:disabled)') || menu.querySelector('.ff-semester-option:not(:disabled)');
                    if (targetEl) targetEl.focus();
                } else if (focusTarget === 'last') {
                    const enabled = menu.querySelectorAll('.ff-semester-option:not(:disabled)');
                    if (enabled.length > 0) enabled[enabled.length - 1].focus();
                }
            }
        });
    };

    trigger.addEventListener('click', (e) => {
        e.stopPropagation();
        openMenu(null);
    });
    trigger.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!_activeCustomSelect || _activeCustomSelect.nativeSelect !== nativeSelect) {
                openMenu('active-or-first');
            }
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (!_activeCustomSelect || _activeCustomSelect.nativeSelect !== nativeSelect) {
                openMenu('last');
            }
        }
    });

    nativeSelect._ffSyncCustomSelect = syncTrigger;
    nativeSelect._ffCustomTrigger = trigger;
    nativeSelect.insertAdjacentElement('afterend', trigger);
    syncTrigger();
    return trigger;
}

function buildGpaProjectionRow(currentPct, gradedWeight, ungradedWeight) {
    const row = document.createElement('div');
    row.className = 'ff-gpa-row';

    const label = document.createElement('span');
    label.className = 'ff-gpa-label';
    label.textContent = 'Aim for';
    row.appendChild(label);

    // Tier dropdown
    const sel = document.createElement('select');
    sel.className = 'ff-tier-sel';
    const availableTiers = GPA_TIERS.filter(t => t.gpa >= 2.0);
    availableTiers.forEach(t => {
        const opt = document.createElement('option');
        opt.value = t.pct;
        opt.textContent = `${t.label} (${t.gpa.toFixed(2)})`;
        sel.appendChild(opt);
    });
    row.appendChild(sel);

    const result = document.createElement('span');
    row.appendChild(result);

    const noWeightBadge = document.createElement('span');
    noWeightBadge.className = 'ff-gpa-impossible ff-gpa-noremain';
    noWeightBadge.textContent = 'No remaining weight';
    noWeightBadge.style.display = 'none';
    row.appendChild(noWeightBadge);

    let showWeightage = true;
    result.setAttribute('role', 'button');
    result.tabIndex = 0;
    result.title = 'Click to toggle between percentage and weightage';
    result.addEventListener('click', () => {
        showWeightage = !showWeightage;
        update();
    });
    result.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            showWeightage = !showWeightage;
            update();
        }
    });

    function update() {
        const target = parseFloat(sel.value);
        // Because the university rounds up from .5, the minimum percentage needed is target - 0.5
        const minTarget = target > 0 ? target - 0.5 : 0;
        const currentContrib = currentPct * (gradedWeight / 100);
        
        if (ungradedWeight <= 0) {
            result.className = 'ff-gpa-top';
            result.textContent = 'Course fully graded';
            noWeightBadge.style.display = '';
        } else {
            noWeightBadge.style.display = 'none';
            if (currentContrib >= minTarget) {
                result.className = 'ff-gpa-top';
                result.textContent = 'Already secured — just keep it up';
            } else {
                const neededWeight = minTarget - currentContrib;
                const neededOnRemaining = (neededWeight / ungradedWeight) * 100;

                if (neededOnRemaining > 100) {
                    result.className = 'ff-gpa-impossible';
                    if (showWeightage) {
                        result.textContent = `Out of reach: needs ${neededWeight.toFixed(2)} of the ${ungradedWeight.toFixed(2)} marks still to come`;
                    } else {
                        result.textContent = `Out of reach: needs ${neededOnRemaining.toFixed(1)}% on the ${ungradedWeight.toFixed(1)}% still to come`;
                    }
                } else {
                    result.className = 'ff-gpa-next';
                    if (showWeightage) {
                        result.textContent = `You need ${neededWeight.toFixed(2)} of the ${ungradedWeight.toFixed(2)} marks still to come`;
                    } else {
                        result.textContent = `You need ${neededOnRemaining.toFixed(1)}% on the ${ungradedWeight.toFixed(1)}% still to come`;
                    }
                }
            }
        }
    }
    sel.addEventListener('change', update);
    
    if (ungradedWeight <= 0) {
        sel.disabled = true;
        const currentTier = pctToGrade(currentPct);
        const exists = availableTiers.some(t => t.pct === currentTier.pct);
        if (!exists) {
            const opt = document.createElement('option');
            opt.value = currentTier.pct;
            opt.textContent = `${currentTier.label} (${currentTier.gpa.toFixed(2)})`;
            sel.appendChild(opt);
        }
        sel.value = currentTier.pct;
    } else {
        // Pre-select the tier just above current (accounting for rounding)
        const roundedCurrent = Math.round(currentPct);
        const nextTier = availableTiers.findLast(t => t.pct > roundedCurrent);
        if (nextTier) sel.value = nextTier.pct;
        else sel.value = availableTiers[0].pct;
    }
    
    enhanceCustomSelect(sel, {
        triggerClass: 'ff-tier-sel-trigger',
        menuClass: 'ff-tier-sel-menu',
        align: 'left',
        minMenuWidth: 132
    });
    update();
    return row;
}

// ══════════════════════════════════════════════════════════════════════════
// 5. TRANSCRIPT DASHBOARD
// ══════════════════════════════════════════════════════════════════════════

let _pdfGenerating = false;

// Transcript GPA predictor — preview only, never written back to the portal
let _predictMode = false;
let _predictTarget = '3.00';
const _predictedGrades = new Map(); // "<semesterIndex>|<courseIndex>" -> grade
const PREDICT_GRADE_OPTIONS = ['—', 'A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'F', 'S', 'U', 'W'];

function fmtProjectedGpa(value) {
    return value === null || value === undefined ? '—' : value.toFixed(2);
}

// Repeat-aware SGPA/CGPA, same rule as computeTranscriptSemesterMetrics, but
// accepts projected grades so a course can be replayed before results are out.
function buildGpaProjection(semesters, overrides) {
    const latest = new Map();
    const out = [];
    (semesters || []).forEach((sem, sIdx) => {
        let prevPoints = 0;
        let prevCr = 0;
        latest.forEach(entry => {
            prevPoints += entry.pts * entry.cr;
            prevCr += entry.cr;
        });

        let semPoints = 0;
        let semCr = 0;
        (sem.courses || []).forEach((c, cIdx) => {
            if (!c) return;
            const key = sIdx + '|' + cIdx;
            const isOverride = overrides && overrides.has(key);
            const grade = (isOverride ? overrides.get(key) : (c.grade || '')).trim().toUpperCase();
            const cr = parseFloat(c.crhrs) || 0;
            if (!(cr > 0) || !isGpaGrade(grade, c.remarks, c.type, c)) return;

            let pts;
            if (isOverride) {
                pts = gradeToPoints(grade);
            } else {
                const parsed = parseFloat(c.points);
                pts = !isNaN(parsed) ? parsed : gradeToPoints(grade);
            }
            if (pts === null || isNaN(pts)) return;

            semPoints += pts * cr;
            semCr += cr;
            const codeKey = normalizeCourseCode(c.code || c.name || c.courseName) || ('s' + sIdx + 'c' + cIdx);
            latest.set(codeKey, { cr, pts });
        });

        let cumPoints = 0;
        let cumCr = 0;
        latest.forEach(entry => {
            cumPoints += entry.pts * entry.cr;
            cumCr += entry.cr;
        });

        out.push({
            sgpa: semCr > 0 ? semPoints / semCr : null,
            cgpa: cumCr > 0 ? cumPoints / cumCr : null,
            semCr,
            prevCr,
            prevPoints,
            cumCr,
            cumPoints
        });
    });
    return out;
}

function predictGradeSelectHtml(key, selectedGrade) {
    const options = PREDICT_GRADE_OPTIONS.slice();
    if (selectedGrade && !options.includes(selectedGrade)) options.unshift(selectedGrade);
    const html = options
        .map(g => `<option value="${esc(g)}"${g === selectedGrade ? ' selected' : ''}>${esc(g)}</option>`)
        .join('');
    return `<select class="ff-predict-select" data-predict-key="${esc(key)}" aria-label="Predicted grade">${html}</select>`;
}

async function triggerTranscriptPrint(sems, triggerBtn = null) {
    if (!sems || !Array.isArray(sems) || sems.length === 0) return;
    if (_pdfGenerating) return;
    _pdfGenerating = true;
    const origHtml = triggerBtn ? triggerBtn.innerHTML : null;
    if (triggerBtn) {
        triggerBtn.disabled = true;
        triggerBtn.classList.add('is-loading');
        triggerBtn.innerHTML = `<span class="ff-spinner" aria-hidden="true"></span><span>Generating…</span>`;
    }

    try {
        const userName = document.querySelector('.m-topbar .username, .m-topbar [class*="name"]')?.textContent?.trim() || 'Student';
        const preparedSems = sems.map(sem => {
            if (!sem) return null;
            const courses = Array.isArray(sem.courses) ? sem.courses.map(c => {
                const pts = parseFloat(c.points) || 0;
                const gpaText = isGpaGrade(c.grade, c.remarks, c.type, c) ? pts.toFixed(2) : 'N/A';
                return {
                    code: c.code || '',
                    name: c.name || '',
                    crhrs: c.crhrs,
                    points: c.points,
                    grade: c.grade || '—',
                    gpaText
                };
            }) : [];
            return {
                name: sem.name,
                sgpa: sem.sgpa,
                cgpa: sem.cgpa,
                courses
            };
        });

        const response = await chrome.runtime.sendMessage({
            action: 'GENERATE_TRANSCRIPT_PDF',
            payload: { sems: preparedSems, userName }
        });

        if (!response || !response.success || !response.dataUri) {
            throw new Error(response?.error || 'Offscreen PDF generation failed');
        }

        const commaIdx = response.dataUri.indexOf(',');
        const base64 = commaIdx !== -1 ? response.dataUri.slice(commaIdx + 1) : response.dataUri;
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }

        const blob = new Blob([bytes], { type: 'application/pdf' });
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = (response.filename || 'transcript') + '.pdf';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
            a.remove();
            URL.revokeObjectURL(blobUrl);
        }, 10000);
    } catch (e) {
        if (e?.message && e.message.includes('Extension context invalidated')) {
            ffShowToast('Inflex was updated in the background. Please refresh the page and try again.', 'error');
            return;
        }
        console.error('PDF generation failed:', e);
        ffShowToast('Could not generate the PDF right now. Please try again.', 'error');
    } finally {
        _pdfGenerating = false;
        if (triggerBtn && origHtml !== null && triggerBtn.isConnected) {
            triggerBtn.disabled = false;
            triggerBtn.classList.remove('is-loading');
            triggerBtn.innerHTML = origHtml;
        }
    }
}


// ── Transcript record summary: CGPA, credits and a GPA trend chart ──────
function buildTranscriptSummary(semesters) {
    const wrap = document.createElement('section');
    wrap.className = 'ff-record';
    const pts = semesters.map(sem => ({
        name: sem.name || '',
        sgpa: parseFloat(sem.sgpa),
        cgpa: parseFloat(sem.cgpa)
    }));
    const last = semesters[semesters.length - 1] || {};
    const cgpa = parseFloat(last.cgpa);
    const earned = Number(last.cumEarnedCrHrs) || 0;
    const first = pts.find(p => Number.isFinite(p.cgpa));
    const trend = (first && Number.isFinite(cgpa) && pts.length > 1) ? cgpa - first.cgpa : null;
    const shortName = (n) => {
        const m = String(n).match(/(Fall|Spring|Summer)\s*(\d{4})/i);
        return m ? m[1].charAt(0).toUpperCase() + String(m[2]).slice(2) : String(n).slice(0, 6);
    };

    // Chart geometry (viewBox units; scales with width)
    const W = 560, H = 150, padL = 34, padR = 16, padT = 14, padB = 26;
    const yMin = 2.0, yMax = 4.0;
    const n = pts.length;
    const x = (i) => padL + (i + 0.5) * (W - padL - padR) / Math.max(n, 1);
    const y = (v) => {
        const c = Math.min(yMax, Math.max(yMin, v));
        return padT + (1 - (c - yMin) / (yMax - yMin)) * (H - padT - padB);
    };
    const grid = [2.0, 2.5, 3.0, 3.5, 4.0].map(v =>
        `<line x1="${padL}" x2="${W - padR}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="ff-rc-grid"/>` +
        `<text x="${padL - 8}" y="${(y(v) + 3.5).toFixed(1)}" class="ff-rc-axis" text-anchor="end">${v.toFixed(1)}</text>`).join('');
    const barW = Math.max(10, Math.min(34, (W - padL - padR) / Math.max(n, 1) * 0.36));
    const bars = pts.map((p, i) => Number.isFinite(p.sgpa)
        ? `<rect x="${(x(i) - barW / 2).toFixed(1)}" y="${y(p.sgpa).toFixed(1)}" width="${barW.toFixed(1)}" height="${(H - padB - y(p.sgpa)).toFixed(1)}" rx="2" class="ff-rc-bar"><title>${esc(p.name)} SGPA ${p.sgpa.toFixed(2)}</title></rect>`
        : '').join('');
    const linePts = pts.map((p, i) => Number.isFinite(p.cgpa) ? `${x(i).toFixed(1)},${y(p.cgpa).toFixed(1)}` : null).filter(Boolean);
    const line = linePts.length > 1 ? `<polyline points="${linePts.join(' ')}" class="ff-rc-line"/>` : '';
    const dots = pts.map((p, i) => Number.isFinite(p.cgpa)
        ? `<circle cx="${x(i).toFixed(1)}" cy="${y(p.cgpa).toFixed(1)}" r="4" class="ff-rc-dot${i === n - 1 ? ' is-last' : ''}"><title>${esc(p.name)} CGPA ${p.cgpa.toFixed(2)}</title></circle>`
        : '').join('');
    const labels = pts.map((p, i) => `<text x="${x(i).toFixed(1)}" y="${H - 8}" class="ff-rc-axis" text-anchor="middle">${esc(shortName(p.name))}</text>`).join('');

    wrap.innerHTML = `
        <div class="ff-record-main">
            <span class="ff-record-label">Cumulative GPA</span>
            <span class="ff-record-cgpa">${Number.isFinite(cgpa) ? cgpa.toFixed(2) : '—'}</span>
            ${trend !== null ? `<span class="ff-record-trend ${trend >= 0 ? 'is-up' : 'is-down'}">${trend >= 0 ? '▲' : '▼'} ${Math.abs(trend).toFixed(2)} since ${esc(first.name)}</span>` : ''}
            ${window.ffQuips && Number.isFinite(cgpa) ? `<p class="ff-quip">${esc(window.ffQuips.cgpa(cgpa, String(semesters.length)))}</p>` : ''}
            <dl class="ff-record-facts">
                <div><dt>Credits earned</dt><dd>${earned || '—'}</dd></div>
                <div><dt>Semesters</dt><dd>${semesters.length}</dd></div>
            </dl>
        </div>
        <figure class="ff-record-chart" aria-label="GPA by semester">
            <figcaption><span class="ff-rc-key ff-rc-key-bar"></span>SGPA <span class="ff-rc-key ff-rc-key-line"></span>CGPA</figcaption>
            <svg viewBox="0 0 ${W} ${H}" role="img">${grid}${bars}${line}${dots}${labels}</svg>
        </figure>
    `;
    return wrap;
}

function renderTranscriptDashboard(semesters) {
    if (!ffUIEnabled) return;
    clearGlobalTabArrowNav();
    hideNative();

    const root = mountRoot();

    const header = document.createElement('div');
    header.className = 'ff-header';
    header.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; width:100%; flex-wrap: wrap; gap: 16px;">
            <h2 style="margin: 0;">Transcript</h2>
            <div class="ff-transcript-actions" style="display:${semesters.length === 0 ? 'none' : 'flex'}; gap:12px;">
                <button id="ff-predict-btn" class="ff-btn ff-btn-outline" aria-pressed="false" title="Predict GPA by changing course grades">
                    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"></polyline><polyline points="17 6 23 6 23 12"></polyline></svg>
                    <span>Predict GPA</span>
                </button>
                <button id="ff-dl-sem-btn" class="ff-btn ff-btn-outline" title="Download Current Semester PDF">
                    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                    <span>Current Semester</span>
                </button>
                <button id="ff-dl-all-btn" class="ff-btn ff-btn-primary" title="Download Full Transcript PDF">
                    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                    <span>Full Transcript</span>
                </button>
            </div>
        </div>
    `;
    root.appendChild(header);
    
    // ─ Empty Transcript / New Student State ──────────────────────────────
    if (semesters.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'ff-marks-empty-state';
        empty.style.marginTop = '40px';
        empty.innerHTML = `
            <div style="font-size: 3rem; margin-bottom: 16px;">🎓</div>
            <h3 style="margin: 0 0 8px 0; font-size: 1.3rem; font-weight: 600; color: var(--text-color);">
                No academic records found
            </h3>
            <p style="margin: 0 0 20px 0; color: var(--text-muted); font-size: 0.95rem; max-width: 400px;">
                Your transcript is currently empty. Your courses and grades will appear here once your first semester concludes.
            </p>
        `;
        root.appendChild(empty);
        return;
    }
    
    let currentSemesterIndex = semesters.length > 0 ? semesters.length - 1 : 0;
    
    setTimeout(() => {
        const dlSemBtn = document.getElementById('ff-dl-sem-btn');
        const dlAllBtn = document.getElementById('ff-dl-all-btn');
        if (dlSemBtn) dlSemBtn.onclick = () => triggerTranscriptPrint([semesters[currentSemesterIndex]], dlSemBtn);
        if (dlAllBtn) dlAllBtn.onclick = () => triggerTranscriptPrint(semesters, dlAllBtn);
    }, 0);

    // Pre-calculate running SGPA, deduplicated repeat-course CGPA, and credit hours for all semesters
    computeTranscriptSemesterMetrics(semesters);
    const allTranscriptCourses = [];
    semesters.forEach(sem => {
        sem.courses.forEach(c => {
            allTranscriptCourses.push(c);
            // Cache credit hours and register non-credit courses
            applyCourseCreditEntry(c);
        });
    });

    // Persist credit-hour & CGPA baseline caches to storage for Attendance & GPA Planner
    persistCreditAndNcCaches();
    persistCgpaBaseline(buildCgpaBaselineFromCourseList(allTranscriptCourses));
    dispatchCreditCacheUpdated();

    // Create Semester Tabs
    const tabsRow = document.createElement('div');
    tabsRow.className = 'ff-course-tabs';
    tabsRow.setAttribute('role', 'tablist');
    tabsRow.setAttribute('aria-label', 'Semesters');
    tabsRow.style.marginBottom = '24px';
    tabsRow.addEventListener('keydown', (e) => {
        if (document.getElementById('ff-tutorial-overlay')) {
            if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' '].includes(e.key)) {
                e.preventDefault();
            }
            return;
        }
        const tabs = Array.from(tabsRow.querySelectorAll('.ff-tab'));
        const cur = tabs.indexOf(document.activeElement);
        if (cur === -1 || tabs.length === 0) return;
        let next = -1;
        if (e.key === 'ArrowRight') next = (cur + 1) % tabs.length;
        else if (e.key === 'ArrowLeft') next = (cur - 1 + tabs.length) % tabs.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = tabs.length - 1;
        if (next >= 0) {
            e.preventDefault();
            tabs[next].focus();
            tabs[next].click();
        }
    });
    attachGlobalTabArrowNav(tabsRow);
    
    // Create the main card that will hold the courses
    const mainCard = document.createElement('div');
    mainCard.className = 'ff-semester-card ff-transcript-card';

    // Prediction summary sits between the tabs and the course list
    const predictCard = document.createElement('div');
    predictCard.id = 'ff-transcript-predict';
    predictCard.className = 'ff-predict-card';
    predictCard.hidden = true;

    function requiredSgpaFor(metrics) {
        const target = parseFloat(_predictTarget);
        if (!metrics || !(metrics.semCr > 0) || isNaN(target)) return { text: '', state: 'muted' };
        const required = ((target * (metrics.prevCr + metrics.semCr)) - metrics.prevPoints) / metrics.semCr;
        if (required > 4.0) return { text: 'Target not reachable this semester', state: 'bad' };
        if (required <= 0) return { text: 'Already at or above target', state: 'ok' };
        return { text: 'Required SGPA: ' + required.toFixed(2), state: 'info' };
    }

    function updatePredictSummary() {
        if (!_predictMode) {
            predictCard.hidden = true;
            return;
        }
        predictCard.hidden = false;
        const metrics = buildGpaProjection(semesters, _predictedGrades)[currentSemesterIndex] || null;
        const sem = semesters[currentSemesterIndex] || {};
        const required = requiredSgpaFor(metrics);
        predictCard.innerHTML = `
            <div class="ff-predict-head">
                <div>
                    <div class="ff-predict-title">GPA Predictor</div>
                    <div class="ff-predict-note">Set a grade for each course to preview SGPA and CGPA. Nothing is saved to the portal.</div>
                </div>
                <button type="button" class="ff-predict-reset" id="ff-predict-reset">Reset grades</button>
            </div>
            <div class="ff-predict-stats">
                <div class="ff-predict-stat"><span>Semester</span><strong class="ff-predict-name">${esc(sem.name || '—')}</strong></div>
                <div class="ff-predict-stat"><span>Current SGPA</span><strong>${esc(String(sem.sgpa || '—'))}</strong></div>
                <div class="ff-predict-stat"><span>Predicted SGPA</span><strong>${fmtProjectedGpa(metrics ? metrics.sgpa : null)}</strong></div>
                <div class="ff-predict-stat"><span>Predicted CGPA</span><strong>${fmtProjectedGpa(metrics ? metrics.cgpa : null)}</strong></div>
            </div>
            <div class="ff-predict-target">
                <label for="ff-predict-target">Target CGPA</label>
                <input id="ff-predict-target" class="ff-predict-input" type="number" min="0" max="4" step="0.01" value="${esc(_predictTarget)}">
                <span class="ff-predict-required" data-state="${required.state}">${esc(required.text)}</span>
            </div>
        `;

        const input = predictCard.querySelector('#ff-predict-target');
        if (input) {
            input.addEventListener('input', () => {
                _predictTarget = input.value;
                const latestMetrics = buildGpaProjection(semesters, _predictedGrades)[currentSemesterIndex] || null;
                const next = requiredSgpaFor(latestMetrics);
                const label = predictCard.querySelector('.ff-predict-required');
                if (label) {
                    label.textContent = next.text;
                    label.dataset.state = next.state;
                }
            });
        }

        const resetBtn = predictCard.querySelector('#ff-predict-reset');
        if (resetBtn) {
            resetBtn.onclick = () => {
                _predictedGrades.clear();
                renderSemester(currentSemesterIndex);
                updatePredictSummary();
            };
        }
    }
    
    // Function to render a specific semester
    function renderSemester(index) {
        currentSemesterIndex = index;
        // Update tabs
        Array.from(tabsRow.children).forEach((tab, i) => {
            tab.classList.toggle('active', i === index);
            tab.setAttribute('aria-selected', i === index ? 'true' : 'false');
        });
        
        const sem = semesters[index];
        const metrics = _predictMode ? (buildGpaProjection(semesters, _predictedGrades)[index] || null) : null;
        const sgpaShown = _predictMode ? fmtProjectedGpa(metrics && metrics.sgpa) : sem.sgpa;
        const cgpaShown = _predictMode ? fmtProjectedGpa(metrics && metrics.cgpa) : sem.cgpa;
        const sgpaCrHrs = _predictMode && metrics ? metrics.semCr : sem.gpaCrHrs;
        mainCard.innerHTML = `
            <div class="ff-sem-header" style="align-items: center; margin-bottom: 30px; background: transparent !important; width: 100%;">
                <div class="ff-sem-title-group">
                    <span class="ff-sem-title" style="font-size: 1.4rem;">${esc(sem.name)}</span>
                    ${!_predictMode && window.ffQuips ? `<span class="ff-sem-quip">${esc(window.ffQuips.semester(sem.sgpa, index > 0 ? semesters[index - 1].sgpa : NaN, sem.name))}</span>` : ''}
                </div>
                <div class="ff-sem-header-right">
                    <div class="ff-sem-cr-stats">
                        <span class="ff-sem-cr-item" title="Semester Credit Hours: ${sem.semCrHrs}">This semester <strong>${sem.semCrHrs} cr</strong></span>
                        <span class="ff-sem-cr-item" title="Total Credit Hours: ${sem.cumCrHrs} Attempted | ${sem.cumEarnedCrHrs} Earned">Total <strong>${sem.cumCrHrs} cr</strong></span>
                    </div>
                    <div class="ff-sem-rings">
                        <div class="ff-ring" title="Semester GPA">
                            <span>${sgpaShown}</span><small>SGPA</small>
                        </div>
                        <div class="ff-ring" title="Cumulative GPA so far">
                            <span>${cgpaShown}</span><small>CGPA</small>
                        </div>
                    </div>
                </div>
            </div>
            <div class="ff-course-list ff-clean-list"></div>
        `;
        
        const courseList = mainCard.querySelector('.ff-course-list');
        
        sem.courses.forEach((c, cIdx) => {
            const predictKey = index + '|' + cIdx;
            const overrideGrade = _predictedGrades.get(predictKey);
            const shownGrade = overrideGrade !== undefined ? overrideGrade : (c.grade || '');
            const shownIsGpa = isGpaGrade(shownGrade, c.remarks, c.type, c);
            const cr = parseFloat(c.crhrs) || 0;
            const pts = overrideGrade !== undefined
                ? (gradeToPoints(shownGrade) || 0)
                : (parseFloat(c.points) || 0);
            
            let weightPct = '';
            let contribPts = '';
            if (cr > 0 && sgpaCrHrs > 0 && shownIsGpa) {
                weightPct = ((cr / sgpaCrHrs) * 100).toFixed(1) + '% of SGPA';
                if (pts > 0) {
                    contribPts = ((pts * cr) / sgpaCrHrs).toFixed(3) + ' pts to SGPA';
                }
            }

            let gpaText = '<span class="ff-subject-gpa-na">N/A</span>';
            if (shownIsGpa) {
                gpaText = pts.toFixed(2) + ' <span class="ff-subject-gpa-unit">GPA</span>';
            }

            const repeatBadgeHtml = c._isRepeat
                ? '<span class="ff-repeat-pill" title="Repeated course — latest grade replaces earlier attempt in CGPA">Repeat</span>'
                : '';

            const lockedGrade = NON_GPA_GRADES.has((c.grade || '').trim().toUpperCase()) || isNonCreditCourse(c);
            const gradeControlHtml = (_predictMode && !lockedGrade)
                ? predictGradeSelectHtml(predictKey, shownGrade || '—')
                : '<div class="ff-grade-badge" data-grade-tier="' + getGradeTierKey(shownGrade) + '">' +
                    esc(shownGrade || '—') +
                  '</div>';

            const item = document.createElement('div');
            item.className = 'ff-transcript-row';
            item.innerHTML =
                '<div class="ff-tr-left">' +
                    '<div class="ff-tr-name">' + esc(c.name) + repeatBadgeHtml + '</div>' +
                    '<div class="ff-tr-meta">' +
                        '<span class="ff-tr-code">' + esc(c.code) + ' • ' + cr + ' Cr</span>' +
                        (weightPct ? '<span class="ff-tr-sep">·</span><span class="ff-tr-weight">' + weightPct + '</span>' : '') +
                        (contribPts ? '<span class="ff-tr-sep">·</span><span class="ff-tr-contrib">adds ' + contribPts + '</span>' : '') +
                    '</div>' +
                '</div>' +
                '<div class="ff-tr-right">' +
                    '<span class="ff-subject-gpa">' + gpaText + '</span>' +
                    gradeControlHtml +
                '</div>';
            courseList.appendChild(item);

            const gradeSelect = item.querySelector('.ff-predict-select');
            if (gradeSelect) {
                gradeSelect.setAttribute('aria-label', 'Predicted grade for ' + (c.name || c.code || 'course'));
                gradeSelect.addEventListener('change', () => {
                    if (gradeSelect.value === (c.grade || '')) _predictedGrades.delete(predictKey);
                    else _predictedGrades.set(predictKey, gradeSelect.value);
                    renderSemester(index);
                    updatePredictSummary();
                });
            }
        });

        if (window.ffAttachTranscriptLetter) {
            window.ffAttachTranscriptLetter(mainCard, sem);
        }
    }

    // Build tabs
    semesters.forEach((sem, i) => {
        const tab = document.createElement('button');
        tab.type = 'button';
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-selected', 'false');
        tab.className = 'ff-tab ff-sem-tab';
        const sg = parseFloat(sem.sgpa);
        tab.innerHTML = `<span class="ff-tab-code">${esc(sem.name)}</span>` +
            (Number.isFinite(sg) ? `<span class="ff-tab-sub">SGPA <b>${sg.toFixed(2)}</b></span>` : '');
        tab.onclick = () => { renderSemester(i); updatePredictSummary(); };
        tabsRow.appendChild(tab);
    });

    root.appendChild(buildTranscriptSummary(semesters));
    root.appendChild(tabsRow);
    root.appendChild(predictCard);
    root.appendChild(mainCard);
    
    // Select the last semester by default (most recent)
    if (semesters.length > 0) {
        renderSemester(semesters.length - 1);
    }

    const predictBtn = document.getElementById('ff-predict-btn');
    if (predictBtn) {
        predictBtn.classList.toggle('is-active', _predictMode);
        predictBtn.setAttribute('aria-pressed', String(_predictMode));
        predictBtn.onclick = () => {
            _predictMode = !_predictMode;
            predictBtn.classList.toggle('is-active', _predictMode);
            predictBtn.setAttribute('aria-pressed', String(_predictMode));
            renderSemester(currentSemesterIndex);
            updatePredictSummary();
        };
    }
    updatePredictSummary();
}
window.renderMarksDashboard = renderMarksDashboard;
window.renderTranscriptDashboard = renderTranscriptDashboard;
window.ffRunTranscript = () => { if (typeof runTranscript === 'function') runTranscript(); };

// ══════════════════════════════════════════════════════════════════════════
// 6. TUTORIAL ENGINE
// ══════════════════════════════════════════════════════════════════════════

window.ffRunTutorial = function() {
    if (document.getElementById('ff-tutorial-overlay')) return;

    const overlay = document.createElement('div');
    overlay.id = 'ff-tutorial-overlay';
    overlay.style.cssText = 'position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: rgba(0, 0, 0, 0.85); z-index: 100000; pointer-events: all; transition: opacity 0.3s ease; opacity: 0;';
    document.body.appendChild(overlay);
    if (document.activeElement && document.activeElement.closest && document.activeElement.closest('.ff-course-tabs')) {
        document.activeElement.blur();
    }

    const steps = [];
    
    // Step 1: Updates Popover
    const updatesTrigger = document.getElementById('ff-updates-trigger-btn') || document.querySelector('.ff-updates-drawer');
    if (updatesTrigger) {
        steps.push({
            el: updatesTrigger,
            title: 'What changed',
            text: 'Every newly uploaded or edited mark, across all courses, lands here. No more clicking through each course to spot what is new.',
            pos: 'bottom'
        });
    }

    // Step 2: Sync Marks
    const syncBtn = document.getElementById('ff-sync-marks-btn');
    if (syncBtn) {
        steps.push({
            el: syncBtn,
            title: 'Sync without reloading',
            text: 'Pulls the latest marks from Flex in the background and updates this page in place.',
            pos: 'bottom'
        });
    }

    // Step 3: GPA Planner
    let gpaSidebar = document.getElementById('ff-gpa-sidebar');
    if (gpaSidebar && typeof _gpaSidebarOpen !== 'undefined' && _gpaSidebarOpen) {
        steps.push({
            el: gpaSidebar,
            title: 'GPA Planner',
            text: 'Pick a final grade for each course and watch your projected SGPA and CGPA update. Nothing is sent to Flex.',
            pos: 'left'
        });
    } else {
        const gpaBtn = document.getElementById('ff-gpa-planner-btn');
        if (gpaBtn) {
            steps.push({
                el: gpaBtn,
                title: 'GPA Planner',
                text: 'Open it to try out final grades for each course and see your projected SGPA and CGPA.',
                pos: 'bottom'
            });
        }
    }

    const isPanelElementVisible = (el) => {
        if (!el || !el.isConnected) return false;
        const style = window.getComputedStyle(el);
        return style.display !== 'none' && style.visibility !== 'hidden' && el.getClientRects().length > 0;
    };

    const tabs = Array.from(document.querySelectorAll('#ff-root .ff-course-tabs .ff-tab'));
    const activeTabIdx = tabs.findIndex(t => t.classList.contains('active'));
    const panels = Array.from(document.querySelectorAll('#ff-root .ff-course-panel'));
    const tabMatchedPanel = (activeTabIdx >= 0 && panels[activeTabIdx]) ? panels[activeTabIdx] : null;
    const activePanel = isPanelElementVisible(tabMatchedPanel)
        ? tabMatchedPanel
        : (panels.find(isPanelElementVisible) || tabMatchedPanel || panels[0] || null);

    // Step 4: Progress Bar
    const progCard = activePanel ? activePanel.querySelector('.ff-progress-card') : null;
    if (isPanelElementVisible(progCard)) {
        steps.push({
            el: progCard,
            title: 'Your standing',
            text: 'Your percentage so far, the grade it maps to, and the ruler shows where each grade cut-off sits next to you and the class average.',
            pos: 'bottom'
        });
    }

    // Step 5: Target Grade Toggle
    const targetRow = activePanel ? activePanel.querySelector('.ff-gpa-row') : null;
    if (isPanelElementVisible(targetRow)) {
        steps.push({
            el: targetRow,
            title: 'Aim for a grade',
            text: 'Choose a target and Inflex tells you what you need on everything still to come. Click the sentence to switch between marks and percent.',
            pos: 'bottom'
        });
    }

    // Step 6: Marks Card
    const catCard = activePanel ? activePanel.querySelector('.ff-card') : null;
    if (isPanelElementVisible(catCard)) {
        steps.push({
            el: catCard,
            title: 'Every assessment',
            text: 'Each category is a ledger: your score, the class average, and a red mark on anything below average. Click a score to switch between marks and weightage.',
            pos: 'top'
        });
    }

    // Step 7: Topbar Controls & Extension Popup
    const topbarControls = document.getElementById('ff-topbar-controls');
    if (topbarControls) {
        steps.push({
            el: topbarControls,
            title: 'Your controls',
            text: 'Switch Inflex off to see the original portal, or flip light and dark. The Inflex toolbar icon has settings and this tour.',
            pos: 'bottom'
        });
    }

    if (steps.length === 0) {
        try {
            chrome.storage.local.set({ ff_tutorial_v2_status: 'completed' });
        } catch (e) {
            console.warn('Inflex: Tutorial completion save skipped (Extension context invalidated).');
        }
        overlay.remove();
        return;
    }

    let currentStep = 0;
    
    const tooltip = document.createElement('div');
    tooltip.className = 'ff-tutorial-tooltip';
    tooltip.style.cssText = 'position: absolute; width: 320px; z-index: 100002; opacity: 0; transform: translateY(10px); pointer-events: all;';

    const tooltipTitle = document.createElement('h3');
    tooltipTitle.className = 'ff-tutorial-title';

    const tooltipText = document.createElement('p');
    tooltipText.className = 'ff-tutorial-text';

    const tooltipFooter = document.createElement('div');
    tooltipFooter.className = 'ff-tutorial-footer';

    const tooltipCounter = document.createElement('span');
    tooltipCounter.className = 'ff-tutorial-counter';

    const tooltipBtns = document.createElement('div');
    tooltipBtns.className = 'ff-tutorial-btns';

    const skipBtn = document.createElement('button');
    skipBtn.type = 'button';
    skipBtn.className = 'ff-tutorial-skip';
    skipBtn.textContent = 'Skip';

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'ff-tutorial-next';
    nextBtn.textContent = 'Next';
    
    tooltipBtns.appendChild(skipBtn);
    tooltipBtns.appendChild(nextBtn);
    tooltipFooter.appendChild(tooltipCounter);
    tooltipFooter.appendChild(tooltipBtns);
    
    tooltip.appendChild(tooltipTitle);
    tooltip.appendChild(tooltipText);
    tooltip.appendChild(tooltipFooter);
    document.body.appendChild(tooltip);

    let activeEl = null;
    let activeOrigZ = '';
    let activeOrigPos = '';

    const tutorialInterval = setInterval(() => {
        if (!activeEl) return;
        if (!activeEl.isConnected) {
            cleanup(true);
            return;
        }
        
        // Dynamically hot-swap activeEl for GPA Planner if user toggles it during the tutorial
        const currentTitle = steps[currentStep]?.title;
        if (currentTitle === 'GPA Planner' || currentTitle === 'GPA Planner Dashboard') {
            const isSidebarOpen = typeof _gpaSidebarOpen !== 'undefined' && _gpaSidebarOpen;
            const targetId = isSidebarOpen ? 'ff-gpa-sidebar' : 'ff-gpa-planner-btn';
            const expectedEl = document.getElementById(targetId);
            
            if (expectedEl && activeEl !== expectedEl) {
                activeEl.style.zIndex = activeOrigZ;
                activeEl.style.position = activeOrigPos;
                
                activeEl = expectedEl;
                activeOrigZ = activeEl.style.zIndex;
                activeOrigPos = activeEl.style.position;
                
                const compPos = window.getComputedStyle(activeEl).position;
                if (compPos === 'static') activeEl.style.position = 'relative';
                activeEl.style.zIndex = '100001';
                
                steps[currentStep].el = activeEl;
                steps[currentStep].pos = isSidebarOpen ? 'left' : 'bottom';
                steps[currentStep].title = isSidebarOpen ? 'GPA Planner Dashboard' : 'GPA Planner';
                steps[currentStep].text = isSidebarOpen ? 'Here is your interactive GPA sandbox. You can project your final grades and instantly see how many points each course contributes to your SGPA!' : 'Click here to open your interactive GPA sandbox. You can project your final grades and instantly see how many points each course contributes to your SGPA!';
                tooltipTitle.textContent = steps[currentStep].title;
                tooltipText.textContent = steps[currentStep].text;
            }
        }
        
        positionTooltip(steps[currentStep]);
    }, 50);

    function renderStep() {
        if (activeEl) {
            activeEl.style.zIndex = activeOrigZ;
            activeEl.style.position = activeOrigPos;
        }

        if (currentStep >= steps.length) {
            closeActiveCustomSelect(false);
            const openUpdates = document.querySelector('.ff-updates-drawer.open');
            if (openUpdates) {
                openUpdates.classList.remove('open');
                const trig = document.getElementById('ff-updates-trigger-btn');
                if (trig) {
                    trig.classList.remove('open');
                    trig.setAttribute('aria-expanded', 'false');
                }
            }
            cleanup();
            return;
        }

        const step = steps[currentStep];
        closeActiveCustomSelect(false);
        if (step.title !== 'GPA Planner' && step.title !== 'GPA Planner Dashboard' && _gpaSidebarOpen && window.ffCloseGpaPlanner) {
            window.ffCloseGpaPlanner(false);
        }
        if (step.title !== 'Smart Notifications') {
            const openUpdates = document.querySelector('.ff-updates-drawer.open');
            if (openUpdates) {
                openUpdates.classList.remove('open');
                const trig = document.getElementById('ff-updates-trigger-btn');
                if (trig) {
                    trig.classList.remove('open');
                    trig.setAttribute('aria-expanded', 'false');
                }
            }
        }
        activeEl = step.el;
        
        activeOrigZ = activeEl.style.zIndex;
        activeOrigPos = activeEl.style.position;
        const compPos = window.getComputedStyle(activeEl).position;
        if (compPos === 'static') activeEl.style.position = 'relative';
        activeEl.style.zIndex = '100001';
        
        activeEl.scrollIntoView({ behavior: 'smooth', block: 'center' });

        tooltipTitle.textContent = step.title;
        tooltipText.textContent = step.text;
        tooltipCounter.textContent = `${currentStep + 1} of ${steps.length}`;
        nextBtn.textContent = currentStep === steps.length - 1 ? 'Finish' : 'Next';

        positionTooltip(step);
        
        if (currentStep === 0) {
            setTimeout(() => {
                overlay.style.opacity = '1';
                tooltip.style.opacity = '1';
                tooltip.style.transform = 'translateY(0)';
            }, 50);
        }
    }

    function positionTooltip(step) {
        if (!activeEl) return;
        const rect = activeEl.getBoundingClientRect();
        const tooltipRect = tooltip.getBoundingClientRect();
        let top = 0;
        let left = rect.left;
        
        let offsetY = step.offsetY || 0;
        
        if (step.pos === 'bottom') {
            top = rect.bottom + 15 + offsetY;
            if (top + (tooltipRect.height || 150) > window.innerHeight) top = rect.top - (tooltipRect.height || 150) - 15 - offsetY;
        } else if (step.pos === 'left') {
            top = rect.top + (rect.height / 2) - ((tooltipRect.height || 150) / 2);
            left = rect.left - 340 - offsetY;
            if (left < 20) left = rect.right + 15 + offsetY;
        } else if (step.pos === 'right') {
            top = rect.top + (rect.height / 2) - ((tooltipRect.height || 150) / 2);
            left = rect.right + 15 + offsetY;
            if (left + 320 > window.innerWidth) left = rect.left - 340 - offsetY;
        } else {
            top = rect.top - (tooltipRect.height || 150) - 15 - offsetY;
            if (top < 0) top = rect.bottom + 15 + offsetY;
        }
        
        const tipW = tooltipRect.width || 320;
        const tipH = tooltipRect.height || 180;
        const maxTop = Math.max(16, window.innerHeight - tipH - 16);
        const maxLeft = Math.max(16, window.innerWidth - tipW - 16);
        top = Math.max(16, Math.min(top, maxTop));
        left = Math.max(16, Math.min(left, maxLeft));

        tooltip.style.top = `${top + window.scrollY}px`;
        tooltip.style.left = `${left + window.scrollX}px`;
    }

    const resizeHandler = () => {
        if (activeEl) positionTooltip(steps[currentStep]);
    };
    window.addEventListener('resize', resizeHandler);

    const tutorialKeyHandler = (e) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            cleanup(false);
        }
    };
    document.addEventListener('keydown', tutorialKeyHandler);

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) cleanup(false);
    });

    let isCleanedUp = false;
    function cleanup(immediate = false) {
        if (isCleanedUp) return;
        isCleanedUp = true;
        clearInterval(tutorialInterval);
        window.removeEventListener('resize', resizeHandler);
        document.removeEventListener('keydown', tutorialKeyHandler);
        if (window.ffTearDownTutorial === forceTeardown) {
            window.ffTearDownTutorial = null;
        }
        if (activeEl) {
            activeEl.style.zIndex = activeOrigZ;
            activeEl.style.position = activeOrigPos;
        }
        if (immediate) {
            overlay.remove();
            tooltip.remove();
            return;
        }
        overlay.style.opacity = '0';
        tooltip.style.opacity = '0';
        tooltip.style.transform = 'translateY(10px)';
        setTimeout(() => {
            overlay.remove();
            tooltip.remove();
        }, 300);
        try {
            chrome.storage.local.set({ ff_tutorial_v2_status: 'completed' });
        } catch (e) {
            console.warn('Inflex: Tutorial completion save skipped (Extension context invalidated).');
        }
    }

    function forceTeardown() {
        cleanup(true);
    }
    window.ffTearDownTutorial = forceTeardown;

    nextBtn.onclick = () => {
        currentStep++;
        renderStep();
    };

    skipBtn.onclick = () => cleanup(false);

    renderStep();
};

    let _watchStarted = false;
    function startWatch() {
        if (_watchStarted || typeof window.ffWatch !== 'function') return;
        _watchStarted = true;
        window.ffWatch();
    }
    
    function initInflex() {
        if (window.ffIsCloudflareChallenge && window.ffIsCloudflareChallenge()) {
            clearPendingTutorialReplay();
            document.documentElement.classList.remove('ff-veil-native', 'ff-dark', 'ff-enabled');
            return;
        }
        if (isLoginOrLoggedOutPage()) {
            clearPendingTutorialReplay();
        }
        initState();
        loadCreditAndNcCaches();
        if (ffUIEnabled) startVisibilityAwarePolling();
        startWatch();
        
        const injectPortalFeatures = () => {
            if (window.ffIsCloudflareChallenge && window.ffIsCloudflareChallenge()) return;
            ffEnsureBrandLogoLabel();
            ffScrollActiveSidebarItem();
            cacheSidebarMarksUrl();
            if (window.ffInjectLoginToggle) window.ffInjectLoginToggle();
            if (window.ffInjectRecaptchaThemer) window.ffInjectRecaptchaThemer();
            if (window.ffInjectUpdateNote) window.ffInjectUpdateNote();
        };

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', injectPortalFeatures);
        } else {
            injectPortalFeatures();
        }
    }

    if (typeof window.ffWatch === 'function') {
        initInflex();
    } else {
        document.addEventListener('DOMContentLoaded', initInflex);
    }
// ══════════════════════════════════════════════════════════════════════════
// 7. GPA PLANNER SIDEBAR
// ══════════════════════════════════════════════════════════════════════════

let _gpaSelections = {};
let _gpaUnlocked = {};
let _gpaCreditCache = {};
let _gpaNcCache = {};
let _gpaCgpaBaseline = null;
let _gpaShowCgpa = true;
let _gpaSaveTimer = null;
const GPA_TIERS_PLANNER = [
    { label: 'A',   gpa: 4.00, pct: 86 },
    { label: 'A-',  gpa: 3.67, pct: 82 },
    { label: 'B+',  gpa: 3.33, pct: 78 },
    { label: 'B',   gpa: 3.00, pct: 74 },
    { label: 'B-',  gpa: 2.67, pct: 70 },
    { label: 'C+',  gpa: 2.33, pct: 66 },
    { label: 'C',   gpa: 2.00, pct: 62 },
    { label: 'C-',  gpa: 1.67, pct: 58 },
    { label: 'D+',  gpa: 1.33, pct: 54 },
    { label: 'D',   gpa: 1.00, pct: 50 },
    { label: 'F',   gpa: 0.00, pct: 0  },
];
const GPA_PLANNER_UNIQUE_TIERS = Array.from(new Set(GPA_TIERS_PLANNER.map(t => t.gpa)))
    .map(gpa => GPA_TIERS_PLANNER.find(t => t.gpa === gpa))
    .filter(t => t.gpa >= 1.0)
    .sort((a, b) => b.gpa - a.gpa);

let _gpaPlannerKey = 'default::unknown';

function debounceSaveSelections() {
    const saveKey = _gpaPlannerKey;
    clearTimeout(_gpaSaveTimer);
    _gpaSaveTimer = setTimeout(() => {
        try {
            chrome.storage.local.get(['ff_gpa_planner_state'], (res) => {
                const stateMap = (res && res.ff_gpa_planner_state && typeof res.ff_gpa_planner_state === 'object')
                    ? res.ff_gpa_planner_state
                    : {};
                stateMap[saveKey] = {
                    selections: _gpaSelections,
                    unlocked: _gpaUnlocked
                };
                chrome.storage.local.set({ ff_gpa_planner_state: stateMap });
            });
        } catch(e) {}
    }, 500);
}

window.ffCloseGpaPlanner = function(restoreFocus = false) {
    closeActiveCustomSelect(false);
    clearTimeout(_gpaCloseTimer);
    _gpaCloseTimer = null;
    const sidebar = document.getElementById('ff-gpa-sidebar');
    const backdrop = document.getElementById('ff-gpa-backdrop');
    if (window._ffGpaThemeHandler) {
        window.removeEventListener('ff-theme-changed', window._ffGpaThemeHandler);
        window._ffGpaThemeHandler = null;
    }
    if (backdrop) {
        backdrop.dataset.ffClosing = '1';
        backdrop.classList.remove('open');
    }
    if (sidebar) {
        sidebar.dataset.ffClosing = '1';
        sidebar.classList.remove('open');
        sidebar.style.transform = 'translateX(100%)';
    }
    if (backdrop || sidebar) {
        _gpaCloseTimer = setTimeout(() => {
            _gpaCloseTimer = null;
            if (backdrop && backdrop.dataset.ffClosing === '1') backdrop.remove();
            if (sidebar && sidebar.dataset.ffClosing === '1') sidebar.remove();
        }, 310);
    }
    _gpaSidebarOpen = false;
    if (restoreFocus) {
        const trigger = document.getElementById('ff-gpa-planner-btn');
        if (trigger && trigger.isConnected) trigger.focus();
    }
};

window.ffToggleGpaPlanner = function(marksData) {
    let sidebar = document.getElementById('ff-gpa-sidebar');
    const root = document.getElementById('ff-root');
    if (!root) return;

    if (_gpaSidebarOpen && sidebar) {
        window.ffCloseGpaPlanner(false);
        return;
    }

    // If user rapidly reopens while closing animation is running, clear old closing drawer cleanly
    if (sidebar && sidebar.dataset.ffClosing === '1') {
        clearTimeout(_gpaCloseTimer);
        _gpaCloseTimer = null;
        document.getElementById('ff-gpa-backdrop')?.remove();
        sidebar.remove();
        sidebar = null;
    }

    // SPAM LOCK: Prevent multiple sidebars if clicked during animation/async load
    if (sidebar) return;

    document.getElementById('ff-gpa-backdrop')?.remove();
    const backdrop = document.createElement('div');
    backdrop.id = 'ff-gpa-backdrop';
    backdrop.className = 'ff-gpa-backdrop';
    backdrop.addEventListener('click', () => window.ffCloseGpaPlanner(false));
    root.appendChild(backdrop);

    // Create drawer
    sidebar = document.createElement('div');
    sidebar.id = 'ff-gpa-sidebar';
    sidebar.className = 'ff-gpa-sidebar';
    sidebar.setAttribute('role', 'dialog');
    sidebar.setAttribute('aria-modal', 'true');
    sidebar.setAttribute('aria-label', 'GPA Planner');
    sidebar.style.transform = 'translateX(100%)';
    root.appendChild(sidebar);
    _gpaSidebarOpen = true;
    
    // Read async data (scoped per student and per semester)
    chrome.storage.local.get([
        'ff_student_caches', 'ff_active_student_id',
        'ff_credit_cache', 'ff_nc_cache', 'ff_cgpa_baseline', 'ff_gpa_show_cgpa',
        'ff_gpa_planner_state', 'ff_gpa_planner_selections', 'ff_gpa_planner_unlocked'
    ], (res) => {
        if (!sidebar.isConnected || !_gpaSidebarOpen) return;
        const sid = getCurrentStudentId() || _activeStudentScope || (res && res.ff_active_student_id) || 'default';
        const semId = window._ffCurrentSemesterId || 'unknown';
        _gpaPlannerKey = `${sid}::${semId}`;

        const allCaches = (res && res.ff_student_caches && typeof res.ff_student_caches === 'object')
            ? res.ff_student_caches
            : {};
        const activeHint = (res && res.ff_active_student_id) || null;
        const isAliasMatch = Boolean(activeHint && isSameStudentAlias(activeHint, sid));
        const canAdoptLegacy = !activeHint || activeHint === sid || isAliasMatch;
        const scopedCaches = allCaches[sid]
            || (isAliasMatch ? allCaches[activeHint] : null)
            || (!activeHint ? allCaches['default'] : null)
            || null;

        const baseCredits = scopedCaches?.creditCache || (canAdoptLegacy ? (res.ff_credit_cache || {}) : {});
        const baseNc = scopedCaches?.ncCache || (canAdoptLegacy ? (res.ff_nc_cache || {}) : {});
        const baseCgpa = scopedCaches?.cgpaBaseline || (canAdoptLegacy ? (res.ff_cgpa_baseline || null) : null);

        _gpaCreditCache = { ...baseCredits, ..._crCache };
        _gpaNcCache = { ...baseNc, ..._ncCache };
        _gpaCgpaBaseline = _cgpaBaseline || baseCgpa || null;
        _gpaShowCgpa = res.ff_gpa_show_cgpa !== false;

        const currentCodes = new Set();
        marksData.forEach(c => {
            const norm = normalizeCourseCode(c.courseName);
            if (norm) currentCodes.add(norm);
        });

        const stateMap = (res && res.ff_gpa_planner_state && typeof res.ff_gpa_planner_state === 'object')
            ? res.ff_gpa_planner_state
            : {};
        const semState = stateMap[_gpaPlannerKey]
            || (isAliasMatch ? stateMap[`${activeHint}::${semId}`] : null)
            || (!activeHint ? stateMap[`default::${semId}`] : null);
        if (semState && typeof semState === 'object') {
            _gpaSelections = { ...(semState.selections || {}) };
            _gpaUnlocked = { ...(semState.unlocked || {}) };
        } else if (canAdoptLegacy && res.ff_gpa_planner_selections && Object.keys(res.ff_gpa_planner_selections).some(k => currentCodes.has(k))) {
            _gpaSelections = { ...res.ff_gpa_planner_selections };
            _gpaUnlocked = { ...(res.ff_gpa_planner_unlocked || {}) };
        } else {
            _gpaSelections = {};
            _gpaUnlocked = {};
        }

        const cleanSelections = () => {
            Object.keys(_gpaSelections).forEach(k => {
                if (!currentCodes.has(k) || (_gpaNcCache && _gpaNcCache[k])) delete _gpaSelections[k];
            });
            Object.keys(_gpaUnlocked).forEach(k => {
                if (!currentCodes.has(k) || (_gpaNcCache && _gpaNcCache[k])) delete _gpaUnlocked[k];
            });
            debounceSaveSelections();
        };
        cleanSelections();

        const currentCodesArr = Array.from(currentCodes);
        const needsCreditSync = currentCodesArr.length > 0 && (
            Object.keys(_gpaCreditCache).length === 0 ||
            currentCodesArr.some(code => _gpaCreditCache[code] === undefined)
        );
        const needsCgpaSync = _gpaShowCgpa && !_gpaCgpaBaseline;
        const needsSync = needsCreditSync || needsCgpaSync;
        const showSyncState = needsCreditSync && Object.keys(_gpaCreditCache).length === 0;

        renderGpaPlannerUI(marksData, sidebar, { isSyncing: showSyncState, isSyncingCgpa: needsCgpaSync });

        // Slide in
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                if (!sidebar.isConnected || !_gpaSidebarOpen) return;
                void sidebar.offsetWidth;
                backdrop.classList.add('open');
                sidebar.classList.add('open');
                sidebar.style.transform = 'translateX(0)';
            });
        });

        if (needsSync && typeof window.ffEnsureCreditHoursForCodes === 'function') {
            window.ffEnsureCreditHoursForCodes(currentCodesArr, { ensureCgpaBaseline: needsCgpaSync }).then(() => {
                if (!sidebar.isConnected) return;
                _gpaCreditCache = { ..._gpaCreditCache, ..._crCache };
                _gpaNcCache = { ..._gpaNcCache, ..._ncCache };
                _gpaCgpaBaseline = _cgpaBaseline || _gpaCgpaBaseline;
                cleanSelections();
                renderGpaPlannerUI(marksData, sidebar, { isSyncing: false, isSyncingCgpa: false });
            });
        }
    });
};

function renderGpaPlannerUI(marksData, sidebar, opts = {}) {
    closeActiveCustomSelect(false);
    const gpaList = sidebar.querySelector('.ff-gpa-list');
    const savedScrollTop = gpaList ? gpaList.scrollTop : sidebar.scrollTop;

    if (Object.keys(_gpaCreditCache).length === 0 && opts.isSyncing) {
        const emptyTitle = opts.isSyncing ? 'Syncing credit hours...' : 'Credit-hour data unavailable.';
        const emptyDesc = opts.isSyncing
            ? 'Fetching your course credit hours from <b>Transcript</b> in the background.'
            : 'Visit the <b>Transcript</b> page once (or wait until courses appear on your Transcript) to load credit hours and enable the GPA Planner.';
        sidebar.innerHTML = `
            <div class="ff-gpa-header">
                <h3>GPA Planner</h3>
                <button type="button" class="ff-gpa-close" id="ff-gpa-empty-close-btn" aria-label="Close GPA Planner">&times;</button>
            </div>
            <div class="ff-gpa-empty">
                <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
                <p style="font-weight: 600; margin-top: 16px;">${emptyTitle}</p>
                <p style="font-size: var(--ff-text-sm, 13px); color: var(--text-muted); margin-top: 8px; line-height: 1.4;">${emptyDesc}</p>
            </div>
        `;
        const emptyCloseBtn = sidebar.querySelector('#ff-gpa-empty-close-btn');
        if (emptyCloseBtn) {
            emptyCloseBtn.addEventListener('click', (e) => window.ffCloseGpaPlanner(e.detail === 0));
        }
        return;
    }

    let html = `
        <div class="ff-gpa-header">
            <h3>GPA Planner</h3>
            <button type="button" class="ff-gpa-close" id="ff-gpa-close-btn" aria-label="Close GPA Planner">&times;</button>
        </div>
        <div class="ff-gpa-hero">
            <button type="button" id="ff-gpa-reset-btn" class="ff-gpa-reset" title="Reset all to Current" aria-label="Reset all projected grades"><span>↺</span></button>
            <label class="ff-cgpa-toggle" title="Toggle Projected CGPA">
                <span class="ff-cgpa-toggle-label">CGPA</span>
                <input type="checkbox" id="ff-cgpa-toggle-input" ${_gpaShowCgpa ? 'checked' : ''}>
                <span class="ff-cgpa-toggle-track"><span class="ff-cgpa-toggle-thumb"></span></span>
            </label>
            <div class="ff-gpa-hero-grid${_gpaShowCgpa ? '' : ' ff-sgpa-only'}">
                <div class="ff-gpa-hero-col ff-gpa-hero-col-left">
                    <div class="ff-gpa-hero-label">Projected SGPA</div>
                    <div id="ff-gpa-hero-value" class="ff-gpa-hero-value">0.00</div>
                    <div id="ff-sgpa-hero-sub" class="ff-gpa-hero-sub"></div>
                </div>
                <div class="ff-gpa-hero-col ff-gpa-hero-col-cgpa">
                    <div class="ff-gpa-hero-label">Projected CGPA</div>
                    <div id="ff-cgpa-hero-value" class="ff-gpa-hero-value">—</div>
                    <div id="ff-cgpa-hero-delta" class="ff-gpa-delta-pill"></div>
                </div>
            </div>
        </div>
        <div class="ff-gpa-list">
    `;

    const coursesData = [];

    applyBestOfNPreprocessing(marksData);
    reconcileCategoryWeights(marksData);

    marksData.forEach(course => {
        const codeMatch = course.courseName.match(/^([A-Z]{2,4}\d{4})/i);
        if (!codeMatch) return;
        const code = codeMatch[1].toUpperCase();
        const displayName = course.courseName.replace(/^[A-Z]{2,4}\d{4}\s*[-–:]?\s*/i, '').replace(/\s*\(.*\)$/, '').trim();
        const cr = _gpaCreditCache[code];
        const isNC = (_gpaNcCache && _gpaNcCache[code] === true) || cr === 0 || isNonCreditCourse({ code, courseName: course.courseName });

        if (isNC) {
            html += `
                <div class="ff-planner-row ff-gpa-excluded">
                    <div class="ff-planner-row-info">
                        <strong>${esc(code)}</strong> - ${esc(displayName)}
                        <div class="ff-planner-row-meta"><span style="color:#10b981;font-weight:600;">✓</span> Non-Credit (Excluded from GPA)</div>
                    </div>
                    <div class="ff-planner-row-action" style="opacity: 0.65; font-size: var(--ff-text-xs, 12px); font-weight: 500;">
                        Pass / Fail
                    </div>
                </div>`;
            return;
        }

        if (!cr || cr <= 0) {
            // Let the student supply the missing credit hours instead of a dead end
            const guess = /^(CL|EL|SL)/.test(code) ? 1 : 3;
            html += `
                <div class="ff-planner-row ff-gpa-needs-cr">
                    <div class="ff-planner-row-info">
                        <strong>${esc(code)}</strong> - ${esc(displayName)}
                        <div class="ff-planner-row-meta">Credit hours not loaded yet — pick them to include this course</div>
                    </div>
                    <div class="ff-cr-picker" role="group" aria-label="Credit hours for ${esc(code)}">
                        ${[1, 2, 3, 4].map(n => `<button type="button" class="ff-cr-pick${n === guess ? ' is-suggested' : ''}" data-ff-set-cr="${esc(code)}" data-cr="${n}" aria-label="${n} credit hours">${n}</button>`).join('')}
                    </div>
                </div>`;
            return;
        }

        const {
            totalObtained,
            gradedWeight,
            ungradedWeight,
            overallPct: currentPct
        } = computeCourseStats(course);
        const currentTier = pctToGrade(currentPct);

        let selectedGpa = _gpaSelections[code];
        if (selectedGpa === undefined) selectedGpa = currentTier.gpa;
        coursesData.push({ code, cr, currentPct, ungradedWeight, selectedGpa, currentTier, totalObtained });
        const isLocked = (ungradedWeight <= 0.01) && !_gpaUnlocked[code];
        if (isLocked) {
            // Force selected GPA to exactly what was achieved since no weight remains
            selectedGpa = currentTier.gpa;
            const cObj = coursesData.find(c => c.code === code);
            if (cObj) cObj.selectedGpa = selectedGpa;
        }

        const maxPossibleAbsolutePct = totalObtained + ungradedWeight;
        const maxRoundedPct = Math.round(maxPossibleAbsolutePct);
        const uniqueTiers = GPA_PLANNER_UNIQUE_TIERS;

        const hasRestrictions = (ungradedWeight <= 0.01) || uniqueTiers.some(t => !(maxRoundedPct >= t.pct || t.gpa <= currentTier.gpa));
        let unlockIconHtml = '';
        if (hasRestrictions) {
            const svgLock = `<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`;
            const svgUnlock = `<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>`;
            if (_gpaUnlocked[code]) {
                unlockIconHtml = `<button type="button" class="ff-unlock-btn ff-unlocked" data-code="${esc(code)}" title="Restrictions Disabled (Click to Restore)" aria-label="Restore grade restrictions for ${esc(code)}" aria-pressed="true">${svgUnlock}</button>`;
            } else {
                unlockIconHtml = `<button type="button" class="ff-unlock-btn" data-code="${esc(code)}" title="Unlock All Restrictions" aria-label="Unlock all grade restrictions for ${esc(code)}" aria-pressed="false">${svgLock}</button>`;
            }
        }

        html += `
            <div class="ff-planner-row">
                <div class="ff-planner-row-info">
                    <strong>${esc(code)}</strong> - ${esc(displayName)}
                    <div class="ff-planner-row-meta" id="ff-planner-meta-${esc(code)}"></div>
                </div>
                <div class="ff-planner-row-action" style="display:flex; align-items:center; gap:8px;">
                    ${unlockIconHtml}
                    <select class="ff-gpa-select${selectedGpa === 0 ? ' ff-gpa-select-f' : ''}" data-code="${esc(code)}" ${isLocked ? 'disabled' : ''}>
        `;

        if (currentTier.gpa === 0) {
            html += `<option value="0" hidden disabled ${selectedGpa === 0 ? 'selected' : ''}>F (0.00)</option>`;
        }

        uniqueTiers.forEach(t => {
            const isPossible = maxRoundedPct >= t.pct || t.gpa <= currentTier.gpa || _gpaUnlocked[code];
            const labelText = `${t.label} (${t.gpa.toFixed(2)})`;
            if (isPossible || t.gpa === currentTier.gpa) {
                html += `<option value="${t.gpa}" ${selectedGpa === t.gpa ? 'selected' : ''}>${labelText}</option>`;
            } else {
                html += `<option value="${t.gpa}" disabled>${labelText} (x)</option>`;
            }
        });

        html += `
                    </select>
                </div>
            </div>
        `;
    });

    if (marksData.length === 0) {
        sidebar.innerHTML = `
            <div class="ff-gpa-header">
                <h3>GPA Planner</h3>
                <button type="button" class="ff-gpa-close" id="ff-gpa-empty-close-btn" aria-label="Close GPA Planner">&times;</button>
            </div>
            <div class="ff-gpa-empty">
                <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-bottom: 16px; opacity: 0.8;"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
                <p style="font-weight: 600;">No Grades Yet</p>
                <p style="font-size: var(--ff-text-sm, 13px); color: var(--text-muted); margin-top: 8px; line-height: 1.4;">The GPA planner will activate once instructors upload assessments for this semester.</p>
            </div>
        `;
        const emptyCloseBtn = sidebar.querySelector('#ff-gpa-empty-close-btn');
        if (emptyCloseBtn) {
            emptyCloseBtn.addEventListener('click', (e) => window.ffCloseGpaPlanner(e.detail === 0));
        }
        return;
    }

    html += `</div>`;
    sidebar.innerHTML = html;

    const newList = sidebar.querySelector('.ff-gpa-list');
    if (newList) newList.scrollTop = savedScrollTop;
    sidebar.scrollTop = savedScrollTop;

    sidebar.querySelector('#ff-gpa-close-btn').addEventListener('click', (e) => window.ffCloseGpaPlanner(e.detail === 0));

    sidebar.querySelectorAll('[data-ff-set-cr]').forEach(btn => {
        btn.addEventListener('click', () => {
            const code = btn.dataset.ffSetCr;
            const crVal = Number(btn.dataset.cr);
            if (!code || !(crVal > 0)) return;
            _crCache[code] = crVal;
            _gpaCreditCache[code] = crVal;
            persistCreditAndNcCaches();
            dispatchCreditCacheUpdated();
            renderGpaPlannerUI(marksData, sidebar);
        });
    });

    const selects = sidebar.querySelectorAll('.ff-gpa-select');
    selects.forEach(sel => {
        enhanceCustomSelect(sel, {
            triggerClass: 'ff-gpa-select-trigger',
            menuClass: 'ff-gpa-select-menu',
            align: 'right',
            minMenuWidth: 140
        });
        sel.addEventListener('change', (e) => {
            const code = e.target.dataset.code;
            const val = parseFloat(e.target.value);
            _gpaSelections[code] = val;
            debounceSaveSelections();
            e.target.classList.toggle('ff-gpa-select-f', val === 0);
            if (e.target._ffSyncCustomSelect) e.target._ffSyncCustomSelect(false);

            const cObj = coursesData.find(c => c.code === code);
            if (cObj) cObj.selectedGpa = val;

            recalculateSemesterGpa(coursesData, sidebar);
        });
    });

    sidebar.querySelectorAll('.ff-unlock-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const code = btn.dataset.code;
            _gpaUnlocked[code] = !_gpaUnlocked[code];
            const isNowUnlocked = _gpaUnlocked[code];
            
            const cObj = coursesData.find(c => c.code === code);
            const select = sidebar.querySelector(`.ff-gpa-select[data-code="${code}"]`);
            if (!cObj || !select) return;

            if (!isNowUnlocked) {
                delete _gpaSelections[code];
                cObj.selectedGpa = cObj.currentTier.gpa;
                select.value = cObj.currentTier.gpa;
                select.classList.toggle('ff-gpa-select-f', cObj.selectedGpa === 0);
            }
            debounceSaveSelections();

            const isLocked = (cObj.ungradedWeight <= 0.01) && !isNowUnlocked;
            if (isLocked) {
                select.setAttribute('disabled', 'true');
            } else {
                select.removeAttribute('disabled');
            }

            const maxPossibleAbsolutePct = cObj.totalObtained + cObj.ungradedWeight;
            const maxRoundedPct = Math.round(maxPossibleAbsolutePct);
            GPA_PLANNER_UNIQUE_TIERS.forEach(t => {
                const isPossible = maxRoundedPct >= t.pct || t.gpa <= cObj.currentTier.gpa || isNowUnlocked;
                const opt = select.querySelector(`option[value="${t.gpa}"]`);
                if (opt) {
                    if (isPossible || t.gpa === cObj.currentTier.gpa) {
                        opt.removeAttribute('disabled');
                        opt.textContent = `${t.label} (${t.gpa.toFixed(2)})`;
                    } else {
                        opt.setAttribute('disabled', 'true');
                        opt.textContent = `${t.label} (${t.gpa.toFixed(2)}) (x)`;
                    }
                }
            });

            const svgLock = `<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`;
            const svgUnlock = `<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>`;
            
            btn.classList.toggle('ff-unlocked', Boolean(isNowUnlocked));
            btn.setAttribute('aria-pressed', String(Boolean(isNowUnlocked)));
            if (isNowUnlocked) {
                btn.innerHTML = svgUnlock;
                btn.title = "Restrictions Disabled (Click to Restore)";
                btn.setAttribute('aria-label', `Restore grade restrictions for ${code}`);
            } else {
                btn.innerHTML = svgLock;
                btn.title = "Unlock All Restrictions";
                btn.setAttribute('aria-label', `Unlock all grade restrictions for ${code}`);
            }

            if (select._ffSyncCustomSelect) select._ffSyncCustomSelect();
            recalculateSemesterGpa(coursesData, sidebar);
            if (e && e.detail > 0) btn.blur();
        });
    });

    const resetBtn = sidebar.querySelector('#ff-gpa-reset-btn');
    if (resetBtn) {
        let resetConfirmTimer = null;
        resetBtn.addEventListener('click', () => {
            if (!resetBtn.classList.contains('is-confirming')) {
                resetBtn.classList.add('is-confirming');
                resetBtn.innerHTML = '<span>Reset?</span>';
                resetBtn.title = 'Click again to confirm reset';
                resetBtn.setAttribute('aria-label', 'Confirm resetting all projected grades');
                clearTimeout(resetConfirmTimer);
                resetConfirmTimer = setTimeout(() => {
                    if (!resetBtn.isConnected) return;
                    resetBtn.classList.remove('is-confirming');
                    resetBtn.innerHTML = '<span>↺</span>';
                    resetBtn.title = 'Reset all to Current';
                    resetBtn.setAttribute('aria-label', 'Reset all projected grades');
                }, 3000);
                return;
            }
            clearTimeout(resetConfirmTimer);
            _gpaSelections = {};
            _gpaUnlocked = {};
            debounceSaveSelections();
            renderGpaPlannerUI(marksData, sidebar);
        });
    }

    const cgpaToggle = sidebar.querySelector('#ff-cgpa-toggle-input');
    if (cgpaToggle) {
        cgpaToggle.addEventListener('change', (e) => {
            _gpaShowCgpa = Boolean(e.target.checked);
            const grid = sidebar.querySelector('.ff-gpa-hero-grid');
            if (grid) grid.classList.toggle('ff-sgpa-only', !_gpaShowCgpa);
            try { chrome.storage.local.set({ ff_gpa_show_cgpa: _gpaShowCgpa }); } catch (err) {}

            if (_gpaShowCgpa && !_gpaCgpaBaseline && typeof window.ffEnsureCreditHoursForCodes === 'function') {
                recalculateSemesterGpa(coursesData, sidebar, { isSyncingCgpa: true });
                const codesArr = marksData.map(c => normalizeCourseCode(c.courseName)).filter(Boolean);
                window.ffEnsureCreditHoursForCodes(codesArr, { ensureCgpaBaseline: true }).then(() => {
                    if (!sidebar.isConnected) return;
                    _gpaCgpaBaseline = _cgpaBaseline || _gpaCgpaBaseline;
                    recalculateSemesterGpa(coursesData, sidebar, { isSyncingCgpa: false });
                });
            }
        });
    }

    recalculateSemesterGpa(coursesData, sidebar, opts);

    if (window._ffGpaThemeHandler) {
        window.removeEventListener('ff-theme-changed', window._ffGpaThemeHandler);
    }
    window._ffGpaThemeHandler = () => {
        if (!sidebar.isConnected || !_gpaSidebarOpen) {
            window.removeEventListener('ff-theme-changed', window._ffGpaThemeHandler);
            window._ffGpaThemeHandler = null;
            return;
        }
        recalculateSemesterGpa(coursesData, sidebar);
    };
    window.addEventListener('ff-theme-changed', window._ffGpaThemeHandler);
}

function getGpaTierStyle(gpa) {
    const isDark = typeof document !== 'undefined' && document.documentElement.classList.contains('ff-dark');
    const g = Number(gpa.toFixed(2));
    if (g >= 4.00) {
        return {
            color: isDark ? '#FFD700' : '#B45309',
            shadow: isDark ? '0 0 14px rgba(255, 215, 0, 0.45)' : '0 0 10px rgba(234, 179, 8, 0.35)'
        };
    }
    if (g >= 3.70) return { color: isDark ? '#F59E0B' : '#D97706', shadow: '' };
    if (g >= 3.50) return { color: isDark ? '#059669' : '#047857', shadow: '' };
    if (g >= 3.00) return { color: isDark ? '#34D399' : '#16A34A', shadow: '' };
    if (g >= 2.50) return { color: isDark ? '#3B82F6' : '#2563EB', shadow: '' };
    if (g >= 2.00) return { color: isDark ? '#EAB308' : '#CA8A04', shadow: '' };
    return { color: isDark ? '#EF4444' : '#DC2626', shadow: '' };
}

function computeCgpaProjection(coursesData, baseline) {
    let semPts = 0;
    let semCr = 0;
    (coursesData || []).forEach(c => {
        semPts += c.selectedGpa * c.cr;
        semCr += c.cr;
    });
    const semGpa = semCr > 0 ? (semPts / semCr) : 0;

    if (!baseline || typeof baseline.courses !== 'object') {
        return {
            semGpa,
            semCr,
            hasBaseline: false,
            projectedCgpa: null,
            priorCgpa: null,
            delta: null,
            isFirstSem: false
        };
    }

    let allPriorPts = 0;
    let allPriorCr = 0;
    let basePts = 0;
    let baseCr = 0;
    const activeCodes = new Set((coursesData || []).map(c => c.code));

    Object.entries(baseline.courses).forEach(([code, entry]) => {
        if (!entry || !(entry.cr > 0)) return;
        const pts = Number(entry.pts);
        const cr = Number(entry.cr);
        if (isNaN(pts) || isNaN(cr)) return;

        allPriorPts += pts * cr;
        allPriorCr += cr;

        if (!activeCodes.has(code)) {
            basePts += pts * cr;
            baseCr += cr;
        }
    });

    const projectedCr = baseCr + semCr;
    const projectedPts = basePts + semPts;
    const projectedCgpa = projectedCr > 0 ? (projectedPts / projectedCr) : null;
    const isFirstSem = allPriorCr === 0;
    const priorCgpa = allPriorCr > 0 ? (allPriorPts / allPriorCr) : null;
    const delta = (priorCgpa !== null && projectedCgpa !== null)
        ? Number((Number(projectedCgpa.toFixed(2)) - Number(priorCgpa.toFixed(2))).toFixed(2))
        : null;

    return {
        semGpa,
        semCr,
        hasBaseline: true,
        projectedCgpa,
        priorCgpa,
        delta,
        isFirstSem
    };
}

function recalculateSemesterGpa(coursesData, sidebar, opts = {}) {
    const proj = computeCgpaProjection(coursesData, _gpaCgpaBaseline);
    const { semGpa, semCr, hasBaseline, projectedCgpa, priorCgpa, delta, isFirstSem } = proj;

    coursesData.forEach(c => {
        const metaDiv = sidebar.querySelector(`#ff-planner-meta-${esc(c.code)}`);
        if (metaDiv && semCr > 0) {
            const contrib = ((c.selectedGpa * c.cr) / semCr).toFixed(3);
            metaDiv.innerHTML = `<span class="ff-tr-code">${c.cr} Cr</span> <span class="ff-tr-sep">|</span> <span class="ff-tr-contrib">Contributes ${contrib} pts to SGPA</span>`;
        }
    });

    const hero = sidebar.querySelector('#ff-gpa-hero-value');
    if (hero) {
        hero.textContent = semCr > 0 ? semGpa.toFixed(2) : 'N/A';
        if (semCr === 0) {
            hero.style.color = 'var(--text-muted)';
            hero.style.textShadow = '';
        } else {
            const st = getGpaTierStyle(semGpa);
            hero.style.color = st.color;
            hero.style.textShadow = st.shadow;
        }
    }

    const sgpaSub = sidebar.querySelector('#ff-sgpa-hero-sub');
    if (sgpaSub) {
        sgpaSub.textContent = semCr > 0 ? `${semCr} Cr this sem` : '';
    }

    const cgpaHero = sidebar.querySelector('#ff-cgpa-hero-value');
    const cgpaDelta = sidebar.querySelector('#ff-cgpa-hero-delta');
    if (cgpaHero) {
        if (!hasBaseline || projectedCgpa === null) {
            cgpaHero.textContent = hasBaseline ? 'N/A' : '—';
            cgpaHero.style.color = 'var(--text-muted)';
            cgpaHero.style.textShadow = '';
        } else {
            const st = getGpaTierStyle(projectedCgpa);
            cgpaHero.textContent = projectedCgpa.toFixed(2);
            cgpaHero.style.color = st.color;
            cgpaHero.style.textShadow = st.shadow;
        }
    }

    if (cgpaDelta) {
        if (!hasBaseline) {
            cgpaDelta.className = 'ff-gpa-delta-pill ff-delta-neutral';
            cgpaDelta.textContent = opts.isSyncingCgpa ? 'Syncing...' : 'Visit Transcript';
        } else if (projectedCgpa === null) {
            cgpaDelta.className = 'ff-gpa-delta-pill';
            cgpaDelta.textContent = '';
        } else if (isFirstSem) {
            cgpaDelta.className = 'ff-gpa-delta-pill ff-delta-neutral';
            cgpaDelta.textContent = 'First semester';
        } else if (delta > 0) {
            cgpaDelta.className = 'ff-gpa-delta-pill ff-delta-up';
            cgpaDelta.textContent = `↑ +${delta.toFixed(2)} from ${priorCgpa.toFixed(2)}`;
        } else if (delta < 0) {
            cgpaDelta.className = 'ff-gpa-delta-pill ff-delta-down';
            cgpaDelta.textContent = `↓ ${delta.toFixed(2)} from ${priorCgpa.toFixed(2)}`;
        } else {
            cgpaDelta.className = 'ff-gpa-delta-pill ff-delta-neutral';
            cgpaDelta.textContent = `Unchanged (${priorCgpa.toFixed(2)})`;
        }
    }
}
})();
