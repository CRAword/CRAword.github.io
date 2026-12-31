/* 自定义任务（日志 / 待办）表单：首页周日志内嵌编辑、首页与中心待办卡弹窗共用。
   内嵌时 ctx 没有 foot（日期由所在格子决定，动作走编辑器保存按钮）；
   弹窗时底部提供「存为日志 / 存为待办 / 完成为日志 / 删除」动作。
   保存后派发 manual:changed，两页「今日已完成」账本据此增记或撤回。 */
(function () {
    const MANUAL_TASK_GROUPS = [
        ['流程与合规', ['立项', '伦理初审', '合同签署', '启动', '稽查/检查准备', 'CAPA整改']],
        ['数据与文件', ['数据核查', '文件整理', '资料核对', '文件撰写', '文件审核', '影像处理', '邮件与系统处理']],
        ['会议与沟通', ['项目会议', '中心沟通', '问题跟进', '问题回复']],
        ['培训与学习', ['培训', '方案学习', '内部学习']],
        ['物资与其他', ['样本/物资跟进', '费用报销', '其他']],
    ];
    const LOG_PROJ_KEY = 'cra_home_log_pid';

    /* 首页轻提示：保存过去日期的待办后说明它落在今日待办 */
    function flashNotice(text) {
        let el = document.getElementById('hm-flash');
        if (!el) {
            el = document.createElement('div');
            el.id = 'hm-flash';
            el.className = 'hm-flash';
            document.body.appendChild(el);
        }
        el.textContent = text;
        el.classList.add('is-on');
        clearTimeout(flashNotice.timer);
        flashNotice.timer = setTimeout(function () { el.classList.remove('is-on'); }, 3200);
    }
    function isoDiffDays(a, b) {
        const p = String(a).split('-').map(Number);
        const q = String(b).split('-').map(Number);
        return Math.round((Date.UTC(p[0], p[1] - 1, p[2]) - Date.UTC(q[0], q[1] - 1, q[2])) / 86400000);
    }
    function projNameLabel(p) {
        const code = p.scheme_code || '';
        return (p.type_tag || '') + ' ' + (p.short_name || '') + (code ? ' ' + code : '');
    }

    async function loadCenters(pid) {
        const data = await api('GET', '/api/projects/' + pid + '/centers');
        return (data.centers || []).slice().sort(function (a, b) {
            return String(a.center_no).localeCompare(String(b.center_no), 'zh-Hans-CN', { numeric: true });
        });
    }

    async function fetchProjects() {
        try {
            const data = await api('GET', '/api/home/task-logs?week_start=' + todayStr());
            return data.projects || [];
        } catch (e) {
            return [];
        }
    }

    /* 台账条目附项目标识：表单里选中的项目优先，其次沿用条目自带 */
    function projMetaOf(row, projects) {
        const r = row || {};
        const p = projects.find(function (x) { return x.id === r.project_id; }) || {};
        return Object.assign({}, r, {
            project_letter: p.letter || r.project_letter || '',
            project_name: p.short_name || r.project_name || '',
            type_tag: p.type_tag || r.type_tag || '',
            scheme_code: p.scheme_code || r.scheme_code || '',
        });
    }

    function emit(kind, action, item, previous) {
        document.dispatchEvent(new CustomEvent('manual:changed', {
            detail: {
                kind: kind, action: action,
                item: item, previous: previous || null,
            },
        }));
    }

    function mount(body, ctx, date, item, projects) {
        const isEdit = !!item;
        /* 默认归属上一回补记的项目；无效则取第一个项目 */
        let pid = isEdit ? item.project_id : null;
        if (!isEdit) {
            let saved = null;
            try { saved = Number(localStorage.getItem(LOG_PROJ_KEY)); } catch (e) { /* 忽略 */ }
            pid = projects.some(function (p) { return p.id === saved; })
                ? saved : projects[0].id;
        }
        let selectedType = isEdit ? (item.task_type || '自定义任务') : null;
        const state0 = isEdit ? (item.status || 'log') : 'log';
        const canEditDates = !!ctx.foot;
        const kind = canEditDates ? 'todo' : 'log';
        const dateFields = canEditDates
            ? CraForm.field(
                  isEdit ? (state0 === 'todo' ? '到期日' : '日志日期') : '日期',
                  CraForm.date('log_date', isEdit ? (item.log_date || '') : date)) +
              (isEdit && state0 === 'todo'
                  ? CraForm.field('完成日期', CraForm.date('done_date', todayStr()))
                  : '')
            : '';
        let projField = '';
        if (isEdit) {
            const p = projects.find(function (x) { return x.id === item.project_id; });
            const src = p || { letter: item.project_letter || '', type_tag: item.type_tag || '',
                               short_name: item.project_name || '', scheme_code: item.scheme_code || '' };
            const label = projNameLabel(src);
            projField = CraForm.field('归属项目',
                '<div class="hm-mt-proj"><span class="rn">' +
                esc(src.letter) + '</span>' +
                '<span class="nm" data-tip="' + esc(label) + '" data-tip-overflow>' + esc(label) + '</span></div>');
        } else {
            const projectOptions = projects.map(function (p) {
                return { value: p.id, label: (p.letter || '') + ' ' + projNameLabel(p) };
            });
            projField = CraForm.field('归属项目',
                CraForm.select('project_id', projectOptions, pid, false));
        }
        body.innerHTML =
            '<div class="ui-form ui-form--1">' +
            projField +
            CraForm.field('任务类型',
                '<button type="button" class="ov-mt-typefield" title="点击选择或输入任务类型">' +
                '<span class="ov-mt-typeval"></span><span class="ov-mt-typeph">自定义任务</span>' +
                '<span class="ov-mt-typecaret">▾</span></button>' +
                '<div class="ov-mt-panel">' +
                CraForm.text('type_search', '', '筛选预设，或直接输入自定义类型…') +
                '<div class="ov-mt-groups"></div>' +
                '</div>') +
            CraForm.field('所属中心', CraForm.select('center_id', [], '', '全中心')) +
            CraForm.field('任务名称', CraForm.text('task_name',
                isEdit ? item.task_name : '', '例如 整理研究者文件')) +
            CraForm.field('备注', CraForm.textarea('remark',
                isEdit ? item.remark : '', '可自由换行填写（选填）', 3)) +
            dateFields +
            '</div>';

        const projSel = body.querySelector('[data-k="project_id"]');
        const typeField = body.querySelector('.ov-mt-typefield');
        const typeVal = body.querySelector('.ov-mt-typeval');
        const typePh = body.querySelector('.ov-mt-typeph');
        const panel = body.querySelector('.ov-mt-panel');
        const search = body.querySelector('[data-k="type_search"]');
        const groupsEl = body.querySelector('.ov-mt-groups');
        const centerSel = body.querySelector('[data-k="center_id"]');
        const nameInput = body.querySelector('[data-k="task_name"]');
        const remarkEl = body.querySelector('[data-k="remark"]');
        const dateEl = body.querySelector('[data-k="log_date"]');
        const doneEl = body.querySelector('[data-k="done_date"]');
        search.classList.add('ov-mt-search');
        search.maxLength = 30;
        nameInput.maxLength = 100;
        CraForm.autoGrow(body);

        function refreshTypeField() {
            if (selectedType) { typeVal.textContent = selectedType; typePh.hidden = true; }
            else { typeVal.textContent = ''; typePh.hidden = false; }
        }
        function chipHtml(label, value, isSelected, extraCls) {
            return '<button type="button" class="ov-mt-chip' + (extraCls ? ' ' + extraCls : '') +
                (isSelected ? ' is-selected' : '') + '" data-value="' + esc(value) + '">' +
                esc(label) + (isSelected ? '<i class="ov-mt-check">✓</i>' : '') + '</button>';
        }
        function renderChips(kw) {
            let h = '';
            if (!kw || '自定义任务'.indexOf(kw) >= 0) {
                h += '<div class="ov-mt-chips ov-mt-chips--top">' +
                    chipHtml('自定义任务', '__default__', selectedType === null) + '</div>';
            }
            let anyHit = false;
            MANUAL_TASK_GROUPS.forEach(function (g) {
                const hits = kw ? g[1].filter(function (o) { return o.indexOf(kw) >= 0; }) : g[1];
                if (!hits.length) return;
                anyHit = true;
                h += '<div class="ov-mt-group"><div class="ov-mt-glabel">' + esc(g[0]) + '</div>' +
                    '<div class="ov-mt-chips">';
                hits.forEach(function (o) { h += chipHtml(o, o, selectedType === o); });
                h += '</div></div>';
            });
            if (kw && !anyHit) {
                h += '<div class="ov-mt-chips">' +
                    chipHtml('＋ 使用「' + kw + '」', '__use__', false, 'ov-mt-chip--use') + '</div>';
            }
            groupsEl.innerHTML = h;
        }

        typeField.addEventListener('click', function () {
            const open = !panel.classList.contains('is-open');
            panel.classList.toggle('is-open', open);
            typeField.classList.toggle('is-open', open);
            if (open) { search.value = ''; renderChips(''); search.focus(); }
        });
        search.addEventListener('input', function () { renderChips(search.value.trim()); });
        search.addEventListener('keydown', function (e) {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            e.stopPropagation();
            const kw = search.value.trim();
            if (!kw) return;
            let exact = null;
            MANUAL_TASK_GROUPS.forEach(function (g) {
                g[1].forEach(function (o) { if (o === kw) exact = o; });
            });
            selectedType = exact || kw;
            search.value = '';
            refreshTypeField();
            renderChips('');
        });
        groupsEl.addEventListener('click', function (e) {
            const chip = e.target.closest('.ov-mt-chip');
            if (!chip) return;
            const v = chip.dataset.value;
            if (v === '__default__') selectedType = null;
            else if (v === '__use__') selectedType = search.value.trim() || selectedType;
            else selectedType = v;
            search.value = '';
            refreshTypeField();
            renderChips('');
        });

        /* 中心下拉：跟随项目切换，带竞态令牌避免慢请求覆盖新项目 */
        let centerToken = 0;
        function reloadCenters(keepValue) {
            const token = ++centerToken;
            centerSel.innerHTML = '<option value="">全中心</option>';
            loadCenters(pid).then(function (list) {
                if (token !== centerToken) return;
                list.forEach(function (c) {
                    const opt = document.createElement('option');
                    opt.value = c.id;
                    opt.textContent = c.center_no + '中心';
                    centerSel.appendChild(opt);
                });
                if (keepValue) centerSel.value = String(keepValue);
            }).catch(function () { /* 中心加载失败不阻塞保存 */ });
        }
        reloadCenters(isEdit && item.center_id ? item.center_id : null);
        if (projSel) {
            projSel.addEventListener('change', function () {
                pid = Number(projSel.value);
                reloadCenters(null);
            });
        }

        if (isEdit) {
            nameInput.value = item.task_name || '';
            remarkEl.value = item.remark || '';
        }
        refreshTypeField();
        renderChips('');

        const actionBtns = [];
        function markBusy(busy) {
            actionBtns.forEach(function (b) { b.disabled = !!busy; });
            if (!ctx.foot) ctx.disableSave(busy);
        }
        const submit = async function (action) {
            const taskName = CraForm.value(body, 'task_name');
            if (!taskName) { ctx.setMsg('请填写任务名称', 'error'); nameInput.focus(); return; }
            let logDate = isEdit ? (item.log_date || date) : date;
            let state = isEdit ? state0 : 'log';
            if (action === 'delete') {
                markBusy(true);
                try {
                    await api('DELETE', '/api/task-logs/' + item.id);
                    ctx.close();
                    emit(kind, 'delete', projMetaOf(item, projects), projMetaOf(item, projects));
                } catch (err) {
                    ctx.setMsg(err.message || '删除失败', 'error');
                    markBusy(false);
                }
                return;
            }
            if (canEditDates) {
                if (state0 === 'todo') {
                    const due = CraForm.value(body, 'log_date');
                    if (!due) { ctx.setMsg('请填写到期日', 'error'); dateEl.focus(); return; }
                    if (action === 'complete') {
                        const done = CraForm.value(body, 'done_date');
                        if (!done) { ctx.setMsg('请填写完成日期', 'error'); doneEl.focus(); return; }
                        logDate = done;
                        state = 'log';
                    } else {
                        logDate = due;
                        state = 'todo';
                    }
                } else {
                    const d = CraForm.value(body, 'log_date');
                    if (!d) {
                        ctx.setMsg(isEdit ? '请填写日志日期' : '请填写日期', 'error');
                        dateEl.focus();
                        return;
                    }
                    logDate = d;
                    state = action === 'todo' ? 'todo' : 'log';
                }
            }
            const centerId = CraForm.value(body, 'center_id');
            const payload = {
                task_type: selectedType || '自定义任务',
                center_id: centerId ? Number(centerId) : null,
                task_name: taskName,
                remark: remarkEl.value,
                log_date: logDate,
                state: state,
            };
            markBusy(true);
            try {
                let resp;
                if (isEdit) {
                    resp = await api('PUT', '/api/task-logs/' + item.id, payload);
                } else {
                    resp = await api('POST', '/api/projects/' + pid + '/task-logs', payload);
                    try { localStorage.setItem(LOG_PROJ_KEY, String(pid)); } catch (e) { /* 忽略 */ }
                    if (state === 'todo' && ctx.foot) {
                        const over = -isoDiffDays(logDate, fmtDateOf(new Date()));
                        flashNotice(over > 0
                            ? '已加入今日待办 · 超期' + over + '天'
                            : '已加入今日待办');
                    }
                }
                ctx.close();
                emit(kind, isEdit ? 'save' : 'create',
                    projMetaOf(resp && resp.item, projects),
                    isEdit ? projMetaOf(item, projects) : null);
            } catch (err) {
                ctx.setMsg(err.message || '保存失败', 'error');
                markBusy(false);
            }
        };

        if (ctx.foot) {
            ctx.saveBtn.style.display = 'none';
            const addBtn = function (label, cls, fn) {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'btn ' + cls + ' btn-sm ov-mt-act';
                b.textContent = label;
                if (fn) b.addEventListener('click', fn);
                ctx.foot.insertBefore(b, ctx.msgEl);
                actionBtns.push(b);
                return b;
            };
            if (!isEdit) {
                addBtn('存为日志', 'btn-ghost', function () { submit('log'); });
                addBtn('存为待办', 'btn-primary', function () { submit('todo'); });
            } else if (state0 === 'todo') {
                const del = addBtn('删除', 'btn-ghost ov-mt-del');
                armButton(del, function () { submit('delete'); });
                addBtn('保存待办', 'btn-ghost', function () { submit('todo'); });
                addBtn('完成为日志', 'btn-primary', function () { submit('complete'); });
            } else {
                const del = addBtn('删除', 'btn-ghost ov-mt-del');
                armButton(del, function () { submit('delete'); });
                addBtn('改为待办', 'btn-ghost', function () { submit('todo'); });
                addBtn('保存', 'btn-primary', function () { submit('log'); });
            }
        }
        return submit;
    }

    /* 弹窗打开：编辑待办/日志，或新增（date 决定默认日期）。 */
    async function open(item, opts) {
        const o = opts || {};
        const isEdit = !!item;
        const projects = o.projects || await fetchProjects();
        if (!isEdit && !projects.length) {
            alert('请先创建项目');
            return;
        }
        const date = o.date || todayStr();
        const title = isEdit
            ? ((item.status || 'log') === 'todo' ? '编辑待办' : '编辑日志')
            : ('新增日志/待办 · ' + date);
        openModal(title, function (body, ctx) {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            const submit = mount(body, ctx, date, item, projects);
            return function () { return submit(); };
        });
    }

    function fmtDateOf(d) {
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
            '-' + String(d.getDate()).padStart(2, '0');
    }

    window.ManualTodoForm = {
        mount: mount,
        open: open,
        fetchProjects: fetchProjects,
    };
})();
