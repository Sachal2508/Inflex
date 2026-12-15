// ff-attendance.js — Absent analytics overlay
// Appends a small bar above each attendance table. Never modifies original UI.

(function() {
    'use strict';
    let attTimer    = null;
    let attObserver = null;
    let _attThemeListener = null;
    let _attCreditListener = null;
    let _attSemOutsideClick = null;
    let _attSemEscapeHandler = null;
    let _attSemLoadingTimer = null;
    let _lastAttIsDark = null;
    let _processedTables = new WeakSet();
    let _activeTables = new Map();

    const TAB_LINK_SELECTOR = '.nav-tabs a, .nav-tabs .nav-link, .m-tabs-line a, .m-tabs-line .m-tabs__link, [role="tablist"] [role="tab"], [data-toggle="tab"], [data-bs-toggle="tab"]';

    function getSubjectTabLinks() {
        return Array.from(document.querySelectorAll(TAB_LINK_SELECTOR));
    }

    function isUiEnabled() {
        try { return localStorage.getItem('ff_ui_enabled') !== 'false'; }
        catch (e) { return true; }
    }

// ── Entry point called by ff-observer ─────────────────────────────────────
function runAttendance() {
    if (!isUiEnabled()) {
        tearDownAttendance();
        return;
    }
    if (attObserver) { attObserver.disconnect(); attObserver = null; }

    _lastAttIsDark = document.documentElement.classList.contains('ff-dark');
    enhanceSemesterDropdown();
    enhanceAttendanceTables();

    // Watch for inner-page tab switches (same URL, new table content)
    const area = document.querySelector('.m-content, #m-content, .m-wrapper') || document.body;
    attObserver = new MutationObserver(() => {
        clearTimeout(attTimer);
        attTimer = setTimeout(() => {
            if (!isUiEnabled()) {
                tearDownAttendance();
                return;
            }
            if (attObserver) attObserver.disconnect();
            enhanceSemesterDropdown();
            enhanceAttendanceTables();
            if (attObserver) attObserver.observe(area, { childList: true, subtree: true });
        }, 400);
    });
    attObserver.observe(area, { childList: true, subtree: true });

    // Re-render bars ONLY when Inflex dark/light theme actually flips
    if (!_attThemeListener) {
        _attThemeListener = (e) => {
            if (!isUiEnabled()) return;
            const nowDark = e && e.detail && typeof e.detail.isDark === 'boolean'
                ? e.detail.isDark
                : document.documentElement.classList.contains('ff-dark');
            if (nowDark === _lastAttIsDark) return;
            _lastAttIsDark = nowDark;

            document.querySelectorAll('.ff-att-bar, .ff-att-overview').forEach(el => el.remove());
            clearTabWarningDots();
            // Unhide any rows that were previously hidden by the "Show Absents Only" filter
            document.querySelectorAll('table tr[data-ff-att-hidden="1"]').forEach(row => {
                row.style.display = '';
                delete row.dataset.ffAttHidden;
            });
            _activeTables.forEach((_, tbl) => {
                tbl._ffAttFiltered = false;
                delete tbl._ffCourseHeading;
                delete tbl._ffAttSig;
            });
            // Clear processed cache so bars are rebuilt with new theme colours
            _processedTables = new WeakSet();
            _activeTables.clear();
            enhanceAttendanceTables();
        };
        window.addEventListener('ff-theme-changed', _attThemeListener);
    }

    // Re-evaluate bars & tab dots when credit-hour cache loads or ghost-sync finishes
    if (!_attCreditListener) {
        _attCreditListener = () => {
            if (!isUiEnabled()) return;
            if (attObserver) attObserver.disconnect();
            try {
                let tabLinks = null;
                _activeTables.forEach((meta, table) => {
                    if (!table.isConnected) {
                        _activeTables.delete(table);
                        return;
                    }
                    const latestCr = Math.max(1, detectCreditHours(table));
                    if (latestCr !== table._ffCreditHours) {
                        if (!tabLinks) tabLinks = getSubjectTabLinks();
                        buildBar(table, meta.presenceIdx, meta.durationIdx, tabLinks);
                    }
                });
            } finally {
                if (attObserver) attObserver.observe(area, { childList: true, subtree: true });
            }
        };
        window.addEventListener('ff-credit-cache-updated', _attCreditListener);
    }
}

// ── Find & process every attendance table on the visible page ─────────────
function getTableSignature(table) {
    const rows = getDataRows(table);
    return `${rows.length}|${rows.map(r => r.textContent.trim().length).join(',')}`;
}

function enhanceAttendanceTables() {
    const missingCodes = [];
    let cachedTabLinks = null;
    document.querySelectorAll('table').forEach(table => {
        if (_processedTables.has(table)) {
            const meta = _activeTables.get(table);
            if (meta) {
                const nextSig = getTableSignature(table);
                if (nextSig !== table._ffAttSig) {
                    if (!cachedTabLinks) cachedTabLinks = getSubjectTabLinks();
                    buildBar(table, meta.presenceIdx, meta.durationIdx, cachedTabLinks);
                }
            }
            return;
        }

        const hCells = Array.from(
            table.querySelectorAll('tr:first-child th, tr:first-child td')
        ).map(c => c.textContent.trim().toLowerCase());

        if (!hCells.some(h => h.includes('presence'))) {
            _processedTables.add(table); // not an attendance table, skip on future scans
            return;
        }

        if (!cachedTabLinks) {
            cachedTabLinks = getSubjectTabLinks();
        }

        const presenceIdx = hCells.findIndex(h => h.includes('presence'));
        const durationIdx = hCells.findIndex(h => h.includes('duration'));
        table.classList.add('ff-att-table');
        buildBar(table, presenceIdx, durationIdx, cachedTabLinks);
        _processedTables.add(table);
        _activeTables.set(table, { presenceIdx, durationIdx });

        const code = extractCourseCode(findCourseHeading(table));
        if (code && (!window.ffGetCreditHours || window.ffGetCreditHours(code) === null)) {
            missingCodes.push(code);
        }
    });

    if (missingCodes.length > 0 && typeof window.ffEnsureCreditHoursForCodes === 'function') {
        window.ffEnsureCreditHoursForCodes(missingCodes);
    }
    renderAttendanceOverview();
}

// ─ Universal English + Desi student warning message pools ─
const DESI_WARNS = {
    drop: [
        'Over the {maxAbsents}-off limit. Not a joke anymore, email your instructor today.',
        'Offs ka budget khatam: {absents} spent out of {maxAbsents}. Time for a polite chat with your teacher.',
        'The attendance meter has left the chat. Go see the course teacher, it can still be sorted.',
        'Limit crossed. Deep breath, then office hours. Early beats late.',
        'Budget overspent. Ab sirf ek hi raasta hai: instructor se baat karo.',
        'Past the line by a bit. Fixable, but only if you go talk to someone this week.'
    ],
    0: [
        'Zero offs left. From here on, this class is your second home.',
        'All {maxAbsents} offs used. Alarm lagao. Phir doosra alarm lagao.',
        'Tank empty. Chhatri le lo, raincoat le lo, bas class aa jao.',
        'No buffer left. Even a traffic jam is now a plot twist.',
        'Offs ka wallet khaali. The next bunk costs more than a canteen samosa.',
        'Exactly on the line. Treat every class like it is quiz day.'
    ],
    1: [
        'One off left. Save it for a real emergency, not a rainy-day nap.',
        '1 off in the bank. Handle with care, like the last slice of pizza.',
        'Last off standing. Guard it like the Wi-Fi password.',
        'Sirf 1 off bacha hai. Isay shaadi ke season ke liye sambhal ke rakho.',
        'One off left out of {maxAbsents}. Spend it wisely, or better yet, don\'t.'
    ],
    2: [
        '2 offs left. The buffer is getting thin, like hostel daal.',
        '{remaining} left out of {maxAbsents}. Fine for now, just don\'t get comfortable.',
        'Two offs in reserve. Canteen breaks after class, please.',
        'Abhi 2 offs hain. Neend se thori negotiation karo.'
    ],
    3: [
        '{absents} offs used, {remaining} to spare. Comfortable, not careless.',
        'Plenty of room: {remaining} left. Your future self says keep it that way.',
        '{remaining} in hand. Chill hai, bas lazy mat hona.',
        'Healthy buffer of {remaining}. Bank it for flu season.',
        'Offs used: {absents}. You are fine. Very fine. Suspiciously fine.'
    ]
};

const PERFECT_ATT_MSGS = [
    '100%. The register knows your name by heart.',
    'Perfect record. Even the projector misses more classes than you.',
    'Not a single off. The teacher probably thinks you live here.',
    'Full attendance. Your alarm clock deserves a raise.',
    'Zero offs, all {maxAbsents} still saved. Flex responsibly.',
    'Hundred percent haazri. Ammi would be proud.',
    'Every class, every time. Main character energy.',
    'Spotless. Proxy services in shambles.'
];

// Tier colors now handled via CSS classes (design system)
// No hardcoded colors - using tier-* classes that reference design tokens

/**
 * Computes warning tier, remaining offs, and appropriate tier class for a subject.
 */
function getAttendanceTier(absents, warnAt, maxAbsents, isDark, isPerfect = false) {
    const remaining = Math.round((maxAbsents - absents) * 10) / 10;
    let tierKey;
    if (isPerfect)           tierKey = 'perfect';
    else if (remaining < 0)  tierKey = 'drop';
    else if (remaining <= 0) tierKey = 0;
    else if (remaining <= 1) tierKey = 1;
    else if (remaining <= 2) tierKey = 2;
    else                     tierKey = 3;

    const danger = !isPerfect && absents >= warnAt;
    
    // Map tier to CSS class instead of hardcoded color
    let tierClass;
    if (isPerfect) {
        tierClass = 'tier-perfect';
    } else if (tierKey === 'drop' || tierKey === 0) {
        tierClass = 'tier-danger';
    } else if (tierKey === 1 || tierKey === 2) {
        tierClass = 'tier-warn';
    } else {
        tierClass = 'tier-safe';
    }

    return { remaining, tierKey, danger, tierClass };
}

function getWarningMessage(table, absents, warnAt, maxAbsents, forceNew = false, isPerfect = false) {
    const { remaining, tierKey } = getAttendanceTier(absents, warnAt, maxAbsents, false, isPerfect);

    // Return cached message if not forced, same tier, AND absents haven't changed
    if (!forceNew && table._ffCachedWarnKey === tierKey && table._ffCachedAbsents === absents && table._ffCachedWarnMsg) {
        return table._ffCachedWarnMsg;
    }

    const pool = tierKey === 'perfect' ? PERFECT_ATT_MSGS : DESI_WARNS[tierKey];
    // Exclude the currently displayed template so re-rolling always produces a new line
    const currentTemplate = table._ffCachedRawTemplate;
    const available = (forceNew && pool.length > 1 && currentTemplate)
        ? pool.filter(t => t !== currentTemplate)
        : pool;
    const candidates = available.length > 0 ? available : pool;
    const rawTemplate = candidates[Math.floor(Math.random() * candidates.length)];
    const remainingStr = remaining === 1 ? '1 off' : `${Math.max(0, remaining)} offs`;

    const finalMsg = rawTemplate
        .replace(/{remaining}/g, remainingStr)
        .replace(/{absents}/g, absents)
        .replace(/{maxAbsents}/g, maxAbsents);

    table._ffCachedWarnKey = tierKey;
    table._ffCachedAbsents = absents;
    table._ffCachedRawTemplate = rawTemplate;
    table._ffCachedWarnMsg = finalMsg;
    return finalMsg;
}

// ── Per-lecture notes ──────────────────────────────────────────────────────
// Every row gets its own line. Context decides the pool (first class, comeback,
// streaks, back-to-back offs, crossing the warning/limit, labs); a seeded
// shuffle keeps lines unique inside a course and stable across re-renders.
const LECTURE_NOTES = {
    presentFirst: [
        'Day one, present. Main character entry.',
        'First lecture and you were there. Iconic start.',
        'Pehli class, pehli haazri. Bismillah achi hui.'
    ],
    present: [
        'Present. Attendance ki bank mein deposit.',
        'Showed up. The bare minimum, done beautifully.',
        'Here. Physically, at least.',
        'Present. Chai can wait 80 minutes.',
        'Tick. The register smiles.',
        'Attended. Your future GPA sends a thumbs up.',
        'In the room, on the record.',
        'Present before the slides even loaded.',
        'One more for the good column.',
        'Showed up. Achievement unlocked: adulting.',
        'Present. Back-row seat secured.',
        'Here and accounted for. Smooth.',
        'Attendance +1. Free points, collected.',
        'Present. The 8 AM version of you is a hero.',
        'Class done. Canteen ka haq ban gaya.',
        'Present. Notes optional, presence mandatory.',
        'Logged, counted, banked.',
        'Here. Whether awake is between you and the slides.',
        'Present. Parking bhi mil gayi thi kya?',
        'Present. Another plot-armour point for the semester.',
        'Seat warmed, offs saved.',
        'Haazri lag gayi. Mission accomplished.',
        'Present. Proxy friends ko aaj chutti.',
        'Clocked in. No drama, just presence.',
        'Present. Quietly elite behaviour.',
        'There for the whole lecture. Probably.',
        'Slides seen live, not as a PDF at 2 AM.'
    ],
    presentReturn: [
        'Welcome back. The register missed you.',
        'Back after an off. Redemption arc begins.',
        'Wapsi mubarak. Ab line pe raho.',
        'Returned. The seat kept itself warm for you.',
        'Comeback class. Character development spotted.'
    ],
    presentStreak: [
        '{n} in a row. The teacher now nods at you.',
        '{n}-class streak. Duolingo would be jealous.',
        'Streak of {n}. Don\'t break the chain.',
        '{n} straight. Certified regular.'
    ],
    presentLab: [
        'Full lab session. Three hours of courage.',
        'Lab done. Code compiled or not, attendance did.',
        'Lab attended. The long ones count double in spirit.'
    ],
    absentFirst: [
        'First off of the semester. Use the rest like rare candy.',
        'One off down. Plenty left, no need to speedrun.',
        'Pehli chutti. Theek hai, magar aadat na banana.'
    ],
    absent: [
        'Missed it. Someone\'s notes are about to get very popular.',
        'Absent. The lecture went on without you. Rude.',
        'Off used. Hope the bed was worth it.',
        'Not here. Class group check karo, kuch announce hua?',
        'Absent. These slides will now be read at 2 AM.',
        'Missed. Quiz tha ya nahi? Confirm kar lo.',
        'Ghaib. The register noticed.',
        'Off taken. Barish thi ya neend? No judgement.',
        'Absent. Ask a friend for the highlights.',
        'Empty seat. The projector felt lonely.',
        'Skipped. Catch up before it snowballs.',
        'Missed this one. One less off in the wallet.',
        'Absent. No recording, so go find those notes.',
        'Not marked present. That comes out of the buffer.'
    ],
    absentStreak: [
        '{n} offs back to back. Sab khairiyat?',
        '{n} in a row. Time to plan a comeback.',
        'Back-to-back offs ({n}). Even your seat is asking.',
        '{n} consecutive absents. Next class: reset button.'
    ],
    absentWarn: [
        'This off put you in the warning zone. Careful now.',
        'Warning line crossed. Every off counts from here.',
        'Buffer almost gone. Sirf zaroori chutti ab.',
        'Danger zone reached. Plan the remaining offs like exam prep.'
    ],
    absentLimit: [
        'This one crossed the limit. Talk to your teacher soon.',
        'Limit exceeded here. Office hours, your move.',
        'Over the allowed offs from this lecture on. Get it sorted early.'
    ],
    absentLab: [
        'Whole lab missed. That is a big chunk of hours.',
        'Lab skipped. Long sessions eat offs fast.',
        'Missed lab. Grab the task file and do it anyway.'
    ],
    unmarked: ['Not marked yet.']
};

function ffSeededRandom(seedStr) {
    let h = 2166136261;
    const str = String(seedStr || 'inflex');
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return function () {
        h += 0x6D2B79F5;
        let t = h;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * rows: [{ status: 'P'|'A'|'' , dur: number }]
 * opts: { seed, warnAt, maxAbsents, isLab }
 * returns [{ text, kind }] — one entry per row, unique text within the course where pools allow.
 */
function buildLectureNotes(rows, opts) {
    const o = opts || {};
    const rand = ffSeededRandom(o.seed);
    const decks = {};
    const draw = (pool, n) => {
        const src = LECTURE_NOTES[pool];
        if (!decks[pool] || decks[pool].length === 0) {
            const d = src.slice();
            for (let i = d.length - 1; i > 0; i--) {
                const j = Math.floor(rand() * (i + 1));
                const t = d[i]; d[i] = d[j]; d[j] = t;
            }
            decks[pool] = d;
        }
        return decks[pool].shift().replace(/\{n\}/g, String(n));
    };
    const out = [];
    let absentHours = 0;
    let presentRun = 0;
    let absentRun = 0;
    let seenAbsent = false;
    let prev = '';
    let firstMarked = true;
    const warnAt = Number(o.warnAt) || 0;
    const maxAbsents = Number(o.maxAbsents) || 0;
    rows.forEach((r) => {
        const st = String(r.status || '').trim().toUpperCase();
        const dur = Number.isFinite(r.dur) && r.dur >= 0 ? r.dur : 1;
        const isLabRow = Boolean(o.isLab) || dur >= 2.5;
        if (st !== 'P' && st !== 'A') {
            out.push({ text: draw('unmarked', 0), kind: 'unmarked' });
            return;
        }
        if (st === 'P') {
            presentRun += 1;
            absentRun = 0;
            let pool = 'present';
            if (firstMarked) pool = 'presentFirst';
            else if (prev === 'A') pool = 'presentReturn';
            else if (presentRun > 0 && presentRun % 5 === 0) pool = 'presentStreak';
            else if (isLabRow && rand() < 0.5) pool = 'presentLab';
            out.push({ text: draw(pool, presentRun), kind: pool === 'presentStreak' ? 'streak' : pool === 'presentReturn' ? 'return' : 'present' });
        } else {
            absentRun += 1;
            presentRun = 0;
            const before = absentHours;
            absentHours = Math.round((absentHours + dur) * 100) / 100;
            let pool = 'absent';
            let kind = 'absent';
            if (maxAbsents > 0 && absentHours > maxAbsents && before <= maxAbsents) { pool = 'absentLimit'; kind = 'limit'; }
            else if (warnAt > 0 && absentHours >= warnAt && before < warnAt) { pool = 'absentWarn'; kind = 'warn'; }
            else if (!seenAbsent) { pool = 'absentFirst'; }
            else if (absentRun >= 2) { pool = 'absentStreak'; kind = 'streak-bad'; }
            else if (isLabRow) { pool = 'absentLab'; }
            seenAbsent = true;
            out.push({ text: draw(pool, absentRun), kind });
        }
        prev = st;
        firstMarked = false;
    });
    return out;
}

// ── Build and inject the info bar ─────────────────────────────────────────
function buildBar(table, presenceIdx, durationIdx, cachedTabLinks) {
    // ─ detect credit hours from nearby heading ─
    const creditHours = Math.max(1, detectCreditHours(table));
    table._ffCreditHours = creditHours;
    const maxAbsents  = creditHours * 3;   // 1cr→3h, 2cr→6h, 3cr→9h
    const warnAt      = creditHours * 2;   // 1cr→2h, 2cr→4h, 3cr→6h

    // Remove any notes from a previous pass before reading the rows
    table.querySelectorAll('.ff-att-note-cell, .ff-att-note-head').forEach(el => el.remove());

    // ─ count absent HOURS (each absent lecture × its duration) ─
    const dataRows = getDataRows(table);
    let absentHours = 0;
    let markedHours = 0;
    let hasMarkedClasses = false;
    const noteInput = [];
    dataRows.forEach(row => {
        const tds = row.querySelectorAll('td');
        const presCell = tds[presenceIdx];
        const presText = presCell ? presCell.textContent.trim().toUpperCase() : '';
        const parsedDur = durationIdx >= 0 ? parseFloat(tds[durationIdx]?.textContent) : NaN;
        const dur = Number.isFinite(parsedDur) && parsedDur >= 0 ? parsedDur : 1;
        if (presText && presText !== '-') {
            hasMarkedClasses = true;
        }
        const isAbsentRow = presText === 'A';
        const isPresentRow = presText === 'P';
        row.classList.toggle('ff-att-row-absent', isAbsentRow);
        row.classList.toggle('ff-att-row-present', isPresentRow);
        if (presCell) {
            presCell.classList.toggle('ff-att-cell-absent', isAbsentRow);
            presCell.classList.toggle('ff-att-cell-present', isPresentRow);
        }
        if (isAbsentRow) absentHours += dur;
        if (isAbsentRow || isPresentRow) markedHours += dur;
        noteInput.push({ status: presText, dur });
    });
    absentHours = Math.round(absentHours * 100) / 100;
    markedHours = Math.round(markedHours * 100) / 100;

    const absents = absentHours; // alias for readability below
    const isPerfect = absents === 0 && hasMarkedClasses;
    const pct = markedHours > 0 ? Math.max(0, (markedHours - absentHours) / markedHours * 100) : null;

    // ─ detect current theme ─
    const isDark = document.documentElement.classList.contains('ff-dark');
    const tier   = getAttendanceTier(absents, warnAt, maxAbsents, isDark, isPerfect);
    const { danger, tierClass } = tier;

    // ─ per-lecture notes column ─
    const heading = findCourseHeading(table);
    const courseCode = extractCourseCode(heading);
    const isLab = /^(CL|EL|SL)/.test(courseCode) || /\blab\b/i.test(heading);
    const notes = buildLectureNotes(noteInput, { seed: (courseCode || heading || 'course'), warnAt, maxAbsents, isLab });
    const headRow = table.querySelector('thead tr') || table.querySelector('tr');
    if (headRow && dataRows.length > 0) {
        const th = document.createElement(headRow.querySelector('th') ? 'th' : 'td');
        th.className = 'ff-att-note-head';
        th.textContent = 'Note';
        headRow.appendChild(th);
    }
    dataRows.forEach((row, i) => {
        const n = notes[i];
        if (!n) return;
        const td = document.createElement('td');
        td.className = 'ff-att-note-cell';
        td.dataset.kind = n.kind;
        td.textContent = n.text;
        row.appendChild(td);
    });

    // ─ build bar ─
    const bar = document.createElement('div');
    bar.className = `ff-att-bar ${tierClass}`;

    // Attendance percentage (FAST shortage line is 80%)
    const stat = document.createElement('div');
    stat.className = 'ff-att-stat';
    stat.innerHTML = pct === null
        ? '<span class="ff-att-pct">—</span><span class="ff-att-pct-label">no classes marked yet</span>'
        : `<span class="ff-att-pct ff-tabular">${pct >= 99.95 ? '100' : pct.toFixed(1)}<small>%</small></span><span class="ff-att-pct-label">${pct < 80 ? 'below the 80% line' : 'attendance'}</span>`;

    // Off-hours meter: one block per allowed hour
    const offs = document.createElement('div');
    offs.className = 'ff-att-offs';
    const blocks = [];
    const blockCount = Math.max(maxAbsents, Math.ceil(absents));
    for (let h = 0; h < blockCount; h++) {
        const used = Math.min(1, Math.max(0, absents - h));
        const over = h >= maxAbsents;
        const warnBlock = h >= warnAt && !over;
        blocks.push(`<span class="ff-att-block${over ? ' is-over' : ''}${warnBlock ? ' is-warnzone' : ''}" style="--used:${(used * 100).toFixed(0)}%"></span>`);
    }
    const remaining = Math.round((maxAbsents - absents) * 10) / 10;
    const footText = remaining < 0
        ? `${Math.abs(remaining)}h over the limit`
        : remaining === 0 ? 'No off-hours left' : `${remaining}h left before the limit`;
    offs.innerHTML = `
        <div class="ff-att-offs-head"><span>Off-hours used</span><span class="ff-att-counter ff-mono ff-tabular ${tierClass}">Absent Hours: <strong>${absents}</strong> / <strong>${maxAbsents}h</strong></span></div>
        <div class="ff-att-blocks" role="img" aria-label="${absents} of ${maxAbsents} allowed absent hours used">${blocks.join('')}</div>
        <div class="ff-att-offs-foot">${footText}</div>
    `;

    // Warning or 100% attendance message
    const warn = document.createElement('button');
    warn.type = 'button';
    if (danger || isPerfect) {
        warn.className = `ff-att-warn ${tierClass}`;
        warn.title = 'Click for another line';
        warn.textContent = getWarningMessage(table, absents, warnAt, maxAbsents, false, isPerfect);

        let isRolling = false;
        warn.addEventListener('click', () => {
            if (isRolling) return;
            isRolling = true;
            warn.classList.add('is-rolling');
            setTimeout(() => {
                warn.textContent = getWarningMessage(table, absents, warnAt, maxAbsents, true, isPerfect);
                warn.classList.remove('is-rolling');
                setTimeout(() => { isRolling = false; }, 140);
            }, 120);
        });
    }

    // Filter button
    let filtered = Boolean(table._ffAttFiltered);
    const sortBtn = document.createElement('button');
    sortBtn.type = 'button';
    sortBtn.className = 'ff-att-filter-btn' + (filtered ? ' is-active' : '');
    sortBtn.textContent = filtered ? 'Show all' : 'Absents only';
    sortBtn.setAttribute('aria-pressed', String(filtered));

    const applyFilter = () => {
        getDataRows(table).forEach(row => {
            const presCell = row.querySelectorAll('td')[presenceIdx];
            const isAbsent = presCell && presCell.textContent.trim().toUpperCase() === 'A';
            if (!filtered || isAbsent) {
                row.style.display = '';
                delete row.dataset.ffAttHidden;
            } else {
                row.style.display = 'none';
                row.dataset.ffAttHidden = '1';
            }
        });
    };
    sortBtn.addEventListener('click', () => {
        filtered = !filtered;
        applyFilter();
        sortBtn.textContent = filtered ? 'Show all' : 'Absents only';
        sortBtn.classList.toggle('is-active', filtered);
        sortBtn.setAttribute('aria-pressed', String(filtered));
        table._ffAttFiltered = filtered;
    });

    bar.appendChild(stat);
    bar.appendChild(offs);
    const side = document.createElement('div');
    side.className = 'ff-att-side';
    if (danger || isPerfect) side.appendChild(warn);
    side.appendChild(sortBtn);
    bar.appendChild(side);

    while (table.previousElementSibling && table.previousElementSibling.classList.contains('ff-att-bar')) {
        table.previousElementSibling.remove();
    }
    table.parentNode.insertBefore(bar, table);

    table._ffAttStats = { code: courseCode, pct, absents, maxAbsents, remaining, tierClass, tierKey: tier.tierKey };
    // Signature includes the note cells so our own edits never look like a page change
    table._ffAttSig = getTableSignature(table);

    syncTabWarningDot(table, tier, dataRows.length, isDark, cachedTabLinks);
}

// ── Course overview strip (all courses at a glance) ───────────────────────
function persistAttendanceSummary(tables) {
    try {
        const courses = [];
        const seen = new Set();
        tables.forEach(t => {
            const st = t._ffAttStats;
            if (!st || seen.has(st.code)) return;
            seen.add(st.code);
            courses.push({ code: st.code, pct: st.pct === null ? null : Math.round(st.pct * 10) / 10, absents: st.absents, maxAbsents: st.maxAbsents, remaining: st.remaining, tier: st.tierClass });
        });
        if (!courses.length) return;
        const sel = document.querySelector('select#SemId');
        const isLatest = !sel || sel.selectedIndex <= 0;
        if (!isLatest) return;
        const semName = sel && sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].textContent.trim() : '';
        chrome.storage.local.get(['ff_student_caches', 'ff_active_student_id'], (res) => {
            if (chrome.runtime.lastError) return;
            const sid = (window.ffGetCurrentStudentId && window.ffGetCurrentStudentId()) || res.ff_active_student_id || 'default';
            const all = (res && res.ff_student_caches && typeof res.ff_student_caches === 'object') ? res.ff_student_caches : {};
            all[sid] = { ...(all[sid] || {}), attendanceSummary: { semester: semName, updatedAt: Date.now(), courses } };
            chrome.storage.local.set({ ff_student_caches: all });
        });
    } catch (e) {}
}

function renderAttendanceOverview() {
    const tables = Array.from(_activeTables.keys()).filter(t => t.isConnected && t._ffAttStats && t._ffAttStats.code);
    document.querySelectorAll('.ff-att-overview').forEach(el => el.remove());
    persistAttendanceSummary(tables);
    if (tables.length < 2) return;
    const anchorTable = tables[0];
    const tabList = anchorTable.closest('.m-portlet__body, .card-body, .m-portlet')?.querySelector('.nav-tabs, .m-tabs-line, [role="tablist"]');
    const host = tabList || anchorTable.closest('.tab-content') || anchorTable;
    const strip = document.createElement('div');
    strip.className = 'ff-att-overview';
    strip.setAttribute('role', 'list');
    const seen = new Set();
    tables.forEach(t => {
        const st = t._ffAttStats;
        if (seen.has(st.code)) return;
        seen.add(st.code);
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `ff-att-chip ${st.tierClass}`;
        chip.setAttribute('role', 'listitem');
        const pctTxt = st.pct === null ? '—' : (st.pct >= 99.95 ? '100%' : st.pct.toFixed(0) + '%');
        const leftTxt = st.remaining < 0 ? `${Math.abs(st.remaining)}h over` : `${st.remaining}h left`;
        chip.innerHTML = `<span class="ff-att-chip-code">${st.code}</span><span class="ff-att-chip-pct ff-tabular">${pctTxt}</span><span class="ff-att-chip-left">${leftTxt}</span>`;
        chip.title = `${st.code}: ${st.absents}h absent of ${st.maxAbsents}h allowed`;
        chip.addEventListener('click', () => {
            const link = findSubjectTabForTable(t);
            if (link) link.click();
            const pane = t.closest('.tab-pane');
            if (pane && !link) pane.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        strip.appendChild(chip);
    });
    host.parentNode.insertBefore(strip, host);
}

// ── Helpers ───────────────────────────────────────────────────────────────
function getDataRows(table) {
    // Returns only data rows (skipping header even on headerless-<thead> tables with implicit <tbody>)
    const thead = table.querySelector('thead');
    const tbody = table.querySelector('tbody');
    if (thead && tbody) return Array.from(tbody.querySelectorAll('tr'));
    const allRows = Array.from((tbody || table).querySelectorAll('tr'));
    if (allRows.length === 0) return [];
    const first = allRows[0];
    const hasTh = first.querySelector('th') !== null;
    const isHeaderText = first.textContent.trim().toLowerCase().includes('presence');
    return (!thead && (hasTh || isHeaderText)) ? allRows.slice(1) : allRows;
}

function extractCourseCode(text) {
    const cleaned = String(text || '').replace(/[\s-]+/g, '').trim();
    const match = cleaned.match(/([A-Z]{2,4}\d{4})/i);
    return match ? match[1].toUpperCase() : '';
}

function findCourseHeading(table) {
    if (table._ffCourseHeading) return table._ffCourseHeading;
    let heading = '';
    let node = table.parentElement;
    for (let i = 0; i < 6 && node; i++) {
        const headings = node.querySelectorAll('h2,h3,h4,h5,h6,[class*="title"],[class*="heading"]');
        for (const h of headings) {
            const txt = h.textContent.trim();
            if (/[A-Z]{2,4}[\s-]?\d{4}/i.test(txt)) {
                heading = txt;
                break;
            }
        }
        if (heading) break;

        let sib = node.previousElementSibling;
        for (let j = 0; j < 4 && sib; j++) {
            const txt = sib.textContent?.trim() || '';
            if (/[A-Z]{2,4}[\s-]?\d{4}/i.test(txt)) { heading = txt; break; }
            sib = sib.previousElementSibling;
        }
        if (heading) break;
        node = node.parentElement;
    }
    if (!heading) {
        const paneId = table.closest('.tab-pane')?.id || '';
        if (/[A-Z]{2,4}[\s-]?\d{4}/i.test(paneId)) heading = paneId;
    }
    if (heading) table._ffCourseHeading = heading;
    return heading;
}

function detectCreditHours(table) {
    const heading = findCourseHeading(table);

    // ── Strategy 1: look up exact credit hours from transcript data ──────
    const courseCode = extractCourseCode(heading);
    if (courseCode && typeof window.ffGetCreditHours === 'function') {
        const fromTranscript = window.ffGetCreditHours(courseCode);
        if (fromTranscript !== null && fromTranscript > 0) return fromTranscript;
    }

    // ── Strategy 2: name-based heuristic (fallback) ──────────────────────
    const text = heading.toLowerCase();
    const prefix = (courseCode.match(/^([A-Z]{2,4})\d{4}/) || [])[1] || '';

    if (['CL','EL','SL'].includes(prefix) || text.includes(' lab')) return 1;
    if (prefix === 'SS') return 2;
    return 3;
}

function findSubjectTabForTable(table, cachedTabLinks) {
    const tabLinks = cachedTabLinks || getSubjectTabLinks();
    if (tabLinks.length === 0) return null;

    const portlet = table.closest('.m-portlet, .card');
    const pickPreferred = (matches) => {
        if (matches.length === 0) return null;
        if (matches.length === 1 || !portlet) return matches[0];
        return matches.find(el => portlet.contains(el)) || matches[0];
    };

    // ── Primary: match Bootstrap/Metronic .tab-pane id to tab target ─────
    const pane = table.closest('.tab-pane');
    if (pane && pane.id) {
        const paneId = pane.id;
        const paneMatches = tabLinks.filter(link => {
            const href = link.getAttribute('href') || '';
            const hashIdx = href.indexOf('#');
            const hrefId = hashIdx >= 0 ? href.slice(hashIdx + 1) : '';
            const target = link.getAttribute('data-target') || link.getAttribute('data-bs-target') || '';
            const targetId = target.startsWith('#') ? target.slice(1) : '';
            const controls = link.getAttribute('aria-controls') || '';
            return hrefId === paneId || targetId === paneId || controls === paneId;
        });
        const matched = pickPreferred(paneMatches);
        if (matched) return matched;
    }

    // ── Fallback: match extracted course code against tab text ───────────
    const heading = findCourseHeading(table);
    const courseCode = extractCourseCode(heading) || extractCourseCode(pane?.id || '');
    if (!courseCode) return null;

    const codeRegex = new RegExp(`(?:^|[^A-Z0-9])${courseCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^A-Z0-9])`, 'i');
    const textMatches = tabLinks.filter(link => codeRegex.test(link.textContent.trim()));
    return pickPreferred(textMatches);
}

/**
 * Adds or clears a color-coded warning dot in the subject tab without altering tab dimensions.
 */
function syncTabWarningDot(table, tier, rowCount, isDark, cachedTabLinks) {
    const tabLink = findSubjectTabForTable(table, cachedTabLinks);
    if (!tabLink || tabLink.tagName === 'INPUT') return;

    // Never let a 0-row duplicate/placeholder table erase an active dot on the same tab
    if (rowCount === 0 && tabLink.querySelector('.ff-att-tab-dot')) return;

    tabLink.querySelectorAll('.ff-att-tab-dot').forEach(el => el.remove());

    const courseCode = extractCourseCode(findCourseHeading(table) || tabLink.textContent || '') || 'Course';
    if (!tier.danger) {
        tabLink.classList.remove('ff-att-tab-host');
        if (tier.tierKey === 'perfect') {
            tabLink.setAttribute('title', `${courseCode} — 100% attendance`);
            tabLink.setAttribute('aria-label', `${courseCode}, 100% attendance`);
            tabLink.dataset.ffAttLabelSet = '1';
        } else if (tabLink.dataset.ffAttLabelSet === '1') {
            tabLink.removeAttribute('title');
            tabLink.removeAttribute('aria-label');
            delete tabLink.dataset.ffAttLabelSet;
        }
        return;
    }

    const statusLabel = tier.tierKey === 'drop'
        ? `${courseCode} — attendance limit exceeded`
        : tier.remaining <= 0
            ? `${courseCode} — 0 offs left`
            : `${courseCode} — ${tier.remaining} ${tier.remaining === 1 ? 'off' : 'offs'} left`;
    tabLink.setAttribute('title', statusLabel);
    tabLink.setAttribute('aria-label', statusLabel);
    tabLink.dataset.ffAttLabelSet = '1';

    tabLink.classList.add('ff-att-tab-host');
    const dot = document.createElement('span');
    dot.className = `ff-att-tab-dot ${tier.tierClass}`;
    dot.setAttribute('aria-hidden', 'true');
    dot.dataset.ffAttTier = String(tier.tierKey);
    tabLink.appendChild(dot);
}

function clearTabWarningDots() {
    document.querySelectorAll('.ff-att-tab-dot').forEach(el => el.remove());
    document.querySelectorAll('.ff-att-tab-host').forEach(el => el.classList.remove('ff-att-tab-host'));
    document.querySelectorAll('[data-ff-att-label-set="1"]').forEach(el => {
        el.removeAttribute('title');
        el.removeAttribute('aria-label');
        delete el.dataset.ffAttLabelSet;
    });
}

// ── Custom Semester Dropdown (matches Marks tab selector) ──────────────────
function tearDownSemesterDropdown() {
    clearTimeout(_attSemLoadingTimer);
    _attSemLoadingTimer = null;
    if (_attSemOutsideClick) {
        document.removeEventListener('click', _attSemOutsideClick);
        _attSemOutsideClick = null;
    }
    if (_attSemEscapeHandler) {
        document.removeEventListener('keydown', _attSemEscapeHandler);
        _attSemEscapeHandler = null;
    }
    document.querySelectorAll('.ff-att-sem-wrapper').forEach(el => el.remove());
    document.querySelectorAll('select[data-ff-att-sem-hidden="1"]').forEach(sel => {
        sel.style.display = '';
        delete sel.dataset.ffAttSemHidden;
    });
}

function enhanceSemesterDropdown() {
    const nativeSelect = document.querySelector('select#SemId');
    if (!nativeSelect || nativeSelect.options.length === 0) return;

    const existing = document.querySelector('.ff-att-sem-wrapper');
    if (nativeSelect.dataset.ffAttSemHidden === '1' && existing && existing.isConnected) return;

    tearDownSemesterDropdown();

    nativeSelect.dataset.ffAttSemHidden = '1';
    nativeSelect.style.display = 'none';

    const selectedOpt = nativeSelect.selectedOptions[0] || nativeSelect.options[0];
    const selectedValue = nativeSelect.value || (selectedOpt ? selectedOpt.value : '');
    const selectedLabel = (selectedOpt ? selectedOpt.textContent : 'Current').trim();

    const semWrapper = document.createElement('div');
    semWrapper.className = 'ff-semester-wrapper ff-att-sem-wrapper';

    const semBtn = document.createElement('button');
    semBtn.type = 'button';
    semBtn.className = 'ff-semester-selector';
    semBtn.setAttribute('aria-haspopup', 'listbox');
    semBtn.setAttribute('aria-expanded', 'false');

    const semBtnLabel = document.createElement('span');
    semBtnLabel.textContent = selectedLabel;
    semBtn.appendChild(semBtnLabel);
    semBtn.insertAdjacentHTML(
        'beforeend',
        '<svg class="ff-semester-chevron" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>'
    );

    const dropdown = document.createElement('div');
    dropdown.className = 'ff-semester-dropdown';
    dropdown.setAttribute('role', 'listbox');

    const syncSemOpen = (isOpen) => {
        dropdown.classList.toggle('open', isOpen);
        semBtn.classList.toggle('open', isOpen);
        semBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    };

    Array.from(nativeSelect.options).forEach(opt => {
        const isSelected = opt.value === selectedValue;
        const optLabel = opt.textContent.trim();
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'ff-semester-option' + (isSelected ? ' active' : '');
        item.dataset.value = opt.value;
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        item.textContent = optLabel;
        item.addEventListener('click', (e) => {
            if (opt.value === nativeSelect.value) {
                syncSemOpen(false);
                if (e.detail === 0) semBtn.focus();
                return;
            }
            const prevLabel = semBtnLabel.textContent;
            syncSemOpen(false);
            semBtnLabel.textContent = optLabel + ' (Loading...)';
            clearTimeout(_attSemLoadingTimer);
            let submitFallbackTimer = null;
            const cancelTimers = () => {
                clearTimeout(_attSemLoadingTimer);
                clearTimeout(submitFallbackTimer);
            };
            _attSemLoadingTimer = setTimeout(() => {
                if (semBtnLabel.isConnected) semBtnLabel.textContent = nativeSelect.selectedOptions[0]?.textContent?.trim() || prevLabel;
            }, 5000);
            window.addEventListener('pagehide', cancelTimers, { once: true });

            nativeSelect.value = opt.value;
            dropdown.querySelectorAll('.ff-semester-option').forEach(btnOpt => {
                const nowActive = btnOpt.dataset.value === opt.value;
                btnOpt.classList.toggle('active', nowActive);
                btnOpt.setAttribute('aria-selected', nowActive ? 'true' : 'false');
            });
            nativeSelect.dispatchEvent(new Event('change', { bubbles: true }));
            if (typeof window.$ !== 'undefined') window.$(nativeSelect).trigger('change');
            else if (!nativeSelect.getAttribute('onchange')) {
                const form = nativeSelect.closest('form');
                if (form) {
                    submitFallbackTimer = setTimeout(() => {
                        if (nativeSelect.isConnected && form.isConnected) form.submit();
                    }, 150);
                }
            }
        });
        dropdown.appendChild(item);
    });

    semBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        syncSemOpen(!dropdown.classList.contains('open'));
    });

    semBtn.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!dropdown.classList.contains('open')) syncSemOpen(true);
            const items = Array.from(dropdown.querySelectorAll('.ff-semester-option'));
            if (items.length === 0) return;
            const target = e.key === 'ArrowUp'
                ? items[items.length - 1]
                : (dropdown.querySelector('.ff-semester-option.active') || items[0]);
            target.focus();
        }
    });

    _attSemOutsideClick = (e) => {
        if (!semWrapper.contains(e.target)) {
            syncSemOpen(false);
        }
    };
    _attSemEscapeHandler = (e) => {
        if (!dropdown.classList.contains('open')) return;
        if (e.key === 'Escape') {
            e.preventDefault();
            syncSemOpen(false);
            semBtn.focus();
            return;
        }
        if (e.key === 'Tab') {
            syncSemOpen(false);
            return;
        }
        const items = Array.from(dropdown.querySelectorAll('.ff-semester-option'));
        if (items.length === 0) return;
        const curIdx = items.indexOf(document.activeElement);
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            items[curIdx === -1 ? 0 : (curIdx + 1) % items.length].focus();
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            items[curIdx === -1 ? items.length - 1 : (curIdx - 1 + items.length) % items.length].focus();
        } else if (e.key === 'Home') {
            e.preventDefault();
            items[0].focus();
        } else if (e.key === 'End') {
            e.preventDefault();
            items[items.length - 1].focus();
        }
    };
    document.addEventListener('click', _attSemOutsideClick);
    document.addEventListener('keydown', _attSemEscapeHandler);

    semWrapper.appendChild(semBtn);
    semWrapper.appendChild(dropdown);
    nativeSelect.insertAdjacentElement('afterend', semWrapper);
}

