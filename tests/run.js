// Zero-dependency Inflex regression suite. Run with: node tests/run.js
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

function readRootFile(relPath) {
    return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

// Syntax check without spawning a child process (restricted sandboxes deny
// exec). V8 compiles the source here, which is the same parse `node --check`
// performs; ESM keywords are neutralised when the file is a module.
function assertParses(source, filename) {
    try {
        new vm.Script(source, { filename });
        return;
    } catch (err) {
        const esm = /Cannot use import statement outside a module|Unexpected token 'export'/.test(err.message);
        if (!esm) throw err;
        const asScript = source
            .replace(/\bexport\s+default\s+/g, 'const __default__ = ')
            .replace(/\bexport\s+(?=(?:class|function|const|let|var|async)\b)/g, '')
            .replace(/\bimport\s+[^;\n]*?from\s*['"][^'"]+['"]\s*;?/g, '')
            .replace(/\bimport\s*['"][^'"]+['"]\s*;?/g, '');
        new vm.Script(asScript, { filename });
    }
}

function approxEqual(actual, expected, eps = 1e-6, msg = '') {
    if (Math.abs(actual - expected) > eps) {
        throw new assert.AssertionError({
            message: `${msg}: expected ${expected} +/- ${eps}, got ${actual}`,
            actual,
            expected
        });
    }
}

const suites = [];
function suite(group, name, fn) {
    suites.push({ group, name, fn });
}

// ── 1. Syntax, JSON & Manifest Asset Checks ──────────────────────────────
function collectJsFiles(dir) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...collectJsFiles(full));
        else if (entry.isFile() && entry.name.endsWith('.js')) out.push(full);
    }
    return out;
}

suite('Build', 'All extension JS files in src/ parse cleanly', () => {
    const jsFiles = collectJsFiles(path.join(ROOT, 'src'));
    assert.ok(jsFiles.length > 0, 'expected JS files in src/');
    for (const file of jsFiles) {
        // In-process V8 compile: same parse as `node --check`, but it does not
        // need a child process (restricted sandboxes deny the spawn).
        assert.doesNotThrow(
            () => new vm.Script(fs.readFileSync(file, 'utf8'), { filename: file }),
            `syntax error in ${path.relative(ROOT, file)}`
        );
    }
});

suite('Build', 'manifest.json & ff-letter-messages.json are valid and assets exist', () => {
    const manifest = JSON.parse(readRootFile('manifest.json'));
    assert.strictEqual(manifest.manifest_version, 3);
    if (manifest.action && manifest.action.default_popup) {
        assert.ok(fs.existsSync(path.join(ROOT, manifest.action.default_popup)), `missing popup: ${manifest.action.default_popup}`);
    }
    if (manifest.background && manifest.background.service_worker) {
        assert.ok(fs.existsSync(path.join(ROOT, manifest.background.service_worker)), `missing service_worker: ${manifest.background.service_worker}`);
    }
    for (const iconPath of Object.values(manifest.icons || {})) {
        assert.ok(fs.existsSync(path.join(ROOT, iconPath)), `missing icon: ${iconPath}`);
    }
    for (const entry of manifest.content_scripts || []) {
        for (const f of [...(entry.js || []), ...(entry.css || [])]) {
            assert.ok(fs.existsSync(path.join(ROOT, f)), `missing content_script asset: ${f}`);
        }
    }
    for (const entry of manifest.web_accessible_resources || []) {
        for (const r of entry.resources || []) {
            if (!r.includes('*')) {
                assert.ok(fs.existsSync(path.join(ROOT, r)), `missing web_accessible_resource: ${r}`);
            }
        }
    }
    const letterData = JSON.parse(readRootFile('assets/data/ff-letter-messages.json'));
    assert.ok(Array.isArray(letterData.TIERS) && letterData.TIERS.length > 0, 'TIERS must be non-empty');
});

suite('Build', 'every @font-face URL uses the extension prefix and the font file exists', () => {
    const cssDir = path.join(ROOT, 'src/content');
    const css = fs.readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readRootFile('src/content/' + f)).join('\n');
    const blocks = css.match(/@font-face\s*\{[^}]*\}/g) || [];
    assert.ok(blocks.length >= 5, `expected at least 5 @font-face blocks across stylesheets, found ${blocks.length}`);
    for (const block of blocks) {
        const urls = [...block.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)].map(m => m[1]);
        assert.ok(urls.length > 0, '@font-face block missing url()');
        for (const u of urls) {
            const prefix = 'chrome-extension://__MSG_@@extension_id__/';
            assert.ok(u.startsWith(prefix), `@font-face URL must use extension prefix, got: ${u}`);
            const rel = u.slice(prefix.length);
            assert.ok(fs.existsSync(path.join(ROOT, rel)), `missing font asset referenced by a stylesheet: ${rel}`);
        }
    }
});

suite('Build', 'styles.css defines --danger-color in light and dark mode', () => {
    const css = readRootFile('src/content/styles.css');
    assert.ok(css.includes('--danger-color: #dc2626'), 'styles.css must define light --danger-color');
    assert.ok(css.includes('--danger-color: #F87171'), 'styles.css must define dark --danger-color');
});

// ── 2. Marks & Weightage Reconciliation Tests ────────────────────────────
const contentJs = readRootFile('src/content/content.js');

function loadWeightHelpers() {
    const startIdx = contentJs.indexOf('function applyBestOfNPreprocessing(marksData)');
    const endIdx = contentJs.indexOf('function renderMarksDashboard(');
    if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
        throw new Error('Could not locate weight helper block in content.js');
    }
    const sandbox = { Math, Map, Set, Array, Number, console };
    vm.createContext(sandbox);
    vm.runInContext(contentJs.slice(startIdx, endIdx), sandbox);
    return sandbox;
}

const wHelpers = loadWeightHelpers();
function runMarksPipeline(marksData) {
    wHelpers.applyBestOfNPreprocessing(marksData);
    wHelpers.reconcileCategoryWeights(marksData);
    return marksData.map(c => wHelpers.computeCourseStats(c));
}

suite('Marks', '1a. Exact 49.94 course reconciles to 50.00 (Tier 1 givenWeightage=15)', () => {
    const course = {
        courseName: 'SS1001 Understanding of Holy Quran',
        categories: [
            { name: 'Assignment', givenWeightage: 5, items: [{ label: '1', weight: 5, obtained: 20, total: 20, avg: 19.95 }] },
            { name: 'Quiz', givenWeightage: 5, items: [{ label: '1', weight: 5, obtained: 18, total: 18, avg: 17.78 }] },
            { name: 'Home Work', givenWeightage: 10, items: [{ label: '1', weight: 10, obtained: 20, total: 20, avg: 19.3 }] },
            {
                name: 'Sessional-I',
                givenWeightage: 15,
                items: [
                    { label: '1', weight: 1.87, obtained: 24, total: 24, avg: 22.7 },
                    { label: '2', weight: 1.87, obtained: 20, total: 20, avg: 15.8 },
                    { label: '3', weight: 1.87, obtained: 20, total: 20, avg: 14.1 },
                    { label: '4', weight: 1.87, obtained: 10, total: 10, avg: 8.9 },
                    { label: '5', weight: 1.87, obtained: 6, total: 6, avg: 5.5 },
                    { label: '6', weight: 1.87, obtained: 10, total: 10, avg: 7.1 },
                    { label: '7', weight: 1.87, obtained: 20, total: 20, avg: 15.2 },
                    { label: '8', weight: 1.87, obtained: 10, total: 10, avg: 8.3 }
                ]
            },
            {
                name: 'Sessional-II',
                givenWeightage: 15,
                items: Array.from({ length: 7 }, (_, i) => ({
                    label: String(i + 1), weight: 2.14, obtained: 10, total: 10, avg: 8
                }))
            }
        ]
    };
    const [stats] = runMarksPipeline([course]);
    approxEqual(stats.gradedWeight, 50, 1e-9, 'gradedWeight');
    approxEqual(stats.avgGradedWeight, 50, 1e-9, 'avgGradedWeight');
    approxEqual(stats.ungradedWeight, 50, 1e-9, 'ungradedWeight');
    approxEqual(stats.totalObtained, 50, 1e-9, 'totalObtained');
    approxEqual(stats.overallPct, 100, 1e-9, 'overallPct');
    assert.strictEqual(stats.isFullyGraded, false);

    course.categories.push({
        name: 'Final Exam',
        givenWeightage: 50,
        items: [{ label: '1', weight: 50, obtained: 90, total: 100, avg: 75 }]
    });
    const [fullStats] = runMarksPipeline([course]);
    approxEqual(fullStats.gradedWeight, 100, 1e-9, 'full gradedWeight');
    approxEqual(fullStats.ungradedWeight, 0, 1e-9, 'full ungradedWeight');
    assert.strictEqual(fullStats.isFullyGraded, true);
});

suite('Marks', '1b. Exact 49.94 course reconciles to 50.00 (Tier 2 truncated/missing Total)', () => {
    const course = {
        courseName: 'SS1001 Understanding of Holy Quran',
        categories: [
            { name: 'Assignment', items: [{ label: '1', weight: 5, obtained: 20, total: 20, avg: 19 }] },
            { name: 'Quiz', items: [{ label: '1', weight: 5, obtained: 18, total: 18, avg: 17 }] },
            { name: 'Home Work', items: [{ label: '1', weight: 10, obtained: 20, total: 20, avg: 19 }] },
            {
                name: 'Sessional-I',
                givenWeightage: 14.96,
                items: Array.from({ length: 8 }, (_, i) => ({
                    label: String(i + 1), weight: 1.87, obtained: 10, total: 10, avg: 8
                }))
            },
            {
                name: 'Sessional-II',
                items: Array.from({ length: 7 }, (_, i) => ({
                    label: String(i + 1), weight: 2.14, obtained: 10, total: 10, avg: 8
                }))
            }
        ]
    };
    const [stats] = runMarksPipeline([course]);
    approxEqual(stats.gradedWeight, 50, 1e-9, 'Tier 2 gradedWeight');
    approxEqual(stats.avgGradedWeight, 50, 1e-9, 'Tier 2 avgGradedWeight');
    approxEqual(stats.ungradedWeight, 50, 1e-9, 'Tier 2 ungradedWeight');
    approxEqual(stats.overallPct, 100, 1e-9, 'Tier 2 overallPct');
});

