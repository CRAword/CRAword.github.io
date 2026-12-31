/* 邮件发送记录页：本项目历史发送记录（notify_log）按天折叠展示。
   「手动发送」与右侧规则抽屉、每日自动扫描共用同一引擎与 API。 */
(function () {
    const page = document.querySelector('.em-page');
    if (!page) return;
    const PROJECT_ID = Number(page.dataset.project);

    const listEl = document.getElementById('em-list');
    const countEl = document.getElementById('em-count');
    const emptyEl = document.getElementById('em-empty');
    const msgEl = document.getElementById('em-msg');
    const rescanBtn = document.getElementById('em-rescan');
    const clearBtn = document.getElementById('em-clear');
    const clearGroup = document.getElementById('em-clear-group');

    let lastLogs = [];
    let lastDays = [];
    const expanded = new Set();

    function dayStatsText(d) {
        const parts = [];
        if (d.hits !== null && d.hits !== undefined) parts.push('发现 ' + d.hits + ' 条');
        parts.push('发送 ' + d.sent_batches + ' 封');
        return parts.join(' · ');
    }

    function sentRow(day, r) {
        return '<tr class="em-row" data-day="' + day + '">' +
            '<td class="em-date" data-tip="' + esc(r.sent_at) + '">' + esc((r.sent_at || '').slice(11)) + '</td>' +
            '<td><span class="em-type">' + esc(r.rule_name) + '</span></td>' +
            '<td data-tip="' + esc(r.mail_subject) + '">' + esc(r.title) + '</td>' +
            '<td class="em-addr" data-tip="' + esc(r.to_addrs) + '" data-tip-overflow>' + esc(r.to_addrs) + '</td>' +
            '</tr>';
    }

    function scanRow(day, s) {
        const outcome = s.mail_sent ? '已发送'
            : (s.no_recipients ? '未发送：未配置收件邮箱（首页「设置」）'
                               : '未发送' + (s.mail_msg ? '：' + s.mail_msg : ''));
        return '<tr class="em-row em-row--scan" data-day="' + day + '"><td colspan="4">' +
            '<span class="em-scanline-time">' + esc(s.time) + '</span>' +
            (s.source === 'auto' ? '自动扫描' : '手动扫描') +
            ' · 发现 ' + s.hits + ' 条 · ' + outcome +
            '</td></tr>';
    }

    function renderLogs(logs, days) {
        const byDay = {};
        logs.forEach((r) => {
            const d = (r.sent_at || '').slice(0, 10);
            if (!d) return;
            (byDay[d] = byDay[d] || []).push(r);
        });
        const valid = new Set(days.map((d) => d.date));
        [...expanded].forEach((d) => { if (!valid.has(d)) expanded.delete(d); });
        let html = '';
        days.forEach((day) => {
            const open = expanded.has(day.date);
            html += '<tr class="em-day' + (open ? ' em-day--open' : '') + '" data-day="' + day.date + '">' +
                '<td colspan="4"><span class="em-day-chevron">▸</span>' +
                '<span class="em-day-date">' + esc(day.date) + '</span>' +
                '<span class="em-day-stats">' + esc(dayStatsText(day)) + '</span></td></tr>';
            if (!open) return;
            const rows = byDay[day.date] || [];
            rows.forEach((r) => { html += sentRow(day.date, r); });
            if (!rows.length) (day.scans || []).forEach((s) => { html += scanRow(day.date, s); });
        });
        listEl.innerHTML = html;
        countEl.textContent = logs.length ? '共 ' + logs.length + ' 条' : '';
        clearBtn.hidden = !(logs.length || days.length);
        clearGroup.hidden = clearBtn.hidden;
        emptyEl.hidden = !!(logs.length || days.length);
    }

    async function load() {
        try {
            const data = await api('GET', '/api/projects/' + PROJECT_ID + '/notify-logs');
            lastLogs = data.logs || [];
            lastDays = data.days || [];
            if (!expanded.size && lastDays.length) expanded.add(lastDays[0].date);
            renderLogs(lastLogs, lastDays);
        } catch (err) {
            setMsg(msgEl, err.message, 'error');
        }
    }

    listEl.addEventListener('click', (e) => {
        const tr = e.target.closest('tr.em-day');
        if (!tr) return;
        const d = tr.dataset.day;
        if (expanded.has(d)) expanded.delete(d); else expanded.add(d);
        renderLogs(lastLogs, lastDays);
    });

    clearBtn.addEventListener('click', async () => {
        const ok = await confirmDelete({
            title: '清空发送记录？',
            message: '本项目全部发送与扫描记录将被清空，且不可恢复；清空后下次扫描 / 发送时命中事项会按规则重新发送。',
            confirmText: '确认清空',
        });
        if (!ok) return;
        try {
            await api('DELETE', '/api/projects/' + PROJECT_ID + '/notify-logs');
            expanded.clear();
            setMsg(msgEl, '已清空发送记录', 'success');
            await load();
        } catch (err) {
            setMsg(msgEl, err.message, 'error');
        }
    });

    async function rescan() {
        rescanBtn.disabled = true;
        rescanBtn.textContent = '发送中…';
        setMsg(msgEl, '', '');
        try {
            const data = await api('POST', '/api/projects/' + PROJECT_ID + '/notify-scan');
            const proj = data.project;
            await load();
            if (proj.mail_sent) setMsg(msgEl, '已发送提醒邮件', 'success');
            else if (proj.no_recipients) setMsg(msgEl, proj.mail_msg || '命中但首页「设置」中未配置收件邮箱', 'error');
            else if (proj.hits) setMsg(msgEl, proj.mail_msg || '邮件发送失败', 'error');
        } catch (err) {
            setMsg(msgEl, err.message, 'error');
        } finally {
            rescanBtn.disabled = false;
            rescanBtn.textContent = '手动发送';
        }
    }

    rescanBtn.addEventListener('click', rescan);

    /* 数据在「发送记录」页签每次激活时拉取（打开项目配置时由 shell 触发一次） */
    document.addEventListener('settings:tab', (e) => {
        if (e.detail && e.detail.tab === 'mail-log') load();
    });
})();
