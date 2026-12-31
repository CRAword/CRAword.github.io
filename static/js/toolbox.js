/* 首页工具箱：常用窗期计算 + 器械相关性判定。
   窗期预设存服务端全局设置；基线日期与判定输入只在本页内存，关掉即清。 */
(function () {
    'use strict';

    const layer = document.getElementById('toolbox-layer');
    if (!layer) return;
    const $ = (id) => document.getElementById(id);
    const host = document.querySelector('.home-shell') || document.querySelector('.project-shell');
    const rulesList = $('tw-rules-list');
    const pane = $('tw-pane');

    let windows = [];
    let selected = -1;
    let baseline = '';
    let loaded = false;

    /* ---------------- 日期 ---------------- */
    function todayDate() {
        const d = new Date();
        return new Date(d.getFullYear(), d.getMonth(), d.getDate());
    }
    function parseYmd(text) {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text || '');
        return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
    }
    function fmtYmd(d) {
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
            '-' + String(d.getDate()).padStart(2, '0');
    }
    function addDays(d, n) {
        const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
        x.setDate(x.getDate() + n);
        return x;
    }
    function diffDays(a, b) {
        return Math.round((a - b) / 86400000);
    }

    /* ---------------- 复制 ---------------- */
    function fallbackCopy(text, done) {
        try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand('copy');
            document.body.removeChild(ta);
            done(ok);
        } catch (e) {
            done(false);
        }
    }
    function copyText(text, btn) {
        const original = btn.textContent;
        const done = (ok) => {
            btn.textContent = ok ? '已复制' : '复制失败';
            setTimeout(function () { btn.textContent = original; }, 1600);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () { done(true); },
                function () { fallbackCopy(text, done); });
            return;
        }
        fallbackCopy(text, done);
    }

    /* ---------------- 窗期规则 ---------------- */
    function ruleSummary(w) {
        const sym = w.entry_offset_days === w.exit_offset_days;
        return '基线后 ' + w.base_days + ' 天 · ' + (sym
            ? '±' + w.entry_offset_days + ' 天'
            : '-' + w.entry_offset_days + ' / +' + w.exit_offset_days + ' 天');
    }

    async function loadWindows() {
        rulesList.innerHTML = '<div class="tw-empty">加载中…</div>';
        pane.innerHTML = '<div class="tw-empty-pane">加载中…</div>';
        try {
            const data = await api('GET', '/api/tools/visit-windows');
            windows = Array.isArray(data.windows) ? data.windows : [];
            loaded = true;
            selected = windows.length ? 0 : -1;
            renderRules();
            renderPane();
        } catch (err) {
            rulesList.innerHTML = '';
            pane.innerHTML = '<div class="tw-empty-pane">窗期预设加载失败：' + esc(err.message) + '</div>';
        }
    }

    function renderRules() {
        if (!windows.length) {
            rulesList.innerHTML = '<div class="tw-empty">还没有常用窗期。<br>点右上「＋ 新增」保存第一条。</div>';
            return;
        }
        rulesList.innerHTML = windows.map(function (w, i) {
            return '<div class="tw-rule' + (i === selected ? ' is-on' : '') + '" data-i="' + i + '">' +
                '<div class="tw-rule-name">' + esc(w.name) + '</div>' +
                '<div class="tw-rule-meta">' + esc(ruleSummary(w)) + '</div>' +
                '<button type="button" class="tw-rule-edit" title="编辑">✎</button>' +
            '</div>';
        }).join('');
    }

    function renderPane() {
        if (!windows.length) {
            pane.innerHTML = '<div class="tw-empty-pane">还没有保存的窗期规则。<br>' +
                '先保存一条「基线后 N 天 + 前后窗」，之后填任意基线日期就能算。<br>' +
                '<button type="button" class="btn btn-primary btn-sm" id="tw-empty-new">新增窗期</button></div>';
            $('tw-empty-new').addEventListener('click', function () { openForm(-1); });
            return;
        }
        if (selected < 0 || selected >= windows.length) selected = 0;
        const w = windows[selected];
        pane.innerHTML = '<div class="tw-calc">' +
            '<div class="tw-calc-head"><div>' +
                '<div class="tw-calc-name">' + esc(w.name) + '</div>' +
                '<div class="tw-calc-rule">' + esc(ruleSummary(w)) + '</div>' +
            '</div></div>' +
            '<div class="tw-date-row"><label for="tw-baseline">基线日期</label>' +
                '<input type="date" class="input input-sm tw-date-input" id="tw-baseline" value="' + esc(baseline) + '">' +
                '<button type="button" class="tw-today-link" id="tw-today">今天</button></div>' +
            '<div id="tw-out"></div>' +
        '</div>';
        const input = $('tw-baseline');
        const sync = function () { baseline = input.value; renderResult(); };
        input.addEventListener('input', sync);
        input.addEventListener('change', sync);
        $('tw-today').addEventListener('click', function () {
            baseline = fmtYmd(todayDate());
            input.value = baseline;
            renderResult();
        });
        renderResult();
    }

    function windowStatus(entry, exit) {
        const t = todayDate();
        const before = diffDays(entry, t);
        const after = diffDays(exit, t);
        if (before > 0) return { text: '未入窗 · 距入窗 ' + before + ' 天', cls: '' };
        if (after < 0) return { text: '已出窗 ' + (-after) + ' 天', cls: 'is-out' };
        if (after === 0) return { text: '今天出窗', cls: 'is-ok' };
        return { text: '窗内 · 距出窗 ' + after + ' 天', cls: 'is-ok' };
    }

    function renderResult() {
        const out = $('tw-out');
        if (!out) return;
        const w = windows[selected];
        const base = parseYmd(baseline);
        if (!w || !base) {
            out.innerHTML = '<div class="tw-hint">输入基线日期后显示计划日与可访窗口。</div>';
            return;
        }
        const plan = addDays(base, w.base_days);
        const entry = addDays(plan, -w.entry_offset_days);
        const exit = addDays(plan, w.exit_offset_days);
        const st = windowStatus(entry, exit);
        out.innerHTML = '<div class="tw-result">' +
            '<div class="tw-result-head"><span class="tw-result-title">计算结果</span>' +
                '<button type="button" class="btn btn-ghost btn-sm" id="tw-copy">复制结果</button></div>' +
            '<div class="tw-res-row"><span class="tw-res-k">计划日期</span>' +
                '<span class="tw-res-v">' + fmtYmd(plan) + '</span></div>' +
            '<div class="tw-res-row"><span class="tw-res-k">可访窗口</span>' +
                '<span class="tw-res-v">' + fmtYmd(entry) + ' 至 ' + fmtYmd(exit) + '</span></div>' +
            '<div class="tw-res-row"><span class="tw-res-k">今天</span>' +
                '<span class="tw-res-v ' + st.cls + '">' + esc(st.text) + '</span></div>' +
        '</div>';
        $('tw-copy').addEventListener('click', function () {
            const text = '【' + w.name + '】\n' +
                '规则：' + ruleSummary(w) + '\n' +
                '基线：' + fmtYmd(base) + '\n' +
                '计划：' + fmtYmd(plan) + '\n' +
                '可访：' + fmtYmd(entry) + ' 至 ' + fmtYmd(exit) + '\n' +
                '今天：' + st.text;
            copyText(text, this);
        });
    }

    function numOrNull(el) {
        const s = String(el.value || '').trim();
        if (!/^\d+$/.test(s)) return null;
        const n = Number(s);
        return n <= 3650 ? n : null;
    }

    function openForm(index) {
        const editing = index >= 0;
        const current = editing ? windows[index]
            : { name: '', base_days: 28, entry_offset_days: 3, exit_offset_days: 3 };
        openModal(editing ? '编辑窗期' : '新增窗期', function (body, ctx) {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form ui-form--2">' +
                CraForm.field('窗期名称', CraForm.text('name', current.name, '如 第4周访视')) +
                CraForm.field('基线后第几天',
                    '<input class="input input-sm" data-k="base_days" inputmode="numeric" ' +
                    'placeholder="如 28" value="' + esc(current.base_days) + '">') +
                '<div class="ui-field"><span class="ui-field-label">偏移方式</span>' +
                    '<label class="ui-radio-row ui-inline-label"><input type="checkbox" class="nr-check" ' +
                    'data-role="sym"> 前后对称</label></div>' +
                CraForm.field('对称偏移（± 天）',
                    '<input class="input input-sm" data-k="offset" inputmode="numeric" ' +
                    'placeholder="如 3" value="' + esc(current.entry_offset_days) + '">') +
                CraForm.field('提前天数（入窗）',
                    '<input class="input input-sm" data-k="entry_offset" inputmode="numeric" ' +
                    'placeholder="如 3" value="' + esc(current.entry_offset_days) + '">') +
                CraForm.field('延后天数（出窗）',
                    '<input class="input input-sm" data-k="exit_offset" inputmode="numeric" ' +
                    'placeholder="如 3" value="' + esc(current.exit_offset_days) + '">') +
                '</div>';
            const fName = body.querySelector('[data-k="name"]');
            const fSym = body.querySelector('[data-role="sym"]');
            const symField = body.querySelector('[data-k="offset"]').closest('.ui-field');
            const asymFields = [body.querySelector('[data-k="entry_offset"]').closest('.ui-field'),
                body.querySelector('[data-k="exit_offset"]').closest('.ui-field')];
            fName.maxLength = 40;
            fSym.checked = current.entry_offset_days === current.exit_offset_days;
            const syncSym = function () {
                symField.hidden = !fSym.checked;
                asymFields.forEach(function (field) { field.hidden = fSym.checked; });
            };
            syncSym();
            fSym.addEventListener('change', syncSym);
            fName.focus();
            if (editing) {
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'btn btn-ghost btn-sm ov-mt-del';
                delBtn.textContent = '删除此窗期';
                ctx.foot.insertBefore(delBtn, ctx.foot.firstChild);
                armButton(delBtn, function () { deleteWindow(index, ctx, delBtn); }, '确认删除');
            }
            return async function () { saveForm(index, body, ctx); };
        });
    }

    async function saveForm(index, body, ctx) {
        const fName = body.querySelector('[data-k="name"]');
        const fBase = body.querySelector('[data-k="base_days"]');
        const fSym = body.querySelector('[data-role="sym"]');
        const name = fName.value.trim();
        const base = numOrNull(fBase);
        const offIn = numOrNull(body.querySelector(fSym.checked ? '[data-k="offset"]' : '[data-k="entry_offset"]'));
        const offOut = numOrNull(body.querySelector(fSym.checked ? '[data-k="offset"]' : '[data-k="exit_offset"]'));
        if (!name) {
            ctx.setMsg('请填写窗期名称', 'error');
            fName.focus();
            return;
        }
        if (base === null || offIn === null || offOut === null) {
            ctx.setMsg('天数需填 0–3650 的整数', 'error');
            return;
        }
        const arr = windows.slice();
        const editing = index >= 0;
        const idx = editing ? index : arr.length;
        const next = { name: name, base_days: base, entry_offset_days: offIn, exit_offset_days: offOut };
        if (editing) arr[idx] = next;
        else arr.push(next);
        ctx.disableSave(true);
        ctx.setMsg('保存中…', '');
        try {
            const data = await api('PUT', '/api/tools/visit-windows', { windows: arr });
            windows = Array.isArray(data.windows) ? data.windows : arr;
            selected = Math.min(idx, windows.length - 1);
            ctx.close();
            renderRules();
            renderPane();
        } catch (err) {
            ctx.setMsg(err.message, 'error');
            ctx.disableSave(false);
        }
    }

    async function deleteWindow(index, ctx, btn) {
        if (index < 0) return;
        const arr = windows.slice();
        arr.splice(index, 1);
        btn.disabled = true;
        ctx.setMsg('删除中…', '');
        try {
            const data = await api('PUT', '/api/tools/visit-windows', { windows: arr });
            windows = Array.isArray(data.windows) ? data.windows : arr;
            selected = windows.length ? Math.min(index, windows.length - 1) : -1;
            ctx.close();
            renderRules();
            renderPane();
        } catch (err) {
            ctx.setMsg(err.message, 'error');
            btn.disabled = false;
        }
    }

    rulesList.addEventListener('click', function (e) {
        const edit = e.target.closest('.tw-rule-edit');
        if (edit) {
            e.stopPropagation();
            openForm(Number(edit.closest('.tw-rule').dataset.i));
            return;
        }
        const row = e.target.closest('.tw-rule');
        if (!row) return;
        selected = Number(row.dataset.i);
        renderRules();
        renderPane();
    });
    $('tw-new').addEventListener('click', function () { openForm(-1); });

    /* ---------------- 器械相关性 ---------------- */
    const devItems = Array.prototype.slice.call(document.querySelectorAll('#tool-device .tdev-item'));
    const devRadios = Array.prototype.slice.call(document.querySelectorAll('#tool-device input[type="radio"]'));
    const devRelatedKeys = ['r-time', 'r-known', 'r-dechallenge', 'r-rechallenge', 'r-other'];
    const devUnrelatedKeys = ['u-time', 'u-type', 'u-other'];

    function readDevice() {
        const values = {};
        const labels = {};
        devItems.forEach(function (item) {
            const checked = item.querySelector('input[type="radio"]:checked');
            values[item.dataset.key] = checked ? checked.value : '';
            labels[item.dataset.key] = item.dataset.label;
        });
        return { values: values, labels: labels };
    }

    function deviceVerdict(values) {
        const related = devRelatedKeys.filter(function (key) { return values[key] === 'yes'; }).length;
        const unrelated = devUnrelatedKeys.filter(function (key) { return values[key] === 'yes'; }).length;
        const answered = devItems.filter(function (item) { return !!values[item.dataset.key]; }).length;
        const detail = '支持有关：' + related + ' / 5；支持无关：' + unrelated + ' / 3；未判断：' + (8 - answered) + ' 项。';
        const conflicts = [];
        if (values['r-time'] === 'yes' && values['u-time'] === 'yes') conflicts.push('时间关系同时满足“存在”和“不存在”');
        if (values['r-known'] === 'yes' && values['u-type'] === 'yes') conflicts.push('器械风险解释与事件类型不可能由器械导致同时成立');
        if (values['r-other'] === 'yes' && values['u-other'] === 'yes') conflicts.push('“无法用其他因素解释”与“可用其他因素解释”同时成立');
        if (conflicts.length) {
            return { kind: 'conflict', text: '证据冲突，需人工复核', detail: conflicts.join('；') + '。' + detail };
        }
        if (related >= 2 && unrelated >= 1) {
            return { kind: 'conflict', text: '证据冲突，需人工复核', detail: '有关组与无关组同时达到“可能”阈值。' + detail };
        }
        if (related === 5) return { kind: 'decided', text: '按内置规则推演：肯定有关', detail: detail };
        if (unrelated === 3) return { kind: 'decided', text: '按内置规则推演：肯定无关', detail: detail };
        if (related >= 2) return { kind: 'decided', text: '按内置规则推演：可能有关', detail: detail };
        if (unrelated >= 1) return { kind: 'decided', text: '按内置规则推演：可能无关', detail: detail };
        if (!answered) return { kind: '', text: '请选择各项判断。', detail: '“不满足”和“无法判断”均不计入满足数。' };
        return { kind: '', text: '未达到已列判定条件。', detail: detail };
    }

    function updateDevice() {
        const data = readDevice();
        const related = devRelatedKeys.filter(function (key) { return data.values[key] === 'yes'; }).length;
        const unrelated = devUnrelatedKeys.filter(function (key) { return data.values[key] === 'yes'; }).length;
        $('dev-related-count').textContent = related + ' / 5';
        $('dev-unrelated-count').textContent = unrelated + ' / 3';
        const verdict = deviceVerdict(data.values);
        const result = $('dev-result');
        result.className = 'tdev-result' + (verdict.kind ? ' is-' + verdict.kind : '');
        result.innerHTML = '<b>' + esc(verdict.text) + '</b><div class="tdev-result-detail">' + esc(verdict.detail) + '</div>';
    }

    devRadios.forEach(function (radio) { radio.addEventListener('change', updateDevice); });
    $('dev-clear').addEventListener('click', function () {
        devRadios.forEach(function (radio) { radio.checked = false; });
        $('dev-event').value = '';
        updateDevice();
    });
    $('dev-copy').addEventListener('click', function () {
        const data = readDevice();
        const verdict = deviceVerdict(data.values);
        const related = devRelatedKeys.filter(function (key) { return data.values[key] === 'yes'; })
            .map(function (key) { return data.labels[key]; });
        const unrelated = devUnrelatedKeys.filter(function (key) { return data.values[key] === 'yes'; })
            .map(function (key) { return data.labels[key]; });
        const name = $('dev-event').value.trim();
        const text = '【器械相关性判定】' + (name || '未填写事件名称') + '\n' +
            '依据：2022 年《医疗器械_体外诊断试剂临床试验严重不良事件报告表范本》6.9.1 / 6.9.2\n' +
            '核验状态：尚未核验新版\n' +
            '结论：' + verdict.text + '\n' +
            '有关组符合项：' + (related.length ? related.join('；') : '无') + '\n' +
            '无关组符合项：' + (unrelated.length ? unrelated.join('；') : '无') + '\n' +
            '说明：本结果按内置规则推演，最终因果判定与报告时限以当前方案和法规要求为准。';
        copyText(text, this);
    });
    updateDevice();

    /* ---------------- 弹窗开合 ---------------- */
    function placeLayer() {
        if (!host) return;
        const r = host.getBoundingClientRect();
        layer.style.top = r.top + 'px';
        layer.style.left = r.left + 'px';
        layer.style.width = r.width + 'px';
        layer.style.height = r.height + 'px';
    }

    const toolTabs = Array.prototype.slice.call(document.querySelectorAll('.toolbox-tabs .cd-tab'));
    const toolPages = Array.prototype.slice.call(document.querySelectorAll('.toolbox-page'));

    function activateTool(tool) {
        toolTabs.forEach(function (tab) {
            const active = tab.dataset.tool === tool;
            tab.classList.toggle('active', active);
            tab.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        toolPages.forEach(function (page) {
            const active = page.id === 'tool-' + tool;
            page.hidden = !active;
            page.classList.toggle('active', active);
        });
    }

    function closeToolbox() {
        layer.hidden = true;
    }

    function openToolbox() {
        ['ov-log-close', 'ov-rep-close', 'hmc-day-close', 'settings-close'].forEach(function (id) {
            const btn = $(id);
            if (btn) btn.click();
        });
        activateTool('window');
        placeLayer();
        layer.hidden = false;
        if (!loaded) loadWindows();
        else renderPane();
    }

    $('btn-toolbox').addEventListener('click', openToolbox);
    $('toolbox-close').addEventListener('click', closeToolbox);
    (function bindMask() {
        let downOnMask = false;
        layer.addEventListener('pointerdown', function (e) { downOnMask = e.target === layer; });
        layer.addEventListener('pointerup', function (e) {
            if (downOnMask && e.target === layer) closeToolbox();
            downOnMask = false;
        });
    })();
    window.addEventListener('resize', function () {
        if (!layer.hidden) placeLayer();
    });
    document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape' || layer.hidden || document.querySelector('.ov-modal-mask')) return;
        closeToolbox();
    });

    toolTabs.forEach(function (tab) {
        tab.addEventListener('click', function () { activateTool(tab.dataset.tool); });
    });
})();

