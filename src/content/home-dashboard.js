// home-dashboard.js — Inflex "today" desk for the Flex home page.
// Every number comes from data Inflex already keeps on this device:
// the transcript CGPA baseline, the last Marks + Attendance visits, and
// the Study Tools timetable/deadlines. Nothing here is invented.

(function () {
    'use strict';

    let renderToken = 0;

    function isUiEnabled() {
        try { return localStorage.getItem('ff_ui_enabled') !== 'false'; }
        catch (e) { return true; }
    }

    function isHomePage() {
        const path = window.location.pathname.toLowerCase().replace(/\/+$/, '');
        return path === '' || path === '/home' || path === '/home/dashboard' || path === '/student/home' || path === '/student';
    }

    function esc(v) {
        return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    // ── Icons (single-stroke, 24px grid) ─────────────────────────────────────
    const ICON = {
        marks: '<path d="M4 19V5"/><path d="M4 19h16"/><path d="M8 15l3-4 3 2 5-6"/>',
        attendance: '<rect x="3" y="4.5" width="18" height="16" rx="2"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/><path d="M8.5 14.5l2 2 4-4"/>',
        transcript: '<path d="M6 2.5h9l4 4v15H6z"/><path d="M15 2.5v4h4M9 12h7M9 16h7"/>',
        fee: '<rect x="2.5" y="5.5" width="19" height="13" rx="2"/><path d="M2.5 10h19M6.5 15h4"/>',
        register: '<path d="M12 5v14M5 12h14"/><rect x="3" y="3" width="18" height="18" rx="3"/>',
        feedback: '<path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
        tools: '<path d="M14.5 6.5l3 3M4 20l6.5-6.5M13 4l7 7-3 3-7-7z"/>',
        clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
        flag: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
        arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>'
    };
    const svg = (name, cls = '') => `<svg class="ff-hd-ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name] || ''}</svg>`;

    // ── Portal routes: prefer the real sidebar link, fall back to known paths ─
    function portalHref(keyword, fallback) {
        const links = Array.from(document.querySelectorAll('#m_aside_left a[href]'));
        const hit = links.find(a => {
            try { return new URL(a.href, location.origin).pathname.toLowerCase().includes(keyword); }
            catch (e) { return false; }
        });
        return hit ? hit.getAttribute('href') : fallback;
    }

    // ── Page facts ──────────────────────────────────────────────────────────
    function readStudent() {
        const out = { name: '', first: '', roll: '', section: '', initials: '' };
        const nameEl = document.querySelector('.m-topbar__username, .m-card-user__name');
        if (nameEl) out.name = nameEl.textContent.replace(/\s+/g, ' ').trim();
        const text = (document.querySelector('.m-content') || document.body).innerText || '';
        const roll = text.match(/Roll\s*No\.?\s*:?\s*([0-9]{2}[A-Z]-?\d{4})/i);
        if (roll) out.roll = roll[1].toUpperCase();
        const sec = text.match(/Section\s*:?\s*([A-Z]{2,5}-?\d[A-Z]?)\b/);
        if (sec) out.section = sec[1];
        if (!out.name) {
            const nm = text.match(/\bName\s*:\s*([A-Za-z][A-Za-z .'-]{2,60})/);
            if (nm) out.name = nm[1].trim();
        }
        const parts = out.name.split(' ').filter(Boolean);
        out.first = parts[0] || '';
        out.initials = parts.length >= 2 ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase() : (parts[0] || 'ST').slice(0, 2).toUpperCase();
        return out;
    }

    function greeting() {
        const h = new Date().getHours();
        if (h < 5) return 'Up late';
        if (h < 12) return 'Good morning';
        if (h < 17) return 'Good afternoon';
        if (h < 22) return 'Good evening';
        return 'Up late';
    }

    function loadData() {
        return new Promise(resolve => {
            try {
                chrome.storage.local.get(['ff_student_caches', 'ff_active_student_id', 'ff_st_timetable', 'ff_st_deadlines', 'ff_st_exams'], res => {
                    if (chrome.runtime.lastError) { resolve({}); return; }
                    const sid = (window.ffGetCurrentStudentId && window.ffGetCurrentStudentId()) || res.ff_active_student_id || 'default';
                    const caches = (res.ff_student_caches && typeof res.ff_student_caches === 'object') ? res.ff_student_caches : {};
                    const mine = caches[sid] || caches.default || {};
                    resolve({
                        cgpa: mine.cgpaBaseline || null,
                        marks: mine.marksSummary || null,
                        attendance: mine.attendanceSummary || null,
                        timetable: res.ff_st_timetable || null,
                        deadlines: Array.isArray(res.ff_st_deadlines) ? res.ff_st_deadlines : [],
                        exams: res.ff_st_exams && Array.isArray(res.ff_st_exams.exams) ? res.ff_st_exams : null
                    });
                });
            } catch (e) { resolve({}); }
        });
    }

    // ── Sections ────────────────────────────────────────────────────────────
    function gradeTier(label) {
        const g = String(label || '').toUpperCase();
        if (g.startsWith('A')) return 'a';
        if (g.startsWith('B')) return 'b';
        if (g.startsWith('C')) return 'c';
        if (g) return 'd';
        return '';
    }

    function buildHeader(student, data) {
        const now = new Date();
        const dateStr = now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
        const sem = (data.marks && data.marks.semester) || (data.attendance && data.attendance.semester) || '';
        return `
            <header class="ff-hd-head">
                <div>
                    <p class="ff-hd-date">${esc(dateStr)}${sem ? ` · ${esc(sem)}` : ''}</p>
                    <h1 class="ff-hd-hello">${esc(greeting())}${student.first ? `, <span>${esc(student.first)}</span>` : ''}.</h1>
                </div>
                ${student.name ? `
                <div class="ff-hd-id">
                    <span class="ff-hd-avatar" aria-hidden="true">${esc(student.initials)}</span>
                    <span class="ff-hd-id-text">
                        <strong>${esc(student.name)}</strong>
                        <small>${[student.roll, student.section].filter(Boolean).map(esc).join(' · ') || 'Student'}</small>
                    </span>
                </div>` : ''}
            </header>`;
    }

    function tile(label, value, note, opts = {}) {
        return `
            <a class="ff-hd-tile${opts.tone ? ' is-' + opts.tone : ''}" href="${esc(opts.href || '#')}">
                <span class="ff-hd-tile-label">${esc(label)}</span>
                <span class="ff-hd-tile-value">${value}</span>
                <span class="ff-hd-tile-note">${note}</span>
                ${opts.meter != null ? `<span class="ff-hd-tile-meter"><span style="width:${Math.max(0, Math.min(100, opts.meter)).toFixed(1)}%"></span></span>` : ''}
            </a>`;
    }

    function buildTiles(data, hrefs) {
        const out = [];
        // CGPA
        const b = data.cgpa;
        if (b && b.totalCrHrs > 0) {
            const cg = b.totalPoints / b.totalCrHrs;
            out.push(tile('CGPA', cg.toFixed(2), `${b.totalCrHrs} graded credits`, { href: hrefs.transcript, meter: cg / 4 * 100 }));
        } else {
            out.push(tile('CGPA', '—', 'Open Transcript once to load it', { href: hrefs.transcript }));
        }
        // Course standing
        const mc = data.marks && Array.isArray(data.marks.courses) ? data.marks.courses.filter(c => c.graded > 0) : [];
        if (mc.length) {
            const avg = mc.reduce((s, c) => s + c.pct, 0) / mc.length;
            const best = mc.slice().sort((a, b) => b.pct - a.pct)[0];
            out.push(tile('Average standing', `${avg.toFixed(1)}<small>%</small>`, `Best: ${esc(best.code)} at ${best.pct.toFixed(1)}%`, { href: hrefs.marks, meter: avg }));
        } else {
            out.push(tile('Average standing', '—', 'Open Marks once to load it', { href: hrefs.marks }));
        }
        // Attendance
        const ac = data.attendance && Array.isArray(data.attendance.courses) ? data.attendance.courses.filter(c => c.pct != null) : [];
        if (ac.length) {
            const lowest = ac.slice().sort((a, b) => a.pct - b.pct)[0];
            const avgAtt = ac.reduce((s, c) => s + c.pct, 0) / ac.length;
            const tone = lowest.pct < 80 ? 'danger' : lowest.remaining <= 1 ? 'warn' : '';
            out.push(tile('Attendance', `${avgAtt.toFixed(0)}<small>%</small>`, `Lowest: ${esc(lowest.code)} at ${lowest.pct.toFixed(0)}%`, { href: hrefs.attendance, meter: avgAtt, tone }));
            const risky = ac.filter(c => c.remaining <= 1);
            const totalLeft = ac.reduce((s, c) => s + Math.max(0, c.remaining), 0);
            out.push(tile('Off-hours left', `${Math.round(totalLeft * 10) / 10}<small>h</small>`,
                risky.length ? `${risky.length} course${risky.length > 1 ? 's' : ''} at the limit` : 'Every course has room',
                { href: hrefs.attendance, tone: risky.length ? 'warn' : '' }));
        } else {
            out.push(tile('Attendance', '—', 'Open Attendance once to load it', { href: hrefs.attendance }));
            out.push(tile('Off-hours left', '—', 'Comes from your attendance', { href: hrefs.attendance }));
        }
        return `<section class="ff-hd-tiles" aria-label="Summary">${out.join('')}</section>`;
    }

    function buildCourses(data, hrefs) {
        const mc = data.marks && Array.isArray(data.marks.courses) ? data.marks.courses : [];
        const attBy = {};
        (data.attendance && data.attendance.courses || []).forEach(c => { attBy[c.code] = c; });
        if (!mc.length) {
            return `
                <section class="ff-hd-panel ff-hd-courses">
                    <h2 class="ff-hd-h2">This semester</h2>
                    <div class="ff-hd-empty">
                        <p>Your courses show up here after you open the Marks page once.</p>
                        <a class="ff-hd-btn" href="${esc(hrefs.marks)}">Open Marks ${svg('arrow')}</a>
                    </div>
                </section>`;
        }
        const rows = mc.map(c => {
            const a = attBy[c.code];
            const tier = gradeTier(c.grade);
            const attTxt = a && a.pct != null ? `${a.pct >= 99.95 ? 100 : a.pct.toFixed(0)}%` : '—';
            const attTone = a ? (a.pct < 80 ? 'danger' : a.remaining <= 1 ? 'warn' : 'ok') : '';
            return `
                <a class="ff-hd-course" href="${esc(hrefs.marks)}">
                    <span class="ff-hd-course-id"><b>${esc(c.code)}</b><span>${esc(c.name)}</span></span>
                    <span class="ff-hd-course-bar" aria-hidden="true"><span class="t-${tier}" style="width:${Math.max(0, Math.min(100, c.pct)).toFixed(1)}%"></span>${c.classPct ? `<i style="left:${Math.min(100, c.classPct)}%"></i>` : ''}</span>
                    <span class="ff-hd-course-pct">${c.graded > 0 ? c.pct.toFixed(1) + '%' : '—'}</span>
                    <span class="ff-hd-grade t-${tier}">${esc(c.grade || '—')}</span>
                    <span class="ff-hd-att is-${attTone}" title="Attendance">${attTxt}</span>
                </a>`;
        }).join('');
        return `
            <section class="ff-hd-panel ff-hd-courses">
                <div class="ff-hd-panel-head">
                    <h2 class="ff-hd-h2">This semester</h2>
                    <span class="ff-hd-legend"><span>Standing</span><span>Grade</span><span>Attend.</span></span>
                </div>
                <div class="ff-hd-course-list">${rows}</div>
                <p class="ff-hd-foot">Bar = your % so far · tick = class average. Updated when you open Marks.</p>
            </section>`;
    }

    function buildToday(data) {
        const dayKeys = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        const today = dayKeys[new Date().getDay()];
        const entries = data.timetable && Array.isArray(data.timetable.entries) ? data.timetable.entries : [];
        const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
        let body;
        if (!entries.length) {
            body = `<div class="ff-hd-empty"><p>Import your timetable in Study Tools to see today's classes here.</p><button type="button" class="ff-hd-btn" data-ff-open-tools>Open Study Tools ${svg('arrow')}</button></div>`;
        } else {
            const todays = entries.filter(e => e.day === today).sort((a, b) => a.startMin - b.startMin);
            if (!todays.length) {
                body = `<div class="ff-hd-empty"><p>No classes on your timetable today.</p></div>`;
            } else {
                body = '<ol class="ff-hd-timeline">' + todays.map(e => {
                    const state = nowMin >= e.endMin ? 'is-done' : nowMin >= e.startMin ? 'is-now' : '';
                    return `<li class="${state}"><span class="ff-hd-time">${esc(e.start || '')}</span><span class="ff-hd-class"><b>${esc(e.code || e.course)}</b>${e.course && e.course !== e.code ? `<span>${esc(e.course)}</span>` : ''}</span><span class="ff-hd-room">${esc(e.room || '')}</span></li>`;
                }).join('') + '</ol>';
            }
        }
        return `<section class="ff-hd-panel"><h2 class="ff-hd-h2">${svg('clock')} Today</h2>${body}</section>`;
    }

    function myExamItems(data) {
        if (!data.exams) return [];
        const codes = new Set();
        (data.marks && data.marks.courses || []).forEach(c => c.code && codes.add(c.code));
        (data.timetable && data.timetable.entries || []).forEach(e => /^[A-Z]{2,4}\d{3,4}$/.test(e.code || '') && codes.add(e.code));
        if (!codes.size) return [];
        return data.exams.exams.filter(e => codes.has(e.code) && e.iso).map(e => ({
            label: `${data.exams.kind}: ${e.name || e.code}`, iso: e.iso, isExam: true, time: e.start
        }));
    }

    function buildDeadlines(data) {
        const now = new Date(); now.setHours(0, 0, 0, 0);
        const upcoming = (data.deadlines || []).concat(myExamItems(data))
            .map(d => ({ ...d, t: new Date(d.iso + 'T00:00:00').getTime() }))
            .filter(d => !isNaN(d.t) && d.t >= now.getTime())
            .sort((a, b) => a.t - b.t)
            .slice(0, 5);
        let body;
        if (!upcoming.length) {
            body = `<div class="ff-hd-empty"><p>No upcoming deadlines saved. Study Tools picks them up from portal pages you visit.</p></div>`;
        } else {
            body = '<ul class="ff-hd-deadlines">' + upcoming.map(d => {
                const days = Math.round((d.t - now.getTime()) / 86400000);
                const when = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `${days} days`;
                const tone = days <= 1 ? 'danger' : days <= 3 ? 'warn' : '';
                const date = new Date(d.t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
                return `<li${d.isExam ? ' class="is-exam"' : ''}><span class="ff-hd-dl-date">${esc(date)}</span><span class="ff-hd-dl-title">${esc(d.label || 'Deadline')}${d.isExam && d.time ? ` <small>${esc(d.time)}</small>` : ''}</span><span class="ff-hd-dl-when is-${tone}">${when}</span></li>`;
            }).join('') + '</ul>';
        }
        return `<section class="ff-hd-panel"><h2 class="ff-hd-h2">${svg('flag')} Coming up</h2>${body}</section>`;
    }

    function buildLinks(hrefs) {
        const links = [
            ['marks', 'Marks', hrefs.marks],
            ['attendance', 'Attendance', hrefs.attendance],
            ['transcript', 'Transcript', hrefs.transcript],
            ['fee', 'Fee challan', hrefs.fee],
            ['register', 'Course registration', hrefs.register],
            ['feedback', 'Course feedback', hrefs.feedback]
        ];
        return `
            <nav class="ff-hd-links" aria-label="Quick links">
                ${links.map(([icon, label, href]) => `<a class="ff-hd-link" href="${esc(href)}">${svg(icon)}<span>${esc(label)}</span></a>`).join('')}
                <button type="button" class="ff-hd-link" data-ff-open-tools>${svg('tools')}<span>Study tools</span><kbd>Alt T</kbd></button>
            </nav>`;
    }

    // ── Mount ───────────────────────────────────────────────────────────────
    async function injectDashboard() {
        const token = ++renderToken;
        const content = document.querySelector('.m-content') || document.querySelector('#m-content');
        if (!content) return;
        const data = await loadData();
        if (token !== renderToken || !isUiEnabled() || !isHomePage()) return;

        document.querySelectorAll('.ff-home-dashboard').forEach(el => el.remove());
        const hrefs = {
            marks: portalHref('studentmarks', '/Student/StudentMarks'),
            attendance: portalHref('studentattendance', '/Student/StudentAttendance'),
            transcript: portalHref('transcript', '/Student/Transcript'),
            fee: portalHref('feechallan', '/Student/FeeChallan'),
            register: portalHref('courseregistration', '/Student/CourseRegistrationBS'),
            feedback: portalHref('feedback', '/Student/FeedbackQuestions')
        };
        const student = readStudent();

        const dash = document.createElement('div');
        dash.className = 'ff-home-dashboard';
        dash.innerHTML = `
            ${buildHeader(student, data)}
            ${buildTiles(data, hrefs)}
            <div class="ff-hd-grid">
                ${buildCourses(data, hrefs)}
                <div class="ff-hd-side">
                    ${buildToday(data)}
                    ${buildDeadlines(data)}
                </div>
            </div>
            ${buildLinks(hrefs)}
            <h2 class="ff-hd-h2 ff-hd-portal-title">From Flex</h2>
        `;
        content.prepend(dash);

        dash.querySelectorAll('[data-ff-open-tools]').forEach(btn => {
            btn.addEventListener('click', () => {
                if (typeof window.ffOpenStudyTools === 'function') window.ffOpenStudyTools();
            });
        });
        dash.querySelectorAll('a[href="#"]').forEach(a => a.addEventListener('click', e => e.preventDefault()));
    }

    function runHomeDashboard() {
        if (!isUiEnabled() || !isHomePage()) {
            tearDownHomeDashboard();
            return;
        }
        if (document.querySelector('.ff-home-dashboard')) return;
        injectDashboard();
    }

    function tearDownHomeDashboard() {
        renderToken++;
        document.querySelectorAll('.ff-home-dashboard').forEach(el => el.remove());
    }

    window.ffRunHomeDashboard = runHomeDashboard;
    window.ffTearDownHomeDashboard = tearDownHomeDashboard;
})();