// ── Cleanup (called by ff-observer tearDown) ───────────────────────────────
function tearDownAttendance() {
    if (attObserver) { attObserver.disconnect(); attObserver = null; }
    if (_attThemeListener) {
        window.removeEventListener('ff-theme-changed', _attThemeListener);
        _attThemeListener = null;
    }
    if (_attCreditListener) {
        window.removeEventListener('ff-credit-cache-updated', _attCreditListener);
        _attCreditListener = null;
    }
    _lastAttIsDark = null;
    clearTimeout(attTimer);
    const bars = document.querySelectorAll('.ff-att-bar');
    document.querySelectorAll('table tr[data-ff-att-hidden="1"]').forEach(row => {
        row.style.display = '';
        delete row.dataset.ffAttHidden;
    });
    _activeTables.forEach((_, tbl) => {
        tbl._ffAttFiltered = false;
        delete tbl._ffCourseHeading;
        delete tbl._ffAttSig;
    });
    document.querySelectorAll('table.ff-att-table').forEach(tbl => tbl.classList.remove('ff-att-table'));
    document.querySelectorAll('.ff-att-note-cell, .ff-att-note-head, .ff-att-overview').forEach(el => el.remove());
    document.querySelectorAll('.ff-att-row-absent, .ff-att-row-present').forEach(el => el.classList.remove('ff-att-row-absent', 'ff-att-row-present'));
    bars.forEach(el => el.remove());
    clearTabWarningDots();
    tearDownSemesterDropdown();
    _processedTables = new WeakSet();
    _activeTables.clear();
}

    window.ffRunAttendance      = runAttendance;
    window.ffTearDownAttendance = tearDownAttendance;
})();