suite('Marks', '2. FLEX Total.Obtained Marks 5dp roll-up (11.42833 + 14.33333)', () => {
    const course = {
        courseName: 'CS2001 Data Structures',
        categories: [
            {
                name: 'Sessional-I',
                givenWeightage: 15,
                givenObtained: 11.42833,
                items: [
                    { label: '1', weight: 3.7, obtained: 9, total: 10, avg: 7.01 },
                    { label: '2', weight: 5.65, obtained: 10.5, total: 15, avg: 8.36 },
                    { label: '3', weight: 5.65, obtained: 11, total: 15, avg: 7.1 }
                ]
            },
            {
                name: 'Sessional-II',
                givenWeightage: 15,
                givenObtained: 14.33333,
                items: [
                    { label: '1', weight: 5, obtained: 15, total: 15, avg: 12.24 },
                    { label: '2', weight: 5, obtained: 15, total: 15, avg: 9.96 },
                    { label: '3', weight: 5, obtained: 13, total: 15, avg: 9.42 }
                ]
            }
        ]
    };
    const [stats] = runMarksPipeline([course]);
    approxEqual(stats.gradedWeight, 30, 1e-9);
    approxEqual(stats.totalObtained, 11.42833 + 14.33333, 1e-9);
});

suite('Marks', '3. Overshoot equal weights (6 x 1.67 = 10.02 -> 10.00)', () => {
    const course = {
        courseName: 'CS1001',
        categories: [{
            name: 'Quiz',
            items: Array.from({ length: 6 }, (_, i) => ({
                label: String(i + 1), weight: 1.67, obtained: 10, total: 10, avg: 5
            }))
        }]
    };
    const [stats] = runMarksPipeline([course]);
    approxEqual(stats.gradedWeight, 10, 1e-9);
    approxEqual(stats.totalObtained, 10, 1e-9);
});

suite('Marks', '4. Unequal weights with givenWeightage=15 (3.33 + 5 + 6.66 = 14.99)', () => {
    const course = {
        courseName: 'CS1002',
        categories: [{
            name: 'Sessional-I',
            givenWeightage: 15,
            items: [
                { label: '1', weight: 3.33, obtained: 10, total: 10, avg: 7 },
                { label: '2', weight: 5, obtained: 15, total: 15, avg: 10 },
                { label: '3', weight: 6.66, obtained: 20, total: 20, avg: 14 }
            ]
        }]
    };
    const [stats] = runMarksPipeline([course]);
    const items = course.categories[0].items;
    assert.strictEqual(items[1]._effectiveWeight, undefined);
    approxEqual(wHelpers.getItemWeight(items[0]), 10 / 3, 1e-9);
    approxEqual(wHelpers.getItemWeight(items[2]), 20 / 3, 1e-9);
    approxEqual(stats.gradedWeight, 15, 1e-9);
    approxEqual(stats.totalObtained, 15, 1e-9);
});

suite('Marks', '5. Unequal weights without givenWeightage (3.33 + 5 + 6.66 = 14.99)', () => {
    const course = {
        courseName: 'CS1003',
        categories: [{
            name: 'Sessional-I',
            items: [
                { label: '1', weight: 3.33, obtained: 10, total: 10, avg: 7 },
                { label: '2', weight: 5, obtained: 15, total: 15, avg: 10 },
                { label: '3', weight: 6.66, obtained: 20, total: 20, avg: 14 }
            ]
        }]
    };
    const [stats] = runMarksPipeline([course]);
    assert.strictEqual(course.categories[0].items[1]._effectiveWeight, undefined);
    approxEqual(stats.gradedWeight, 15, 1e-9);
});

suite('Marks', '6. Exact fractional weights remain untouched', () => {
    const course = {
        courseName: 'CS1004',
        categories: [
            {
                name: 'Quiz',
                items: [
                    { label: '1', weight: 1.25, obtained: 10, total: 10, avg: 8 },
                    { label: '2', weight: 1.25, obtained: 10, total: 10, avg: 8 }
                ]
            },
            {
                name: 'Assignment',
                items: [
                    { label: '1', weight: 1.25, obtained: 10, total: 10, avg: 8 },
                    { label: '2', weight: 3.7, obtained: 10, total: 10, avg: 8 }
                ]
            }
        ]
    };
    const [stats] = runMarksPipeline([course]);
    course.categories.forEach(cat => cat.items.forEach(i => assert.strictEqual(i._effectiveWeight, undefined)));
    approxEqual(stats.gradedWeight, 7.45, 1e-9);
});

suite('Marks', '7. Negative false-positive guards (1.99x2, 2+2.99, incomplete uploads)', () => {
    const course = {
        courseName: 'CS1005',
        categories: [
            { name: 'CatA', items: [{ label: '1', weight: 1.99, obtained: 5, total: 10 }, { label: '2', weight: 1.99, obtained: 5, total: 10 }] },
            { name: 'CatB', items: [{ label: '1', weight: 2, obtained: 5, total: 10 }, { label: '2', weight: 2.99, obtained: 5, total: 10 }] },
            { name: 'CatC', givenWeightage: 15, items: Array.from({ length: 5 }, (_, i) => ({ label: String(i + 1), weight: 2.14, obtained: 10, total: 10 })) },
            { name: 'CatD', givenWeightage: 15, items: [{ label: '1', weight: 3.33, obtained: 10, total: 10 }, { label: '2', weight: 5, obtained: 10, total: 10 }] }
        ]
    };
    const [stats] = runMarksPipeline([course]);
    course.categories.forEach(cat => cat.items.forEach(i => assert.strictEqual(i._effectiveWeight, undefined)));
    approxEqual(stats.gradedWeight, 3.98 + 4.99 + 10.70 + 8.33, 1e-9);
});

suite('Marks', '8. Partial grading (5 of 7 graded in Sessional-II)', () => {
    const course = {
        courseName: 'CS1006',
        categories: [{
            name: 'Sessional-II',
            givenWeightage: 15,
            items: Array.from({ length: 7 }, (_, i) => ({
                label: String(i + 1), weight: 2.14, obtained: i < 5 ? 10 : null, total: 10, avg: i < 5 ? 8 : null
            }))
        }]
    };
    const [stats] = runMarksPipeline([course]);
    approxEqual(stats.gradedWeight, 5 * (15 / 7), 1e-9);
    approxEqual(stats.categoryStats.get(course.categories[0]).catTotalWeight, 15, 1e-9);
});

suite('Marks', '9a. Best-of-N fractional weights (4 graded -> lowest dropped, sum=10)', () => {
    const course = {
        courseName: 'CS1007',
        categories: [{
            name: 'Quiz',
            givenWeightage: 10,
            items: [
                { label: '1', weight: 3.33, obtained: 10, total: 10, avg: 8 },
                { label: '2', weight: 3.33, obtained: 2, total: 10, avg: 8 },
                { label: '3', weight: 3.33, obtained: 8, total: 10, avg: 8 },
                { label: '4', weight: 3.33, obtained: 9, total: 10, avg: 8 }
            ]
        }]
    };
    const [stats] = runMarksPipeline([course]);
    assert.strictEqual(course.categories[0].items[1]._isDropped, true);
    approxEqual(stats.gradedWeight, 10, 1e-9);
    approxEqual(stats.totalObtained, (1 + 0.8 + 0.9) * (10 / 3), 1e-9);
});

suite('Marks', '9b. Best-of-N fractional weights (3 graded, 1 ungraded -> sum=10)', () => {
    const course = {
        courseName: 'CS1007B',
        categories: [{
            name: 'Quiz',
            givenWeightage: 10,
            items: [
                { label: '1', weight: 3.33, obtained: 10, total: 10 },
                { label: '2', weight: 3.33, obtained: 10, total: 10 },
                { label: '3', weight: 3.33, obtained: 10, total: 10 },
                { label: '4', weight: 3.33, obtained: null, total: 10 }
            ]
        }]
    };
    const [stats] = runMarksPipeline([course]);
    approxEqual(stats.gradedWeight, 10, 1e-9);
});

suite('Marks', '10. Bonus marks (11/10 on 5 wt with givenObtained=5.5)', () => {
    const course = {
        courseName: 'CS1008',
        categories: [{
            name: 'Assignment',
            givenWeightage: 5,
            givenObtained: 5.5,
            items: [{ label: '1', weight: 5, obtained: 11, total: 10, avg: 8 }]
        }]
    };
    const [stats] = runMarksPipeline([course]);
    approxEqual(stats.totalObtained, 5.5, 1e-9);
    approxEqual(stats.gradedWeight, 5, 1e-9);
    approxEqual(stats.overallPct, 110, 1e-9);
});

suite('Marks', '11. Placeholder 0/0 row skipped consistently', () => {
    const course = {
        courseName: 'CS1009',
        categories: [{
            name: 'Assignment',
            items: [
                { label: '1', weight: 5, obtained: 10, total: 10 },
                { label: '2', weight: 5, obtained: 0, total: 0 }
            ]
        }]
    };
    const [stats] = runMarksPipeline([course]);
    approxEqual(stats.gradedWeight, 5, 1e-9);
    approxEqual(stats.totalObtained, 5, 1e-9);
    approxEqual(stats.overallPct, 100, 1e-9);
});

suite('Marks', '12. Large item count (35 x 0.28 = 9.80 -> 10.00)', () => {
    const makeCourse = (withGiven) => ({
        courseName: 'CS1010',
        categories: [{
            name: 'Labs',
            ...(withGiven ? { givenWeightage: 10 } : {}),
            items: Array.from({ length: 35 }, (_, i) => ({
                label: String(i + 1), weight: 0.28, obtained: 10, total: 10
            }))
        }]
    });
    approxEqual(runMarksPipeline([makeCourse(true)])[0].gradedWeight, 10, 1e-9);
    approxEqual(runMarksPipeline([makeCourse(false)])[0].gradedWeight, 10, 1e-9);
});

suite('Marks', '13. Partial Class Average availability (7 of 8 items have avg)', () => {
    const course = {
        courseName: 'CS1011',
        categories: [{
            name: 'Sessional-I',
            givenWeightage: 15,
            items: Array.from({ length: 8 }, (_, i) => ({
                label: String(i + 1), weight: 1.87, obtained: 10, total: 10, avg: i < 7 ? 8 : null
            }))
        }]
    };
    const [stats] = runMarksPipeline([course]);
    approxEqual(stats.gradedWeight, 15, 1e-9);
    approxEqual(stats.avgGradedWeight, 7 * 1.875, 1e-9);
});

