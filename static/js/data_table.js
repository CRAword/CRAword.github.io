/* 数据与记录汇总页（随访汇总 / AE / SAE 汇总）：读取只读汇总接口，按工作表切换渲染表格并导出 Excel */
(function () {
    const page = document.querySelector('.dt-page');
    if (!page) return;
    const PROJECT_ID = Number(page.dataset.project);
    const KIND = page.dataset.kind === 'followup' ? 'followup' : 'sae';
    const PROJECT_NAME = page.dataset.projectName || '项目';
    const metaEl = document.getElementById('ftMeta');
    const tabsEl = document.getElementById('dtTabs');
    const wrapEl = document.getElementById('dtWrap');
    const exportBtn = document.getElementById('ftExport');

    let payload = null;
    let activeIndex = 0;

    function esc(v) {
        return String(v == null ? '' : v)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function toast(msg) { if (window.CRA_TOAST) window.CRA_TOAST(msg, 3200); }

    function hasGroupHeader(sheet) {
        return sheet.single_header !== true && (sheet.groups || []).length > 0;
    }

    function buildHeader(sheet) {
        const cols = sheet.columns || [];
        if (!hasGroupHeader(sheet)) {
            return '<thead><tr class="dt-head-single">' +
                cols.map((c) => '<th>' + esc(c.label || '') + '</th>').join('') + '</tr></thead>';
        }
        const groupAt = {};
        (sheet.groups || []).forEach((g) => {
            for (let i = g.start; i < g.start + g.count; i++) groupAt[i] = g;
        });
        let r0 = '', r1 = '';
        cols.forEach((col, i) => {
            const g = groupAt[i];
            if (!g) {
                r0 += '<th rowspan="2">' + esc(col.label || '') + '</th>';
            } else {
                if (i === g.start) r0 += '<th colspan="' + g.count + '">' + esc(g.label || '') + '</th>';
                r1 += '<th>' + esc(col.label || '') + '</th>';
            }
        });
        return '<thead><tr class="dt-head-row0">' + r0 + '</tr><tr class="dt-head-row1">' + r1 + '</tr></thead>';
    }

    function buildRows(sheet) {
        const cols = sheet.columns || [];
        const rows = sheet.rows || [];
        if (!rows.length) {
            return '<tbody><tr><td class="dt-empty" colspan="' + Math.max(cols.length, 1) + '">暂无记录</td></tr></tbody>';
        }
        const html = rows.map((row) => {
            const cells = cols.map((col, i) => {
                const v = row[i] == null ? '' : String(row[i]);
                const kind = col.kind || 'fixed';
                const classes = [];
                if (['date', 'result', 'computed', 'endpoint'].indexOf(kind) >= 0) classes.push('dt-c');
                if (kind === 'content' || kind === 'note') classes.push('dt-wrap');
                const text = v ? esc(v).replace(/\r?\n/g, '<br>') : '';
                return '<td' + (classes.length ? ' class="' + classes.join(' ') + '"' : '') + '>' + text + '</td>';
            }).join('');
            return '<tr>' + cells + '</tr>';
        }).join('');
        return '<tbody>' + html + '</tbody>';
    }

    function renderSheet() {
        if (!payload || !payload.sheets || !payload.sheets.length) {
            wrapEl.innerHTML = '<div class="dt-loading">暂无汇总数据</div>';
            return;
        }
        const sheet = payload.sheets[activeIndex] || payload.sheets[0];
        const cols = sheet.columns || [];
        const totalWidth = cols.reduce((sum, c) => sum + (Number(c.width) || 88), 0);
        const colgroup = '<colgroup>' +
            cols.map((c) => '<col style="width:' + Math.max(40, Number(c.width) || 88) + 'px">').join('') + '</colgroup>';
        const available = wrapEl.clientWidth || 960;
        const width = Math.max(totalWidth, available) + 'px';
        wrapEl.innerHTML = '<table class="dt-table" style="width:' + width + '">' + colgroup +
            buildHeader(sheet) + buildRows(sheet) + '</table>';
        wrapEl.scrollTop = 0;
        wrapEl.scrollLeft = 0;
    }

    function renderTabs() {
        const sheets = (payload && payload.sheets) || [];
        if (!sheets.length) {
            tabsEl.innerHTML = '';
            return;
        }
        tabsEl.innerHTML = sheets.map((s, i) =>
            '<button type="button" class="dt-tab' + (i === activeIndex ? ' active' : '') +
            '" data-idx="' + i + '" title="' + esc(s.name || '') + '">' +
            esc(s.name || ('表 ' + (i + 1))) + '</button>'
        ).join('');
        tabsEl.querySelectorAll('.dt-tab').forEach((btn) => {
            btn.addEventListener('click', () => {
                const idx = Number(btn.dataset.idx);
                if (idx === activeIndex) return;
                activeIndex = idx;
                tabsEl.querySelectorAll('.dt-tab').forEach((b) => b.classList.toggle('active', Number(b.dataset.idx) === idx));
                renderSheet();
            });
        });
    }

    function renderAll() {
        if (metaEl) metaEl.textContent = (payload && payload.meta) || '';
        renderTabs();
        renderSheet();
        if (exportBtn) exportBtn.disabled = false;
    }

    if (exportBtn) {
        exportBtn.addEventListener('click', () => {
            if (!payload) return;
            try {
                const label = KIND === 'followup' ? '随访汇总' : 'AE·SAE汇总';
                const name = PROJECT_NAME + '-' + label + '-' + window.CRA_UTIL.todayISO() + '.xlsx';
                const r = window.CRA_EXPORT.downloadPayload(payload, name);
                toast('已导出：' + r.filename);
            } catch (e) {
                toast('导出失败：' + ((e && e.message) || e));
            }
        });
    }

    async function load() {
        const url = '/api/projects/' + PROJECT_ID + (KIND === 'followup' ? '/followup-table' : '/sae-table');
        try {
            const res = await api('GET', url);
            payload = res;
            activeIndex = 0;
            renderAll();
        } catch (err) {
            if (metaEl) metaEl.textContent = '';
            wrapEl.innerHTML = '<div class="dt-loading">' + esc((err && err.message) || '加载失败') + '</div>';
        }
    }

    load();
})();
