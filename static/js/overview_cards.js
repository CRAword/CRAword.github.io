/* 项目概览与中心概览共用：待随访 / 事项追踪 / 监查计划 / 监查待办 / 付款计划卡片、
   处理弹窗与「今日已完成」账本（服务端 /api/todo-done，两页共用一份）。
   cfg 传入元素引用、showCenter（卡片带中心徽标）与保存后的刷新回调。 */
function createOverviewView(cfg) {
    const projectId = cfg.projectId;
    const supplyMode = cfg.supplyMode === 'drug' ? 'drug' : 'device';
    const showCenter = !!cfg.showCenter;
    const rail = !!cfg.rail;
    /* 首页跨项目视图：行首补项目字母序号，监查/付款链接按事项自己的项目跳转 */
    const crossProject = !!cfg.crossProject;
    const els = cfg.els;
    const onFollowupSaved = cfg.onFollowupSaved || function () {};
    const onTrackerSaved = cfg.onTrackerSaved || function () {};

    const FOLLOWUP_STATUS = ['未随访', '已随访', '失访', '死亡', '退出', '脱落'];
    const ENDPOINT_STATUS = ['待完成', '已完成', '未做终点随访'];
    const TRACKER_TYPES = {
        ethics:       { label: '伦理年审',   cls: 'ethics' },
        equipment:    { label: '仪器设备',   cls: 'equipment' },
        custom:       { label: '自定义追踪', cls: 'custom' },
        gcp:          { label: 'GCP有效期',  cls: 'gcp' },
        device_expiry: { label: '器械有效期', cls: 'device-expiry' },
        drug_expiry:  { label: '药物有效期', cls: 'drug-expiry' },
    };
    const TRACKER_GROUP_TYPES = new Set(['equipment', 'gcp', 'device_expiry', 'drug_expiry']);
    const PILL_CLS = ['on-filter', 'sel-ethics', 'sel-equipment', 'sel-custom', 'sel-gcp'];
    const INV_EMPTY_MODEL = '（未填写型号）';

    function paintPill(sel, cls) {
        if (!sel) return;
        PILL_CLS.forEach((c) => sel.classList.remove(c));
        if (cls) sel.classList.add(cls);
    }
    function centerTag(it, scopeText) {
        if (it.center_id == null) return '<span class="tk-scope">' + scopeText + '</span>';
        return showCenter ? '<span class="tc-center">' + esc(it.center_no) + '中心</span>' : '';
    }
    function projLabel(it) {
        return (it.type_tag ? it.type_tag + ' ' : '') + (it.project_name || '') +
            (it.scheme_code ? ' ' + it.scheme_code : '');
    }
    function projBadge(it) {
        if (!crossProject) return '';
        return '<span class="seq-badge seq-badge--sm" data-tip="' + esc(projLabel(it)) + '">' +
            esc(it.project_letter || '') + '</span>';
    }
    function centerTextOf(it) {
        return it.center_id == null || !it.center_no ? '全项目' : it.center_no + '中心';
    }
    /* 待办状态口径（首页日弹窗与中心右栏共用）：按事项自身日期相对今天，付款/监查保留各自的状态词 */
    function dayStatusOf(it) {
        if (it.type === 'pay') {
            if (it.node_type === 'enrollment') return { cls: 'pay', text: '待付款' };
            if (it.overdue) return { cls: 'over', text: '超期' + (-it.days) + '天' };
            if (it.days === 0) return { cls: 'soon', text: '今日付款' };
            return { cls: 'future', text: '提前' + it.days + '天' };
        }
        if (it.overdue) return { cls: 'over', text: '超期' + (-it.days) + '天' };
        if (it.type === 'monitor' && it.days === 0) return { cls: 'soon', text: '今日监查' };
        if (it.days === 0) return { cls: 'soon', text: '今天到期' };
        return { cls: it.days <= 2 ? 'soon' : 'in', text: '剩' + it.days + '天' };
    }

    /* 右栏与工作日历日弹窗共用同一套待办行；opts.status 覆盖状态文案，opts.dayKey 供日弹窗定位原条目 */
    function followupCard(it, opts) {
        const o = opts || {};
        const st = o.status || dayStatusOf(it);
        const dayKey = o.dayKey ? ' data-day-key="' + o.dayKey + '"' : '';
        return '<div class="todo-item todo-' + st.cls + '"' + dayKey + '>' +
            '<div class="todo-card is-todo" role="button" tabindex="0" data-vid="' + it.visit_record_id + '">' +
                '<span class="todo-check" aria-hidden="true"></span>' +
                projBadge(it) +
                (o.flat
                    ? '<span class="tk-type tk-type--followup">随访</span>' +
                      (o.noCenter ? '' : '<span class="tk-center">' + esc(centerTextOf(it)) + '</span>')
                    : '') +
                '<span class="todo-id">' + esc(it.screening_no + '/' + it.random_no) + '</span>' +
                '<span class="todo-name">' + esc(it.name || '') + '</span>' +
                '<span class="todo-rule">' + esc(it.rule_name) + '</span>' +
                '<span class="todo-date" data-tip="窗期 ' + esc(it.entry_date) + ' ~ ' + esc(it.exit_date) + '">' + esc(it.exit_date) + '</span>' +
                '<span class="todo-status v-state v-state--' + st.cls + '">' + esc(st.text) + '</span>' +
            '</div>' +
        '</div>';
    }

    function trackerCard(it, opts) {
        const o = opts || {};
        const dayKey = o.dayKey ? ' data-day-key="' + o.dayKey + '"' : '';
        const main = trackerMain(it);
        const t = TRACKER_TYPES[it.type];
        const st = o.status || trackerStatus(it);
        const readonly = !!it.readonly;
        const remaining = it.record && it.record.remaining_text;
        const inner =
            '<span class="todo-check" aria-hidden="true"></span>' +
            projBadge(it) +
            '<span class="tk-type tk-type--' + t.cls + '">' + t.label + '</span>' +
            (o.flat && !o.noCenter
                ? '<span class="tk-center">' + esc(centerTextOf(it)) + '</span>'
                : '') +
            '<span class="todo-main-text" data-tip="' + esc(main) + '" data-tip-overflow>' + esc(main) + '</span>' +
            (remaining ? '<span class="todo-meta">' + esc(remaining) + '</span>' : '') +
            '<span class="todo-date" data-tip="到期 ' + esc(it.due_date) + '">' + esc(it.due_date) + '</span>' +
            '<span class="todo-status v-state v-state--' + st.cls + '">' + esc(st.text) + '</span>';
        const card = readonly
            ? '<a class="todo-card is-todo is-link" href="' + esc(it.url) + '">' + inner + '</a>'
            : '<div class="todo-card is-todo" role="button" tabindex="0" data-type="' + it.type +
                '" data-id="' + it.id + '">' + inner + '</div>';
        return '<div class="todo-item todo-' + st.cls + '"' + dayKey + '>' + card + '</div>';
    }

    function monitorCard(it, opts) {
        const o = opts || {};
        const st = o.status || {
            cls: it.overdue ? 'over' : 'soon',
            text: it.overdue ? '超期' + (-it.days) + '天' : '今日监查',
        };
        const linkPid = crossProject ? it.project_id : projectId;
        const href = it.url || ('/project/' + linkPid + '/centers/' + it.center_id + '/monitoring');
        const main = crossProject
            ? (it.center_no || '') + '中心 · ' + (it.center_name || '')
            : it.center_name;
        return '<div class="todo-item todo-' + st.cls + '">' +
            '<a class="todo-card is-todo is-link" href="' + esc(href) + '">' +
                '<span class="todo-check" aria-hidden="true"></span>' +
                projBadge(it) +
                (o.flat ? '<span class="tk-type tk-type--monitor">监查</span>' : '') +
                '<span class="todo-main-text" data-tip="' + esc(projLabel(it) + ' · ' + it.center_name) + '" data-tip-overflow>' + esc(main) + '</span>' +
                '<span class="todo-date" data-tip="下次监查 ' + esc(it.next_date) + '">' + esc(it.next_date) + '</span>' +
                '<span class="todo-status v-state v-state--' + st.cls + '">' + esc(st.text) + '</span>' +
            '</a>' +
        '</div>';
    }

    function payCard(it, opts) {
        const o = opts || {};
        const base = payBadge(it);
        const b = o.status
            ? { cardCls: 'todo-' + o.status.cls, stCls: o.status.cls, text: o.status.text }
            : base;
        const isEnroll = it.node_type === 'enrollment';
        const scope = o.noCenter ? '' : esc(it.center_no) + '中心';
        const enrollText = it.enrolled + '/' + it.trigger_count + '例';
        const meta = o.flat
            ? (isEnroll ? (scope ? scope + ' · ' : '') + enrollText : scope)
            : (scope ? scope + ' · ' : '') + (isEnroll ? enrollText : '提醒 ' + esc(it.reminder_date));
        const payDate = it.reminder_date || it.start || '';
        const dateHtml = o.flat
            ? '<span class="todo-date" data-tip="' + (isEnroll ? '按入组例数触发' : '付款提醒 ' + esc(it.reminder_date)) + '">' +
                esc(payDate) + '</span>'
            : '';
        const nodeId = it.node_id != null ? it.node_id : it.id;
        const payPid = it.project_id != null ? it.project_id : projectId;
        return '<div class="todo-item ' + b.cardCls + '">' +
            '<div class="todo-card is-todo" role="button" tabindex="0"' +
                ' data-pay-id="' + nodeId + '" data-pay-project="' + (payPid == null ? '' : payPid) + '"' +
                ' data-pay-center="' + it.center_id + '"' +
                ' data-pay-center-no="' + esc(it.center_no || '') + '"' +
                ' data-pay-letter="' + esc(it.project_letter || '') + '"' +
                ' data-pay-name="' + esc(it.project_name || '') + '"' +
                ' data-pay-content="' + esc(it.content || '') + '"' +
                ' data-pay-kind="' + esc(it.node_type || '') + '">' +
                '<span class="todo-check" aria-hidden="true"></span>' +
                projBadge(it) +
                (o.flat ? '<span class="tk-type tk-type--pay">付款</span>' : '') +
                '<span class="todo-main-text" data-tip="' + esc(projLabel(it) + ' · ' + it.content) + '" data-tip-overflow>' + esc(it.content) + '</span>' +
                '<span class="todo-meta">' + meta + '</span>' +
                dateHtml +
                '<span class="todo-status v-state v-state--' + b.stCls + '">' + esc(b.text) + '</span>' +
            '</div>' +
        '</div>';
    }

    /* 我的待办：手动创建、未完成；点卡片开统一日志/待办表单 */
    function todoCard(it, opts) {
        const o = opts || {};
        const st = o.status || dayStatusOf(it);
        const dayKey = o.dayKey ? ' data-day-key="' + o.dayKey + '"' : '';
        const due = it.log_date || it.due_date || '';
        const main = it.task_name || '';
        return '<div class="todo-item todo-' + st.cls + '"' + dayKey + '>' +
            '<div class="todo-card is-todo" role="button" tabindex="0" data-todo-id="' + it.id + '">' +
                '<span class="todo-check" aria-hidden="true"></span>' +
                projBadge(it) +
                '<span class="tk-type tk-type--todo">' + esc(it.task_type || '待办') + '</span>' +
                (cfg.centerId == null && it.center_no
                    ? '<span class="tk-center">' + esc(it.center_no) + '中心</span>' : '') +
                '<span class="todo-main-text" data-tip="' + esc(main) + '" data-tip-overflow>' + esc(main) + '</span>' +
                '<span class="todo-date" data-tip="到期 ' + esc(due) + '">' + esc(due) + '</span>' +
                '<span class="todo-status v-state v-state--' + st.cls + '">' + esc(st.text) + '</span>' +
            '</div>' +
        '</div>';
    }

    function dayCard(it, opts) {
        if (it.type === 'followup') return followupCard(it, opts);
        if (it.type === 'monitor') return monitorCard(it, opts);
        if (it.type === 'mn') return mnGroupCard(it, opts);
        if (it.type === 'pay') return payCard(it, opts);
        if (it.type === 'todo') return todoCard(it, opts);
        return trackerCard(Object.assign({}, it, { type: it.subtype || 'custom' }), opts);
    }

    /* 付款待办：点击打开共用「新增费用」弹窗，预填合同款类别、关联节点与付款内容 */
    document.addEventListener('click', (e) => {
        const card = e.target.closest('.todo-card[data-pay-id]');
        if (!card || typeof openExpenseForm !== 'function') return;
        const nodeId = Number(card.dataset.payId);
        if (!nodeId) return;
        const content = card.dataset.payContent || '';
        openExpenseForm({
            projectId: Number(card.dataset.payProject) || projectId,
            centerId: Number(card.dataset.payCenter),
            nodes: [{ id: nodeId, content: content, node_type: card.dataset.payKind || '' }],
            presetNodeId: nodeId,
            presetContent: content,
            onSaved: (record) => {
                if (typeof cfg.onPaySaved !== 'function') return;
                return cfg.onPaySaved(record, {
                    id: nodeId,
                    content: content,
                    node_type: card.dataset.payKind || '',
                    center_no: card.dataset.payCenterNo || '',
                    center_id: Number(card.dataset.payCenter) || null,
                    project_id: Number(card.dataset.payProject) || projectId,
                    project_letter: card.dataset.payLetter || '',
                    project_name: card.dataset.payName || '',
                });
            },
        });
    });

    /* ---------- 今日待办 · 待随访 ---------- */
    let todoItems = [];

    function renderTodo(items, filter) {
        todoItems = items;
        const f = filter || {};
        const list = items.filter((it) =>
            (!f.center || String(it.center_id) === String(f.center)) &&
            (!f.rule || String(it.rule_id) === String(f.rule)));
        paintPill(els.todoCenterSel, f.center ? 'on-filter' : '');
        paintPill(els.todoRuleSel, f.rule ? 'on-filter' : '');
        els.todoCount.textContent = '共 ' + list.length + ' 条';
        if (!list.length) {
            els.todoGrid.innerHTML = '';
            return 0;
        }
        const clsOf = (u) => (u === 'over' ? 'over' : (u === 'soon' ? 'soon' : 'in'));
        if (rail) {
            els.todoGrid.innerHTML = list.map((it) => followupCard(it)).join('');
            return list.length;
        }
        els.todoGrid.innerHTML = list.map((it) =>
            '<div class="todo-card todo-' + it.urgency + '">' +
                '<span class="todo-bar"></span>' +
                (showCenter ? '<span class="tc-center">' + esc(it.center_no) + '中心</span>' : '') +
                '<span class="tc-id">' + esc(it.screening_no + '/' + it.random_no) + '</span>' +
                '<span class="tc-name">' + esc(it.name || '') + '</span>' +
                '<span class="tc-window">' + esc(it.rule_name) + '</span>' +
                '<span class="todo-status v-state v-state--' + clsOf(it.urgency) + '">' + esc(it.display) + '</span>' +
                '<button type="button" class="tc-act" data-vid="' + it.visit_record_id + '">待随访 ›</button>' +
            '</div>'
        ).join('');
        return list.length;
    }

    /* ---------- 今日待办 · 我的待办 ---------- */
    let myTodoItems = [];

    function renderMyTodos(items, filter) {
        myTodoItems = items;
        if (!els.myTodoGrid) return 0;
        const f = filter || {};
        const list = items.filter((it) =>
            !f.center || String(it.center_id) === f.center);
        els.myTodoCount.textContent = '共 ' + list.length + ' 条';
        els.myTodoGrid.innerHTML = list.length ? list.map((it) => todoCard(it)).join('') : '';
        return list.length;
    }

    function openMyTodo(it) {
        if (!window.ManualTodoForm) return;
        const due = it.log_date || it.due_date || '';
        window.ManualTodoForm.open(Object.assign({}, it, {
            status: 'todo', log_date: due,
        }));
    }

    function openFollowupModal(item, opts) {
        const o = opts || {};
        const ini = o.initial || {};
        const status0 = ini.status || ((item.status && item.status !== '未随访') ? item.status
            : (o.complete ? '已随访' : '未随访'));
        const actual0 = ini.actual_date != null ? ini.actual_date : (item.actual_date || todayStr());
        const note0 = ini.note != null ? ini.note : (item.note || '');
        const chk = Array.isArray(item.checklist) ? item.checklist : [];
        const chkDone = new Set(Array.isArray(ini.checklist_done) ? ini.checklist_done
            : (Array.isArray(item.checklist_done) ? item.checklist_done : []));
        const epList = Array.isArray(item.endpoints) ? item.endpoints : [];
        const epSaved = Array.isArray(ini.endpoints) ? ini.endpoints : [];
        const epOf = (ep) => epSaved.find((x) => String(x.record_id) === String(ep.record_id)) || ep;
        openModal('本次随访 · ' + item.rule_name, (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML =
                '<div class="ui-form ui-form--2">' +
                '  <div class="todo-subj-info ui-field--full">' +
                (crossProject ? '    <span>' + esc(projLabel(item)) + '</span>' : '') +
                (showCenter ? '    <span>' + esc(item.center_no) + '中心</span>' : '') +
                '    <span>' + esc(item.screening_no + '/' + item.random_no) + '</span>' +
                '    <span>' + esc(item.name || '') + '</span>' +
                '    <span class="todo-win">窗期 ' + esc(item.entry_date) + ' ~ ' + esc(item.exit_date) + '</span>' +
                '  </div>' +
                CraForm.field('实际随访日期', CraForm.date('actual_date', actual0)) +
                CraForm.field('状态', CraForm.select('status', FOLLOWUP_STATUS, status0, false)) +
                (chk.length
                    ? '<div class="ui-field ui-field--full">' +
                        '<span class="ui-field-label">随访内容</span>' +
                        '<div class="sd-cl-list">' +
                        chk.map((text, idx) =>
                            '<label class="sd-cl-item"><input type="checkbox" data-idx="' + idx + '"' +
                            (chkDone.has(idx) ? ' checked' : '') + '><span>' + esc(text) + '</span></label>'
                        ).join('') +
                        '</div></div>'
                    : '') +
                CraForm.field('备注', CraForm.textarea('note', note0, '可任意换行', 2), 'full') +
                epList.map((raw) => {
                    const ep = epOf(raw);
                    return '<div class="ui-form-section">终点随访 · ' + esc(ep.name || '终点') + '</div>' +
                        CraForm.field('状态', CraForm.select('ep_status_' + ep.record_id,
                            ENDPOINT_STATUS, ep.status || '待完成', false)) +
                        CraForm.field('完成日期', CraForm.date('ep_date_' + ep.record_id, ep.done_date || '')) +
                        CraForm.field('终点备注', CraForm.textarea('ep_note_' + ep.record_id,
                            ep.note || '', '可任意换行', 2), 'full');
                }).join('') +
                '</div>';
            const q = (key) => body.querySelector('[data-k="' + key + '"]');
            const actualEl = q('actual_date');
            const statusEl = q('status');
            const noteEl = q('note');
            CraForm.autoGrow(body);
            if (typeof o.onUndo === 'function') {
                addModalUndo(ctx, { onUndo: o.onUndo, title: o.undoTitle });
            }
            actualEl.addEventListener('change', () => {
                if (actualEl.value && statusEl.value === '未随访') statusEl.value = '已随访';
                if (!actualEl.value) statusEl.value = '未随访';
            });
            epList.forEach((ep) => {
                const stEl = q('ep_status_' + ep.record_id);
                const dEl = q('ep_date_' + ep.record_id);
                if (!stEl || !dEl) return;
                stEl.addEventListener('change', () => {
                    if (stEl.value === '已完成') { if (!dEl.value) dEl.value = todayStr(); }
                    else dEl.value = '';
                });
                dEl.addEventListener('change', () => {
                    if (dEl.value) { if (stEl.value !== '已完成') stEl.value = '已完成'; }
                    else if (stEl.value === '已完成') stEl.value = '待完成';
                });
            });
            return async () => {
                const actual = actualEl.value;
                const status = statusEl.value;
                if (status === '已随访' && !actual) { ctx.setMsg('请先填写实际随访日期', 'error'); return; }
                ctx.disableSave(true);
                try {
                    const payload = { actual_date: actual, status: status, note: noteEl.value };
                    if (chk.length) {
                        payload.checklist_done =
                            Array.from(body.querySelectorAll('.sd-cl-item input[type="checkbox"]'))
                                .filter((box) => box.checked)
                                .map((box) => Number(box.dataset.idx));
                    }
                    await api('PUT', '/api/visit-records/' + item.visit_record_id, payload);
                    const endpoints = [];
                    for (const ep of epList) {
                        const stEl = q('ep_status_' + ep.record_id);
                        if (!stEl) continue;
                        const dEl = q('ep_date_' + ep.record_id);
                        const nEl = q('ep_note_' + ep.record_id);
                        const resp = await api('PUT', '/api/endpoint-records/' + ep.record_id, {
                            status: stEl.value, done_date: dEl ? dEl.value : '',
                            note: nEl ? nEl.value : '',
                        });
                        const rec = resp.record || {};
                        endpoints.push({
                            record_id: ep.record_id, name: ep.name || '',
                            status: rec.status || stEl.value,
                            done_date: rec.done_date || '',
                            note: rec.note != null ? rec.note : (nEl ? nEl.value : ''),
                        });
                    }
                    ctx.close();
                    await (o.onSaved || onFollowupSaved)({
                        kind: 'followup', item: item, payload: payload, endpoints: endpoints,
                    });
                } catch (err) { ctx.setMsg(err.message, 'error'); ctx.disableSave(false); }
            };
        });
    }

    /* ---------- 今日待办 · 事项追踪 ---------- */
    let trackerItems = [];

    function trackerMain(it) {
        const r = it.record || {};
        if (it.type === 'ethics') return (r.review_year || '') + (r.approval_no ? ' · ' + r.approval_no : '');
        if (it.type === 'equipment') return (r.device_name || '') + (r.device_no ? ' · ' + r.device_no : '');
        if (it.type === 'gcp') return (r.name || '') + (r.role ? ' · ' + r.role : '');
        return r.title || '';
    }
    function trackerStatus(it) {
        if (it.overdue) return { cls: 'over', text: '已超期' + (-it.days) + '天' };
        if (it.days === 0) return { cls: 'soon', text: '今天到期' };
        return { cls: 'soon', text: '距到期' + it.days + '天' };
    }
    function trackerStatusOf(it) {
        return trackerStatus(Object.assign({}, it, { type: it.subtype || it.type }));
    }

    /* 仅到期追踪成组：同一显示日期 + 项目 + 中心 + 具体类型，2 条起；
       年审/自定义不成组，不同中心或 GCP/仪器/器械/药物之间也绝不合并。 */
    const expandedTrackerGroups = new Set();
    function trackerDisplayEntries(items, displayDate) {
        const buckets = new Map();
        items.forEach((it) => {
            if (it.type !== 'tracker' || !TRACKER_GROUP_TYPES.has(it.subtype)) return;
            const key = [displayDate || it.start || '', it.project_id == null ? '' : it.project_id,
                it.center_id == null ? '' : it.center_id, it.subtype].join('|');
            if (!buckets.has(key)) buckets.set(key, []);
            buckets.get(key).push(it);
        });
        const entries = [];
        const emitted = new Set();
        items.forEach((it) => {
            if (it.type !== 'tracker' || !TRACKER_GROUP_TYPES.has(it.subtype)) {
                entries.push({ item: it });
                return;
            }
            const key = [displayDate || it.start || '', it.project_id == null ? '' : it.project_id,
                it.center_id == null ? '' : it.center_id, it.subtype].join('|');
            if (emitted.has(key)) return;
            emitted.add(key);
            const members = buckets.get(key);
            entries.push(members.length >= 2 ? { key: key, items: members } : { item: it });
        });
        return entries;
    }

    function trackerGroupCard(group, opts) {
        const o = opts || {};
        const members = group.items.slice().sort((a, b) =>
            String(a.due_date).localeCompare(String(b.due_date)) ||
            String(a.label).localeCompare(String(b.label), 'zh'));
        const first = members[0];
        const t = TRACKER_TYPES[first.subtype];
        const st = trackerStatusOf(first);
        const open = expandedTrackerGroups.has(group.key);
        const cardOpts = typeof o.cardOpts === 'function' ? o.cardOpts : function () { return o; };
        return '<div class="todo-item todo-' + st.cls + ' co-tracker-group' + (open ? ' is-open' : '') + '">' +
            '<div class="todo-card is-todo co-tracker-group-head" role="button" tabindex="0"' +
                ' aria-expanded="' + (open ? 'true' : 'false') + '" data-tracker-group="' + esc(group.key) + '">' +
                '<span class="todo-check" aria-hidden="true"></span>' +
                projBadge(first) +
                '<span class="tk-type tk-type--' + t.cls + '">' + t.label + '</span>' +
                (o.flat && !o.noCenter
                    ? '<span class="tk-center">' + esc(centerTextOf(first)) + '</span>' : '') +
                '<span class="co-tracker-count">' + members.length + ' 条</span>' +
                '<span class="todo-date" data-tip="组内最早到期 ' + esc(first.due_date) + '">' +
                    esc(first.due_date) + '</span>' +
                '<span class="todo-status v-state v-state--' + st.cls + '">' + esc(st.text) + '</span>' +
            '</div>' +
            '<div class="co-tracker-body"><div class="todo-grid">' +
                members.map((it) => trackerCard(Object.assign({}, it, { type: it.subtype }), cardOpts(it))).join('') +
            '</div></div>' +
        '</div>';
    }

    function dayListHtml(items, opts) {
        const o = opts || {};
        const cardOpts = typeof o.cardOpts === 'function' ? o.cardOpts : function () { return o; };
        return trackerDisplayEntries(items, o.displayDate).map((entry) => entry.items
            ? trackerGroupCard(entry, o)
            : dayCard(entry.item, cardOpts(entry.item))).join('');
    }

    function renderTrackers(items, filter) {
        trackerItems = items;
        const f = filter || {};
        const list = items.filter((it) =>
            (!f.type || it.type === f.type) &&
            (!f.center ||
                (f.center === '0' ? it.center_id == null : String(it.center_id) === f.center)));
        paintPill(els.trackerCenterSel, f.center ? 'on-filter' : '');
        paintPill(els.trackerTypeSel, f.type ? 'sel-' + f.type : '');
        els.trackerCount.textContent = '共 ' + list.length + ' 条';
        if (!list.length) {
            els.trackerGrid.innerHTML = '';
            return 0;
        }
        if (rail) {
            els.trackerGrid.innerHTML = list.map((it) => trackerCard(it)).join('');
            return list.length;
        }
        els.trackerGrid.innerHTML = list.map((it) => {
            const t = TRACKER_TYPES[it.type];
            const st = trackerStatus(it);
            const main = trackerMain(it);
            return '<div class="todo-card todo-' + st.cls + '">' +
                '<span class="todo-bar"></span>' +
                '<span class="tk-type tk-type--' + t.cls + '">' + t.label + '</span>' +
                centerTag(it, '全项目') +
                '<span class="tk-main" data-tip="' + esc(main) + '" data-tip-overflow>' + esc(main) + '</span>' +
                '<span class="tk-due">' + esc(it.due_date) + '</span>' +
                '<span class="todo-status v-state v-state--' + st.cls + '">' + st.text + '</span>' +
                '<button type="button" class="tc-act" data-key="' + it.type + ':' + it.id + '">处理 ›</button>' +
            '</div>';
        }).join('');
        return list.length;
    }

    /* 「处理」弹窗：按类型编辑源记录（中心只读） */
    function openTrackerModal(item, opts) {
        const o = opts || {};
        const t = TRACKER_TYPES[item.type];
        const r = item.record;
        const dueNow = item.type === 'gcp' ? (r.gcp_expiry || '') : (r.due_date || '');
        const centerText = item.center_id == null
            ? '全项目'
            : item.center_no + '中心' + (item.center_name ? ' · ' + item.center_name : '');
        const rdInput = (v) =>
            '<input type="number" min="0" max="3650" class="input input-sm" data-k="reminder_days" value="' + esc(v) + '">';

        openModal('处理 · ' + t.label, (body, ctx) => {
            const modal = body.closest('.ov-modal');
            modal.classList.add('ui-record-modal');
            if (item.type === 'gcp') modal.classList.add('ui-record-modal--wide');
            let fields = '';
            if (item.type === 'ethics') {
                fields =
                    CraForm.field('审查年度', CraForm.text('review_year', r.review_year)) +
                    CraForm.field('年审批号', CraForm.text('approval_no', r.approval_no)) +
                    CraForm.field('到期日', CraForm.date('due_date', r.due_date)) +
                    CraForm.field('提前提醒（天）', rdInput(r.reminder_days));
            } else if (item.type === 'equipment') {
                fields =
                    CraForm.field('设备名称', CraForm.text('device_name', r.device_name)) +
                    CraForm.field('设备编号', CraForm.text('device_no', r.device_no)) +
                    CraForm.field('校准日期', CraForm.date('check_date', r.check_date)) +
                    CraForm.field('到期日', CraForm.date('due_date', r.due_date)) +
                    CraForm.field('提前提醒（天）', rdInput(r.reminder_days));
            } else if (item.type === 'custom') {
                fields =
                    CraForm.field('标题', CraForm.text('title', r.title), 'full') +
                    CraForm.field('到期日', CraForm.date('due_date', r.due_date)) +
                    CraForm.field('提前提醒（天）', rdInput(r.reminder_days));
            } else {  // gcp
                fields =
                    CraForm.field('姓名', CraForm.text('name', r.name)) +
                    CraForm.field('角色', CraForm.text('role', r.role)) +
                    CraForm.field('电话', CraForm.text('phone', r.phone)) +
                    CraForm.field('邮箱', CraForm.text('email', r.email)) +
                    CraForm.field('授权日期', CraForm.date('auth_date', r.auth_date)) +
                    CraForm.field('GCP有效期', CraForm.date('due_date', r.gcp_expiry)) +
                    CraForm.field('提前提醒（天）', rdInput(r.reminder_days)) +
                    CraForm.field('备注', CraForm.textarea('remark', r.remark, '', 2), 'full');
            }
            body.innerHTML = '<div class="ui-form ui-form--2">' +
                '<div class="todo-subj-info ui-field--full">' +
                '  <span class="tk-type tk-type--' + t.cls + '">' + t.label + '</span>' +
                (crossProject ? '  <span>' + esc(projLabel(item)) + '</span>' : '') +
                '  <span>' + esc(centerText) + '（只读）</span>' +
                '  <span class="todo-win">当前到期 ' + esc(dueNow) + '</span>' +
                '</div>' + fields + '</div>';
            CraForm.autoGrow(body);

            /* 删除源记录（进回收站）：固定左下角，两次点击确认；删后条目从今日待办消失 */
            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'btn btn-ghost btn-sm ov-mt-del';
            delBtn.textContent = '删除';
            ctx.foot.insertBefore(delBtn, ctx.foot.firstChild);
            armButton(delBtn, async () => {
                try {
                    await api('DELETE', trackerUrl(item));
                    ctx.close();
                    emitTodoChanged();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                }
            }, '确认删除');

            const v = (key) => CraForm.value(body, key);
            return async () => {
                const due = v('due_date');
                if (!due) { ctx.setMsg(item.type === 'gcp' ? '请填写GCP有效期' : '请填写到期日', 'error'); return; }
                if (item.type === 'gcp' && !v('name')) { ctx.setMsg('姓名不能为空', 'error'); return; }
                ctx.disableSave(true);
                try {
                    let url, payload;
                    if (item.type === 'ethics') {
                        url = '/api/ethics-reviews/' + item.id;
                        payload = { review_year: v('review_year'), approval_no: v('approval_no'), due_date: due, reminder_days: Number(v('reminder_days')) };
                    } else if (item.type === 'equipment') {
                        url = '/api/equipment/' + item.id;
                        payload = { device_name: v('device_name'), device_no: v('device_no'), check_date: v('check_date'), due_date: due, reminder_days: Number(v('reminder_days')) };
                    } else if (item.type === 'custom') {
                        url = '/api/custom/' + item.id;
                        payload = { title: v('title'), due_date: due, reminder_days: Number(v('reminder_days')) };
                    } else {
                        url = '/api/investigators/' + item.id;
                        payload = { name: v('name'), role: v('role'), phone: v('phone'), email: v('email'), auth_date: v('auth_date'), gcp_expiry: due, reminder_days: Number(v('reminder_days')), remark: v('remark') };
                    }
                    const resp = await api('PUT', url, payload);
                    ctx.close();
                    await (o.onSaved || onTrackerSaved)({
                        kind: 'tracker', item: item, prev: item.record,
                        next: (resp && resp.item) || payload,
                    });
                } catch (err) { ctx.setMsg(err.message, 'error'); ctx.disableSave(false); }
            };
        });
    }

    /* ============================================================
       监查待办：一次监查一张组卡，点击整卡原地展开该次条目
       ============================================================ */
    const expandedMn = new Set();
    const mnGroups = new Map();

    function mnTodoRow(item, gid) {
        const done = item.status === '已完成';
        return '<div class="todo-item' + (done ? ' is-done' : '') + '">' +
            '<div class="todo-card is-todo" role="button" tabindex="0" data-mn-log="' + gid +
                '" data-mn-row="' + item.row + '">' +
                '<span class="todo-check' + (done ? ' is-done' : '') + '" aria-hidden="true"></span>' +
                (item.content ? '<span class="mn-todo-content">' +
                    '<span class="mn-todo-content-text">' + esc(item.content) + '</span></span>' : '') +
                '<span class="todo-main-text">' + esc(item.text) + '</span>' +
                '<span class="mn-todo-state mn-todo-state--' + (done ? 'done' : 'open') + '">' +
                    (done ? '已完成' : '未完成') + '</span>' +
            '</div>' +
        '</div>';
    }

    function mnGroupBody(it) {
        const rows = it.todos || [];
        const open = rows.filter((x) => x.status !== '已完成');
        const done = rows.filter((x) => x.status === '已完成');
        let html = '<div class="co-mn-body"><div class="todo-grid">' +
            open.map((x) => mnTodoRow(x, it.id)).join('') + '</div>';
        if (done.length) {
            html += '<div class="todo-grid co-mn-done-rows">' +
                done.map((x) => mnTodoRow(x, it.id)).join('') + '</div>';
        }
        return html + '</div>';
    }

    /* 组卡体常驻内存，is-open 控制显隐；首页日弹窗与中心右栏共用 */
    function mnGroupCard(it) {
        mnGroups.set(String(it.id), it);
        const range = it.date
            ? (it.end_date && it.end_date !== it.date
                ? it.date + ' – ' + it.end_date : it.date)
            : '';
        const snap = it.snapshot_at ? it.snapshot_at.slice(5, 16) : '';
        const facts = [
            it.monitor_type,
            range,
            it.report_date ? '报告 ' + it.report_date : '报告 未填',
            snap ? '快照 ' + snap : '',
        ].filter(Boolean).join(' ');
        const follow = it.follow_days == null ? 0 : Number(it.follow_days);
        const state = follow > 0
            ? '<span class="mn-todo-state mn-todo-state--follow">待跟进' + follow + '天</span>'
            : '<span class="mn-todo-state mn-todo-state--open">今天</span>';
        const open = expandedMn.has(Number(it.id)) || expandedMn.has(it.id);
        return '<div class="todo-item todo-mn' + (open ? ' is-open' : '') + '">' +
            '<div class="todo-card is-todo co-mn-group" role="button" tabindex="0"' +
                ' data-mn-log="' + it.id + '">' +
                '<span class="todo-check" aria-hidden="true"></span>' +
                projBadge(it) +
                '<span class="co-mn-head"><span class="tk-type tk-type--monitor"' +
                    ' data-tip="本次监查发现、需跟踪的问题；内容取自记录表快照">监查待办</span>' +
                    (cfg.centerId == null && it.center_no
                        ? '<span class="tk-center">' + esc(it.center_no) + '中心</span>' : '') +
                    '<span class="co-mn-count">' + it.unfinished + ' 条</span></span>' +
                '<span class="co-mn-facts"><span class="co-mn-facts-text">' +
                    esc(facts) + '</span></span>' +
                state +
            '</div>' +
            mnGroupBody(it) +
        '</div>';
    }

    function mnGroupById(id) {
        const live = mnGroups.get(String(id));
        if (live) return live;
        const d = findDone('mn:' + id);
        return d && d.item ? d.item : null;
    }

    /* 点条目：与监查记录页共用同一待办表单，保存即同步账本；整组完成时落「今日已完成」 */
    function openMnTodoModal(group, item) {
        window.MnTodoForm.open({
            logId: group.id,
            item: item,
            columns: group.columns || {},
            onSaved: syncMnDone,
        });
    }

    /* 保存后服务端已按记录表核对整组，这里重读账本并刷新待办 */
    async function syncMnDone() {
        await refreshDone();
        emitTodoChanged();
    }

    /* 只有被截断的信息才挂悬停气泡 */
    function markTips(root) {
        if (!root) return;
        root.querySelectorAll('.co-mn-facts, .mn-todo-content').forEach(function (chip) {
            const text = chip.firstElementChild;
            if (text && text.scrollWidth > text.clientWidth) {
                chip.dataset.tip = text.textContent;
            } else {
                delete chip.dataset.tip;
            }
        });
    }

    document.addEventListener('click', function (e) {
        const head = e.target.closest('.co-tracker-group-head');
        if (!head) return;
        const box = head.closest('.todo-item.co-tracker-group');
        if (!box) return;
        box.classList.toggle('is-open');
        const open = box.classList.contains('is-open');
        head.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (open) expandedTrackerGroups.add(head.dataset.trackerGroup);
        else expandedTrackerGroups.delete(head.dataset.trackerGroup);
    });

    document.addEventListener('click', function (e) {
        const row = e.target.closest('.todo-card[data-mn-row]');
        if (row) {
            const group = mnGroupById(row.dataset.mnLog);
            const todo = group && (group.todos || []).find((t) =>
                String(t.row) === row.dataset.mnRow);
            if (group && todo) openMnTodoModal(group, todo);
            return;
        }
        const head = e.target.closest('.co-mn-group');
        if (!head) return;
        const box = head.closest('.todo-item.todo-mn');
        if (!box) return;
        box.classList.toggle('is-open');
        const id = Number(head.dataset.mnLog);
        if (box.classList.contains('is-open')) expandedMn.add(id);
        else expandedMn.delete(id);
        markTips(box);
    });

    document.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const card = e.target.closest('.co-mn-group, .co-tracker-group-head, .todo-card[data-mn-row]');
        if (!card) return;
        e.preventDefault();
        card.click();
    });

    /* ============================================================
       今日已完成：服务端完成账本（/api/todo-done），首页日历与中心右栏共用一份；
       单条整行点开对应编辑弹窗，取消完成在弹窗左下角（手动待办改回待办即撤回）
       ============================================================ */
    const DONE_PREFIX = 'craTodoDone.';
    const doneTargets = [];
    const doneStore = { date: isoToday(), items: [] };
    let doneLoadToken = 0;

    function isoToday() {
        const d = new Date();
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
            '-' + String(d.getDate()).padStart(2, '0');
    }

    /* 旧 localStorage 账本只迁一次：只带标题快照，业务内容由服务端现取 */
    async function migrateDoneOnce() {
        let raw = null;
        try { raw = localStorage.getItem(DONE_PREFIX + doneStore.date); } catch (e) { return; }
        if (!raw) return;
        try {
            const parsed = JSON.parse(raw);
            const list = (parsed && Array.isArray(parsed.items) ? parsed.items : [])
                .filter((d) => d && d.key && d.kind !== 'tracker')
                .slice(0, 200)
                .map((d) => ({ key: d.key, kind: d.kind, title: d.title, sub: d.sub, time: d.time }));
            if (list.length) {
                await api('POST', '/api/todo-done/import', { date: doneStore.date, items: list });
            }
            localStorage.removeItem(DONE_PREFIX + doneStore.date);
        } catch (e) { /* 导入失败保留旧键，下次再试 */ }
    }

    async function refreshDone() {
        const token = ++doneLoadToken;
        await migrateDoneOnce();
        try {
            const data = await api('GET', '/api/todo-done?date=' + doneStore.date);
            if (token !== doneLoadToken) return;
            doneStore.items = data.items || [];
            renderDoneTargets();
            document.dispatchEvent(new CustomEvent('todo:done-refreshed'));
        } catch (e) { /* 拉取失败保留当前列表 */ }
    }

    function findDone(key) {
        return doneStore.items.find((d) => d.key === key);
    }
    function emitTodoChanged() {
        document.dispatchEvent(new CustomEvent('todo:data-changed'));
    }

    function trackerUrl(item) {
        if (item.type === 'ethics') return '/api/ethics-reviews/' + item.id;
        if (item.type === 'equipment') return '/api/equipment/' + item.id;
        if (item.type === 'custom') return '/api/custom/' + item.id;
        return '/api/investigators/' + item.id;
    }

    /* 业务保存后服务端已在同一事务里同步账本，这里只重读当天清单 */
    function noteFollowupDone() { return refreshDone(); }
    function notePayDone() { return refreshDone(); }
    function noteManualChanged() { return refreshDone(); }

    function mnDoneBody(d) {
        return '<div class="co-mn-body done-mn-body"><div class="todo-grid">' +
            d.item.todos.map((t) => mnTodoRow(t, d.item.id)).join('') +
            '</div></div>';
    }

    function doneRowsHtml(filter) {
        const list = typeof filter === 'function' ? doneStore.items.filter(filter) : doneStore.items;
        return list.map((d) => {
            const mn = d.kind === 'mn';
            const mnBody = mn && d.item && Array.isArray(d.item.todos) ? mnDoneBody(d) : '';
            const badge = crossProject && d.project_letter
                ? '<span class="seq-badge seq-badge--sm" data-tip="' + esc(
                    (d.type_tag ? d.type_tag + ' ' : '') + (d.project_name || '') +
                    (d.scheme_code ? ' ' + d.scheme_code : '')) + '">' +
                    esc(d.project_letter) + '</span>'
                : '';
            return '<div class="done-item" data-key="' + esc(d.key) + '">' +
                '<div class="done-row" role="button" tabindex="0">' +
                    '<span class="todo-check is-done" aria-hidden="true"></span>' +
                    badge +
                    '<span class="done-main"><s>' + esc(d.title) + '</s>' +
                        (d.sub ? '<span class="done-sub">' + esc(d.sub) + '</span>' : '') + '</span>' +
                    '<span class="done-time">' + esc(d.time) + '</span>' +
                    (mn ? '<span class="todo-caret" aria-hidden="true">▾</span>' : '') +
                '</div>' + mnBody +
            '</div>';
        }).join('');
    }

    /* 取消完成：回退数据、撤掉已完成记录；错误交给弹窗提示 */
    async function undoDone(d) {
        if (d.kind === 'followup') {
            await api('PUT', '/api/visit-records/' + d.item.visit_record_id, { status: '未随访' });
            for (const ep of (d.item.endpoints || [])) {
                await api('PUT', '/api/endpoint-records/' + ep.record_id,
                    { done_date: '', status: '待完成' });
            }
            document.dispatchEvent(new CustomEvent('data:imported'));
        } else if (d.kind === 'pay') {
            await api('DELETE', '/api/expenses/' + d.item.record.id);
        }
        await refreshDone();
        emitTodoChanged();
    }

    /* 已完成单条整行点开对应编辑弹窗；取消完成在弹窗左下角 */
    function editDone(d) {
        const onUndo = () => undoDone(d);
        if (d.kind === 'pay') {
            const rec = d.item.record;
            openExpenseForm({
                projectId: rec.project_id != null ? rec.project_id : projectId,
                centerId: rec.center_id != null ? rec.center_id : cfg.centerId,
                record: rec,
                nodes: d.item.node ? [d.item.node] : [],
                onSaved: (record) => {
                    notePayDone(record, d.item.node);
                    emitTodoChanged();
                },
                onUndo: onUndo,
                undoTitle: '删除这笔费用记录，付款节点回到待办（可在回收站恢复）',
            });
            return;
        }
        if (d.kind === 'todo') {
            if (window.ManualTodoForm) window.ManualTodoForm.open(d.item);
            return;
        }
        openFollowupModal(d.item, {
            initial: d.initial, complete: true, onUndo: onUndo,
            undoTitle: '退回待随访，已填写的实际随访日期保留',
            onSaved: (res) => {
                noteFollowupDone(res);
                emitTodoChanged();
            },
        });
    }

    function renderDoneTargets() {
        const n = doneStore.items.length;
        doneTargets.forEach((t) => {
            if (t.sec) {
                const wasHidden = t.sec.hidden;
                t.sec.hidden = n === 0;
                if (wasHidden && n > 0) t.sec.classList.add('is-open');
            }
            if (t.countEl) t.countEl.textContent = '共 ' + n + ' 条';
            if (t.grid) t.grid.innerHTML = doneRowsHtml();
        });
    }

    function bindDoneEvents(container) {
        if (!container || container.dataset.doneBound) return;
        container.dataset.doneBound = '1';
        container.addEventListener('click', (e) => {
            const row = e.target.closest('.done-row');
            if (!row) return;
            const box = row.closest('.done-item');
            const d = findDone(box.dataset.key);
            if (!d) return;
            if (d.kind === 'mn') {
                box.classList.toggle('is-open');
                markTips(box);
                return;
            }
            editDone(d);
        });
        container.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            const row = e.target.closest('.done-row');
            if (!row) return;
            e.preventDefault();
            row.click();
        });
    }

    function registerDoneTarget(t) {
        doneTargets.push(t);
        bindDoneEvents(t.grid);
        renderDoneTargets();
    }

    refreshDone();

    /* ---------- 今日待办 · 监查计划 ---------- */
    function renderMonitoring(items, filter) {
        const f = filter || {};
        const list = items.filter((it) =>
            !f.center || String(it.center_id) === f.center);
        paintPill(els.monCenterSel, f.center ? 'on-filter' : '');
        els.monCount.textContent = '共 ' + list.length + ' 条';
        if (!list.length) {
            els.monGrid.innerHTML = '';
            return 0;
        }
        if (rail) {
            els.monGrid.innerHTML = list.map((it) => monitorCard(it)).join('');
            return list.length;
        }
        els.monGrid.innerHTML = list.map((it) => {
            const stCls = it.overdue ? 'over' : 'soon';
            const stText = it.overdue ? '超期' + (-it.days) + '天' : '今日监查';
            return '<a class="todo-card mon-card todo-' + stCls + '" ' +
                'href="/project/' + projectId + '/centers/' + it.center_id + '/monitoring">' +
                '<span class="todo-bar"></span>' +
                (showCenter ? '<span class="tc-center">' + esc(it.center_no) + '中心</span>' : '') +
                '<span class="tk-main" data-tip="' + esc(it.center_name) + '" data-tip-overflow>' + esc(it.center_name) + '</span>' +
                '<span class="mon-date">' + esc(it.next_date) + '</span>' +
                '<span class="todo-status v-state v-state--' + stCls + '">' + stText + '</span>' +
                '</a>';
        }).join('');
        return list.length;
    }

    /* ---------- 今日待办 · 付款计划 ---------- */
    function payBadge(it) {
        if (it.node_type === 'custom' && it.days !== null) {
            if (it.days < 0) return { cardCls: 'todo-over', stCls: 'over', text: '超期' + (-it.days) + '天' };
            if (it.days === 0) return { cardCls: 'todo-soon', stCls: 'soon', text: '今日付款' };
            return { cardCls: 'todo-future', stCls: 'future', text: '提前' + it.days + '天' };
        }
        return { cardCls: 'todo-pay', stCls: 'pay', text: '待付款' };
    }

    function renderPayments(items, filter) {
        const f = filter || {};
        const list = items.filter((it) =>
            !f.center || String(it.center_id) === f.center);
        paintPill(els.payCenterSel, f.center ? 'on-filter' : '');
        els.payCount.textContent = '共 ' + list.length + ' 条';
        if (!list.length) {
            els.payGrid.innerHTML = '';
            return 0;
        }
        if (rail) {
            els.payGrid.innerHTML = list.map((it) => payCard(it)).join('');
            return list.length;
        }
        els.payGrid.innerHTML = list.map((it) => {
            const b = payBadge(it);
            const meta = it.node_type === 'enrollment'
                ? '<span class="pay-meta">' + it.enrolled + '/' + it.trigger_count + '例</span>'
                : '<span class="mon-date">' + esc(it.reminder_date) + '</span>';
            return '<a class="todo-card pay-card ' + b.cardCls + '" ' +
                'href="/project/' + projectId + '/centers/' + it.center_id + '/expenses">' +
                '<span class="todo-bar"></span>' +
                (showCenter ? '<span class="tc-center">' + esc(it.center_no) + '中心</span>' : '') +
                '<span class="tk-main" data-tip="' + esc(it.content) + '" data-tip-overflow>' + esc(it.content) + '</span>' +
                meta +
                '<span class="todo-status v-state v-state--' + b.stCls + '">' + b.text + '</span>' +
                '</a>';
        }).join('');
        return list.length;
    }

    /* ---------- 器械 / 药物库存 ---------- */
    function buildInvGroup(g) {
        const models = (g.models || [])
            .slice()
            .sort((a, b) => naturalCompare(a.model, b.model, INV_EMPTY_MODEL));
        let body;
        if (!g.total) {
            body = '<div class="inv-models inv-models--zero">暂无库存</div>';
        } else {
            body = '<div class="inv-models">' + models.map((m) =>
                '<div class="inv-model"><span data-tip="' + esc(m.model) + '" data-tip-overflow>' + esc(m.model) + '</span><b>' + m.stock + '</b></div>'
            ).join('') + '</div>';
        }
        let exp = '';
        if (g.exp60 > 0 || g.expired > 0) {
            const lead = g.lead_days;
            exp = '<div class="inv-exp">' +
                (g.exp60 > 0 ? '<span class="inv-exp-item is-warn" data-tip="' + lead + '天内到期（含已超期）" data-tip-tone="warn"><i></i>' + g.exp60 + '</span>' : '') +
                (g.expired > 0 ? '<span class="inv-exp-item is-danger" data-tip="已超期" data-tip-tone="danger"><i></i>' + g.expired + '</span>' : '') +
                '</div>';
        } else {
            exp = '<div class="inv-exp inv-exp--blank"></div>';
        }
        return '<div class="inv-group">' +
            '<div class="inv-g-head"><span class="inv-g-name" data-tip="' + esc(g.name) + '" data-tip-overflow>' + esc(g.name) + '</span><b>' + g.total + '</b></div>' +
            body + exp + '</div>';
    }

    /* 单药品组：剩余(已入库)为主数，下方列 待入库/散片/使用中，底部近效标记 */
    function buildDrugGroup(g) {
        const label = ((g.alias || '').trim() || ((g.name + ' ' + (g.spec || '')).trim()));
        const rows = [];
        if (g.pend > 0) rows.push({ k: '待入库', v: g.pend + ' ' + g.pack_unit });
        if (g.conv && g.loose_remain > 0) rows.push({ k: '散片', v: g.loose_remain + ' ' + (g.content_unit || '片') });
        if (g.in_use > 0) rows.push({ k: '使用中', v: String(g.in_use) });
        const body = rows.length
            ? '<div class="inv-models">' + rows.map((r) =>
                '<div class="inv-model"><span>' + esc(r.k) + '</span><b>' + esc(r.v) + '</b></div>').join('') + '</div>'
            : '<div class="inv-models inv-models--zero">无待入库 / 使用中</div>';
        let exp;
        if (g.exp_soon > 0 || g.expired > 0) {
            const lead = g.lead_days;
            exp = '<div class="inv-exp">' +
                (g.exp_soon > 0 ? '<span class="inv-exp-item is-warn" data-tip="' + lead + '天内到期（含已超期）" data-tip-tone="warn"><i></i>' + g.exp_soon + '</span>' : '') +
                (g.expired > 0 ? '<span class="inv-exp-item is-danger" data-tip="已超期" data-tip-tone="danger"><i></i>' + g.expired + '</span>' : '') +
                '</div>';
        } else {
            exp = '<div class="inv-exp inv-exp--blank"></div>';
        }
        return '<div class="inv-group">' +
            '<div class="inv-g-head"><span class="inv-g-name" data-tip="' + esc(label) + '" data-tip-overflow>' + esc(label) + '</span><b>' + g.in_qty + '</b></div>' +
            body + exp + '</div>';
    }

    /* countMode：centers=按中心计数；其余按单中心组数/种数计数 */
    function renderInventory(centers, countMode) {
        let n = 0;
        if (countMode === 'centers') n = centers.length;
        else if (centers.length) n = supplyMode === 'drug' ? centers[0].drugs.length : centers[0].streams.length;
        if (els.invCount) {
            els.invCount.textContent = n
                ? '共 ' + n + (countMode === 'centers' ? ' 家中心' : (supplyMode === 'drug' ? ' 种' : ' 组'))
                : '';
        }
        els.invGrid.innerHTML = '';
        centers.forEach((c) => {
            const card = document.createElement('a');
            if (supplyMode === 'drug') {
                card.href = '/project/' + projectId + '/centers/' + c.id + '/drugs';
                if (!c.drugs.length) {
                    card.className = 'inv-card inv-card--empty';
                    card.innerHTML =
                        '<span class="inv-cno">' + esc(c.center_no) + '</span>' +
                        '<span class="inv-cname" data-tip="' + esc(c.center_name) + '" data-tip-overflow>' + esc(c.center_name) + '</span>' +
                        '<span class="inv-total">总剩余 <b>0</b></span>' +
                        '<span class="inv-nostream">未建药品</span>';
                    els.invGrid.appendChild(card);
                    return;
                }
                const total = c.drugs.reduce((s, g) => s + g.in_qty, 0);
                const expired = c.drugs.reduce((s, g) => s + g.expired, 0);
                const exp60 = c.drugs.reduce((s, g) => s + g.exp_soon, 0);
                const risk = expired > 0 ? ' is-danger' : (exp60 > 0 ? ' is-warn' : '');
                card.className = 'inv-card' + risk;
                card.style.setProperty('--cols', c.drugs.length);
                card.innerHTML =
                    '<div class="inv-card-head">' +
                    '  <span class="inv-cno">' + esc(c.center_no) + '</span>' +
                    '  <span class="inv-cname" data-tip="' + esc(c.center_name) + '" data-tip-overflow>' + esc(c.center_name) + '</span>' +
                    '  <span class="inv-total">总剩余 <b>' + total + '</b></span>' +
                    '</div>' +
                    '<div class="inv-groups">' + c.drugs.map(buildDrugGroup).join('') + '</div>';
                els.invGrid.appendChild(card);
                return;
            }
            card.href = '/project/' + projectId + '/centers/' + c.id + '/devices';
            if (!c.streams.length) {
                /* 从未建流水：窄卡淡底 */
                card.className = 'inv-card inv-card--empty';
                card.innerHTML =
                    '<span class="inv-cno">' + esc(c.center_no) + '</span>' +
                    '<span class="inv-cname" data-tip="' + esc(c.center_name) + '" data-tip-overflow>' + esc(c.center_name) + '</span>' +
                    '<span class="inv-total">总库存 <b>0</b></span>' +
                    '<span class="inv-nostream">未建流水</span>';
                els.invGrid.appendChild(card);
                return;
            }
            const total = c.streams.reduce((s, g) => s + g.total, 0);
            const expired = c.streams.reduce((s, g) => s + g.expired, 0);
            const exp60 = c.streams.reduce((s, g) => s + g.exp60, 0);
            const risk = expired > 0 ? ' is-danger' : (exp60 > 0 ? ' is-warn' : '');
            card.className = 'inv-card' + risk;
            card.style.setProperty('--cols', c.streams.length);
            card.innerHTML =
                '<div class="inv-card-head">' +
                '  <span class="inv-cno">' + esc(c.center_no) + '</span>' +
                '  <span class="inv-cname" data-tip="' + esc(c.center_name) + '" data-tip-overflow>' + esc(c.center_name) + '</span>' +
                '  <span class="inv-total">总库存 <b>' + total + '</b></span>' +
                '</div>' +
                '<div class="inv-groups">' + c.streams.map(buildInvGroup).join('') + '</div>';
            els.invGrid.appendChild(card);
        });
    }

    /* ---------- 卡片点击 ---------- */
    function bindRailKeys(grid) {
        grid.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            const card = e.target.closest('.todo-card');
            if (!card) return;
            e.preventDefault();
            card.click();
        });
    }
    if (rail) {
        if (els.myTodoGrid) {
            els.myTodoGrid.addEventListener('click', (e) => {
                const card = e.target.closest('.todo-card');
                if (!card) return;
                const item = myTodoItems.find((x) => String(x.id) === card.dataset.todoId);
                if (item) openMyTodo(item);
            });
            bindRailKeys(els.myTodoGrid);
        }
        if (els.todoGrid) {
            els.todoGrid.addEventListener('click', (e) => {
                const card = e.target.closest('.todo-card');
                if (!card) return;
                const item = todoItems.find((x) => String(x.visit_record_id) === card.dataset.vid);
                if (item) openFollowupModal(item, { complete: true });
            });
            bindRailKeys(els.todoGrid);
        }
        if (els.trackerGrid) {
            els.trackerGrid.addEventListener('click', (e) => {
                const card = e.target.closest('.todo-card');
                if (!card) return;
                const type = card.dataset.type;
                const id = Number(card.dataset.id);
                const item = trackerItems.find((x) => x.type === type && x.id === id);
                if (item) openTrackerModal(item);
            });
            bindRailKeys(els.trackerGrid);
        }
    } else {
        if (els.todoGrid) {
            els.todoGrid.addEventListener('click', (e) => {
                const btn = e.target.closest('.tc-act');
                if (!btn) return;
                const vid = Number(btn.dataset.vid);
                const item = todoItems.find((x) => x.visit_record_id === vid);
                if (item) openFollowupModal(item);
            });
        }
        if (els.trackerGrid) {
            els.trackerGrid.addEventListener('click', (e) => {
                const btn = e.target.closest('.tc-act');
                if (!btn) return;
                const sep = btn.dataset.key.indexOf(':');
                const type = btn.dataset.key.slice(0, sep);
                const id = Number(btn.dataset.key.slice(sep + 1));
                const item = trackerItems.find((x) => x.type === type && x.id === id);
                if (item) openTrackerModal(item);
            });
        }
    }

    return {
        renderTodo, renderMyTodos, renderTrackers, renderMonitoring, renderPayments, renderInventory,
        buildInvGroup, buildDrugGroup, dayCard, dayListHtml, dayStatusOf,
        trackerDisplayEntries, trackerStatusOf,
        openFollowupModal, openTrackerModal,
        registerDoneTarget, bindDoneEvents, markTips,
        doneItems: () => doneStore.items.slice(),
        doneRowsHtml, noteFollowupDone, notePayDone, noteManualChanged,
        refreshDone,
    };
}