suite('Marks', '14. givenObtained conflict guard preserves 100.00% for full marks', () => {
    const course = {
        courseName: 'CS1012',
        categories: [{
            name: 'Sessional-I',
            givenWeightage: 15,
            givenObtained: 14.96,
            items: Array.from({ length: 8 }, (_, i) => ({
                label: String(i + 1), weight: 1.87, obtained: 10, total: 10
            }))
        }]
    };
    const [stats] = runMarksPipeline([course]);
    approxEqual(stats.totalObtained, 15, 1e-9);
    approxEqual(stats.overallPct, 100, 1e-9);
});

suite('Marks', '15. Merged duplicate tables mismatch safely rejected', () => {
    const course = {
        courseName: 'CS1013',
        categories: [{
            name: 'Quiz',
            givenWeightage: 10,
            givenObtained: 8.5,
            items: [
                { label: '1', weight: 3, obtained: 10, total: 10 },
                { label: '2', weight: 7, obtained: 10, total: 10 },
                { label: '3', weight: 5, obtained: 8, total: 10 }
            ]
        }]
    };
    const [stats] = runMarksPipeline([course]);
    approxEqual(stats.gradedWeight, 15, 1e-9);
    approxEqual(stats.totalObtained, 14, 1e-9);
});

suite('Marks', '16. Idempotency across repeated calls & Best-of-N score updates', () => {
    const course = {
        courseName: 'CS1014',
        categories: [{
            name: 'Quiz',
            givenWeightage: 10,
            items: [
                { label: '1', weight: 3.33, obtained: 10, total: 10 },
                { label: '2', weight: 3.33, obtained: 2, total: 10 },
                { label: '3', weight: 3.33, obtained: 8, total: 10 },
                { label: '4', weight: 3.33, obtained: 9, total: 10 }
            ]
        }]
    };
    const [s1] = runMarksPipeline([course]);
    const [s2] = runMarksPipeline([course]);
    approxEqual(s1.gradedWeight, s2.gradedWeight, 1e-9);
    approxEqual(s1.totalObtained, s2.totalObtained, 1e-9);

    course.categories[0].items[1].obtained = 10;
    const [s3] = runMarksPipeline([course]);
    assert.strictEqual(course.categories[0].items[1]._isDropped, undefined);
    assert.strictEqual(course.categories[0].items[2]._isDropped, true);
    approxEqual(s3.totalObtained, (1 + 1 + 0.9) * (10 / 3), 1e-9);
    course.categories[0].items.forEach(i => assert.strictEqual(i.weight, 3.33));
});

// ── 3. CGPA Planner & Color Scale Tests ──────────────────────────────────
function loadCgpaHelpers() {
    const s1a = contentJs.indexOf('const NON_GPA_GRADES =');
    const s1b = contentJs.indexOf('function mountRoot()');
    const s2a = contentJs.indexOf('function normalizeCourseCode(raw)');
    const s2b = contentJs.indexOf('function extractCreditHoursFromDoc(doc)');
    const s3a = contentJs.indexOf('function getGpaTierStyle(gpa)');
    const s3b = contentJs.indexOf('function recalculateSemesterGpa(');
    if ([s1a, s1b, s2a, s2b, s3a, s3b].some(i => i === -1)) {
        throw new Error('Could not locate CGPA helper slices in content.js');
    }
    const sandbox = {
        Math, Set, Map, Array, Object, Number, String, Boolean, Date, console,
        chrome: { storage: { local: { set: () => {}, get: () => {} } } },
        window: { dispatchEvent: () => {} },
        document: { documentElement: { classList: { contains: () => true } } },
        CustomEvent: function () {}
    };
    vm.createContext(sandbox);
    vm.runInContext([
        contentJs.slice(s1a, s1b),
        contentJs.slice(s2a, s2b),
        contentJs.slice(s3a, s3b)
    ].join('\n'), sandbox);
    return sandbox;
}

const cgpa = loadCgpaHelpers();

suite('CGPA', '1. Mid-degree projection (45 Cr @ 3.54 + 15 Cr sem)', () => {
    const prior = [];
    for (let i = 1; i <= 5; i++) prior.push({ code: `CS100${i}`, grade: 'A', points: '4.00', crhrs: '3' });
    for (let i = 1; i <= 5; i++) prior.push({ code: `CS110${i}`, grade: 'B+', points: '3.33', crhrs: '3' });
    for (let i = 1; i <= 5; i++) prior.push({ code: `CS120${i}`, grade: 'B+', points: '3.29', crhrs: '3' });
    const baseline = cgpa.buildCgpaBaselineFromCourseList(prior);
    approxEqual(baseline.totalCrHrs, 45, 1e-9);

    const sem = [
        { code: 'CS2001', cr: 3, selectedGpa: 4.00 },
        { code: 'CS2002', cr: 3, selectedGpa: 3.00 },
        { code: 'CS2003', cr: 3, selectedGpa: 3.33 },
        { code: 'CS2004', cr: 3, selectedGpa: 3.67 },
        { code: 'CS2005', cr: 3, selectedGpa: 3.33 }
    ];
    const proj = cgpa.computeCgpaProjection(sem, baseline);
    approxEqual(proj.semGpa, 3.466, 1e-6);
    approxEqual(proj.projectedCgpa, (159.3 + 51.99) / 60, 1e-6);
    assert.strictEqual(proj.delta, -0.02);
});

suite('CGPA', '2. Repeat course replaces prior attempt instead of double-counting', () => {
    const baseline = cgpa.buildCgpaBaselineFromCourseList([
        { code: 'CS1001', grade: 'A', points: '4.00', crhrs: '3' },
        { code: 'CS1005', grade: 'D', points: '1.00', crhrs: '3' }
    ]);
    const proj = cgpa.computeCgpaProjection([
        { code: 'CS1005', cr: 3, selectedGpa: 3.00 },
        { code: 'CS2001', cr: 3, selectedGpa: 4.00 }
    ], baseline);
    approxEqual(proj.projectedCgpa, 33 / 9, 1e-6);
    assert.strictEqual(proj.delta, 1.17);
});

suite('CGPA', '3. Past finalized semester gives exact unchanged CGPA', () => {
    const baseline = cgpa.buildCgpaBaselineFromCourseList([
        { code: 'CS1001', grade: 'A', points: '4.00', crhrs: '3' },
        { code: 'CS1002', grade: 'B', points: '3.00', crhrs: '3' },
        { code: 'CS2001', grade: 'A-', points: '3.67', crhrs: '3' }
    ]);
    const proj = cgpa.computeCgpaProjection([
        { code: 'CS1001', cr: 3, selectedGpa: 4.00 },
        { code: 'CS1002', cr: 3, selectedGpa: 3.00 }
    ], baseline);
    approxEqual(proj.projectedCgpa, proj.priorCgpa, 1e-9);
    assert.strictEqual(proj.delta, 0);
});

suite('CGPA', '4. First-semester freshman (0 prior credits)', () => {
    const baseline = cgpa.buildCgpaBaselineFromCourseList([{ code: 'CS1001', grade: '-', points: '0', crhrs: '3' }]);
    assert.strictEqual(baseline.totalCrHrs, 0);
    const proj = cgpa.computeCgpaProjection([
        { code: 'CS1001', cr: 3, selectedGpa: 3.67 },
        { code: 'MT1001', cr: 3, selectedGpa: 3.33 }
    ], baseline);
    assert.strictEqual(proj.isFirstSem, true);
    approxEqual(proj.projectedCgpa, proj.semGpa, 1e-9);
    assert.strictEqual(proj.delta, null);
});

suite('CGPA', '5. Missing baseline returns hasBaseline=false gracefully', () => {
    const proj = cgpa.computeCgpaProjection([{ code: 'CS1001', cr: 3, selectedGpa: 4.00 }], null);
    assert.strictEqual(proj.hasBaseline, false);
    approxEqual(proj.semGpa, 4.00, 1e-9);
});

suite('CGPA', '6. Non-GPA exclusions (NC/S/U/W/I/-) & gradeToPoints fallback', () => {
    const baseline = cgpa.buildCgpaBaselineFromCourseList([
        { code: 'SS1001', grade: 'S', points: '', crhrs: '2', type: 'Non-Credit' },
        { code: 'CS1002', grade: 'W', points: '0', crhrs: '3' },
        { code: 'CS1003', grade: 'I', points: '', crhrs: '3' },
        { code: 'CS1004', grade: '-', points: '', crhrs: '3' },
        { code: 'CS1005', grade: 'A-', points: '', crhrs: '3' },
        { code: 'CS1006', grade: 'F', points: '0', crhrs: '3' }
    ]);
    assert.strictEqual(baseline.totalCrHrs, 6);
    approxEqual(baseline.totalPoints / baseline.totalCrHrs, (3.67 * 3) / 6, 1e-9);
});

suite('CGPA', '7. Repeated course across past semesters keeps latest attempt', () => {
    const baseline = cgpa.buildCgpaBaselineFromCourseList([
        { code: 'CS1001', grade: 'F', points: '0.00', crhrs: '3' },
        { code: 'CS1001', grade: 'B+', points: '3.33', crhrs: '3' }
    ]);
    assert.strictEqual(baseline.totalCrHrs, 3);
    approxEqual(baseline.totalPoints, 3.33 * 3, 1e-9);
});

suite('CGPA', '8. 8-tier color & glow scale across dark and light mode', () => {
    cgpa.document.documentElement.classList.contains = () => true;
    assert.strictEqual(cgpa.getGpaTierStyle(4.00).color, '#FFD700');
    assert.ok(cgpa.getGpaTierStyle(4.00).shadow.length > 0);
    assert.strictEqual(cgpa.getGpaTierStyle(3.70).color, '#F59E0B');
    assert.strictEqual(cgpa.getGpaTierStyle(3.50).color, '#059669');
    assert.strictEqual(cgpa.getGpaTierStyle(3.00).color, '#34D399');
    assert.strictEqual(cgpa.getGpaTierStyle(2.50).color, '#3B82F6');
    assert.strictEqual(cgpa.getGpaTierStyle(2.00).color, '#EAB308');
    assert.strictEqual(cgpa.getGpaTierStyle(1.99).color, '#EF4444');

    cgpa.document.documentElement.classList.contains = () => false;
    assert.strictEqual(cgpa.getGpaTierStyle(4.00).color, '#B45309');
    assert.strictEqual(cgpa.getGpaTierStyle(3.70).color, '#D97706');
    assert.strictEqual(cgpa.getGpaTierStyle(3.50).color, '#047857');
    assert.strictEqual(cgpa.getGpaTierStyle(3.00).color, '#16A34A');
    assert.strictEqual(cgpa.getGpaTierStyle(2.50).color, '#2563EB');
    assert.strictEqual(cgpa.getGpaTierStyle(2.00).color, '#CA8A04');
    assert.strictEqual(cgpa.getGpaTierStyle(1.99).color, '#DC2626');
});

