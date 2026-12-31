/* 监查 · 中心内部页（Level 2）：某中心的监查记录列表
   - 新增/编辑均用居中弹窗（访视类型四枚举 / 方式与远程原因 / 起止日期 / 确认信·报告·随访信状态与日期）
   - 整行点击进入该次监查的记录表与待办；「监查详情」列显示待办计数并作为入口
   - 编辑弹窗左下删除，原地二次点击确认（软删）；本中心监查记录 Excel 在「中心配置 → 监查计划」中导出
   - 记录按监查开始日期正序排列（行首序号即第 N 次监查）
   - 工具栏右侧浮起卡片显示该中心监查统计（监查频率 / 监查次数 / 下次监查日+状态胶囊 / 例数进度），
     最终监查后计划终止，卡片显示「已结束」；数据口径与中心列表一致（/api/projects/<pid>/monitoring-centers），
     监查频率在中心概览「中心配置 → 监查计划」中设置 */
(function () {
    const page = document.querySelector('.mn-center-page');
    if (!page) return;
    const CENTER_ID = Number(page.dataset.center);
    const PROJECT_ID = Number(page.dataset.project);
    const listEl = document.getElementById('mn-logs-list');
    const emptyEl = document.getElementById('mn-center-empty');
    const statsEl = document.getElementById('mn-center-stats');

    const addBtn = document.getElementById('mn-log-add');

    let logs = [];
    let centerStats = null;

    const VISIT_TYPES = ['启动监查', '常规监查', '有因监查', '最终监查'];
    const VISIT_MODES = ['现场监查', '远程监查'];

    function today() {
        const d = new Date();
        return d.getFullYear() + '-' +
            String(d.getMonth() + 1).padStart(2, '0') + '-' +
            String(d.getDate()).padStart(2, '0');
    }

    function dateRange(log) {
        const start = log.monitor_date || '';
        const end = log.end_date || '';
        if (!start) return '—';
        return end && end !== start ? start + ' ~ ' + end : start;
    }

    /* 记录内部入口：四类访视首次打开按模板生成，历史类型需已保存过记录表 */
    function hasLogPage(log) {
        return VISIT_TYPES.includes(log.monitor_type) || !!log.has_workbook;
    }

    function logUrl(log) {
        return '/project/' + PROJECT_ID + '/monitoring/log/' + log.id;
    }

    /* 入口文字即待办计数：没有待办显示「暂无待办」，某一段为 0 不显示 */
    function todoText(log) {
        const total = Number(log.todo_total) || 0;
        if (!total) return '暂无待办';
        const done = Number(log.todo_done) || 0;
        const open = Math.max(total - done, 0);
        let text = '监查待办 ' + total + ' 条';
        if (done) text += ' · 已完成 ' + done;
        if (open) text += ' · 未完成 ' + open;
        return text;
    }

    function logLink(log) {
        if (!hasLogPage(log)) return '<span class="cd-empty">—</span>';
        return '<a class="mn-log-link" href="' + logUrl(log) + '">' +
            esc(todoText(log)) + '</a>';
    }

    function typeHtml(log) {
        const t = VISIT_TYPES.includes(log.monitor_type) ? log.monitor_type : '常规监查';
        return '<span class="mn-visit-type">' + esc(t) + '</span>';
    }

    function modeHtml(log) {
        const mode = VISIT_MODES.includes(log.visit_mode) ? log.visit_mode : '现场监查';
        let html = '<span class="mn-mode">' + esc(mode) + '</span>';
        if (mode === '远程监查' && log.remote_reason) {
            html += '<span class="mn-mode-note" data-tip="' + esc(log.remote_reason) + '">ⓘ</span>';
        }
        return html;
    }

    function flagCell(on, onText, offText, date) {
        if (!on) return '<span class="mn-flag mn-flag--pending">' + offText + '</span>';
        return '<span class="mn-flag mn-flag--done">' + onText + '</span>' +
            (date ? '<span class="mn-flag-date">' + esc(date) + '</span>' : '');
    }

    function followupCell(log) {
        if (log.followup_na) {
            let html = '<span class="mn-flag mn-flag--pending">不适用</span>';
            if (log.followup_note) {
                html += '<span class="mn-mode-note" data-tip="' + esc(log.followup_note) + '">ⓘ</span>';
            }
            return html;
        }
        return flagCell(log.followup_sent, '已发送', '未发送', log.followup_date);
    }

    /* ---------------- 工具栏右侧：该中心监查统计（浮起卡片） ---------------- */
    function freqText(m, k) {
        const parts = [];
        if (m) parts.push(m + '个月');
        if (k) parts.push(k + '例');
        return parts.length ? parts.join(' · ') : '未设置';
    }

    /* 4 张卡片：监查频率 / 监查次数 / 下次监查日（下挂状态胶囊）/ 例数进度（达标标红） */
    function statsHtml(c) {
        const p = c.plan || {};
        const dateVal = (v) => v ? esc(v) : '<span class="col-empty">—</span>';
        const badgeHtml = p.badge && p.badge !== 'none'
            ? '<span class="mnp-badge mn-badge--' + p.badge + '">' + esc(p.status_text) + '</span>'
            : '';
        const nextHtml = p.closed
            ? '<span class="col-value mn-stat-ended" data-tip="已录入最终监查，监查计划已终止">已结束</span>'
            : '<span class="col-value">' + dateVal(p.next_date) + '</span>' + badgeHtml;
        const casesHtml = p.cases_target
            ? '<span class="col-value' + (p.cases_reached ? ' mn-cases--hit' : '') + '">新增' +
                p.cases_new + '/' + p.cases_target + '例</span>'
            : '<span class="col-value col-empty">—</span>';
        return '<div class="mn-stat-card">' +
            '<span class="col-label">监查频率</span>' +
            '<span class="col-value mn-freq-value">' + freqText(c.freq_months, c.freq_cases) + '</span></div>' +
            '<div class="mn-stat-card mn-stat-card--num">' +
            '<span class="col-label">监查次数</span>' +
            '<span class="col-value">' + c.log_count + '</span></div>' +
            '<div class="mn-stat-card mn-stat-card--date">' +
            '<span class="col-label">下次监查日</span>' +
            nextHtml + '</div>' +
            '<div class="mn-stat-card">' +
            '<span class="col-label">例数进度</span>' +
            casesHtml +
            '</div>';
    }

    function renderStats() {
        if (!centerStats) { statsEl.innerHTML = ''; return; }
        statsEl.innerHTML = statsHtml(centerStats);
    }

    async function loadStats() {
        const data = await api('GET', '/api/projects/' + PROJECT_ID + '/monitoring-centers?center_id=' + CENTER_ID);
        centerStats = (data.centers || []).find((x) => x.id === CENTER_ID) || null;
        renderStats();
    }

    /* ---------------- 新增 / 编辑弹窗（log 为空 = 新增） ---------------- */
    function openLogModal(log) {
        const editing = !!log;
        openModal(editing ? '编辑监查记录' : '新增监查记录', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal', 'ui-record-modal--wide');
            const flagRow = (key, label, offText) =>
                '<div class="ui-field">' +
                '  <span class="ui-field-label">' + esc(label) + '</span>' +
                '  <div class="ui-radio-row ui-inline-label">' +
                '    <label><input type="checkbox" data-k="' + key + '">' +
                '      <span class="mn-flag-text">' + esc(offText) + '</span></label>' +
                CraForm.date(key + '_date', '') +
                '  </div>' +
                '</div>';
            body.innerHTML =
                '<div class="ui-form ui-form--2">' +
                CraForm.field('访视类型', CraForm.select('monitor_type', VISIT_TYPES, '常规监查', false)) +
                CraForm.field('访视方式', CraForm.select('visit_mode', VISIT_MODES, '现场监查', false)) +
                '<div class="ui-field ui-field--full" data-field="remote" hidden>' +
                '  <span class="ui-field-label">远程原因</span>' +
                CraForm.textarea('remote_reason', '', '远程监查的原因（必填）', 2) +
                '</div>' +
                CraForm.field('开始日期', CraForm.date('monitor_date', '')) +
                CraForm.field('结束日期', CraForm.date('end_date', '')) +
                '<div class="ui-form-section">信函与报告</div>' +
                flagRow('confirm', '确认信', '未发送') +
                flagRow('report', '完成报告', '未完成') +
                '<div class="ui-field ui-field--full">' +
                '  <span class="ui-field-label">随访信</span>' +
                '  <div class="ui-radio-row ui-inline-label">' +
                '    <label><input type="checkbox" data-k="followup">' +
                '      <span class="mn-flag-text">未发送</span></label>' +
                '    <label><input type="checkbox" data-k="followup_na">' +
                '      <span>不适用</span></label>' +
                CraForm.date('followup_date', '') +
                '    <input type="text" class="input input-sm" data-k="followup_note" ' +
                '      placeholder="备注（可选）" maxlength="200" hidden>' +
                '  </div>' +
                '</div>' +
                '</div>';

            const q = (key) => body.querySelector('[data-k="' + key + '"]');
            const fType = q('monitor_type');
            const fMode = q('visit_mode');
            const fReason = q('remote_reason');
            const fDate = q('monitor_date');
            const fEnd = q('end_date');
            const remoteField = body.querySelector('[data-field="remote"]');

            if (editing) {
                fType.value = VISIT_TYPES.includes(log.monitor_type) ? log.monitor_type : '常规监查';
                fMode.value = VISIT_MODES.includes(log.visit_mode) ? log.visit_mode : '现场监查';
                fReason.value = log.remote_reason || '';
                fDate.value = log.monitor_date || '';
                fEnd.value = log.end_date || log.monitor_date || '';
            } else {
                fType.value = '常规监查';
                fMode.value = '现场监查';
                fDate.value = today();
                fEnd.value = today();
            }

            const syncMode = () => {
                const remote = fMode.value === '远程监查';
                remoteField.hidden = !remote;
                if (!remote) fReason.value = '';
            };
            fMode.addEventListener('change', syncMode);
            syncMode();

            const bindFlag = (key, on, date, onText, offText) => {
                const cb = q(key);
                const inp = q(key + '_date');
                const txt = cb.parentElement.querySelector('.mn-flag-text');
                cb.checked = !!on;
                inp.value = date || '';
                const sync = () => {
                    inp.disabled = !cb.checked;
                    if (cb.checked) {
                        if (!inp.value) inp.value = today();
                        txt.textContent = onText;
                    } else {
                        inp.value = '';
                        txt.textContent = offText;
                    }
                };
                cb.addEventListener('change', sync);
                sync();
                return { cb, inp };
            };
            const flags = {
                confirm: bindFlag('confirm', editing ? log.confirm_sent : 0,
                    editing ? log.confirm_date : '', '已发送', '未发送'),
                report: bindFlag('report', editing ? log.report_done : 0,
                    editing ? log.report_date : '', '已完成', '未完成'),
            };
            const fFollowCb = q('followup');
            const fFollowNaCb = q('followup_na');
            const fFollowText = fFollowCb.parentElement.querySelector('.mn-flag-text');
            const fFollowDate = q('followup_date');
            const fFollowNote = q('followup_note');
            if (editing) {
                fFollowCb.checked = !!log.followup_sent;
                fFollowNaCb.checked = !!log.followup_na;
                fFollowDate.value = log.followup_date || '';
                fFollowNote.value = log.followup_note || '';
            }
            const syncFollowup = (changed) => {
                if (changed === 'sent' && fFollowCb.checked) fFollowNaCb.checked = false;
                if (changed === 'na' && fFollowNaCb.checked) fFollowCb.checked = false;
                const sent = fFollowCb.checked;
                const na = fFollowNaCb.checked;
                fFollowText.textContent = sent ? '已发送' : '未发送';
                fFollowDate.hidden = na;
                fFollowDate.disabled = !sent;
                fFollowNote.hidden = !na;
                if (sent) {
                    if (!fFollowDate.value) fFollowDate.value = today();
                } else {
                    fFollowDate.value = '';
                }
            };
            fFollowCb.addEventListener('change', () => syncFollowup('sent'));
            fFollowNaCb.addEventListener('change', () => syncFollowup('na'));
            syncFollowup();
            CraForm.autoGrow(body);
            fDate.focus();

            if (editing) {
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'btn btn-ghost btn-sm ov-mt-del';
                delBtn.textContent = '删除';
                ctx.foot.insertBefore(delBtn, ctx.foot.firstChild);
                armButton(delBtn, async () => {
                    try {
                        await api('DELETE', '/api/monitoring/logs/' + log.id);
                        ctx.close();
                        await load();
                    } catch (err) {
                        ctx.setMsg(err.message, 'error');
                    }
                }, '确认删除');
            }

            return async () => {
                if (!fDate.value) { ctx.setMsg('请选择开始日期', 'error'); fDate.focus(); return; }
                if (fEnd.value && fEnd.value < fDate.value) {
                    ctx.setMsg('结束日期不能早于开始日期', 'error'); fEnd.focus(); return;
                }
                const remote = fMode.value === '远程监查';
                const reason = fReason.value.trim();
                if (remote && !reason) {
                    ctx.setMsg('请填写远程监查原因', 'error'); fReason.focus(); return;
                }
                for (const item of [
                    ['确认信发送日期', flags.confirm],
                    ['报告完成日期', flags.report],
                ]) {
                    if (item[1].cb.checked && !item[1].inp.value) {
                        ctx.setMsg('请选择' + item[0], 'error'); item[1].inp.focus(); return;
                    }
                }
                if (fFollowCb.checked && !fFollowDate.value) {
                    ctx.setMsg('请选择随访信发送日期', 'error'); fFollowDate.focus(); return;
                }
                const payload = {
                    monitor_date: fDate.value,
                    end_date: fEnd.value,
                    monitor_type: fType.value,
                    visit_mode: fMode.value,
                    remote_reason: remote ? reason : '',
                    confirm_sent: flags.confirm.cb.checked ? 1 : 0,
                    confirm_date: flags.confirm.cb.checked ? flags.confirm.inp.value : '',
                    report_done: flags.report.cb.checked ? 1 : 0,
                    report_date: flags.report.cb.checked ? flags.report.inp.value : '',
                    followup_sent: fFollowCb.checked ? 1 : 0,
                    followup_date: fFollowCb.checked ? fFollowDate.value : '',
                    followup_na: fFollowNaCb.checked ? 1 : 0,
                    followup_note: fFollowNaCb.checked ? fFollowNote.value.trim() : '',
                };
                if (!editing) payload.center_id = CENTER_ID;
                ctx.disableSave(true);
                try {
                    if (editing) await api('PUT', '/api/monitoring/logs/' + log.id, payload);
                    else await api('POST', '/api/projects/' + PROJECT_ID + '/monitoring/logs', payload);
                    ctx.close();
                    await load();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }
    addBtn.addEventListener('click', () => openLogModal(null));

    /* ---------------- 记录表格 ---------------- */
    function buildView(log, idx) {
        const tr = document.createElement('tr');
        tr.className = 'cd-row';
        tr.innerHTML =
            '<td class="cd-cell">' + (idx + 1) + '</td>' +
            '<td class="cd-cell">' + typeHtml(log) + '</td>' +
            '<td class="cd-cell mn-mode-cell">' + modeHtml(log) + '</td>' +
            '<td class="cd-cell mn-date-cell">' + esc(dateRange(log)) + '</td>' +
            '<td class="cd-cell mn-flag-cell">' +
                flagCell(log.confirm_sent, '已发送', '未发送', log.confirm_date) + '</td>' +
            '<td class="cd-cell mn-flag-cell">' +
                flagCell(log.report_done, '已完成', '未完成', log.report_date) + '</td>' +
            '<td class="cd-cell mn-flag-cell">' + followupCell(log) + '</td>' +
            '<td class="cd-cell">' + logLink(log) + '</td>' +
            '<td class="cd-cell cd-cell--actions"></td>';

        const act = tr.querySelector('.cd-cell--actions');
        const editBtn = document.createElement('button');
        editBtn.className = 'btn btn-ghost btn-sm';
        editBtn.textContent = '编辑';
        act.append(editBtn);

        CraTable.bindEditRow(tr, () => {
            if (hasLogPage(log)) window.location.href = logUrl(log);
            else openLogModal(log);
        }, '第 ' + (idx + 1) + ' 次监查记录');
        editBtn.addEventListener('click', () => openLogModal(log));
        return tr;
    }

    function render() {
        listEl.innerHTML = '';
        logs.forEach((log, i) => {
            listEl.appendChild(buildView(log, i));
        });
        emptyEl.hidden = logs.length > 0;
    }

    async function load() {
        const data = await api('GET', '/api/projects/' + PROJECT_ID +
            '/monitoring/logs?center_id=' + CENTER_ID);
        logs = data.logs || [];
        render();
        loadStats().catch(() => { /* 统计列静默失败，记录列表不受影响 */ });
    }

    load().catch((err) => alert(err.message));
})();
