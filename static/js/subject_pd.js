/* 受试者档案 · PD 页签：受试者级方案偏离记录。
   按发生日期正序；点击行或键盘 Enter/Space 编辑；删除走两次点击确认并进项目回收站；
   事件详述与发生日期必填；「是否报告」选是时报告日期必填且不能早于发生日期，选否清空报告日期。 */
(function () {
    const page = document.querySelector('.sd-page');
    if (!page) return;
    const SUBJECT_ID = Number(page.dataset.subject);
    const listEl = document.getElementById('pd-list');
    const countEl = document.getElementById('pd-count');
    const emptyEl = document.getElementById('pd-empty');
    const scrollEl = document.getElementById('pd-scroll');
    const addBtn = document.getElementById('pd-add');
    if (!listEl || !addBtn) return;

    let records = [];

    function dash(value) {
        return value ? esc(value) : '<span class="cd-empty">—</span>';
    }

    function clipCell(value) {
        return value
            ? '<span class="ui-clip" data-tip="' + esc(value) + '" data-tip-overflow>' + esc(value) + '</span>'
            : '<span class="cd-empty">—</span>';
    }

    function rowHtml(record) {
        return '<td class="pd-event-cell"><span class="pd-event" data-tip="' +
            esc(record.event_desc) + '" data-tip-overflow>' + esc(record.event_desc) + '</span></td>' +
            '<td class="ui-date">' + dash(record.occur_date) + '</td>' +
            '<td class="ui-date">' +
                (record.report_date ? esc(record.report_date) : '<span class="cd-empty">未上报</span>') +
                '</td>' +
            '<td>' + clipCell(record.action) + '</td>' +
            '<td>' + clipCell(record.note) + '</td>';
    }

    function render() {
        countEl.textContent = records.length ? '共 ' + records.length + ' 条' : '';
        emptyEl.hidden = records.length > 0;
        scrollEl.hidden = records.length === 0;
        listEl.innerHTML = '';
        records.forEach((record) => {
            const row = document.createElement('tr');
            row.className = 'cd-row';
            row.innerHTML = rowHtml(record);
            CraTable.bindEditRow(row, () => openPdModal(record), '编辑方案偏离');
            listEl.appendChild(row);
        });
    }

    async function load() {
        const res = await api('GET', '/api/subjects/' + SUBJECT_ID + '/pd-records');
        records = res.records || [];
        render();
    }

    function openPdModal(record) {
        const editing = !!record;
        const current = record || {};
        openModal(editing ? '编辑 PD' : '新增 PD', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            const reported = !!current.report_date;
            body.innerHTML = '<div class="ui-form">' +
                CraForm.field('偏离事件 *', CraForm.textarea('event_desc', current.event_desc,
                    '如：受试者丢失 1 粒 100mg 试验药', 3), 'full') +
                CraForm.field('发生日期 *', CraForm.date('occur_date', current.occur_date), '2') +
                '<div class="ui-field ui-field--2">' +
                '<span class="ui-field-label">是否报告</span>' +
                CraForm.radios('pd-reported', ['否', '是'], reported ? '是' : '否') + '</div>' +
                '<div class="ui-field ui-field--2" data-cond="report" hidden>' +
                '<span class="ui-field-label">报告日期 *</span>' +
                CraForm.date('report_date', current.report_date) + '</div>' +
                CraForm.field('处理措施', CraForm.text('action', current.action,
                    '如：已培训并补发'), 'full') +
                CraForm.field('备注', CraForm.textarea('note', current.note,
                    '其他需要记录的信息', 2), 'full') +
                '</div>';
            CraForm.autoGrow(body);
            const reportRow = body.querySelector('[data-cond="report"]');
            const reportDateEl = body.querySelector('[data-k="report_date"]');
            const syncReport = () => {
                const yes = CraForm.radioValue(body, 'pd-reported') === '是';
                reportRow.hidden = !yes;
                if (!yes) reportDateEl.value = '';
            };
            body.querySelectorAll('input[name="pd-reported"]').forEach((el) => {
                el.addEventListener('change', () => {
                    syncReport();
                    if (!reportRow.hidden) reportDateEl.focus();
                });
            });
            syncReport();
            body.querySelector('[data-k="event_desc"]').focus();

            if (editing) {
                const deleteBtn = document.createElement('button');
                deleteBtn.type = 'button';
                deleteBtn.className = 'btn btn-ghost btn-sm ov-mt-del';
                deleteBtn.textContent = '删除';
                ctx.foot.insertBefore(deleteBtn, ctx.foot.firstChild);
                armButton(deleteBtn, async () => {
                    try {
                        await api('DELETE', '/api/pd-records/' + record.id);
                        ctx.close();
                        await load();
                    } catch (err) {
                        ctx.setMsg(err.message, 'error');
                    }
                }, '确认删除');
            }

            return async () => {
                ctx.setMsg('');
                const reported = CraForm.radioValue(body, 'pd-reported') === '是';
                const payload = {
                    event_desc: CraForm.value(body, 'event_desc'),
                    occur_date: CraForm.value(body, 'occur_date'),
                    report_date: reported ? CraForm.value(body, 'report_date') : '',
                    action: CraForm.value(body, 'action'),
                    note: CraForm.value(body, 'note'),
                };
                if (!payload.event_desc) {
                    ctx.setMsg('请填写偏离事件', 'error');
                    body.querySelector('[data-k="event_desc"]').focus();
                    return;
                }
                if (!payload.occur_date) {
                    ctx.setMsg('请选择发生日期', 'error');
                    body.querySelector('[data-k="occur_date"]').focus();
                    return;
                }
                if (reported && !payload.report_date) {
                    ctx.setMsg('请选择报告日期', 'error');
                    body.querySelector('[data-k="report_date"]').focus();
                    return;
                }
                if (payload.report_date && payload.report_date < payload.occur_date) {
                    ctx.setMsg('报告日期不能早于发生日期', 'error');
                    body.querySelector('[data-k="report_date"]').focus();
                    return;
                }
                ctx.disableSave(true);
                try {
                    if (editing) {
                        await api('PUT', '/api/pd-records/' + record.id, payload);
                    } else {
                        await api('POST', '/api/subjects/' + SUBJECT_ID + '/pd-records', payload);
                    }
                    ctx.close();
                    await load();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    addBtn.addEventListener('click', () => openPdModal(null));
    load().catch((err) => { countEl.textContent = err.message; });
})();