// ── 4. Attendance Tier & 100% Green Messages Tests ───────────────────────
function loadAttendanceHelpers() {
    const attJs = readRootFile('src/content/ff-attendance.js');
    const start = attJs.indexOf('const DESI_WARNS');
    const end = attJs.indexOf('// ── Build and inject');
    if (start === -1 || end === -1 || end <= start) {
        throw new Error('Could not locate attendance helper block in ff-attendance.js');
    }
    const sandbox = { Math, console };
    vm.createContext(sandbox);
    vm.runInContext(attJs.slice(start, end), sandbox);
    return sandbox;
}

const att = loadAttendanceHelpers();

suite('Attendance', '1. 100% attendance green tier & non-repeating click-to-roll', () => {
    const tDark = att.getAttendanceTier(0, 6, 9, true, true);
    assert.strictEqual(tDark.tierKey, 'perfect');
    assert.strictEqual(tDark.danger, false);
    assert.strictEqual(tDark.tierClass, 'tier-perfect');

    const tLight = att.getAttendanceTier(0, 6, 9, false, true);
    assert.strictEqual(tLight.tierClass, 'tier-perfect');

    const tbl = {};
    const m1 = att.getWarningMessage(tbl, 0, 6, 9, false, true);
    const m2 = att.getWarningMessage(tbl, 0, 6, 9, true, true);
    assert.notStrictEqual(m1, m2);
    assert.ok(!m1.includes('{maxAbsents}') && !m2.includes('{maxAbsents}'));
});

suite('Attendance', '2. Unstarted course & shortage warning tiers behave correctly', () => {
    const tUnstarted = att.getAttendanceTier(0, 6, 9, true, false);
    assert.strictEqual(tUnstarted.danger, false);
    assert.strictEqual(tUnstarted.tierClass, 'tier-safe');

    const tWarn = att.getAttendanceTier(8, 6, 9, true, false);
    assert.strictEqual(tWarn.tierKey, 1);
    assert.strictEqual(tWarn.danger, true);
    assert.strictEqual(tWarn.tierClass, 'tier-warn');

    const tDrop = att.getAttendanceTier(10, 6, 9, true, false);
    assert.strictEqual(tDrop.tierKey, 'drop');
    assert.strictEqual(tDrop.danger, true);
    assert.strictEqual(tDrop.tierClass, 'tier-danger');
});

suite('Attendance', '3. Every lecture gets its own note: unique, stable, context-aware', () => {
    const rows = [];
    const pattern = 'PPPAPPPPPPAAPPPPPPPP-AP'.split('');
    pattern.forEach(ch => rows.push({ status: ch === '-' ? '' : ch, dur: 1.5 }));
    const opts = { seed: 'CS2009', warnAt: 6, maxAbsents: 9, isLab: false };
    const a = att.buildLectureNotes(rows, opts);
    const b = att.buildLectureNotes(rows, opts);
    assert.strictEqual(a.length, rows.length, 'one note per row');
    assert.deepStrictEqual(a.map(n => n.text), b.map(n => n.text), 'same seed → same notes');
    const marked = a.filter((n, i) => rows[i].status);
    const texts = marked.map(n => n.text);
    assert.strictEqual(new Set(texts).size, texts.length, 'no repeated line inside one course');
    assert.ok(a.every(n => !/\{n\}/.test(n.text)), 'placeholders are filled');
    // first marked row is the opener, comeback after an absence, unmarked row labelled
    assert.ok(vm.runInContext('LECTURE_NOTES', att).presentFirst.includes(a[0].text));
    assert.strictEqual(a[4].kind, 'return');
    assert.strictEqual(a[20].kind, 'unmarked');
    // presents and absents never share a line
    const presentTexts = new Set(a.filter((_, i) => rows[i].status === 'P').map(n => n.text));
    a.filter((_, i) => rows[i].status === 'A').forEach(n => assert.ok(!presentTexts.has(n.text)));
    // different course → different ordering
    const c = att.buildLectureNotes(rows, { ...opts, seed: 'MT1004' });
    assert.notDeepStrictEqual(a.map(n => n.text), c.map(n => n.text));
});

suite('Attendance', '4. Crossing the warning line and the limit is called out on that exact lecture', () => {
    const rows = 'AAAAPAAAAAA'.split('').map(st => ({ status: st, dur: 1 }));
    const notes = att.buildLectureNotes(rows, { seed: 'X', warnAt: 6, maxAbsents: 9 });
    // absent hours reach 6 on the 7th row (index 6) and exceed 9 on index 10
    assert.strictEqual(notes[6].kind, 'warn');
    assert.strictEqual(notes[10].kind, 'limit');
    assert.ok(notes.filter(n => n.kind === 'limit').length === 1);
});

// ── FlexPro ports (cases generated from the app's own Dart tests) ─────────
suite('FlexPro', 'Relative grading matches grade_calculator_test.dart (81 cases)', () => {
    const rel = require(path.join(ROOT, 'src/content/ff-relative.js'));
    const cases = [
        [29, 40, 'F'],
        [30, 40, 'C-'],
        [33, 40, 'C'],
        [38, 40, 'C+'],
        [43, 40, 'B-'],
        [48, 40, 'B'],
        [53, 40, 'B+'],
        [58, 40, 'A-'],
        [65, 40, 'A'],
        [70, 40, 'A+'],
        [29, 46, 'F'],
        [30, 46, 'D+'],
        [34, 46, 'C-'],
        [39, 46, 'C'],
        [44, 46, 'C+'],
        [49, 46, 'B-'],
        [54, 46, 'B'],
        [59, 46, 'B+'],
        [64, 46, 'A-'],
        [69, 46, 'A'],
        [74, 46, 'A+'],
        [29, 53, 'F'],
        [30, 53, 'D'],
        [31, 53, 'D+'],
        [36, 53, 'C-'],
        [41, 53, 'C'],
        [46, 53, 'C+'],
        [51, 53, 'B-'],
        [56, 53, 'B'],
        [61, 53, 'B+'],
        [66, 53, 'A-'],
        [71, 53, 'A'],
        [76, 53, 'A+'],
        [31, 59, 'F'],
        [32, 59, 'D'],
        [37, 59, 'D+'],
        [42, 59, 'C-'],
        [47, 59, 'C'],
        [52, 59, 'C+'],
        [57, 59, 'B-'],
        [62, 59, 'B'],
        [67, 59, 'B+'],
        [72, 59, 'A-'],
        [77, 59, 'A'],
        [82, 59, 'A+'],
        [35, 68, 'F'],
        [36, 68, 'D'],
        [41, 68, 'D+'],
        [46, 68, 'C-'],
        [51, 68, 'C'],
        [56, 68, 'C+'],
        [61, 68, 'B-'],
        [66, 68, 'B'],
        [71, 68, 'B+'],
        [76, 68, 'A-'],
        [81, 68, 'A'],
        [86, 68, 'A+'],
        [42, 75, 'F'],
        [43, 75, 'D'],
        [48, 75, 'D+'],
        [53, 75, 'C-'],
        [58, 75, 'C'],
        [63, 75, 'C+'],
        [68, 75, 'B-'],
        [73, 75, 'B'],
        [78, 75, 'B+'],
        [83, 75, 'A-'],
        [88, 75, 'A'],
        [93, 75, 'A+'],
        [49, 84, 'F'],
        [50, 84, 'D'],
        [57, 84, 'D+'],
        [62, 84, 'C-'],
        [67, 84, 'C'],
        [72, 84, 'C+'],
        [77, 84, 'B-'],
        [82, 84, 'B'],
        [87, 84, 'B+'],
        [89, 84, 'B+'],
        [90, 84, 'A'],
        [95, 84, 'A+']
    ];
    cases.forEach(([score, mca, want]) => {
        assert.strictEqual(rel.relativeGradeFromScore(score, mca), want, `score ${score} @ MCA ${mca}`);
    });
    [[90, 'A+'], [49, 'F']].forEach(([s, g]) => assert.strictEqual(rel.absoluteGradeFromPercent(s), g));
    // MCA 40: D and D+ unused, A at 65
    const r40 = rel.getRelativeGradeRanges(40);
    assert.strictEqual(r40.find(r => r.grade === 'D').active, false);
    assert.strictEqual(r40.find(r => r.grade === 'A').start, 65);
});

suite('FlexPro', 'Timetable section tokens and title abbreviations match timetable_parser_test.dart', () => {
    const tt = require(path.join(ROOT, 'src/content/ff-fast-timetable.js'));
    [
        ['AI Lab', 'Artificial Intelligence Lab', true],
        ['AI Lab', 'Artificial Intelligence - Lab', true],
        ['AI Lab', 'Artificial Intelligence', false],
        ['AI', 'Artificial Intelligence Lab', false],
        ['Applied HCI', 'Applied Human Computer Interaction', true],
        ['Applied HCI', 'Human Computer Interaction', false],
        ['HCI', 'Applied Human Computer Interaction', false],
        ['HCI', 'Human Computer Interaction', true],
        ['Applied ML', 'Applied Human Computer Interaction', false],
        ['Adv CN', 'Advanced Computer Networks', true],
        ['CN', 'Advanced Computer Networks', false],
        ['Adv CN', 'Computer Networks', false],
        ['CN', 'Computer Networks', true],
        ['Intro to DS', 'Introduction to Data Science', true],
        ['DS', 'Introduction to Data Science', false],
        ['Intro to DS', 'Data Structures', false],
        ['Web Pro', 'Web Programming', true],
        ['Web Pro', 'Web Engineering', true]
    ].forEach(([a, t, want]) => assert.strictEqual(tt.abbrMatchesTitle(a, t), want, `${a} vs ${t}`));
    [
        ['BCS-7B', 'BCS-7B', true],
        ['BCS-7A', 'BCS-7B', false],
        ['BCS-7B/9B', 'BCS-7B', true],
        ['BCS-7B/9B', 'BCS-9B', true],
        ['BCS-7B/9B', 'BCS-7A', false],
        ['BCS-7A,7B', 'BCS-7B', true],
        ['BCS-7A,7B', 'BCS-7A', true],
        ['BCS-5A & 5B', 'BCS-5B', true],
        ['BCS-5A & 5B', 'BCS-5A', true],
        ['BCS-1A1/3A1', 'BCS-1A1', true],
        ['BCS-1A1/3A1', 'BCS-3A1', true],
        ['BCS-1A1/3A1', 'BCS-1A', false],
        ['BCS-3A/5A', 'BCS-3A', true],
        ['BCS-3A/5A', 'BCS-5A', true],
        ['BDS-7A/BSE-9A', 'BDS-7A', true],
        ['BDS-7A/BSE-9A', 'BSE-9A', true],
        ['BDS-7A/BSE-9A', 'BDS-9A', false],
        ['BDS-7A/BSE-9A', 'BSE-7A', false],
        ['BCS-7B', 'bcs 7b', true],
        ['BCS-7B', 'bcs7b', true]
    ].forEach(([f, s, want]) => assert.strictEqual(tt.sectionMatches(f, s), want, `${f} / ${s}`));
});

