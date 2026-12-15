/* ═══════════════════════════════════════════════════════════════════════════
   Inflex — export & share
   Turns the timetable, the exam schedule and the free-room list into:
     · a PNG poster (drawn on a canvas in the Inflex style, light or dark)
     · a calendar file (.ics) — weekly classes or one-off exams
     · plain text for WhatsApp / Discord
   and shares through the system share sheet when the browser supports it,
   otherwise copies to the clipboard or downloads.
   Everything is built locally; nothing is uploaded anywhere.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (g) {
    'use strict';

    const DAY_LABEL = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
    const DAY_NUM = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    const pad = (n) => String(n).padStart(2, '0');

    // ── Palette (follows the page theme) ───────────────────────────────────
    function palette() {
        const dark = document.documentElement.classList.contains('ff-dark');
        return dark
            ? { bg: '#0C0C0D', card: '#141416', ink: '#F2F2F3', muted: '#A3A4AB', subtle: '#6E6F77', rule: '#26262A', strong: '#F2F2F3', accent: '#6F8DFF', accentInk: '#0C0C0D', soft: '#141C38', good: '#4CC38A', goodSoft: '#0F2219', bad: '#FF5370', badSoft: '#2A0E15' }
            : { bg: '#FFFFFF', card: '#FFFFFF', ink: '#0B0B0C', muted: '#55565C', subtle: '#8A8B92', rule: '#E3E3E6', strong: '#0B0B0C', accent: '#002FA7', accentInk: '#FFFFFF', soft: '#EBF0FC', good: '#0B7A4B', goodSoft: '#E6F4EC', bad: '#D4002A', badSoft: '#FCE8EC' };
    }
    const FONT = "'Archivo', 'Helvetica Neue', Arial, sans-serif";
    const FIG = "'Archivo Figures', 'Archivo', 'Helvetica Neue', Arial, sans-serif";

    async function fontsReady() {
        try {
            await Promise.all([
                document.fonts.load(`700 40px ${FONT}`),
                document.fonts.load(`500 14px ${FONT}`),
                document.fonts.load(`600 60px ${FIG}`)
            ]);
        } catch (e) {}
    }

    function makeCanvas(w, h) {
        const scale = 2;
        const c = document.createElement('canvas');
        c.width = Math.round(w * scale);
        c.height = Math.round(h * scale);
        const x = c.getContext('2d');
        x.scale(scale, scale);
        x.textBaseline = 'alphabetic';
        return { c, x };
    }
    function fit(x, text, maxW) {
        text = String(text == null ? '' : text);
        if (x.measureText(text).width <= maxW) return text;
        while (text.length > 1 && x.measureText(text + '…').width > maxW) text = text.slice(0, -1);
        return text + '…';
    }
    function wrap(x, text, maxW, maxLines) {
        const words = String(text || '').split(/\s+/);
        const lines = [];
        let line = '';
        for (const w of words) {
            const t = line ? line + ' ' + w : w;
            if (x.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t;
        }
        if (line) lines.push(line);
        if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] = fit(x, lines[maxLines - 1] + '…', maxW); }
        return lines;
    }
    function header(x, p, W, title, subtitle, big) {
        x.fillStyle = p.bg; x.fillRect(0, 0, W, 9999);
        // Big figure on the left, title + subtitle beside it
        let left = 48;
        if (big) {
            x.fillStyle = p.accent;
            x.font = `600 84px ${FIG}`;
            try { x.fontStretch = 'condensed'; } catch (e) {}
            x.fillText(big, 44, 112);
            left = 44 + x.measureText(big).width + 22;
            try { x.fontStretch = 'normal'; } catch (e) {}
        }
        x.fillStyle = p.ink;
        x.font = `700 34px ${FONT}`;
        x.fillText(fit(x, title, W - left - 48), left, 76);
        x.fillStyle = p.muted;
        x.font = `500 15px ${FONT}`;
        x.fillText(fit(x, subtitle, W - left - 48), left, 104);
        x.fillStyle = p.strong;
        x.fillRect(48, 136, W - 96, 2);
        return 160;
    }
    function footer(x, p, W, H) {
        x.fillStyle = p.rule;
        x.fillRect(48, H - 52, W - 96, 1);
        x.fillStyle = p.subtle;
        x.font = `500 12px ${FONT}`;
        x.fillText('Made with Inflex · unofficial · confirm changes with your department', 48, H - 26);
        const d = new Date();
        const stamp = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
        x.textAlign = 'right'; x.fillText(stamp, W - 48, H - 26); x.textAlign = 'left';
    }
    function toBlob(c) { return new Promise((res) => c.toBlob(res, 'image/png')); }

    // ── Timetable poster: one column per day, classes stacked in time order ─
    async function timetablePng(model, opts) {
        await fontsReady();
        const p = palette();
        const days = model.days.filter(d => model.entries.some(e => e.day === d));
        const byDay = days.map(d => model.entries.filter(e => e.day === d).sort((a, b) => a.startMin - b.startMin || String(a.code).localeCompare(String(b.code))));
        const colW = Math.max(170, Math.min(230, 1180 / Math.max(days.length, 1)));
        const cardH = 92, gap = 8;
        const W = 48 * 2 + colW * days.length;
        const top = 160 + 44;
        const tallest = Math.max(1, ...byDay.map(l => l.length));
        const H = top + tallest * (cardH + gap) + 100;
        const { c, x } = makeCanvas(W, H);
        header(x, p, W, (opts && opts.title) || 'Weekly timetable', (opts && opts.subtitle) || '', String(model.entries.length));
        days.forEach((d, i) => {
            const cx = 48 + i * colW;
            x.fillStyle = p.ink; x.font = `700 13px ${FONT}`;
            x.fillText((DAY_LABEL[d] || d).toUpperCase(), cx + 4, top - 16);
            x.fillStyle = p.subtle; x.font = `500 12px ${FONT}`;
            x.textAlign = 'right'; x.fillText(String(byDay[i].length), cx + colW - 10, top - 16); x.textAlign = 'left';
            if (i > 0) { x.fillStyle = p.rule; x.fillRect(cx - 1, top, 1, H - top - 70); }
            byDay[i].forEach((e, k) => {
                const y = top + 6 + k * (cardH + gap);
                const lx = cx + 6, w = colW - 14;
                x.fillStyle = p.soft; x.fillRect(lx, y, w, cardH);
                x.fillStyle = p.accent; x.fillRect(lx, y, 3, cardH);
                x.fillStyle = p.ink; x.font = `600 18px ${FIG}`;
                x.fillText(`${e.start}–${e.end}`, lx + 12, y + 24);
                x.font = `700 13px ${FONT}`;
                x.fillText(fit(x, e.code || 'Class', w - 24), lx + 12, y + 44);
                x.fillStyle = p.muted; x.font = `500 12px ${FONT}`;
                x.fillText(fit(x, e.course || '', w - 24), lx + 12, y + 61);
                x.fillStyle = p.accent; x.font = `600 12px ${FONT}`;
                x.fillText(fit(x, [e.room, e.section].filter(Boolean).join(' · '), w - 24), lx + 12, y + 79);
            });
        });
        x.fillStyle = p.strong; x.fillRect(48, top - 2, W - 96, 1);
        footer(x, p, W, H);
        return toBlob(c);
    }

    // ── Exam schedule poster ───────────────────────────────────────────────
    async function examsPng(exams, opts) {
        await fontsReady();
        const p = palette();
        const W = 900, rowH = 76;
        const top = 168;
        const H = top + rowH * Math.max(exams.length, 1) + 90;
        const { c, x } = makeCanvas(W, H);
        header(x, p, W, (opts && opts.title) || 'Exam schedule', (opts && opts.subtitle) || '', String(exams.length));
        const today = new Date(); today.setHours(0, 0, 0, 0);
        const anyUpcoming = exams.some(e => e.iso && new Date(e.iso + 'T00:00:00') >= today);
        exams.forEach((e, i) => {
            const y = top + i * rowH;
            const d = e.iso ? new Date(e.iso + 'T00:00:00') : null;
            const past = anyUpcoming && d && d < today;
            x.globalAlpha = past ? 0.45 : 1;
            x.fillStyle = p.accent; x.font = `600 44px ${FIG}`;
            x.fillText(d ? pad(d.getDate()) : '—', 48, y + 48);
            x.fillStyle = p.muted; x.font = `700 12px ${FONT}`;
            x.fillText(d ? d.toLocaleDateString('en-GB', { month: 'short' }).toUpperCase() + ' · ' + (e.day || d.toLocaleDateString('en-GB', { weekday: 'short' })).toString().slice(0, 3).toUpperCase() : '', 48, y + 66);
            x.fillStyle = p.ink; x.font = `700 18px ${FONT}`;
            x.fillText(fit(x, e.name || e.code, W - 360), 168, y + 36);
            x.fillStyle = p.muted; x.font = `500 13px ${FONT}`;
            x.fillText(e.code || '', 168, y + 58);
            x.fillStyle = p.ink; x.font = `600 22px ${FIG}`;
            x.textAlign = 'right'; x.fillText(`${e.start}–${e.end}`, W - 48, y + 44); x.textAlign = 'left';
            x.globalAlpha = 1;
            x.fillStyle = p.rule; x.fillRect(48, y + rowH - 1, W - 96, 1);
        });
        footer(x, p, W, H);
        return toBlob(c);
    }

    // ── Free rooms poster: every slot of one day, empty rooms listed ───────
    async function freeRoomsPng(rows, opts) {
        await fontsReady();
        const p = palette();
        const W = 1000;
        const { x: mx } = makeCanvas(10, 10);
        mx.font = `600 13px ${FONT}`;
        const chipLines = rows.map(r => {
            let lines = 1, lx = 0;
            const maxW = W - 96 - 170;
            r.free.forEach(room => { const w = mx.measureText(room).width + 22; if (lx + w > maxW) { lines++; lx = 0; } lx += w + 6; });
            return Math.max(1, lines);
        });
        const top = 168;
        const H = top + chipLines.reduce((s, l) => s + 24 + l * 30, 0) + 90 + (rows.allDay && rows.allDay.length ? 90 : 0);
        const { c, x } = makeCanvas(W, H);
        const totalFreeNow = rows.length ? rows[0].free.length : 0;
        header(x, p, W, (opts && opts.title) || 'Free rooms', (opts && opts.subtitle) || '', rows.allDay ? String(rows.allDay.length) : String(totalFreeNow));
        let y = top;
        rows.forEach((r, i) => {
            x.fillStyle = p.ink; x.font = `600 22px ${FIG}`;
            x.fillText(r.start, 48, y + 22);
            x.fillStyle = p.subtle; x.font = `500 12px ${FONT}`;
            x.fillText(`to ${r.end} · ${r.free.length} free`, 48, y + 40);
            let cx = 48 + 170, cy = y;
            x.font = `600 13px ${FONT}`;
            const maxX = W - 48;
            if (!r.free.length) { x.fillStyle = p.subtle; x.fillText('No empty rooms in this slot', cx, cy + 20); }
            r.free.forEach(room => {
                const w = x.measureText(room).width + 22;
                if (cx + w > maxX) { cx = 48 + 170; cy += 30; }
                x.fillStyle = p.goodSoft; x.fillRect(cx, cy + 2, w, 24);
                x.fillStyle = p.good; x.fillText(room, cx + 11, cy + 19);
                cx += w + 6;
            });
            y += 24 + chipLines[i] * 30;
            x.fillStyle = p.rule; x.fillRect(48, y - 12, W - 96, 1);
        });
        if (rows.allDay && rows.allDay.length) {
            x.fillStyle = p.muted; x.font = `700 12px ${FONT}`;
            x.fillText('EMPTY ALL DAY', 48, y + 18);
            x.fillStyle = p.ink; x.font = `600 15px ${FONT}`;
            const lines = wrap(x, rows.allDay.join(' · '), W - 96, 2);
            lines.forEach((l, i) => x.fillText(l, 48, y + 44 + i * 22));
        }
        footer(x, p, W, H);
        return toBlob(c);
    }

    // ── Calendar files ─────────────────────────────────────────────────────
    function icsEscape(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n'); }
    function icsStamp(d) { return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`; }
    function hm(str) { const m = String(str || '').match(/(\d{1,2}):(\d{2})/); return m ? [Number(m[1]), Number(m[2])] : null; }
    function icsWrap(events, name) {
        const now = new Date();
        const utc = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
        const body = events.map((e, i) => [
            'BEGIN:VEVENT',
            `UID:inflex-${utc}-${i}@inflex.local`,
            `DTSTAMP:${utc}`,
            `DTSTART:${icsStamp(e.start)}`,
            `DTEND:${icsStamp(e.end)}`,
            e.rrule ? `RRULE:${e.rrule}` : null,
            `SUMMARY:${icsEscape(e.summary)}`,
            e.location ? `LOCATION:${icsEscape(e.location)}` : null,
            e.description ? `DESCRIPTION:${icsEscape(e.description)}` : null,
            'END:VEVENT'
        ].filter(Boolean).join('\r\n')).join('\r\n');
        return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Inflex//Flex add-on//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${icsEscape(name)}`, body, 'END:VCALENDAR'].join('\r\n') + '\r\n';
    }
    // Weekly classes: first occurrence on/after today, repeating for `weeks` weeks
    function timetableIcs(entries, weeks) {
        const today = new Date(); today.setHours(0, 0, 0, 0);
        const events = entries.filter(e => e.day in DAY_NUM && Number.isFinite(e.startMin) && Number.isFinite(e.endMin)).map(e => {
            const d = new Date(today);
            d.setDate(d.getDate() + ((DAY_NUM[e.day] - d.getDay() + 7) % 7));
            const s = new Date(d); s.setHours(Math.floor(e.startMin / 60), e.startMin % 60);
            const en = new Date(d); en.setHours(Math.floor(e.endMin / 60), e.endMin % 60);
            return {
                start: s, end: en, rrule: `FREQ=WEEKLY;COUNT=${weeks || 16}`,
                summary: [e.code, e.course].filter(Boolean).join(' · ') || 'Class',
                location: e.room || '',
                description: [e.section && 'Section ' + e.section, e.teacher].filter(Boolean).join(' · ')
            };
        });
        return icsWrap(events, 'Timetable (Inflex)');
    }
    function examsIcs(exams) {
        const events = exams.filter(e => e.iso).map(e => {
            const [y, m, d] = e.iso.split('-').map(Number);
            const a = hm(e.start) || [9, 0], b = hm(e.end) || [a[0] + 3, a[1]];
            return {
                start: new Date(y, m - 1, d, a[0], a[1]), end: new Date(y, m - 1, d, b[0], b[1]),
                summary: `Exam · ${e.code}${e.name ? ' ' + e.name : ''}`, description: 'From the official date sheet, via Inflex'
            };
        });
        return icsWrap(events, 'Exams (Inflex)');
    }

    // ── Plain text ─────────────────────────────────────────────────────────
    function timetableText(model, title) {
        const out = [title || 'Weekly timetable'];
        model.days.forEach(d => {
            const items = model.entries.filter(e => e.day === d).sort((a, b) => a.startMin - b.startMin);
            if (!items.length) return;
            out.push('', (DAY_LABEL[d] || d).toUpperCase());
            items.forEach(e => out.push(`${e.start}–${e.end}  ${e.code || ''} ${e.course || ''}${e.room ? '  @ ' + e.room : ''}`.replace(/\s+/g, ' ').trim()));
        });
        return out.join('\n');
    }
    function examsText(exams, title) {
        const out = [title || 'Exam schedule', ''];
        exams.forEach(e => {
            const d = e.iso ? new Date(e.iso + 'T00:00:00') : null;
            out.push(`${d ? d.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' }) : e.date || ''}  ${e.start}–${e.end}  ${e.code}${e.name ? ' ' + e.name : ''}`);
        });
        return out.join('\n');
    }
    function freeRoomsText(rows, title) {
        const out = [title || 'Free rooms', ''];
        rows.forEach(r => out.push(`${r.start}–${r.end}: ${r.free.length ? r.free.join(', ') : 'none'}`));
        if (rows.allDay && rows.allDay.length) out.push('', 'Empty all day: ' + rows.allDay.join(', '));
        return out.join('\n');
    }

    // ── Delivery ───────────────────────────────────────────────────────────
    function download(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = filename; a.style.display = 'none';
        document.body.appendChild(a); a.click();
        setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 10000);
    }
    async function copyText(text) {
        try { await navigator.clipboard.writeText(text); return true; }
        catch (e) {
            const ta = document.createElement('textarea');
            ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
            document.body.appendChild(ta); ta.select();
            let ok = false; try { ok = document.execCommand('copy'); } catch (err) {}
            ta.remove(); return ok;
        }
    }
    // Returns 'shared' | 'copied' | 'downloaded' | 'cancelled'
    async function share(blob, filename, text, title) {
        const file = new File([blob], filename, { type: blob.type || 'image/png' });
        try {
            if (navigator.canShare && navigator.canShare({ files: [file] })) {
                await navigator.share({ files: [file], title: title || filename, text: title || '' });
                return 'shared';
            }
        } catch (e) {
            if (e && e.name === 'AbortError') return 'cancelled';
        }
        try {
            if (g.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
                await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
                return 'copied';
            }
        } catch (e) {}
        download(blob, filename);
        if (text) await copyText(text);
        return 'downloaded';
    }

    function slug(s) { return String(s || 'inflex').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'inflex'; }

    g.ffShare = {
        timetablePng, examsPng, freeRoomsPng,
        timetableIcs, examsIcs, icsWrap,
        timetableText, examsText, freeRoomsText,
        download, copyText, share, slug
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = g.ffShare;
})(typeof window !== 'undefined' ? window : globalThis);
