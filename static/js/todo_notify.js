/* 首页日历底部「待办通知」：选择项目与中心，按客户端提醒规则生成可复制 / 可截图的中心待办通知 */
(function () {
    const $ = (id) => document.getElementById(id);
    const btnOpen = $('hmc-todo-notify');
    const layer = $('todo-notify-layer');
    if (!btnOpen || !layer) return;

    let projects = [];
    let centers = [];
    let currentText = '';
    let reqSeq = 0;
    let lastSel = {};
    try { lastSel = JSON.parse(localStorage.getItem('cra_todo_notify_sel') || '{}') || {}; } catch (e) { lastSel = {}; }

    function esc(v) {
        return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
            return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
        });
    }
    function pad2(n) { return String(n).padStart(2, '0'); }
    function nowText() {
        const d = new Date();
        return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    }
    function setMsg(t, isErr) {
        const el = $('tn-msg');
        if (!el) return;
        el.textContent = t || '';
        el.className = 'tn-head-msg' + (isErr ? ' err' : (t ? ' ok' : ''));
    }
    function saveSel() {
        lastSel = { pid: Number($('tn-project').value) || null, cid: Number($('tn-center').value) || null };
        try { localStorage.setItem('cra_todo_notify_sel', JSON.stringify(lastSel)); } catch (e) { /* 忽略存储失败 */ }
    }
    function centerLabel(c) {
        const no = String(c.center_no || '').trim();
        const scope = no ? (no + '中心') : '';
        return [scope, c.center_name || ''].filter(Boolean).join(' · ') || '中心';
    }
    function renderEmpty(text) {
        const sheet = $('tn-sheet');
        if (sheet) sheet.innerHTML = '<div class="tn-empty">' + esc(text || '暂无可生成的内容') + '</div>';
    }
    function renderError(text) {
        const sheet = $('tn-sheet');
        if (sheet) sheet.innerHTML = '<div class="tn-empty tn-empty--err">' + esc(text || '生成失败') + '</div>';
    }

    function renderSheet(data) {
        const sheet = $('tn-sheet');
        if (!sheet) return;
        const center = data.center || {};
        const project = data.project || {};
        const no = String(center.center_no || '').trim();
        const title = (no ? (no + '中心') : (center.center_name || '中心')) + ' · 待办通知';
        const projLine = [project.short_name || '', project.scheme_code ? ('（' + project.scheme_code + '）') : ''].filter(Boolean).join('');
        const head = '<div class="tn-sheet-head">' +
            '<div class="tn-sheet-head-main">' +
                '<div class="tn-sheet-title">' + esc(title) + '</div>' +
                (projLine ? '<div class="tn-sheet-sub">项目：' + esc(projLine) + '</div>' : '') +
                '<div class="tn-sheet-sub">中心：' + esc(centerLabel(center)) + '</div>' +
            '</div>' +
            '<div class="tn-sheet-date">' +
                '<div class="tn-date-day">' + esc(data.today || '') + '</div>' +
                '<div class="tn-date-total">' + (data.total ? ('共 ' + data.total + ' 项待办') : '暂无待办') + '</div>' +
            '</div>' +
        '</div>';
        const cats = data.categories || [];
        const normalCats = cats.filter(function (c) { return c.kind !== 'inventory'; });
        const invCats = cats.filter(function (c) { return c.kind === 'inventory'; });
        let body = '';
        if (!data.total && !invCats.length) {
            body = '<div class="tn-empty">本中心当前没有需要提醒的待办事项</div>';
        } else {
            if (!data.total) body += '<div class="tn-none-note">本中心当前没有需要提醒的待办事项</div>';
            body += normalCats.map(function (cat) {
                const items = (cat.items || []).map(function (it, i) {
                    const meta = [];
                    if (it.date_text) meta.push('<span class="tn-meta-date">' + esc(it.date_text) + '</span>');
                    if (it.status_text) meta.push('<span class="tn-status' + (it.tone ? (' tone-' + it.tone) : '') + '">' + esc(it.status_text) + '</span>');
                    return '<li class="tn-item">' +
                        '<span class="tn-item-no">' + (i + 1) + '</span>' +
                        '<div class="tn-item-main">' +
                            '<span class="tn-item-title">' + esc(it.title) + '</span>' +
                            (meta.length ? '<span class="tn-item-meta">' + meta.join('') + '</span>' : '') +
                        '</div>' +
                    '</li>';
                }).join('');
                return '<section class="tn-cat">' +
                    '<div class="tn-cat-head">' +
                        '<span class="tn-cat-name">' + esc(cat.name) + '</span>' +
                        '<span class="tn-cat-count">' + (cat.items || []).length + '</span>' +
                    '</div>' +
                    '<ol class="tn-list">' + items + '</ol>' +
                '</section>';
            }).join('');
            body += invCats.map(function (cat) {
                const rows = (cat.items || []).map(function (it) {
                    return '<div class="tn-inv-item">' +
                        '<span class="tn-inv-title">' + esc(it.title) + '</span>' +
                        (it.meta ? '<span class="tn-inv-meta">' + esc(it.meta) + '</span>' : '') +
                    '</div>';
                }).join('');
                return '<section class="tn-cat tn-cat--inventory">' +
                    '<div class="tn-cat-head">' +
                        '<span class="tn-cat-name">' + esc(cat.name) + '</span>' +
                        (cat.note ? '<span class="tn-cat-note">' + esc(cat.note) + '</span>' : '') +
                    '</div>' +
                    '<div class="tn-inv-list">' + (rows || '<div class="tn-inv-empty">暂无剩余库存</div>') + '</div>' +
                '</section>';
            }).join('');
        }
        const foot = '<div class="tn-sheet-foot">' +
            '<span>数据来自 CRA 工作台</span>' +
            '<span>生成时间：' + esc(nowText()) + '</span>' +
        '</div>';
        sheet.innerHTML = head + body + foot;
    }

    function fillProjects() {
        const sel = $('tn-project');
        if (!sel) return;
        if (!projects.length) {
            sel.innerHTML = '<option value="">暂无进行中的项目</option>';
            return;
        }
        sel.innerHTML = projects.map(function (p) {
            const name = [p.letter || '', p.short_name || ('项目 ' + p.id)].filter(Boolean).join(' ');
            return '<option value="' + p.id + '">' + esc(name) + '</option>';
        }).join('');
        const want = Number(lastSel.pid);
        if (want && projects.some((p) => p.id === want)) sel.value = String(want);
    }

    async function loadCenters() {
        const pid = Number($('tn-project').value) || 0;
        const sel = $('tn-center');
        if (!sel) return;
        reqSeq++;
        if (!pid) {
            centers = [];
            sel.innerHTML = '<option value="">暂无中心</option>';
            currentText = '';
            renderEmpty('暂无可通知的中心');
            setMsg('');
            return;
        }
        setMsg('正在加载中心…');
        const res = await api('GET', '/api/projects/' + pid + '/centers');
        centers = (res.centers || []).filter((c) => !c.archived_at);
        if (!centers.length) {
            sel.innerHTML = '<option value="">暂无进行中的中心</option>';
            currentText = '';
            renderEmpty('该项目暂无进行中的中心');
            setMsg('');
            return;
        }
        sel.innerHTML = centers.map(function (c) {
            return '<option value="' + c.id + '">' + esc(centerLabel(c)) + '</option>';
        }).join('');
        const want = Number(lastSel.cid);
        if (want && centers.some((c) => c.id === want)) sel.value = String(want);
        saveSel();
        await generate();
    }

    async function generate() {
        const cid = Number($('tn-center').value) || 0;
        const seq = ++reqSeq;
        if (!cid) {
            currentText = '';
            renderEmpty('暂无可通知的中心');
            return;
        }
        setMsg('正在汇总待办事项…');
        try {
            const data = await api('GET', '/api/centers/' + cid + '/todo-notify');
            if (seq !== reqSeq) return;
            currentText = data.text || '';
            renderSheet(data);
            setMsg(data.total ? ('共汇总 ' + data.total + ' 项待办') : '本中心当前没有需要提醒的待办事项');
        } catch (e) {
            if (seq !== reqSeq) return;
            currentText = '';
            renderError((e && e.message) || '生成待办通知失败');
            setMsg((e && e.message) || '生成待办通知失败', true);
        }
    }

    async function open() {
        layer.hidden = false;
        setMsg('');
        try {
            if (!projects.length) {
                const ov = await api('GET', '/api/home/overview');
                projects = ov.projects || [];
            }
            fillProjects();
            await loadCenters();
        } catch (e) {
            setMsg((e && e.message) || '加载项目失败', true);
            renderError((e && e.message) || '加载失败');
        }
    }
    function close() {
        layer.hidden = true;
    }

    async function copyText() {
        if (!currentText) {
            setMsg('暂无可复制的通知内容', true);
            return;
        }
        let ok = false;
        try {
            if (navigator.clipboard && window.isSecureContext) {
                await navigator.clipboard.writeText(currentText);
                ok = true;
            }
        } catch (e) { ok = false; }
        if (!ok) {
            try {
                const ta = document.createElement('textarea');
                ta.value = currentText;
                ta.setAttribute('readonly', 'readonly');
                ta.style.position = 'fixed';
                ta.style.left = '-9999px';
                document.body.appendChild(ta);
                ta.select();
                ok = document.execCommand('copy');
                document.body.removeChild(ta);
            } catch (e) { ok = false; }
        }
        if (ok) setMsg('已复制文字，可直接粘贴发送给中心人员');
        else setMsg('复制失败，请手动选中内容复制', true);
    }

    btnOpen.addEventListener('click', function () { open(); });
    $('tn-close').addEventListener('click', close);
    $('tn-copy').addEventListener('click', copyText);
    layer.addEventListener('click', function (e) { if (e.target === layer) close(); });
    $('tn-project').addEventListener('change', function () {
        saveSel();
        loadCenters().catch(function (e) {
            setMsg((e && e.message) || '加载中心失败', true);
        });
    });
    $('tn-center').addEventListener('change', function () {
        saveSel();
        generate();
    });
    if (window.__craTodoNotifyKey) document.removeEventListener('keydown', window.__craTodoNotifyKey);
    window.__craTodoNotifyKey = function (e) {
        if (e.key === 'Escape' && !layer.hidden) close();
    };
    document.addEventListener('keydown', window.__craTodoNotifyKey);
})();