suite('FlexPro', 'Official grid: merged cells give exact class length, periods come from the header', () => {
    const tt = require(path.join(ROOT, 'src/content/ff-fast-timetable.js'));
    const pad = (n) => Array(n).fill('');
    const header = ['Periods', ...pad(4), '08:30-10:00', ...pad(8), '10:00-11:30', ...pad(8), '11:30-13:00', ...pad(8)];
    const row1 = ['Mon', 'F-201', ...pad(3), 'DS (BCS-3A): Saira', ...pad(8), '', ...pad(17)];
    const row2 = ['', 'Lab-14', ...pad(3), 'DS Lab (BCS-3A/3B): Marwa', ...pad(25)];
    const sheets = [
        { name: 'Combined TT', rows: [['FAST'], ['Codes'], header, ['Days', 'Room'], row1, row2], merges: [{ r0: 4, c0: 5, r1: 4, c1: 12 }, { r0: 5, c0: 5, r1: 5, c1: 21 }] },
        { name: 'CS', rows: [['Computer Science'], ['Code', 'Course Title', 'Section', 'Instructor Name', 'Credit Hours', 'Offered for', 'Category', 'Pre-Req', 'Course Short Title'],
            ['CS2001', 'Data Structures', 'BCS-3A', 'Ms. Saira', '3', '', '', '', 'DS'],
            ['CL2001', 'Data Structures - Lab', 'BCS-3A', 'Ms. Marwa', '1', '', '', '', 'DS Lab']] }
    ];
    const out = tt.parseFastWorkbook(sheets);
    assert.ok(out, 'FAST workbook detected');
    assert.strictEqual(out.entries.length, 2);
    const lec = out.entries.find(e => e.room === 'F-201');
    assert.deepStrictEqual([lec.day, lec.start, lec.end, lec.code, lec.course], ['Mon', '08:30', '09:50', 'CS2001', 'Data Structures']);
    const lab = out.entries.find(e => e.room === 'Lab-14');
    assert.deepStrictEqual([lab.start, lab.end, lab.code], ['08:30', '11:20', 'CL2001']);
    assert.deepStrictEqual(out.sections, ['BCS-3A', 'BCS-3B']);
    assert.strictEqual(tt.entriesForSections(out.entries, ['bcs 3b']).length, 1);
    assert.strictEqual(out.periods.length, 3);
});

suite('FlexPro', 'Exam date sheet: slots from the header, 12h afternoon slots, Excel serial dates', () => {
    const tt = require(path.join(ROOT, 'src/content/ff-fast-timetable.js'));
    const sheets = [{ name: 'Complete', rows: [
        ['COMPLETE DATE SHEET'], ['Spring 2026 Semester'],
        ['Day', 'Date', 'Code', '09:00 - 12:00', 'Code', '1:00 - 4:00'],
        ['Monday', '18-May-2026', 'MT2007', 'Numerical Analysis', 'CS1009', 'Applications of ICT'],
        ['', '', 'SS1006', 'English – II', '', ''],
        ['Thursday', '46163', 'CS2001', 'Data Structures', 'CL2001', 'Data Structures - Lab']
    ] }];
    const out = tt.parseExamSheets(sheets, 'final date sheet.xlsx');
    assert.strictEqual(out.kind, 'Final');
    assert.strictEqual(out.exams.length, 5);
    const lab = out.exams.find(e => e.code === 'CL2001');
    assert.deepStrictEqual([lab.start, lab.end, lab.iso], ['13:00', '16:00', '2026-05-21']);
    const eng = out.exams.find(e => e.code === 'SS1006');
    assert.deepStrictEqual([eng.day, eng.iso], ['Monday', '2026-05-18']);
});

// ── 5. v3.0 Hardening Regression Tests ───────────────────────────────────
suite('Build', 'Manifest uses https-only patterns, min Chrome 109, no unused oauth2, and worker parses cleanly', () => {
    const manifest = JSON.parse(readRootFile('manifest.json'));
    assert.strictEqual(manifest.minimum_chrome_version, '109');
    assert.strictEqual(manifest.oauth2, undefined, 'unused oauth2 block should be removed');
    for (const p of manifest.host_permissions || []) {
        assert.ok(p.startsWith('https://'), `host_permission must use https://, got ${p}`);
    }
    for (const cs of manifest.content_scripts || []) {
        for (const m of [...(cs.matches || []), ...(cs.exclude_matches || [])]) {
            assert.ok(m.startsWith('https://'), `content_script pattern must use https://, got ${m}`);
        }
    }
    for (const war of manifest.web_accessible_resources || []) {
        for (const m of war.matches || []) {
            assert.ok(m.startsWith('https://'), `WAR match must use https://, got ${m}`);
        }
    }
    assertParses(readRootFile('cloudflare-worker/src/worker.js'), 'cloudflare-worker/src/worker.js');
});

suite('Build', 'scripts/pack.js uses explicit allowlist excluding dev & secret files', () => {
    const packSrc = readRootFile('scripts/pack.js');
    const fnStart = packSrc.indexOf('const ALLOWED_TOP_LEVEL');
    const fnEnd = packSrc.indexOf('function collectFiles');
    assert.ok(fnStart >= 0 && fnEnd > fnStart, 'expected allowlist & collectFiles in scripts/pack.js');
    const sandbox = { Set, Boolean, console };
    vm.createContext(sandbox);
    vm.runInContext(packSrc.slice(fnStart, fnEnd) + '\nfunction testExclude(rel, name, isTop) { return shouldExclude(rel, name, isTop); }', sandbox);

    assert.strictEqual(sandbox.testExclude('manifest.json', 'manifest.json', true), false);
    assert.strictEqual(sandbox.testExclude('src', 'src', true), false);
    assert.strictEqual(sandbox.testExclude('assets', 'assets', true), false);
    assert.strictEqual(sandbox.testExclude('tests', 'tests', true), true);
    assert.strictEqual(sandbox.testExclude('scripts', 'scripts', true), true);
    assert.strictEqual(sandbox.testExclude('cloudflare-worker', 'cloudflare-worker', true), true);
    assert.strictEqual(sandbox.testExclude('.vscode', '.vscode', true), true);
    assert.strictEqual(sandbox.testExclude('PRIVACY.md', 'PRIVACY.md', true), true);
    assert.strictEqual(sandbox.testExclude('src/.env.local', '.env.local', false), true);
    assert.strictEqual(sandbox.testExclude('src/key.pem', 'key.pem', false), true);
});

suite('CGPA', '9. Transcript dashboard deduplicates repeated courses for CGPA matching GPA Planner', () => {
    const semesters = [
        {
            name: 'Fall 2024',
            courses: [
                { code: 'CS1001', name: 'PF', grade: 'F', points: '0.00', crhrs: '3' },
                { code: 'MT1001', name: 'Calc', grade: 'A', points: '4.00', crhrs: '3' }
            ]
        },
        {
            name: 'Spring 2025',
            courses: [
                { code: 'CS1001', name: 'PF', grade: 'B+', points: '3.33', crhrs: '3' },
                { code: 'CS1002', name: 'OOP', grade: 'A-', points: '3.67', crhrs: '3' }
            ]
        }
    ];
    cgpa.computeTranscriptSemesterMetrics(semesters);
    assert.strictEqual(semesters[0].sgpa, '2.00');
    assert.strictEqual(semesters[0].cgpa, '2.00');
    assert.strictEqual(semesters[1].sgpa, '3.50');
    const expectedCgpa = ((4.00 * 3 + 3.33 * 3 + 3.67 * 3) / 9).toFixed(2);
    assert.strictEqual(semesters[1].cgpa, expectedCgpa);
    assert.strictEqual(semesters[1].cumEarnedCrHrs, 9);
    assert.strictEqual(semesters[0].courses[0]._isRepeat, false);
    assert.strictEqual(semesters[0].courses[0]._repeatCount, 0);
    assert.strictEqual(semesters[1].courses[0]._isRepeat, true);
    assert.strictEqual(semesters[1].courses[0]._repeatCount, 1);
    assert.strictEqual(semesters[1].courses[1]._isRepeat, false);
});

suite('CGPA', '10. GPA Planner achievability uses FAST .5 rounding parity', () => {
    const roundedA = Math.round(85.6);
    const roundedJustBelowA = Math.round(85.4);
    assert.ok(roundedA >= 86, '85.6 should round to 86 (A)');
    assert.ok(roundedJustBelowA < 86, '85.4 should round to 85 (below A)');
    assert.strictEqual(cgpa.pctToGrade(85.6).label, 'A');
    assert.strictEqual(cgpa.pctToGrade(85.4).label, 'A-');
});

