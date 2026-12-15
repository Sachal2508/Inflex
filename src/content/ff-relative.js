// ff-relative.js — FAST relative grading on the mean class average (MCA).
// Line-for-line port of FlexPro lib/features/grade_calculator.dart
// (getRelativeGradeRanges / relativeGradeFromScore); verified against the
// app's own policy examples in tests/run.js.
(function (root) {
    'use strict';

    // Dart's double.round() rounds half away from zero; scores are never negative here.
    const dartRound = (x) => (x < 0 ? -Math.round(-x) : Math.round(x));

    function absoluteGradeFromPercent(score) {
        if (score >= 90) return 'A+';
        if (score >= 86) return 'A';
        if (score >= 82) return 'A-';
        if (score >= 78) return 'B+';
        if (score >= 74) return 'B';
        if (score >= 70) return 'B-';
        if (score >= 66) return 'C+';
        if (score >= 62) return 'C';
        if (score >= 58) return 'C-';
        if (score >= 54) return 'D+';
        if (score >= 50) return 'D';
        return 'F';
    }

    /** Returns [{ grade, start, end, active }] from A+ down to F for a given MCA. */
    function getRelativeGradeRanges(mca) {
        const roundedMca = dartRound(Number(mca) || 0);
        const mcaGrade = roundedMca < 50 ? 'C+' : roundedMca <= 64 ? 'B-' : 'B';
        const grades = ['D', 'D+', 'C-', 'C', 'C+', 'B-', 'B', 'B+', 'A-', 'A'];
        const mcaIndex = grades.indexOf(mcaGrade);
        const refStart = roundedMca - 2;

        const adjusted = {};
        grades.forEach((g, i) => {
            let start = refStart + (i - mcaIndex) * 5;
            if (start < 30) start = 30;                       // Rule 1: passing starts at 30 or more
            if (g === 'D' && start > 50) start = 50;          // Rule 2: 50% always passes
            if (g === 'A') {                                  // Rules 3 & 4: A between 65 and 90
                if (start < 65) start = 65;
                if (start > 90) start = 90;
            }
            adjusted[g] = start;
        });

        const startA = adjusted.A;
        const startAPlus = startA + 5;
        const ordered = ['A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D'];
        const active = { 'A+': true };
        let lastActiveStart = startAPlus;
        ordered.forEach(g => {
            const start = adjusted[g];
            if (start >= lastActiveStart) active[g] = false;
            else { active[g] = true; lastActiveStart = start; }
        });

        let lowestActiveStart = 30;
        for (const g of ['D', 'D+', 'C-', 'C', 'C+', 'B-', 'B', 'B+', 'A-', 'A']) {
            if (active[g]) { lowestActiveStart = adjusted[g]; break; }
        }

        const all = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'F'];
        return all.map(g => {
            if (g === 'A+') return { grade: 'A+', start: startAPlus, end: null, active: true };
            if (g === 'F') return { grade: 'F', start: null, end: lowestActiveStart - 1, active: true };
            if (!active[g]) return { grade: g, start: null, end: null, active: false };
            const start = adjusted[g];
            let nextActiveStart = null;
            if (g === 'A') nextActiveStart = startAPlus;
            else {
                const idx = ordered.indexOf(g);
                for (let j = idx - 1; j >= 0; j--) {
                    if (active[ordered[j]]) { nextActiveStart = adjusted[ordered[j]]; break; }
                }
                if (nextActiveStart === null) nextActiveStart = startAPlus;
            }
            return { grade: g, start, end: nextActiveStart - 1, active: true };
        });
    }

    function relativeGradeFromScore(score, mca) {
        const ranges = getRelativeGradeRanges(mca);
        for (const r of ranges) {
            if (r.grade === 'F') continue;
            if (r.start !== null && score >= r.start) return r.grade;
        }
        return 'F';
    }

    function rangeLabel(r) {
        if (!r.active) return '—';
        if (r.grade === 'A+') return `≥ ${r.start}%`;
        if (r.grade === 'F') return `≤ ${r.end}%`;
        if (r.start === r.end) return `${r.start}%`;
        return `${r.start}–${r.end}%`;
    }

    const api = { absoluteGradeFromPercent, getRelativeGradeRanges, relativeGradeFromScore, rangeLabel };
    root.ffRelative = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
