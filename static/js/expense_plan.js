/* 中心配置 · 付款计划 Tab：入组比例付款 + 自定义时间提醒
   - 入组比例表格：付款内容/比例/触发人数/当前入组/状态/操作
   - 自定义时间表格：付款内容/提醒日期/提前提醒/状态/操作
   - 待付款节点旁有"登记付款"按钮跳转费用页
   - 状态徽章：🔔待付款 / ✓已完成 / 未达到 / 未到提醒时间
   - 节点增删改后通知中心概览刷新右栏付款计划待办 */
(function () {
    const page = document.querySelector('.cs-plan');
    if (!page) return;
    const PROJECT_ID = Number(page.dataset.project);
    const CENTER_ID = Number(page.dataset.center);
    const enrListEl = document.getElementById('exp-enr-list');
    const cusListEl = document.getElementById('exp-cus-list');
    const enrEmptyEl = document.getElementById('exp-enr-empty');
    const cusEmptyEl = document.getElementById('exp-cus-empty');
    const countEl = document.getElementById('exp-plan-count');
    const enrollBar = document.getElementById('exp-enroll-bar');
    const enrAddBtn = document.getElementById('exp-enr-add');
    const cusAddBtn = document.getElementById('exp-cus-add');

    let nodes = [];
    let enrolled = 0;
    let planned = null;
    let editingType = null; // 'enrollment' or 'custom'

    function statusBadge(status) {
        let cls = 'exp-status--wait';
        let text = status;
        if (status === '待付款') { cls = 'exp-status--pending'; text = '🔔 ' + status; }
        else if (status === '已完成') { cls = 'exp-status--done'; text = '✓ ' + status; }
        return '<span class="exp-status ' + cls + '">' + esc(text) + '</span>';
    }

    function textCell(v, cls) {
        const td = document.createElement('td');
        td.className = 'cd-cell' + (cls ? ' ' + cls : '');
        if (v != null && v !== '') {
            td.textContent = v;
            td.dataset.tip = v;
            td.setAttribute('data-tip-overflow', '');
        }
        else { td.innerHTML = '<span class="cd-empty">—</span>'; }
        return td;
    }

    function buildEnrRow(n) {
        const tr = document.createElement('tr');
        tr.className = 'cd-row';
        CraTable.bindEditRow(tr, () => openEnrForm(n), '编辑入组比例付款：' + n.content);
        tr.appendChild(textCell(n.content));
        tr.appendChild(textCell((n.ratio || 0) + '%'));
        tr.appendChild(textCell(n.trigger_count != null ? n.trigger_count + '例' : '—'));
        tr.appendChild(textCell((n.enrolled != null ? n.enrolled : enrolled) + '例'));
        const stTd = document.createElement('td');
        stTd.className = 'cd-cell';
        stTd.innerHTML = statusBadge(n.status);
        tr.appendChild(stTd);
        const actTd = document.createElement('td');
        actTd.className = 'cd-cell cd-cell--actions exp-act-cell';
        const editBtn = document.createElement('button');
        editBtn.className = 'btn btn-link btn-sm cm-act-btn';
        editBtn.textContent = '编辑';
        editBtn.addEventListener('click', () => openEnrForm(n));
        actTd.appendChild(editBtn);
        if (n.status === '待付款') {
            const payBtn = document.createElement('button');
            payBtn.className = 'btn btn-link btn-sm cm-act-btn';
            payBtn.textContent = '登记付款';
            payBtn.addEventListener('click', () => {
                location.href = '/project/' + PROJECT_ID + '/centers/' + CENTER_ID + '/expenses?form=1&node=' + n.id;
            });
            actTd.appendChild(payBtn);
        }
        const delBtn = document.createElement('button');
        delBtn.className = 'btn btn-link btn-sm cm-act-btn cm-act-btn--danger';
        delBtn.textContent = '删除';
        armButton(delBtn, async () => {
            try {
                await api('DELETE', '/api/expenses/plan/' + n.id);
                notifySaved();
            } catch (err) { alert(err.message); }
        }, '确认删除');
        actTd.appendChild(delBtn);
        tr.appendChild(actTd);
        return tr;
    }

    function buildCusRow(n) {
        const tr = document.createElement('tr');
        tr.className = 'cd-row';
        CraTable.bindEditRow(tr, () => openCusForm(n), '编辑时间提醒：' + n.content);
        tr.appendChild(textCell(n.content));
        tr.appendChild(textCell(n.reminder_date, 'exp-date-cell'));
        tr.appendChild(textCell(n.advance_days ? '提前' + n.advance_days + '天' : '不提前'));
        const stTd = document.createElement('td');
        stTd.className = 'cd-cell';
        stTd.innerHTML = statusBadge(n.status);
        tr.appendChild(stTd);
        const actTd = document.createElement('td');
        actTd.className = 'cd-cell cd-cell--actions exp-act-cell';
        const editBtn = document.createElement('button');
        editBtn.className = 'btn btn-link btn-sm cm-act-btn';
        editBtn.textContent = '编辑';
        editBtn.addEventListener('click', () => openCusForm(n));
        actTd.appendChild(editBtn);
        if (n.status === '待付款') {
            const payBtn = document.createElement('button');
            payBtn.className = 'btn btn-link btn-sm cm-act-btn';
            payBtn.textContent = '登记付款';
            payBtn.addEventListener('click', () => {
                location.href = '/project/' + PROJECT_ID + '/centers/' + CENTER_ID + '/expenses?form=1&node=' + n.id;
            });
            actTd.appendChild(payBtn);
        }
        const delBtn = document.createElement('button');
        delBtn.className = 'btn btn-link btn-sm cm-act-btn cm-act-btn--danger';
        delBtn.textContent = '删除';
        armButton(delBtn, async () => {
            try {
                await api('DELETE', '/api/expenses/plan/' + n.id);
                notifySaved();
            } catch (err) { alert(err.message); }
        }, '确认删除');
        actTd.appendChild(delBtn);
        tr.appendChild(actTd);
        return tr;
    }

    function renderEnrollBar() {
        enrollBar.innerHTML =
            '<span>计划入组：<span class="exp-enroll-num">' + (planned != null ? planned + '例' : '—') + '</span></span>' +
            '<span>当前入组：<span class="exp-enroll-num">' + enrolled + '例</span></span>';
    }

    function render() {
        const enrNodes = nodes.filter((n) => n.node_type === 'enrollment');
        const cusNodes = nodes.filter((n) => n.node_type === 'custom');
        enrListEl.innerHTML = '';
        enrNodes.forEach((n) => enrListEl.appendChild(buildEnrRow(n)));
        enrEmptyEl.hidden = enrNodes.length > 0;
        cusListEl.innerHTML = '';
        cusNodes.forEach((n) => cusListEl.appendChild(buildCusRow(n)));
        cusEmptyEl.hidden = cusNodes.length > 0;
        countEl.textContent = nodes.length ? '共 ' + nodes.length + ' 个付款节点' : '';
    }

    async function load() {
        const data = await api('GET', '/api/projects/' + PROJECT_ID + '/expenses/plan?center_id=' + CENTER_ID);
        nodes = data.nodes || [];
        enrolled = data.enrolled || 0;
        planned = data.planned;
        renderEnrollBar();
        render();
    }

    function notifySaved() {
        document.dispatchEvent(new CustomEvent('quick:saved', { detail: { module: 'expense' } }));
    }

    /* 费用记录新增/变更（含档案快捷录入）后重拉节点，状态随付款记录刷新 */
    document.addEventListener('quick:saved', (e) => {
        if (e.detail && e.detail.module === 'expense') {
            load().catch((err) => setMsg(countEl, err.message, 'error'));
        }
    });

    function openEnrForm(node) {
        const editing = !!node;
        openModal(editing ? '编辑入组比例付款' : '添加入组比例付款', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form ui-form--2">' +
                CraForm.field('付款内容', CraForm.text('content', editing ? node.content : '',
                    '如 入组25%款'), 'full') +
                CraForm.field('入组比例（%）',
                    '<input type="number" class="input input-sm" data-k="ratio" min="1" max="100" ' +
                    'placeholder="1~100" value="' + esc(editing ? node.ratio : '') + '">') +
                '</div>';
            const fContent = body.querySelector('[data-k="content"]');
            const fRatio = body.querySelector('[data-k="ratio"]');
            fContent.maxLength = 100;
            fContent.focus();

            return async () => {
                if (!fContent.value.trim()) { ctx.setMsg('请填写付款内容', 'error'); fContent.focus(); return; }
                const ratio = parseInt(fRatio.value, 10);
                if (!Number.isInteger(ratio) || ratio < 1 || ratio > 100) { ctx.setMsg('入组比例需为 1~100', 'error'); fRatio.focus(); return; }
                const payload = {
                    center_id: CENTER_ID,
                    node_type: 'enrollment',
                    content: fContent.value.trim(),
                    ratio: ratio,
                };
                ctx.disableSave(true);
                try {
                    if (editing) await api('PUT', '/api/expenses/plan/' + node.id, payload);
                    else await api('POST', '/api/projects/' + PROJECT_ID + '/expenses/plan', payload);
                    ctx.close();
                    notifySaved();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    function openCusForm(node) {
        const editing = !!node;
        openModal(editing ? '编辑时间提醒' : '添加时间提醒', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form ui-form--2">' +
                CraForm.field('付款内容', CraForm.text('content', editing ? node.content : '',
                    '如 随访结束款 / 结题款'), 'full') +
                CraForm.field('提醒日期', CraForm.date('reminder_date',
                    editing ? node.reminder_date : new Date().toISOString().slice(0, 10))) +
                CraForm.field('提前提醒（天）',
                    '<input type="number" class="input input-sm" data-k="advance_days" min="0" max="365" ' +
                    'placeholder="0~365" value="' + esc(editing ? node.advance_days : 0) + '">') +
                '</div>';
            const fContent = body.querySelector('[data-k="content"]');
            const fRdate = body.querySelector('[data-k="reminder_date"]');
            const fAdv = body.querySelector('[data-k="advance_days"]');
            fContent.maxLength = 100;
            fContent.focus();

            return async () => {
                if (!fContent.value.trim()) { ctx.setMsg('请填写付款内容', 'error'); fContent.focus(); return; }
                if (!fRdate.value) { ctx.setMsg('请选择提醒日期', 'error'); fRdate.focus(); return; }
                const adv = parseInt(fAdv.value, 10) || 0;
                const payload = {
                    center_id: CENTER_ID,
                    node_type: 'custom',
                    content: fContent.value.trim(),
                    reminder_date: fRdate.value,
                    advance_days: adv,
                };
                ctx.disableSave(true);
                try {
                    if (editing) await api('PUT', '/api/expenses/plan/' + node.id, payload);
                    else await api('POST', '/api/projects/' + PROJECT_ID + '/expenses/plan', payload);
                    ctx.close();
                    notifySaved();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    enrAddBtn.addEventListener('click', () => openEnrForm(null));
    cusAddBtn.addEventListener('click', () => openCusForm(null));

    load().catch((err) => setMsg(countEl, err.message, 'error'));
})();