suite('Routing', 'Strict Marks/Transcript/Attendance routing excludes MarksPLOReport', () => {
    const obsJs = readRootFile('src/content/ff-observer.js');
    const start = obsJs.indexOf('function extractRoute(url)');
    const end = obsJs.indexOf('function syncSidebar()');
    const s2Start = obsJs.indexOf('function isMarksRoute(url)');
    const s2End = obsJs.indexOf('function startScanWatcher()');
    assert.ok(start > 0 && end > start && s2Start > 0 && s2End > s2Start, 'observer route helpers not found');

    const sandbox = { URL };
    vm.createContext(sandbox);
    vm.runInContext([obsJs.slice(start, end), obsJs.slice(s2Start, s2End)].join('\n'), sandbox);

    assert.strictEqual(sandbox.isMarksRoute('https://flexstudent.nu.edu.pk/Student/Marks'), true);
    assert.strictEqual(sandbox.isMarksRoute('https://flexstudent.nu.edu.pk/#/Student/StudentMarks?SemId=20263'), true);
    assert.strictEqual(sandbox.isMarksRoute('https://flexstudent.nu.edu.pk/Student/MarksPLOReport'), false);
    assert.strictEqual(sandbox.isTranscriptRoute('https://flexstudent.nu.edu.pk/Student/Transcript'), true);
    assert.strictEqual(sandbox.isAttendanceRoute('https://flexstudent.nu.edu.pk/Student/Attendance'), true);
});

suite('Parser', 'Offscreen Grand Total skip guard & Transcript Course-Code collision guard', () => {
    const offscreenJs = readRootFile('src/offscreen/offscreen.js');
    assert.ok(offscreenJs.includes("table.querySelector('tr.GrandtotalColumn')"), 'offscreen.js must skip GrandtotalColumn tables');
    assert.ok(offscreenJs.includes('if (headerRowIdx === -1 || isGrandTotalTable) return;'), 'offscreen.js must skip isGrandTotalTable');

    const trJs = readRootFile('src/content/runTranscript.js');
    assert.ok(trJs.includes("i !== codeColIdx && h.includes('course')"), 'runTranscript.js must exclude code column when resolving course name');
    assert.ok(trJs.includes("colParent.querySelectorAll('table').length === 1"), 'runTranscript.js must scope pull-right summary lookup to single-table containers');
});

suite('Attendance', 'Headerless-thead 0-class table, 0-duration row, and fractional hour rounding', () => {
    const attJs = readRootFile('src/content/ff-attendance.js');
    const getRowsStart = attJs.indexOf('function getDataRows(table)');
    const getRowsEnd = attJs.indexOf('function extractCourseCode(');
    assert.ok(getRowsStart > 0 && getRowsEnd > getRowsStart, 'getDataRows not found in ff-attendance.js');

    const sandbox = { Array };
    vm.createContext(sandbox);
    vm.runInContext(attJs.slice(getRowsStart, getRowsEnd), sandbox);

    const headerRow = { querySelector: () => ({ tagName: 'TH' }), textContent: 'Lecture Date Presence Duration' };
    const fakeHeaderlessTable = {
        querySelector: (sel) => sel === 'thead' ? null : (sel === 'tbody' ? { querySelectorAll: () => [headerRow] } : null),
        querySelectorAll: () => [headerRow]
    };
    const rows = sandbox.getDataRows(fakeHeaderlessTable);
    assert.strictEqual(rows.length, 0, '0-class headerless table must return 0 data rows');

    assert.ok(attJs.includes('Number.isFinite(parsedDur) && parsedDur >= 0 ? parsedDur : 1'), '0-duration row must stay 0 instead of defaulting to 1');
    assert.ok(attJs.includes('Math.round(absentHours * 100) / 100'), 'absentHours must round fractional hours cleanly');
});

suite('Letter', 'FA grade finalized, per-student isolation, and grade recheck updates opened letter', () => {
    const letterJs = readRootFile('src/content/ff-transcript-letter.js');
    let currentStudent = '24K-0001';
    let fakeLocal = {};
    const sandbox = {
        window: {
            FF_LETTER_DATA: JSON.parse(readRootFile('assets/data/ff-letter-messages.json')),
            ffGetCurrentStudentId: () => currentStudent
        },
        document: { querySelector: () => null },
        sessionStorage: { getItem: () => null, setItem: () => {} },
        chrome: {
            runtime: { getURL: (p) => p, lastError: null },
            storage: {
                local: {
                    get: (keys, cb) => cb({ ff_transcript_letters: fakeLocal.ff_transcript_letters || {} }),
                    set: (obj, cb) => { Object.assign(fakeLocal, obj); if (cb) cb(); }
                }
            }
        },
        Set, Map, Math, Number, String, Boolean, Array, Object, Date, JSON, Uint32Array, console,
        crypto: require('crypto').webcrypto
    };
    vm.createContext(sandbox);
    vm.runInContext(letterJs, sandbox);

    const L = sandbox.window._ffTranscriptLetterInternal;
    // 1. FA grade is accepted as finalized
    const semWithFa = {
        name: 'Fall 2026',
        sgpa: '2.40',
        gpaCrHrs: 12,
        courses: [
            { code: 'CS1001', grade: 'FA', crhrs: '3' },
            { code: 'CS1002', grade: 'B', crhrs: '3' }
        ]
    };
    assert.strictEqual(L.isSemesterFinalized(semWithFa), true);

    // 2. Per-student isolation & recheck update on opened letter
    const semInfo = L.parseSemesterInfo('Fall 2026');
    const store = {};
    const r1 = L.getOrCreateRecord(semInfo, '3.45', store);
    assert.strictEqual(r1.record.tierId, 'high');
    r1.record.opened = true;

    // Recheck bumps 3.45 -> 3.62 (Dean's List) even after opened
    const r1Updated = L.getOrCreateRecord(semInfo, '3.62', store);
    assert.strictEqual(r1Updated.record.tierId, 'dean');
    assert.strictEqual(r1Updated.record.sgpa, '3.62');
    assert.strictEqual(r1Updated.record.opened, true);

    // Switch to Student 2 on same Chrome profile -> fresh unopened letter with Student 2's SGPA
    currentStudent = '24K-0002';
    const r2 = L.getOrCreateRecord(semInfo, '2.30', store);
    assert.strictEqual(r2.record.tierId, 'resilient');
    assert.strictEqual(r2.record.sgpa, '2.30');
    assert.strictEqual(r2.record.opened, false);
});

// ── 9. Marks Diff, Migration & Student Isolation Tests ──────────────────
function createBgSandbox(initialLocal = {}, initialSync = {}) {
    const clone = (v) => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
    const localStore = clone(initialLocal);
    const syncStore = clone(initialSync);
    let writeBadgesCount = 0;

    function makeStorageArea(store, isSync = false) {
        return {
            get(keys, cb) {
                let out = {};
                if (keys === null || keys === undefined) {
                    Object.entries(store).forEach(([k, v]) => { out[k] = clone(v); });
                } else if (Array.isArray(keys)) {
                    keys.forEach(k => { if (k in store) out[k] = clone(store[k]); });
                } else if (typeof keys === 'string') {
                    if (keys in store) out[keys] = clone(store[keys]);
                } else if (typeof keys === 'object') {
                    Object.entries(keys).forEach(([k, def]) => {
                        out[k] = k in store ? clone(store[k]) : clone(def);
                    });
                }
                Promise.resolve().then(() => cb(out));
            },
            set(obj, cb) {
                Object.entries(obj || {}).forEach(([k, v]) => { store[k] = clone(v); });
                if (!isSync && obj && 'ff_badge_timestamps' in obj) writeBadgesCount++;
                Promise.resolve().then(() => { if (cb) cb(); });
            },
            remove(keys, cb) {
                const list = Array.isArray(keys) ? keys : [keys];
                list.forEach(k => { delete store[k]; });
                Promise.resolve().then(() => { if (cb) cb(); });
            }
        };
    }

    const noopEvent = { addListener: () => {} };
    const sandbox = {
        chrome: {
            runtime: {
                id: 'test-ext-id',
                lastError: null,
                onInstalled: noopEvent,
                onStartup: noopEvent,
                onMessage: noopEvent,
                setUninstallURL: () => {},
                getURL: (p) => p
            },
            alarms: { create: () => {}, clear: () => {}, onAlarm: noopEvent },
            notifications: { create: () => {} },
            tabs: { query: (_q, cb) => cb && cb([]), sendMessage: () => Promise.resolve() },
            storage: {
                local: makeStorageArea(localStore, false),
                sync: makeStorageArea(syncStore, true)
            }
        },
        TextEncoder,
        URL,
        URLSearchParams,
        Promise,
        Set,
        Map,
        Array,
        Object,
        Date,
        JSON,
        Number,
        String,
        Boolean,
        Math,
        Error,
        setTimeout,
        clearTimeout,
        console,
        fetch: () => Promise.resolve({ ok: true, text: async () => '' })
    };
    sandbox.self = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(readRootFile('src/background/background.js'), sandbox);

    const diffAsync = (marksData, semId, semName, studentId) => new Promise((resolve) => {
        sandbox._robustDiffAndSave(marksData, semId, semName, studentId, (changed, allUpdates, hasRealChanges) => {
            resolve({ changed, allUpdates, hasRealChanges });
        });
    });

    return {
        sandbox,
        localStore,
        syncStore,
        getWriteBadgesCount: () => writeBadgesCount,
        diffAsync
    };
}

function makeCourse(courseName, items) {
    return [{ courseName, categories: [{ name: 'Quiz', items }] }];
}

suite('Diff', '1. v3 -> v4 upgrade persists migrated badges even when marks are unchanged', async () => {
    const now = Date.now();
    const marks = makeCourse('CS2001-Data Structures', [{ label: '1', obtained: 9, total: 10 }]);
    const h = createBgSandbox({
        ff_schema_version: 3,
        'ff_snap_20263__CS2001-Data Structures': { 'Quiz||1': '9|10' },
        ff_badge_timestamps: {
            '20263::CS2001-Data Structures||Quiz||1': { type: 'NEW', timestamp: now, semName: 'Fall 2026' }
        }
    });

    const r1 = await h.diffAsync(marks, '20263', 'Fall 2026', 'k240123@nu.edu.pk');
    assert.strictEqual(h.getWriteBadgesCount(), 1, 'Migrated v3 badges must trigger writeBadges()');
    assert.strictEqual(h.localStore.ff_schema_version, 4);
    assert.ok(h.localStore.ff_badge_timestamps['k240123@nu.edu.pk::20263::CS2001-Data Structures||Quiz||1'], 'Scoped badge must be persisted in local');
    assert.ok(h.syncStore.ff_badge_timestamps['k240123@nu.edu.pk::20263::CS2001-Data Structures||Quiz||1'], 'Scoped badge must be persisted in sync');
    assert.strictEqual(r1.allUpdates.length, 1);

    // Reload / second visit must still show the badge
    const r2 = await h.diffAsync(marks, '20263', 'Fall 2026', 'k240123@nu.edu.pk');
    assert.strictEqual(r2.allUpdates.length, 1);
    assert.ok(r2.changed.has('CS2001-Data Structures||Quiz||1|NEW'));
});

