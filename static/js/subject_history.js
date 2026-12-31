/* 受试者档案 · 既往史页签：受试者级病史清单。
   按开始日期正序、未填日期的排最后；点击行或键盘 Enter/Space 编辑；
   删除走两次点击确认并进项目回收站；持续中的病史不保存结束日期。 */
(function () {
    const page = document.querySelector('.sd-page');
    if (!page) return;
    const SUBJECT_ID = Number(page.dataset.subject);
    const listEl = document.getElementById('sh-list');
    const countEl = document.getElementById('sh-count');
    const emptyEl = document.getElementById('sh-empty');
    const scrollEl = document.getElementById('sh-scroll');
    const addBtn = document.getElementById('sh-add');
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
        return '<td class="sh-name-cell"><span class="sh-name" data-tip="' + esc(record.history_name) +
            '" data-tip-overflow>' + esc(record.history_name) + '</span></td>' +
            '<td class="ui-date">' + dash(record.start_date) + '</td>' +
            '<td class="ui-date">' +
                (record.ongoing === '是' ? '至今' : dash(record.end_date)) + '</td>' +
            '<td>' + (record.ongoing === '是' ? '是' : '否') + '</td>' +
            '<td>' + clipCell(record.treatment) + '</td>' +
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
                () => openHistoryModal(record),
                '编辑既往史：' + record.history_name
            );
            listEl.appendChild(row);
        });
    }

    async function load() {
        const res = await api('GET', '/api/subjects/' + SUBJECT_ID + '/histories');
        records = res.records || [];
        render();
    }

    function openHistoryModal(record) {
        const editing = !!record;
        const current = record || { ongoing: '否' };
        openModal(editing ? '编辑既往史' : '新增既往史', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form">' +
                CraForm.field('病史名称 *', CraForm.text('history_name', current.history_name,
                    '如：高血压、阑尾切除术'), 'full') +
                CraForm.field('开始日期', CraForm.date('start_date', current.start_date),
                    '2', '不详可留空') +
                CraForm.radioField('是否持续', 'sh-ongoing', ['否', '是'],
                    current.ongoing || '否', '2') +
                CraForm.field('结束日期', CraForm.date('end_date', current.end_date),
                    '2', '不详可留空') +
                CraForm.field('相关治疗', CraForm.text('treatment', current.treatment,
                    '如：口服氨氯地平 5mg qd；阑尾切除术'), 'full') +
                CraForm.field('备注', CraForm.textarea('note', current.note,
                    '如：控制可；日期不详', 2), 'full') +
                '</div>';
            CraForm.autoGrow(body);

            const endInput = body.querySelector('[data-k="end_date"]');
            const endField = endInput.closest('.ui-field');
            const syncOngoing = () => {
                const ongoing = CraForm.radioValue(body, 'sh-ongoing') === '是';
                endField.hidden = ongoing;
                if (ongoing) endInput.value = '';
            };
            body.querySelectorAll('input[name="sh-ongoing"]').forEach((input) => {
                input.addEventListener('change', syncOngoing);
            });
            syncOngoing();
            body.querySelector('[data-k="history_name"]').focus();

            if (editing) {
                const deleteBtn = document.createElement('button');
                deleteBtn.type = 'button';
                deleteBtn.className = 'btn btn-ghost btn-sm ov-mt-del';
                deleteBtn.textContent = '删除';
                ctx.foot.insertBefore(deleteBtn, ctx.foot.firstChild);
                armButton(deleteBtn, async () => {
                    try {
                        await api('DELETE', '/api/subject-histories/' + record.id);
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
                    history_name: CraForm.value(body, 'history_name'),
                    start_date: CraForm.value(body, 'start_date'),
                    end_date: CraForm.value(body, 'end_date'),
                    ongoing: CraForm.radioValue(body, 'sh-ongoing') || '否',
                    treatment: CraForm.value(body, 'treatment'),
                    note: CraForm.value(body, 'note'),
                };
                if (!payload.history_name) {
                    ctx.setMsg('请填写病史名称', 'error');
                    body.querySelector('[data-k="history_name"]').focus();
                    return;
                }
                if (payload.start_date && payload.end_date &&
                    payload.end_date < payload.start_date) {
                    ctx.setMsg('结束日期不能早于开始日期', 'error');
                    endInput.focus();
                    return;
                }
                ctx.disableSave(true);
                try {
                    if (editing) {
                        await api('PUT', '/api/subject-histories/' + record.id, payload);
                    } else {
                        await api('POST', '/api/subjects/' + SUBJECT_ID + '/histories', payload);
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

    addBtn.addEventListener('click', () => openHistoryModal(null));
    load().catch((err) => { countEl.textContent = err.message; });
})();
