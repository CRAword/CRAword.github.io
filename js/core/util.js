/* 通用工具：与桌面版日期/文本约定保持一致（本地时间，YYYY-MM-DD / YYYY-MM-DD HH:MM:SS） */
(function () {
    function pad2(n) { return String(n).padStart(2, '0'); }

    function fmtDate(d) {
        return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    }

    function parseISO(s) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '').trim());
        if (!m) return null;
        const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return null;
        return d;
    }

    function parseISOStrict(s) {
        const t = String(s || '').trim();
        return /^\d{4}-\d{2}-\d{2}$/.test(t) && parseISO(t) ? t : null;
    }

    function addDays(d, n) {
        const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
        x.setDate(x.getDate() + n);
        return x;
    }

    function diffDays(a, b) {
        return Math.round((a.getTime() - b.getTime()) / 86400000);
    }

    function nowTs() {
        const d = new Date();
        return fmtDate(d) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
    }

    function addMonths(d, n) {
        const total = d.getMonth() + n;
        const year = d.getFullYear() + Math.floor(total / 12);
        const month = ((total % 12) + 12) % 12;
        const last = new Date(year, month + 1, 0).getDate();
        return new Date(year, month, Math.min(d.getDate(), last));
    }

    function jsonList(raw) {
        try {
            const v = JSON.parse(raw || '[]');
            return Array.isArray(v) ? v : [];
        } catch (e) { return []; }
    }

    function indexToLetter(n) {
        let s = '';
        let x = Number(n) || 0;
        while (x > 0) {
            x -= 1;
            s = String.fromCharCode(65 + (x % 26)) + s;
            x = Math.floor(x / 26);
        }
        return s;
    }

    function letterToIndex(letter) {
        let n = 0;
        for (const ch of String(letter || '')) n = n * 26 + (ch.charCodeAt(0) - 64);
        return n;
    }

    function cleanProjectLetter(raw) {
        const s = String(raw || '').trim().toUpperCase();
        return /^[A-Z]$/.test(s) ? s : '';
    }

    function s(v) { return v == null ? '' : String(v); }

    function uid() {
        return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    }

    window.CRA_UTIL = {
        pad2, fmtDate, parseISO, parseISOStrict, addDays, diffDays, nowTs, addMonths,
        jsonList, indexToLetter, letterToIndex, cleanProjectLetter, s, uid,
        todayISO: () => fmtDate(new Date()),
        intOrNull: (v) => (v === '' || v == null || isNaN(Number(v))) ? null : Math.trunc(Number(v)),
        num: (v, d) => (v === '' || v == null || isNaN(Number(v))) ? d : Number(v),
    };
})();
