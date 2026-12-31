/* 受试者档案 · 合并用药页签：受试者级用药清单。
   按开始日期正序；点击行或键盘 Enter/Space 编辑；删除走两次点击确认并进项目回收站；
   药物名称与开始日期必填，仍在服用时不保存结束日期。 */
(function () {
    const page = document.querySelector('.sd-page');
    if (!page) return;
    const SUBJECT_ID = Number(page.dataset.subject);
    const listEl = document.getElementById('med-list');
    const countEl = document.getElementById('med-count');
    const emptyEl = document.getElementById('med-empty');
    const scrollEl = document.getElementById('med-scroll');
    const addBtn = document.getElementById('med-add');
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
        return '<td class="med-name-cell"><span class="med-name" data-tip="' +
            esc(record.drug_name) + '" data-tip-overflow>' + esc(record.drug_name) + '</span></td>' +
            '<td>' + clipCell(record.indication) + '</td>' +
            '<td>' + clipCell(record.spec) + '</td>' +
            '<td>' + clipCell(record.route) + '</td>' +
            '<td>' + clipCell(record.frequency) + '</td>' +
            '<td class="ui-date">' + dash(record.start_date) + '</td>' +
            '<td class="ui-date">' +
                (record.ongoing === '是' ? '至今' : dash(record.end_date)) + '</td>' +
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
            CraTable.bindEditRow(
                row,
                () => openMedModal(record),
                '编辑合并用药：' + record.drug_name
            );
            listEl.appendChild(row);
        });
    }

    async function load() {
        const res = await api('GET', '/api/subjects/' + SUBJECT_ID + '/conmed-records');
        records = res.records || [];
        render();
    }

    function openMedModal(record) {
        const editing = !!record;
        const current = record || { ongoing: '否' };
        openModal(editing ? '编辑合并用药' : '新增合并用药', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form">' +
                CraForm.field('药物名称 *', CraForm.text('drug_name', current.drug_name,
                    '如：阿司匹林肠溶片'), 'full') +
                CraForm.field('适应症', CraForm.text('indication', current.indication,
                    '如：预防血栓'), '3') +
                CraForm.field('规格', CraForm.text('spec', current.spec,
                    '如：100mg/片'), '3') +
                CraForm.field('服药方法', CraForm.text('route', current.route,
                    '如：口服、静滴'), '2') +
                CraForm.field('频率', CraForm.text('frequency', current.frequency,
                    '如：qd 每日一次'), '2') +
                CraForm.field('开始日期 *', CraForm.date('start_date', current.start_date), '2') +
                CraForm.radioField('是否仍在使用', 'med-ongoing', ['否', '是'],
                    current.ongoing || '否', '3') +
                CraForm.field('结束日期', CraForm.date('end_date', current.end_date),
                    '3', '不详可留空') +
                CraForm.field('备注', CraForm.textarea('note', current.note,
                    '其他需要记录的信息', 2), 'full') +
                '</div>';
            CraForm.autoGrow(body);

            const endInput = body.querySelector('[data-k="end_date"]');
            const endField = endInput.closest('.ui-field');
            const syncOngoing = () => {
                const ongoing = CraForm.radioValue(body, 'med-ongoing') === '是';
                endField.hidden = ongoing;
                if (ongoing) endInput.value = '';
            };
            body.querySelectorAll('input[name="med-ongoing"]').forEach((input) => {
                input.addEventListener('change', syncOngoing);
            });
            syncOngoing();
            body.querySelector('[data-k="drug_name"]').focus();

            if (editing) {
                const deleteBtn = document.createElement('button');
                deleteBtn.type = 'button';
                deleteBtn.className = 'btn btn-ghost btn-sm ov-mt-del';
                deleteBtn.textContent = '删除';
                ctx.foot.insertBefore(deleteBtn, ctx.foot.firstChild);
                armButton(deleteBtn, async () => {
                    try {
                        await api('DELETE', '/api/conmed-records/' + record.id);
                        ctx.close();
                        await load();
                    } catch (err) {
                        ctx.setMsg(err.message, 'error');
                    }
                }, '确认删除');
            }

            return async () => {
                ctx.setMsg('');
                const payload = {
                    drug_name: CraForm.value(body, 'drug_name'),
                    indication: CraForm.value(body, 'indication'),
                    spec: CraForm.value(body, 'spec'),
                    route: CraForm.value(body, 'route'),
                    frequency: CraForm.value(body, 'frequency'),
                    start_date: CraForm.value(body, 'start_date'),
                    end_date: CraForm.value(body, 'end_date'),
                    ongoing: CraForm.radioValue(body, 'med-ongoing') || '否',
                    note: CraForm.value(body, 'note'),
                };
                if (!payload.drug_name) {
                    ctx.setMsg('请填写药物名称', 'error');
                    body.querySelector('[data-k="drug_name"]').focus();
                    return;
                }
                if (!payload.start_date) {
                    ctx.setMsg('请选择开始日期', 'error');
                    body.querySelector('[data-k="start_date"]').focus();
                    return;
                }
                if (payload.ongoing === '否' && payload.end_date &&
                    payload.end_date < payload.start_date) {
                    ctx.setMsg('结束日期不能早于开始日期', 'error');
                    endInput.focus();
                    return;
                }
                ctx.disableSave(true);
                try {
                    if (editing) {
                        await api('PUT', '/api/conmed-records/' + record.id, payload);
                    } else {
                        await api('POST', '/api/subjects/' + SUBJECT_ID + '/conmed-records', payload);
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

    addBtn.addEventListener('click', () => openMedModal(null));
    load().catch((err) => { countEl.textContent = err.message; });
})();
