/* 首页 · 全项目工作日志 / 工作报表
   按项目分组，项目顺序跟随字母序号；无待办/无记录的项目也显示，内容为「无」。 */
(function () {
    const logLayer = document.getElementById('ov-log-layer');
    const logCard = document.getElementById('ov-log-panel');
    const repLayer = document.getElementById('ov-rep-layer');
    if (!logLayer || !repLayer) return;

    const logBody = document.getElementById('ov-log-body');
    const logRange = document.getElementById('ov-log-range');
    const logMaxBtn = document.getElementById('ov-log-max');
    const logEditor = document.getElementById('ov-log-editor');
    const logEditorScrim = document.getElementById('ov-log-editor-scrim');
    const logEditorTitle = document.getElementById('ov-log-editor-title');
    const logEditorBody = document.getElementById('ov-log-editor-body');
    const logEditorMsg = document.getElementById('ov-log-editor-msg');
    const logEditorSave = document.getElementById('ov-log-editor-save');
    /* 面板定位宿主：整个白框（含右侧项目列表），打开时整页覆盖，只留顶栏 */
    const panelHost = document.querySelector('.project-shell');

    function mondayOf(d) {
        const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
        x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
        return x;
    }
    function todayDate() {
        const d = new Date();
        return new Date(d.getFullYear(), d.getMonth(), d.getDate());
    }
    function fmtDate(d) {
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
            '-' + String(d.getDate()).padStart(2, '0');
    }
    function parseDate(s) {
        const p = s.split('-');
        return new Date(+p[0], +p[1] - 1, +p[2]);
    }
    function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
    const WEEK_CN = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
    const TL_SOURCE = { enroll: '入组', fail: '筛败', followup: '随访', unscheduled: '计划外访视', ae: 'AE记录', pd: 'PD上报', endpoint: '终点随访', sae: 'SAE上报', device: '药械', drug: '药物', tracker: '追踪', monitoring: '监查', expense: '付款' };

    function fmtCN(d) { return fmtDate(d) + ' ' + WEEK_CN[(d.getDay() + 6) % 7]; }

    /* 项目名称文本：类型简称 + 名称 + 方案编号（编号空省略） */
    function projNameLabel(p) {
        const code = p.scheme_code || '';
        return (p.type_tag || '') + ' ' + (p.short_name || '') + (code ? ' ' + code : '');
    }
    /* 项目卡：字母序号 + 类型简称 + 名称 + 方案编号 + 右侧条数 */
    function projectCardHtml(p, count) {
        const label = projNameLabel(p);
        return '<div class="hm-proj-card">' +
            '<span class="rn">' + esc(p.letter || '') + '</span>' +
            '<span class="nm" data-tip="' + esc(label) + '" data-tip-overflow>' + esc(label) + '</span>' +
            (count ? '<span class="cnt">' + count + ' 条</span>' : '') +
            '</div>';
    }

    /* ============================================================
       全项目工作日志：按周 7 格台账，格内按项目分组
       ============================================================ */
    let logWeek = mondayOf(new Date());
    let logData = null;
    let logItemsById = {};

    function syncLogHead() {
        const tBtn = document.getElementById('ov-log-today');
        const atHome = fmtDate(logWeek) === fmtDate(mondayOf(new Date()));
        tBtn.disabled = atHome;
        tBtn.title = atHome ? '当前即今天所在周' : '点击回到今天所在周';
    }

    function logItemHtml(it) {
        const pid = it.project_id;
        let tag = it.type_label || TL_SOURCE[it.source];
        if (!it.type_label && it.kind === 'device') tag = it.sub === 'use' ? '器械•使用' : (it.sub === 'back' ? '药械•回收' : (it.sub === 'pack' ? '空包•回收' : '药械•入库'));
        if (!it.type_label && it.kind === 'drug') tag = it.sub === 'dispense' ? '药物•发药' : '药物•入库';
        const tagHtml = tag ? '<i class="ov-tl-tag ov-tl-tag--' + it.source + '">' + tag + '</i>' : '';
        const textHtml = '<span class="ov-tl-text ov-tl-text--clamp" data-tip="' + esc(it.content) + '" data-tip-overflow>' + esc(it.content) + '</span>';
        if (it.kind === 'enroll' || it.kind === 'fail' || it.kind === 'visit' ||
            it.kind === 'endpoint') {
            return '<a class="ov-tl-item ov-tl-item--visit" href="/project/' + pid +
                '/subjects/' + it.subject_id + '">' + tagHtml + textHtml + '</a>';
        }
        if (it.kind === 'ae' || it.kind === 'pd' || it.kind === 'unscheduled') {
            const tab = it.kind === 'ae' ? 'ae' : (it.kind === 'pd' ? 'pd' : 'visits');
            return '<a class="ov-tl-item ov-tl-item--visit" href="/project/' + pid +
                '/subjects/' + it.subject_id + '#' + tab + '">' + tagHtml + textHtml + '</a>';
        }
        if (it.kind === 'device') {
            return '<a class="ov-tl-item ov-tl-item--visit" href="/project/' + pid +
                '/centers/' + it.center_id + '/devices' +
                (it.link_query ? '?' + it.link_query : '') + '">' + tagHtml + textHtml + '</a>';
        }
        if (it.kind === 'drug') {
            return '<a class="ov-tl-item ov-tl-item--visit" href="/project/' + pid +
                '/centers/' + it.center_id + '/drugs' +
                (it.link_query ? '?' + it.link_query : '') + '">' + tagHtml + textHtml + '</a>';
        }
        if (it.kind === 'sae') {
            const href = it.subject_id
                ? '/project/' + pid + '/subjects/' + it.subject_id +
                    '?sae=' + it.sae_id + '#sae'
                : '/project/' + pid + '/data/sae';
            return '<a class="ov-tl-item ov-tl-item--visit" href="' + href + '">' +
                tagHtml + textHtml + '</a>';
        }
        if (it.kind === 'monitor') {
            return '<a class="ov-tl-item ov-tl-item--visit" href="/project/' + pid +
                '/centers/' + it.center_id + '/monitoring">' + tagHtml + textHtml + '</a>';
        }
        if (it.kind === 'expense') {
            return '<a class="ov-tl-item ov-tl-item--visit" href="/project/' + pid +
                '/centers/' + it.center_id + '/expenses">' + tagHtml + textHtml + '</a>';
        }
        if (it.source === 'manual') {
            const centerLabel = it.center_id ? ((it.center_no || '') + '中心') : '全中心';
            const fullTitle = it.task_name + (it.remark ? '\n' + it.remark : '');
            return '<div class="ov-tl-item ov-tl-item--manual" data-id="' + it.id + '" data-pid="' + pid + '">' +
                '<i class="ov-tl-tag ov-tl-tag--manual">' + esc(it.task_type || '自定义任务') + '</i>' +
                '<span class="ov-tl-text ov-tl-text--clamp" data-tip="' + esc(fullTitle) + '" data-tip-overflow>' +
                esc(centerLabel) + ' ' + esc(it.task_name) +
                (it.remark ? ' ' + esc(it.remark) : '') + '</span>' +
                '<button type="button" class="ov-tl-del" title="删除此记录">✕</button></div>';
        }
        return '<div class="ov-tl-item" data-id="' + it.id + '" data-pid="' + pid + '">' + tagHtml +
            textHtml + '<button type="button" class="ov-tl-del" title="删除此记录">✕</button></div>';
    }

    function renderLogs(data) {
        logData = data;
        const ws = parseDate(data.week_start);
        const projects = data.projects || [];
        logRange.textContent = data.week_start + ' ~ ' + data.week_end;
        syncLogHead();
        const todayStr = fmtDate(new Date());
        const byKey = {};
        const seen = {};
        logItemsById = {};
        data.items.forEach(function (it) {
            const k = it.log_date + '|' + it.project_id;
            (byKey[k] = byKey[k] || []).push(it);
            logItemsById[String(it.id)] = it;
            seen[it.project_id] = true;
        });
        let html = '<div class="ov-week-grid ov-week-headrow">';
        for (let i = 0; i < 7; i++) {
            const d = addDays(ws, i);
            const ds = fmtDate(d);
            html += '<div class="ov-week-day' + (ds === todayStr ? ' is-today' : '') + '">' +
                '<b>' + WEEK_CN[i] + '</b><span>' + ds.slice(5) + '</span></div>';
        }
        html += '</div>';
        html += '<div class="ov-tl-cells">';
        for (let i = 0; i < 7; i++) {
            const d = fmtDate(addDays(ws, i));
            html += '<div class="ov-tl-cell' + (d === todayStr ? ' is-today' : '') + '" data-date="' + d + '">' +
                '<div class="ov-tl-list">';
            projects.forEach(function (p) {
                const list = byKey[d + '|' + p.id] || [];
                if (!list.length) return;
                html += '<div class="hm-log-group">' + projectCardHtml(p, 0);
                list.forEach(function (it) { html += logItemHtml(it); });
                html += '</div>';
            });
            html += '<button type="button" class="ov-tl-logadd" title="手动补记一条工作日志">添加自定义日志</button>';
            html += '</div></div>';
        }
        html += '</div>';
        const missing = projects.filter(function (p) { return !seen[p.id]; });
        if (missing.length) {
            html += '<div class="hm-log-empty">本周无记录：' +
                missing.map(function (p) { return esc(p.short_name + (p.scheme_code ? ' ' + p.scheme_code : '')); }).join('、') + '</div>';
        }
        logBody.innerHTML = html;
        logBody.querySelectorAll('.ov-tl-del').forEach(function (btn) {
            armButton(btn, async function () {
                try {
                    const row = btn.closest('.ov-tl-item');
                    const it = logItemsById[String(row.dataset.id)] || null;
                    await api('DELETE', '/api/task-logs/' + row.dataset.id);
                    document.dispatchEvent(new CustomEvent('manual:changed', {
                        detail: { kind: 'log', action: 'delete', item: it, previous: it },
                    }));
                } catch (err) {
                    alert(err.message || '删除失败');
                }
            });
        });
    }

    async function loadLogs() {
        logBody.innerHTML = '<div class="ov-week-empty">加载中…</div>';
        try {
            const data = await api('GET', '/api/home/task-logs?week_start=' + fmtDate(logWeek));
            renderLogs(data);
            logBody.scrollTop = 0;
        } catch (err) {
            logBody.innerHTML = '<div class="ov-week-empty">加载失败：' + esc(err.message) + '</div>';
        }
    }

    function closeLogEditor() {
        logEditor.hidden = true;
        logEditorScrim.hidden = true;
        logEditorBody.innerHTML = '';
        setMsg(logEditorMsg, '');
        logEditorSave.disabled = false;
        logEditorSave.onclick = null;
    }

    function openLogEditor(title) {
        logEditorTitle.textContent = title;
        setMsg(logEditorMsg, '');
        logEditorSave.disabled = false;
        logEditorBody.scrollTop = 0;
        logEditorScrim.hidden = false;
        logEditor.hidden = false;
    }

    async function openManualTaskForm(date, item, useModal) {
        const isEdit = !!item;
        const projects = await window.ManualTodoForm.fetchProjects();
        if (!isEdit && !projects.length) {
            alert('请先创建项目');
            return;
        }
        if (useModal) {
            window.ManualTodoForm.open(item, { date: date, projects: projects });
            return;
        }
        openLogEditor(isEdit ? '编辑自定义日志' : ('新增自定义日志 · ' + date));
        const ctx = {
            setMsg: function (text, type) { setMsg(logEditorMsg, text, type); },
            disableSave: function (b) { logEditorSave.disabled = !!b; },
            close: closeLogEditor,
        };
        const submit = window.ManualTodoForm.mount(logEditorBody, ctx, date, item, projects);
        logEditorSave.onclick = function () { submit(); };
    }

    /* 格内交互：底部新增 / 点手动记录编辑（✕ 删除由渲染时绑定的两次点击确认处理） */
    logBody.addEventListener('click', function (e) {
        const addBtn = e.target.closest('.ov-tl-logadd');
        const delBtn = e.target.closest('.ov-tl-del');
        const manualRow = e.target.closest('.ov-tl-item--manual');
        if (addBtn) {
            openManualTaskForm(addBtn.closest('.ov-tl-cell').dataset.date, null, false);
            return;
        }
        if (manualRow && !delBtn) {
            const it = logItemsById[String(manualRow.dataset.id)];
            if (it) openManualTaskForm(manualRow.closest('.ov-tl-cell').dataset.date, it, false);
        }
    });

    /* ============================================================
       工作报表：只读工作日志；可回看既往，区间止于今天
       ============================================================ */
    const REP_VIEW_KEY = 'cra_home_rep_view';
    const REP_VIEWS = ['day', 'week', 'month', 'year', 'custom'];
    let repView = 'month';
    try {
        const savedRepView = localStorage.getItem(REP_VIEW_KEY);
        if (REP_VIEWS.indexOf(savedRepView) >= 0) repView = savedRepView;
    } catch (e) { /* localStorage 不可用时用默认月视图 */ }
    let repSelPid = '';
    let repAnchor = todayDate();
    let repCustomStart = todayDate();
    let repCustomEnd = todayDate();

    /* 各视图的期间起点：天/周/月/年分别落在今天所在的那一天/周/月/年 */
    function repStartOf(view, t) {
        if (view === 'week') return mondayOf(t);
        if (view === 'month') return new Date(t.getFullYear(), t.getMonth(), 1);
        if (view === 'year') return new Date(t.getFullYear(), 0, 1);
        return new Date(t);
    }
    function repResetPeriod() {
        const t = todayDate();
        repAnchor = repStartOf(repView, t);
        repCustomStart = new Date(t.getFullYear(), t.getMonth(), 1);
        repCustomEnd = new Date(t);
    }
    repResetPeriod();

    function repPeriod() {
        if (repView === 'custom') return { start: repCustomStart, end: repCustomEnd };
        if (repView === 'day') return { start: repAnchor, end: repAnchor };
        if (repView === 'week') return { start: repAnchor, end: addDays(repAnchor, 6) };
        if (repView === 'month') {
            return { start: repAnchor, end: new Date(repAnchor.getFullYear(), repAnchor.getMonth() + 1, 0) };
        }
        return { start: repAnchor, end: new Date(repAnchor.getFullYear(), 11, 31) };
    }
    /* 区间上界永远夹到今天：本期只看已经发生的部分 */
    function repShownPeriod() {
        const p = repPeriod();
        const t = todayDate();
        return { start: p.start, end: p.end.getTime() > t.getTime() ? t : p.end };
    }
    function repAtCurrent() {
        return repPeriod().start.getTime() >= repStartOf(repView, todayDate()).getTime();
    }
    /* 翻页按钮文案：按视图颗粒说「上/下一X」 */
    const REP_STEP_CN = {
        day: ['上一天', '下一天'], week: ['上一周', '下一周'],
        month: ['上一月', '下一月'], year: ['上一年', '下一年'],
    };

    function renderRepHead() {
        const p = repShownPeriod();
        const t = todayDate();
        document.getElementById('ov-rep-range').textContent = repView === 'day'
            ? fmtCN(p.start) : fmtDate(p.start) + ' ~ ' + fmtDate(p.end);
        document.querySelectorAll('.ov-rep-view').forEach(function (b) {
            b.classList.toggle('is-on', b.dataset.view === repView);
        });
        document.getElementById('ov-rep-nav').hidden = repView === 'custom';
        document.getElementById('ov-rep-custom').hidden = repView !== 'custom';
        const step = REP_STEP_CN[repView] || REP_STEP_CN.month;
        const prevBtn = document.getElementById('ov-rep-prev');
        const nextBtn = document.getElementById('ov-rep-next');
        prevBtn.textContent = '‹ ' + step[0];
        nextBtn.textContent = step[1] + ' ›';
        const atNow = repAtCurrent();
        nextBtn.disabled = atNow;
        /* 今天卡片：常显今天年月日周几；翻到既往后变蓝可点，点击回到今天所在期间 */
        const tBtn = document.getElementById('ov-rep-today');
        tBtn.textContent = fmtDate(t) + ' ' + WEEK_CN[(t.getDay() + 6) % 7] + ' · 今天';
        tBtn.disabled = atNow;
        tBtn.title = atNow ? '当前即今天所在期间' : '点击回到今天所在期间';
        if (repView === 'custom') {
            const s = document.getElementById('ov-rep-start');
            const e = document.getElementById('ov-rep-end');
            s.value = fmtDate(repCustomStart);
            s.max = fmtDate(t);
            e.value = fmtDate(repCustomEnd);
            e.min = fmtDate(repCustomStart);
            e.max = fmtDate(t);
            document.getElementById('ov-rep-start-text').textContent = fmtDate(repCustomStart);
            document.getElementById('ov-rep-end-text').textContent = fmtDate(repCustomEnd);
        }
    }
    function setRepView(v) {
        repView = v;
        try { localStorage.setItem(REP_VIEW_KEY, v); } catch (e) { /* 忽略 */ }
        repSelPid = '';
        repResetPeriod();
        renderRepHead();
        loadReport();
    }
    function repStep(dir) {
        if (repView === 'day') repAnchor = addDays(repAnchor, dir);
        else if (repView === 'week') repAnchor = addDays(repAnchor, dir * 7);
        else if (repView === 'month') repAnchor = new Date(repAnchor.getFullYear(), repAnchor.getMonth() + dir, 1);
        else repAnchor = new Date(repAnchor.getFullYear() + dir, 0, 1);
        renderRepHead();
        loadReport();
    }

    document.getElementById('ov-rep-views').addEventListener('click', function (e) {
        const btn = e.target.closest('.ov-rep-view');
        if (btn) setRepView(btn.dataset.view);
    });
    document.getElementById('ov-rep-prev').addEventListener('click', function () { repStep(-1); });
    document.getElementById('ov-rep-next').addEventListener('click', function () {
        if (!this.disabled) repStep(1);
    });
    document.getElementById('ov-rep-today').addEventListener('click', function () {
        if (this.disabled) return;
        repResetPeriod();
        renderRepHead();
        loadReport();
    });
    document.getElementById('ov-rep-start').addEventListener('change', function () {
        if (!this.value) { renderRepHead(); loadReport(); return; }
        let s = parseDate(this.value);
        const t = todayDate();
        if (s.getTime() > t.getTime()) s = t;
        if (s.getTime() > repCustomEnd.getTime()) repCustomEnd = new Date(s);
        repCustomStart = s;
        renderRepHead();
        loadReport();
    });
    document.getElementById('ov-rep-end').addEventListener('change', function () {
        if (!this.value) { renderRepHead(); loadReport(); return; }
        let e = parseDate(this.value);
        const t = todayDate();
        if (e.getTime() > t.getTime()) e = t;
        if (e.getTime() < repCustomStart.getTime()) e = new Date(repCustomStart);
        repCustomEnd = e;
        renderRepHead();
        loadReport();
    });
    /* ---------- 报表内容：三项汇总 / 趋势 / 按项目 / 按类型 ---------- */
    const REP_SHORT = {
        enroll: '入组', fail: '筛败', visit: '随访', ae: 'AE', pd: 'PD', sae: 'SAE',
        supply: '药械', monitor: '监查', expense: '付款', manual_flow: '流程',
        manual_data: '数据', manual_meeting: '会议', manual_training: '培训',
        manual_supply: '物资', manual_other: '其他',
    };
    let repData = null;
    let repSeq = 0;
    let repProjExpanded = false;
    let repDetailKey = '';
    let repDetailSeq = 0;

    function repNum(n) { return Number(n || 0).toLocaleString('zh-CN'); }

    /* 趋势颗粒：天/周/月按日，年按月；自定义按跨度自动升到周/月 */
    function repGranularity(p) {
        if (repView === 'year') return 'month';
        if (repView === 'week' || repView === 'month') return 'day';
        if (repView === 'custom') {
            const span = Math.round((p.end.getTime() - p.start.getTime()) / 86400000) + 1;
            if (span <= 31) return 'day';
            if (span <= 120) return 'week';
            return 'month';
        }
        return 'day';
    }

    function repBuckets(p, gran, daily) {
        const dailyV = daily || {};
        function agg(a, b) {
            let sys = 0, man = 0;
            for (let x = new Date(a); x <= b; x = addDays(x, 1)) {
                const v = dailyV[fmtDate(x)];
                if (v) { sys += v.sys || 0; man += v.man || 0; }
            }
            return { sys: sys, man: man, total: sys + man };
        }
        const buckets = [];
        if (gran === 'day') {
            for (let d = new Date(p.start); d <= p.end; d = addDays(d, 1)) {
                const v = agg(d, d);
                buckets.push({ sys: v.sys, man: v.man, total: v.total, title: fmtDate(d) });
            }
            return buckets;
        }
        if (gran === 'week') {
            let d = mondayOf(p.start);
            while (d <= p.end) {
                const end = addDays(d, 6);
                const a = d < p.start ? new Date(p.start) : d;
                const b = end > p.end ? new Date(p.end) : end;
                const v = agg(a, b);
                buckets.push({ sys: v.sys, man: v.man, total: v.total,
                               title: fmtDate(a) + ' ~ ' + fmtDate(b) });
                d = addDays(d, 7);
            }
            return buckets;
        }
        let y = p.start.getFullYear();
        let m = p.start.getMonth();
        while (y < p.end.getFullYear() ||
               (y === p.end.getFullYear() && m <= p.end.getMonth())) {
            const first = new Date(y, m, 1);
            const last = new Date(y, m + 1, 0);
            const a = first < p.start ? new Date(p.start) : first;
            const b = last > p.end ? new Date(p.end) : last;
            const v = agg(a, b);
            buckets.push({
                sys: v.sys, man: v.man, total: v.total,
                title: y + '-' + String(m + 1).padStart(2, '0'),
            });
            m += 1;
            if (m > 11) { m = 0; y += 1; }
        }
        return buckets;
    }

    function repKpiHtml(data) {
        return '<div class="ov-rep-kpis">' +
            '<div class="ov-rep-kpi"><span>完成工作项</span><b>' + repNum(data.total) + '</b><i>项</i></div>' +
            '<div class="ov-rep-kpi ov-rep-kpi--extra"><span>有记录</span><b>' + repNum(data.days) + '</b><i>天</i></div>' +
            '<div class="ov-rep-kpi ov-rep-kpi--extra"><span>有记录日均</span><b>' +
            Number(data.avg || 0).toFixed(1) + '</b><i>项</i></div>' +
            '</div>';
    }

    function repTrendHtml(data, p) {
        if (repView === 'day') return '';
        const gran = repGranularity(p);
        const buckets = repBuckets(p, gran, data.daily);
        if (!buckets.length) return '';
        const max = Math.max.apply(null, buckets.map(function (b) {
            return b.total;
        }).concat([1]));
        const granCn = { day: '日', week: '周', month: '月' }[gran];
        const cols = buckets.map(function (b) {
            if (!b.total) {
                return '<div class="ov-rep-col" data-tip="' + esc(b.title + ' · 0 项') + '">' +
                    '<div class="ov-rep-stack is-zero"></div></div>';
            }
            const h = Math.max(6, Math.round(b.total / max * 50));
            const sysH = b.sys ? Math.max(1, Math.round(b.sys / b.total * h)) : 0;
            const manH = b.man ? h - sysH : 0;
            const tip = b.title + ' · 共 ' + b.total + ' 项' +
                (b.sys ? ' · 系统 ' + b.sys : '') + (b.man ? ' · 手动 ' + b.man : '');
            return '<div class="ov-rep-col" data-tip="' + esc(tip) + '">' +
                '<div class="ov-rep-stack" style="height:' + h + 'px">' +
                (b.sys ? '<i class="ov-rep-seg ov-rep-seg--sys" style="height:' + sysH + 'px"></i>' : '') +
                (b.man ? '<i class="ov-rep-seg ov-rep-seg--man" style="height:' + manH + 'px"></i>' : '') +
                '</div></div>';
        }).join('');
        return '<div class="ov-rep-trend" data-tip="按' + granCn + '统计（蓝=系统 · 橙=手动）">' + cols + '</div>';
    }

    /* 按类型：固定业务顺序，以数量为主；点击卡片核对同口径记录 */
    function repTypeRowsHtml(rows) {
        if (!rows.length) return '<div class="ov-rep-none">暂无记录</div>';
        const total = rows.reduce(function (s, r) { return s + r.count; }, 0) || 1;
        function pct(n) { return Math.max(1, Math.round(n / total * 100)); }
        function kidLine(c, nested) {
            return '<div class="ov-rep-kid' + (nested ? ' ov-rep-kid--sub' : '') + '" data-tip="' + esc(c.label) + '">' +
                '<i class="ov-rep-kid-dot">' + (nested ? '–' : '·') + '</i>' +
                '<span class="ov-rep-kid-label">' + esc(c.label) + '</span>' +
                '<b>' + repNum(c.count) + '</b></div>';
        }
        function kidsHtml(r) {
            if (!r.children || !r.children.length) return '';
            return '<div class="ov-rep-cell-kids">' + r.children.map(function (c) {
                return kidLine(c, false) + (c.children || []).map(function (child) {
                    return kidLine(child, true);
                }).join('');
            }).join('') + '</div>';
        }
        let html = '<div class="ov-rep-bento">';
        rows.forEach(function (r) {
            const man = r.group === 'man';
            const extra = r.key === 'monitor' && r.avg_days
                ? '<div class="ov-rep-cell-extra">平均每次 ' + r.avg_days + ' 天</div>' : '';
            html += '<button type="button" class="ov-rep-cell' + (man ? ' is-man' : '') +
                (repDetailKey === r.key ? ' is-detail' : '') + '" data-report-key="' + esc(r.key) + '" title="点击查看记录">' +
                '<div class="ov-rep-cell-head">' +
                '<span class="ov-rep-cell-name" data-tip="' + esc(r.label) + '" data-tip-overflow>' + esc(r.label) + '</span>' +
                '<i class="ov-rep-cell-tag">' + (man ? '手' : '系') + '</i>' +
                '<span class="ov-rep-cell-pct">' + pct(r.count) + '%</span></div>' +
                '<div class="ov-rep-cell-num"><b>' + repNum(r.count) + '</b><i>' + esc(r.unit) + '</i></div>' +
                extra + kidsHtml(r) + '</button>';
        });
        html += '</div>';
        return html;
    }

    function repProjectRowsHtml(projects, expanded, selPid) {
        if (!projects.length) return '<div class="ov-rep-none">暂无记录</div>';
        const shown = expanded ? projects : projects.slice(0, 8);
        let html = shown.map(function (p) {
            const rlabel = projNameLabel(p);
            let sys = 0, man = 0;
            p.types.forEach(function (r) {
                if (r.group === 'man') man += r.count; else sys += r.count;
            });
            const sysW = sys ? Math.max(1, Math.round(sys / p.total * 100)) : 0;
            const manW = man ? 100 - sysW : 0;
            const mainTypes = p.types.slice().sort(function (a, b) {
                return b.count - a.count;
            }).slice(0, 3).map(function (r) {
                return (REP_SHORT[r.key] || r.label) + ' ' + repNum(r.count);
            }).join(' · ');
            return '<div class="ov-rep-pcard' + (String(p.id) === selPid ? ' is-sel' : '') + '" data-pid="' + esc(p.id) + '" style="--split:' + sysW + '%">' +
                '<div class="ov-rep-pcard-head">' +
                '<i class="ov-rep-prow-letter">' + esc(p.letter || '') + '</i>' +
                '<span class="ov-rep-pcard-name" data-tip="' + esc(rlabel) + '" data-tip-overflow>' +
                esc(rlabel) + '</span>' +
                '<b class="ov-rep-pcard-total">' + repNum(p.total) + '</b>' +
                '<span class="ov-rep-prow-unit">项</span>' +
                '</div>' +
                '<div class="ov-rep-pcard-types" data-tip="' + esc(mainTypes) + '" data-tip-overflow>' + esc(mainTypes) + '</div>' +
                '<div class="ov-rep-pcard-bar" data-tip="系统 ' + repNum(sys) + ' · 手动 ' + repNum(man) + '">' +
                (sys ? '<i class="is-sys" style="width:' + sysW + '%"></i>' : '') +
                (man ? '<i class="is-man" style="width:' + manW + '%"></i>' : '') +
                '</div>' +
                '</div>';
        }).join('');
        if (projects.length > 8) {
            html += '<button type="button" class="ov-rep-more" id="ov-rep-proj-more">' +
                (expanded ? '收起' : '展开全部 ' + projects.length + ' 个项目') +
                '</button>';
        }
        return html;
    }

    function repChildSummary(c) {
        let text = c.label + ' ' + repNum(c.count);
        if (c.children && c.children.length) {
            text += '（' + c.children.map(repChildSummary).join('、') + '）';
        }
        return text;
    }

    function repSummaryText(data) {
        const p = repShownPeriod();
        const pid = repSelPid;
        const proj = pid
            ? (data.projects || []).find(function (x) { return String(x.id) === pid; })
            : null;
        const period = repView === 'day'
            ? fmtDate(p.start) + ' ' + WEEK_CN[(p.start.getDay() + 6) % 7]
            : fmtDate(p.start) + ' ~ ' + fmtDate(p.end);
        const lines = ['【工作报表】'];
        lines.push(pid
            ? '项目：' + (proj
                ? proj.short_name + (proj.scheme_code ? '（' + proj.scheme_code + '）' : '')
                : '当前项目')
            : '项目：全部项目（' + (data.projects || []).length + ' 个有记录）');
        lines.push('周期：' + period);
        lines.push('KPI：完成工作项 ' + repNum(data.total) + ' 项 | 有记录 ' + repNum(data.days) +
            ' 天 | 有记录日均 ' + Number(data.avg || 0).toFixed(1) + ' 项');
        if (!pid) {
            lines.push('');
            lines.push('【按项目统计】');
            (data.projects || []).forEach(function (pr) {
                lines.push('· ' + pr.short_name + (pr.scheme_code ? '（' + pr.scheme_code + '）' : '') +
                    '：' + repNum(pr.total) + ' 项');
            });
        }
        lines.push('');
        lines.push('【按类型构成】');
        (data.types || []).forEach(function (r) {
            let v = '· ' + r.label + '：' + repNum(r.count) + ' ' + r.unit;
            const extras = [];
            if (r.key === 'monitor' && r.avg_days) extras.push('平均每次 ' + r.avg_days + ' 天');
            if (r.children && r.children.length) {
                extras.push(r.children.map(repChildSummary).join('、'));
            }
            if (extras.length) v += '（' + extras.join('；') + '）';
            lines.push(v);
        });
        lines.push('');
        lines.push('注：按完成工作项统计；发药、器械使用按「受试者·日」计 1 项，监查按开始日期归属期间并计 1 次。');
        return lines.join('\n');
    }

    function renderReport(data) {
        const body = document.getElementById('ov-rep-body');
        const copyBtn = document.getElementById('ov-rep-copy');
        repData = data;
        copyBtn.disabled = !data.total;
        body.classList.toggle('is-day', repView === 'day');
        document.getElementById('ov-rep-clear').hidden = !repSelPid;
        if (!data.total) {
            body.innerHTML = '<div class="ov-rep-empty">' +
                (repSelPid ? '该项目在该期间暂无完成工作项' : '该期间暂无完成工作项') + '</div>';
            return;
        }
        const p = repShownPeriod();
        const projCard =
            '<section class="ov-rep-card"><div class="ov-rep-card-head">按项目</div>' +
            '<div id="ov-rep-proj-list">' +
            repProjectRowsHtml(data.projects || [], repProjExpanded, repSelPid) +
            '</div></section>';
        const typeCard =
            '<section class="ov-rep-card"><div class="ov-rep-card-head">工作分类 · 点击查看记录</div>' +
            repTypeRowsHtml(data.types || []) + '</section>';
        body.innerHTML = repKpiHtml(data) + repTrendHtml(data, p) +
            '<div class="ov-rep-cols">' + projCard + typeCard + '</div>' +
            '<section class="ov-rep-detail" id="ov-rep-detail" hidden></section>';
    }

    function syncRepDetailSelection() {
        document.querySelectorAll('.ov-rep-cell[data-report-key]').forEach(function (card) {
            card.classList.toggle('is-detail', card.dataset.reportKey === repDetailKey);
        });
    }

    function closeRepDetail() {
        repDetailKey = '';
        repDetailSeq += 1;
        const panel = document.getElementById('ov-rep-detail');
        if (panel) { panel.hidden = true; panel.innerHTML = ''; }
        syncRepDetailSelection();
    }

    async function openRepDetail(key) {
        const panel = document.getElementById('ov-rep-detail');
        if (!panel || !repData) return;
        if (repDetailKey === key && !panel.hidden) { closeRepDetail(); return; }
        repDetailKey = key;
        const seq = ++repDetailSeq;
        syncRepDetailSelection();
        panel.hidden = false;
        panel.innerHTML = '<div class="ov-week-empty">记录加载中…</div>';
        const p = repShownPeriod();
        let url = '/api/home/work-report/items?start=' + fmtDate(p.start) + '&end=' + fmtDate(p.end) +
            '&type=' + encodeURIComponent(key);
        if (repSelPid) url += '&project_id=' + encodeURIComponent(repSelPid);
        try {
            const data = await api('GET', url);
            if (seq !== repDetailSeq) return;
            const rows = (data.items || []).map(function (it) {
                return '<div class="ov-rep-detail-row">' +
                    '<span class="ov-rep-detail-project" data-tip="' + esc(it.project_label) + '" data-tip-overflow>' +
                    esc(it.project_label) + '</span>' +
                    '<span class="ov-rep-detail-content">' + esc(it.content) + '</span>' +
                    '<b class="ov-rep-detail-count">' + repNum(it.count) + ' 项</b></div>';
            }).join('');
            panel.innerHTML = '<div class="ov-rep-detail-head"><span>' + esc(data.label) + '记录</span>' +
                '<b>' + repNum(data.total) + ' ' + esc(data.unit) + '</b>' +
                '<button type="button" class="btn btn-ghost btn-sm" id="ov-rep-detail-close">收起</button></div>' +
                '<div class="ov-rep-detail-list">' + (rows || '<div class="ov-rep-none">暂无记录</div>') + '</div>';
        } catch (err) {
            if (seq !== repDetailSeq) return;
            panel.innerHTML = '<div class="ov-rep-detail-head"><span>记录加载失败</span>' +
                '<button type="button" class="btn btn-ghost btn-sm" id="ov-rep-detail-close">收起</button></div>' +
                '<div class="ov-rep-none">' + esc(err.message) + '</div>';
        }
    }

    async function loadReport() {
        const body = document.getElementById('ov-rep-body');
        const copyBtn = document.getElementById('ov-rep-copy');
        const seq = ++repSeq;
        repDetailKey = '';
        repDetailSeq += 1;
        copyBtn.disabled = true;
        document.getElementById('ov-rep-clear').hidden = !repSelPid;
        body.innerHTML = '<div class="ov-week-empty">统计中…</div>';
        const p = repShownPeriod();
        const pid = repSelPid;
        let url = '/api/home/work-report?start=' + fmtDate(p.start) + '&end=' + fmtDate(p.end);
        if (pid) url += '&project_id=' + encodeURIComponent(pid);
        try {
            const data = await api('GET', url);
            if (seq !== repSeq) return;
            repProjExpanded = false;
            renderReport(data);
            body.scrollTop = 0;
        } catch (err) {
            if (seq !== repSeq) return;
            body.innerHTML = '<div class="ov-week-empty">加载失败：' + esc(err.message) + '</div>';
        }
    }

    document.getElementById('ov-rep-clear').addEventListener('click', function () {
        repSelPid = '';
        loadReport();
    });
    document.getElementById('ov-rep-body').addEventListener('click', function (e) {
        if (e.target.closest('#ov-rep-detail-close')) { closeRepDetail(); return; }
        const typeCard = e.target.closest('.ov-rep-cell[data-report-key]');
        if (typeCard && repData) { openRepDetail(typeCard.dataset.reportKey); return; }
        const card = e.target.closest('.ov-rep-pcard');
        if (card && repData) {
            const pid = card.dataset.pid || '';
            repSelPid = (pid && pid === repSelPid) ? '' : pid;
            loadReport();
            return;
        }
        if (!e.target.closest('#ov-rep-proj-more') || !repData) return;
        repProjExpanded = !repProjExpanded;
        const list = document.getElementById('ov-rep-proj-list');
        if (list) list.innerHTML = repProjectRowsHtml(repData.projects || [], repProjExpanded, repSelPid);
    });
    document.getElementById('ov-rep-copy').addEventListener('click', function () {
        const btn = this;
        if (!repData || !repData.total) return;
        const done = function (txt) {
            btn.textContent = txt;
            setTimeout(function () { btn.textContent = '复制摘要'; }, 1600);
        };
        if (!navigator.clipboard || !navigator.clipboard.writeText) { done('复制失败'); return; }
        navigator.clipboard.writeText(repSummaryText(repData)).then(
            function () { done('已复制'); },
            function () { done('复制失败'); }
        );
    });

    /* ---------- 面板开合 ---------- */
    function placePanel(p) {
        const r = panelHost.getBoundingClientRect();
        p.style.top = r.top + 'px';
        p.style.left = r.left + 'px';
        p.style.width = r.width + 'px';
        p.style.height = r.height + 'px';
    }

    /* ---------- 工作报表弹窗：入口在日历底栏，内容与筛选保持原逻辑 ---------- */
    function openReport() {
        placePanel(repLayer);
        repLayer.hidden = false;
        renderRepHead();
        loadReport();
    }
    function closeReport() {
        repLayer.hidden = true;
    }
    document.getElementById('ov-rep-close').addEventListener('click', closeReport);
    document.getElementById('hmc-report').addEventListener('click', openReport);
    (function bindRepMask() {
        let downOnMask = false;
        repLayer.addEventListener('pointerdown', function (e) { downOnMask = e.target === repLayer; });
        repLayer.addEventListener('pointerup', function (e) {
            if (downOnMask && e.target === repLayer) closeReport();
            downOnMask = false;
        });
    })();

    /* ---------- 本周日志弹窗：默认本周，可放大铺满白框 ---------- */
    function logMaxText() {
        logMaxBtn.textContent = logCard.classList.contains('is-max') ? '还原 ⤢' : '放大 ⤢';
    }
    function openWeekLog(date) {
        logWeek = mondayOf(date || new Date());
        closeLogEditor();
        placePanel(logLayer);
        logCard.classList.remove('is-max');
        logMaxText();
        logLayer.hidden = false;
        loadLogs();
    }
    function closeWeekLog() {
        closeLogEditor();
        logLayer.hidden = true;
    }
    function toggleLogMax() {
        logCard.classList.toggle('is-max');
        logMaxText();
        setTimeout(function () { window.dispatchEvent(new Event('resize')); }, 80);
    }
    document.getElementById('ov-log-close').addEventListener('click', closeWeekLog);
    logMaxBtn.addEventListener('click', toggleLogMax);
    document.getElementById('ov-log-editor-close').addEventListener('click', closeLogEditor);
    document.getElementById('ov-log-editor-cancel').addEventListener('click', closeLogEditor);
    logEditorScrim.addEventListener('click', closeLogEditor);
    (function bindLogMask() {
        let downOnMask = false;
        logLayer.addEventListener('pointerdown', function (e) { downOnMask = e.target === logLayer; });
        logLayer.addEventListener('pointerup', function (e) {
            if (downOnMask && e.target === logLayer) closeWeekLog();
            downOnMask = false;
        });
    })();
    document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape') return;
        if (!logEditor.hidden) { closeLogEditor(); return; }
        if (!logLayer.hidden) { closeWeekLog(); return; }
        if (!repLayer.hidden) closeReport();
    });
    document.addEventListener('manual:changed', function () {
        if (!logLayer.hidden) loadLogs();
    });

    window.HomeViews = {
        openWeekLog: openWeekLog,
        openManual: function (date, item) {
            openManualTaskForm(date || fmtDate(new Date()), item, true);
        },
    };

    window.addEventListener('resize', function () {
        if (!logLayer.hidden) placePanel(logLayer);
        if (!repLayer.hidden) placePanel(repLayer);
    });
    document.getElementById('ov-log-prev').addEventListener('click', function () { logWeek = addDays(logWeek, -7); loadLogs(); });
    document.getElementById('ov-log-next').addEventListener('click', function () { logWeek = addDays(logWeek, 7); loadLogs(); });
    document.getElementById('ov-log-today').addEventListener('click', function () {
        if (this.disabled) return;
        logWeek = mondayOf(new Date());
        loadLogs();
    });
    document.getElementById('ov-log-jump').addEventListener('change', function () {
        if (!this.value) return;
        logWeek = mondayOf(parseDate(this.value));
        this.value = '';
        loadLogs();
    });
    /* 标签页重新可见时静默刷新已打开的日志弹窗 */
    document.addEventListener('visibilitychange', function () {
        if (document.hidden) return;
        if (!logLayer.hidden) loadLogs();
    });
})();
