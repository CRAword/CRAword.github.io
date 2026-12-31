/* 监查记录详情（网页版）：
   只读列表 + 弹窗新增/编辑/删除（序号 / 监查内容 / 待办事项 / 状态 / 备注）；
   状态为「未完成」且有「待办事项」的行由服务端提供给首页今日待办「监查待办」组卡；
   本页导出本次监查记录表 Excel。 */
(function () {
    const root = document.getElementById('mon-log-root');
    if (!root) return;
    const LOG_ID = root.dataset.log;
    const ARCHIVED = root.dataset.archived === '1';

    const bodyEl = document.getElementById('mon-items-body');
    const summaryEl = document.getElementById('mon-summary');
    const msgEl = document.getElementById('mon-msg');
    const addBtn = document.getElementById('mon-add-row');
    const exportBtn = document.getElementById('mon-export');

    let log = null;
    let meta = { projectName: '', centerNo: '', centerName: '' };
    let draft = [];
    let toggling = false;

    function setMsg(t, type) {
        if (!msgEl) return;
        msgEl.textContent = t || '';
        msgEl.className = 'mon-log-msg' + (type === 'ok' ? ' is-ok' : (type === 'err' ? ' is-err' : ''));
    }

    function flagText(on, onText, offText, date) {
        if (!on) return offText;
        return onText + (date ? ' ' + date : '');
    }

    function modeText() {
        if (!log) return '';
        const mode = log.visit_mode || '现场监查';
        if (mode === '远程监查' && log.remote_reason) return mode + '（' + log.remote_reason + '）';
        return mode;
    }

    function dateRange() {
        if (!log) return '';
        const s = log.monitor_date || '';
        const e = log.end_date || '';
        if (!s) return '';
        return e && e !== s ? s + ' ~ ' + e : s;
    }

    function followupText() {
        if (!log) return '';
        if (log.followup_na) return '不适用' + (log.followup_note ? '（' + log.followup_note + '）' : '');
        return flagText(log.followup_sent, '已发送', '未发送', log.followup_date);
    }

    function renderSummary() {
        if (!log) return;
        const kv = (k, v) => '<span class="kv"><span class="k">' + k + '</span><span class="v">' + esc(v || '—') + '</span></span>';
        summaryEl.innerHTML =
            kv('访视类型', log.monitor_type || '常规监查') +
            kv('访视方式', modeText()) +
            kv('监查日期', dateRange()) +
            kv('确认信', flagText(log.confirm_sent, '已发送', '未发送', log.confirm_date)) +
            kv('完成报告', flagText(log.report_done, '已完成', '未完成', log.report_date)) +
            kv('随访信', followupText());
    }

    function renderTable() {
        bodyEl.innerHTML = draft.map((r, i) => {
            const done = r.status === '已完成';
            const nextLabel = done ? '未完成' : '已完成';
            return '<tr data-idx="' + i + '">' +
                '<td class="mn-seq">' + (i + 1) + '</td>' +
                '<td><span class="mn-cell-text">' + esc(r.content || '') + '</span></td>' +
                '<td><span class="mn-cell-text">' + esc(r.text || '') + '</span></td>' +
                '<td><span class="mn-cell-text">' + esc(r.note || '') + '</span></td>' +
                '<td><button type="button" class="mn-status-tag mn-status-toggle mn-status-tag--' + (done ? 'done' : 'open') + '"' +
                    ' title="点击切换为' + nextLabel + '"' + (ARCHIVED ? ' disabled' : '') + '>' +
                    (done ? '已完成' : '未完成') + '</button></td>' +
            '</tr>';
        }).join('');
    }

    /* 状态胶囊点击：未完成 ↔ 已完成 直接切换并保存（不弹窗） */
    async function toggleStatus(idx) {
        if (ARCHIVED || toggling) return;
        const cur = draft[idx];
        if (!cur || !cur.id) return;
        const next = cur.status === '已完成' ? '未完成' : '已完成';
        const items = draft.map((r, i) => ({
            content: r.content || '',
            text: r.text || '',
            status: i === idx ? next : (r.status === '已完成' ? '已完成' : '未完成'),
            note: r.note || '',
        }));
        toggling = true;
        try {
            const res = await api('PUT', '/api/monitoring/logs/' + LOG_ID + '/items', { items: items });
            if (res.log) log = res.log;
            draft = (res.items || []).map((x) => ({
                id: x.id, content: x.content || '', text: x.text || '', status: x.status || '未完成', note: x.note || '',
            }));
            renderSummary();
            renderTable();
            setMsg(next === '已完成' ? '已标记为已完成' : '已切换为未完成', 'ok');
        } catch (err) {
            setMsg((err && err.message) || '状态更新失败', 'err');
        } finally {
            toggling = false;
        }
    }

    async function reload() {
        const data = await api('GET', '/api/monitoring/logs/' + LOG_ID);
        log = data.log;
        meta = {
            projectName: (data.project && data.project.short_name) || '',
            centerNo: (data.center && data.center.center_no) || '',
            centerName: (data.center && data.center.center_name) || '',
        };
        draft = (data.items || []).map((x) => ({
            id: x.id, content: x.content || '', text: x.text || '', status: x.status || '未完成', note: x.note || '',
        }));
        renderSummary();
        renderTable();
    }

    /* 新增（idx == null）/ 编辑（idx 为行下标）弹窗 */
    function openItemModal(idx) {
        if (ARCHIVED) return;
        const editing = idx != null && draft[idx];
        const cur = editing ? draft[idx] : { content: '', text: '', status: '未完成', note: '' };
        openModal(editing ? '编辑监查记录内容' : '新增监查记录内容', function (body, ctx) {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form">' +
                CraForm.field('监查内容', CraForm.textarea('content', cur.content, '受试者 / ISF / 药械…', 2), 'full') +
                CraForm.field('监查详情', CraForm.textarea('text', cur.text, '监查详情（非空且状态为未完成时，进入首页今日待办）', 2), 'full') +
                CraForm.field('备注', CraForm.textarea('note', cur.note, '备注（选填）', 2), 'full') +
                CraForm.radioField('状态', 'mn-item-status', ['未完成', '已完成'], cur.status || '未完成', '2') +
                '</div>';
            const q = (k) => body.querySelector('[data-k="' + k + '"]');
            CraForm.autoGrow(body);
            ['content', 'text', 'note'].forEach(function (k) {
                const ta = q(k);
                if (!ta) return;
                ta.addEventListener('keydown', function (e) {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        ctx.saveBtn.click();
                    }
                });
            });

            if (editing) {
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'btn btn-ghost btn-sm ov-mt-del';
                delBtn.textContent = '删除';
                ctx.foot.insertBefore(delBtn, ctx.foot.firstChild);
                armButton(delBtn, async function () {
                    try {
                        await api('DELETE', '/api/monitoring/logs/' + LOG_ID + '/todos/' + cur.id);
                        ctx.close();
                        await reload();
                        setMsg('已删除', 'ok');
                    } catch (err) {
                        ctx.setMsg((err && err.message) || '删除失败', 'error');
                    }
                }, '确认删除');
            }

            return async function () {
                const content = (q('content').value || '').trim();
                const todoText = (q('text').value || '').trim();
                const note = (q('note').value || '').trim();
                if (!content && !todoText && !note) {
                    ctx.setMsg('请至少填写监查内容、待办事项或备注', 'error');
                    return;
                }
                const status = CraForm.radioValue(body, 'mn-item-status') === '已完成' ? '已完成' : '未完成';
                const next = draft.map((r) => ({
                    content: r.content || '', text: r.text || '', status: r.status || '未完成', note: r.note || '',
                }));
                const row = { content: content, text: todoText, status: status, note: note };
                if (editing) next[idx] = row;
                else next.push(row);
                ctx.disableSave(true);
                try {
                    const res = await api('PUT', '/api/monitoring/logs/' + LOG_ID + '/items', { items: next });
                    if (res.log) log = res.log;
                    draft = (res.items || []).map((x) => ({
                        id: x.id, content: x.content || '', text: x.text || '', status: x.status || '未完成', note: x.note || '',
                    }));
                    ctx.close();
                    renderSummary();
                    renderTable();
                    setMsg('已保存', 'ok');
                } catch (err) {
                    ctx.setMsg((err && err.message) || '保存失败', 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    function exportExcel() {
        if (!log) return;
        const aoa = [];
        aoa.push(['项目', meta.projectName || '', '', '中心', (meta.centerNo || '') + (meta.centerName ? ' · ' + meta.centerName : '')]);
        aoa.push(['访视类型', log.monitor_type || '', '访视方式', modeText()]);
        aoa.push(['监查日期', dateRange(), '确认信', flagText(log.confirm_sent, '已发送', '未发送', log.confirm_date)]);
        aoa.push(['完成报告', flagText(log.report_done, '已完成', '未完成', log.report_date), '随访信', followupText()]);
        aoa.push([]);
        aoa.push(['序号', '监查内容', '监查详情', '备注', '状态']);
        draft.forEach((r, i) => {
            aoa.push([i + 1, r.content || '', r.text || '', r.note || '', r.status === '已完成' ? '已完成' : '未完成']);
        });
        const ws = XLSX.utils.aoa_to_sheet(aoa);
        ws['!cols'] = [{ wch: 8 }, { wch: 26 }, { wch: 36 }, { wch: 24 }, { wch: 10 }];
        const wb = XLSX.utils.book_new();
        wb.Props = { Title: '监查记录表', Author: 'CRA夏夏' };
        XLSX.utils.book_append_sheet(wb, ws, '监查记录表');
        const safe = (s) => String(s || '').replace(/[\\/:*?"<>|]/g, '-');
        const fname = safe(
            (meta.projectName || '项目') + '-' + (meta.centerNo || '') + '中心-' +
            (log.monitor_type || '监查') + '-' + (log.monitor_date || '')
        ) + '.xlsx';
        XLSX.writeFile(wb, fname);
        setMsg('已导出 Excel', 'ok');
    }

    bodyEl.addEventListener('click', function (e) {
        if (ARCHIVED) return;
        const tr = e.target.closest('tr[data-idx]');
        if (!tr) return;
        const idx = Number(tr.dataset.idx);
        if (e.target.closest('.mn-status-toggle')) {
            e.stopPropagation();
            toggleStatus(idx);
            return;
        }
        openItemModal(idx);
    });

    addBtn.addEventListener('click', function () {
        if (ARCHIVED) return;
        openItemModal(null);
    });

    exportBtn.addEventListener('click', function () {
        try { exportExcel(); } catch (err) { setMsg((err && err.message) || '导出失败', 'err'); }
    });

    (async function load() {
        try { await reload(); } catch (err) { setMsg((err && err.message) || '加载失败', 'err'); }
    })();
})();
