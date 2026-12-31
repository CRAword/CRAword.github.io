/* 首页：左栏项目列表 + 右侧工作日历（可切月：已完成 + 待办）+ 新建/编辑项目 + 设置抽屉 */
(function () {
    const $ = (id) => document.getElementById(id);

    let DATA = {
        projects: [],
        archived_projects: [],
        stats: { projects: 0, centers: 0 },
        items: { todos: [], followups: [], trackers: [], monitoring: [], payments: [] },
    };

    const PILL_CLS = ['on-filter'];

    function paintPill(sel, cls) {
        if (!sel) return;
        PILL_CLS.forEach((c) => sel.classList.remove(c));
        if (cls) sel.classList.add(cls);
    }
    function projectLabel(p) {
        return (p.type_tag ? p.type_tag + ' ' : '') + (p.short_name || '') +
            (p.scheme_code ? ' ' + p.scheme_code : '');
    }

    /* ============================================================
       待办视图：与中心概览同源，供日历单日弹窗复用
       ============================================================ */
    const view = createOverviewView({
        projectId: null,
        supplyMode: 'device',
        showCenter: false,
        rail: true,
        crossProject: true,
        els: {},
        onFollowupSaved: onFollowupResult,
        onTrackerSaved: onTrackerResult,
        onPaySaved: afterDayAction,
    });

    /* 待办状态变化后：重拉项目/待办，并刷新日历 */
    async function onFollowupResult() { await refreshAfterTodoChange(); }
    async function onTrackerResult() { await refreshAfterTodoChange(); }

    /* ============================================================
       左栏本月日历：过去日期显示已完成工作日志，今天及未来显示待办。
       待办按“进入视野”的日期落格；今天吸收已入窗 / 已逾期未完成。
       ============================================================ */
    const CAL_TYPE_TAG = {
        followup: ['随访', 'followup'],
        ethics: ['伦理', 'ethics'], equipment: ['设备', 'equipment'],
        custom: ['追踪', 'custom'], gcp: ['GCP', 'gcp'],
        device_expiry: ['器械', 'device-expiry'], drug_expiry: ['药物', 'drug-expiry'],
        todo: ['待办', 'todo'],
        monitor: ['监查', 'monitor'], mn: ['监查待办', 'mn'], pay: ['付款', 'pay'],
    };
    const CAL_GROUP = {
        followup: { key: 'followup', label: '待随访' },
        ethics: { key: 'ethics', label: '年审' },
        custom: { key: 'custom', label: '自定义追踪' },
        expiry: { key: 'expiry', label: '到期追踪' },
        todo: { key: 'todo', label: '自设待办' },
        monitor: { key: 'monitor', label: '监查计划' },
        mn: { key: 'mn', label: '监查待办' },
        pay: { key: 'pay', label: '付款计划' },
    };
    const CAL_GROUP_ORDER = { followup: 0, ethics: 1, custom: 2, expiry: 3, todo: 4, monitor: 5, mn: 6, pay: 7 };
    const DAY_TAB_ORDER = ['followup', 'ethics', 'custom', 'expiry', 'todo', 'monitor', 'mn', 'pay'];
    const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];
    const WEEK_MON_CN = ['一', '二', '三', '四', '五', '六', '日'];
    const LOG_BAR_C = {
        enroll: '#65a30d', fail: '#64748b', followup: '#2563eb', visit: '#2563eb',
        unscheduled: '#2563eb', ae: '#e11d48', pd: '#7c3aed',
        sae: '#e11d48', device: '#0d9488', drug: '#c026d3', tracker: '#7c3aed',
        monitor: '#ea580c', monitoring: '#ea580c', expense: '#16a34a',
        file: '#475569', manual: '#7c3aed', todo: '#7c3aed',
    };
    /* 日/周/月/年共用一套锚点日期与投影口径，视图只换排版不换数据规则 */
    const CAL_VIEW_KEY = 'cra_home_workcal_view';
    const CAL_VIEW_LABEL = { day: '日', week: '周', month: '月', year: '年' };
    const CAL_SEARCH_SCOPE = { day: '当天', week: '本周', month: '本月' };
    function loadCalViewPref() {
        try {
            const saved = localStorage.getItem(CAL_VIEW_KEY);
            if (CAL_VIEW_LABEL[saved]) return saved;
        } catch (e) { /* localStorage 不可用时默认月视图 */ }
        return 'month';
    }
    const calState = {
        view: loadCalViewPref(),
        data: null, doneItems: [], project: '', type: '',
        today: new Date(), anchor: null, monthFirst: null, monthLast: null,
        gridStart: null, gridEnd: null, weekStart: null, weekEnd: null,
        dayNotice: '',
    };
    let calLoadToken = 0;
    const dayPageActionMap = new Map();

    function isoOf(d) {
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
            '-' + String(d.getDate()).padStart(2, '0');
    }
    function dateOfISO(s) {
        const p = String(s).split('-').map(Number);
        return new Date(p[0], p[1] - 1, p[2]);
    }
    function addDate(d, n) {
        return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
    }
    function mondayOf(d) {
        const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
        x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
        return x;
    }
    function fmtMonthDay(d) { return (d.getMonth() + 1) + '月' + d.getDate() + '日'; }
    function sameMonth(a, b) {
        return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();
    }
    function inWeek(d, weekStart) {
        return !!weekStart && d >= weekStart && d <= addDate(weekStart, 6);
    }
    function calRangeText() {
        const a = calState.anchor || calState.today;
        const t = calState.today;
        const prefix = (d) => (d.getFullYear() === t.getFullYear() ? '' : d.getFullYear() + '年');
        if (calState.view === 'day') return prefix(a) + fmtMonthDay(a);
        if (calState.view === 'week') {
            const s = mondayOf(a);
            const e = addDate(s, 6);
            const tail = (s.getFullYear() !== e.getFullYear() ? e.getFullYear() + '年' : '') +
                fmtMonthDay(e);
            return prefix(s) + fmtMonthDay(s) + ' – ' + tail;
        }
        if (calState.view === 'year') return a.getFullYear() + '年';
        return a.getFullYear() + '年' + (a.getMonth() + 1) + '月';
    }

    /* 农历：Intl 中国历取月名与日序号，初一显示月名（正月/闰四月/腊月） */
    const LUNAR_FMT = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' });
    const LUNAR_DAY_CN = [
        '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
        '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
        '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十',
    ];
    function lunarLabel(d) {
        const parts = LUNAR_FMT.formatToParts(d);
        const month = (parts.find((p) => p.type === 'month') || {}).value || '';
        const n = parseInt((parts.find((p) => p.type === 'day') || {}).value, 10);
        if (!month || !n) return '';
        return n === 1 ? month : (LUNAR_DAY_CN[n - 1] || '');
    }

    function calTagOf(it) {
        return CAL_TYPE_TAG[it.subtype] || CAL_TYPE_TAG[it.type] || ['待办', 'tracker'];
    }
    function calStatusOf(it) {
        if (it.type === 'mn') {
            return it.follow_days > 0 ? '待跟进' + it.follow_days + '天' : '今天';
        }
        return it.overdue ? ('超期' + (-it.days) + '天') :
            (it.days === 0 ? '今天到期' : ('剩' + it.days + '天'));
    }
    function calSort(a, b) {
        if (!!a.overdue !== !!b.overdue) return a.overdue ? -1 : 1;
        return (a.days - b.days) ||
            ((CAL_GROUP_ORDER[dayGroupKey(a)] ?? 9) - (CAL_GROUP_ORDER[dayGroupKey(b)] ?? 9)) ||
            String(a.label).localeCompare(String(b.label), 'zh');
    }
    function calItemTitle(it) {
        const label = String(it.label || '').replace(/^\S*中心\s+/, '');
        if (it.type === 'followup') return label;
        return calTagOf(it)[0] + ' · ' + label;
    }

    function logBarC(it) {
        return LOG_BAR_C[logTagClsOf(it)] || '#64748b';
    }
    function logCalType(it) {
        if (it.kind === 'visit' || it.source === 'followup') return 'followup';
        if (it.kind === 'monitor' || it.source === 'monitoring') return 'monitor';
        if (it.kind === 'expense' || it.source === 'expense') return 'pay';
        if (it.source === 'tracker') return 'custom';
        return '';
    }
    function doneFilteredByDate() {
        const map = {};
        (calState.doneItems || []).forEach((it) => {
            if (calState.project && String(it.project_id) !== calState.project) return;
            if (calState.type && logCalType(it) !== calState.type) return;
            (map[it.log_date] = map[it.log_date] || []).push(it);
        });
        return map;
    }

    /* 今日已完成（服务端完成账本，与中心右栏共用）：今天只看这份清单，
       今天的工作日志只在底栏计数与「本周日志」里出现 */
    const LEDGER_BAR_C = {
        followup: '#2563eb', todo: '#7c3aed',
        mn: '#ea580c', pay: '#16a34a',
    };
    function ledgerFiltered() {
        return view.doneItems().filter((d) => {
            if (calState.project && String(d.project_id) !== calState.project) return false;
            if (calState.type && d.kind !== calState.type) return false;
            return true;
        });
    }
    function doneDisplayFor(iso, logList) {
        if (iso !== isoOf(calState.today)) return { mode: 'log', list: logList };
        return { mode: 'ledger', list: ledgerFiltered() };
    }
    function ledgerChipHtml(d) {
        const text = d.title + (d.sub ? ' · ' + d.sub : '');
        return '<span class="hmc-chip hmc-chip--done" style="--bar-c:' +
            (LEDGER_BAR_C[d.kind] || '#7c3aed') + '" data-tip="' + esc(text + ' · 已完成') + '">' +
            '<i class="hmc-check">✓</i>' +
            '<b class="hmc-letter">' + esc(d.project_letter || '') + '</b>' +
            '<span class="hmc-title">' + esc(text) + '</span>' +
            '</span>';
    }

    function calFiltered() {
        return ((calState.data && calState.data.items) || []).filter((it) => {
            if (calState.project && String(it.project_id) !== calState.project) return false;
            if (calState.type && (it.subtype || it.type) !== calState.type) return false;
            return true;
        });
    }

    function monthItemsByDate() {
        const map = {};
        if (!calState.monthFirst) return map;
        const todayISO = isoOf(calState.today);
        const monthStartISO = isoOf(calState.monthFirst);
        const monthEndISO = isoOf(calState.monthLast);
        const isCurrentMonth = monthStartISO <= todayISO && todayISO <= monthEndISO;
        const isFutureMonth = monthStartISO > todayISO;
        calFiltered().forEach((it) => {
            let key = it.start;
            if (isCurrentMonth) {
                if (key < todayISO) key = todayISO;
            } else if (isFutureMonth) {
                if (it.end < monthStartISO) return;
                if (key < monthStartISO) key = monthStartISO;
                else if (key > monthEndISO) return;
            } else {
                return;
            }
            (map[key] = map[key] || []).push(it);
        });
        Object.keys(map).forEach((k) => map[k].sort(calSort));
        return map;
    }

    /* 周：服务端已按周一至周日窗口落位（今天吸收逾期/已入窗），过去周只看已完成 */
    function weekItemsByDate() {
        const map = {};
        if (!calState.weekStart) return map;
        if (addDate(calState.weekStart, 6) < calState.today) return map;
        const wsISO = isoOf(calState.weekStart);
        const weISO = isoOf(addDate(calState.weekStart, 6));
        calFiltered().forEach((it) => {
            if (it.start < wsISO || it.start > weISO) return;
            (map[it.start] = map[it.start] || []).push(it);
        });
        Object.keys(map).forEach((k) => map[k].sort(calSort));
        return map;
    }

    /* 日：单日窗口的数据直接按日期落格；过去日期只看已完成 */
    function dayItemsByDate() {
        const map = {};
        const a = calState.anchor || calState.today;
        const iso = isoOf(a);
        if (iso < isoOf(calState.today)) return map;
        calFiltered().forEach((it) => {
            if (it.start !== iso) return;
            (map[it.start] = map[it.start] || []).push(it);
        });
        Object.keys(map).forEach((k) => map[k].sort(calSort));
        return map;
    }

    function visiblePendingByDate() {
        if (calState.view === 'week') return weekItemsByDate();
        if (calState.view === 'day') return dayItemsByDate();
        return monthItemsByDate();
    }

    function monthChipHtml(it) {
        const tag = calTagOf(it);
        return '<span class="hmc-chip ov-bar--' + tag[1] + (it.overdue ? ' is-over' : '') +
            '" data-count="1" data-tip="' + esc(it.label + ' · ' + calStatusOf(it)) + '"' +
            (it.overdue ? ' data-tip-tone="danger"' : '') + '>' +
            '<i class="hmc-dot"></i>' +
            '<b class="hmc-letter">' + esc(it.project_letter || '') + '</b>' +
            '<span class="hmc-title">' + esc(calItemTitle(it)) + '</span>' +
            '</span>';
    }

    /* 月/周格只缩略成一条，点击日期仍在日列表中展开完整组卡 */
    function calDisplayEntries(list, iso) {
        return view.trackerDisplayEntries(list, iso);
    }
    function monthEntryChipHtml(entry) {
        if (!entry.items) return monthChipHtml(entry.item);
        const members = entry.items.slice().sort((a, b) =>
            String(a.due_date).localeCompare(String(b.due_date)));
        const first = members[0];
        const tag = calTagOf(first);
        const st = view.trackerStatusOf(first);
        const scope = first.center_no ? first.center_no + '中心 · ' : '';
        const title = scope + tag[0] + ' ×' + members.length;
        const tip = title + ' · 最早到期 ' + first.due_date + ' · ' + st.text;
        return '<span class="hmc-chip hmc-chip--tracker-group ov-bar--' + tag[1] +
            (first.overdue ? ' is-over' : '') + '" data-count="' + members.length +
            '" data-tip="' + esc(tip) + '"' + (first.overdue ? ' data-tip-tone="danger"' : '') + '>' +
            '<i class="hmc-dot"></i>' +
            '<b class="hmc-letter">' + esc(first.project_letter || '') + '</b>' +
            '<span class="hmc-title">' + esc(title) + '</span>' +
            '</span>';
    }

    function doneChipHtml(it) {
        const text = logTextOf(it);
        return '<span class="hmc-chip hmc-chip--done" style="--bar-c:' + logBarC(it) +
            '" data-tip="' + esc(text + ' · 已完成') + '">' +
            '<i class="hmc-check">✓</i>' +
            '<b class="hmc-letter">' + esc(it.project_letter || '') + '</b>' +
            '<span class="hmc-title">' + esc(text) + '</span>' +
            '</span>';
    }

    function monthSummaryHtml(list) {
        const counts = { followup: 0, ethics: 0, custom: 0, expiry: 0, todo: 0, monitor: 0, mn: 0, pay: 0 };
        let overdue = 0;
        list.forEach((it) => {
            counts[dayGroupKey(it)] += 1;
            if (it.overdue) overdue += 1;
        });
        const parts = [];
        if (counts.followup) parts.push('随访' + counts.followup);
        if (counts.ethics) parts.push('年审' + counts.ethics);
        if (counts.custom) parts.push('自定义' + counts.custom);
        if (counts.expiry) parts.push('到期' + counts.expiry);
        if (counts.todo) parts.push('待办' + counts.todo);
        if (counts.monitor) parts.push('监查' + counts.monitor);
        if (counts.mn) parts.push('监查待办' + counts.mn);
        if (counts.pay) parts.push('付款' + counts.pay);
        return '<span class="hmc-big"><b>' + list.length + '</b> 条' +
            (overdue ? ' · <em>逾期 ' + overdue + '</em>' : '') + '</span>' +
            '<span class="hmc-mix">' + parts.join(' · ') + '</span>';
    }

    function monthCellHtml(d, iso, list, doneList, out) {
        const todayISO = isoOf(calState.today);
        const isToday = iso === todayISO;
        const isPast = iso < todayISO;
        const cls = ['hmc-day'];
        if (out) cls.push('is-out');
        if (isToday) cls.push('is-today');
        if (d.getDay() === 0 || d.getDay() === 6) cls.push('is-weekend');
        const top = '<span class="hmc-day-top">' +
            '<span class="hmc-lunar">' + esc(lunarLabel(d)) + '</span>' +
            '<span class="hmc-dnum">' + d.getDate() + '</span>' +
            '</span>';
        if (out) return '<div class="' + cls.join(' ') + '">' + top + '</div>';
        const pending = isPast ? [] : list;
        const pendingEntries = pending.length ? calDisplayEntries(pending, iso) : [];
        const doneDisp = doneDisplayFor(iso, doneList);
        const doneCount = doneDisp.list.length;
        const primary = pendingEntries.length ? pendingEntries : doneDisp.list;
        let body = '';
        if (pendingEntries.length > 6) {
            body = monthSummaryHtml(pending);
        } else if (primary.length) {
            const chip = pendingEntries.length ? monthEntryChipHtml
                : (doneDisp.mode === 'ledger' ? ledgerChipHtml : doneChipHtml);
            body = primary.map(chip).join('');
        }
        const foot = '<span class="hmc-day-foot">' +
            (doneCount
                ? '<span class="hmc-donecount" data-tip="已完成 ' + doneCount + ' 项">✓' +
                  doneCount + '</span>'
                : '<span></span>') +
            '<span class="hmc-day-add" data-add-date="' + iso + '" title="新增日志/待办">＋</span>' +
            '</span>';
        if (!primary.length && !doneCount) {
            return '<div class="' + cls.join(' ') + '">' + top + foot + '</div>';
        }
        return '<button type="button" class="' + cls.join(' ') + '" data-date="' + iso + '">' +
            top + (body ? '<span class="hmc-day-body">' + body + '</span>' : '') + foot + '</button>';
    }

    function renderMonthCal() {
        const grid = $('hmc-grid');
        if (!grid || !calState.monthFirst) return;
        const byDate = monthItemsByDate();
        const doneByDate = doneFilteredByDate();
        const monthStartISO = isoOf(calState.monthFirst);
        const monthEndISO = isoOf(calState.monthLast);
        let html = '';
        let weeks = 0;
        for (let d = calState.gridStart; d <= calState.gridEnd; d = addDate(d, 1)) {
            if (d.getDay() === 1) weeks += 1;
            const iso = isoOf(d);
            const out = iso < monthStartISO || iso > monthEndISO;
            html += monthCellHtml(d, iso, byDate[iso] || [], doneByDate[iso] || [], out);
        }
        grid.style.gridTemplateRows = 'repeat(' + Math.max(1, weeks) + ', minmax(0, 1fr))';
        grid.innerHTML = html;
        if (searchQuery && !SEARCH_PANEL.hidden) runSearch();
    }

    /* ---------- 视图头：标题、视图高亮、容器显隐、搜索范围 ---------- */
    function syncCalHead() {
        $('hmc-range').textContent = calRangeText();
        document.querySelectorAll('.hmc-views [data-view]').forEach((btn) => {
            const on = btn.dataset.view === calState.view;
            btn.classList.toggle('is-on', on);
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        $('hmc-head').classList.toggle('is-year', calState.view === 'year');
        $('hmc-weekdays').hidden = calState.view !== 'month' && calState.view !== 'week';
        document.querySelectorAll('#hmc-weekdays span').forEach((el, i) => {
            el.textContent = (calState.view === 'week' ? '周' : '') + WEEK_MON_CN[i];
        });
        $('hmc-grid').hidden = calState.view !== 'month';
        $('hmc-week').hidden = calState.view !== 'week';
        $('hmc-daypage').hidden = calState.view !== 'day';
        $('hmc-year').hidden = calState.view !== 'year';
        $('hmc-search-input').placeholder =
            '搜索' + (CAL_SEARCH_SCOPE[calState.view] || '本月') + '日志…';
    }

    function saveCalViewPref(v) {
        try { localStorage.setItem(CAL_VIEW_KEY, v); } catch (e) { /* 存储不可用时只影响记忆 */ }
    }

    /* 切换视图沿用当前锚点；当前月/周里包含今天时，进日/周落到今天 */
    function deriveCalAnchor(next) {
        const a = calState.anchor || calState.today;
        const t = calState.today;
        if ((next === 'day' || next === 'week') && calState.view === 'month' && sameMonth(a, t)) return t;
        if (next === 'day' && calState.view === 'week' && inWeek(t, calState.weekStart)) return t;
        if ((next === 'day' || next === 'week') && calState.view === 'year' &&
            a.getFullYear() === t.getFullYear()) return t;
        return a;
    }

    function setCalView(next, anchor) {
        if (!CAL_VIEW_LABEL[next]) return;
        const prev = calState.view;
        if (prev === next && !anchor) return;
        calState.anchor = anchor || (prev === next ? (calState.anchor || calState.today) : deriveCalAnchor(next));
        calState.view = next;
        calState.dayNotice = '';
        calLoadToken += 1;
        closeSearch();
        saveCalViewPref(next);
        syncCalHead();
        reloadCal();
    }

    /* 当前视图是否已经停在今天所在的那一格 */
    function calAtToday(v) {
        const now = new Date();
        if (v === 'day') return isoOf(calState.anchor || now) === isoOf(now);
        if (v === 'week') {
            return !!calState.weekStart && isoOf(mondayOf(now)) === isoOf(calState.weekStart);
        }
        if (v === 'month') return !!calState.monthFirst && sameMonth(calState.monthFirst, now);
        return (calState.anchor || now).getFullYear() === now.getFullYear();
    }

    function shiftCal(delta) {
        const a = calState.anchor || calState.today;
        if (calState.view === 'day') calState.anchor = addDate(a, delta);
        else if (calState.view === 'week') calState.anchor = addDate(a, delta * 7);
        else if (calState.view === 'month') calState.anchor = new Date(a.getFullYear(), a.getMonth() + delta, 1);
        else calState.anchor = new Date(a.getFullYear() + delta, a.getMonth(), a.getDate());
        calState.dayNotice = '';
        calLoadToken += 1;
        closeSearch();
        syncCalHead();
        reloadCal();
    }

    /* ---------- 周视图：一天一列，列内竖排事项卡 ---------- */
    function renderWeekCal() {
        const box = $('hmc-week');
        const ws = calState.weekStart;
        if (!box || !ws) return;
        const byDate = weekItemsByDate();
        const doneByDate = doneFilteredByDate();
        const todayISO = isoOf(calState.today);
        const wsMonth = ws.getMonth();
        let html = '';
        for (let i = 0; i < 7; i++) {
            const d = addDate(ws, i);
            const iso = isoOf(d);
            const dateText = d.getMonth() === wsMonth ? String(d.getDate())
                : (d.getMonth() + 1) + '/' + d.getDate();
            const isToday = iso === todayISO;
            const isPast = iso < todayISO;
            const pending = isPast ? [] : (byDate[iso] || []);
            const pendingEntries = pending.length ? calDisplayEntries(pending, iso) : [];
            const logDoneList = doneByDate[iso] || [];
            const doneDisp = doneDisplayFor(iso, logDoneList);
            const doneCount = doneDisp.list.length;
            const fromDone = !pendingEntries.length && doneCount > 0;
            const primary = pendingEntries.length ? pendingEntries : doneDisp.list;
            const chip = pendingEntries.length ? monthEntryChipHtml
                : (doneDisp.mode === 'ledger' ? ledgerChipHtml : doneChipHtml);
            const body = primary.map(chip).join('');
            const cls = 'hmc-wcol' + (isToday ? ' is-today' : '') +
                (d.getDay() === 0 || d.getDay() === 6 ? ' is-weekend' : '') +
                (fromDone ? ' is-donelist' : '');
            html += '<div class="' + cls + '" data-date="' + iso + '">' +
                '<button type="button" class="hmc-whead" data-day-view="' + iso + '" title="查看当天">' +
                    '<span class="hmc-day-top">' +
                        '<span class="hmc-lunar">' + esc(lunarLabel(d)) + '</span>' +
                        '<span class="hmc-dnum">' + dateText + '</span>' +
                    '</span>' +
                '</button>' +
                '<div class="hmc-wbody">' + body + '</div>' +
                '<div class="hmc-wfoot">' +
                    (doneCount
                        ? '<span class="hmc-donecount" data-tip="已完成 ' + doneCount + ' 项">✓' + doneCount + '</span>'
                        : '<span></span>') +
                    '<span class="hmc-day-add" data-add-date="' + iso + '" title="新增日志/待办">＋</span>' +
                '</div>' +
            '</div>';
        }
        box.innerHTML = html;
        trimWeekColumns(box);
    }

    /* 列里能放多少放多少，放不下的收成「+N 条 →」 */
    function trimWeekColumns(box) {
        box.querySelectorAll('.hmc-wbody').forEach((body) => {
            if (body.scrollHeight <= body.clientHeight + 1) return;
            const col = body.closest('.hmc-wcol');
            const done = col.classList.contains('is-donelist');
            const chips = [...body.querySelectorAll('.hmc-chip')];
            const total = chips.reduce((n, chip) => n + Number(chip.dataset.count || 1), 0);
            const more = document.createElement('span');
            more.className = 'hmc-wmore';
            more.dataset.dayView = col.dataset.date;
            more.textContent = '+' + total + (done ? ' 项 →' : ' 条 →');
            body.appendChild(more);
            let hidden = 0;
            while (chips.length && body.scrollHeight > body.clientHeight + 1) {
                const chip = chips.pop();
                hidden += Number(chip.dataset.count || 1);
                chip.remove();
            }
            more.textContent = '+' + hidden + (done ? ' 项 →' : ' 条 →');
        });
    }

    /* ---------- 日视图：日弹窗整页化 ---------- */
    function dayPageParts() {
        const a = calState.anchor || calState.today;
        const iso = isoOf(a);
        const isPast = iso < isoOf(calState.today);
        return {
            iso: iso, isPast: isPast,
            list: isPast ? [] : (dayItemsByDate()[iso] || []),
            done: doneDisplayFor(iso, doneFilteredByDate()[iso] || []),
        };
    }

    function renderDayPageList() {
        const box = $('hmc-day-page-list');
        if (!box) return;
        const p = dayPageParts();
        const tab = paintDayTabs($('hmc-day-tabs-page'), p.list);
        box.innerHTML = (p.list.length || p.done.list.length)
            ? monthDayListHtml(p.list, p.done, dayPageActionMap, tab, p.iso)
            : '<div class="hmc-day-empty">' + (p.isPast ? '当天没有工作日志' : '当天没有待办') + '</div>';
        view.markTips(box);
    }

    function renderDayPage() {
        const box = $('hmc-daypage');
        if (!box) return;
        const a = calState.anchor || calState.today;
        const p = dayPageParts();
        const iso = p.iso;
        const todayISO = isoOf(calState.today);
        const isPast = p.isPast;
        const list = p.list;
        const doneList = p.done.list;
        if (dayPageTabISO !== iso) {
            dayPageTabISO = iso;
            dayTypeTab = 'all';
        }
        const bits = [];
        if (list.length) bits.push('待办 ' + list.length + ' 条');
        if (doneList.length) bits.push('已完成 ' + doneList.length + ' 项');
        let state = '今天';
        let stateCls = ' is-today';
        if (isPast) {
            state = '已过去';
            stateCls = '';
        } else if (iso !== todayISO) {
            const n = Math.round((dateOfISO(iso) - dateOfISO(todayISO)) / 86400000);
            state = '还有 ' + n + ' 天';
            stateCls = '';
        }
        box.innerHTML =
            '<div class="hmc-dp">' +
                '<header class="hmc-dp-head">' +
                    '<div class="hmc-dp-date"><b>' + fmtMonthDay(a) + '</b>' +
                        '<span>星期' + WEEK_CN[a.getDay()] + ' · 农历' + esc(lunarLabel(a)) + '</span></div>' +
                    '<span class="hmc-dp-state' + stateCls + '">' + state + '</span>' +
                '</header>' +
                (bits.length ? '<div class="hmc-dp-sum">' + bits.join(' · ') + '</div>' : '') +
                (calState.dayNotice ? '<div class="hmc-day-notice">' + esc(calState.dayNotice) + '</div>' : '') +
                '<div class="hmc-day-tabs hmc-dp-tabs" id="hmc-day-tabs-page"></div>' +
                '<div class="hmc-dp-list hmc-day-list" id="hmc-day-page-list"></div>' +
            '</div>';
        renderDayPageList();
    }

    /* ---------- 年视图：3×4 迷你月，纯导航 ---------- */
    function renderYearCal() {
        const box = $('hmc-year');
        if (!box) return;
        const a = calState.anchor || calState.today;
        const year = a.getFullYear();
        const todayISO = isoOf(calState.today);
        let html = '<div class="hmy-grid">';
        for (let m = 0; m < 12; m++) {
            const isCurrent = calState.today.getFullYear() === year && calState.today.getMonth() === m;
            const first = new Date(year, m, 1);
            const gridStart = mondayOf(first);
            html += '<div class="hmy-month' + (isCurrent ? ' is-current' : '') + '" data-month="' + m + '">' +
                '<button type="button" class="hmy-mtitle" data-month="' + m + '">' + (m + 1) + '月</button>' +
                '<div class="hmy-weekdays">' +
                    WEEK_MON_CN.map((w) => '<span>' + w + '</span>').join('') + '</div>' +
                '<div class="hmy-days">';
            for (let i = 0; i < 42; i++) {
                const d = addDate(gridStart, i);
                if (d.getMonth() !== m) {
                    html += '<span class="hmy-blank"></span>';
                    continue;
                }
                const iso = isoOf(d);
                const cls = 'hmy-day' + (iso === todayISO ? ' is-today' : '') +
                    (d.getDay() === 0 || d.getDay() === 6 ? ' is-weekend' : '');
                html += '<button type="button" class="' + cls + '" data-date="' + iso +
                    '" data-month="' + m + '">' + d.getDate() + '</button>';
            }
            html += '</div></div>';
        }
        html += '</div>';
        box.innerHTML = html;
    }

    function reloadCal() {
        syncCalHead();
        if (calState.view === 'year') {
            renderYearCal();
            return Promise.resolve();
        }
        if (calState.view === 'week') return loadWeekCal();
        if (calState.view === 'day') return loadDayCal();
        return loadMonthCal();
    }

    function fillCalProjectFilter() {
        const sel = $('hmc-project');
        if (!sel) return;
        const projects = (calState.data && calState.data.projects) || DATA.projects || [];
        sel.innerHTML = '<option value="">全部项目</option>' + projects.map((p) =>
            '<option value="' + p.id + '">' + esc(p.letter + ' · ' + p.short_name) + '</option>'
        ).join('');
        if (!projects.some((p) => String(p.id) === calState.project)) calState.project = '';
        sel.value = calState.project;
        paintPill(sel, calState.project ? 'on-filter' : '');
    }

    async function loadMonthDone(monthFirst, monthLast) {
        const endWeek = mondayOf(monthLast);
        const requests = [];
        for (let w = mondayOf(monthFirst); w <= endWeek; w = addDate(w, 7)) {
            requests.push(api('GET', '/api/home/task-logs?week_start=' + isoOf(w)));
        }
        if (!requests.length) return [];
        const results = await Promise.all(requests);
        const monthStart = isoOf(monthFirst);
        const monthEnd = isoOf(monthLast);
        const items = [];
        results.forEach((data) => {
            (data.items || []).forEach((it) => {
                if (it.log_date >= monthStart && it.log_date <= monthEnd) items.push(it);
            });
        });
        return items;
    }

    async function loadMonthCal() {
        const grid = $('hmc-grid');
        if (!grid) return;
        const token = ++calLoadToken;
        const today = new Date();
        const anchor = calState.anchor || today;
        const monthFirst = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
        const monthLast = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
        const start = mondayOf(monthFirst);
        const end = addDate(mondayOf(monthLast), 6);
        const span = Math.round((end - start) / 86400000) + 1;
        calState.today = today;
        calState.monthFirst = monthFirst;
        calState.monthLast = monthLast;
        calState.gridStart = start;
        calState.gridEnd = end;
        syncCalHead();
        try {
            const [todoData, doneItems] = await Promise.all([
                api('GET', '/api/home/weekly-todos?start=' + isoOf(start) + '&days=' + span),
                loadMonthDone(monthFirst, monthLast),
            ]);
            if (token !== calLoadToken || calState.view !== 'month') return;
            calState.data = todoData;
            calState.doneItems = doneItems;
            fillCalProjectFilter();
            renderMonthCal();
        } catch (err) {
            if (token !== calLoadToken || calState.view !== 'month') return;
            grid.innerHTML = '<div class="home-cal-empty">加载失败：' + esc(err.message) + '</div>';
        }
    }

    async function loadWeekCal() {
        const box = $('hmc-week');
        if (!box) return;
        const token = ++calLoadToken;
        const today = new Date();
        const anchor = calState.anchor || today;
        const ws = mondayOf(anchor);
        calState.today = today;
        calState.weekStart = ws;
        calState.weekEnd = addDate(ws, 6);
        syncCalHead();
        box.innerHTML = '<div class="home-cal-empty">加载中…</div>';
        try {
            const [todoData, logData] = await Promise.all([
                api('GET', '/api/home/weekly-todos?start=' + isoOf(ws) + '&days=7'),
                api('GET', '/api/home/task-logs?week_start=' + isoOf(ws)),
            ]);
            if (token !== calLoadToken || calState.view !== 'week') return;
            calState.data = todoData;
            calState.doneItems = logData.items || [];
            fillCalProjectFilter();
            renderWeekCal();
        } catch (err) {
            if (token !== calLoadToken || calState.view !== 'week') return;
            box.innerHTML = '<div class="home-cal-empty">加载失败：' + esc(err.message) + '</div>';
        }
    }

    async function loadDayCal() {
        const box = $('hmc-daypage');
        if (!box) return;
        const token = ++calLoadToken;
        const today = new Date();
        const anchor = calState.anchor || today;
        const iso = isoOf(anchor);
        const isPast = iso < isoOf(today);
        calState.today = today;
        syncCalHead();
        box.innerHTML = '<div class="home-cal-empty">加载中…</div>';
        try {
            const [todoData, logData] = await Promise.all([
                isPast
                    ? Promise.resolve({ items: [] })
                    : api('GET', '/api/home/weekly-todos?start=' + iso + '&days=1'),
                api('GET', '/api/home/task-logs?week_start=' + isoOf(mondayOf(anchor))),
            ]);
            if (token !== calLoadToken || calState.view !== 'day') return;
            calState.data = todoData;
            calState.doneItems = logData.items || [];
            fillCalProjectFilter();
            renderDayPage();
        } catch (err) {
            if (token !== calLoadToken || calState.view !== 'day') return;
            box.innerHTML = '<div class="home-cal-empty">加载失败：' + esc(err.message) + '</div>';
        }
    }

    function openDayView(iso) {
        calState.anchor = dateOfISO(iso);
        setCalView('day', calState.anchor);
    }

    function openWeekView(iso) {
        calState.anchor = dateOfISO(iso);
        setCalView('week', calState.anchor);
    }

    $('hmc-prev-month').addEventListener('click', () => shiftCal(-1));
    $('hmc-next-month').addEventListener('click', () => shiftCal(1));
    document.querySelectorAll('.hmc-views [data-view]').forEach((btn) => {
        btn.addEventListener('click', () => setCalView(btn.dataset.view));
        btn.addEventListener('dblclick', () => {
            const v = btn.dataset.view;
            if (calState.view === v && calAtToday(v)) return;
            setCalView(v, new Date());
        });
    });
    $('hmc-add').addEventListener('click', () => {
        const date = calState.view === 'day'
            ? isoOf(calState.anchor || new Date())
            : todayStr();
        window.HomeViews.openManual(date, null);
    });
    $('hmc-go-today').addEventListener('click', () => {
        const now = new Date();
        const iso = isoOf(now);
        if (calState.view === 'month' && calState.monthFirst &&
            calState.monthFirst.getFullYear() === now.getFullYear() &&
            calState.monthFirst.getMonth() === now.getMonth()) {
            openMonthDay(iso);
            return;
        }
        if (calState.view === 'week' && inWeek(now, calState.weekStart)) {
            openMonthDay(iso);
            return;
        }
        if (calState.view === 'day' && isoOf(calState.anchor || now) === iso) return;
        calState.anchor = now;
        calState.dayNotice = '';
        calLoadToken += 1;
        syncCalHead();
        reloadCal();
    });
    $('hmc-week-log').addEventListener('click', () => {
        const date = (calState.view === 'day' || calState.view === 'week')
            ? (calState.anchor || new Date())
            : null;
        window.HomeViews.openWeekLog(date);
    });
    $('hmc-summary').addEventListener('click', openSummary);

    $('hmc-week').addEventListener('click', (e) => {
        const add = e.target.closest('.hmc-day-add');
        if (add) {
            e.preventDefault();
            window.HomeViews.openManual(add.dataset.addDate, null);
            return;
        }
        const toDay = e.target.closest('[data-day-view]');
        if (toDay) {
            openDayView(toDay.dataset.dayView);
            return;
        }
        const chip = e.target.closest('.hmc-chip');
        if (chip) {
            const col = chip.closest('.hmc-wcol');
            if (col) openMonthDay(col.dataset.date);
            return;
        }
        const col = e.target.closest('.hmc-wcol');
        if (col) openDayView(col.dataset.date);
    });

    $('hmc-year').addEventListener('click', (e) => {
        const day = e.target.closest('[data-date]');
        if (day) {
            openWeekView(day.dataset.date);
            return;
        }
        const month = e.target.closest('[data-month]');
        if (month) {
            const year = (calState.anchor || new Date()).getFullYear();
            calState.anchor = new Date(year, Number(month.dataset.month), 1);
            setCalView('month', calState.anchor);
        }
    });

    /* 日历搜索：在已加载的当前视图待办与已完成日志里按关键词过滤，点结果开对应日期 */
    const SEARCH_INPUT = $('hmc-search-input');
    const SEARCH_PANEL = $('hmc-search-results');
    let searchQuery = '';

    function searchTextOf(it, done) {
        const parts = done
            ? [logTagOf(it), logTextOf(it)]
            : [calTagOf(it)[0], it.label, it.center_no, it.center_name,
               it.screening_no, it.random_no, it.name, it.rule_name,
               it.task_name, it.task_type, it.remark, it.content];
        return [it.project_letter, it.project_name, it.scheme_code]
            .concat(parts).filter(Boolean).join(' ').toLowerCase();
    }

    function searchHitHtml(h) {
        const tag = h.done ? logTagOf(h.it) : calTagOf(h.it)[0];
        const text = h.done ? logTextOf(h.it) : h.it.label;
        const dotCls = h.done ? '' : ' ov-bar--' + calTagOf(h.it)[1];
        const dotStyle = h.done ? ' style="--bar-c:' + logBarC(h.it) + '"' : '';
        return '<button type="button" class="hmc-sr-item" data-date="' + h.iso + '">' +
            '<em class="hmc-sr-date">' + h.iso.slice(5) + '</em>' +
            '<i class="hmc-dot' + dotCls + '"' + dotStyle + '></i>' +
            '<b class="hmc-sr-letter">' + esc(h.it.project_letter || '') + '</b>' +
            '<span class="hmc-sr-tag">' + esc(tag) + '</span>' +
            '<span class="hmc-sr-text">' + esc(text) + '</span>' +
            '</button>';
    }

    function runSearch() {
        if (!searchQuery) {
            SEARCH_PANEL.hidden = true;
            SEARCH_PANEL.innerHTML = '';
            return;
        }
        const q = searchQuery.toLowerCase();
        const hits = [];
        const collect = (map, done) => {
            Object.keys(map).forEach((iso) => {
                map[iso].forEach((it) => {
                    if (searchTextOf(it, done).indexOf(q) >= 0) hits.push({ iso: iso, it: it, done: done });
                });
            });
        };
        collect(visiblePendingByDate(), false);
        collect(doneFilteredByDate(), true);
        hits.sort((a, b) => (a.iso < b.iso ? -1 : (a.iso > b.iso ? 1 : 0)));
        SEARCH_PANEL.innerHTML = hits.length
            ? hits.map(searchHitHtml).join('')
            : '<div class="hmc-sr-empty">当前视图没有匹配的日志</div>';
        SEARCH_PANEL.hidden = false;
    }

    function closeSearch() {
        searchQuery = '';
        SEARCH_INPUT.value = '';
        SEARCH_PANEL.hidden = true;
        SEARCH_PANEL.innerHTML = '';
    }

    SEARCH_INPUT.addEventListener('input', () => {
        searchQuery = SEARCH_INPUT.value.trim();
        runSearch();
    });
    SEARCH_INPUT.addEventListener('focus', () => {
        if (searchQuery) runSearch();
    });
    SEARCH_INPUT.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeSearch();
            SEARCH_INPUT.blur();
        }
    });
    SEARCH_PANEL.addEventListener('click', (e) => {
        const hit = e.target.closest('[data-date]');
        if (!hit) return;
        const iso = hit.dataset.date;
        closeSearch();
        openMonthDay(iso);
    });
    document.addEventListener('click', (e) => {
        if (e.target.closest('.hmc-search')) return;
        SEARCH_PANEL.hidden = true;
    });

    $('hmc-project').addEventListener('change', () => {
        calState.project = $('hmc-project').value;
        paintPill($('hmc-project'), calState.project ? 'on-filter' : '');
        renderMonthCal();
    });
    $('hmc-type').addEventListener('change', () => {
        calState.type = $('hmc-type').value;
        paintPill($('hmc-type'), calState.type ? 'on-filter' : '');
        renderMonthCal();
    });

    const MONTH_LAYER = $('hmc-layer');

    function doneItemHtml(it) {
        const href = logHref(it);
        const inner = '<i class="hmc-check">✓</i>' +
            '<b class="hmc-letter">' + esc(it.project_letter || '') + '</b>' +
            '<em class="hmc-dtag">' + esc(logTagOf(it)) + '</em>' +
            '<span class="hmc-dlabel">' + esc(logTextOf(it)) + '</span>';
        const cls = 'hmc-ditem hmc-ditem--done';
        const style = ' style="--bar-c:' + logBarC(it) + '"';
        if (it.source === 'manual') {
            return '<button type="button" class="' + cls + ' hmc-ditem--manual" data-log-id="' +
                it.id + '"' + style + '>' + inner + '</button>';
        }
        return href
            ? '<a class="' + cls + '"' + style + ' href="' + esc(href) + '">' + inner + '</a>'
            : '<div class="' + cls + '"' + style + '>' + inner + '</div>';
    }

    let dayActionMap = new Map();
    let openDayISO = '';
    let dayTypeTab = 'all';
    let dayPageTabISO = '';
    let daySearchQuery = '';
    const DAY_SEARCH_INPUT = $('hmc-day-search');

    function monthDayEmptyHtml() {
        return '<div class="hmc-day-empty">当天事项已处理完</div>';
    }

    function ledgerSearchTextOf(d) {
        return [d.project_letter, d.project_name, d.type_tag, d.scheme_code,
            d.title, d.sub].filter(Boolean).join(' ').toLowerCase();
    }
    function dayHitPending(it, q) {
        return !q || searchTextOf(it, false).indexOf(q) >= 0;
    }
    function dayHitDone(it, q, ledger) {
        if (!q) return true;
        return (ledger ? ledgerSearchTextOf(it) : searchTextOf(it, true)).indexOf(q) >= 0;
    }
    function resetDaySearch() {
        daySearchQuery = '';
        if (DAY_SEARCH_INPUT) DAY_SEARCH_INPUT.value = '';
    }

    function dayGroupKey(it) {
        if (it.type === 'tracker') {
            if (it.subtype === 'ethics') return 'ethics';
            if (it.subtype === 'custom') return 'custom';
            return 'expiry';
        }
        return it.type;
    }
    function doneTabKey(it) {
        if (it.source === 'manual') return 'todo';
        if (it.kind === 'expense' || it.source === 'expense') return 'pay';
        if (it.kind === 'monitor' || it.source === 'monitoring' || it.source === 'monitor') return 'monitor';
        if (it.source === 'followup' || it.kind === 'visit' || it.kind === 'endpoint') return 'followup';
        return '';
    }

    function paintDayTabs(el, list) {
        if (!el) return dayTypeTab;
        const counts = {};
        list.forEach((it) => {
            const key = dayGroupKey(it);
            counts[key] = (counts[key] || 0) + 1;
        });
        const present = DAY_TAB_ORDER.filter((key) => counts[key]);
        if (present.length < 2) {
            dayTypeTab = 'all';
            el.hidden = true;
            el.innerHTML = '';
            return dayTypeTab;
        }
        if (dayTypeTab !== 'all' && !counts[dayTypeTab]) dayTypeTab = 'all';
        const tabBtn = (key, label, count) =>
            '<button type="button" class="hmc-day-tab' + (dayTypeTab === key ? ' is-on' : '') +
            '" data-day-tab="' + key + '">' + label + '<b>' + count + '</b></button>';
        el.hidden = false;
        el.innerHTML = tabBtn('all', '全部', list.length) +
            present.map((key) => tabBtn(key, CAL_GROUP[key].label, counts[key])).join('');
        return dayTypeTab;
    }

    /* 平铺急迫队列：今天−到期日 越大越靠前；同日按 待随访→事项追踪→自设待办→监查计划→监查待办→付款计划 */
    function monthDayListHtml(list, doneDisp, map, tab, displayDate) {
        map.clear();
        const t = tab || 'all';
        const q = daySearchQuery.toLowerCase();
        const items = (t === 'all' ? list : list.filter((it) => dayGroupKey(it) === t))
            .filter((it) => dayHitPending(it, q));
        const ledger = doneDisp.mode === 'ledger';
        const hitDone = (it) => dayHitDone(it, q, ledger);
        const done = ledger ? []
            : (t === 'all' ? doneDisp.list : doneDisp.list.filter((it) => doneTabKey(it) === t))
                .filter(hitDone);
        const ledgerHit = (d) => (t === 'all' || d.kind === t) && hitDone(d);
        const doneCount = ledger
            ? doneDisp.list.filter(ledgerHit).length
            : done.length;
        let html = '';
        if (items.length) {
            html += '<div class="todo-grid">';
            html += view.dayListHtml(items.slice().sort(calSort), {
                flat: true,
                displayDate: displayDate,
                cardOpts: (it) => {
                    const dayKey = 'd' + map.size;
                    map.set(dayKey, it);
                    return { dayKey: dayKey, status: view.dayStatusOf(it), flat: true };
                },
            });
            html += '</div>';
        }
        if (doneCount) {
            html += '<section class="hmc-dgroup hmc-dgroup--done">' +
                '<header class="hmc-dgroup-head"><span>已完成</span><b>' + doneCount + '</b></header>' +
                (ledger
                    ? view.doneRowsHtml(ledgerHit)
                    : done.map(doneItemHtml).join('')) + '</section>';
        }
        if (!items.length && !doneCount) {
            html += '<div class="hmc-day-empty">' + (q ? '没有匹配的事项' : '该类型当天没有事项') + '</div>';
        }
        return html;
    }

    function renderMonthDay(iso, opts) {
        const o = opts || {};
        const isPast = iso < isoOf(calState.today);
        const list = isPast ? [] : (visiblePendingByDate()[iso] || []);
        const doneDisp = doneDisplayFor(iso, doneFilteredByDate()[iso] || []);
        openDayISO = iso;
        const d = dateOfISO(iso);
        placeHomeLayer(MONTH_LAYER);
        $('hmc-day-title').textContent = fmtMonthDay(d) + ' · 星期' + WEEK_CN[d.getDay()];
        const bits = [];
        const q = daySearchQuery.toLowerCase();
        const ledger = doneDisp.mode === 'ledger';
        if (list.length) {
            const hit = list.filter((it) => dayHitPending(it, q)).length;
            bits.push('待办 ' + (q ? hit + ' / ' + list.length : list.length) + ' 条');
        }
        if (doneDisp.list.length) {
            const hit = doneDisp.list.filter((it) => dayHitDone(it, q, ledger)).length;
            bits.push('已完成 ' + (q ? hit + ' / ' + doneDisp.list.length : doneDisp.list.length) + ' 项');
        }
        $('hmc-day-range').textContent = bits.join(' · ');
        const tab = paintDayTabs($('hmc-day-tabs'), list);
        $('hmc-day-list').innerHTML =
            (o.notice ? '<div class="hmc-day-notice">' + esc(o.notice) + '</div>' : '') +
            ((list.length || doneDisp.list.length)
                ? monthDayListHtml(list, doneDisp, dayActionMap, tab, iso)
                : monthDayEmptyHtml());
        view.markTips($('hmc-day-list'));
        MONTH_LAYER.hidden = false;
    }

    function openMonthDay(iso) {
        const isPast = iso < isoOf(calState.today);
        const list = isPast ? [] : (visiblePendingByDate()[iso] || []);
        const doneDisp = doneDisplayFor(iso, doneFilteredByDate()[iso] || []);
        if (!list.length && !doneDisp.list.length) return;
        dayTypeTab = 'all';
        resetDaySearch();
        renderMonthDay(iso);
    }
    function closeMonthDay() {
        resetDaySearch();
        MONTH_LAYER.hidden = true;
    }

    function openDayItem(it) {
        if (it.type === 'followup') {
            view.openFollowupModal(it, { complete: true, onSaved: afterDayAction });
        } else if (it.type === 'tracker') {
            view.openTrackerModal(Object.assign({}, it, { type: it.subtype }), { onSaved: afterDayAction });
        } else if (it.type === 'todo' && window.HomeViews) {
            window.HomeViews.openManual(it.log_date || it.due_date, Object.assign({}, it, {
                status: 'todo', log_date: it.log_date || it.due_date,
            }));
        }
    }

    async function afterDayAction(res, node) {
        if (res && res.kind === 'followup') view.noteFollowupDone(res);
        else if (res && res.id != null) view.notePayDone(res, node);
        const iso = calState.view === 'day'
            ? isoOf(calState.anchor || calState.today)
            : openDayISO;
        const payload = res && res.payload;
        const doneDate = payload && (payload.actual_date || payload.complete_date);
        const notice = doneDate && iso && doneDate !== iso
            ? '完成记录已记入 ' + doneDate + ' 的工作日志' : '';
        if (calState.view === 'day') calState.dayNotice = notice;
        await refreshAfterTodoChange();
        if (!MONTH_LAYER.hidden && openDayISO === iso) renderMonthDay(iso, { notice });
    }

    /* 手动任务保存/转换：记入今日已完成账本，再重拉待办与日历 */
    document.addEventListener('manual:changed', async (e) => {
        view.noteManualChanged(e.detail);
        await refreshAfterTodoChange();
        if (!MONTH_LAYER.hidden) renderMonthDay(openDayISO);
    });

    /* 共用视图内的完成/撤销/监查组勾选：重拉待办与日历，日弹窗开着就原地刷新 */
    document.addEventListener('todo:data-changed', async () => {
        await refreshAfterTodoChange();
        if (!MONTH_LAYER.hidden) renderMonthDay(openDayISO);
    });

    /* 服务端今日已完成账本刷新：按现有数据原地重绘 */
    document.addEventListener('todo:done-refreshed', () => {
        if (calState.view === 'month') renderMonthCal();
        else if (calState.view === 'week') renderWeekCal();
        else if (calState.view === 'day') renderDayPage();
        if (!MONTH_LAYER.hidden) renderMonthDay(openDayISO);
    });

    function bindDayList(container, map) {
        container.addEventListener('click', (e) => {
            if (e.target.closest('a')) return;
            const done = e.target.closest('[data-log-id]');
            if (done) {
                const it = (calState.doneItems || []).find((x) =>
                    x.source === 'manual' && String(x.id) === done.dataset.logId);
                if (it && window.HomeViews) window.HomeViews.openManual(it.log_date, it);
                return;
            }
            const card = e.target.closest('[data-day-key]');
            if (!card) return;
            const it = map.get(card.dataset.dayKey);
            if (it) openDayItem(it);
        });
        container.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            const card = e.target.closest('[data-day-key] .todo-card');
            if (!card) return;
            e.preventDefault();
            card.click();
        });
    }
    bindDayList($('hmc-day-list'), dayActionMap);
    bindDayList($('hmc-daypage'), dayPageActionMap);
    /* 今日已完成条目：点行开对应编辑弹窗（监查组卡原地展开） */
    view.bindDoneEvents($('hmc-day-list'));
    view.bindDoneEvents($('hmc-daypage'));

    $('hmc-day-tabs').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-day-tab]');
        if (!btn || btn.dataset.dayTab === dayTypeTab) return;
        dayTypeTab = btn.dataset.dayTab;
        renderMonthDay(openDayISO);
        $('hmc-day-list').scrollTop = 0;
    });
    $('hmc-daypage').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-day-tab]');
        if (!btn || btn.dataset.dayTab === dayTypeTab) return;
        dayTypeTab = btn.dataset.dayTab;
        renderDayPageList();
    });

    $('hmc-grid').addEventListener('click', (e) => {
        const addBtn = e.target.closest('.hmc-day-add');
        if (addBtn) {
            e.preventDefault();
            window.HomeViews.openManual(addBtn.dataset.addDate, null);
            return;
        }
        const cell = e.target.closest('.hmc-day[data-date]');
        if (cell) openMonthDay(cell.dataset.date);
    });
    $('hmc-day-close').addEventListener('click', closeMonthDay);
    if (DAY_SEARCH_INPUT) {
        DAY_SEARCH_INPUT.addEventListener('input', () => {
            daySearchQuery = DAY_SEARCH_INPUT.value.trim();
            if (!MONTH_LAYER.hidden && openDayISO) renderMonthDay(openDayISO);
        });
        DAY_SEARCH_INPUT.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            e.preventDefault();
            if (daySearchQuery) {
                resetDaySearch();
                renderMonthDay(openDayISO);
                return;
            }
            closeMonthDay();
        });
    }
    let monthMaskDown = false;
    MONTH_LAYER.addEventListener('pointerdown', (e) => { monthMaskDown = e.target === MONTH_LAYER; });
    MONTH_LAYER.addEventListener('pointerup', (e) => {
        if (monthMaskDown && e.target === MONTH_LAYER) closeMonthDay();
        monthMaskDown = false;
    });
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || MONTH_LAYER.hidden) return;
        if (daySearchQuery) {
            resetDaySearch();
            renderMonthDay(openDayISO);
            return;
        }
        closeMonthDay();
    });
    window.addEventListener('resize', () => {
        if (!MONTH_LAYER.hidden) placeHomeLayer(MONTH_LAYER);
    });
    window.addEventListener('resize', () => {
        if (calState.view === 'week' && calState.weekStart) renderWeekCal();
    });

    /* ============================================================
       项目卡：A 简称 ⋯ / 类型 + 方案编号，⋯ 内编辑/归档/删除
       ============================================================ */
    let projTab = 'active';

    function typeCls(t) {
        if (t === '药物') return 'hp-type--drug';
        if (t === '器械') return 'hp-type--device';
        return 'hp-type--other';
    }

    function projMenuHtml(archived) {
        if (archived) {
            return '<span class="hp-menu" hidden>' +
                '<button type="button" class="hp-mi" data-act="unarchive">恢复为进行中</button>' +
                '<button type="button" class="hp-mi hp-mi--danger" data-act="delete">删除项目</button>' +
                '</span>';
        }
        return '<span class="hp-menu" hidden>' +
            '<button type="button" class="hp-mi" data-act="edit">编辑项目</button>' +
            '<button type="button" class="hp-mi" data-act="archive">归档项目</button>' +
            '<button type="button" class="hp-mi hp-mi--danger" data-act="delete">删除项目</button>' +
            '</span>';
    }

    function projCardHtml(p, archived) {
        const letter = p.letter || p.seq_letter || '';
        const label = projectLabel(p);
        return '<a class="home-proj-card' + (archived ? ' is-archived' : '') + '"' +
            ' href="/project/' + p.id + '/subjects" data-id="' + p.id + '" data-tip="' + esc(label) + '">' +
            '<span class="seq-badge hp-letter" data-tip="字母序号 ' + esc(letter) + '">' + esc(letter) + '</span>' +
            '<span class="hp-main">' +
                '<span class="hp-name">' + esc(p.short_name) + '</span>' +
                '<span class="hp-meta">' +
                    '<span class="hp-type ' + typeCls(p.project_type) + '">' + esc(p.project_type || '其他') + '</span>' +
                    (p.scheme_code ? '<span class="hp-code">' + esc(p.scheme_code) + '</span>' : '') +
                    (archived && p.archive_type ? '<span class="hp-arch">' + esc(p.archive_type) + '</span>' : '') +
                '</span>' +
            '</span>' +
            '<button type="button" class="hp-more" title="更多操作">⋯</button>' +
            projMenuHtml(archived) +
            '</a>';
    }

    function renderProjects() {
        const active = DATA.projects || [];
        const archived = DATA.archived_projects || [];
        $('hm-active-count').textContent = active.length;
        $('hm-archived-count').textContent = archived.length;
        $('home-proj-tabs').querySelectorAll('[data-tab]').forEach((btn) => {
            btn.classList.toggle('is-on', btn.dataset.tab === projTab);
        });
        const list = projTab === 'archived' ? archived : active;
        $('home-proj-grid').innerHTML = list.map((p) => projCardHtml(p, projTab === 'archived')).join('');
        const empty = $('home-proj-empty');
        empty.hidden = list.length > 0;
        empty.querySelector('.empty-title').textContent =
            projTab === 'archived' ? '暂无归档项目' : '还没有项目';
        empty.querySelector('.empty-sub').textContent =
            projTab === 'archived'
                ? '归档的项目会出现在这里，可恢复为进行中或删除。'
                : '点击右上角「新建项目」创建第一个项目。';
    }

    $('home-proj-tabs').addEventListener('click', (e) => {
        const tab = e.target.closest('[data-tab]');
        if (!tab) return;
        projTab = tab.dataset.tab;
        closeMenus();
        renderProjects();
    });

    function closeMenus() {
        document.querySelectorAll('.hp-menu').forEach((m) => { m.hidden = true; });
        document.querySelectorAll('.hp-more.is-on').forEach((b) => b.classList.remove('is-on'));
    }

    $('home-proj-grid').addEventListener('click', (e) => {
        const more = e.target.closest('.hp-more');
        if (more) {
            e.preventDefault();
            e.stopPropagation();
            const card = more.closest('.home-proj-card');
            const menu = card.querySelector('.hp-menu');
            const willOpen = menu.hidden;
            closeMenus();
            if (willOpen) {
                menu.hidden = false;
                more.classList.add('is-on');
                menu.scrollIntoView({ block: 'nearest' });
            }
            return;
        }
        const actBtn = e.target.closest('[data-act]');
        if (actBtn) {
            e.preventDefault();
            e.stopPropagation();
            const card = actBtn.closest('.home-proj-card');
            const pid = Number(card.dataset.id);
            const pool = projTab === 'archived' ? (DATA.archived_projects || []) : (DATA.projects || []);
            const project = pool.find((p) => p.id === pid);
            closeMenus();
            if (project) handleProjectAction(actBtn.dataset.act, project);
            return;
        }
        if (e.target.closest('.hp-menu')) {
            e.preventDefault();
            e.stopPropagation();
        }
    });

    document.addEventListener('click', (e) => {
        if (e.target.closest('.hp-menu') || e.target.closest('.hp-more')) return;
        closeMenus();
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeMenus();
    });

    async function handleProjectAction(act, project) {
        if (act === 'edit') {
            openProjectModal(project);
            return;
        }
        if (act === 'archive') {
            openArchiveModal(project);
            return;
        }
        if (act === 'unarchive') {
            try {
                await api('POST', '/api/projects/' + project.id + '/unarchive');
                await loadAll();
            } catch (err) { alert(err.message); }
            return;
        }
        if (act === 'delete') {
            const ok = await confirmDeleteWithImpact({
                table: 'projects',
                ids: [project.id],
                title: '删除项目？',
                lead: '「' + projectLabel(project) + '」及其全部中心、受试者与记录将进入回收站，可随时恢复。',
                confirmText: '确认删除',
            });
            if (!ok) return;
            try {
                await api('DELETE', '/api/projects/' + project.id);
                await loadAll();
            } catch (err) { alert(err.message); }
        }
    }

    /* ============================================================
       工作日志：来源标签（日历格与单日弹窗共用）
       ============================================================ */
    const LOG_SOURCE_TAG = {
        enroll: '入组', fail: '筛败', followup: '随访', unscheduled: '计划外访视',
        ae: 'AE记录', pd: 'PD上报', endpoint: '终点随访',
        sae: 'SAE上报', device: '药械', drug: '药物', tracker: '追踪',
        monitoring: '监查', expense: '付款',
        manual: '自定义任务',
    };

    function logTagOf(it) {
        if (it.source === 'manual') return it.task_type || '自定义任务';
        if (it.type_label) return it.type_label;
        let tag = LOG_SOURCE_TAG[it.source];
        if (it.kind === 'device') {
            tag = it.sub === 'use' ? '器械•使用'
                : it.sub === 'back' ? '药械•回收'
                : (it.sub === 'pack' ? '空包•回收' : '药械•入库');
        }
        if (it.kind === 'drug') tag = it.sub === 'dispense' ? '药物•发药' : '药物•入库';
        return tag || '日志';
    }
    function logTagClsOf(it) {
        if (it.kind === 'device') return 'device';
        if (it.kind === 'drug') return 'drug';
        if (it.source === 'manual') return 'manual';
        return it.source || '';
    }
    function logTextOf(it) {
        if (it.source === 'manual') {
            const center = it.center_id ? (it.center_no || '') + '中心' : '全中心';
            return [center, it.task_name || '', it.remark || ''].filter(Boolean).join(' ');
        }
        return it.content || '';
    }
    function logHref(it) {
        const base = '/project/' + it.project_id;
        if (it.kind === 'enroll' || it.kind === 'fail' || it.kind === 'visit' ||
            it.kind === 'endpoint') {
            return base + '/subjects/' + it.subject_id;
        }
        if (it.kind === 'ae' || it.kind === 'pd' || it.kind === 'unscheduled') {
            const tab = it.kind === 'ae' ? 'ae' : (it.kind === 'pd' ? 'pd' : 'visits');
            return base + '/subjects/' + it.subject_id + '#' + tab;
        }
        if (it.kind === 'device') return base + '/centers/' + it.center_id + '/devices' + (it.link_query ? '?' + it.link_query : '');
        if (it.kind === 'drug') return base + '/centers/' + it.center_id + '/drugs' + (it.link_query ? '?' + it.link_query : '');
        if (it.kind === 'sae') {
            return it.subject_id
                ? base + '/subjects/' + it.subject_id + '?sae=' + it.sae_id + '#sae'
                : base + '/data/sae';
        }
        if (it.kind === 'monitor') return base + '/centers/' + it.center_id + '/monitoring';
        if (it.kind === 'expense') return base + '/centers/' + it.center_id + '/expenses';
        return '';
    }

    /* ============================================================
       汇总表：只读表格弹窗（首次打开加载 Univer）
       ============================================================ */
    const SUM_LAYER = $('ftOverlay');
    const SUM_CARD = $('home-sum-card');
    let sumScriptPromise = null;

    function placeHomeLayer(layer) {
        const host = document.querySelector('.project-shell');
        if (!host) return;
        const r = host.getBoundingClientRect();
        layer.style.top = r.top + 'px';
        layer.style.left = r.left + 'px';
        layer.style.width = r.width + 'px';
        layer.style.height = r.height + 'px';
    }

    function ensureUniver() {
        if (sumScriptPromise) return sumScriptPromise;
        sumScriptPromise = new Promise((resolve, reject) => {
            if (!document.getElementById('univer-shared-css')) {
                const link = document.createElement('link');
                link.id = 'univer-shared-css';
                link.rel = 'stylesheet';
                link.href = '/static/univer/followup-table.css';
                document.head.appendChild(link);
            }
            const script = document.createElement('script');
            script.type = 'module';
            script.src = '/static/univer/followup-table.js';
            script.onload = () => resolve();
            script.onerror = () => reject(new Error('表格组件加载失败'));
            document.head.appendChild(script);
        });
        return sumScriptPromise;
    }

    function sumMaxText() {
        $('ftMax').textContent = SUM_CARD.classList.contains('is-max') ? '还原 ⤢' : '放大 ⤢';
    }

    function closeSummary() {
        SUM_LAYER.hidden = true;
        SUM_CARD.classList.remove('is-max');
        sumMaxText();
        $('ftMsg').textContent = '';
        $('ftMsg').className = 'ps-msg';
    }

    async function openSummary() {
        placeHomeLayer(SUM_LAYER);
        SUM_CARD.classList.remove('is-max');
        sumMaxText();
        SUM_LAYER.hidden = false;
        try {
            await ensureUniver();
            $('ftCard').click();
        } catch (err) {
            const empty = $('ftEmpty');
            empty.hidden = false;
            empty.textContent = err.message;
        }
    }

    $('ftMax').addEventListener('click', () => {
        SUM_CARD.classList.toggle('is-max');
        sumMaxText();
        setTimeout(() => window.dispatchEvent(new Event('resize')), 80);
    });
    $('ftBack').addEventListener('click', closeSummary);
    (function bindSumMask() {
        let downOnMask = false;
        SUM_LAYER.addEventListener('pointerdown', (e) => { downOnMask = e.target === SUM_LAYER; });
        SUM_LAYER.addEventListener('pointerup', (e) => {
            if (downOnMask && e.target === SUM_LAYER) closeSummary();
            downOnMask = false;
        });
    })();
    window.addEventListener('resize', () => {
        if (!SUM_LAYER.hidden) placeHomeLayer(SUM_LAYER);
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !SUM_LAYER.hidden) closeSummary();
    });

    /* ============================================================
       加载
       ============================================================ */
    async function loadAll() {
        const data = await api('GET', '/api/home/overview');
        DATA = data;
        $('st-projects').textContent = data.stats.projects;
        $('st-centers').textContent = data.stats.centers;
        renderProjects();
        await reloadCal();
    }

    /* 同一轮保存的多个变更事件合并成一次加载，等待方共用同一次刷新 */
    let todoRefreshPromise = null;
    async function refreshAfterTodoChange() {
        if (!todoRefreshPromise) {
            todoRefreshPromise = new Promise((resolve) => {
                setTimeout(() => {
                    Promise.resolve(loadAll()).catch(() => {}).then(() => {
                        todoRefreshPromise = null;
                        resolve();
                    });
                }, 150);
            });
        }
        await todoRefreshPromise;
    }

    /* 任写接口的实体变更：待办相关域变化后重拉项目、日历与报表 */
    const HOME_TODO_DOMAINS = ['subject', 'visit', 'ae', 'sae', 'monitoring', 'expense', 'tracker', 'todo'];
    document.addEventListener('entity:changed', (e) => {
        const ds = (e.detail && e.detail.domains) || [];
        if (ds.some((d) => HOME_TODO_DOMAINS.indexOf(d) >= 0)) refreshAfterTodoChange();
    });

    /* ============================================================
       新建 / 编辑项目（弹窗）
       物资管理默认跟随项目类型；用户手动改过后保持手选值
       ============================================================ */
    const SUPPLY_DEFAULT = { '药物': 'drug', '器械': 'device', '其他': '' };
    const PROJECT_TYPE_OPTIONS = [
        { label: '[药] 药物', value: '药物' },
        { label: '[械] 器械', value: '器械' },
        { label: '[他] 其他', value: '其他' },
    ];

    function openProjectModal(project) {
        const editing = !!project;
        openModal(editing ? '编辑项目' : '新建项目', (body, ctx) => {
            ctx.saveBtn.textContent = editing ? '保存修改' : '创建项目';
            ctx.saveBtn.closest('.ov-modal').classList.add('pm-modal', 'ui-record-modal');
            /* 空闲字母由服务端分配：前端只按占用列表置灰，编辑时放开本项目自己的字母 */
            const letters = DATA.letters || {};
            const usedLetters = new Set(letters.used || []);
            if (editing) usedLetters.delete(project.letter || project.seq_letter || '');
            const nextFree = letters.next || 'A';
            let letterOpts = '';
            for (let i = 0; i < 26; i++) {
                const ch = String.fromCharCode(65 + i);
                letterOpts += '<option value="' + ch + '"' + (usedLetters.has(ch) ? ' disabled' : '') + '>' +
                    ch + (usedLetters.has(ch) ? '（已占用）' : '') + '</option>';
            }
            body.innerHTML =
                '<div class="ui-form ui-form--2">' +
                CraForm.field('项目简称 *', CraForm.text('short_name',
                    editing ? project.short_name : '', '例如：XX-III-肺癌'), 'full') +
                CraForm.field('字母序号',
                    '<select class="input input-sm" data-k="seq_letter" title="项目列表排序与标识，A–Z 不可重复">' +
                    letterOpts + '</select>') +
                CraForm.field('项目类型', CraForm.select('project_type', PROJECT_TYPE_OPTIONS,
                    editing ? project.project_type : '药物', false)) +
                CraForm.field('物资管理', CraForm.select('supply_mode', [
                    { value: 'drug', label: '药物管理' },
                    { value: 'device', label: '器械管理' },
                ], editing ? project.supply_mode : 'drug', false)) +
                CraForm.field('方案编号', CraForm.text('scheme_code',
                    editing ? project.scheme_code : '', '选填，全局唯一，例如：CTR-01')) +
                CraForm.field('方案版本', CraForm.text('protocol_version',
                    editing ? project.protocol_version : '', '例如：V1.0')) +
                CraForm.field('申办者', CraForm.text('sponsor',
                    editing ? project.sponsor : '', '例如：XX 制药有限公司')) +
                '</div>';

            const nameEl = body.querySelector('[data-k="short_name"]');
            const letterEl = body.querySelector('[data-k="seq_letter"]');
            const typeEl = body.querySelector('[data-k="project_type"]');
            const supplyEl = body.querySelector('[data-k="supply_mode"]');
            const schemeEl = body.querySelector('[data-k="scheme_code"]');
            const versionEl = body.querySelector('[data-k="protocol_version"]');
            const sponsorEl = body.querySelector('[data-k="sponsor"]');

            let supplyTouched = false;
            supplyEl.addEventListener('change', () => { supplyTouched = true; });
            typeEl.addEventListener('change', () => {
                if (!supplyTouched) supplyEl.value = SUPPLY_DEFAULT[typeEl.value] || 'drug';
            });

            if (editing) {
                nameEl.value = project.short_name || '';
                letterEl.value = project.letter || project.seq_letter || nextFree;
                typeEl.value = project.project_type || '药物';
                supplyEl.value = project.supply_mode || SUPPLY_DEFAULT[typeEl.value] || 'drug';
                schemeEl.value = project.scheme_code || '';
                versionEl.value = project.protocol_version || '';
                sponsorEl.value = project.sponsor || '';
                supplyTouched = true;
            } else {
                letterEl.value = nextFree;
                typeEl.value = '药物';
                supplyEl.value = 'drug';
                schemeEl.value = '';
            }
            nameEl.focus();

            return async () => {
                const payload = {
                    short_name: CraForm.value(body, 'short_name'),
                    project_type: typeEl.value,
                    supply_mode: supplyEl.value,
                    scheme_code: CraForm.value(body, 'scheme_code'),
                    protocol_version: CraForm.value(body, 'protocol_version'),
                    sponsor: CraForm.value(body, 'sponsor'),
                    seq_letter: letterEl.value,
                };
                if (!payload.short_name.trim()) {
                    ctx.setMsg('请填写项目简称', 'error');
                    nameEl.focus();
                    return;
                }
                ctx.disableSave(true);
                try {
                    if (editing) await api('PUT', '/api/projects/' + project.id, payload);
                    else await api('POST', '/api/projects', payload);
                    ctx.close();
                    await loadAll();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    $('btn-new-project').addEventListener('click', () => openProjectModal(null));

    function openArchiveModal(project) {
        openModal('归档项目 · ' + project.short_name, (body, ctx) => {
            ctx.saveBtn.textContent = '确认归档';
            body.innerHTML =
                '<div class="ar-note">归档后「' + esc(project.short_name) + '」将从待办、日历、工作日志与报表中隐藏；数据保留，可随时恢复。方案编号仍保持全局唯一。</div>' +
                '<div class="ar-types">' +
                '  <label class="ar-type"><input type="radio" name="ar-type" value="正常结题"><span>正常结题</span></label>' +
                '  <label class="ar-type"><input type="radio" name="ar-type" value="交接他人"><span>交接他人</span></label>' +
                '  <label class="ar-type"><input type="radio" name="ar-type" value="暂停搁置"><span>暂停搁置</span></label>' +
                '</div>';
            return async () => {
                const sel = body.querySelector('input[name="ar-type"]:checked');
                ctx.disableSave(true);
                try {
                    await api('POST', '/api/projects/' + project.id + '/archive', {
                        archive_type: sel ? sel.value : '',
                    });
                    ctx.close();
                    await loadAll();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        }, { backdropClose: true });
    }

    /* ============================================================
       回收站：居中弹窗，仅已删除项目（恢复 / 永久删除）
       ============================================================ */
    const recycleMask = $('sheet-home-recycle');
    const recycleList = $('home-recycle-list');
    const recycleEmpty = $('home-recycle-empty');

    async function loadRecycle() {
        const projects = await api('GET', '/api/projects?deleted=1');
        recycleList.innerHTML = '';
        recycleEmpty.hidden = projects.length > 0;
        projects.forEach((p) => {
            const row = document.createElement('div');
            row.className = 'card recycle-row';
            row.innerHTML =
                '<div class="recycle-info">' +
                '  <div class="recycle-name">' + esc(p.type_tag || '') + ' ' + esc(p.scheme_code || p.short_name) + '</div>' +
                '  <div class="recycle-meta">' + esc(p.project_type) + ' · 删除于 ' + esc(p.deleted_at || '') + '</div>' +
                '</div>' +
                '<div class="recycle-actions">' +
                '  <button class="btn btn-ghost" data-act="restore">恢复</button>' +
                '  <button class="btn btn-danger" data-act="purge">永久删除</button>' +
                '</div>';

            row.querySelector('[data-act="restore"]').addEventListener('click', async () => {
                try {
                    await api('POST', '/api/projects/' + p.id + '/restore');
                    await loadAll();
                    await loadRecycle();
                } catch (err) {
                    alert(err.message);
                }
            });

            row.querySelector('[data-act="purge"]').addEventListener('click', async () => {
                const ok = await confirmDeleteWithImpact({
                    table: 'projects',
                    ids: [p.id],
                    mode: 'purge',
                    title: '永久删除项目？',
                    lead: '项目「' + (p.scheme_code || p.short_name || '') + '」及其全部数据将被永久删除，不可恢复。',
                    confirmText: '永久删除',
                });
                if (!ok) return;
                try {
                    await api('DELETE', '/api/projects/' + p.id + '?purge=1');
                    await loadAll();
                    await loadRecycle();
                } catch (err) {
                    alert(err.message);
                }
            });

            recycleList.appendChild(row);
        });
    }

    function setRecycleOpen(open) {
        recycleMask.hidden = !open;
        if (open) loadRecycle().catch((err) => alert(err.message));
    }

    $('btn-recycle').addEventListener('click', () => {
        setSettingsDrawer(false);
        setRecycleOpen(true);
    });
    $('home-recycle-close').addEventListener('click', () => setRecycleOpen(false));
    recycleMask.addEventListener('click', (e) => {
        if (e.target === recycleMask) setRecycleOpen(false);
    });

    /* ============================================================
       设置：右侧抽屉（界面偏好 + 邮箱配置）
       ============================================================ */
    const settingsDrawer = $('settings-drawer');
    const btnSettings = $('btn-settings');
    const mailMsg = $('mail-msg');

    function setSettingsDrawer(open) {
        document.body.classList.toggle('drawer-open', open);
        btnSettings.classList.toggle('active', open);
        settingsDrawer.setAttribute('aria-hidden', open ? 'false' : 'true');
    }

    btnSettings.addEventListener('click', () => {
        setRecycleOpen(false);
        setSettingsDrawer(!document.body.classList.contains('drawer-open'));
    });
    $('settings-close').addEventListener('click', () => setSettingsDrawer(false));

    /* ---------- 界面设置（localStorage，即时生效） ---------- */
    const PREF_KEY = 'cra_ui_prefs';
    function getPrefs() {
        try { return JSON.parse(localStorage.getItem(PREF_KEY) || '{}'); }
        catch (e) { return {}; }
    }
    function savePrefs(prefs) {
        localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
    }
    function bindSegmented(containerId, attr, prefName, fallback) {
        const box = $(containerId);
        const buttons = box.querySelectorAll('button');
        const current = getPrefs()[prefName] || fallback;
        buttons.forEach((btn) => {
            if (btn.dataset.value === current) btn.classList.add('active');
            btn.addEventListener('click', () => {
                buttons.forEach((b) => b.classList.remove('active'));
                btn.classList.add('active');
                document.documentElement.setAttribute(attr, btn.dataset.value);
                const prefs = getPrefs();
                prefs[prefName] = btn.dataset.value;
                savePrefs(prefs);
            });
        });
    }
    bindSegmented('seg-fs', 'data-fs', 'fs', 'normal');
    bindSegmented('seg-bg', 'data-bg', 'bg', 'default');

    /* ---------- 邮箱配置 / 收件箱配置（存 DB，全部项目共用） ---------- */
    const mailFields = {
        sender: $('s-sender'),
        smtp_host: $('s-smtp-host'),
        smtp_port: $('s-smtp-port'),
        smtp_enc: $('s-smtp-enc'),
        smtp_user: $('s-smtp-user'),
        smtp_pass: $('s-smtp-pass'),
        recipients: $('s-rcpt'),
    };
    const refreshRecipientHeight = bindAutoGrow(mailFields.recipients);
    let mailLoaded = false;
    async function loadMailConfig() {
        const cfg = await api('GET', '/api/settings');
        Object.keys(mailFields).forEach((k) => { mailFields[k].value = cfg[k] || ''; });
        if (!mailFields.smtp_enc.value) mailFields.smtp_enc.value = 'ssl';
        refreshRecipientHeight();
        mailLoaded = true;
    }

    btnSettings.addEventListener('click', () => {
        if (!mailLoaded) loadMailConfig().catch((err) => setMsg(mailMsg, err.message, 'error'));
    });

    $('btn-save-mail').addEventListener('click', async () => {
        const btn = $('btn-save-mail');
        btn.disabled = true;
        try {
            const payload = {};
            Object.keys(mailFields).forEach((k) => { payload[k] = mailFields[k].value; });
            await api('POST', '/api/settings', payload);
            setMsg(mailMsg, '配置已保存', 'success');
        } catch (err) {
            setMsg(mailMsg, err.message, 'error');
        } finally {
            btn.disabled = false;
        }
    });

    /* ---------- 数据备份：全量导出 / 导入（导入一律新增项目） ---------- */
    const exportMask = $('sheet-backup-export');
    const importMask = $('sheet-backup-import');
    const exportList = $('backup-export-list');

    function exportChecks() {
        return Array.from(exportList.querySelectorAll('input[type="checkbox"]'));
    }
    function syncExportCount() {
        const total = exportChecks().length;
        const checked = exportChecks().filter((cb) => cb.checked).length;
        $('backup-export-count').textContent = '已选 ' + checked + ' / ' + total + ' 个项目';
        $('backup-export-all').checked = total > 0 && checked === total;
    }
    async function loadBackupOptions() {
        const data = await api('GET', '/api/backup/export-options');
        exportList.innerHTML = '';
        data.items.forEach((it) => {
            const label = document.createElement('label');
            label.className = 'backup-check backup-project-item';
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.checked = true;
            cb.value = it.id;
            cb.addEventListener('change', syncExportCount);
            const text = document.createElement('span');
            text.textContent = (it.sort_letter || '—') + ' · ' + it.short_name +
                (it.scheme_code ? '（' + it.scheme_code + '）' : '') +
                '　' + it.center_count + ' 中心 / ' + it.subject_count + ' 受试者' +
                (it.archived ? '　已归档' : '');
            label.append(cb, text);
            exportList.appendChild(label);
        });
        syncExportCount();
    }

    $('btn-backup-export').addEventListener('click', async () => {
        setSettingsDrawer(false);
        $('backup-export-pass').value = '';
        setMsg($('backup-export-msg'), '');
        exportMask.hidden = false;
        try {
            await loadBackupOptions();
        } catch (err) {
            setMsg($('backup-export-msg'), err.message, 'error');
        }
    });
    $('btn-backup-import').addEventListener('click', () => {
        setSettingsDrawer(false);
        $('backup-import-file').value = '';
        $('backup-import-pass').value = '';
        $('backup-import-result').hidden = true;
        $('backup-import-result').innerHTML = '';
        setMsg($('backup-import-msg'), '');
        importMask.hidden = false;
    });
    $('backup-export-close').addEventListener('click', () => { exportMask.hidden = true; });
    $('backup-import-close').addEventListener('click', () => { importMask.hidden = true; });
    exportMask.addEventListener('click', (e) => { if (e.target === exportMask) exportMask.hidden = true; });
    importMask.addEventListener('click', (e) => { if (e.target === importMask) importMask.hidden = true; });
    $('backup-export-all').addEventListener('change', (e) => {
        exportChecks().forEach((cb) => { cb.checked = e.target.checked; });
        syncExportCount();
    });

    $('btn-do-export').addEventListener('click', async () => {
        const password = $('backup-export-pass').value;
        if (password.length < 6) {
            setMsg($('backup-export-msg'), '备份密码至少 6 位', 'error');
            return;
        }
        const ids = exportChecks().filter((cb) => cb.checked).map((cb) => Number(cb.value));
        if (!ids.length) {
            setMsg($('backup-export-msg'), '请选择要导出的项目', 'error');
            return;
        }
        const btn = $('btn-do-export');
        btn.disabled = true;
        setMsg($('backup-export-msg'), '正在导出…');
        try {
            const res = await fetch('/api/backup/export', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ project_ids: ids, password: password }),
            });
            if (!res.ok) {
                const data = await res.json().catch(() => null);
                throw new Error((data && data.msg) || '导出失败（' + res.status + '）');
            }
            const blob = await res.blob();
            let fname = 'CRA工作台备份.crabak';
            const m = (res.headers.get('Content-Disposition') || '').match(/filename\*=UTF-8''([^;]+)/);
            if (m) fname = decodeURIComponent(m[1]);
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = fname;
            a.click();
            URL.revokeObjectURL(url);
            setMsg($('backup-export-msg'), '备份文件已下载，请妥善保管', 'success');
        } catch (err) {
            setMsg($('backup-export-msg'), err.message, 'error');
        } finally {
            btn.disabled = false;
        }
    });

    $('btn-do-import').addEventListener('click', async () => {
        const file = $('backup-import-file').files[0];
        const password = $('backup-import-pass').value;
        if (!file) {
            setMsg($('backup-import-msg'), '请选择备份文件（.crabak）', 'error');
            return;
        }
        if (password.length < 6) {
            setMsg($('backup-import-msg'), '备份密码至少 6 位', 'error');
            return;
        }
        const btn = $('btn-do-import');
        btn.disabled = true;
        setMsg($('backup-import-msg'), '正在导入…');
        try {
            const fd = new FormData();
            fd.append('file', file);
            fd.append('password', password);
            const res = await fetch('/api/backup/import', { method: 'POST', body: fd });
            const data = await res.json().catch(() => null);
            if (!res.ok || !data || !data.ok) {
                throw new Error((data && data.msg) || '导入失败（' + res.status + '）');
            }
            const box = $('backup-import-result');
            box.innerHTML = '';
            const okLine = document.createElement('div');
            okLine.className = 'backup-result-ok';
            okLine.textContent = '成功导入 ' + data.imported.length + ' 个项目：' +
                data.imported.map((i) => i.letter + ' · ' + i.name + (i.archived ? '（已归档）' : '')).join('、');
            box.appendChild(okLine);
            (data.warnings || []).forEach((w) => {
                const div = document.createElement('div');
                div.className = 'backup-result-warn';
                div.textContent = w;
                box.appendChild(div);
            });
            box.hidden = false;
            setMsg($('backup-import-msg'), '导入完成', 'success');
            $('backup-import-file').value = '';
            $('backup-import-pass').value = '';
            await loadAll();
        } catch (err) {
            setMsg($('backup-import-msg'), err.message, 'error');
        } finally {
            btn.disabled = false;
        }
    });

    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if (!exportMask.hidden) exportMask.hidden = true;
        if (!importMask.hidden) importMask.hidden = true;
    });

    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if (!recycleMask.hidden) {
            setRecycleOpen(false);
            return;
        }
        if (document.body.classList.contains('drawer-open')) setSettingsDrawer(false);
    });

    loadAll().catch((err) => console.error(err));
})();
