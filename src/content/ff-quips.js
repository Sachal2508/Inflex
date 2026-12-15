/* ═══════════════════════════════════════════════════════════════════════════
   Inflex — quips for Marks and Transcript
   Light, friendly one-liners. They tease the situation, never the student:
   no insults, no "fail", no family shaming. Low numbers get encouragement.
   Lines are picked with a seed (course code / semester name) so they stay put
   while you are on the page and change between courses.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (g) {
    'use strict';

    const MARKS = {
        empty: [
            'Nothing graded yet. Clean slate, infinite potential.',
            'Zero marks in, zero damage done. Enjoy the calm.',
            'The gradebook is quiet. Suspiciously quiet.'
        ],
        low: [
            'Rough patch, not a final verdict. {left}% of the grade is still to play.',
            'Office hours exist for exactly this moment. Go collect some help.',
            'The comeback story starts with the next assessment.',
            'Plenty of semester left. Bounce-back season starts now.'
        ],
        top: [
            'This is an A-shaped number. Frame it.',
            'Professor ka favourite student energy.',
            'Cruising up here. Try not to get bored.',
            'Numbers this good should come with a warning label.',
            'Top shelf. Keep the streak alive.'
        ],
        above: [
            'Ahead of the class by {d} points. Quietly cooking.',
            'Above average and making it look casual.',
            'The class average is looking up at you.',
            '{d} points clear of the pack. Smooth.'
        ],
        near: [
            'Right with the pack. One good quiz pulls you ahead.',
            'Neck and neck with the class. Plot twist pending.',
            'Level with the average. The final decides the ending.'
        ],
        below: [
            '{d} points behind the class. Very catchable.',
            '{left}% of the grade is still up for grabs. Comeback season.',
            'Behind for now. Finals have flipped bigger gaps than this.',
            'A small gap. A good sessional and it is gone.'
        ]
    };

    const CATEGORY = {
        full: ['Nearly full marks. Show-off.', 'Flawless-ish.', 'Top shelf on this one.'],
        above: ['Above the class here.', 'Beating the average, quietly.', 'Ahead on this one.'],
        below: ['A bit behind the class here.', 'Room to climb on this one.', 'Next one is the bounce-back.']
    };

    const CGPA = {
        high: [
            'Dean\'s list energy. The family group chat can brag now.',
            'This CGPA walks into rooms confidently.',
            'Recruiters, look away. Too bright.'
        ],
        good: [
            'Solid and steady. The CV approves.',
            'Comfortably above 3. A great place to build from.',
            'Strong record. A couple of good terms from elite.'
        ],
        mid: [
            'Respectable. Every semester is a fresh shot at a 4.0.',
            'Building block by block. The trend matters most.',
            'Middle lane, moving up. Upgrade available.'
        ],
        low: [
            'CGPA moves slowly, but it moves. One strong term shifts it.',
            'Not the end of the story. Plenty of chapters left.',
            'Every new semester averages in your favour if you let it.'
        ]
    };

    const SEMESTER = {
        up: [
            'Up {d} from last term. Glow-up confirmed.',
            'Better than last semester by {d}. Character development.',
            '{d} higher than the term before. Keep that direction.'
        ],
        great: ['Absolute semester. Frame this one.', 'Everything clicked this term.', 'A term to screenshot.'],
        good: ['Good term. No notes.', 'Solid semester, well played.', 'Clean, steady, done.'],
        ok: ['Decent run. A few courses away from great.', 'Steady term, nothing to panic about.', 'Passed the vibe check.'],
        tough: [
            'Tough term. They happen, and the next one counts too.',
            'Rough semester, survived. That counts for something.',
            'Heavy one. Lighter terms are coming.'
        ]
    };

    function hash(s) {
        let h = 2166136261;
        s = String(s || '');
        for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
        return h >>> 0;
    }
    function pick(pool, seed, vars) {
        if (!pool || !pool.length) return '';
        let line = pool[hash(seed) % pool.length];
        Object.entries(vars || {}).forEach(([k, v]) => { line = line.split('{' + k + '}').join(String(v)); });
        return line;
    }

    function marksHero(o) {
        const pct = Number(o.pct) || 0, graded = Number(o.graded) || 0;
        const avg = Number(o.classAvg) || 0;
        const left = Math.max(0, Math.round(100 - graded));
        const delta = avg > 0 ? pct - avg : null;
        const d = delta === null ? '' : Math.abs(delta).toFixed(1);
        let bucket;
        if (graded < 3) bucket = 'empty';
        else if (pct < 50 && left > 0) bucket = 'low';
        else if (pct >= 86) bucket = 'top';
        else if (delta === null) bucket = pct >= 70 ? 'above' : 'near';
        else if (delta >= 5) bucket = 'above';
        else if (delta > -5) bucket = 'near';
        else bucket = 'below';
        if (bucket === 'above' && delta === null) return pick(MARKS.top, o.seed);
        return pick(MARKS[bucket], o.seed + bucket, { d, left });
    }

    function category(o) {
        if (!o.hasAvg) return '';
        const me = Number(o.pct) || 0, avg = Number(o.avgPct) || 0;
        if (me >= 92) return pick(CATEGORY.full, o.seed);
        if (me >= avg + 3) return pick(CATEGORY.above, o.seed);
        if (me <= avg - 3) return pick(CATEGORY.below, o.seed);
        return '';
    }

    function cgpa(v, seed) {
        v = Number(v);
        if (!Number.isFinite(v)) return '';
        const b = v >= 3.5 ? 'high' : v >= 3.0 ? 'good' : v >= 2.5 ? 'mid' : 'low';
        return pick(CGPA[b], seed + b);
    }

    function semester(sgpa, prev, seed) {
        const s = Number(sgpa), p = Number(prev);
        if (!Number.isFinite(s)) return '';
        if (Number.isFinite(p) && s - p >= 0.2) return pick(SEMESTER.up, seed + 'up', { d: (s - p).toFixed(2) });
        const b = s >= 3.67 ? 'great' : s >= 3.0 ? 'good' : s >= 2.5 ? 'ok' : 'tough';
        return pick(SEMESTER[b], seed + b);
    }

    const api = { marksHero, category, cgpa, semester, pick, POOLS: { MARKS, CATEGORY, CGPA, SEMESTER } };
    g.ffQuips = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