suite('Diff', '2. Self-heals already-upgraded v3.0.0 storage with stranded unscoped v3 badges', async () => {
    const now = Date.now();
    const marks = makeCourse('CS2001-Data Structures', [{ label: '1', obtained: 9, total: 10 }]);
    const h = createBgSandbox({
        ff_schema_version: 4,
        ff_active_student_id: 'k240123@nu.edu.pk',
        'ff_snap_k240123@nu.edu.pk__20263__CS2001-Data Structures': { 'Quiz||1': '9|10' },
        ff_badge_timestamps: {
            '20263::CS2001-Data Structures||Quiz||1': { type: 'NEW', timestamp: now, semName: 'Fall 2026' }
        }
    });

    const r = await h.diffAsync(marks, '20263', 'Fall 2026', 'k240123@nu.edu.pk');
    assert.strictEqual(h.getWriteBadgesCount(), 1, 'Self-healed badges must persist');
    assert.strictEqual(r.allUpdates.length, 1);
    assert.ok(r.changed.has('CS2001-Data Structures||Quiz||1|NEW'));
    assert.strictEqual(h.localStore.ff_badge_timestamps['20263::CS2001-Data Structures||Quiz||1'], undefined);
});

suite('Diff', '3. Adopts default-scope snapshots when real studentId resolves (no silent isFirstRun)', async () => {
    const h = createBgSandbox({
        ff_schema_version: 4,
        'ff_snap_default__20263__CS2001-Data Structures': { 'Quiz||1': '8|10' },
        ff_badge_timestamps: {}
    });

    const newMarks = makeCourse('CS2001-Data Structures', [
        { label: '1', obtained: 8, total: 10 },
        { label: '2', obtained: 10, total: 10 }
    ]);
    const r = await h.diffAsync(newMarks, '20263', 'Fall 2026', 'k240123@nu.edu.pk');
    assert.strictEqual(r.hasRealChanges, true, 'New mark must be detected after adopting default scope');
    assert.ok(r.changed.has('CS2001-Data Structures||Quiz||2|NEW'));
    assert.strictEqual(r.allUpdates.length, 1);
    assert.strictEqual(h.localStore['ff_snap_default__20263__CS2001-Data Structures'], undefined, 'Old default snapshot must be removed');
    assert.ok(h.localStore['ff_snap_k240123@nu.edu.pk__20263__CS2001-Data Structures'], 'Adopted snapshot must live under email scope');
});

suite('Diff', '4. Roll-number (24K-0123) <-> email (k240123@nu.edu.pk) alias adoption triggers UPD', async () => {
    const h = createBgSandbox({
        ff_schema_version: 4,
        ff_active_student_id: '24K-0123',
        'ff_snap_24K-0123__20263__CS2001-Data Structures': { 'Quiz||1': '7|10' },
        ff_badge_timestamps: {}
    });

    const updatedMarks = makeCourse('CS2001-Data Structures', [{ label: '1', obtained: 9, total: 10 }]);
    const r = await h.diffAsync(updatedMarks, '20263', 'Fall 2026', 'k240123@nu.edu.pk');
    assert.strictEqual(r.hasRealChanges, true);
    assert.ok(r.changed.has('CS2001-Data Structures||Quiz||1|UPDATED'));
    assert.strictEqual(h.localStore['ff_snap_24K-0123__20263__CS2001-Data Structures'], undefined);
});

suite('Diff', '5. Empty marksData=[] preserves existing snapshots and active badges', async () => {
    const now = Date.now();
    const h = createBgSandbox({
        ff_schema_version: 4,
        ff_active_student_id: 'k240123@nu.edu.pk',
        'ff_snap_k240123@nu.edu.pk__20263__CS2001-Data Structures': { 'Quiz||1': '8|10' },
        ff_badge_timestamps: {
            'k240123@nu.edu.pk::20263::CS2001-Data Structures||Quiz||1': { type: 'NEW', timestamp: now, semName: 'Fall 2026' }
        }
    });

    const emptyRes = await h.diffAsync([], '20263', 'Fall 2026', 'k240123@nu.edu.pk');
    assert.strictEqual(emptyRes.allUpdates.length, 1, 'Existing badge must survive empty parse');
    assert.ok(h.localStore['ff_snap_k240123@nu.edu.pk__20263__CS2001-Data Structures'], 'Existing snapshot must survive empty parse');

    // Subsequent valid parse with a new Quiz 2 must still diff against preserved Quiz 1 snapshot
    const r2 = await h.diffAsync(
        makeCourse('CS2001-Data Structures', [
            { label: '1', obtained: 8, total: 10 },
            { label: '2', obtained: 9, total: 10 }
        ]),
        '20263',
        'Fall 2026',
        'k240123@nu.edu.pk'
    );
    assert.ok(r2.changed.has('CS2001-Data Structures||Quiz||2|NEW'));
});

suite('Diff', '6. _readStorage preserves fuller local badges on equal timestamps and adopts newer sync', async () => {
    const t1 = 10000;
    const h = createBgSandbox(
        {
            ff_badge_timestamps: { 'a': { timestamp: t1 }, 'b': { timestamp: t1 } },
            ff_badge_timestamps_updated_at: t1
        },
        {
            ff_badge_timestamps: { 'a': { timestamp: t1 } },
            ff_badge_timestamps_updated_at: t1
        }
    );

    const equalRes = await new Promise(resolve => h.sandbox._readStorage(resolve));
    assert.strictEqual(Object.keys(equalRes.ff_badge_timestamps).length, 2, 'Equal timestamps must keep local copy');

    h.syncStore.ff_badge_timestamps_updated_at = t1 + 5000;
    h.syncStore.ff_badge_timestamps = { 'c': { timestamp: t1 + 5000 } };
    const newerRes = await new Promise(resolve => h.sandbox._readStorage(resolve));
    assert.deepStrictEqual(Object.keys(newerRes.ff_badge_timestamps), ['c'], 'Strictly newer sync must be adopted');
});

suite('Identity', '7. content.js & offscreen.js extractStudentIdFromDoc agree across Home, Marks & partial HTML', () => {
    const contentJs = readRootFile('src/content/content.js');
    const cStart = contentJs.indexOf('function extractStudentIdFromDoc(doc)');
    const cEnd = contentJs.indexOf('function getCurrentStudentId()');
    const offJs = readRootFile('src/offscreen/offscreen.js');
    const oStart = offJs.indexOf('function extractStudentIdFromDoc(doc)');
    const oEnd = offJs.indexOf('chrome.runtime.onMessage.addListener');

    assert.ok(cStart > 0 && cEnd > cStart && oStart > 0 && oEnd > oStart);
    const cSandbox = {};
    const oSandbox = {};
    vm.createContext(cSandbox);
    vm.createContext(oSandbox);
    vm.runInContext(contentJs.slice(cStart, cEnd), cSandbox);
    vm.runInContext(offJs.slice(oStart, oEnd), oSandbox);

    const makeMockDoc = (map) => ({
        querySelector: (sel) => {
            for (const part of sel.split(',').map(s => s.trim())) {
                if (part in map) return map[part];
            }
            return null;
        }
    });

    const homeDoc = makeMockDoc({
        '.m-topbar__user-profile': { textContent: '24K-0123 Hello Ms, Ayesha Siddiqa Khan' },
        '.m-card-user__email': { textContent: '  K240123@nu.edu.pk  ' },
        '.m-topbar__username': { textContent: 'Hello Ms, Ayesha Siddiqa Khan' }
    });
    const marksDoc = makeMockDoc({
        '.m-topbar__user-profile': { textContent: 'Hello Ms, Ayesha Siddiqa Khan' },
        '.m-card-user__email': { textContent: 'k240123@nu.edu.pk' },
        '.m-topbar__username': { textContent: 'Hello Ms, Ayesha Siddiqa Khan' }
    });
    const nameOnlyDoc = makeMockDoc({
        '.m-topbar__username': { textContent: 'Hello Ms, Ayesha Siddiqa Khan' }
    });
    const partialPostDoc = makeMockDoc({});

    assert.strictEqual(cSandbox.extractStudentIdFromDoc(homeDoc), 'k240123@nu.edu.pk');
    assert.strictEqual(oSandbox.extractStudentIdFromDoc(homeDoc), 'k240123@nu.edu.pk');
    assert.strictEqual(cSandbox.extractStudentIdFromDoc(marksDoc), 'k240123@nu.edu.pk');
    assert.strictEqual(oSandbox.extractStudentIdFromDoc(marksDoc), 'k240123@nu.edu.pk');
    assert.strictEqual(cSandbox.extractStudentIdFromDoc(nameOnlyDoc), 'ms_ayesha_siddiqa_khan');
    assert.strictEqual(oSandbox.extractStudentIdFromDoc(nameOnlyDoc), 'ms_ayesha_siddiqa_khan');
    assert.strictEqual(cSandbox.extractStudentIdFromDoc(partialPostDoc), null);
    assert.strictEqual(oSandbox.extractStudentIdFromDoc(partialPostDoc), null);
});

suite('Diff', '8. Multi-student isolation: Student B never adopts or sees Student A data', async () => {
    const now = Date.now();
    const marks = makeCourse('CS2001-Data Structures', [{ label: '1', obtained: 9, total: 10 }]);
    const h = createBgSandbox({
        ff_schema_version: 4,
        ff_active_student_id: 'k240123@nu.edu.pk',
        'ff_snap_k240123@nu.edu.pk__20263__CS2001-Data Structures': { 'Quiz||1': '9|10' },
        ff_badge_timestamps: {
            'k240123@nu.edu.pk::20263::CS2001-Data Structures||Quiz||1': { type: 'NEW', timestamp: now, semName: 'Fall 2026' },
            '20263::CS2001-Data Structures||Quiz||2': { type: 'NEW', timestamp: now, semName: 'Fall 2026' }
        }
    });

    const rB = await h.diffAsync(marks, '20263', 'Fall 2026', 'k250999@nu.edu.pk');
    assert.strictEqual(rB.allUpdates.length, 0, 'Student B must not see Student A badges or adopt Student A unscoped keys');
    assert.strictEqual(rB.hasRealChanges, false, 'Student B first visit must treat Quiz 1 as baseline');
    assert.ok(h.localStore['ff_snap_k240123@nu.edu.pk__20263__CS2001-Data Structures'], 'Student A snapshot must stay intact');
    assert.ok(h.localStore['ff_snap_k250999@nu.edu.pk__20263__CS2001-Data Structures'], 'Student B gets isolated snapshot');
});

