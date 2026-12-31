/* 监查待办表单唯一实现：监查记录页待办面板与项目/中心/首页待办组卡共用。
   保存统一提交 /api/monitoring/logs/<lid>/todos/<row>，完成状态写入服务端账本。 */
(function () {
    function open(opts) {
        const logId = opts.logId;
        const item = opts.item;
        const columns = opts.columns || {};
        const hasContent = columns.content != null;
        const hasNote = columns.note != null;

        function todoUrl() {
            return '/api/monitoring/logs/' + encodeURIComponent(logId) + '/todos/' + item.row;
        }

        openModal('待办详情', function (body, ctx) {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form">' +
                (hasContent ? CraForm.field('监查内容',
                    CraForm.text('content', item.content, '受试者 / ISF / 药械…'), 'full') : '') +
                CraForm.field('待办事项',
                    CraForm.textarea('text', item.text, '待办事项（支持多行，Ctrl+Enter 保存）', 2), 'full') +
                CraForm.radioField('状态', 'mn-todo-status', ['未完成', '已完成'],
                    item.status || '未完成', '2') +
                (hasNote ? CraForm.field('备注',
                    CraForm.textarea('note', item.note, '备注（选填）', 2), 'full') : '') +
                '</div>';

            const q = function (key) { return body.querySelector('[data-k="' + key + '"]'); };
            const textTa = q('text');
            const noteTa = hasNote ? q('note') : null;
            CraForm.autoGrow(body);
            [textTa, noteTa].forEach(function (ta) {
                if (!ta) return;
                ta.addEventListener('keydown', function (e) {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        ctx.saveBtn.click();
                    }
                });
            });
            textTa.focus();

            if (typeof opts.onDelete === 'function') {
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'btn btn-ghost btn-sm ov-mt-del';
                delBtn.textContent = '删除';
                ctx.foot.insertBefore(delBtn, ctx.foot.firstChild);
                armButton(delBtn, async function () {
                    try {
                        await api('DELETE', todoUrl());
                        ctx.close();
                        await opts.onDelete();
                    } catch (err) {
                        ctx.setMsg(err.message, 'error');
                    }
                }, '确认删除');
            }

            return async function () {
                const text = textTa.value.trim();
                if (!text) {
                    ctx.setMsg('待办事项不能为空', 'error');
                    textTa.focus();
                    return;
                }
                const payload = {
                    content: hasContent ? q('content').value.trim() : '',
                    text: text,
                    status: CraForm.radioValue(body, 'mn-todo-status') || '未完成',
                    note: hasNote ? noteTa.value.trim() : '',
                };
                ctx.disableSave(true);
                try {
                    await api('PUT', todoUrl(), payload);
                    ctx.close();
                    if (typeof opts.onSaved === 'function') await opts.onSaved(payload);
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    window.MnTodoForm = { open: open };
})();
