/* 中心概览：左导航+监查/设置 / 中趋势·库存 / 右今日待办
   - 统计三卡：入组率（/计划）、完成终点率（/已入组）、完成出组率（分母排除已终止且未出组完成）
   - 今日待办：与首页日历同一个待办 feed，取本中心今天切片，顺序由后端统一
   - 库存：一次显示一组，多组时卡头 ‹ 1/3 › 翻页，点击卡体进入库存管理 */
(function () {
    const root = document.getElementById('co-root');
    if (!root) return;
    const PROJECT_ID = Number(root.dataset.project);
    const CENTER_ID = Number(root.dataset.center);
    const SUPPLY_MODE = root.dataset.supply === 'drug' ? 'drug' : 'device';
    const byId = (id) => document.getElementById(id);

    /* ============================================================
       保存/删除后刷新：entity:changed 按域订阅，quick:saved 保留兼容；
       同一轮保存的多个事件合并成一次刷新
       ============================================================ */
    const refreshWanted = { stats: false, pending: false, monbar: false, inv: false };
    let refreshTimer = 0;

    function domainsRefresh(ds) {
        const has = (d) => ds.indexOf(d) >= 0;
        return {
            stats: has('subject') || has('visit') || has('ae') || has('sae') ||
                has('ruleset') || has('center'),
            pending: has('subject') || has('visit') || has('ae') || has('sae') ||
                has('monitoring') || has('expense') || has('tracker') || has('todo') ||
                has('ruleset') || has('center'),
            monbar: has('monitoring') || has('center'),
            inv: has('supply') || has('center'),
        };
    }
    function scheduleRefresh(jobs) {
        Object.keys(refreshWanted).forEach((k) => { if (jobs[k]) refreshWanted[k] = true; });
        if (refreshTimer) return;
        refreshTimer = setTimeout(() => {
            refreshTimer = 0;
            const want = Object.assign({}, refreshWanted);
            Object.keys(refreshWanted).forEach((k) => { refreshWanted[k] = false; });
            if (want.stats) loadStats();
            if (want.pending) loadPending();
            if (want.monbar) loadMonBar();
            if (want.inv) loadInv();
        }, 120);
    }

    const QUICK_MODULE_DOMAIN = {
        subjects: 'subject', sae: 'sae', monitoring: 'monitoring', expense: 'expense',
        device: 'supply', drug: 'supply', ethics: 'tracker', equipment: 'tracker', custom: 'tracker',
    };
    document.addEventListener('quick:saved', (e) => {
        const module = e.detail && e.detail.module;
        scheduleRefresh(domainsRefresh([QUICK_MODULE_DOMAIN[module] || 'todo']));
    });
    document.addEventListener('entity:changed', (e) => {
        scheduleRefresh(domainsRefresh((e.detail && e.detail.domains) || []));
    });

    /* ============================================================
       顶栏中心概况：入组 / 终点 / 出组 / SAE + 入组趋势
       ============================================================ */
    function setBarStat(key, num, den) {
        byId('cw-' + key).textContent = den > 0 ? num + '/' + den : String(num);
        if (key === 'enr') {
            const pct = den > 0 ? Math.round((num / den) * 100) : null;
            byId('cw-enr-pct').textContent = pct === null ? '' : '（' + pct + '%）';
        }
    }

    /* 两卡点击卡体直接循环切换，无任何按钮：
       左卡 入组 ↔ 随访；右卡 库存各页 → 监查 → 回库存第 1 页（底部不再设翻页器）。
       视图与库存页码均按中心各自记忆，刷新后保持 */
    let statsData = null;
    const VIEW_KEY = { chart: 'co.chart.view.' + CENTER_ID, inv: 'co.inv.view.' + CENTER_ID };
    const PAGE_KEY = 'co.inv.page.' + CENTER_ID;
    let chartView = localStorage.getItem(VIEW_KEY.chart) === 'visit' ? 'visit' : 'enroll';
    let invView = localStorage.getItem(VIEW_KEY.inv) === 'monitor' ? 'monitor' : 'inv';

    function applyChartView() {
        const isEnroll = chartView === 'enroll';
        byId('co-chart-pane').title = isEnroll ? '点击切换到随访量' : '点击切换到入组趋势';
        byId('co-lbl-week').textContent = isEnroll ? '本周入组' : '本周随访';
        byId('co-lbl-month').textContent = isEnroll ? '本月入组' : '本月随访';
        byId('co-lbl-year').textContent = isEnroll ? '本年度入组' : '本年度随访';
        if (!statsData) return;
        byId('co-enr-week').textContent = isEnroll ? statsData.enrolled_week : statsData.visit_week;
        byId('co-enr-month').textContent = isEnroll ? statsData.enrolled_month : statsData.visit_month;
        byId('co-enr-year').textContent = isEnroll ? statsData.enrolled_year : statsData.visit_year;
        renderChart(byId('co-chart'), isEnroll ? statsData.series : statsData.visit_series,
            isEnroll ? '入组' : '随访', isEnroll ? '例' : '次');
    }

    function applyInvView() {
        const isInv = invView === 'inv';
        byId('co-inv-body').hidden = !isInv;
        byId('co-mon-chart').hidden = isInv;
        byId('co-mon-stats').hidden = isInv;
        byId('co-inv-pane').title = isInv
            ? (invPage < invPages() - 1 ? '点击翻到下一组库存' : '点击切换到监查次数')
            : '点击返回库存';
        renderInv();
        if (!isInv && statsData) {
            renderChart(byId('co-mon-chart'), statsData.monitor_series, '监查', '次');
        }
    }

    byId('co-chart-pane').addEventListener('click', () => {
        chartView = chartView === 'enroll' ? 'visit' : 'enroll';
        localStorage.setItem(VIEW_KEY.chart, chartView);
        applyChartView();
    });
    byId('co-inv-pane').addEventListener('click', () => {
        if (invView === 'monitor') {
            invView = 'inv';
            invPage = 0;
        } else if (invPage < invPages() - 1) {
            invPage += 1;
        } else {
            invView = 'monitor';
        }
        localStorage.setItem(VIEW_KEY.inv, invView);
        localStorage.setItem(PAGE_KEY, String(invPage));
        applyInvView();
    });

    async function loadStats() {
        const d = await api('GET', '/api/centers/' + CENTER_ID + '/overview-stats');
        statsData = d;
        setBarStat('enr', d.enrolled, d.planned || 0);
        setBarStat('ep', d.endpoint_done, d.enrolled);
        setBarStat('exit', d.exit_done, d.exit_denominator);
        byId('co-mon-month').textContent = d.monitor_month;
        byId('co-mon-year').textContent = d.monitor_year;
        byId('co-mon-total').textContent = d.monitor_total;
        const saeEl = byId('cw-sae');
        if (saeEl) saeEl.textContent = d.sae_events;
        applyChartView();
        applyInvView();
    }

    let chartTimer = 0;

    function renderChart(box, series, label, unit) {
        if (!box) return;
        const W = Math.max(220, Math.round(box.clientWidth || 260));
        box.classList.toggle('is-dense', W < 380);
        const H = 108;
        const L = 26;
        const R = 10;
        const T = 10;
        const B = 18;
        const n = series.length;
        const rawMax = Math.max(1, ...series.map((s) => s.count));
        // 取偶数上限，让 0 / 中点 / 顶 三条刻度等距且都是整数
        const steps = [1, 2, 4, 6, 8, 10, 12, 16, 20, 30, 40, 50, 60, 80, 100, 120, 160, 200];
        const maxV = steps.find((v) => v >= rawMax) || Math.ceil(rawMax / 100) * 100;
        const px = (i) => L + (W - L - R) * (i / Math.max(1, n - 1));
        const py = (v) => T + (H - T - B) * (1 - v / maxV);
        let g = '';
        if (n) {
            const ticks = maxV > 1 ? [0, maxV / 2, maxV] : [0, maxV];
            ticks.forEach((v) => {
                const y = py(v);
                g += '<line class="co-grid" x1="' + L + '" y1="' + y + '" x2="' + (W - R) + '" y2="' + y + '"/>';
                g += '<text class="co-axis" x="' + (L - 5) + '" y="' + (y + 3) + '" text-anchor="end">' + v + '</text>';
            });
        }
        if (n) {
            g += '<polyline class="co-line" points="' +
                series.map((s, i) => px(i) + ',' + py(s.count)).join(' ') + '"/>';
            series.forEach((s, i) => {
                g += '<circle class="co-dot" cx="' + px(i) + '" cy="' + py(s.count) + '" r="2.2"/>';
            });
            const labelEvery = W >= 320 ? 1 : 3;   // 窄卡退成季度标注，避免月份标签相撞
            series.forEach((s, i) => {
                if (i !== 0 && i !== n - 1 && i % labelEvery !== 0) return;
                const anchor = i === 0 ? 'start' : (i === n - 1 ? 'end' : 'middle');
                g += '<text class="co-axis" x="' + px(i) + '" y="' + (H - 5) + '" text-anchor="' + anchor + '">' +
                    Number(s.month.slice(5)) + '月</text>';
            });
            g += '<g class="co-hover" style="display:none">' +
                '<line class="co-hover-line" y1="' + T + '" y2="' + (H - B) + '"/>' +
                '<circle class="co-focus" r="3.6"/></g>';
        }
        box.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="' + H + '">' + g +
            '</svg><div class="co-tip"></div>';
        if (!n) return;

        const svg = box.querySelector('svg');
        const hover = box.querySelector('.co-hover');
        const hline = hover.querySelector('.co-hover-line');
        const fdot = hover.querySelector('.co-focus');
        const tip = box.querySelector('.co-tip');
        svg.addEventListener('mousemove', (e) => {
            const rect = svg.getBoundingClientRect();
            const x = (e.clientX - rect.left) / rect.width * W;
            const i = Math.max(0, Math.min(n - 1, Math.round((x - L) / (W - L - R) * (n - 1))));
            const s = series[i];
            const cx = px(i);
            const cy = py(s.count);
            hover.style.display = '';
            hline.setAttribute('x1', cx);
            hline.setAttribute('x2', cx);
            fdot.setAttribute('cx', cx);
            fdot.setAttribute('cy', cy);
            tip.textContent = Number(s.month.slice(5)) + '月 · ' + label + ' ' + s.count + ' ' + unit;
            tip.classList.add('is-on');
            const k = rect.width / W;
            tip.style.left = Math.max(48, Math.min(rect.width - 48, cx * k)) + 'px';
            tip.style.top = (cy * k - 8) + 'px';
        });
        svg.addEventListener('mouseleave', () => {
            hover.style.display = 'none';
            tip.classList.remove('is-on');
        });
    }

    window.addEventListener('resize', () => {
        clearTimeout(chartTimer);
        chartTimer = setTimeout(() => {
            applyChartView();
            if (invView === 'monitor' && statsData) {
                renderChart(byId('co-mon-chart'), statsData.monitor_series, '监查', '次');
            }
        }, 160);
    });

    /* ============================================================
       卡片视图（弹窗与卡片渲染复用项目层同源实现）
       ============================================================ */
    const view = createOverviewView({
        projectId: PROJECT_ID,
        supplyMode: SUPPLY_MODE,
        showCenter: false,
        centerId: CENTER_ID,
        els: {},
        onFollowupSaved: onFollowupResult,
        onTrackerSaved: onTrackerResult,
        onPaySaved: onPaySaved,
    });

    /* ============================================================
       今日待办：统一 feed 的「本中心 · 今天」切片，顺序由后端统一
       ============================================================ */
    const flatList = byId('co-flat-list');
    const flatEmpty = byId('co-flat-empty');
    const pendingSearch = byId('co-search');
    let pendingItems = [];
    let pendingQuery = '';

    function pendingTextOf(it) {
        const r = it.record || {};
        const todos = Array.isArray(it.todos)
            ? it.todos.map((t) => [t.text, t.content].filter(Boolean).join(' ')).join(' ')
            : '';
        const endpoints = Array.isArray(it.endpoints)
            ? it.endpoints.map((e) => e.name).filter(Boolean).join(' ') : '';
        return [
            it.project_letter, it.project_name, it.scheme_code,
            it.center_no, it.center_name, it.screening_no, it.random_no,
            it.name, it.rule_name, it.label, it.content, it.monitor_type, it.visit_mode,
            it.date, it.end_date, it.report_date, endpoints,
            r.title, r.device_name, r.device_no, r.name, r.role,
            r.review_year, r.approval_no, r.task_name, r.task_type,
            todos,
        ].filter((x) => x != null && x !== '').join(' ').toLowerCase();
    }

    function dateKey() {
        const d = new Date();
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
            '-' + String(d.getDate()).padStart(2, '0');
    }

    function renderPending() {
        const q = pendingQuery.toLowerCase();
        const list = q ? pendingItems.filter((it) => pendingTextOf(it).indexOf(q) >= 0) : pendingItems;
        flatList.innerHTML = view.dayListHtml(list, { flat: true, noCenter: true, displayDate: dateKey() });
        flatEmpty.hidden = list.length > 0;
        flatEmpty.textContent = q ? '没有匹配的事项' : '暂无待办';
        byId('co-total').textContent = q
            ? '共 ' + list.length + ' / ' + pendingItems.length + ' 条'
            : '共 ' + pendingItems.length + ' 条';
        view.markTips(flatList);
    }

    async function loadPending() {
        let items = [];
        try {
            const data = await api('GET', '/api/projects/' + PROJECT_ID + '/weekly-todos?start=' +
                dateKey() + '&days=1&center_id=' + CENTER_ID);
            items = data.items || [];
        } catch (e) { /* 加载失败按空列表展示 */ }
        pendingItems = items;
        renderPending();
    }

    if (pendingSearch) {
        pendingSearch.addEventListener('input', () => {
            pendingQuery = pendingSearch.value.trim();
            renderPending();
        });
        pendingSearch.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            e.preventDefault();
            if (pendingQuery) {
                pendingQuery = '';
                pendingSearch.value = '';
                renderPending();
                return;
            }
            pendingSearch.blur();
        });
    }

    if (flatList) {
        flatList.addEventListener('click', (e) => {
            /* 监查待办组卡/条目与付款卡由共用层在文档上的处理器打开 */
            if (e.target.closest('.co-mn-group, [data-mn-row], [data-pay-id]')) return;
            const card = e.target.closest('.todo-card');
            if (!card) return;
            if (card.dataset.vid) {
                const item = pendingItems.find((x) =>
                    x.type === 'followup' && String(x.visit_record_id) === card.dataset.vid);
                if (item) view.openFollowupModal(item, { complete: true });
                return;
            }
            if (card.dataset.type) {
                const item = pendingItems.find((x) =>
                    x.type === 'tracker' && x.subtype === card.dataset.type &&
                    String(x.id) === card.dataset.id);
                if (item) view.openTrackerModal(Object.assign({}, item, { type: item.subtype }));
                return;
            }
            if (card.dataset.todoId) {
                const item = pendingItems.find((x) => String(x.id) === card.dataset.todoId);
                if (item && window.ManualTodoForm) {
                    window.ManualTodoForm.open(Object.assign({}, item, { status: 'todo' }));
                }
            }
        });
        flatList.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            const card = e.target.closest(
                '.todo-card[data-vid], .todo-card[data-type], .todo-card[data-todo-id]');
            if (!card) return;
            e.preventDefault();
            card.click();
        });
    }

    document.querySelectorAll('.co-g-head').forEach((btn) => {
        btn.addEventListener('click', () => {
            const g = btn.closest('.co-g');
            if (g.classList.contains('is-empty')) return;
            g.classList.toggle('is-open');
        });
    });

    /* ============================================================
       今日已完成：服务端完成账本（首页日历同一份）
       ============================================================ */
    function onFollowupResult(res) {
        view.noteFollowupDone(res);
        if (res && res.kind === 'followup') {
            document.dispatchEvent(new CustomEvent('data:imported'));
        }
        scheduleRefresh({ stats: true, pending: true });
    }
    function onTrackerResult() {
        scheduleRefresh({ pending: true });
    }
    function onPaySaved(record, node) {
        view.notePayDone(record, node);
        scheduleRefresh({ pending: true });
    }

    view.registerDoneTarget({
        sec: byId('co-done'),
        countEl: byId('co-done-count'),
        grid: byId('co-done-grid'),
    });

    /* 共用层内的完成/撤销/监查组勾选：重拉待办与顶栏统计 */
    document.addEventListener('todo:data-changed', () => {
        document.dispatchEvent(new CustomEvent('data:imported'));
        scheduleRefresh({ stats: true, pending: true });
    });
    document.addEventListener('manual:changed', (e) => {
        view.noteManualChanged(e.detail);
        scheduleRefresh({ pending: true });
    });

    /* ============================================================
       库存：一页并排 2 组卡片（不足 2 组时占满整行）；
       多页时点击卡体顺序翻页，底栏仅保留页码小字，无翻页按钮
       ============================================================ */
    const INV_PAGE = 2;
    let invList = [];
    let invPage = Number(localStorage.getItem(PAGE_KEY)) || 0;

    async function loadInv() {
        const url = SUPPLY_MODE === 'drug'
            ? '/api/projects/' + PROJECT_ID + '/drug-inventory-overview?center_id=' + CENTER_ID
            : '/api/projects/' + PROJECT_ID + '/device-inventory-overview?center_id=' + CENTER_ID;
        try {
            const data = await api('GET', url);
            const c = (data.centers || []).find((x) => x.id === CENTER_ID);
            invList = c ? (SUPPLY_MODE === 'drug' ? c.drugs : c.streams) : [];
        } catch (e) { invList = []; }
        renderInv();
    }

    function invPages() {
        return Math.max(1, Math.ceil(invList.length / INV_PAGE));
    }

    function renderInv() {
        const body = byId('co-inv-body');
        const sum = byId('co-inv-sum');
        const totalEl = byId('co-inv-total');
        const idxEl = byId('co-inv-idx');
        const total = invList.reduce((n, g) => n + Number(SUPPLY_MODE === 'drug' ? g.in_qty : g.total || 0), 0);
        totalEl.innerHTML = invList.length ? '总库存 <b>' + total + '</b>' : '';
        if (!invList.length) {
            body.innerHTML = '<span class="co-inv-empty">未建' + (SUPPLY_MODE === 'drug' ? '药品' : '流水') + '</span>';
            idxEl.hidden = true;
            sum.hidden = true;
            return;
        }
        invPage = Math.max(0, Math.min(invPage, invPages() - 1));
        sum.hidden = invView !== 'inv';
        const slice = invList.slice(invPage * INV_PAGE, invPage * INV_PAGE + INV_PAGE);
        const build = SUPPLY_MODE === 'drug' ? view.buildDrugGroup : view.buildInvGroup;
        body.innerHTML = '<div class="inv-groups" style="--cols:' + slice.length + '">' +
            slice.map(build).join('') + '</div>';
        idxEl.hidden = invPages() <= 1;
        idxEl.textContent = (invPage + 1) + '/' + invPages();
    }

    /* ============================================================
       左栏底：监查速览
       ============================================================ */
    async function loadMonBar() {
        try {
            const data = await api('GET', '/api/projects/' + PROJECT_ID + '/monitoring-centers?center_id=' + CENTER_ID);
            const c = (data.centers || []).find((x) => x.id === CENTER_ID);
            if (!c) return;
            const p = c.plan || {};
            const nextEl = byId('co-mon-next');
            const statusEl = byId('co-mon-status');
            if (p.closed) {
                nextEl.textContent = '已结束';
                statusEl.textContent = '';
            } else if (p.next_date) {
                nextEl.textContent = p.next_date;
                statusEl.textContent = p.status_text && p.status_text !== '—' ? p.status_text : '';
            } else {
                nextEl.textContent = '—';
                statusEl.textContent = '';
            }
        } catch (e) { /* 保留占位横线 */ }
    }

    /* ============================================================
       左栏底：追踪与预警（本中心，弹窗）
       ============================================================ */
    const coTrkMask = byId('co-mgmt-tracking-mask');
    if (coTrkMask) {
        const openCoTracking = () => {
            coTrkMask.hidden = false;
            document.dispatchEvent(new CustomEvent('mgmt:open', { detail: { key: 'tracking' } }));
        };
        const coTrkBtn = byId('co-mgmt-tracking');
        if (coTrkBtn) coTrkBtn.addEventListener('click', openCoTracking);
        if (location.hash === '#mgmt=tracking') openCoTracking();
    }

    /* ============================================================
       左栏底：中心配置（监查计划 / 付款计划）
       ============================================================ */
    const csModal = byId('cs-modal');
    if (csModal) {
        const proj = root.dataset.project;
        const center = root.dataset.center;
        const mOn = byId('cs-freq-months-on');
        const mInp = byId('cs-freq-months');
        const kOn = byId('cs-freq-cases-on');
        const kInp = byId('cs-freq-cases');
        const syncRow = (cb, inp) => {
            inp.disabled = !cb.checked;
            if (cb.checked && !inp.value) inp.value = 1;
        };
        mOn.addEventListener('change', () => syncRow(mOn, mInp));
        kOn.addEventListener('change', () => syncRow(kOn, kInp));
        syncRow(mOn, mInp);
        syncRow(kOn, kInp);

        /* 配置弹窗开关；表单弹窗打开时不响应 Esc */
        const closeCs = () => { csModal.hidden = true; };
        byId('co-settings').addEventListener('click', () => { csModal.hidden = false; });
        byId('cs-close').addEventListener('click', closeCs);
        csModal.addEventListener('click', (e) => { if (e.target === csModal) closeCs(); });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && !csModal.hidden && !document.querySelector('.ov-modal-mask')) closeCs();
        });

        /* 两个 Tab：监查计划 / 付款计划 */
        const tabs = csModal.querySelector('.cs-tabs');
        const panels = csModal.querySelectorAll('.cs-page .cd-tab-panel');
        tabs.addEventListener('click', (e) => {
            const btn = e.target.closest('.cd-tab');
            if (!btn) return;
            tabs.querySelectorAll('.cd-tab').forEach((t) => {
                const on = t === btn;
                t.classList.toggle('active', on);
                t.setAttribute('aria-selected', on ? 'true' : 'false');
            });
            panels.forEach((p) => p.classList.toggle('active', p.dataset.panel === btn.dataset.tab));
        });

        /* 监查计划：勾选启用某项频率，保存后刷新左栏监查速览与右栏监查待办 */
        byId('cs-mon-save').addEventListener('click', async () => {
            const msg = byId('cs-mon-msg');
            const read = (cb, inp) => {
                if (!cb.checked) return { ok: true, n: null };
                const n = parseInt(inp.value, 10);
                return Number.isInteger(n) && n >= 1 && n <= 999 ? { ok: true, n } : { ok: false };
            };
            const rm = read(mOn, mInp);
            const rk = read(kOn, kInp);
            if (!rm.ok || !rk.ok) {
                setMsg(msg, '启用的监查频率需为 1~999 的整数', 'error');
                return;
            }
            const btn = byId('cs-mon-save');
            btn.disabled = true;
            try {
                await api('PUT', '/api/projects/' + proj + '/monitoring-centers/' + center + '/freq',
                    { freq_months: rm.n, freq_cases: rk.n });
                setMsg(msg, '已保存', 'success');
                scheduleRefresh({ monbar: true, pending: true });
            } catch (err) {
                setMsg(msg, err.message, 'error');
            } finally {
                btn.disabled = false;
            }
        });

    }

    /* ---------- 初始加载：先恢复本中心记忆的视图，再拉数据 ---------- */
    applyChartView();
    applyInvView();
    loadStats();
    loadPending();
    loadInv();
    loadMonBar();
})();
