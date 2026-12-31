/* 年审 / 仪器设备 / 自定义追踪 / GCP 共用逻辑。
   项目层弹窗与中心「追踪与预警」页传入项目、中心列表、默认中心和刷新回调；
   状态圆点、提醒日就地编辑、新增/编辑表单由本模块统一提供。
   cfg = { projectId, getCenters(), defaultCenterId, reload(), render() }
   defaultCenterId 为数字时新增表单默认选中该中心（中心页）；为 null 时留空（项目页）。 */
function createTrackingKit(cfg) {
    const projectId = cfg.projectId;
    const getCenters = cfg.getCenters;
    const defaultCenterId = cfg.defaultCenterId == null ? null : Number(cfg.defaultCenterId);
    const reload = cfg.reload || function () {};
    const render = cfg.render || function () {};

    function centers() {
        return getCenters() || [];
    }

    function cellText(v) {
        return v ? esc(v) : '<span class="cd-empty">—</span>';
    }

    /* 状态圆点：到期日 + 提前提醒天数 */
    function statusInfo(dueDate, remDays) {
        if (!dueDate) return { cls: 'trk-dot--ok', tip: '未设置到期日' };
        const now = new Date();
        now.setHours(0, 0, 0, 0);
        const due = new Date(dueDate + 'T00:00:00');
        const diff = Math.round((due - now) / 86400000);
        if (diff < 0) return { cls: 'trk-dot--exp', tip: '已过期 ' + (-diff) + ' 天' };
        if (diff <= (remDays || 0)) return { cls: 'trk-dot--warn', tip: '距到期 ' + diff + ' 天' };
        return { cls: 'trk-dot--ok', tip: '距到期 ' + diff + ' 天' };
    }

    function dueCell(dueDate, remDays) {
        const s = statusInfo(dueDate, remDays);
        const tone = s.cls === 'trk-dot--exp' ? ' data-tip-tone="danger"' :
            s.cls === 'trk-dot--warn' ? ' data-tip-tone="warn"' : '';
        return cellText(dueDate) +
            '<span class="trk-dot ' + s.cls + '" data-tip="' + esc(s.tip) + '"' + tone + '></span>';
    }

    function centerById(id) {
        return id ? centers().find((x) => x.id === id) : null;
    }

    function centerNameOf(id) {
        const c = centerById(id);
        return c ? c.center_name : '';
    }

    /* 中心下拉：年审/仪器必须选中心；自定义追踪允许「全项目」 */
    function centerOptionsHtml(selectedId, allowAll) {
        let html = allowAll ? '<option value="">全项目</option>' : '<option value="">选择中心</option>';
        centers().forEach((c) => {
            html += '<option value="' + c.id + '"' + (c.id === selectedId ? ' selected' : '') + '>' +
                esc(c.center_no) + '</option>';
        });
        return html;
    }

    function reminderUrl(kind, item) {
        if (kind === 'gcp') return '/api/investigators/' + item.investigator_id;
        if (kind === 'ethics') return '/api/ethics-reviews/' + item.id;
        if (kind === 'equipment') return '/api/equipment/' + item.id;
        return '/api/custom/' + item.id;
    }

    /* 提醒日就地编辑：点击「提前 N 天」→ number input，回车/失焦保存 */
    function bindReminderEdit(td, item, kind) {
        const k = kind || item.kind || 'custom';
        const val = td.querySelector('.trk-rem-val');
        if (!val) return;
        val.addEventListener('click', (e) => {
            e.stopPropagation();
            const edit = document.createElement('span');
            edit.className = 'trk-rem-edit';
            edit.innerHTML = '<input type="number" class="input input-sm" min="0" max="3650" value="' +
                (item.reminder_days || 0) + '"><em>天</em>';
            td.appendChild(edit);
            val.hidden = true;
            const inp = edit.querySelector('input');
            inp.focus();
            inp.select();

            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                edit.remove();
                val.hidden = false;
                render();
            };
            const save = async () => {
                const n = parseInt(inp.value, 10);
                if (!Number.isInteger(n) || n < 0 || n > 3650 || n === item.reminder_days) { finish(); return; }
                if (done) return;
                done = true;
                try {
                    const res = await api('PUT', reminderUrl(k, item), { reminder_days: n });
                    if (k === 'gcp') { await reload(); }
                    else { Object.assign(item, res.item); render(); }
                } catch (err) {
                    alert(err.message);
                    finish();
                }
            };
            inp.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') { e.preventDefault(); save(); }
                else if (e.key === 'Escape') finish();
            });
            inp.addEventListener('blur', save);
        });
    }

    function bindCenterPicker(cSel, fCName) {
        cSel.addEventListener('change', () => {
            fCName.value = cSel.value ? centerNameOf(Number(cSel.value)) : '';
        });
    }

    /* ---------------- 伦理年审表单 ---------------- */
    function openEthicsForm(item) {
        const editing = !!item;
        openModal(editing ? '编辑年审记录' : '新增年审记录', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            const centerOptions = centers().map((c) => ({ value: c.id, label: c.center_no }));
            body.innerHTML = '<div class="ui-form ui-form--2">' +
                CraForm.field('中心号', CraForm.select('center_id', centerOptions,
                    editing ? item.center_id : defaultCenterId, '选择中心')) +
                CraForm.field('中心名称', CraForm.text('center_name', '', '选择中心号后自动带出')) +
                CraForm.field('审查年度',
                    '<input type="number" class="input input-sm" data-k="review_year" min="2000" max="2100" placeholder="如 2026">') +
                CraForm.field('年审批号', CraForm.text('approval_no', '', '可留空')) +
                CraForm.field('到期日', CraForm.date('due_date', '')) +
                CraForm.field('提醒日（天）',
                    '<input type="number" class="input input-sm" data-k="reminder_days" min="0" max="3650" value="60">') +
                '</div>';
            const cSel = body.querySelector('[data-k="center_id"]');
            const fCName = body.querySelector('[data-k="center_name"]');
            fCName.readOnly = true;
            bindCenterPicker(cSel, fCName);

            const fYear = body.querySelector('[data-k="review_year"]');
            const fNo = body.querySelector('[data-k="approval_no"]');
            const fDue = body.querySelector('[data-k="due_date"]');
            const fRem = body.querySelector('[data-k="reminder_days"]');

            if (editing) {
                fCName.value = item.center_name || '';
                fYear.value = item.review_year || '';
                fNo.value = item.approval_no || '';
                fDue.value = item.due_date || '';
                fRem.value = item.reminder_days || 60;
                fNo.focus();
            } else {
                if (defaultCenterId != null) fCName.value = centerNameOf(defaultCenterId);
                fDue.value = todayStr();
                cSel.focus();
            }

            return async () => {
                if (!cSel.value) { ctx.setMsg('请选择中心', 'error'); cSel.focus(); return; }
                if (!fDue.value) { ctx.setMsg('请选择到期日', 'error'); fDue.focus(); return; }
                ctx.disableSave(true);
                const payload = {
                    center_id: Number(CraForm.value(body, 'center_id')),
                    review_year: CraForm.value(body, 'review_year'),
                    approval_no: CraForm.value(body, 'approval_no'),
                    due_date: CraForm.value(body, 'due_date'),
                    reminder_days: parseInt(CraForm.value(body, 'reminder_days'), 10) || 60,
                };
                try {
                    if (editing) await api('PUT', '/api/ethics-reviews/' + item.id, payload);
                    else await api('POST', '/api/projects/' + projectId + '/ethics', payload);
                    ctx.close();
                    await reload();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ---------------- 仪器设备表单 ---------------- */
    function openEquipmentForm(item) {
        const editing = !!item;
        openModal(editing ? '编辑设备' : '新增设备', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            const centerOptions = centers().map((c) => ({ value: c.id, label: c.center_no }));
            body.innerHTML = '<div class="ui-form ui-form--2">' +
                CraForm.field('中心号', CraForm.select('center_id', centerOptions,
                    editing ? item.center_id : defaultCenterId, '选择中心')) +
                CraForm.field('中心名称', CraForm.text('center_name', '', '选择中心号后自动带出')) +
                CraForm.field('设备名称', CraForm.text('device_name', '', '如 离心机')) +
                CraForm.field('设备编号', CraForm.text('device_no', '', '可留空')) +
                CraForm.field('到期日', CraForm.date('due_date', '')) +
                CraForm.field('提醒日（天）',
                    '<input type="number" class="input input-sm" data-k="reminder_days" min="0" max="3650" value="60">') +
                '</div>';
            const cSel = body.querySelector('[data-k="center_id"]');
            const fCName = body.querySelector('[data-k="center_name"]');
            fCName.readOnly = true;
            bindCenterPicker(cSel, fCName);

            const fName = body.querySelector('[data-k="device_name"]');
            const fNo = body.querySelector('[data-k="device_no"]');
            const fDue = body.querySelector('[data-k="due_date"]');
            const fRem = body.querySelector('[data-k="reminder_days"]');

            if (editing) {
                fCName.value = item.center_name || '';
                fName.value = item.device_name || '';
                fNo.value = item.device_no || '';
                fDue.value = item.due_date || '';
                fRem.value = item.reminder_days || 60;
                fName.focus();
            } else {
                if (defaultCenterId != null) fCName.value = centerNameOf(defaultCenterId);
                cSel.focus();
            }

            return async () => {
                if (!cSel.value) { ctx.setMsg('请选择中心', 'error'); cSel.focus(); return; }
                if (!fDue.value) { ctx.setMsg('请选择到期日', 'error'); fDue.focus(); return; }
                ctx.disableSave(true);
                const payload = {
                    center_id: Number(CraForm.value(body, 'center_id')),
                    device_name: CraForm.value(body, 'device_name'),
                    device_no: CraForm.value(body, 'device_no'),
                    due_date: CraForm.value(body, 'due_date'),
                    reminder_days: parseInt(CraForm.value(body, 'reminder_days'), 10) || 60,
                };
                try {
                    if (editing) await api('PUT', '/api/equipment/' + item.id, payload);
                    else await api('POST', '/api/projects/' + projectId + '/equipment', payload);
                    ctx.close();
                    await reload();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ---------------- 自定义追踪表单 ---------------- */
    function openCustomForm(item) {
        const editing = !!item;
        openModal(editing ? '编辑追踪事项' : '新增追踪', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            const centerOptions = centers().map((c) => ({ value: c.id, label: c.center_no }));
            body.innerHTML = '<div class="ui-form ui-form--2">' +
                CraForm.field('追踪事项', CraForm.textarea('title', '',
                    '如 伦理年审 / 设备校准 / 数据核查…（长内容可换行）', 1), 'full') +
                CraForm.field('中心号', CraForm.select('center_id', centerOptions,
                    editing ? item.center_id : defaultCenterId, '全项目')) +
                CraForm.field('中心名称', CraForm.text('center_name', '', '全项目时留空')) +
                CraForm.field('到期日', CraForm.date('due_date', '')) +
                CraForm.field('提醒日（天）',
                    '<input type="number" class="input input-sm" data-k="reminder_days" min="0" max="3650" value="30">') +
                '</div>';
            const cSel = body.querySelector('[data-k="center_id"]');
            const fCName = body.querySelector('[data-k="center_name"]');
            fCName.readOnly = true;
            bindCenterPicker(cSel, fCName);

            const fTitle = body.querySelector('[data-k="title"]');
            const fDue = body.querySelector('[data-k="due_date"]');
            const fRem = body.querySelector('[data-k="reminder_days"]');

            if (editing) {
                fTitle.value = item.title || '';
                fCName.value = item.center_name || '';
                fDue.value = item.due_date || '';
                fRem.value = item.reminder_days != null ? item.reminder_days : 30;
            } else {
                if (defaultCenterId != null) fCName.value = centerNameOf(defaultCenterId);
                fRem.value = 30;
            }
            CraForm.autoGrow(body);
            /* Enter 换行，Ctrl/⌘+Enter 保存 */
            fTitle.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ctx.saveBtn.click(); }
            });
            fTitle.focus();
            if (editing) {
                fTitle.setSelectionRange(fTitle.value.length, fTitle.value.length);
            }

            return async () => {
                if (!fTitle.value.trim()) { ctx.setMsg('请填写追踪事项', 'error'); fTitle.focus(); return; }
                if (!fDue.value) { ctx.setMsg('请选择到期日', 'error'); fDue.focus(); return; }
                ctx.disableSave(true);
                const remRaw = parseInt(CraForm.value(body, 'reminder_days'), 10);
                const payload = {
                    title: CraForm.value(body, 'title'),
                    center_id: cSel.value ? Number(cSel.value) : null,
                    due_date: CraForm.value(body, 'due_date'),
                    reminder_days: Number.isFinite(remRaw) ? remRaw : 30,
                };
                try {
                    if (editing) await api('PUT', '/api/custom/' + item.id, payload);
                    else await api('POST', '/api/projects/' + projectId + '/custom', payload);
                    ctx.close();
                    await reload();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ---------------- GCP 投射行编辑（研究者表单，改的是研究者源数据） ---------------- */
    function openGcpForm(item) {
        const inv = item.inv || {};
        openModal('编辑研究者（' + (item.center_no || '') + '中心）', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal', 'ui-record-modal--wide');
            body.innerHTML = '<div class="ui-form ui-form--2">' +
                CraForm.field('姓名', CraForm.text('name', inv.name, '姓名')) +
                CraForm.field('职能', CraForm.text('role', inv.role, '如 主要研究者')) +
                CraForm.field('电话', CraForm.text('phone', inv.phone, '联系电话')) +
                CraForm.field('邮箱', CraForm.text('email', inv.email, '电子邮箱')) +
                CraForm.field('授权日期', CraForm.date('auth_date', inv.auth_date)) +
                CraForm.field('GCP有效期', CraForm.date('gcp_expiry', inv.gcp_expiry)) +
                CraForm.field('提醒日（天）',
                    '<input type="number" class="input input-sm" data-k="reminder_days" min="0" max="3650">') +
                CraForm.field('备注', CraForm.textarea('remark', inv.remark, '其他补充信息', 1), 'full') +
                '</div>';
            const q = (key) => body.querySelector('[data-k="' + key + '"]');
            q('reminder_days').value = (item.reminder_days === 0 || item.reminder_days) ? item.reminder_days : 60;
            const remark = q('remark');
            CraForm.autoGrow(body);
            /* Enter 换行，Ctrl/⌘+Enter 保存 */
            remark.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ctx.saveBtn.click(); }
            });
            q('name').focus();

            return async () => {
                if (!q('name').value.trim()) { ctx.setMsg('姓名不能为空', 'error'); q('name').focus(); return; }
                ctx.disableSave(true);
                try {
                    await api('PUT', '/api/investigators/' + item.investigator_id, {
                        name: CraForm.value(body, 'name'),
                        role: CraForm.value(body, 'role'),
                        phone: CraForm.value(body, 'phone'),
                        email: CraForm.value(body, 'email'),
                        auth_date: CraForm.value(body, 'auth_date'),
                        gcp_expiry: CraForm.value(body, 'gcp_expiry'),
                        reminder_days: parseInt(CraForm.value(body, 'reminder_days'), 10),
                        remark: CraForm.value(body, 'remark'),
                    });
                    ctx.close();
                    await reload();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    return {
        cellText,
        statusInfo,
        dueCell,
        centerById,
        centerNameOf,
        centerOptionsHtml,
        bindReminderEdit,
        openEthicsForm,
        openEquipmentForm,
        openCustomForm,
        openGcpForm,
    };
}

/* 追踪管理弹窗外壳：遮罩 / ✕ / ESC 关闭；关闭后广播 mgmt:close 供项目页右栏刷新计数。
   项目层（任意项目页）与中心层（筛败弹窗）共用，只在页面存在 .mgmt-mask 时生效。 */
(function () {
    const masks = document.querySelectorAll('.mgmt-mask');
    if (!masks.length) return;
    function close(mask) {
        if (mask.hidden) return;
        mask.hidden = true;
        document.dispatchEvent(new CustomEvent('mgmt:close'));
    }
    masks.forEach(function (mask) {
        mask.addEventListener('click', function (e) { if (e.target === mask) close(mask); });
        const x = mask.querySelector('.mgmt-close');
        if (x) x.addEventListener('click', function () { close(mask); });
    });
    document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape') return;
        if (document.querySelector('.ov-modal-mask')) return;   // 表单弹窗在上层，先由它处理
        document.querySelectorAll('.mgmt-mask:not([hidden])').forEach(close);
    });
})();
