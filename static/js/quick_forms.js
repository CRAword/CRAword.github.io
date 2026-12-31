/* 项目概览与中心概览共用：快捷新增弹窗。
   cfg = { projectId, centerId, onSaved(module) }
   centerId 为数字时中心锁定（中心层）；为 null 时表单内选择中心（项目层）。
   保存成功后关闭弹窗并调用 onSaved(module)，由各页面决定刷新哪些区块。 */
function createQuickForms(cfg) {
    const projectId = cfg.projectId;
    const lockedCenterId = cfg.centerId == null ? null : Number(cfg.centerId);
    const locked = lockedCenterId != null;
    const onSaved = cfg.onSaved || function () {};

    async function loadCenters() {
        const data = await api('GET', '/api/projects/' + projectId + '/centers');
        return (data.centers || []).slice().sort((a, b) =>
            String(a.center_no).localeCompare(String(b.center_no), 'zh-Hans-CN', { numeric: true }));
    }
    function centerOptionsHtml(centers, placeholder) {
        let html = '<option value="">' + (placeholder || '请选择') + '</option>';
        centers.forEach((c) => {
            html += '<option value="' + c.id + '">' + esc(c.center_no) + '</option>';
        });
        return html;
    }
    function centerNameOf(centers, id) {
        const c = centers.find((x) => x.id === id);
        return c ? c.center_name : '';
    }
    /* 中心号下拉 + 只读中心名称联动（年审 / 仪器设备 / 监查 / 追踪） */
    function bindCenterPicker(cSel, fCName, ctx) {
        loadCenters().then((list) => {
            cSel.innerHTML = centerOptionsHtml(list, '选择中心');
            cSel.addEventListener('change', () => {
                fCName.value = cSel.value ? centerNameOf(list, Number(cSel.value)) : '';
            });
        }).catch((err) => ctx.setMsg(err.message, 'error'));
    }

    /* ============================================================
       1. 新增 SAE：表单与提交见 sae_form.js
       ============================================================ */
    function openSaeForm() {
        if (!window.SaeForm) return;
        window.SaeForm.open({
            projectId: projectId,
            centerId: lockedCenterId,
            defaultNow: true,
            onSaved: function () { return onSaved('sae'); },
        });
    }

    /* ============================================================
       2. 新增年审（/api/projects/<pid>/ethics）
       ============================================================ */
    function openEthicsForm() {
        openModal('新增年审', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form ui-form--2">' +
                (locked ? '' :
                    CraForm.field('中心号', CraForm.select('center_id', [], '', '选择中心')) +
                    CraForm.field('中心名称', CraForm.text('center_name', '', '选择中心号后自动带出'))) +
                CraForm.field('审查年度',
                    '<input type="number" class="input input-sm" data-k="review_year" min="2000" max="2100" placeholder="如 2026">') +
                CraForm.field('年审批号', CraForm.text('approval_no', '', '可留空')) +
                CraForm.field('到期日', CraForm.date('due_date', '')) +
                CraForm.field('提醒日',
                    '<input type="number" class="input input-sm" data-k="reminder_days" min="0" max="3650" value="60"> 天') +
                '</div>';
            const q = (key) => body.querySelector('[data-k="' + key + '"]');
            const cSel = q('center_id');
            q('due_date').value = todayStr();
            if (cSel) {
                q('center_name').readOnly = true;
                bindCenterPicker(cSel, q('center_name'), ctx);
            }

            return async () => {
                if (cSel && !cSel.value) { ctx.setMsg('请选择中心', 'error'); cSel.focus(); return; }
                if (!q('due_date').value) { ctx.setMsg('请选择到期日', 'error'); q('due_date').focus(); return; }
                const payload = {
                    center_id: locked ? lockedCenterId : Number(cSel.value),
                    review_year: CraForm.value(body, 'review_year'),
                    approval_no: CraForm.value(body, 'approval_no'),
                    due_date: CraForm.value(body, 'due_date'),
                    reminder_days: parseInt(CraForm.value(body, 'reminder_days'), 10) || 60,
                };
                ctx.disableSave(true);
                try {
                    await api('POST', '/api/projects/' + projectId + '/ethics', payload);
                    closeModal();
                    await onSaved('ethics');
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ============================================================
       5. 新增仪器设备（/api/projects/<pid>/equipment）
       ============================================================ */
    function openEquipmentForm() {
        openModal('新增仪器设备', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form ui-form--2">' +
                (locked ? '' :
                    CraForm.field('中心号', CraForm.select('center_id', [], '', '选择中心')) +
                    CraForm.field('中心名称', CraForm.text('center_name', '', '选择中心号后自动带出'))) +
                CraForm.field('设备名称', CraForm.text('device_name', '', '如 离心机')) +
                CraForm.field('设备编号', CraForm.text('device_no', '', '可留空')) +
                CraForm.field('到期日', CraForm.date('due_date', '')) +
                CraForm.field('提醒日',
                    '<input type="number" class="input input-sm" data-k="reminder_days" min="0" max="3650" value="60"> 天') +
                '</div>';
            const q = (key) => body.querySelector('[data-k="' + key + '"]');
            const cSel = q('center_id');
            q('due_date').value = todayStr();
            if (cSel) {
                q('center_name').readOnly = true;
                bindCenterPicker(cSel, q('center_name'), ctx);
            }

            return async () => {
                if (cSel && !cSel.value) { ctx.setMsg('请选择中心', 'error'); cSel.focus(); return; }
                if (!q('due_date').value) { ctx.setMsg('请选择到期日', 'error'); q('due_date').focus(); return; }
                const payload = {
                    center_id: locked ? lockedCenterId : Number(cSel.value),
                    device_name: CraForm.value(body, 'device_name'),
                    device_no: CraForm.value(body, 'device_no'),
                    due_date: CraForm.value(body, 'due_date'),
                    reminder_days: parseInt(CraForm.value(body, 'reminder_days'), 10) || 60,
                };
                ctx.disableSave(true);
                try {
                    await api('POST', '/api/projects/' + projectId + '/equipment', payload);
                    closeModal();
                    await onSaved('equipment');
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ============================================================
       6. 新增自定义追踪（/api/projects/<pid>/custom）
       ============================================================ */
    function openCustomForm() {
        openModal('新增自定义追踪', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form ui-form--2">' +
                CraForm.field('追踪事项', CraForm.textarea('title', '',
                    '如 伦理年审 / 设备校准 / 数据核查…（长内容可换行）', 2), 'full') +
                (locked ? '' :
                    CraForm.field('中心号', CraForm.select('center_id', [], '', '全项目')) +
                    CraForm.field('中心名称', CraForm.text('center_name', '', '全项目时留空'))) +
                CraForm.field('到期日', CraForm.date('due_date', '')) +
                CraForm.field('提醒日',
                    '<input type="number" class="input input-sm" data-k="reminder_days" min="0" max="3650" value="30"> 天') +
                '</div>';
            const q = (key) => body.querySelector('[data-k="' + key + '"]');
            const cSel = q('center_id');
            const fTitle = q('title');
            q('due_date').value = todayStr();
            CraForm.autoGrow(body);

            if (cSel) {
                const fCName = q('center_name');
                fCName.readOnly = true;
                loadCenters().then((list) => {
                    let html = '<option value="">全项目</option>';
                    list.forEach((c) => {
                        html += '<option value="' + c.id + '">' + esc(c.center_no) + '</option>';
                    });
                    cSel.innerHTML = html;
                    cSel.addEventListener('change', () => {
                        fCName.value = cSel.value ? centerNameOf(list, Number(cSel.value)) : '';
                    });
                }).catch((err) => ctx.setMsg(err.message, 'error'));
            }

            return async () => {
                if (!fTitle.value.trim()) { ctx.setMsg('请填写追踪事项', 'error'); fTitle.focus(); return; }
                if (!q('due_date').value) { ctx.setMsg('请选择到期日', 'error'); q('due_date').focus(); return; }
                const remRaw = parseInt(CraForm.value(body, 'reminder_days'), 10);
                const payload = {
                    title: CraForm.value(body, 'title'),
                    center_id: locked ? lockedCenterId : (cSel.value ? Number(cSel.value) : null),
                    due_date: CraForm.value(body, 'due_date'),
                    reminder_days: Number.isFinite(remRaw) ? remRaw : 30,
                };
                ctx.disableSave(true);
                try {
                    await api('POST', '/api/projects/' + projectId + '/custom', payload);
                    closeModal();
                    await onSaved('custom');
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ============================================================
       8. 新增监查（/api/projects/<pid>/monitoring/logs）
       ============================================================ */
    function openMonitoringForm() {
        openModal(locked ? '新增监查记录' : '新增监查', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form ui-form--2">' +
                (locked ? '' :
                    CraForm.field('中心号', CraForm.select('center_id', [], '', '选择中心')) +
                    CraForm.field('中心名称', CraForm.text('center_name', '', '选择中心号后自动带出'))) +
                CraForm.field('访视类型', CraForm.select('monitor_type',
                    ['启动监查', '常规监查', '有因监查', '最终监查'], '常规监查', false)) +
                CraForm.field('访视方式', CraForm.select('visit_mode',
                    ['现场监查', '远程监查'], '现场监查', false)) +
                CraForm.field('远程原因', CraForm.textarea('remote_reason', '',
                    '远程监查的原因（必填）', 2), 'full') +
                CraForm.field('监查日期', CraForm.date('monitor_date', '')) +
                '</div>';
            const q = (key) => body.querySelector('[data-k="' + key + '"]');
            const cSel = q('center_id');
            const modeSel = q('visit_mode');
            const reasonInp = q('remote_reason');
            const remoteField = reasonInp.closest('.ui-field');
            remoteField.hidden = true;
            q('monitor_date').value = todayStr();
            CraForm.autoGrow(body);
            if (cSel) {
                q('center_name').readOnly = true;
                bindCenterPicker(cSel, q('center_name'), ctx);
            }
            modeSel.addEventListener('change', () => {
                const remote = modeSel.value === '远程监查';
                remoteField.hidden = !remote;
                if (!remote) reasonInp.value = '';
            });

            return async () => {
                if (cSel && !cSel.value) { ctx.setMsg('请选择中心', 'error'); cSel.focus(); return; }
                if (!q('monitor_date').value) { ctx.setMsg('请选择监查日期', 'error'); q('monitor_date').focus(); return; }
                const remote = modeSel.value === '远程监查';
                const reason = reasonInp.value.trim();
                if (remote && !reason) { ctx.setMsg('请填写远程监查原因', 'error'); reasonInp.focus(); return; }
                const payload = {
                    center_id: locked ? lockedCenterId : Number(cSel.value),
                    monitor_date: CraForm.value(body, 'monitor_date'),
                    monitor_type: CraForm.value(body, 'monitor_type'),
                    visit_mode: modeSel.value,
                    remote_reason: remote ? reason : '',
                };
                ctx.disableSave(true);
                try {
                    await api('POST', '/api/projects/' + projectId + '/monitoring/logs', payload);
                    closeModal();
                    await onSaved('monitoring');
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ============================================================
       9. 新增费用：表单与提交见 expense_form.js
       ============================================================ */
    function openExpenseEntry() {
        window.openExpenseForm({
            projectId: projectId,
            centerId: lockedCenterId,
            onSaved: function () { return onSaved('expense'); },
        });
    }

    /* ============================================================
       10. 新增库存流水（/api/device-streams/<sid>/records/batch）
       先选中心 → 级联加载该中心流水（组别），按数量 N 整批入库
       ============================================================ */
    function openDeviceForm() {
        openModal('新增库存流水', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form ui-form--2">' +
                CraForm.field('中心号', CraForm.select('center_id', [], '', '选择中心')) +
                CraForm.field('流水（组别）', CraForm.select('stream_id', [], '', '请先选中心')) +
                CraForm.field('入库日期', CraForm.date('inbound_date', '')) +
                CraForm.field('规格 / 型号', CraForm.text('spec_model', '', '如 6×40mm')) +
                CraForm.field('有效期', CraForm.date('expiry_date', '')) +
                CraForm.field('数量',
                    '<input type="number" class="input input-sm" data-k="quantity" min="1" max="999" step="1" placeholder="1~999">') +
                CraForm.field('批号', CraForm.text('batch_no', '', '可留空')) +
                CraForm.field('序列号', CraForm.text('serial_no', '', '可留空，整批同号')) +
                CraForm.field('备注', CraForm.textarea('note', '', '可留空', 2), 'full') +
                '</div>';
            const q = (key) => body.querySelector('[data-k="' + key + '"]');
            const cSel = q('center_id');
            const sSel = q('stream_id');
            q('inbound_date').value = todayStr();
            CraForm.autoGrow(body);

            loadCenters().then((list) => {
                cSel.innerHTML = centerOptionsHtml(list, '选择中心');
            }).catch((err) => ctx.setMsg(err.message, 'error'));
            cSel.addEventListener('change', async () => {
                const cid = cSel.value;
                sSel.innerHTML = '<option value="">' + (cid ? '加载中…' : '请先选中心') + '</option>';
                if (!cid) return;
                try {
                    const d = await api('GET', '/api/centers/' + cid + '/device-streams');
                    const streams = d.streams || [];
                    if (!streams.length) {
                        sSel.innerHTML = '<option value="">该中心暂无流水</option>';
                        return;
                    }
                    sSel.innerHTML = '<option value="">选择流水</option>' +
                        streams.map((s) => '<option value="' + s.id + '">' + esc(s.name) + '</option>').join('');
                } catch (err) {
                    sSel.innerHTML = '<option value="">加载失败</option>';
                    ctx.setMsg(err.message, 'error');
                }
            });

            return async () => {
                if (!sSel.value) { ctx.setMsg('请选择中心与流水', 'error'); sSel.focus(); return; }
                if (!CraForm.value(body, 'spec_model')) { ctx.setMsg('请填写规格 / 型号', 'error'); q('spec_model').focus(); return; }
                if (!q('inbound_date').value) { ctx.setMsg('请选择入库日期', 'error'); q('inbound_date').focus(); return; }
                if (!q('expiry_date').value) { ctx.setMsg('请选择有效期', 'error'); q('expiry_date').focus(); return; }
                const qty = parseInt(CraForm.value(body, 'quantity'), 10);
                if (!qty || qty < 1 || qty > 999) { ctx.setMsg('数量必须为 1~999 的正整数', 'error'); q('quantity').focus(); return; }
                const payload = {
                    inbound_date: CraForm.value(body, 'inbound_date'),
                    spec_model: CraForm.value(body, 'spec_model'),
                    expiry_date: CraForm.value(body, 'expiry_date'),
                    quantity: qty,
                    batch_no: CraForm.value(body, 'batch_no'),
                    serial_no: CraForm.value(body, 'serial_no'),
                    note: CraForm.value(body, 'note'),
                };
                ctx.disableSave(true);
                try {
                    await api('POST', '/api/device-streams/' + sSel.value + '/records/batch', payload);
                    closeModal();
                    await onSaved('device');
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    const HANDLERS = {
        sae: openSaeForm,
        ethics: openEthicsForm,
        equipment: openEquipmentForm,
        custom: openCustomForm,
        monitoring: openMonitoringForm,
        expense: openExpenseEntry,
        device: openDeviceForm,
    };

    return {
        open: function (module) {
            const fn = HANDLERS[module];
            if (fn) fn();
        },
    };
}
