// sidebar-organizer.js — Organize sidebar navigation into grouped sections
(function() {
    'use strict';

    const NAV_SECTIONS = {
        overview: {
            label: 'Overview',
            routes: ['home', 'student/home']
        },
        academics: {
            label: 'Academics',
            routes: [
                'courseregistration',
                'attendance',
                'marks',
                'plomarks',
                'transcript',
                'gradereport',
                'tentativestudyplan'
            ]
        },
        finance: {
            label: 'Finance',
            routes: [
                'feechallan',
                'feedetails'
            ]
        },
        requests: {
            label: 'Requests',
            routes: [
                'feedbackquestions',
                'retakeexamrequest',
                'coursewithdraw',
                'gradechangerequest',
                'printadmitcard'
            ]
        }
    };

    const COLLAPSE_KEY = 'ff_nav_collapsed';
    function readCollapsed() {
        try { const v = JSON.parse(localStorage.getItem(COLLAPSE_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
    }

    function normalizeRoute(url) {
        try {
            const u = new URL(url, location.origin);
            let path = u.pathname + u.hash;
            path = path.replace(/#/g, '').replace(/^\/+/, '').replace(/\/+$/, '').split('?')[0].toLowerCase();
            return path || 'home';
        } catch (e) {
            return '';
        }
    }

    function getRouteSection(route) {
        for (const [sectionKey, section] of Object.entries(NAV_SECTIONS)) {
            for (const sectionRoute of section.routes) {
                if (route.includes(sectionRoute)) {
                    return sectionKey;
                }
            }
        }
        return 'overview'; // default
    }

    function organizeSidebarSections() {
        if (!document.documentElement.classList.contains('ff-enabled')) return;
        
        const navList = document.querySelector('#m_aside_left .m-menu__nav');
        if (!navList) return;

        // Check if already organized
        if (navList.querySelector('.ff-nav-section')) return;

        // Only top-level items: nested submenu items must stay inside their parent
        const menuItems = Array.from(navList.children).filter(el => el.classList && el.classList.contains('m-menu__item'));
        if (menuItems.length === 0) return;

        // Group items by section
        const sections = {
            overview: [],
            academics: [],
            finance: [],
            requests: []
        };

        menuItems.forEach(item => {
            const link = item.querySelector('a[href]');
            if (!link) {
                sections.overview.push(item);
                return;
            }

            const route = normalizeRoute(link.href);
            const section = getRouteSection(route);
            sections[section].push(item);
        });

        // Clear nav list
        navList.innerHTML = '';

        const collapsed = readCollapsed();
        let n = 0;
        Object.entries(sections).forEach(([sectionKey, items]) => {
            if (items.length === 0) return;
            n += 1;

            const section = NAV_SECTIONS[sectionKey];
            const sectionWrapper = document.createElement('div');
            sectionWrapper.className = 'ff-nav-section';
            sectionWrapper.dataset.section = sectionKey;

            const hasActive = items.some(it => it.classList.contains('m-menu__item--active') || it.querySelector('.m-menu__item--active'));
            if (collapsed.includes(sectionKey) && !hasActive) sectionWrapper.classList.add('is-collapsed');

            // Header: index, name, item count, chevron. Click folds the stack.
            const label = document.createElement('button');
            label.type = 'button';
            label.className = 'ff-nav-section-label';
            label.setAttribute('aria-expanded', String(!sectionWrapper.classList.contains('is-collapsed')));
            label.innerHTML = '<span class="ff-nav-idx">' + String(n).padStart(2, '0') + '</span>'
                + '<span class="ff-nav-name"></span>'
                + '<span class="ff-nav-count">' + items.length + '</span>'
                + '<svg class="ff-nav-chev" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';
            label.querySelector('.ff-nav-name').textContent = section.label;
            label.addEventListener('click', () => {
                const nowCollapsed = sectionWrapper.classList.toggle('is-collapsed');
                label.setAttribute('aria-expanded', String(!nowCollapsed));
                const list = readCollapsed().filter(k => k !== sectionKey);
                if (nowCollapsed) list.push(sectionKey);
                try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify(list)); } catch (e) {}
            });
            sectionWrapper.appendChild(label);

            const stack = document.createElement('div');
            stack.className = 'ff-nav-stack';
            const inner = document.createElement('div');
            inner.className = 'ff-nav-stack-inner';
            items.forEach((item, i) => {
                item.style.setProperty('--i', i);
                item.style.setProperty('--n', items.length);
                inner.appendChild(item);
            });
            stack.appendChild(inner);
            sectionWrapper.appendChild(stack);

            navList.appendChild(sectionWrapper);
        });
    }

    function addNavigationBadges() {
        if (!document.documentElement.classList.contains('ff-enabled')) return;

        const navList = document.querySelector('#m_aside_left .m-menu__nav');
        if (!navList) return;

        // Example: Add badge to Course Feedback when feedback window is open
        // This would be populated with actual logic from the portal
        const feedbackLink = Array.from(navList.querySelectorAll('a[href]')).find(a => {
            return normalizeRoute(a.href).includes('feedbackquestions');
        });

        if (feedbackLink) {
            const item = feedbackLink.closest('.m-menu__item');
            if (item && !item.querySelector('.ff-nav-dot')) {
                // Check if feedback is due (this is a placeholder)
                const isFeedbackPeriodOpen = false; // Would check actual status
                
                if (isFeedbackPeriodOpen) {
                    const dot = document.createElement('span');
                    dot.className = 'ff-nav-dot';
                    dot.title = 'Feedback period is open';
                    feedbackLink.style.position = 'relative';
                    feedbackLink.appendChild(dot);
                }
            }
        }

        // Example: Add count badge to Attendance if any course is at risk
        const attendanceLink = Array.from(navList.querySelectorAll('a[href]')).find(a => {
            return normalizeRoute(a.href).includes('attendance');
        });

        if (attendanceLink) {
            const item = attendanceLink.closest('.m-menu__item');
            if (item && !item.querySelector('.ff-nav-badge')) {
                // Would check actual attendance data
                const coursesAtRisk = 0;
                
                if (coursesAtRisk > 0) {
                    const badge = document.createElement('span');
                    badge.className = 'ff-nav-badge';
                    badge.textContent = coursesAtRisk;
                    badge.title = `${coursesAtRisk} course${coursesAtRisk > 1 ? 's' : ''} below 80% attendance`;
                    attendanceLink.style.position = 'relative';
                    attendanceLink.appendChild(badge);
                }
            }
        }
    }

    function initSidebarOrganizer() {
        if (window.ffIsCloudflareChallenge && window.ffIsCloudflareChallenge()) return;
        
        // Wait for sidebar to be populated
        const checkSidebar = () => {
            const navList = document.querySelector('#m_aside_left .m-menu__nav');
            const menuItems = navList?.querySelectorAll('.m-menu__item');
            
            if (navList && menuItems && menuItems.length > 0) {
                organizeSidebarSections();
                addNavigationBadges();
                return true;
            }
            return false;
        };

        // Try immediately
        if (checkSidebar()) return;

        // Poll for sidebar with exponential backoff
        let attempts = 0;
        const maxAttempts = 20;
        
        const tryOrganize = () => {
            if (attempts >= maxAttempts) return;
            attempts++;
            
            if (checkSidebar()) return;
            
            const delay = Math.min(100 * Math.pow(1.5, attempts), 2000);
            setTimeout(tryOrganize, delay);
        };

        setTimeout(tryOrganize, 100);
    }

    // Export functions
    window.ffOrganizeSidebar = organizeSidebarSections;
    window.ffAddNavBadges = addNavigationBadges;
    window.ffInitSidebarOrganizer = initSidebarOrganizer;

    // Auto-init on navigation
    if (typeof window.addEventListener === 'function') {
        window.addEventListener('popstate', initSidebarOrganizer);
        window.addEventListener('hashchange', initSidebarOrganizer);
    }

    // Initial run
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initSidebarOrganizer);
    } else {
        initSidebarOrganizer();
    }
})();
