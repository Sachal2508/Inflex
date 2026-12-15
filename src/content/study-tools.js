// study-tools.js — Inflex Study Tools
// Adds a polished workspace for portal deadlines, per-course grade targets,
// Excel timetable import/PDF export, and a free-room finder.
(function () {
    'use strict';

    const ROOT_ID = 'ff-study-tools';
    const STORE = {
        deadlines: 'ff_st_deadlines',
        timetable: 'ff_st_timetable',
        marks: 'ff_st_marks',
        targets: 'ff_st_targets',
        exams: 'ff_st_exams'
    };

    const DAYS = [
        { key: 'Mon', label: 'Monday', short: 'Mon' },
        { key: 'Tue', label: 'Tuesday', short: 'Tue' },
        { key: 'Wed', label: 'Wednesday', short: 'Wed' },
        { key: 'Thu', label: 'Thursday', short: 'Thu' },
        { key: 'Fri', label: 'Friday', short: 'Fri' },
        { key: 'Sat', label: 'Saturday', short: 'Sat' },
        { key: 'Sun', label: 'Sunday', short: 'Sun' }
    ];
    const DAY_INDEX = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 0 };
    const DAY_ALIASES = {
        mon: 'Mon', monday: 'Mon', mo: 'Mon',
        tue: 'Tue', tues: 'Tue', tuesday: 'Tue', tu: 'Tue',
        wed: 'Wed', wednesday: 'Wed', we: 'Wed',
        thu: 'Thu', thur: 'Thu', thurs: 'Thu', thursday: 'Thu', th: 'Thu',
        fri: 'Fri', friday: 'Fri', fr: 'Fri',
        sat: 'Sat', saturday: 'Sat', sa: 'Sat',
        sun: 'Sun', sunday: 'Sun', su: 'Sun'
    };

    const GRADES = [
        { label: 'A+', pct: 90 },
        { label: 'A', pct: 86 },
        { label: 'A-', pct: 82 },
        { label: 'B+', pct: 78 },
        { label: 'B', pct: 74 },
        { label: 'B-', pct: 70 },
        { label: 'C+', pct: 66 },
        { label: 'C', pct: 62 },
        { label: 'C-', pct: 58 },
        { label: 'D+', pct: 54 },
        { label: 'D', pct: 50 },
        { label: 'F', pct: 0 }
    ];
    const TARGET_GRADES = GRADES.filter(g => g.pct >= 50);

    const MONTHS = {
        jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2,
        apr: 3, april: 3, may: 4, jun: 5, june: 5, jul: 6, july: 6,
        aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9,
        october: 9, nov: 10, november: 10, dec: 11, december: 11
    };

    const DEADLINE_KEYWORDS = /\b(deadline|due|last\s+(?:date|day)|closing|close|submit|submission|register|registration|feedback|feeback|withdraw|challan|payment|payable|fee|exam|midterm|final|result|holiday|convocation|semester|orientation|apply|application)\b/i;

    const FIELD_LABELS = {
        day: 'Day',
        time: 'Time / slot',
        start: 'Start time',
        end: 'End time',
        code: 'Course code',
        course: 'Course name',
        room: 'Room',
        section: 'Section',
        teacher: 'Teacher'
    };

    const state = {
        tab: 'deadlines',
        deadlines: [],
        deadlineFilter: 'all',
        addOpen: false,
        timetable: null,
        importing: false,
        showMapping: false,
        marks: [],
        marksIndex: 0,
        targets: {},
        freeDay: null,
        freeSlotKey: null,
        showMatrix: false,
        lastScan: null,
        exams: null,
        examsShowAll: false
    };

    // ── Small helpers ────────────────────────────────────────────────────────
    const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    function esc(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, c => ESC_MAP[c]);
    }

    function hash(value) {
        let h = 2166136261;
        const s = String(value);
        for (let i = 0; i < s.length; i++) {
            h ^= s.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return (h >>> 0).toString(36);
    }

    function isUiEnabled() {
        try { return localStorage.getItem('ff_ui_enabled') !== 'false'; } catch (e) { return true; }
    }

    function isChallengeOrLogin() {
        try {
            if (window.ffIsCloudflareChallenge && window.ffIsCloudflareChallenge()) return true;
            const p = location.pathname.toLowerCase();
            if (p.includes('/login')) return true;
            if (document.querySelector('.m-login')) return true;
        } catch (e) {}
        return false;
    }

    function toast(message, type) {
        if (typeof window.ffShowToast === 'function') window.ffShowToast(message, type || 'info');
        else console.log('Inflex Study Tools:', message);
    }

    function storageGet(keys) {
        return new Promise(resolve => {
            try {
                chrome.storage.local.get(keys, result => {
                    if (chrome.runtime.lastError) resolve({});
                    else resolve(result || {});
                });
            } catch (e) { resolve({}); }
        });
    }

    function storageSet(payload) {
        try { chrome.storage.local.set(payload); } catch (e) {}
    }

    function pad2(n) { return String(n).padStart(2, '0'); }

    function isoFromDate(date) {
        return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
    }

    function todayIso() {
        const d = new Date();
        d.setHours(0, 0, 0, 0);
        return isoFromDate(d);
    }

    function daysUntil(iso) {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const target = new Date(iso + 'T00:00:00');
        if (isNaN(target)) return null;
        return Math.round((target - today) / 86400000);
    }

    function formatDate(iso, opts) {
        const d = new Date(iso + 'T00:00:00');
        if (isNaN(d)) return iso;
        return d.toLocaleDateString('en-GB', opts || { day: 'numeric', month: 'short', year: 'numeric' });
    }

    function dayCountLabel(days) {
        if (days == null) return '';
        if (days < -1) return `${Math.abs(days)} days overdue`;
        if (days === -1) return 'Overdue by 1 day';
        if (days === 0) return 'Due today';
        if (days === 1) return 'Due tomorrow';
        if (days <= 13) return `In ${days} days`;
        const weeks = Math.round(days / 7);
        return `In ${weeks} week${weeks === 1 ? '' : 's'}`;
    }

    function fmtClock(minutes) {
        const m = Math.max(0, Math.round(minutes));
        return `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
    }

    function naturalCompare(a, b) {
        return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
    }

    function unique(arr) {
        return Array.from(new Set(arr));
    }

    // ── PDF download ─────────────────────────────────────────────────────────
    function safeUrl(value) {
        if (!value) return '';
        try {
            const url = new URL(value, location.origin);
            if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
        } catch (e) {}
        return '';
    }

    function downloadDataUri(dataUri, filename) {
        const comma = dataUri.indexOf(',');
        const base64 = comma !== -1 ? dataUri.slice(comma + 1) : dataUri;
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        const blob = new Blob([bytes], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = (filename || 'timetable') + '.pdf';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 10000);
    }

    function downloadText(text, filename, mime) {
        const blob = new Blob([text], { type: mime || 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 10000);
    }

    // ── Deadline collection ──────────────────────────────────────────────────
    function makeValidDate(y, m, d) {
        if (!(y >= 2020 && y <= 2040) || !(m >= 0 && m <= 11) || !(d >= 1 && d <= 31)) return null;
        const date = new Date(y, m, d);
        if (date.getFullYear() !== y || date.getMonth() !== m || date.getDate() !== d) return null;
        return date;
    }

    function findDateInText(text) {
        const patterns = [
            { re: /\b(\d{1,2})(?:st|nd|rd|th)?[\s-]+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?,?[\s-]+(\d{4})\b/i, make: m => makeValidDate(Number(m[3]), MONTHS[m[2].toLowerCase()], Number(m[1])) },
            { re: /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?[\s-]+(\d{1,2})(?:st|nd|rd|th)?,?[\s-]+(\d{4})\b/i, make: m => makeValidDate(Number(m[3]), MONTHS[m[1].toLowerCase()], Number(m[2])) },
            { re: /\b(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})\b/, make: m => {
                let d = Number(m[1]), mo = Number(m[2]);
                if (d > 12 && mo <= 12) { const t = d; d = mo; mo = t; }
                return makeValidDate(Number(m[3]), mo - 1, d);
            } },
            { re: /\b(\d{4})-(\d{2})-(\d{2})\b/, make: m => makeValidDate(Number(m[1]), Number(m[2]) - 1, Number(m[3])) }
        ];

        for (const pattern of patterns) {
            const match = pattern.re.exec(text);
            if (!match) continue;
            const date = pattern.make(match);
            if (!date) continue;
            const now = Date.now();
            const t = date.getTime();
            if (t < now - 730 * 86400000 || t > now + 730 * 86400000) continue;
            return { date, iso: isoFromDate(date), index: match.index, match: match[0] };
        }
        return null;
    }

    function parseDateFromText(text, fromIndex) {
        const source = String(text || '');
        const base = fromIndex && fromIndex > 0 ? Math.max(0, fromIndex - 120) : 0;
        const slice = base ? source.slice(base) : source;
        const first = findDateInText(slice);
        if (!first) return null;
        first.index += base;

        // A date range closes on its second date. "14-Aug-2026 to 30-Aug-2026"
        // means the deadline is 30 August, not the day the window opens.
        const afterFirst = source.slice(first.index + first.match.length);
        const separator = afterFirst.match(/^\s*(?:to|until|till|[-–—])\s+/i);
        if (separator) {
            const second = findDateInText(afterFirst.slice(separator[0].length));
            if (second) {
                second.index += first.index + first.match.length + separator[0].length;
                return second;
            }
        }
        return first;
    }

    function deadlineLabel(text, dateIndex) {
        let clean = String(text || '').replace(/\s+/g, ' ').trim();
        if (!clean) return '';
        if (clean.length > 240) {
            const start = Math.max(0, Math.min(dateIndex || 0, 80) - 40);
            clean = clean.slice(start, start + 180);
        }
        if (clean.length > 70) {
            const sentence = clean.split(/\.\s+/)[0];
            if (sentence && sentence.length >= 8 && DEADLINE_KEYWORDS.test(sentence)) clean = sentence;
        }
        return clean.replace(/^[\s\-–—•·|:]+/, '').replace(/\s+/g, ' ').slice(0, 170).trim();
    }

    function normalizeDeadlineLabel(label) {
        return String(label || '')
            .toLowerCase()
            .replace(/\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?,?\s+\d{4}\b/gi, ' ')
            .replace(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}\b/gi, ' ')
            .replace(/\b\d{1,2}[\/.]\d{1,2}[\/.]\d{4}\b/g, ' ')
            .replace(/\b\d{1,2}-(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*-\d{4}\b/gi, ' ')
            .replace(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*-\d{1,2}-\d{4}\b/gi, ' ')
            .replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ')
            .replace(/[^a-z0-9 ]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function labelsSimilar(a, b) {
        const na = normalizeDeadlineLabel(a);
        const nb = normalizeDeadlineLabel(b);
        if (!na || !nb) return false;
        if (na === nb || na.startsWith(nb) || nb.startsWith(na)) return true;
        const ta = na.split(' ').slice(0, 4).join(' ');
        const tb = nb.split(' ').slice(0, 4).join(' ');
        return ta.length > 10 && ta === tb;
    }

    function collectDeadlinesFromDocument() {
        const found = [];
        const selector = 'li, p, td, tr, .alert, .m-alert, .m-widget4__item, .m-widget5__item, [class*="notice"], [class*="announce"], [class*="deadline"], [class*="event"]';
        const seen = new Set();
        let nodes;
        try { nodes = document.querySelectorAll(selector); } catch (e) { nodes = []; }

        for (const el of nodes) {
            if (!el || !el.textContent) continue;
            if (el.closest('#ff-study-tools, #ff-root, nav, .m-topbar, #m_aside_left, script, style')) continue;
            const text = el.textContent.replace(/\s+/g, ' ').trim();
            if (text.length < 8 || text.length > 420) continue;
            if (!DEADLINE_KEYWORDS.test(text)) continue;
            const parsed = parseDateFromText(text);
            if (!parsed) continue;
            const label = deadlineLabel(text, parsed.index);
            if (!label) continue;
            const key = label.toLowerCase().replace(parsed.match.toLowerCase(), '').replace(/[^a-z0-9]+/g, ' ').trim() + '|' + parsed.iso;
            if (seen.has(key)) continue;
            seen.add(key);
            found.push({
                id: hash(key),
                label,
                iso: parsed.iso,
                source: location.href,
                sourceHost: location.pathname,
                manual: false,
                foundAt: Date.now()
            });
            if (found.length >= 40) break;
        }
        return found;
    }

    function mergeDeadlines(found) {
        const now = Date.now();
        const map = new Map();
        state.deadlines.forEach(item => map.set(item.id, item));
        found.forEach(item => {
            let existing = map.get(item.id);
            if (!existing) {
                for (const candidate of Array.from(map.values())) {
                    if (candidate.iso === item.iso && labelsSimilar(candidate.label, item.label)) {
                        existing = candidate;
                        break;
                    }
                }
            }
            if (existing) map.delete(existing.id);
            const merged = Object.assign({}, existing || {}, item, {
                id: existing ? existing.id : item.id,
                label: (existing && existing.label) ? existing.label : item.label,
                manual: existing ? !!existing.manual : false,
                createdAt: existing ? existing.createdAt : now,
                lastSeen: now
            });
            map.set(merged.id, merged);
        });
        state.deadlines = Array.from(map.values())
            .filter(item => {
                const t = new Date(item.iso + 'T23:59:59').getTime();
                return !isNaN(t) && t > now - 30 * 86400000;
            })
            .sort((a, b) => new Date(a.iso) - new Date(b.iso));
    }

    function saveDeadlines() {
        storageSet({ [STORE.deadlines]: state.deadlines });
    }

    function scanDeadlines(showFeedback) {
        if (!isUiEnabled() || isChallengeOrLogin()) return 0;
        const found = collectDeadlinesFromDocument();
        const before = new Set(state.deadlines.map(d => d.id));
        if (found.length) {
            mergeDeadlines(found);
            saveDeadlines();
        }
        const added = state.deadlines.filter(d => !before.has(d.id)).length;
        if (isOverlayOpen() && state.tab === 'deadlines' && (!state.addOpen || showFeedback)) renderContent();
        if (showFeedback) {
            if (!found.length) toast('No deadline dates found on this page.', 'info');
            else if (added) toast(`Added ${added} deadline${added === 1 ? '' : 's'} from this page.`, 'success');
            else toast('No new deadlines found on this page.', 'info');
        }
        state.lastScan = Date.now();
        return added;
    }

    function addManualDeadline(title, iso, source) {
        title = String(title || '').trim();
        if (!title || !iso) { toast('Add a title and a date.', 'error'); return false; }
        const key = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + '|' + iso;
        const item = {
            id: hash(key),
            label: title,
            iso,
            source: safeUrl(source) || '',
            sourceHost: source ? 'Manual entry' : 'Manual entry',
            manual: true,
            createdAt: Date.now(),
            lastSeen: Date.now()
        };
        const existingIndex = state.deadlines.findIndex(d => d.id === item.id);
        if (existingIndex >= 0) state.deadlines[existingIndex] = Object.assign({}, state.deadlines[existingIndex], item, { manual: true });
        else state.deadlines.push(item);
        state.deadlines.sort((a, b) => new Date(a.iso) - new Date(b.iso));
        saveDeadlines();
        return true;
    }

    // ── Timetable parsing ────────────────────────────────────────────────────
    function parseClock(value) {
        if (value == null || value === '') return null;
        let s = String(value).trim().toLowerCase().replace(/\./g, ':');
        if (/^\d*\.?\d+$/.test(s)) {
            const n = parseFloat(s);
            if (n >= 0 && n < 1) return Math.round(n * 1440);
        }
        let match = s.match(/^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(am|pm)?$/);
        if (!match) return null;
        let hours = Number(match[1]);
        let minutes = Number(match[2] || 0);
        const suffix = match[3];
        if (suffix === 'pm' && hours < 12) hours += 12;
        if (suffix === 'am' && hours === 12) hours = 0;
        if (hours > 23 || minutes > 59) return null;
        return hours * 60 + minutes;
    }

    function parseTimeRange(value) {
        if (value == null || value === '') return null;
        const raw = String(value).trim();
        if (/^\d*\.?\d+$/.test(raw)) {
            const single = parseClock(raw);
            if (single != null) return { startMin: single, endMin: Math.min(1439, single + 50), start: fmtClock(single), end: fmtClock(single + 50) };
        }
        const text = raw.toLowerCase().replace(/[–—]/g, '-').replace(/\bto\b/g, '-').replace(/\s+/g, ' ');
        const range = text.match(/(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*-\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/);
        if (range) {
            let start = parseClock(range[1]);
            let end = parseClock(range[2]);
            if (start != null && end != null) {
                if (end <= start && !/am|pm/.test(range[2]) && end + 720 > start) end += 720;
                if (end > start) return { startMin: start, endMin: end, start: fmtClock(start), end: fmtClock(end) };
            }
        }
        const single = parseClock(text);
        if (single != null) {
            return { startMin: single, endMin: Math.min(1439, single + 50), start: fmtClock(single), end: fmtClock(single + 50) };
        }
        return null;
    }

    function parseDayList(value) {
        const raw = String(value || '').trim();
        if (!raw) return [];
        const lower = raw.toLowerCase();
        const range = lower.match(/^([a-z]{2,9})\s*(?:-|–|to)\s*([a-z]{2,9})$/);
        if (range) {
            const a = DAY_ALIASES[range[1]];
            const b = DAY_ALIASES[range[2]];
            if (a && b) {
                const order = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
                const ai = order.indexOf(a), bi = order.indexOf(b);
                if (ai !== -1 && bi !== -1) {
                    const out = [];
                    for (let i = ai; i <= bi; i++) out.push(order[i]);
                    return out;
                }
            }
        }
        const compact = lower.replace(/[^a-z]/g, '');
        if (/^[mtwrfs]{2,6}$/.test(compact) && compact.length >= 2) {
            const map = { m: 'Mon', t: 'Tue', w: 'Wed', r: 'Thu', f: 'Fri', s: 'Sat' };
            return unique(compact.split('').map(ch => map[ch]).filter(Boolean));
        }
        const tokens = lower.split(/[,/&|]+|\s+/).map(t => t.replace(/[^a-z]/g, '')).filter(Boolean);
        return unique(tokens.map(t => DAY_ALIASES[t]).filter(Boolean));
    }

    function splitRooms(value) {
        return unique(String(value || '').split(/[,/&;]+/).map(r => r.replace(/\s+/g, ' ').trim()).filter(Boolean));
    }

    function normalizeHeader(value) {
        return String(value || '').toLowerCase().replace(/[_\-]+/g, ' ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
    }

    function detectHeader(rows) {
        const patterns = {
            day: [/^day$/, /^days$/, /^dow$/, /week ?day/, /^day of week/],
            time: [/^time$/, /^slot$/, /^period$/, /^timing/, /^time slot/, /class time/],
            start: [/^start$/, /^from$/, /^begin/, /^start time/, /^time from/, /^in$/],
            end: [/^end$/, /^to$/, /^finish/, /^end time/, /^time to/, /^out$/],
            code: [/^code$/, /course code/, /^course no/, /^course #/],
            course: [/^course$/, /course name/, /course title/, /^title$/, /^subject$/, /^class$/, /subject name/],
            room: [/^room$/, /^rooms$/, /^venue$/, /^hall$/, /classroom/, /^location$/],
            section: [/^section$/, /^sec$/, /^batch$/, /^group$/],
            teacher: [/^teacher$/, /^instructor$/, /^faculty$/, /taught by/]
        };
        const limit = Math.min(rows.length, 18);
        let best = { headerIndex: 0, mapping: {}, score: -1, headers: rows[0] || [] };
        for (let r = 0; r < limit; r++) {
            const row = rows[r] || [];
            const headers = row.map(normalizeHeader);
            const mapping = {};
            let score = 0;
            Object.entries(patterns).forEach(([field, list]) => {
                const idx = headers.findIndex(h => h && list.some(re => re.test(h)));
                if (idx !== -1) {
                    mapping[field] = idx;
                    if (field === 'day') score += 3;
                    else if (field === 'time' || field === 'start' || field === 'end') score += 2;
                    else if (field === 'course' || field === 'code') score += 2;
                    else if (field === 'room') score += 1;
                }
            });
            const hasDay = mapping.day !== undefined;
            const hasTime = mapping.time !== undefined || mapping.start !== undefined;
            const hasSubject = mapping.course !== undefined || mapping.code !== undefined || mapping.room !== undefined;
            if (hasDay && hasTime && hasSubject && score > best.score) {
                best = { headerIndex: r, mapping, score, headers: row };
            }
        }
        return best;
    }

    function cellValue(rows, rowIdx, colIdx) {
        if (colIdx === undefined || colIdx === null || colIdx < 0) return '';
        const row = rows[rowIdx] || [];
        return String(row[colIdx] == null ? '' : row[colIdx]).trim();
    }

    function buildEntriesFromRows(rows, headerIndex, mapping) {
        const entries = [];
        const seen = new Set();
        for (let r = (headerIndex || 0) + 1; r < rows.length; r++) {
            const dayRaw = cellValue(rows, r, mapping.day);
            if (!dayRaw) continue;
            const days = parseDayList(dayRaw);
            if (!days.length) continue;

            let time = null;
            if (mapping.time !== undefined) time = parseTimeRange(cellValue(rows, r, mapping.time));
            if (!time && (mapping.start !== undefined || mapping.end !== undefined)) {
                let start = parseClock(cellValue(rows, r, mapping.start));
                let end = parseClock(cellValue(rows, r, mapping.end));
                if (start != null && end != null) {
                    if (end <= start && end + 720 > start) end += 720;
                    if (end > start) time = { startMin: start, endMin: end, start: fmtClock(start), end: fmtClock(end) };
                } else if (start != null) {
                    time = { startMin: start, endMin: Math.min(1439, start + 50), start: fmtClock(start), end: fmtClock(start + 50) };
                }
            }
            if (!time) continue;

            let code = cellValue(rows, r, mapping.code);
            let course = cellValue(rows, r, mapping.course);
            if (!course && code) course = code;
            if (!code) {
                const match = course.match(/\b([A-Z]{2,4})\s?-?\s?(\d{3,4})\b/i);
                if (match) code = (match[1] + match[2]).toUpperCase();
            }
            if (!code) code = course ? course.split(/\s+/).slice(0, 2).join(' ') : 'Class';
            if (!course) course = code;

            const rooms = splitRooms(cellValue(rows, r, mapping.room));
            const section = cellValue(rows, r, mapping.section);
            const teacher = cellValue(rows, r, mapping.teacher);

            days.forEach(day => {
                const signature = [day, time.startMin, time.endMin, code, course, rooms.join('|'), section].join('::');
                if (seen.has(signature)) return;
                seen.add(signature);
                entries.push({
                    day,
                    startMin: time.startMin,
                    endMin: time.endMin,
                    start: time.start,
                    end: time.end,
                    code,
                    course,
                    room: rooms.join(', '),
                    rooms,
                    section,
                    teacher
                });
            });
        }
        entries.sort((a, b) => {
            const dayDiff = DAY_INDEX[a.day] - DAY_INDEX[b.day];
            if (dayDiff) return dayDiff;
            return a.startMin - b.startMin;
        });
        return entries;
    }

    function buildModel(entries) {
        const list = Array.isArray(entries) ? entries.filter(e => e && e.day && e.startMin != null && e.endMin != null) : [];
        const dayOrder = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
        const days = unique(list.map(e => e.day)).sort((a, b) => dayOrder.indexOf(a) - dayOrder.indexOf(b));
        const slotMap = new Map();
        list.forEach(e => {
            const key = `${e.startMin}-${e.endMin}`;
            if (!slotMap.has(key)) slotMap.set(key, { key, startMin: e.startMin, endMin: e.endMin, start: e.start, end: e.end });
        });
        const slots = Array.from(slotMap.values()).sort((a, b) => a.startMin - b.startMin);
        const rooms = unique(list.reduce((out, e) => out.concat(e.rooms || []), [])).sort(naturalCompare);
        return { entries: list, days, slots, rooms };
    }

    function entriesAt(model, day, slot) {
        if (!model) return [];
        return model.entries.filter(e => e.day === day && e.startMin === slot.startMin && e.endMin === slot.endMin);
    }

    function roomAvailability(model, day, slot) {
        const free = [];
        const busy = [];
        if (!model) return { free, busy };
        model.rooms.forEach(room => {
            const clashes = model.entries.filter(e =>
                e.day === day &&
                Array.isArray(e.rooms) && e.rooms.includes(room) &&
                e.startMin < slot.endMin && e.endMin > slot.startMin
            );
            if (clashes.length) busy.push({ room, clashes });
            else free.push(room);
        });
        return { free, busy };
    }

    function currentSlot(model) {
        if (!model || !model.slots.length) return null;
        const now = new Date();
        const todayKey = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][now.getDay()];
        if (!model.days.includes(todayKey)) return null;
        const minutes = now.getHours() * 60 + now.getMinutes();
        const inside = model.slots.find(s => minutes >= s.startMin && minutes < s.endMin);
        if (inside) return { day: todayKey, slot: inside };
        const next = model.slots.find(s => s.startMin >= minutes);
        return { day: todayKey, slot: next || model.slots[0] };
    }

    // ── XLSX reader (ZIP + XML, no dependencies) ─────────────────────────────
    async function inflateRaw(bytes) {
        if (typeof DecompressionStream === 'undefined') {
            throw new Error('This browser cannot read .xlsx files. Save the sheet as .csv and import that.');
        }
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return new Uint8Array(await new Response(stream).arrayBuffer());
    }

    async function unzip(buffer) {
        const view = new DataView(buffer);
        const bytes = new Uint8Array(buffer);
        const decoder = new TextDecoder('utf-8');
        let eocd = -1;
        for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 66000); i--) {
            if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
        }
        if (eocd === -1) throw new Error('This file is not a valid .xlsx workbook.');
        const count = view.getUint16(eocd + 10, true);
        let offset = view.getUint32(eocd + 16, true);
        const files = new Map();
        for (let i = 0; i < count; i++) {
            if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) break;
            const method = view.getUint16(offset + 10, true);
            const compressedSize = view.getUint32(offset + 20, true);
            const nameLen = view.getUint16(offset + 28, true);
            const extraLen = view.getUint16(offset + 30, true);
            const commentLen = view.getUint16(offset + 32, true);
            const localOffset = view.getUint32(offset + 42, true);
            const name = decoder.decode(bytes.slice(offset + 46, offset + 46 + nameLen));
            if (localOffset + 30 <= bytes.length && view.getUint32(localOffset, true) === 0x04034b50) {
                const localNameLen = view.getUint16(localOffset + 26, true);
                const localExtraLen = view.getUint16(localOffset + 28, true);
                const dataStart = localOffset + 30 + localNameLen + localExtraLen;
                const compressed = bytes.slice(dataStart, dataStart + compressedSize);
                if (method === 0) files.set(name, compressed);
                else if (method === 8) files.set(name, await inflateRaw(compressed));
            }
            offset += 46 + nameLen + extraLen + commentLen;
        }
        return files;
    }

    function xmlText(node, localName) {
        if (!node) return '';
        const nodes = node.getElementsByTagNameNS ? node.getElementsByTagNameNS('*', localName) : [];
        if (!nodes.length) return '';
        return Array.from(nodes).map(n => n.textContent || '').join('');
    }

    function xmlFirst(node, localName) {
        if (!node || !node.getElementsByTagNameNS) return null;
        const nodes = node.getElementsByTagNameNS('*', localName);
        return nodes.length ? nodes[0] : null;
    }

    function columnIndex(ref) {
        const letters = String(ref || '').replace(/\d+/g, '').toUpperCase();
        if (!letters) return -1;
        let n = 0;
        for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
        return n - 1;
    }

    async function readXlsx(buffer) {
        const files = await unzip(buffer);
        const parser = new DOMParser();
        const decoder = new TextDecoder('utf-8');

        const shared = [];
        const sharedFile = files.get('xl/sharedStrings.xml');
        if (sharedFile) {
            const sharedDoc = parser.parseFromString(decoder.decode(sharedFile), 'application/xml');
            const items = sharedDoc.getElementsByTagNameNS('*', 'si');
            for (const item of items) shared.push(xmlText(item, 't'));
        }

        const workbookFile = files.get('xl/workbook.xml');
        const names = [];
        if (workbookFile) {
            const wbDoc = parser.parseFromString(decoder.decode(workbookFile), 'application/xml');
            const sheets = wbDoc.getElementsByTagNameNS('*', 'sheet');
            for (const sheet of sheets) names.push(sheet.getAttribute('name') || '');
        }

        const sheetPaths = Array.from(files.keys())
            .filter(name => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
            .sort((a, b) => {
                const na = Number((a.match(/sheet(\d+)\.xml/) || [])[1] || 0);
                const nb = Number((b.match(/sheet(\d+)\.xml/) || [])[1] || 0);
                return na - nb;
            });

        const sheets = [];
        for (let s = 0; s < sheetPaths.length; s++) {
            const doc = parser.parseFromString(decoder.decode(files.get(sheetPaths[s])), 'application/xml');
            const rowNodes = doc.getElementsByTagNameNS('*', 'row');
            const rows = [];
            for (const rowNode of rowNodes) {
                const rowIndexAttr = Number(rowNode.getAttribute('r'));
                const rowIndex = Number.isFinite(rowIndexAttr) && rowIndexAttr > 0 ? rowIndexAttr - 1 : rows.length;
                const row = [];
                const cells = Array.from(rowNode.getElementsByTagNameNS('*', 'c'));
                cells.forEach(cell => {
                    const ref = cell.getAttribute('r');
                    let col = columnIndex(ref);
                    if (col < 0) col = row.length;
                    const type = cell.getAttribute('t');
                    let value = '';
                    if (type === 'inlineStr') {
                        value = xmlText(cell, 't');
                    } else if (type === 's') {
                        const idx = Number(xmlText(cell, 'v'));
                        value = shared[idx] != null ? shared[idx] : '';
                    } else if (type === 'b') {
                        value = xmlText(cell, 'v') === '1' ? 'TRUE' : 'FALSE';
                    } else {
                        value = xmlText(cell, 'v');
                    }
                    while (row.length < col) row.push('');
                    row[col] = value;
                });
                while (rows.length < rowIndex) rows.push([]);
                rows[rowIndex] = row;
            }
            const merges = [];
            const mergeNodes = doc.getElementsByTagNameNS('*', 'mergeCell');
            for (const mn of mergeNodes) {
                const ref = String(mn.getAttribute('ref') || '');
                const parts = ref.split(':');
                if (parts.length !== 2) continue;
                const a = parts[0].match(/^([A-Z]+)(\d+)$/i);
                const b = parts[1].match(/^([A-Z]+)(\d+)$/i);
                if (!a || !b) continue;
                merges.push({ r0: Number(a[2]) - 1, c0: columnIndex(parts[0]), r1: Number(b[2]) - 1, c1: columnIndex(parts[1]) });
            }
            sheets.push({ name: names[s] || `Sheet ${s + 1}`, rows, merges });
        }
        if (!sheets.length) throw new Error('No worksheet was found in this workbook.');
        return sheets;
    }

    function parseCsv(text) {
        const clean = String(text || '').replace(/^\uFEFF/, '');
        const firstLines = clean.split(/\r?\n/).slice(0, 5).join('\n');
        const counts = {
            ',': (firstLines.match(/,/g) || []).length,
            '\t': (firstLines.match(/\t/g) || []).length,
            ';': (firstLines.match(/;/g) || []).length
        };
        const delimiter = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || ',';
        const rows = [];
        let row = [];
        let field = '';
        let quoted = false;
        for (let i = 0; i < clean.length; i++) {
            const ch = clean[i];
            if (quoted) {
                if (ch === '"') {
                    if (clean[i + 1] === '"') { field += '"'; i++; }
                    else quoted = false;
                } else field += ch;
            } else if (ch === '"') {
                quoted = true;
            } else if (ch === delimiter) {
                row.push(field); field = '';
            } else if (ch === '\n') {
                row.push(field); field = ''; rows.push(row); row = [];
            } else if (ch !== '\r') {
                field += ch;
            }
        }
        if (field !== '' || row.length) { row.push(field); rows.push(row); }
        return [{ name: 'CSV', rows }];
    }

    // ── Marks / grade planner ────────────────────────────────────────────────
    function marksSignature(marksData) {
        try {
            return marksData.map(c => (c.courseName || '') + '|' + (c.categories || []).map(cat =>
                cat.name + ':' + (cat.items || []).map(i => `${i.label}=${i.obtained}/${i.total}/${i.weight}`).join(',')
            ).join(';')).join('||');
        } catch (e) { return String(Date.now()); }
    }

    function captureMarks(marksData, semesterInfo) {
        try {
            if (!Array.isArray(marksData) || !marksData.length) return;
            if (isChallengeOrLogin()) return;
            const sid = (window.ffGetCurrentStudentId && window.ffGetCurrentStudentId()) || 'default';
            const semId = String((semesterInfo && semesterInfo.selectedId) || window._ffCurrentSemesterId || 'current');
            const semName = (semesterInfo && semesterInfo.selectedName) || '';
            const key = `${sid}::${semId}`;
            chrome.storage.local.get([STORE.marks], result => {
                if (chrome.runtime.lastError) return;
                const all = (result && result[STORE.marks] && typeof result[STORE.marks] === 'object') ? result[STORE.marks] : {};
                const existing = all[key];
                const signature = marksSignature(marksData);
                if (existing && existing.signature === signature) {
                    return;
                }
                let data;
                try { data = JSON.parse(JSON.stringify(marksData)); } catch (e) { return; }
                all[key] = {
                    sid,
                    semId,
                    semName,
                    savedAt: Date.now(),
                    signature,
                    data
                };
                const keys = Object.keys(all)
                    .filter(k => all[k] && all[k].sid === sid)
                    .sort((a, b) => (all[b].savedAt || 0) - (all[a].savedAt || 0));
                keys.slice(4).forEach(k => { delete all[k]; });
                chrome.storage.local.set({ [STORE.marks]: all });
                if (isOverlayOpen() && state.tab === 'grades') refreshMarksSnapshots();
            });
        } catch (e) {}
    }

    function snapshotList(raw) {
        const currentSid = (window.ffGetCurrentStudentId && window.ffGetCurrentStudentId()) || null;
        return Object.keys(raw || {}).map(key => Object.assign({ key }, raw[key]))
            .filter(s => s && Array.isArray(s.data) && s.data.length)
            .filter(s => !currentSid || !s.sid || s.sid === currentSid)
            .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    }

    function refreshMarksSnapshots() {
        return storageGet([STORE.marks, STORE.targets]).then(res => {
            state.marks = snapshotList(res[STORE.marks]);
            state.targets = (res[STORE.targets] && typeof res[STORE.targets] === 'object') ? res[STORE.targets] : {};
            if (state.marksIndex >= state.marks.length) state.marksIndex = 0;
            if (isOverlayOpen() && state.tab === 'grades') renderContent();
        });
    }

    function fallbackCourseStats(course) {
        let gradedWeight = 0;
        let obtained = 0;
        (course.categories || []).forEach(cat => {
            (cat.items || []).forEach(item => {
                if (item._isDropped) return;
                if (item.obtained == null || !(item.total > 0) || !(item.weight > 0)) return;
                gradedWeight += item.weight;
                obtained += (item.obtained / item.total) * item.weight;
            });
        });
        gradedWeight = Math.min(100, gradedWeight);
        const remaining = Math.max(0, 100 - gradedWeight);
        return {
            gradedWeight,
            ungradedWeight: remaining,
            totalObtained: obtained,
            overallPct: gradedWeight > 0 ? (obtained / gradedWeight) * 100 : 0,
            isFullyGraded: remaining <= 0.01
        };
    }

    function courseStats(course) {
        if (typeof window.ffStMarksStats === 'function') {
            try {
                let clone;
                try { clone = JSON.parse(JSON.stringify(course)); } catch (e) { clone = course; }
                const list = window.ffStMarksStats([clone]);
                if (list && list[0]) {
                    const s = list[0];
                    return {
                        gradedWeight: s.gradedWeight || 0,
                        ungradedWeight: s.ungradedWeight || 0,
                        totalObtained: s.totalObtained || 0,
                        overallPct: s.overallPct || 0,
                        isFullyGraded: !!s.isFullyGraded
                    };
                }
            } catch (e) {}
        }
        return fallbackCourseStats(course);
    }

    function pctToGrade(pct) {
        const rounded = Math.round(pct);
        return GRADES.find(g => rounded >= g.pct) || GRADES[GRADES.length - 1];
    }

    function courseCode(name) {
        const match = String(name || '').match(/\b([A-Z]{2,4})\s?-?\s?(\d{3,4})\b/i);
        return match ? (match[1] + match[2]).toUpperCase() : '';
    }

    function targetKey(snapshot, courseName) {
        return `${snapshot.key}::${courseName}`;
    }

    function defaultTarget(stats) {
        const current = pctToGrade(stats.overallPct);
        const idx = TARGET_GRADES.findIndex(g => g.label === current.label);
        if (idx > 0) return TARGET_GRADES[idx - 1];
        return TARGET_GRADES[0];
    }

    function gradeNeed(stats, target) {
        const remaining = stats.ungradedWeight;
        if (remaining <= 0.01) {
            return { need: null, status: stats.overallPct >= target.pct ? 'secured' : 'impossible' };
        }
        const need = ((target.pct - stats.totalObtained) / remaining) * 100;
        if (need <= 0.005) return { need: 0, status: 'secured' };
        if (need > 100) return { need, status: 'impossible' };
        return { need, status: 'reachable' };
    }

    // ── Overlay shell ────────────────────────────────────────────────────────
    function isOverlayOpen() {
        const el = document.getElementById(ROOT_ID);
        return !!(el && el.classList.contains('open'));
    }

    function icon(name) {
        const paths = {
            clock: '<circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path>',
            target: '<circle cx="12" cy="12" r="8"></circle><circle cx="12" cy="12" r="4"></circle><circle cx="12" cy="12" r="1"></circle>',
            grid: '<rect x="3" y="3" width="18" height="18" rx="2"></rect><path d="M3 9h18M3 15h18M9 3v18M15 3v18"></path>',
            exam: '<path d="M7 3h10a2 2 0 0 1 2 2v16l-3-2-2 2-2-2-2 2-2-2-3 2V5a2 2 0 0 1 2-2z"></path><path d="M9 8h6M9 12h6"></path>',
            door: '<path d="M13 4 5 6v14l8-2V4Z"></path><path d="M13 4h6v16h-6"></path><circle cx="10.5" cy="12" r="1"></circle>',
            scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"></path><path d="M7 12h10"></path>',
            plus: '<path d="M12 5v14M5 12h14"></path>',
            trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"></path>',
            download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><path d="m7 10 5 5 5-5M12 15V3"></path>',
            upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><path d="m7 8 5-5 5 5M12 3v12"></path>',
            check: '<path d="m20 6-11 11-5-5"></path>',
            calendar: '<rect x="3" y="4" width="18" height="17" rx="1"></rect><path d="M3 9h18M8 2v4M16 2v4"></path>',
            copy: '<rect x="8" y="8" width="13" height="13" rx="1"></rect><path d="M16 8V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h4"></path>',
            share: '<circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"></path>',
            alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"></path><path d="M12 9v4M12 17h.01"></path>',
            spark: '<path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z"></path><path d="M19 15l.9 2.6L22.5 18l-2.6.9L19 21.5l-.9-2.6L15.5 18l2.6-.9L19 15Z"></path>'
        };
        return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[name] || ''}</svg>`;
    }

    function createOverlay() {
        const overlay = document.createElement('div');
        overlay.id = ROOT_ID;
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-label', 'Inflex Study Tools');
        overlay.innerHTML = `
            <div class="ff-st-backdrop" data-action="close-tools"></div>
            <div class="ff-st-shell">
                <aside class="ff-st-rail">
                    <div class="ff-st-brand">
                        <span class="ff-st-brand-mark"><img src="${chrome.runtime.getURL('assets/icons/inflex-mark.svg')}" alt="" width="38" height="38"></span>
                        <span class="ff-st-brand-text"><strong>Inflex</strong><small>Study Tools</small></span>
                    </div>
                    <nav class="ff-st-nav" role="tablist" aria-orientation="vertical" aria-label="Study tools">
                        <button type="button" class="ff-st-nav-item" role="tab" data-st-tab="deadlines" aria-selected="false" aria-label="Deadlines" title="Deadlines">
                            ${icon('clock')}<span>Deadlines</span>
                        </button>
                        <button type="button" class="ff-st-nav-item" role="tab" data-st-tab="grades" aria-selected="false" aria-label="Grade planner" title="Grade planner">
                            ${icon('target')}<span>Grade planner</span>
                        </button>
                        <button type="button" class="ff-st-nav-item" role="tab" data-st-tab="timetable" aria-selected="false" aria-label="Timetable" title="Timetable">
                            ${icon('grid')}<span>Timetable</span>
                        </button>
                        <button type="button" class="ff-st-nav-item" role="tab" data-st-tab="rooms" aria-selected="false" aria-label="Free rooms" title="Free rooms">
                            ${icon('door')}<span>Free rooms</span>
                        </button>
                        <button type="button" class="ff-st-nav-item" role="tab" data-st-tab="exams" aria-selected="false" aria-label="Exams" title="Exams">
                            ${icon('exam')}<span>Exams</span>
                        </button>
                    </nav>
                    <div class="ff-st-rail-foot">
                        <span>Press <kbd>Alt</kbd> + <kbd>T</kbd> to toggle</span>
                    </div>
                </aside>
                <section class="ff-st-main">
                    <header class="ff-st-main-head">
                        <div>
                            <div class="ff-st-kicker">Inflex / Study Tools</div>
                            <h1 id="ff-st-heading">Deadlines</h1>
                            <p id="ff-st-sub">Every due date from your portal, in one calm list.</p>
                        </div>
                        <button type="button" class="ff-st-close" data-action="close-tools" aria-label="Close Study Tools" title="Close (Esc)">
                            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"></path></svg>
                        </button>
                    </header>
                    <div class="ff-st-content" id="ff-st-content" role="tabpanel"></div>
                </section>
            </div>
        `;
        overlay.addEventListener('click', onOverlayClick);
        overlay.addEventListener('change', onOverlayChange);
        overlay.addEventListener('submit', onOverlaySubmit);
        overlay.addEventListener('dragover', onDragOver);
        overlay.addEventListener('dragleave', onDragLeave);
        overlay.addEventListener('drop', onDrop);
        overlay.addEventListener('keydown', onOverlayKeydown);
        return overlay;
    }

    const TAB_META = {
        deadlines: { title: 'Deadlines', sub: 'Every due date from your portal, in one calm list.' },
        grades: { title: 'Grade planner', sub: 'See exactly what you need on the work that is left.' },
        timetable: { title: 'Timetable', sub: 'Import your Excel sheet, read it clearly, and export a clean PDF.' },
        rooms: { title: 'Free rooms', sub: 'Find a room with no lecture at the time you need.' },
        exams: { title: 'Exams', sub: 'Drop the official date sheet and see only your papers.' }
    };

    async function openStudyTools(tab) {
        if (!isUiEnabled()) {
            toast('Turn on the Inflex UI switch first.', 'error');
            return;
        }
        if (tab && TAB_META[tab]) state.tab = tab;
        let overlay = document.getElementById(ROOT_ID);
        if (!overlay) {
            overlay = createOverlay();
            document.body.appendChild(overlay);
        }
        document.body.classList.add('ff-st-open');
        overlay.classList.add('open');
        await loadStateFromStorage();
        renderContent();
        setTimeout(() => {
            const focusTarget = overlay.querySelector('.ff-st-nav-item[aria-selected="true"], .ff-st-close');
            if (focusTarget) focusTarget.focus();
        }, 40);
    }

    function closeStudyTools() {
        const overlay = document.getElementById(ROOT_ID);
        if (!overlay) return;
        overlay.classList.remove('open');
        document.body.classList.remove('ff-st-open');
    }

    function switchTab(tab) {
        if (!TAB_META[tab]) return;
        state.tab = tab;
        if (tab === 'grades') refreshMarksSnapshots();
        else renderContent();
    }

    function renderContent() {
        const overlay = document.getElementById(ROOT_ID);
        if (!overlay) return;
        const meta = TAB_META[state.tab] || TAB_META.deadlines;
        const heading = overlay.querySelector('#ff-st-heading');
        const sub = overlay.querySelector('#ff-st-sub');
        if (heading) heading.textContent = meta.title;
        if (sub) sub.textContent = meta.sub;
        overlay.querySelectorAll('[data-st-tab]').forEach(btn => {
            const active = btn.dataset.stTab === state.tab;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        const content = overlay.querySelector('#ff-st-content');
        if (!content) return;
        if (state.tab === 'deadlines') content.innerHTML = renderDeadlines();
        else if (state.tab === 'grades') content.innerHTML = renderGrades();
        else if (state.tab === 'timetable') content.innerHTML = renderTimetable();
        else if (state.tab === 'exams') content.innerHTML = renderExams();
        else content.innerHTML = renderFreeRooms();
    }

    // ── Exams (official date sheet, parser ported from FlexPro) ─────────────
    function myCourseCodes() {
        const codes = new Set();
        const t = state.timetable;
        (t && Array.isArray(t.entries) ? t.entries : []).forEach(e => {
            const m = String(e.code || '').toUpperCase().match(/^[A-Z]{2,4}\d{3,4}$/);
            if (m) codes.add(m[0]);
        });
        (state.marks || []).slice(0, 1).forEach(snap => (snap.data || []).forEach(c => {
            const m = String(c.courseName || '').toUpperCase().replace(/[\s-]/g, '').match(/([A-Z]{2,4}\d{4})/);
            if (m) codes.add(m[1]);
        }));
        return codes;
    }

    function renderExams() {
        if (state.importing) {
            return `<div class="ff-st-loading"><span class="ff-st-spinner"></span><p>Reading the date sheet…</p></div>`;
        }
        const ex = state.exams;
        const importCard = `
            <div class="ff-st-import ${ex ? 'ff-st-import-compact' : ''}">
                <div class="ff-st-import-art">${icon('upload')}</div>
                <div class="ff-st-import-text">
                    <h3>${ex ? 'Replace the date sheet' : 'Drop the exam date sheet here'}</h3>
                    <p>The official FAST .xlsx for mids or finals. Read on your computer; nothing is uploaded.</p>
                </div>
                <div class="ff-st-import-actions">
                    <button type="button" class="ff-st-btn ff-st-btn-primary" data-action="pick-exam-file">${icon('upload')} Choose file</button>
                    ${ex ? '<button type="button" class="ff-st-btn ff-st-btn-ghost" data-action="clear-exams">Clear</button>' : ''}
                </div>
                <input id="ff-st-exam-file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden>
            </div>`;
        if (!ex) {
            return `<div class="ff-st-stack">${importCard}
                <div class="ff-st-callout"><strong>How it picks your exams</strong><p>Inflex matches course codes from your Marks page and your imported timetable. You can always switch to the full sheet.</p></div>
            </div>`;
        }
        const mine = myCourseCodes();
        const list = state.examsShowAll || !mine.size ? ex.exams : ex.exams.filter(e => mine.has(e.code));
        const today = new Date(); today.setHours(0, 0, 0, 0);
        const upcoming = list.filter(e => e.iso && new Date(e.iso + 'T00:00:00') >= today);
        const next = upcoming[0];
        const daysTo = next ? Math.round((new Date(next.iso + 'T00:00:00') - today) / 86400000) : null;
        const fmtDate = (iso) => { const d = new Date(iso + 'T00:00:00'); return isNaN(d) ? { d: '—', m: '' } : { d: d.getDate(), m: d.toLocaleDateString(undefined, { month: 'short' }).toUpperCase() }; };
        const rows = list.map(e => {
            const fd = fmtDate(e.iso);
            const past = e.iso && new Date(e.iso + 'T00:00:00') < today;
            return `<li class="ff-st-exam${past ? ' is-past' : ''}${mine.has(e.code) ? ' is-mine' : ''}">
                <span class="ff-st-exam-date"><b>${esc(fd.d)}</b><small>${esc(fd.m)}</small></span>
                <span class="ff-st-exam-main"><strong>${esc(e.name || e.code)}</strong><small>${esc(e.code)} · ${esc(e.day)}</small></span>
                <span class="ff-st-exam-time">${esc(e.start)}–${esc(e.end)}</span>
            </li>`;
        }).join('');
        return `<div class="ff-st-stack">
            ${importCard}
            <div class="ff-st-hero-grid">
                <div class="ff-st-hero ff-st-hero-accent">
                    <span class="ff-st-hero-label">Next paper</span>
                    <strong class="ff-st-hero-value">${next ? esc(next.code) : '—'}</strong>
                    <span class="ff-st-hero-note">${next ? esc((next.name || '') + ' · ' + (daysTo === 0 ? 'today' : daysTo === 1 ? 'tomorrow' : 'in ' + daysTo + ' days')) : 'Nothing upcoming in this sheet'}</span>
                </div>
                <div class="ff-st-hero">
                    <span class="ff-st-hero-label">${esc(ex.kind)} papers</span>
                    <strong class="ff-st-hero-value">${list.length}</strong>
                    <span class="ff-st-hero-note">${state.examsShowAll || !mine.size ? 'in the whole sheet' : 'for your courses'}</span>
                </div>
                <div class="ff-st-hero">
                    <span class="ff-st-hero-label">Sheet</span>
                    <strong class="ff-st-hero-value" style="font-size:20px">${ex.exams.length}</strong>
                    <span class="ff-st-hero-note">${esc(ex.fileName || 'date sheet')}</span>
                </div>
            </div>
            <div class="ff-st-toolbar">
                <p class="ff-st-hint">${mine.size ? `Matched against ${mine.size} course codes you take.` : 'Open Marks or import your timetable so Inflex knows your courses.'}</p>
                <div class="ff-st-toolbar-actions">
                    ${mine.size ? `<button type="button" class="ff-st-btn ff-st-btn-sm" data-action="toggle-exams-all">${state.examsShowAll ? 'Only my exams' : 'Show the whole sheet'}</button>` : ''}
                    ${list.length ? exportBar('ex', { csv: true, ics: true }) : ''}
                </div>
            </div>
            ${list.length ? `<ol class="ff-st-exams">${rows}</ol>` : '<div class="ff-st-empty"><h3>None of your courses are in this sheet</h3><p>Check it is the right term, or show the whole sheet.</p></div>'}
        </div>`;
    }

    async function handleExamFile(file) {
        if (!file) return;
        if (!/\.xlsx$/i.test(file.name || '')) { toast('Use the .xlsx date sheet.', 'error'); return; }
        state.importing = true;
        if (isOverlayOpen()) renderContent();
        try {
            const sheets = await readXlsx(await file.arrayBuffer());
            const parsed = window.ffFastTimetable && window.ffFastTimetable.parseExamSheets(sheets, file.name);
            state.importing = false;
            if (!parsed) { toast('No exam slots found. Is this a FAST date sheet?', 'error'); renderContent(); return; }
            state.exams = { fileName: file.name, kind: parsed.kind, exams: parsed.exams, savedAt: Date.now() };
            storageSet({ [STORE.exams]: state.exams });
            renderContent();
            const mine = myCourseCodes();
            const count = parsed.exams.filter(e => mine.has(e.code)).length;
            toast(mine.size ? `${parsed.kind} sheet: ${count} of your papers found.` : `${parsed.kind} sheet: ${parsed.exams.length} papers.`, 'success');
        } catch (err) {
            state.importing = false;
            toast(err && err.message ? err.message : 'Could not read this file.', 'error');
            renderContent();
        }
    }

    // ── Deadlines UI ─────────────────────────────────────────────────────────
    function deadlineFilterCounts() {
        let week = 0, overdue = 0, upcoming = 0;
        state.deadlines.forEach(d => {
            const days = daysUntil(d.iso);
            if (days == null) return;
            if (days < 0) overdue++;
            else {
                upcoming++;
                if (days <= 7) week++;
            }
        });
        return { all: state.deadlines.length, week, overdue, upcoming };
    }

    function filteredDeadlines() {
        const filter = state.deadlineFilter;
        return state.deadlines.filter(d => {
            const days = daysUntil(d.iso);
            if (days == null) return false;
            if (filter === 'week') return days >= 0 && days <= 7;
            if (filter === 'overdue') return days < 0;
            if (filter === 'upcoming') return days >= 0;
            return true;
        });
    }

    function deadlineItemHtml(item) {
        const days = daysUntil(item.iso);
        const cls = days < 0 ? 'is-overdue' : days === 0 ? 'is-today' : days <= 7 ? 'is-soon' : 'is-later';
        const date = new Date(item.iso + 'T00:00:00');
        const day = isNaN(date) ? '—' : date.getDate();
        const month = isNaN(date) ? '—' : date.toLocaleDateString('en-GB', { month: 'short' }).toUpperCase();
        const safeSource = safeUrl(item.source);
        const source = safeSource
            ? `<a class="ff-st-dl-source" href="${esc(safeSource)}" target="_blank" rel="noopener noreferrer">Open source</a>`
            : '<span class="ff-st-dl-source">Manual</span>';
        return `
            <article class="ff-st-deadline ${cls}" data-id="${esc(item.id)}">
                <div class="ff-st-dl-date"><span>${esc(day)}</span><small>${esc(month)}</small></div>
                <div class="ff-st-dl-body">
                    <div class="ff-st-dl-top">
                        <h3>${esc(item.label)}</h3>
                        <span class="ff-st-dl-count">${esc(dayCountLabel(days))}</span>
                    </div>
                    <div class="ff-st-dl-meta">
                        <span>${esc(formatDate(item.iso))}</span>
                        ${source}
                        ${item.manual ? '<span class="ff-st-tag">Added by you</span>' : ''}
                    </div>
                </div>
                <button type="button" class="ff-st-icon-btn ff-st-danger" data-action="delete-deadline" data-id="${esc(item.id)}" aria-label="Remove deadline" title="Remove">
                    ${icon('trash')}
                </button>
            </article>
        `;
    }

    function renderDeadlines() {
        const counts = deadlineFilterCounts();
        const list = filteredDeadlines();
        const next = state.deadlines.find(d => (daysUntil(d.iso) || 0) >= 0);
        const week = counts.week;
        const scanHint = state.lastScan
            ? `Last scan ${new Date(state.lastScan).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
            : 'Open portal pages and Inflex will collect dates automatically.';

        let listHtml;
        if (!list.length) {
            listHtml = `
                <div class="ff-st-empty">
                    <div class="ff-st-empty-art">${icon('clock')}</div>
                    <h3>${state.deadlines.length ? 'Nothing in this filter' : 'No deadlines saved yet'}</h3>
                    <p>${state.deadlines.length ? 'Try another filter to see your other dates.' : 'Open a portal page with a due date, or add one yourself. Inflex will keep the list in sync.'}</p>
                    <div class="ff-st-empty-actions">
                        <button type="button" class="ff-st-btn ff-st-btn-primary" data-action="scan-deadlines">${icon('scan')} Scan this page</button>
                        <button type="button" class="ff-st-btn" data-action="toggle-add">${icon('plus')} Add manually</button>
                    </div>
                </div>
            `;
        } else {
            listHtml = list.map(deadlineItemHtml).join('');
        }

        return `
            <div class="ff-st-stack">
                <div class="ff-st-hero-grid">
                    <div class="ff-st-hero ff-st-hero-accent">
                        <span class="ff-st-hero-label">Next deadline</span>
                        <strong>${next ? esc(formatDate(next.iso, { day: 'numeric', month: 'short' })) : 'No date yet'}</strong>
                        <span class="ff-st-hero-note">${next ? esc(dayCountLabel(daysUntil(next.iso))) : 'Add a deadline to get started'}</span>
                        <div class="ff-st-hero-glow"></div>
                    </div>
                    <div class="ff-st-hero">
                        <span class="ff-st-hero-label">This week</span>
                        <strong>${esc(week)}</strong>
                        <span class="ff-st-hero-note">${week === 1 ? 'deadline in the next 7 days' : 'deadlines in the next 7 days'}</span>
                    </div>
                    <div class="ff-st-hero ${counts.overdue ? 'ff-st-hero-danger' : ''}">
                        <span class="ff-st-hero-label">Overdue</span>
                        <strong>${esc(counts.overdue)}</strong>
                        <span class="ff-st-hero-note">${counts.overdue ? 'Still open on the portal' : 'You are all caught up'}</span>
                    </div>
                </div>

                <div class="ff-st-toolbar">
                    <div class="ff-st-chips" role="group" aria-label="Filter deadlines">
                        ${[
                            ['all', 'All', counts.all],
                            ['upcoming', 'Upcoming', counts.upcoming],
                            ['week', 'This week', counts.week],
                            ['overdue', 'Overdue', counts.overdue]
                        ].map(([key, label, count]) => `
                            <button type="button" class="ff-st-chip ${state.deadlineFilter === key ? 'active' : ''}" data-action="filter-deadlines" data-filter="${key}">
                                ${esc(label)} <span>${esc(count)}</span>
                            </button>
                        `).join('')}
                    </div>
                    <div class="ff-st-toolbar-actions">
                        <button type="button" class="ff-st-btn ff-st-btn-sm" data-action="scan-deadlines">${icon('scan')} Scan page</button>
                        <button type="button" class="ff-st-btn ff-st-btn-sm ff-st-btn-primary" data-action="toggle-add">${icon('plus')} Add</button>
                    </div>
                </div>
                <p class="ff-st-hint">${esc(scanHint)}</p>

                ${state.addOpen ? `
                    <form class="ff-st-form-card" data-form="deadline">
                        <div class="ff-st-form-grid">
                            <label class="ff-st-field ff-st-span-2">
                                <span>What is due?</span>
                                <input class="ff-st-input" name="title" type="text" maxlength="140" placeholder="e.g. Course registration closes" required>
                            </label>
                            <label class="ff-st-field">
                                <span>Date</span>
                                <input class="ff-st-input" name="date" type="date" min="${esc(todayIso())}" required>
                            </label>
                            <label class="ff-st-field">
                                <span>Link (optional)</span>
                                <input class="ff-st-input" name="source" type="url" placeholder="https://flexstudent.nu.edu.pk/...">
                            </label>
                        </div>
                        <div class="ff-st-form-actions">
                            <button type="button" class="ff-st-btn ff-st-btn-sm" data-action="toggle-add">Cancel</button>
                            <button type="submit" class="ff-st-btn ff-st-btn-sm ff-st-btn-primary">Save deadline</button>
                        </div>
                    </form>
                ` : ''}

                <div class="ff-st-deadline-list">${listHtml}</div>
            </div>
        `;
    }

    // ── Grade planner UI ─────────────────────────────────────────────────────
    function selectedSnapshot() {
        return state.marks[state.marksIndex] || null;
    }

    function renderGrades() {
        if (!state.marks.length) {
            return `
                <div class="ff-st-empty ff-st-empty-lg">
                    <div class="ff-st-empty-art">${icon('target')}</div>
                    <h3>Your grade targets need marks</h3>
                    <p>Open the Marks page once. Inflex will read your assessments and show what you need on the work that is left.</p>
                    <div class="ff-st-empty-actions">
                        <a class="ff-st-btn ff-st-btn-primary" href="/Student/Marks" data-action="open-marks">Open Marks</a>
                        <button type="button" class="ff-st-btn" data-action="refresh-marks">Refresh saved marks</button>
                    </div>
                </div>
            `;
        }

        const snapshot = selectedSnapshot();
        if (!snapshot) return '';
        const courses = (snapshot.data || []).filter(c => c && Array.isArray(c.categories) && c.categories.length);
        if (!courses.length) {
            return `<div class="ff-st-empty"><div class="ff-st-empty-art">${icon('target')}</div><h3>No assessments in this semester</h3><p>Open a semester with marks, then come back here.</p></div>`;
        }

        let sum = 0;
        let fully = 0;
        let atRisk = 0;
        const rows = courses.map(course => {
            const stats = courseStats(course);
            const key = targetKey(snapshot, course.courseName);
            const stored = state.targets[key];
            let target = TARGET_GRADES.find(g => g.label === stored);
            if (!target) target = defaultTarget(stats);
            const need = gradeNeed(stats, target);
            sum += stats.overallPct;
            if (stats.isFullyGraded) fully++;
            if (need.status === 'impossible') atRisk++;

            const code = courseCode(course.courseName);
            const name = String(course.courseName || 'Course').replace(code, '').replace(/^[\s\-–—:]+/, '').trim() || course.courseName;
            const statusLabel = need.status === 'secured' ? 'Secured' : need.status === 'reachable' ? 'Reachable' : 'Not reachable';
            const needText = need.need == null ? '—' : need.need <= 0 ? '0%' : need.need > 100 ? '>100%' : `${need.need.toFixed(1)}%`;
            const currentPct = stats.overallPct;
            return `
                <tr>
                    <td class="ff-st-course-cell">
                        <span class="ff-st-code">${esc(code || '—')}</span>
                        <span class="ff-st-course-name">${esc(name)}</span>
                    </td>
                    <td class="ff-st-num">${currentPct.toFixed(1)}%<small>${esc(pctToGrade(currentPct).label)}</small></td>
                    <td>
                        <div class="ff-st-weight"><span style="width:${Math.max(0, Math.min(100, stats.gradedWeight))}%"></span></div>
                        <small>${stats.gradedWeight.toFixed(0)}% graded</small>
                    </td>
                    <td class="ff-st-num">${stats.ungradedWeight.toFixed(0)}%</td>
                    <td>
                        <select class="ff-st-select ff-st-target-select" data-action="target-grade" data-key="${esc(key)}" aria-label="Target grade for ${esc(course.courseName)}">
                            ${TARGET_GRADES.map(g => `<option value="${esc(g.label)}"${g.label === target.label ? ' selected' : ''}>${esc(g.label)} · ${g.pct}%</option>`).join('')}
                        </select>
                    </td>
                    <td class="ff-st-num ff-st-need ${need.status}">${esc(needText)}</td>
                    <td><span class="ff-st-status ${need.status}">${esc(statusLabel)}</span></td>
                </tr>
            `;
        }).join('');

        const avg = sum / courses.length;
        const savedAt = snapshot.savedAt ? new Date(snapshot.savedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
        return `
            <div class="ff-st-stack">
                <div class="ff-st-hero-grid">
                    <div class="ff-st-hero ff-st-hero-accent">
                        <span class="ff-st-hero-label">Average so far</span>
                        <strong>${avg.toFixed(1)}%</strong>
                        <span class="ff-st-hero-note">Across graded work in ${esc(courses.length)} courses</span>
                    </div>
                    <div class="ff-st-hero">
                        <span class="ff-st-hero-label">Targets within reach</span>
                        <strong>${courses.length - atRisk}/${courses.length}</strong>
                        <span class="ff-st-hero-note">${atRisk ? `${atRisk} target${atRisk === 1 ? '' : 's'} need more than 100%` : 'Every target is still possible'}</span>
                    </div>
                    <div class="ff-st-hero">
                        <span class="ff-st-hero-label">Fully graded</span>
                        <strong>${fully}</strong>
                        <span class="ff-st-hero-note">${fully === courses.length ? 'Semester complete' : 'Courses with no work left'}</span>
                    </div>
                </div>

                <div class="ff-st-toolbar">
                    <div class="ff-st-inline-select">
                        <span>Semester</span>
                        <select class="ff-st-select" data-action="semester-select" aria-label="Marks semester">
                            ${state.marks.map((s, i) => `<option value="${i}"${i === state.marksIndex ? ' selected' : ''}>${esc(s.semName || s.semId || 'Semester')}</option>`).join('')}
                        </select>
                    </div>
                    <p class="ff-st-hint">Synced ${esc(savedAt)}. Need = average score on all remaining assessments.</p>
                </div>

                <div class="ff-st-table-wrap ff-st-grade-wrap">
                    <table class="ff-st-table ff-st-grade-table">
                        <thead>
                            <tr>
                                <th>Course</th>
                                <th>Current</th>
                                <th>Graded</th>
                                <th>Remaining</th>
                                <th>Target</th>
                                <th>Need on remaining</th>
                                <th>Status</th>
                            </tr>
                        </thead>
                        <tbody>${rows}</tbody>
                    </table>
                </div>
                <p class="ff-st-hint">Need uses FAST-NU grade thresholds (A = 86, A- = 82, B+ = 78 …). Change a target to update its row.</p>
            </div>
        `;
    }

    // ── Timetable UI ─────────────────────────────────────────────────────────
    function timetableStats(model) {
        return `${model.entries.length} classes · ${model.rooms.length} rooms · ${model.slots.length} time slots`;
    }

    function renderFastSections() {
        const t = state.timetable;
        if (!t || !t.fast) return '';
        const chips = t.fast.selected.map(sec => `<span class="ff-st-sec-chip">${esc(sec)}<button type="button" data-action="fast-remove-section" data-section="${esc(sec)}" aria-label="Remove ${esc(sec)}">×</button></span>`).join('');
        const options = t.fast.sections.filter(sec => !t.fast.selected.includes(sec)).map(sec => `<option value="${esc(sec)}">${esc(sec)}</option>`).join('');
        return `
            <div class="ff-st-callout ff-st-fast-card">
                <div class="ff-st-fast-head">
                    <strong>Your sections</strong>
                    <span class="ff-st-hint">Official FAST timetable · ${t.fast.entries.length} classes · ${t.fast.sections.length} sections. Free Rooms uses every class.</span>
                </div>
                <div class="ff-st-sec-row">
                    ${chips || '<span class="ff-st-hint">No section picked yet.</span>'}
                    <select class="ff-st-select ff-st-sec-add" data-action="fast-add-section" aria-label="Add a section">
                        <option value="">+ Add section…</option>
                        ${options}
                    </select>
                </div>
            </div>
        `;
    }

    function renderMappingCard() {
        const t = state.timetable;
        if (!t || !t.sheets) return '';
        const sheet = t.sheets[t.sheetIndex];
        if (!sheet) return '';
        const fa = (field) => {
            const options = ['<option value="-1">—</option>']
                .concat((sheet.rows[t.headerIndex] || []).map((h, i) => `<option value="${i}"${t.mapping[field] === i ? ' selected' : ''}>${esc(h || `Column ${i + 1}`)}</option>`));
            return options.join('');
        };
        return `
            <details class="ff-st-details" ${state.showMapping ? 'open' : ''}>
                <summary>Column mapping and sheet</summary>
                <div class="ff-st-map-grid">
                    <label class="ff-st-field">
                        <span>Sheet</span>
                        <select class="ff-st-select" data-action="timetable-sheet">
                            ${t.sheets.map((s, i) => `<option value="${i}"${i === t.sheetIndex ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}
                        </select>
                    </label>
                    ${Object.keys(FIELD_LABELS).map(field => `
                        <label class="ff-st-field">
                            <span>${esc(FIELD_LABELS[field])}</span>
                            <select class="ff-st-select" data-action="timetable-map" data-field="${esc(field)}">
                                ${fa(field)}
                            </select>
                        </label>
                    `).join('')}
                </div>
                <p class="ff-st-hint">Time is read from “Time / slot” first. If that is empty, Inflex uses Start and End time.</p>
            </details>
        `;
    }

    function renderTimetableGrid(model) {
        if (!model || !model.entries.length) {
            return `<div class="ff-st-empty"><div class="ff-st-empty-art">${icon('grid')}</div><h3>No classes in this sheet</h3><p>Check the column mapping above, or import another file.</p></div>`;
        }
        const slots = model.slots;
        const header = model.days.map(day => `<th>${esc(DAYS.find(d => d.key === day)?.label || day)}</th>`).join('');
        const body = slots.map(slot => {
            const cells = model.days.map(day => {
                const items = entriesAt(model, day, slot);
                if (!items.length) return '<td class="ff-st-grid-empty">—</td>';
                return `<td>${items.map(item => `
                    <div class="ff-st-class" title="${esc(item.course)}${item.teacher ? ' · ' + esc(item.teacher) : ''}">
                        <span class="ff-st-class-code">${esc(item.code || 'Class')}</span>
                        <span class="ff-st-class-name">${esc(item.course)}</span>
                        ${item.room ? `<span class="ff-st-class-room">${esc(item.room)}</span>` : ''}
                        ${item.section ? `<span class="ff-st-class-section">${esc(item.section)}</span>` : ''}
                    </div>
                `).join('')}</td>`;
            }).join('');
            return `<tr><th class="ff-st-time-cell"><span>${esc(slot.start)}</span><small>${esc(slot.end)}</small></th>${cells}</tr>`;
        }).join('');

        return `
            <div class="ff-st-table-wrap ff-st-grid-wrap">
                <table class="ff-st-table ff-st-grid">
                    <thead><tr><th class="ff-st-time-cell">Time</th>${header}</tr></thead>
                    <tbody>${body}</tbody>
                </table>
            </div>
        `;
    }

    function renderTimetable() {
        if (state.importing) {
            return `<div class="ff-st-loading"><span class="ff-st-spinner"></span><p>Reading your timetable…</p></div>`;
        }
        const t = state.timetable;
        const importCard = `
            <div class="ff-st-import ${t ? 'ff-st-import-compact' : ''}">
                <div class="ff-st-import-art">${icon('upload')}</div>
                <div class="ff-st-import-text">
                    <h3>${t ? 'Replace this timetable' : 'Drop your timetable here'}</h3>
                    <p>Excel (.xlsx) or CSV. Inflex reads it on your computer. Nothing is uploaded.</p>
                </div>
                <div class="ff-st-import-actions">
                    <button type="button" class="ff-st-btn ff-st-btn-primary" data-action="pick-file">${icon('upload')} Choose file</button>
                    <button type="button" class="ff-st-btn" data-action="load-sample">Load sample</button>
                    <button type="button" class="ff-st-btn" data-action="scan-timetable">${icon('scan')} Scan page</button>
                </div>
                <input id="ff-st-file" type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden>
            </div>
        `;

        if (t && t.fast && !t.model) {
            return `
                <div class="ff-st-stack">
                    ${importCard}
                    ${renderFastSections()}
                </div>
            `;
        }

        if (!t || !t.model) {
            return `
                <div class="ff-st-stack">
                    ${importCard}
                    <div class="ff-st-callout">
                        <strong>Expected columns</strong>
                        <p>Day, Start Time, End Time, Course Code, Course Title, Room. Section and Teacher are optional. Headers can be in any order.</p>
                    </div>
                    <div class="ff-st-tip-grid">
                        <div class="ff-st-tip"><span>1</span><strong>Import</strong><p>Use your department sheet or the sample file.</p></div>
                        <div class="ff-st-tip"><span>2</span><strong>Check</strong><p>Fix any column Inflex did not detect.</p></div>
                        <div class="ff-st-tip"><span>3</span><strong>Export</strong><p>Download a clean weekly PDF or see free rooms.</p></div>
                    </div>
                </div>
            `;
        }

        const model = t.model;
        return `
            <div class="ff-st-stack">
                ${importCard}
                <div class="ff-st-toolbar">
                    <div>
                        <div class="ff-st-file-name">${esc(t.fileName || 'Timetable')}</div>
                        <p class="ff-st-hint">${esc(timetableStats(model))}</p>
                    </div>
                    <div class="ff-st-toolbar-actions">
                        ${exportBar('tt', { pdf: true, csv: true, ics: true })}
                        <button type="button" class="ff-st-btn ff-st-btn-sm ff-st-btn-ghost" data-action="clear-timetable">Clear</button>
                    </div>
                </div>
                ${t.fast ? renderFastSections() : renderMappingCard()}
                ${renderTimetableGrid(model)}
                <p class="ff-st-hint">PDF uses your imported data. Always confirm room changes with your department.</p>
            </div>
        `;
    }

    // ── Free rooms UI ────────────────────────────────────────────────────────
    function ensureFreeSelection(model) {
        if (!model || !model.days.length || !model.slots.length) return;
        if (!state.freeDay || !model.days.includes(state.freeDay)) {
            const now = currentSlot(model);
            state.freeDay = now ? now.day : model.days[0];
        }
        if (!state.freeSlotKey || !model.slots.some(s => s.key === state.freeSlotKey)) {
            const now = currentSlot(model);
            state.freeSlotKey = now ? now.slot.key : model.slots[0].key;
        }
    }

    function renderFreeRooms() {
        const t = state.timetable;
        const model = t && (t.roomModel || t.model);
        if (!model || !model.slots.length) {
            return `
                <div class="ff-st-empty ff-st-empty-lg">
                    <div class="ff-st-empty-art">${icon('door')}</div>
                    <h3>Import a timetable first</h3>
                    <p>Free Rooms uses the same Excel sheet as the Timetable tool. Import once, then check any day and time.</p>
                    <div class="ff-st-empty-actions">
                        <button type="button" class="ff-st-btn ff-st-btn-primary" data-action="go-timetable">${icon('upload')} Open Timetable</button>
                    </div>
                </div>
            `;
        }
        ensureFreeSelection(model);
        const slot = model.slots.find(s => s.key === state.freeSlotKey) || model.slots[0];
        const result = roomAvailability(model, state.freeDay, slot);
        const total = result.free.length + result.busy.length;
        const freeRooms = result.free.length
            ? result.free.map(room => `<span class="ff-st-room-chip is-free">${icon('check')} ${esc(room)}</span>`).join('')
            : '<p class="ff-st-hint">No rooms are free at this time.</p>';

        const busyRows = result.busy.map(entry => `
            <div class="ff-st-busy-row">
                <span class="ff-st-room-chip is-busy">${esc(entry.room)}</span>
                <div>${entry.clashes.map(c => `<span class="ff-st-busy-class"><strong>${esc(c.code)}</strong> ${esc(c.course)} <em>${esc(c.start)}–${esc(c.end)}</em></span>`).join('')}</div>
            </div>
        `).join('');

        return `
            <div class="ff-st-stack">
                <div class="ff-st-room-controls">
                    <label class="ff-st-field">
                        <span>Day</span>
                        <select class="ff-st-select" data-action="room-day">
                            ${model.days.map(day => `<option value="${esc(day)}"${day === state.freeDay ? ' selected' : ''}>${esc(DAYS.find(d => d.key === day)?.label || day)}</option>`).join('')}
                        </select>
                    </label>
                    <label class="ff-st-field">
                        <span>Time</span>
                        <select class="ff-st-select" data-action="room-slot">
                            ${model.slots.map(s => `<option value="${esc(s.key)}"${s.key === slot.key ? ' selected' : ''}>${esc(s.start)} – ${esc(s.end)}</option>`).join('')}
                        </select>
                    </label>
                    <button type="button" class="ff-st-btn ff-st-btn-primary ff-st-now-btn" data-action="room-now">${icon('clock')} Find now</button>
                </div>

                <div class="ff-st-hero-grid ff-st-room-heroes">
                    <div class="ff-st-hero ff-st-hero-accent">
                        <span class="ff-st-hero-label">Rooms free</span>
                        <strong>${result.free.length}<small> / ${total} rooms</small></strong>
                        <span class="ff-st-hero-note">${esc(DAYS.find(d => d.key === state.freeDay)?.label || state.freeDay)}, ${esc(slot.start)} – ${esc(slot.end)}</span>
                    </div>
                    <div class="ff-st-hero">
                        <span class="ff-st-hero-label">In use</span>
                        <strong>${result.busy.length}</strong>
                        <span class="ff-st-hero-note">${result.busy.length ? 'Rooms with a lecture' : 'Every room is open'}</span>
                    </div>
                    <div class="ff-st-hero">
                        <span class="ff-st-hero-label">Rooms in sheet</span>
                        <strong>${model.rooms.length}</strong>
                        <span class="ff-st-hero-note">From the Room column</span>
                    </div>
                </div>

                <div class="ff-st-room-panel">
                    <div class="ff-st-room-panel-head">
                        <h3>Empty right now <small>${esc(slot.start)} – ${esc(slot.end)}</small></h3>
                        <button type="button" class="ff-st-btn ff-st-btn-sm" data-action="toggle-matrix">${state.showMatrix ? 'Hide' : 'Show'} room grid</button>
                    </div>
                    <div class="ff-st-room-chips">${freeRooms}</div>
                </div>

                ${(() => {
                    const day = freeRowsForDay(model, state.freeDay);
                    const dayLabel = esc(DAYS.find(d => d.key === state.freeDay)?.label || state.freeDay);
                    return `<div class="ff-st-room-panel">
                        <div class="ff-st-room-panel-head">
                            <h3>${dayLabel} at a glance</h3>
                            <div class="ff-st-toolbar-actions">${exportBar('fr', {})}</div>
                        </div>
                        ${day.allDay.length ? `<div class="ff-st-allday"><span class="ff-st-hero-label">Empty all day</span><div class="ff-st-room-chips">${day.allDay.map(r => `<span class="ff-st-room-chip is-free">${esc(r)}</span>`).join('')}</div></div>` : ''}
                        <ol class="ff-st-day-free">${day.map(r => `
                            <li class="${r.key === slot.key ? 'is-current' : ''}">
                                <button type="button" class="ff-st-day-slot" data-action="room-pick" data-slot="${esc(r.key)}"><b>${esc(r.start)}</b><small>${esc(r.end)}</small></button>
                                <span class="ff-st-day-count"><b>${r.free.length}</b> free</span>
                                <span class="ff-st-day-rooms">${r.free.length ? r.free.map(esc).join(', ') : 'No empty rooms'}</span>
                            </li>`).join('')}
                        </ol>
                    </div>`;
                })()}

                ${busyRows ? `
                    <div class="ff-st-room-panel">
                        <div class="ff-st-room-panel-head"><h3>Rooms in use</h3></div>
                        <div class="ff-st-busy-list">${busyRows}</div>
                    </div>
                ` : ''}

                ${state.showMatrix ? renderRoomMatrix(model) : ''}
                <p class="ff-st-hint">A room is free when no class overlaps the selected time. Empty room cells in the sheet do not count as lectures.</p>
            </div>
        `;
    }

    function renderRoomMatrix(model) {
        if (model.rooms.length > 24 || model.slots.length > 14) {
            return `<div class="ff-st-callout">The grid is hidden because this sheet is large. Use the free-room list above.</div>`;
        }
        const header = model.rooms.map(r => `<th>${esc(r)}</th>`).join('');
        const rows = model.slots.map(slot => {
            const cells = model.rooms.map(room => {
                const clash = model.entries.find(e =>
                    e.day === state.freeDay && Array.isArray(e.rooms) && e.rooms.includes(room) &&
                    e.startMin < slot.endMin && e.endMin > slot.startMin
                );
                return `<td class="${clash ? 'is-busy' : 'is-free'}" title="${esc(clash ? clash.code + ' ' + clash.course : 'Free')}"><span></span></td>`;
            }).join('');
            return `<tr><th>${esc(slot.start)}–${esc(slot.end)}</th>${cells}</tr>`;
        }).join('');
        return `
            <div class="ff-st-table-wrap ff-st-matrix-wrap">
                <table class="ff-st-table ff-st-matrix">
                    <thead><tr><th>Time</th>${header}</tr></thead>
                    <tbody>${rows}</tbody>
                </table>
            </div>
            <div class="ff-st-matrix-legend"><span class="is-free"></span> Free <span class="is-busy"></span> In use</div>
        `;
    }

    // ── Timetable actions ────────────────────────────────────────────────────
    function saveTimetable() {
        const t = state.timetable;
        if (!t) return;
        storageSet({
            [STORE.timetable]: {
                fileName: t.fileName,
                entries: t.entries || (t.model ? t.model.entries : []),
                fast: t.fast ? { entries: t.fast.entries, periods: t.fast.periods, sections: t.fast.sections, selected: t.fast.selected } : null,
                updatedAt: Date.now()
            }
        });
    }

    function rebuildTimetable(notify) {
        const t = state.timetable;
        if (!t || !t.sheets || !t.sheets[t.sheetIndex]) return;
        const sheet = t.sheets[t.sheetIndex];
        const entries = buildEntriesFromRows(sheet.rows, t.headerIndex, t.mapping);
        t.entries = entries;
        t.model = buildModel(entries);
        saveTimetable();
        if (notify) {
            if (entries.length) toast(`Loaded ${entries.length} classes.`, 'success');
            else toast('No classes found. Check the column mapping.', 'error');
        }
        if (isOverlayOpen() && state.tab === 'timetable') renderContent();
    }

    // ── Official FAST workbook (room × period grid) ─────────────────────────
    function fastToEntry(e) {
        return {
            day: e.day, startMin: e.startMin, endMin: e.endMin, start: e.start, end: e.end,
            code: e.code || e.abbr, course: e.course || e.abbr,
            room: e.room, rooms: e.room ? [e.room] : [], section: e.section, teacher: e.teacher
        };
    }

    function guessSectionsFromMarks(available) {
        const found = new Set();
        (state.marks || []).slice(0, 1).forEach(snap => {
            (snap.data || []).forEach(c => {
                const m = String(c.courseName || '').match(/\(([A-Z]{2,5}-\d[A-Z0-9]*)\)\s*$/i);
                if (m) found.add(m[1].toUpperCase());
            });
        });
        return Array.from(found).filter(sec => !available || available.includes(sec));
    }

    function applyFastSelection(notify) {
        const t = state.timetable;
        if (!t || !t.fast) return;
        const api = window.ffFastTimetable;
        const mine = api.entriesForSections(t.fast.entries, t.fast.selected).map(fastToEntry);
        t.entries = mine;
        t.model = mine.length ? buildModel(mine) : null;
        const all = t.fast.entries.map(fastToEntry);
        const roomModel = buildModel(all);
        if (Array.isArray(t.fast.periods) && t.fast.periods.length) roomModel.slots = t.fast.periods.slice();
        t.roomModel = roomModel;
        saveTimetable();
        if (notify && mine.length) toast(`${mine.length} classes for ${t.fast.selected.join(', ')}.`, 'success');
        if (isOverlayOpen()) renderContent();
    }

    function applyParsedSheets(sheets, fileName, notify) {
        if (!sheets || !sheets.length) {
            toast('No data found in this file.', 'error');
            return;
        }
        const fast = window.ffFastTimetable ? window.ffFastTimetable.parseFastWorkbook(sheets) : null;
        if (fast && fast.entries.length) {
            const guess = guessSectionsFromMarks(fast.sections);
            state.timetable = {
                fileName,
                sheets: null,
                fast: { entries: fast.entries, periods: fast.periods, sections: fast.sections, selected: guess },
                entries: [],
                model: null,
                roomModel: null
            };
            state.showMapping = false;
            applyFastSelection(false);
            if (notify) {
                toast(guess.length
                    ? `Official FAST timetable: ${fast.entries.length} classes. Showing ${guess.join(', ')}.`
                    : `Official FAST timetable: ${fast.entries.length} classes. Pick your section below.`, 'success');
            }
            return;
        }
        let bestIndex = 0;
        let best = null;
        sheets.forEach((sheet, index) => {
            const detected = detectHeader(sheet.rows);
            if (!best || detected.score > best.score) {
                best = detected;
                bestIndex = index;
            }
        });
        if (!best || best.score < 3) best = detectHeader(sheets[0].rows);
        state.timetable = {
            fileName,
            sheets,
            sheetIndex: bestIndex,
            headerIndex: best ? best.headerIndex : 0,
            mapping: best ? best.mapping : {},
            entries: [],
            model: null
        };
        state.showMapping = !best || best.score < 6;
        rebuildTimetable(false);
        if (state.timetable.model && !state.timetable.model.entries.length) {
            toast('File loaded, but no classes were found. Check the column mapping below.', 'error');
            if (isOverlayOpen()) renderContent();
        } else if (notify) {
            toast(`Loaded ${state.timetable.model.entries.length} classes from ${fileName}.`, 'success');
        }
    }

    async function handleFile(file) {
        if (!file) return;
        const name = file.name || 'timetable';
        if (/\.xls$/i.test(name)) {
            toast('Old .xls files are not supported. Save the sheet as .xlsx or CSV.', 'error');
            return;
        }
        if (!/\.(xlsx|csv)$/i.test(name)) {
            toast('Use an .xlsx or .csv file.', 'error');
            return;
        }
        state.importing = true;
        if (isOverlayOpen()) renderContent();
        try {
            let sheets;
            if (/\.csv$/i.test(name)) sheets = parseCsv(await file.text());
            else sheets = await readXlsx(await file.arrayBuffer());
            state.importing = false;
            applyParsedSheets(sheets, name, true);
        } catch (err) {
            state.importing = false;
            console.error('Inflex Study Tools:', err);
            toast(err && err.message ? err.message : 'Could not read this file.', 'error');
            if (isOverlayOpen()) renderContent();
        }
    }

    async function loadSample() {
        const urls = ['sample-timetable.xlsx', 'sample-timetable.csv'];
        for (const path of urls) {
            try {
                const res = await fetch(chrome.runtime.getURL(path));
                if (!res.ok) continue;
                const buffer = await res.arrayBuffer();
                state.importing = true;
                if (isOverlayOpen()) renderContent();
                let sheets;
                if (path.endsWith('.csv')) sheets = parseCsv(new TextDecoder('utf-8').decode(buffer));
                else sheets = await readXlsx(buffer);
                state.importing = false;
                applyParsedSheets(sheets, path, true);
                return;
            } catch (e) {
                console.warn('Inflex Study Tools: could not read sample ' + path, e);
            }
        }
        state.importing = false;
        toast('Sample file is missing from the extension.', 'error');
        if (isOverlayOpen()) renderContent();
    }

    function scanPortalTimetable() {
        const tables = Array.from(document.querySelectorAll('table'));
        let best = [];
        for (const table of tables) {
            const rowNodes = Array.from(table.querySelectorAll('tr'));
            const rows = rowNodes.map(row => Array.from(row.querySelectorAll('th, td')).map(cell => cell.textContent.replace(/\s+/g, ' ').trim()));
            if (rows.length < 2) continue;
            const detected = detectHeader(rows);
            if (detected.score >= 4) {
                const entries = buildEntriesFromRows(rows, detected.headerIndex, detected.mapping);
                if (entries.length > best.length) best = entries;
                continue;
            }
            // Day-across-columns grid: first row has two or more day names.
            const headerDays = rows[0].map(cell => parseDayList(cell));
            if (headerDays.filter(d => d.length).length >= 2) {
                const gridEntries = [];
                const days = headerDays.map(d => d[0] || null);
                for (let r = 1; r < rows.length; r++) {
                    const time = parseTimeRange(rows[r][0]);
                    if (!time) continue;
                    for (let c = 1; c < rows[r].length && c < days.length; c++) {
                        const day = days[c];
                        const text = rows[r][c];
                        if (!day || !text) continue;
                        const parts = text.split(/\n| {2,}/).map(p => p.trim()).filter(Boolean);
                        const codeMatch = text.match(/\b([A-Z]{2,4})\s?-?\s?(\d{3,4})\b/i);
                        gridEntries.push({
                            day,
                            startMin: time.startMin, endMin: time.endMin, start: time.start, end: time.end,
                            code: codeMatch ? (codeMatch[1] + codeMatch[2]).toUpperCase() : (parts[0] || 'Class'),
                            course: parts[0] || text,
                            room: parts[1] || '',
                            rooms: splitRooms(parts[1] || ''),
                            section: '', teacher: ''
                        });
                    }
                }
                if (gridEntries.length > best.length) best = gridEntries;
            }
        }
        return best;
    }

    function useScannedTimetable() {
        const entries = scanPortalTimetable();
        if (!entries.length) {
            toast('No timetable table found on this page. Open the timetable page or import a file.', 'error');
            return;
        }
        state.timetable = {
            fileName: 'From this portal page',
            sheets: null,
            entries,
            model: buildModel(entries)
        };
        state.showMapping = false;
        saveTimetable();
        state.tab = 'timetable';
        renderContent();
        toast(`Found ${entries.length} classes on this page.`, 'success');
    }

    // ── Export & share (PNG / calendar / text) ───────────────────────────────
    function exportBar(prefix, opts) {
        const b = (action, label, ico, primary) => `<button type="button" class="ff-st-btn ff-st-btn-sm${primary ? ' ff-st-btn-primary' : ''}" data-action="${prefix}-${action}">${ico ? icon(ico) + ' ' : ''}${label}</button>`;
        return `<div class="ff-st-export" role="group" aria-label="Export">
            ${b('png', 'Image', 'download')}
            ${opts.pdf ? b('pdf', 'PDF', 'download') : ''}
            ${opts.ics ? b('ics', 'Calendar', 'calendar') : ''}
            ${opts.csv ? b('csv', 'CSV', 'download') : ''}
            ${b('copy', 'Copy text', 'copy')}
            ${b('share', 'Share', 'share', true)}
        </div>`;
    }

    function freeRowsForDay(model, day) {
        const rows = model.slots.map(s => ({ key: s.key, start: s.start, end: s.end, free: roomAvailability(model, day, s).free.slice().sort(naturalCompare) }));
        const busyAny = new Set();
        model.entries.forEach(e => { if (e.day === day) (e.rooms || [e.room]).forEach(r => r && busyAny.add(r)); });
        rows.allDay = model.rooms.filter(r => !busyAny.has(r)).sort(naturalCompare);
        return rows;
    }

    function currentExamList() {
        const ex = state.exams;
        if (!ex) return [];
        const mine = myCourseCodes();
        return state.examsShowAll || !mine.size ? ex.exams : ex.exams.filter(e => mine.has(e.code));
    }

    async function runExport(kind, what) {
        const S = window.ffShare;
        if (!S) { toast('Export did not load. Refresh the page and try again.', 'error'); return; }
        try {
            if (kind === 'tt') {
                const t = state.timetable;
                if (!t || !t.model || !t.model.entries.length) { toast('Import a timetable first.', 'error'); return; }
                const title = 'Weekly timetable';
                const subtitle = [t.fast && t.fast.selected && t.fast.selected.length ? t.fast.selected.join(', ') : '', `${t.model.entries.length} classes`].filter(Boolean).join(' · ');
                if (what === 'pdf') return exportTimetablePdf();
                if (what === 'csv') return exportTimetableCsv();
                if (what === 'ics') { S.download(new Blob([S.timetableIcs(t.model.entries, 16)], { type: 'text/calendar' }), 'timetable.ics'); toast('Calendar file downloaded. Open it to add 16 weeks of classes.', 'success'); return; }
                const text = S.timetableText(t.model, title);
                if (what === 'copy') { toast((await S.copyText(text)) ? 'Timetable copied as text.' : 'Could not copy.', 'success'); return; }
                const blob = await S.timetablePng(t.model, { title, subtitle });
                if (what === 'png') { S.download(blob, 'timetable.png'); toast('Image downloaded.', 'success'); return; }
                return reportShare(await S.share(blob, 'timetable.png', text, title));
            }
            if (kind === 'ex') {
                const list = currentExamList();
                if (!list.length) { toast('No exams to export.', 'error'); return; }
                const kindName = (state.exams && state.exams.kind) || 'Exam';
                const title = `${kindName} schedule`;
                const subtitle = `${list.length} papers · ${state.examsShowAll ? 'whole sheet' : 'my courses'}`;
                if (what === 'ics') { S.download(new Blob([S.examsIcs(list)], { type: 'text/calendar' }), S.slug(title) + '.ics'); toast('Calendar file downloaded.', 'success'); return; }
                if (what === 'csv') {
                    const q = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
                    const lines = [['Date', 'Day', 'Start', 'End', 'Code', 'Course'].map(q).join(',')].concat(list.map(e => [e.iso || e.date, e.day, e.start, e.end, e.code, e.name].map(q).join(',')));
                    downloadText(lines.join('\n'), S.slug(title) + '.csv'); toast('CSV downloaded.', 'success'); return;
                }
                const text = S.examsText(list, title);
                if (what === 'copy') { toast((await S.copyText(text)) ? 'Exam schedule copied as text.' : 'Could not copy.', 'success'); return; }
                const blob = await S.examsPng(list, { title, subtitle });
                if (what === 'png') { S.download(blob, S.slug(title) + '.png'); toast('Image downloaded.', 'success'); return; }
                return reportShare(await S.share(blob, S.slug(title) + '.png', text, title));
            }
            if (kind === 'fr') {
                const t = state.timetable;
                const model = t && (t.roomModel || t.model);
                if (!model) { toast('Import a timetable first.', 'error'); return; }
                const rows = freeRowsForDay(model, state.freeDay);
                const dayLabel = DAYS.find(d => d.key === state.freeDay)?.label || state.freeDay;
                const title = `Free rooms · ${dayLabel}`;
                const subtitle = `${model.rooms.length} rooms in the sheet · ${rows.allDay.length} empty all day`;
                const text = S.freeRoomsText(rows, title);
                if (what === 'copy') { toast((await S.copyText(text)) ? 'Free rooms copied as text.' : 'Could not copy.', 'success'); return; }
                const blob = await S.freeRoomsPng(rows, { title, subtitle });
                if (what === 'png') { S.download(blob, S.slug(title) + '.png'); toast('Image downloaded.', 'success'); return; }
                return reportShare(await S.share(blob, S.slug(title) + '.png', text, title));
            }
        } catch (err) {
            console.error('Inflex export:', err);
            toast('Could not export. Try again.', 'error');
        }
    }
    function reportShare(result) {
        if (result === 'shared') toast('Shared.', 'success');
        else if (result === 'copied') toast('Image copied. Paste it into WhatsApp, Discord or anywhere.', 'success');
        else if (result === 'downloaded') toast('Sharing is not available here, so the image was downloaded and the text copied.', 'success');
    }

    function exportTimetablePdf() {
        const t = state.timetable;
        if (!t || !t.model || !t.model.entries.length) {
            toast('Import a timetable first.', 'error');
            return;
        }
        if (typeof window.ffGenerateTimetablePdf !== 'function') {
            toast('PDF generator did not load. Refresh the page and try again.', 'error');
            return;
        }
        try {
            const out = window.ffGenerateTimetablePdf({
                title: 'Weekly Timetable',
                subtitle: `${t.fileName || 'Inflex timetable'}${t.model.entries.length ? ` • ${t.model.entries.length} classes` : ''}`,
                days: t.model.days,
                slots: t.model.slots,
                entries: t.model.entries
            });
            if (!out || !out.success || !out.dataUri) throw new Error((out && out.error) || 'PDF build failed');
            downloadDataUri(out.dataUri, out.filename || 'timetable');
            toast('PDF downloaded.', 'success');
        } catch (e) {
            console.error('Inflex Study Tools PDF:', e);
            toast('Could not build the PDF. Try again.', 'error');
        }
    }

    function exportTimetableCsv() {
        const t = state.timetable;
        if (!t || !t.model || !t.model.entries.length) {
            toast('Import a timetable first.', 'error');
            return;
        }
        const quote = value => `"${String(value == null ? '' : value).replace(/"/g, '""')}"`;
        const lines = [['Day', 'Start', 'End', 'Code', 'Course', 'Room', 'Section', 'Teacher'].map(quote).join(',')];
        t.model.entries.forEach(e => {
            lines.push([e.day, e.start, e.end, e.code, e.course, e.room, e.section, e.teacher].map(quote).join(','));
        });
        downloadText(lines.join('\n'), 'timetable.csv');
        toast('CSV downloaded.', 'success');
    }

    // ── Events ───────────────────────────────────────────────────────────────
    function onOverlayClick(event) {
        const tabBtn = event.target.closest('[data-st-tab]');
        if (tabBtn) {
            switchTab(tabBtn.dataset.stTab);
            return;
        }
        const actionEl = event.target.closest('[data-action]');
        if (!actionEl) return;
        const action = actionEl.dataset.action;

        switch (action) {
            case 'close-tools':
                closeStudyTools();
                break;
            case 'filter-deadlines':
                state.deadlineFilter = actionEl.dataset.filter || 'all';
                renderContent();
                break;
            case 'toggle-add':
                state.addOpen = !state.addOpen;
                renderContent();
                if (state.addOpen) setTimeout(() => document.querySelector('#ff-st-content input[name="title"]')?.focus(), 30);
                break;
            case 'scan-deadlines':
                scanDeadlines(true);
                break;
            case 'refresh-marks':
                refreshMarksSnapshots().then(() => {
                    toast(state.marks.length ? 'Marks refreshed.' : 'No saved marks yet. Open the Marks page first.', state.marks.length ? 'success' : 'info');
                });
                break;
            case 'scan-timetable':
                useScannedTimetable();
                break;
            case 'delete-deadline': {
                const id = actionEl.dataset.id;
                state.deadlines = state.deadlines.filter(d => d.id !== id);
                saveDeadlines();
                renderContent();
                toast('Deadline removed.', 'success');
                break;
            }
            case 'pick-file':
                document.getElementById('ff-st-file')?.click();
                break;
            case 'load-sample':
                loadSample();
                break;
            case 'timetable-pdf':
                exportTimetablePdf();
                break;
            case 'timetable-csv':
                exportTimetableCsv();
                break;
            case 'fast-remove-section': {
                const t = state.timetable;
                if (t && t.fast) {
                    t.fast.selected = t.fast.selected.filter(x => x !== actionEl.dataset.section);
                    applyFastSelection(false);
                }
                break;
            }
            case 'pick-exam-file':
                document.getElementById('ff-st-exam-file')?.click();
                break;
            case 'clear-exams':
                state.exams = null;
                storageSet({ [STORE.exams]: null });
                renderContent();
                break;
            case 'toggle-exams-all':
                state.examsShowAll = !state.examsShowAll;
                renderContent();
                break;
            case 'clear-timetable':
                state.timetable = null;
                storageSet({ [STORE.timetable]: null });
                renderContent();
                toast('Timetable cleared.', 'success');
                break;
            case 'go-timetable':
                state.tab = 'timetable';
                renderContent();
                break;
            case 'room-now': {
                const model = state.timetable && (state.timetable.roomModel || state.timetable.model);
                const now = currentSlot(model);
                if (now) {
                    state.freeDay = now.day;
                    state.freeSlotKey = now.slot.key;
                    renderContent();
                } else {
                    toast('No classes are scheduled today. Pick another day.', 'info');
                }
                break;
            }
            case 'tt-png': case 'tt-pdf': case 'tt-ics': case 'tt-csv': case 'tt-copy': case 'tt-share':
            case 'ex-png': case 'ex-ics': case 'ex-csv': case 'ex-copy': case 'ex-share':
            case 'fr-png': case 'fr-copy': case 'fr-share': {
                const [kind, what] = action.split('-');
                runExport(kind, what);
                break;
            }
            case 'room-pick':
                if (actionEl.dataset.slot) { state.freeSlotKey = actionEl.dataset.slot; renderContent(); }
                break;
            case 'toggle-matrix':
                state.showMatrix = !state.showMatrix;
                renderContent();
                break;
            case 'open-marks':
                closeStudyTools();
                window.location.href = '/Student/Marks';
                break;
            default:
                break;
        }
    }

    function onOverlayChange(event) {
        const examInput = event.target.closest('#ff-st-exam-file');
        if (examInput) {
            const f = examInput.files && examInput.files[0];
            if (f) handleExamFile(f);
            return;
        }
        const fileInput = event.target.closest('#ff-st-file');
        if (fileInput) {
            const file = fileInput.files && fileInput.files[0];
            if (file) handleFile(file);
            return;
        }
        const el = event.target.closest('[data-action]');
        if (!el) return;
        const action = el.dataset.action;

        if (action === 'target-grade') {
            state.targets[el.dataset.key] = el.value;
            storageSet({ [STORE.targets]: state.targets });
            renderContent();
            return;
        }
        if (action === 'semester-select') {
            state.marksIndex = Number(el.value) || 0;
            renderContent();
            return;
        }
        if (action === 'fast-add-section') {
            const t = state.timetable;
            const sec = el.value;
            if (t && t.fast && sec && !t.fast.selected.includes(sec)) {
                t.fast.selected = t.fast.selected.concat(sec);
                applyFastSelection(true);
            }
            return;
        }
        if (action === 'timetable-sheet') {
            const t = state.timetable;
            if (!t || !t.sheets) return;
            t.sheetIndex = Number(el.value) || 0;
            const detected = detectHeader(t.sheets[t.sheetIndex].rows);
            t.headerIndex = detected.headerIndex;
            t.mapping = detected.mapping;
            rebuildTimetable(true);
            return;
        }
        if (action === 'timetable-map') {
            const t = state.timetable;
            if (!t) return;
            const field = el.dataset.field;
            const idx = Number(el.value);
            if (idx < 0) delete t.mapping[field];
            else t.mapping[field] = idx;
            rebuildTimetable(false);
            return;
        }
        if (action === 'room-day') {
            state.freeDay = el.value;
            renderContent();
            return;
        }
        if (action === 'room-slot') {
            state.freeSlotKey = el.value;
            renderContent();
            return;
        }
    }

    function onOverlaySubmit(event) {
        const form = event.target.closest('form[data-form="deadline"]');
        if (!form) return;
        event.preventDefault();
        const data = new FormData(form);
        const date = String(data.get('date') || '');
        if (addManualDeadline(data.get('title'), date, data.get('source'))) {
            state.addOpen = false;
            scanDeadlines(false);
            renderContent();
            toast('Deadline saved.', 'success');
        }
    }

    function onDragOver(event) {
        const zone = event.target.closest('.ff-st-import');
        if (!zone) return;
        event.preventDefault();
        zone.classList.add('is-dragover');
    }

    function onDragLeave(event) {
        const zone = event.target.closest('.ff-st-import');
        if (zone) zone.classList.remove('is-dragover');
    }

    function onDrop(event) {
        const zone = event.target.closest('.ff-st-import');
        if (!zone) return;
        event.preventDefault();
        zone.classList.remove('is-dragover');
        const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
        if (file) handleFile(file);
    }

    function onOverlayKeydown(event) {
        if (event.key === 'Escape') {
            event.preventDefault();
            closeStudyTools();
            return;
        }
        if (event.key !== 'Tab') return;
        const overlay = event.currentTarget;
        const focusable = Array.from(overlay.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
            .filter(el => !el.disabled && el.offsetParent !== null);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    }

    // ── Storage load ─────────────────────────────────────────────────────────
    let storageReady = null;

    function ensureStateLoaded() {
        if (!storageReady) storageReady = loadStateFromStorage();
        return storageReady;
    }

    async function loadStateFromStorage() {
        const res = await storageGet([STORE.deadlines, STORE.timetable, STORE.marks, STORE.targets, STORE.exams]);
        if (res[STORE.exams] && Array.isArray(res[STORE.exams].exams)) state.exams = res[STORE.exams];
        state.deadlines = Array.isArray(res[STORE.deadlines]) ? res[STORE.deadlines] : [];
        state.targets = (res[STORE.targets] && typeof res[STORE.targets] === 'object') ? res[STORE.targets] : {};
        state.marks = snapshotList(res[STORE.marks]);
        if (state.marksIndex >= state.marks.length) state.marksIndex = 0;

        const savedTimetable = res[STORE.timetable];
        if (savedTimetable && savedTimetable.fast && Array.isArray(savedTimetable.fast.entries) && window.ffFastTimetable) {
            if (!state.timetable || !state.timetable.fast) {
                state.timetable = { fileName: savedTimetable.fileName || 'Saved timetable', sheets: null, fast: savedTimetable.fast, entries: [], model: null, roomModel: null };
                const api = window.ffFastTimetable;
                const mine = api.entriesForSections(savedTimetable.fast.entries, savedTimetable.fast.selected).map(fastToEntry);
                state.timetable.entries = mine;
                state.timetable.model = mine.length ? buildModel(mine) : null;
                const roomModel = buildModel(savedTimetable.fast.entries.map(fastToEntry));
                if (Array.isArray(savedTimetable.fast.periods) && savedTimetable.fast.periods.length) roomModel.slots = savedTimetable.fast.periods.slice();
                state.timetable.roomModel = roomModel;
            }
        } else if (savedTimetable && Array.isArray(savedTimetable.entries) && savedTimetable.entries.length) {
            if (!state.timetable || !state.timetable.sheets) {
                state.timetable = {
                    fileName: savedTimetable.fileName || 'Saved timetable',
                    sheets: null,
                    entries: savedTimetable.entries,
                    model: buildModel(savedTimetable.entries)
                };
            }
        }
    }

    // ── Sidebar entry ────────────────────────────────────────────────────────
    let sidebarTimer = null;

    function injectSidebarEntry() {
        if (!isUiEnabled() || isChallengeOrLogin()) {
            document.getElementById('ff-st-nav-entry')?.remove();
            return;
        }
        const nav = document.querySelector('#m_aside_left .m-menu__nav');
        if (!nav) return;
        if (document.getElementById('ff-st-nav-entry')) return;
        const section = document.createElement('div');
        section.id = 'ff-st-nav-entry';
        section.className = 'ff-nav-section ff-st-nav-section';
        section.innerHTML = `
            <div class="ff-nav-section-label ff-nav-static"><span class="ff-nav-idx">${String(nav.querySelectorAll(':scope > .ff-nav-section:not(#ff-st-nav-entry)').length + 1).padStart(2, '0')}</span><span class="ff-nav-name">Tools</span></div>
            <button type="button" class="ff-st-nav-btn">
                <span class="ff-st-nav-icon">${icon('spark')}</span>
                <span class="ff-st-nav-label">Study Tools</span>
                <span class="ff-st-nav-kbd">Alt T</span>
            </button>
        `;
        section.querySelector('.ff-st-nav-btn').addEventListener('click', () => openStudyTools(state.tab || 'deadlines'));
        nav.appendChild(section);
    }

    function watchSidebar() {
        const target = document.querySelector('#m_aside_left') || document.body;
        if (!target) return;
        const observer = new MutationObserver(() => {
            clearTimeout(sidebarTimer);
            sidebarTimer = setTimeout(injectSidebarEntry, 180);
        });
        observer.observe(target, { childList: true, subtree: true });
        injectSidebarEntry();
    }

    // ── Boot ─────────────────────────────────────────────────────────────────
    let lastHref = location.href;
    let bootTimer = null;

    function schedulePageScan() {
        clearTimeout(bootTimer);
        bootTimer = setTimeout(() => {
            if (!isUiEnabled() || isChallengeOrLogin()) return;
            scanDeadlines(false);
            injectSidebarEntry();
            // Angular can render a little later on slow pages. Scan once more, silently.
            setTimeout(() => {
                if (isUiEnabled() && !isChallengeOrLogin()) scanDeadlines(false);
            }, 2800);
        }, 1400);
    }

    function boot() {
        if (isChallengeOrLogin()) return;
        injectSidebarEntry();
        watchSidebar();
        ensureStateLoaded().then(() => schedulePageScan());

        // Angular SPA routes do not always fire popstate; watch the URL.
        setInterval(() => {
            if (location.href === lastHref) return;
            lastHref = location.href;
            if (location.hash.toLowerCase().includes('study-tools') || location.hash.toLowerCase().includes('inflex-tools')) {
                openStudyTools('deadlines');
            }
            schedulePageScan();
        }, 1200);

        window.addEventListener('hashchange', () => {
            if (location.hash.toLowerCase().includes('study-tools') || location.hash.toLowerCase().includes('inflex-tools')) {
                openStudyTools('deadlines');
            }
        });

        if (location.hash.toLowerCase().includes('study-tools') || location.hash.toLowerCase().includes('inflex-tools')) {
            setTimeout(() => openStudyTools('deadlines'), 800);
        }

        document.addEventListener('keydown', event => {
            if (event.altKey && !event.ctrlKey && !event.metaKey && (event.key === 't' || event.key === 'T')) {
                event.preventDefault();
                if (isOverlayOpen()) closeStudyTools();
                else openStudyTools(state.tab || 'deadlines');
            }
        });

        // Refresh marks while the planner is open and the Marks page re-renders.
        window.addEventListener('ff-marks-updated', () => {
            if (isOverlayOpen()) refreshMarksSnapshots();
        });
    }

    window.ffStudyToolsCaptureMarks = captureMarks;
    window.ffOpenStudyTools = openStudyTools;
    window.ffCloseStudyTools = closeStudyTools;
    window.ffScanPortalDeadlines = () => scanDeadlines(true);

    // Pure helpers (useful for tests and future integrations)
    window.ffStudyTools = {
        parseTimeRange,
        parseDayList,
        buildEntriesFromRows,
        buildModel,
        roomAvailability,
        gradeNeed,
        pctToGrade,
        parseDateFromText,
        parseCsv,
        readXlsx,
        detectHeader
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