/* 关于开发者 / 赞赏开发者：独立轻量弹窗，不加载工具箱数据。 */
(function () {
    'use strict';
    const aboutLayer = document.getElementById('about-developer-layer');
    const rewardLayer = document.getElementById('reward-developer-layer');
    if (!aboutLayer || !rewardLayer) return;

    let returnFocus = null;
    function closeOtherPanels() {
        ['ov-log-close', 'ov-rep-close', 'hmc-day-close', 'settings-close', 'toolbox-close']
            .forEach(function (id) {
                const button = document.getElementById(id);
                if (button) button.click();
            });
    }

    function openLayer(layer) {
        if (aboutLayer.hidden && rewardLayer.hidden) returnFocus = document.activeElement;
        closeOtherPanels();
        aboutLayer.hidden = layer !== aboutLayer;
        rewardLayer.hidden = layer !== rewardLayer;
        const close = layer.querySelector('.home-modal-close');
        if (close) close.focus();
    }

    function closeLayers() {
        aboutLayer.hidden = true;
        rewardLayer.hidden = true;
        if (returnFocus && typeof returnFocus.focus === 'function') returnFocus.focus();
        returnFocus = null;
    }

    document.getElementById('btn-about-developer').addEventListener('click', function () {
        openLayer(aboutLayer);
    });
    document.getElementById('btn-reward-developer').addEventListener('click', function () {
        openLayer(rewardLayer);
    });
    document.getElementById('about-to-reward').addEventListener('click', function () {
        openLayer(rewardLayer);
    });
    document.getElementById('about-developer-close').addEventListener('click', closeLayers);
    document.getElementById('reward-developer-close').addEventListener('click', closeLayers);

    [aboutLayer, rewardLayer].forEach(function (layer) {
        let downOnMask = false;
        layer.addEventListener('pointerdown', function (e) { downOnMask = e.target === layer; });
        layer.addEventListener('pointerup', function (e) {
            if (downOnMask && e.target === layer) closeLayers();
            downOnMask = false;
        });
    });
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && (!aboutLayer.hidden || !rewardLayer.hidden)) closeLayers();
    });
})();
