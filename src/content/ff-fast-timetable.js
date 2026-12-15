// ff-fast-timetable.js — Reads the official FAST timetable workbook.
// Ported from FlexPro (lib/core/timetable_parser.dart): the room × period grid
// ("Combined TT"), course-list sheets, section-token expansion and title
// abbreviation matching. One improvement over the app: merged cells give the
// exact class length (each grid column is 10 minutes), so a lab merged across
// two periods is 08:30–11:30 instead of just the first period.
(function (root) {
    'use strict';

    const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const DAY_MAP = {
        mon: 'Mon', monday: 'Mon', tue: 'Tue', tues: 'Tue', tuesday: 'Tue', wed: 'Wed', wednesday: 'Wed',
        thu: 'Thu', thur: 'Thu', thurs: 'Thu', thursday: 'Thu', fri: 'Fri', friday: 'Fri',
        sat: 'Sat', saturday: 'Sat', sun: 'Sun', sunday: 'Sun'
    };

    // ── Section tokens ──────────────────────────────────────────────────────
    const FULL_SECTION = /^([A-Za-z]+)-(\d+[A-Za-z]\d*)$/;
    const PARTIAL_SECTION = /^(\d+[A-Za-z]\d*)$/;

    function normalizeSectionCode(s) {
        return String(s || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    }

    function expandSectionTokens(raw) {
        const tokens = String(raw || '').split(/[/,&]/).map(t => t.trim()).filter(Boolean);
        const out = [];
        let lastPrefix = null;
        tokens.forEach(token => {
            const full = token.match(FULL_SECTION);
            if (full) { lastPrefix = full[1] + '-'; out.push(token); return; }
            const partial = token.match(PARTIAL_SECTION);
            if (partial && lastPrefix) out.push(lastPrefix + partial[1]);
            else out.push(token);
        });
        return out;
    }

    function sectionMatches(field, target) {
        const t = normalizeSectionCode(target);
        if (!t) return false;
        return expandSectionTokens(field).some(tok => normalizeSectionCode(tok) === t);
    }

    // ── Title abbreviation matching ─────────────────────────────────────────
    const QUALIFIERS = {
        APPLIED: ['APPLIED'],
        ADV: ['ADVANCED', 'ADV'],
        ADVANCED: ['ADVANCED', 'ADV'],
        INTRO: ['INTRODUCTION', 'INTRO', 'INTRO TO', 'INTRODUCTION TO'],
        LAB: ['LAB', 'LABORATORY']
    };
    const WORD_SYNONYMS = { PRO: ['PROGRAMMING', 'ENGINEERING', 'PRO'] };

    function tokenize(s) {
        return String(s || '').toUpperCase().replace(/-/g, ' ').split(/\s+/).map(t => t.trim()).filter(Boolean);
    }
    function splitQualifiers(tokens) {
        const core = [];
        const found = new Set();
        let i = 0;
        while (i < tokens.length) {
            const t = tokens[i];
            if (i + 1 < tokens.length && (t + ' ' + tokens[i + 1] === 'INTRO TO' || t + ' ' + tokens[i + 1] === 'INTRODUCTION TO')) {
                found.add('INTRO'); i += 2; continue;
            }
            let matched = false;
            for (const key of Object.keys(QUALIFIERS)) {
                if (QUALIFIERS[key].includes(t)) { found.add(key === 'ADVANCED' ? 'ADV' : key); matched = true; break; }
            }
            if (!matched) core.push(t);
            i++;
        }
        return [core, found];
    }
    function wordsEquivalent(a, b) {
        if (a === b) return true;
        return Object.keys(WORD_SYNONYMS).some(k => {
            const all = [k].concat(WORD_SYNONYMS[k]);
            return all.includes(a) && all.includes(b);
        });
    }
    function abbrMatchesTitle(abbreviation, title) {
        const [aCore, aQ] = splitQualifiers(tokenize(abbreviation));
        const [fCore, fQ] = splitQualifiers(tokenize(title));
        if (aQ.size !== fQ.size || ![...fQ].every(q => aQ.has(q))) return false;
        if (!aCore.length || !fCore.length) return false;
        if (aCore.length === fCore.length) return aCore.every((w, i) => wordsEquivalent(w, fCore[i]));
        const joined = aCore.join('');
        return joined.length > 1 && joined === fCore.map(t => t[0] || '').join('');
    }

    // ── Time helpers ────────────────────────────────────────────────────────
    const PERIOD_RE = /^\s*(\d{1,2}):(\d{2})\s*[-–—to]+\s*(\d{1,2}):(\d{2})\s*$/i;
    const toMin = (h, m) => Number(h) * 60 + Number(m);
    const fmt = (min) => String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');

    /** Period header columns: { col: { startMin, endMin } } from the first rows that hold "08:30-10:00" labels. */
    function detectPeriodColumns(rows) {
        const limit = Math.min(rows.length, 8);
        for (let r = 0; r < limit; r++) {
            const row = rows[r] || [];
            const found = {};
            row.forEach((v, c) => {
                const m = String(v || '').match(PERIOD_RE);
                if (m) found[c] = { startMin: toMin(m[1], m[2]), endMin: toMin(m[3], m[4]) };
            });
            if (Object.keys(found).length >= 2) return found;
        }
        return {};
    }

    function mergeIndex(merges) {
        const map = new Map();
        (merges || []).forEach(m => map.set(m.r0 + ':' + m.c0, m));
        return map;
    }

    /**
     * Parse the room × period grid. rows: string[][], merges: [{r0,c0,r1,c1}] (0-based, inclusive).
     * Returns entries: { day, startMin, endMin, start, end, abbr, section, teacher, room }.
     */
    function parseRoomGrid(rows, merges) {
        const periods = detectPeriodColumns(rows);
        const starts = Object.keys(periods).map(Number).sort((a, b) => a - b);
        if (!starts.length) return { entries: [], periods: [] };
        const firstCol = starts[0];
        // minutes per grid column, from the first period's width
        const width = starts.length > 1 ? starts[1] - starts[0] : 9;
        const p0 = periods[starts[0]];
        const minPerCol = Math.max(1, Math.round((p0.endMin - p0.startMin) / width));
        const colToMin = (c) => {
            let base = starts[0];
            for (const s of starts) { if (c >= s) base = s; else break; }
            return periods[base].startMin + (c - base) * minPerCol;
        };
        const periodFor = (c) => {
            let base = null;
            for (const s of starts) { if (c >= s) base = s; else break; }
            return base === null ? null : periods[base];
        };
        const merged = mergeIndex(merges);

        let startRow = 0;
        for (let r = 0; r < Math.min(rows.length, 15); r++) {
            if (DAY_NAMES.includes(String((rows[r] || [])[0] || '').trim())) { startRow = r; break; }
        }
        const entries = [];
        let day = null;
        let room = null;
        for (let r = startRow; r < rows.length; r++) {
            const row = rows[r] || [];
            const c0 = String(row[0] || '').trim();
            const c1 = String(row[1] || '').trim();
            if (c0 === '//' || c0 === '／／') continue;
            if (DAY_NAMES.includes(c0)) { day = c0; if (c1) room = c1; }
            else if (!c0 && c1) room = c1;
            else if (c0 && !c1) room = c0;
            if (!day) continue;
            for (let c = firstCol; c < row.length; c++) {
                const val = String(row[c] || '').trim();
                if (!val || val.indexOf('(') < 0 || val.indexOf(')') < 0) continue;
                const sec = val.match(/\(([^)]+)\)/);
                if (!sec) continue;
                const abbr = ((val.match(/^(.+?)\s*\(/) || [])[1] || '').trim();
                const teacher = ((val.match(/\):\s*(.*)$/) || [])[1] || '').trim();
                const period = periodFor(c);
                if (!period) continue;
                let startMin;
                let endMin;
                const m = merged.get(r + ':' + c);
                if (m) {
                    startMin = colToMin(c);
                    endMin = colToMin(m.c1) + minPerCol;
                } else {
                    startMin = period.startMin;
                    endMin = period.endMin;
                }
                entries.push({
                    day, startMin, endMin, start: fmt(startMin), end: fmt(endMin),
                    abbr, section: sec[1].trim(), teacher, room: room || ''
                });
            }
        }
        const seen = new Set();
        const deduped = entries.filter(e => {
            const k = [e.day, e.startMin, e.endMin, e.room, e.abbr.toUpperCase(), e.section.toUpperCase(), e.teacher.toUpperCase()].join('|');
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
        });
        const periodList = starts.map(s => ({ startMin: periods[s].startMin, endMin: periods[s].endMin, start: fmt(periods[s].startMin), end: fmt(periods[s].endMin), key: periods[s].startMin + '-' + periods[s].endMin }));
        return { entries: deduped, periods: periodList };
    }

    /** Course-list sheets ("Code | Course Title | Section | ... | Course Short Title"). */
    function parseCourseLists(sheets) {
        const courses = [];
        (sheets || []).forEach(sheet => {
            const rows = sheet.rows || [];
            let header = -1;
            let col = null;
            for (let r = 0; r < Math.min(rows.length, 10); r++) {
                const cells = (rows[r] || []).map(v => String(v || '').trim().toLowerCase());
                const iCode = cells.indexOf('code');
                const iTitle = cells.findIndex(v => v === 'course title' || v === 'course name');
                const iSec = cells.indexOf('section');
                if (iCode >= 0 && iTitle >= 0 && iSec >= 0) {
                    header = r;
                    col = {
                        code: iCode, title: iTitle, section: iSec,
                        teacher: cells.findIndex(v => v.startsWith('instructor name') || v === 'instructor'),
                        credits: cells.findIndex(v => v.startsWith('credit')),
                        short: cells.findIndex(v => v.startsWith('course short'))
                    };
                    break;
                }
            }
            if (header < 0) return;
            for (let r = header + 1; r < rows.length; r++) {
                const row = rows[r] || [];
                const code = String(row[col.code] || '').trim().toUpperCase();
                if (!/^[A-Z]{2,4}\d{3,4}$/.test(code)) continue;
                courses.push({
                    code,
                    title: String(row[col.title] || '').trim(),
                    section: String(row[col.section] || '').trim(),
                    teacher: col.teacher >= 0 ? String(row[col.teacher] || '').trim() : '',
                    credits: col.credits >= 0 ? Number(row[col.credits]) || null : null,
                    short: col.short >= 0 ? String(row[col.short] || '').trim() : ''
                });
            }
        });
        return courses;
    }

    function findCourse(courses, abbr, section) {
        const normAbbr = String(abbr || '').toUpperCase().replace(/\s+/g, ' ').trim();
        const secTokens = expandSectionTokens(section);
        const inSection = courses.filter(c => secTokens.some(t => sectionMatches(c.section, t)));
        const pool = inSection.length ? inSection : courses;
        return pool.find(c => c.short && c.short.toUpperCase().replace(/\s+/g, ' ').trim() === normAbbr)
            || pool.find(c => abbrMatchesTitle(abbr, c.title))
            || null;
    }

    /**
     * sheets: [{ name, rows, merges }]. Returns null when this is not a FAST workbook.
     */
    function parseFastWorkbook(sheets) {
        if (!Array.isArray(sheets) || !sheets.length) return null;
        const gridSheet = sheets.find(s => /^combined tt$/i.test(String(s.name || '').trim()))
            || sheets.find(s => /^fsc tt/i.test(String(s.name || '').trim()))
            || sheets.find(s => Object.keys(detectPeriodColumns(s.rows || [])).length >= 3 && (s.rows || []).some(r => DAY_NAMES.includes(String((r || [])[0] || '').trim())));
        if (!gridSheet) return null;
        const grid = parseRoomGrid(gridSheet.rows || [], gridSheet.merges || []);
        if (!grid.entries.length) return null;
        const courses = parseCourseLists(sheets.filter(s => s !== gridSheet));
        const sections = new Set();
        grid.entries.forEach(e => {
            const course = findCourse(courses, e.abbr, e.section);
            e.code = course ? course.code : e.abbr;
            e.course = course ? course.title : e.abbr;
            e.sections = expandSectionTokens(e.section).map(t => t.toUpperCase());
            e.sections.forEach(t => { if (/^[A-Z]{2,5}-\d[A-Z0-9]*$/.test(t)) sections.add(t); });
        });
        return {
            sheetName: gridSheet.name,
            entries: grid.entries,
            periods: grid.periods,
            courses,
            sections: Array.from(sections).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        };
    }

    function entriesForSections(entries, selected) {
        const targets = (selected || []).map(normalizeSectionCode).filter(Boolean);
        if (!targets.length) return [];
        return (entries || []).filter(e => expandSectionTokens(e.section).some(t => targets.includes(normalizeSectionCode(t))));
    }

    // ── Exam date sheets (port of parseExamXlsx) ───────────────────────────
    const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
    function dateToIso(raw) {
        const t = String(raw || '').trim();
        let m = t.match(/^(\d{1,2})[-\s/]([A-Za-z]{3,})[-\s/,]*(\d{2,4})$/);
        if (m && MONTHS[m[2].slice(0, 3).toLowerCase()]) {
            const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
            return `${y}-${String(MONTHS[m[2].slice(0, 3).toLowerCase()]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
        }
        m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (m) return `${m[1]}-${m[2]}-${m[3]}`;
        if (/^\d{5}(\.0+)?$/.test(t)) { // Excel serial date
            const d = new Date(Date.UTC(1899, 11, 30) + Number(t) * 86400000);
            return d.toISOString().slice(0, 10);
        }
        return '';
    }
    function examKind(text) {
        const u = String(text || '').toUpperCase();
        if (u.includes('FINAL')) return 'Final';
        if (/MID[-\s]?(2|II)\b|MIDTERM[-\s]?(2|II)\b/.test(u)) return 'Mid 2';
        if (/MID/.test(u)) return 'Mid 1';
        return 'Exam';
    }
    /** sheets: [{name, rows}] → { kind, exams: [{ code, name, day, date, iso, start, end }] } or null. */
    function parseExamSheets(sheets, fileName) {
        if (!Array.isArray(sheets) || !sheets.length) return null;
        const pick = sheets.find(s => /complete|date|exam|mid|final/i.test(s.name || '') && (s.rows || []).length) || sheets.find(s => (s.rows || []).length);
        if (!pick) return null;
        const rows = pick.rows;
        const slotRe = /(\d{1,2})(?::(\d{2}))?\s*[-–]\s*(\d{1,2})(?::(\d{2}))?/;
        let headerIdx = -1, dayCol = 0, dateCol = 1;
        const slots = [];
        for (let r = 0; r < Math.min(12, rows.length) && headerIdx < 0; r++) {
            const row = rows[r] || [];
            row.forEach((v, c) => {
                const m = String(v || '').trim().match(slotRe);
                if (!m || !String(v).includes(':')) return;
                let sh = Number(m[1]), sm = Number(m[2] || 0), eh = Number(m[3]), em = Number(m[4] || 0);
                if (sh >= 1 && sh <= 6) sh += 12;
                if (eh >= 1 && eh <= 6) eh += 12;
                slots.push({ codeCol: c > 0 ? c - 1 : c, nameCol: c, start: fmt(sh * 60 + sm), end: fmt(eh * 60 + em), mins: Math.max(60, (eh * 60 + em) - (sh * 60 + sm)) });
            });
            if (slots.length) {
                headerIdx = r;
                row.forEach((v, c) => {
                    const u = String(v || '').trim().toUpperCase();
                    if (u.includes('DAY')) dayCol = c;
                    if (u.includes('DATE') && !u.includes('SHEET')) dateCol = c;
                });
            }
        }
        if (headerIdx < 0) return null;
        const context = [fileName || '', pick.name || ''].concat(rows.slice(0, 6).map(r => (r || []).join(' '))).join(' ');
        let kind = examKind(context);
        if (kind === 'Exam' && slots.some(s => s.mins >= 120)) kind = 'Final';
        const exams = [];
        let day = '', date = '';
        for (let r = headerIdx + 1; r < rows.length; r++) {
            const row = rows[r] || [];
            if (String(row[dayCol] || '').trim()) day = String(row[dayCol]).trim();
            if (String(row[dateCol] || '').trim()) date = String(row[dateCol]).trim();
            if (!day || !date) continue;
            slots.forEach(slot => {
                const code = String(row[slot.codeCol] || '').replace(/[\s-]/g, '').toUpperCase();
                if (code.length < 3 || code === 'CODE' || code.includes('DATE') || code.includes('DAY')) return;
                if (!/^[A-Z]{2,4}\d{3,4}$/.test(code)) return;
                exams.push({ code, name: String(row[slot.nameCol] || '').trim(), day, date, iso: dateToIso(date), start: slot.start, end: slot.end });
            });
        }
        if (!exams.length) return null;
        exams.sort((a, b) => (a.iso || '').localeCompare(b.iso || '') || a.start.localeCompare(b.start));
        return { kind, sheetName: pick.name, exams };
    }

    const api = {
        parseExamSheets, dateToIso,
        normalizeSectionCode, expandSectionTokens, sectionMatches, abbrMatchesTitle,
        detectPeriodColumns, parseRoomGrid, parseCourseLists, parseFastWorkbook, entriesForSections, findCourse,
        normalizeDay: (d) => DAY_MAP[String(d || '').trim().toLowerCase()] || String(d || '').trim()
    };
    root.ffFastTimetable = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