suite('UI', 'Slim single-line Marks item rows use proportional fr tracks and 370px container fallback', () => {
    const css = readRootFile('src/content/styles.css');
    const contentJs = readRootFile('src/content/content.js');

    const rowStart = css.indexOf('.ff-item-row {');
    const containerStart = css.indexOf('@container ff-card (max-width: 370px)');
    assert.ok(rowStart > 0 && containerStart > rowStart, 'Expected .ff-item-row and 370px @container ff-card rule in styles.css');

    const desktopRowCss = css.slice(rowStart, containerStart);
    assert.ok(
        desktopRowCss.includes('minmax(0, 1.35fr) minmax(44px, 0.55fr) minmax(58px, 0.8fr) minmax(54px, 0.75fr) minmax(98px, 1.15fr)'),
        'Desktop .ff-item-row must use proportional fr tracks'
    );
    assert.ok(!/\bauto\b/.test(desktopRowCss), 'Desktop .ff-item-row must not use auto tracks that zig-zag columns');
    assert.ok(!css.includes('@container ff-card (max-width: 440px)'), 'Old 440px 2-line laptop trigger must be removed');
    assert.ok(
        css.includes('.ff-item-label-text') && css.includes('text-overflow: ellipsis'),
        'styles.css must define .ff-item-label-text with ellipsis truncation'
    );
    assert.ok(
        contentJs.includes('<span class="ff-item-label-text"'),
        'content.js must render .ff-item-label-text span inside Marks item rows'
    );
});

// ── Study Tools ────────────────────────────────────────────────────────────
suite('Study Tools', '1. Time, day, timetable room and grade-need helpers', () => {
    const src = readRootFile('src/content/study-tools.js');
    const sandbox = {
        console, setTimeout, clearTimeout,
        setInterval: () => 0, clearInterval: () => {},
        URL, Date, Math, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Error,
        document: { readyState: 'loading', addEventListener: () => {}, querySelector: () => null, querySelectorAll: () => [] },
        localStorage: { getItem: () => null, setItem: () => {} },
        location: { href: 'https://flexstudent.nu.edu.pk/', pathname: '/', hash: '', origin: 'https://flexstudent.nu.edu.pk' },
        chrome: { storage: { local: { get: () => {}, set: () => {} } }, runtime: { getURL: p => p } }
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(src, sandbox);

    const st = sandbox.ffStudyTools;
    assert.ok(st, 'study-tools.js must expose ffStudyTools helpers');

    const range = st.parseTimeRange('08:30 - 09:50');
    assert.strictEqual(range.start, '08:30');
    assert.strictEqual(range.end, '09:50');
    assert.strictEqual(range.startMin, 510);
    assert.strictEqual(range.endMin, 590);

    assert.deepStrictEqual(Array.from(st.parseDayList('Mon, Wed')), ['Mon', 'Wed']);
    assert.deepStrictEqual(Array.from(st.parseDayList('Monday - Wednesday')), ['Mon', 'Tue', 'Wed']);
    assert.strictEqual(st.parseDateFromText('Registration: 14-Aug-2026 to 30-Aug-2026').iso, '2026-08-30');
    assert.strictEqual(st.parseDateFromText('Aug-14-2026').iso, '2026-08-14');
    assert.strictEqual(st.parseDateFromText('Online Feedback: 30-Nov-2026 to 13-Dec-2026').iso, '2026-12-13');

    const rows = [
        ['Day', 'Start Time', 'End Time', 'Course Code', 'Course Title', 'Room'],
        ['Monday', '08:30', '09:50', 'CS1001', 'Programming Fundamentals', 'A-101'],
        ['Tuesday', '10:00', '11:20', 'CS1002', 'Object Oriented Programming', 'A-102'],
        ['Monday', '10:00', '11:20', 'MT1001', 'Calculus', 'A-102']
    ];
    const detected = st.detectHeader(rows);
    assert.strictEqual(detected.mapping.day, 0);
    assert.strictEqual(detected.mapping.start, 1);
    assert.strictEqual(detected.mapping.room, 5);

    const entries = st.buildEntriesFromRows(rows, detected.headerIndex, detected.mapping);
    assert.strictEqual(entries.length, 3);
    const model = st.buildModel(entries);
    assert.deepStrictEqual(Array.from(model.days), ['Mon', 'Tue']);
    assert.deepStrictEqual(Array.from(model.rooms), ['A-101', 'A-102']);
    assert.strictEqual(model.slots.length, 2);

    const availability = st.roomAvailability(model, 'Mon', model.slots[0]);
    assert.deepStrictEqual(Array.from(availability.free), ['A-102']);
    assert.deepStrictEqual(Array.from(availability.busy.map(b => b.room)), ['A-101']);

    const need = st.gradeNeed({ ungradedWeight: 50, totalObtained: 38, overallPct: 76 }, { pct: 78 });
    approxEqual(need.need, 80, 1e-9, 'grade need');
    assert.strictEqual(need.status, 'reachable');
    assert.strictEqual(st.gradeNeed({ ungradedWeight: 0, totalObtained: 76, overallPct: 76 }, { pct: 78 }).status, 'impossible');
    assert.strictEqual(st.gradeNeed({ ungradedWeight: 50, totalObtained: 90, overallPct: 90 }, { pct: 86 }).status, 'secured');

    const csv = st.parseCsv('Day,Start Time,End Time\r\nMon,08:30,09:50');
    assert.deepStrictEqual(Array.from(csv[0].rows[1]), ['Mon', '08:30', '09:50']);
});

suite('Quips', 'marks / transcript one-liners pick by situation, fill placeholders and stay kind', () => {
    const q = require(path.join(ROOT, 'src/content/ff-quips.js'));
    const P = q.POOLS;
    const all = [].concat(...Object.values(P).map(group => [].concat(...Object.values(group))));
    const banned = /\b(fail(ed|ure)?|nalaik|stupid|idiot|useless|loser|wheelchair|parents|shame)\b/i;
    all.forEach(l => assert.ok(!banned.test(l), 'unkind line: ' + l));
    assert.ok(P.MARKS.empty.includes(q.marksHero({ pct: 0, graded: 0, classAvg: 0, seed: 'CS1' })));
    assert.ok(P.MARKS.top.includes(q.marksHero({ pct: 91, graded: 60, classAvg: 70, seed: 'CS1' })));
    const below = q.marksHero({ pct: 60, graded: 50, classAvg: 72, seed: 'CS2' });
    assert.ok(!/\{\w+\}/.test(below), 'placeholders filled');
    assert.strictEqual(q.marksHero({ pct: 60, graded: 50, classAvg: 72, seed: 'CS2' }), below, 'stable for a seed');
    assert.ok(P.CGPA.high.includes(q.cgpa(3.7, '4')));
    assert.ok(/0\.40/.test(q.semester(3.4, 3.0, 'Fall 2025')), 'improvement mentions the gain');
    assert.strictEqual(q.category({ hasAvg: false, pct: 90 }), '');
});

suite('Attendance', '5. joke pools have no insults and enough lines for unique notes', () => {
    const banned = /\b(nalaik|wheelchair|parents|repeat confirmed|khuda ka khof)\b/i;
    const pools = vm.runInContext('JSON.stringify({ w: DESI_WARNS, p: PERFECT_ATT_MSGS, n: LECTURE_NOTES })', att);
    assert.ok(!banned.test(pools), 'old or unkind lines are gone');
    const n = vm.runInContext('LECTURE_NOTES', att);
    assert.ok(n.present.length >= 25 && n.absent.length >= 12);
});

suite('Share', 'calendar export repeats classes weekly and places exams on their date', () => {
    const s = require(path.join(ROOT, 'src/content/ff-share.js'));
    const ics = s.timetableIcs([{ day: 'Mon', startMin: 600, endMin: 680, start: '10:00', end: '11:20', code: 'CS2001', course: 'Data Structures', room: 'F-207', section: 'BCS-4A' }], 16);
    assert.ok(/BEGIN:VCALENDAR[\s\S]*BEGIN:VEVENT[\s\S]*END:VCALENDAR/.test(ics));
    assert.ok(ics.includes('RRULE:FREQ=WEEKLY;COUNT=16'));
    assert.ok(/DTSTART:\d{8}T100000/.test(ics) && /DTEND:\d{8}T112000/.test(ics));
    assert.ok(ics.includes('LOCATION:F-207') && ics.includes('\r\n'));
    const ex = s.examsIcs([{ code: 'CS3001', name: 'Computer Networks', iso: '2027-05-19', start: '09:00', end: '12:00' }]);
    assert.ok(ex.includes('DTSTART:20270519T090000') && ex.includes('DTEND:20270519T120000'));
    assert.ok(s.icsWrap([{ start: new Date(2027, 0, 1, 9), end: new Date(2027, 0, 1, 10), summary: 'a,b;c' }], 'x').includes('SUMMARY:a\\,b\\;c'));
    const txt = s.freeRoomsText(Object.assign([{ start: '08:30', end: '10:00', free: ['C-2', 'Lab-1'] }], { allDay: ['Lab-1'] }), 'Free rooms');
    assert.ok(txt.includes('08:30–10:00: C-2, Lab-1') && txt.includes('Empty all day: Lab-1'));
});

// ── Runner ───────────────────────────────────────────────────────────────
(async () => {
    let passed = 0;
    let failed = 0;
    for (const s of suites) {
        try {
            await s.fn();
            passed++;
            console.log(`PASS [${s.group}] ${s.name}`);
        } catch (err) {
            failed++;
            console.error(`FAIL [${s.group}] ${s.name}`);
            console.error('  ', err && err.message ? err.message : err);
        }
    }

    console.log(`\nSummary: ${passed}/${suites.length} passed, ${failed} failed.`);
    if (failed > 0) process.exit(1);
})();
