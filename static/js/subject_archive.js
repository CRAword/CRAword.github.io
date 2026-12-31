/* 受试者档案（项目层 / 中心层共用）：一行一人，点行进档案。
   列表只读投影——窗期、进度与 AE·SAE 计数由服务端统一派生，录入在受试者档案详情。
   进度格一规则一格，格色区分未入窗 / 窗内待随访 / 超窗未随访 / 已随访 / 未完成；
   格尾状态点：在组 / 完成试验 / 已终止随访 / 随访已结束。
   中心上下文（data-center）：锁定本中心，收掉中心列 / 中心筛选 / 项目级管理入口。 */
(function () {
    const page = document.querySelector('.ar-page');
    if (!page) return;
    const PROJECT_ID = Number(page.dataset.project);
    const CENTER_ID = page.dataset.center ? Number(page.dataset.center) : null;
    const COMPACT = page.classList.contains('ar-page--compact');
    const listEl = document.getElementById('ar-list');
    const emptyEl = document.getElementById('ar-empty');
    const countsEl = document.getElementById('ar-counts');
    const addBtn = document.getElementById('ar-add');
    const rnSearchEl = document.getElementById('ar-search-rn');
    const snSearchEl = document.getElementById('ar-search-sn');
    const centerFilterEl = document.getElementById('ar-filter-center');
    const groupFilterEl = document.getElementById('ar-filter-group');
    const clearBtn = document.getElementById('ar-clear');

    let groups = [];
    let allSubjects = [];
    let subjects = [];
    let centers = [];
    let winMap = {};    // subject_id -> {anchor, rules: [服务端窗期投影]}
    let statsMap = {};  // subject_id -> 统一统计（进度 / AE·SAE / 生命周期）
    let pdCounts = {};  // subject_id -> 条数：方案偏离记录投影
    let kwRn = '', kwSn = '', selCenter = '', selGroup = '';

    function centerOf(id) {
        return centers.find((c) => c.id === Number(id)) || null;
    }

    /* 生命周期由后端派生：终止状态与出组完成都只读 lifecycle */
    function isStopped(s) {
        return !!(s.lifecycle ? s.lifecycle.stopped : s.stopped_at);
    }
    function exitCompleted(s) {
        return !!(s.lifecycle && s.lifecycle.exit_completed);
    }

    /* ---------- 状态机 ---------- */
    function winRulesOf(s) {
        return (winMap[s.id] || {}).rules || [];
    }

    function computeStatus(s) {
        const rules = winRulesOf(s);
        /* 1. 已终止随访：终止状态由后端生命周期派生，优先于随访进度 */
        if (isStopped(s)) return 'stopped';
        /* 2. 出组完成：最后一条规则已随访，由后端标记 */
        if (exitCompleted(s)) return 'done';
        if (!rules.length) return 'none';
        /* 3. 全部窗期已登记但未全部完成（存在失访/死亡/退出/脱落等） */
        if (rules.every((r) => (r.status || '未随访') !== '未随访')) return 'eof';
        return 'run';
    }

    function statusInfo(s) {
        const kind = computeStatus(s);
        return {
            kind,
            label: {
                run: '在组', done: '完成试验',
                stopped: '已终止随访', eof: '随访已结束',
            }[kind] || '',
        };
    }

    /* 状态点：只留颜色，悬停给文字（在组 / 完成试验 / 已终止随访 / 随访已结束） */
    function statusDot(s) {
        const info = statusInfo(s);
        if (info.kind === 'none') return '';
        return '<i class="ar-state ar-state--' + info.kind + '" data-tip="' + esc(info.label) + '"></i>';
    }

    /* 紧凑进度（中心概览）：7/12 + 窗期状态点。
       点色：红=有窗期超窗、橙=窗内待随访、绿=未到窗、蓝=完成试验、灰=终止/随访已结束 */
    function compactDotState(s) {
        const rules = winRulesOf(s);
        if (!rules.length) return null;
        if (isStopped(s)) return { cls: 'idle', label: '已终止随访' };
        if (exitCompleted(s)) return { cls: 'done', label: '完成试验' };
        if (rules.every((r) => (r.status || '未随访') !== '未随访')) return { cls: 'idle', label: '随访已结束' };
        if (!(winMap[s.id] || {}).anchor) return { cls: 'idle', label: '在组 · 待填基线日期' };
        let missed = 0, due = 0, wait = 0;
        rules.forEach((r) => {
            if ((r.status || '未随访') !== '未随访') return;
            const t = r.today || {};
            if (t.state === 'overdue') missed += 1;
            else if (t.state === 'pending') wait += 1;
            else due += 1;
        });
        if (missed) return { cls: 'miss', label: '在组 · 超窗 ' + missed + ' 个窗期' };
        if (due) return { cls: 'due', label: '在组 · 窗内待随访 ' + due + ' 个窗期' };
        return { cls: 'wait', label: '在组 · 未到窗' + (wait ? ' ' + wait + ' 个窗期' : '') };
    }

    function nextVisitRule(s, rules) {
        const w = winMap[s.id] || {};
        if (isStopped(s) || !w.anchor) return null;
        return rules.find((r) =>
            (r.status || '未随访') === '未随访' && r.today && r.today.state !== 'overdue') || null;
    }

    function compactProgress(s) {
        const rules = winRulesOf(s);
        if (!rules.length) return '<span class="cd-empty">—</span>';
        const stats = statsMap[s.id] || {};
        const done = stats.visit_done || 0;
        const total = stats.visit_total || rules.length;
        const dotInfo = compactDotState(s);
        const nextRule = nextVisitRule(s, rules);
        const tip = [dotInfo && dotInfo.label, nextRule ? '下次随访 ' + nextRule.target : '']
            .filter(Boolean).join(' · ');
        const dot = dotInfo ? '<i class="ar-dot ar-dot--' + dotInfo.cls + '"></i>' : '';
        return '<span class="ar-visit-c"' + (tip ? ' data-tip="' + esc(tip) + '"' : '') + '>' +
            '<span class="ar-vnum">' + done + '/' + total + '</span>' + dot + '</span>';
    }

    /* 访视进度：一条规则一格。格色区分未入窗 / 窗内待随访 / 超窗未随访 / 已随访 / 未完成；
       下一个可随访格加描边。悬停按状态给一行：未入窗给入窗日与倒数，窗内/超窗给天数，
       已随访给实访日；窗期细节进档案看。 */
    function progressHtml(s) {
        if (COMPACT) return compactProgress(s);
        const rules = winRulesOf(s);
        if (!rules.length) return '<span class="cd-empty">—</span>';
        const stats = statsMap[s.id] || {};
        const done = stats.visit_done || 0;
        const total = stats.visit_total || rules.length;
        const nextRule = nextVisitRule(s, rules);

        const bars = rules.map((r) => {
            const st = r.status || '未随访';
            let cls = 'wait';
            let tip = st;
            if (st === '已随访') {
                cls = 'on';
                tip = '已随访' + (r.actual_date ? ' · 实访 ' + r.actual_date : '');
            } else if (isStopped(s)) {
                cls = 'idle';
                tip = '已终止随访';
            } else if (st !== '未随访') {
                cls = 'dead';
                tip = st;
            } else if (!r.entry) {
                cls = 'idle';
                tip = '未随访';
            } else {
                const t = r.today || {};
                if (t.state === 'pending') {
                    cls = 'wait';
                    tip = '未入窗 · ' + r.entry + ' 入窗（距入窗 ' + t.days_to_entry + ' 天）';
                } else if (t.state === 'overdue') {
                    cls = 'miss';
                    tip = '未随访 · ' + t.label;
                } else {
                    cls = 'due';
                    tip = '未随访 · ' + (t.days_left === 0 ? '今天出窗' : '距出窗 ' + t.days_left + ' 天');
                }
            }
            if (nextRule && r.rule_id === nextRule.rule_id) cls += ' next';
            const tone = cls.indexOf('miss') === 0 ? ' data-tip-tone="danger"' :
                cls.indexOf('due') === 0 ? ' data-tip-tone="warn"' : '';
            return '<i class="' + cls + '" data-tip="' + esc(tip) + '"' + tone + '></i>';
        }).join('');

        const nextText = nextRule ? '下次 ' + nextRule.target.slice(5) : '';
        return '<span class="ar-visit">' +
            '<span class="ar-visit-line">' +
            '<span class="ar-vbar">' + bars + '</span>' +
            '<span class="ar-vnum">' + done + '/' + total + '</span>' +
            statusDot(s) +
            '</span>' +
            (nextText ? '<span class="ar-nextline">' + esc(nextText) + '</span>' : '') +
            '</span>';
    }

    /* AE 计数：一个 AE 版本链算一条；无记录留白 */
    function aeCell(s) {
        const n = (statsMap[s.id] || {}).ae_count || 0;
        return n ? String(n) : '<span class="cd-empty">—</span>';
    }

    /* PD 投影：未删除的方案偏离记录数；无记录留白 */
    function pdCell(s) {
        const n = pdCounts[s.id] || 0;
        return n ? String(n) : '<span class="cd-empty">—</span>';
    }

    /* SAE 计数：次数 = SAE 事件（首条），份数 = 全部报告（首次 + 后续）；无记录留白 */
    function saeCell(s) {
        const c = statsMap[s.id] || {};
        if (!c.sae_events) return '<td class="ar-sae"><span class="cd-empty">—</span></td>';
        return '<td class="ar-sae">' + c.sae_events + ' 次 / ' + c.sae_reports + ' 份报告</td>';
    }

    /* ---------- 列表 ---------- */
    /* 中心上下文进「受试者档案详情（中心入口）」，面包屑带回本中心；项目层走项目档案详情 */
    function subjectHref(s) {
        return CENTER_ID
            ? '/project/' + PROJECT_ID + '/centers/' + CENTER_ID + '/subjects/' + s.id
            : '/project/' + PROJECT_ID + '/subjects/' + s.id;
    }

    function rowHtml(s) {
        const c = centerOf(s.center_id);
        const srn = (s.screening_no ? esc(s.screening_no) : '<span class="cd-empty">—</span>') +
            ' / ' + (s.random_no ? esc(s.random_no) : '（未编号）');
        const date = (v) => v ? esc(v) : '<span class="cd-empty">—</span>';
        const href = subjectHref(s);
        const centerTd = CENTER_ID ? '' :
            '<td class="ar-center">' + (c ? esc(c.center_no) : '<span class="cd-empty">—</span>') + '</td>';
        return centerTd +
            '<td class="ar-subj"><a class="ar-subj-no" href="' + href + '">' + srn + '</a></td>' +
            '<td>' + (s.name ? esc(s.name) : '<span class="cd-empty">—</span>') + '</td>' +
            '<td>' + (s.group_name ? esc(s.group_name) : '<span class="cd-empty">—</span>') + '</td>' +
            '<td class="ar-date">' + date(s.consent_date) + '</td>' +
            '<td class="ar-date">' + date(s.enrollment_date) + '</td>' +
            '<td class="ar-date">' + date(s.baseline_date) + '</td>' +
            '<td>' + progressHtml(s) + '</td>' +
            '<td class="ar-ae">' + aeCell(s) + '</td>' +
            saeCell(s) +
            '<td class="ar-pd">' + pdCell(s) + '</td>';
    }

    function render() {
        const rnKey = kwRn.trim().toUpperCase().replace(/ /g, '').replace(/\u3000/g, '');
        const sn = kwSn.trim();
        const shown = subjects.filter((s) => {
            if (rnKey) {
                const k = (s.random_no || '').trim().toUpperCase().replace(/ /g, '').replace(/\u3000/g, '');
                if (k !== rnKey) return false;
            }
            if (sn && (s.screening_no || '').trim() !== sn) return false;
            if (selCenter && String(s.center_id) !== String(selCenter)) return false;
            if (selGroup && (s.group_name || '') !== selGroup) return false;
            return true;
        });
        listEl.innerHTML = '';
        shown.forEach((s) => {
            const tr = document.createElement('tr');
            tr.className = 'cd-row ar-row';
            tr.dataset.href = subjectHref(s);
            tr.innerHTML = rowHtml(s);
            tr.addEventListener('click', (e) => {
                if (e.target.closest('a')) return;   // 编号链接自己走，避免重复跳转
                location.href = tr.dataset.href;
            });
            listEl.appendChild(tr);
        });
        emptyEl.hidden = subjects.length > 0;
        if (clearBtn) clearBtn.hidden = subjects.length === 0;
    }

    /* 档案计数：中心上下文只报本中心的筛选/筛败（入组见页头中心摘要）；
       筛败点击打开居中管理弹窗（项目层 / 中心层一致） */
    function renderCounts() {
        const scoped = CENTER_ID
            ? allSubjects.filter((s) => Number(s.center_id) === CENTER_ID)
            : allSubjects;
        const failed = scoped.filter((s) => s.status === '筛败').length;
        if (CENTER_ID) {
            countsEl.innerHTML = '筛选 <b>' + scoped.length + '</b> 例 · ' +
                '<button type="button" class="ar-counts-link" id="ar-counts-sf">' +
                '筛败 <b>' + failed + '</b> 例</button>';
            return;
        }
        const enrolled = scoped.filter((s) => s.status === '入组').length;
        countsEl.innerHTML = '筛选 <b>' + scoped.length + '</b> 例 · 入组 <b>' +
            enrolled + '</b> 例 · <button type="button" class="ar-counts-link" id="ar-counts-sf">' +
            '筛败 <b>' + failed + '</b> 例</button>';
    }

    async function load() {
        const scope = CENTER_ID ? '?center_id=' + CENTER_ID : '';
        const [r1, r2, r3, r4, r5, r6] = await Promise.all([
            api('GET', '/api/projects/' + PROJECT_ID + '/rulesets'),
            api('GET', '/api/projects/' + PROJECT_ID + '/subjects' + scope),
            api('GET', '/api/projects/' + PROJECT_ID + '/centers' + (CENTER_ID ? '?archived=all' : '')),
            api('GET', '/api/projects/' + PROJECT_ID + '/visit-windows' + scope),
            api('GET', '/api/projects/' + PROJECT_ID + '/subject-stats' + scope),
            api('GET', '/api/projects/' + PROJECT_ID + '/subject-pd-counts'),
        ]);
        groups = r1.groups || [];
        centers = r3.centers || [];
        winMap = r4.subjects || {};
        statsMap = r5.subjects || {};
        pdCounts = r6.counts || {};
        allSubjects = r2.subjects || [];
        renderCounts();
        const cno = (s) => {
            const c = centerOf(s.center_id);
            return c ? c.center_no : '';
        };
        subjects = allSubjects.filter((s) =>
            s.status === '入组' && (!CENTER_ID || Number(s.center_id) === CENTER_ID)
        ).sort((a, b) =>
            (CENTER_ID ? 0 : naturalCompare(cno(a), cno(b))) ||
            naturalCompare(a.screening_no || '', b.screening_no || '') ||
            a.id - b.id);

        /* 中心下拉：项目全部中心（中心上下文没有这个下拉）；组别下拉：项目组别 */
        if (centerFilterEl) {
            const curC = selCenter;
            centerFilterEl.innerHTML = '<option value="">全部中心</option>' + centers
                .map((c) => '<option value="' + c.id + '">' + esc(c.center_no) + ' · ' + esc(c.center_name) + '</option>')
                .join('');
            if (curC && [...centerFilterEl.options].some((o) => String(o.value) === String(curC))) centerFilterEl.value = curC;
            else selCenter = '';
        } else {
            selCenter = '';
        }
        const curG = selGroup;
        groupFilterEl.innerHTML = '<option value="">全部组别</option>' + groups
            .map((g) => '<option value="' + esc(g.name) + '">' + esc(g.name) + '</option>')
            .join('');
        if (curG && [...groupFilterEl.options].some((o) => o.value === curG)) groupFilterEl.value = curG;
        else selGroup = '';
        render();
    }

    /* ---------- 新增受试者（入组档案；筛败记录在中心「筛选失败」录入） ---------- */
    function openAddModal() {
        const addMenu = document.getElementById('ar-add-menu');
        if (addMenu) addMenu.hidden = true;
        if (!centers.length) { alert('请先在「中心」页面添加中心，再录入受试者'); return; }
        if (!groups.length) { alert('请先在「项目配置 → 随访规则」添加组别，再录入受试者'); return; }
        openModal('新增受试者', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            const centerOptions = centers.map((c) => ({
                value: c.id,
                label: c.center_no + ' · ' + c.center_name,
            }));
            body.innerHTML = '<div class="ui-form ui-form--2">' +
                CraForm.field('中心', CraForm.select('center_id', centerOptions,
                    CENTER_ID || '', '请选择')) +
                CraForm.field('筛选号', CraForm.text('screening_no', '', '如 S-001')) +
                CraForm.field('姓名', CraForm.text('name', '', '可留空')) +
                CraForm.field('知情日期', CraForm.date('consent_date', '')) +
                CraForm.field('随机号', CraForm.text('random_no', '', '如 12')) +
                CraForm.field('随机（入组）日期', CraForm.date('enrollment_date', '')) +
                CraForm.field('基线日期 *', CraForm.date('baseline_date', '')) +
                CraForm.field('组别 *', CraForm.select('group_name',
                    groups.map((g) => g.name), '', '请选择')) +
                '</div>';
            const q = (key) => body.querySelector('[data-k="' + key + '"]');
            /* 中心上下文：中心预填并锁定（disabled 下拉的值仍会随表单提交） */
            if (CENTER_ID) q('center_id').disabled = true;
            q('baseline_date').title = '随访窗口按基线日期计算；默认同随机（入组）日期，可修改';
            q('screening_no').focus();
            /* 基线日期默认跟随随机（入组）日期；手动改过则保持手填值，清空后恢复跟随 */
            const rdateEl = q('enrollment_date');
            const bdateEl = q('baseline_date');
            let baseTouched = false;
            rdateEl.addEventListener('input', () => {
                if (!baseTouched) bdateEl.value = rdateEl.value;
            });
            bdateEl.addEventListener('input', () => { baseTouched = !!bdateEl.value; });
            return async () => {
                const payload = {
                    center_id: CraForm.value(body, 'center_id'),
                    screening_no: CraForm.value(body, 'screening_no'),
                    name: CraForm.value(body, 'name'),
                    consent_date: CraForm.value(body, 'consent_date'),
                    status: '入组',
                    random_no: CraForm.value(body, 'random_no'),
                    enrollment_date: CraForm.value(body, 'enrollment_date'),
                    baseline_date: CraForm.value(body, 'baseline_date'),
                    group_name: CraForm.value(body, 'group_name'),
                };
                if (!payload.group_name) { ctx.setMsg('请选择组别', 'error'); q('group_name').focus(); return; }
                if (!payload.baseline_date) { ctx.setMsg('请填写基线日期', 'error'); bdateEl.focus(); return; }
                ctx.disableSave(true);
                try {
                    await api('POST', '/api/projects/' + PROJECT_ID + '/subjects', payload);
                    ctx.close();
                    await load();
                    document.dispatchEvent(new CustomEvent('quick:saved', { detail: { module: 'subjects' } }));
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    if (addBtn) addBtn.addEventListener('click', openAddModal);
    rnSearchEl.addEventListener('input', () => { kwRn = rnSearchEl.value; render(); });
    snSearchEl.addEventListener('input', () => { kwSn = snSearchEl.value; render(); });
    if (centerFilterEl) centerFilterEl.addEventListener('change', () => { selCenter = centerFilterEl.value; render(); });
    groupFilterEl.addEventListener('change', () => { selGroup = groupFilterEl.value; render(); });

    /* ---------- 页头管理弹窗：筛败 / 年审 / 设备 / 追踪（内容懒加载） ---------- */
    function openMgmt(key) {
        const mask = document.getElementById('mgmt-' + key + '-mask');
        if (!mask) return;
        mask.hidden = false;
        document.dispatchEvent(new CustomEvent('mgmt:open', { detail: { key: key } }));
    }
    countsEl.addEventListener('click', (e) => {
        if (e.target.closest('.ar-counts-link')) openMgmt('screen_fail');
    });

    /* ---------- 新增受试者 ▾：快捷录入（项目层 / 中心概览入口） ---------- */
    const quickAddBtn = document.getElementById('ar-quick-add');
    const addMenu = document.getElementById('ar-add-menu');
    if (quickAddBtn && addMenu) {
        const quick = createQuickForms({
            projectId: PROJECT_ID,
            centerId: CENTER_ID,
            onSaved: (module) => {
                document.dispatchEvent(new CustomEvent('data:imported'));
                document.dispatchEvent(new CustomEvent('quick:saved', { detail: { module } }));
                /* 对应管理弹窗开着时同步刷新列表（年审/仪器/追踪已合并到追踪与预警） */
                const mgmtKey = (module === 'ethics' || module === 'equipment' || module === 'custom')
                    ? 'tracking' : module;
                const mask = document.getElementById('mgmt-' + mgmtKey + '-mask');
                if (mask && !mask.hidden) {
                    document.dispatchEvent(new CustomEvent('mgmt:open', { detail: { key: mgmtKey } }));
                }
            },
        });
        quickAddBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            addMenu.hidden = !addMenu.hidden;
        });
        addMenu.addEventListener('click', (e) => {
            const item = e.target.closest('.ar-add-item');
            if (!item) return;
            addMenu.hidden = true;
            quick.open(item.dataset.module);
        });
        document.addEventListener('click', (e) => {
            if (!e.target.closest('.ar-add-wrap')) addMenu.hidden = true;
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') addMenu.hidden = true;
        });
    }

    /* 数据导入 / 筛败管理 / 实体变更后刷新列表与计数；同一轮合并为一次 */
    const ARCHIVE_DOMAINS = ['subject', 'visit', 'ae', 'sae', 'ruleset', 'center'];
    let reloadTimer = 0;
    function scheduleReload() {
        if (reloadTimer) return;
        reloadTimer = setTimeout(() => {
            reloadTimer = 0;
            load().catch((err) => alert(err.message));
        }, 150);
    }
    document.addEventListener('data:imported', scheduleReload);
    document.addEventListener('entity:changed', (e) => {
        const ds = (e.detail && e.detail.domains) || [];
        if (ds.some((d) => ARCHIVE_DOMAINS.indexOf(d) >= 0)) scheduleReload();
    });

    if (clearBtn) clearBtn.addEventListener('click', async () => {
        const ok = await confirmDelete({
            title: '清空入组受试者？',
            message: '全部入组受试者（含随访记录）将进入回收站；归档中心、筛选失败记录与有药械台账记录的受试者保留。',
            confirmText: '确认清空',
        });
        if (!ok) return;
        try {
            const data = await api('POST', '/api/projects/' + PROJECT_ID + '/subjects/clear-all');
            await load();
            let msg = '已清空 ' + data.cleared + ' 名入组受试者';
            if (data.skipped) msg += '；另有 ' + data.skipped + ' 名因药械台账记录未清空';
            alert(msg);
        } catch (err) {
            alert('清空请求失败：' + err.message);
        }
    });

    load().catch((err) => alert(err.message));
})();
