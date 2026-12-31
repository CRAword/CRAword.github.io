/* 监查记录与下次监查（网页版）：
   - 中心监查频率（按月份 / 按新增入组例数）与下次监查日推算，口径与桌面版一致
   - 中心监查记录列表 / 新增 / 编辑 / 软删除（进回收站可恢复）
   说明：网页版暂不提供监查详情工作簿、监查提示与记录导出，后续再补 */
(function () {
    const API = window.CRA_API;
    const DB = window.CRA_DB;
    const D = window.CRA_DOMAIN;
    const U = window.CRA_UTIL;

    const VISIT_TYPES = ['启动监查', '常规监查', '有因监查', '最终监查'];
    const VISIT_MODES = ['现场监查', '远程监查'];

    function text(v) { return String(v == null ? '' : v).trim(); }

    function rowToLog(r) {
        return {
            id: r.id,
            project_id: r.project_id,
            center_id: r.center_id,
            monitor_date: r.monitor_date || '',
            end_date: r.end_date || '',
            monitor_type: r.monitor_type || '',
            visit_mode: r.visit_mode || '',
            remote_reason: r.remote_reason || '',
            confirm_sent: r.confirm_sent || 0,
            confirm_date: r.confirm_date || '',
            report_done: r.report_done || 0,
            report_date: r.report_date || '',
            followup_sent: r.followup_sent || 0,
            followup_date: r.followup_date || '',
            followup_na: r.followup_na || 0,
            followup_note: r.followup_note || '',
            created_at: r.created_at || '',
        };
    }

    function parseYmd(s) {
        const t = text(s);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
        return U.parseISO(t);
    }

    /* ---------------- 监查明细（监查内容 / 待办事项） ---------------- */
    function loadItems(lid) {
        return DB.q('SELECT * FROM monitoring_log_items WHERE log_id=? ORDER BY seq ASC, id ASC', [lid]).map((x) => ({
            id: x.id, seq: x.seq,
            content: x.content || '',
            text: x.todo_text || '',
            status: x.status === '已完成' ? '已完成' : '未完成',
            note: x.note || '',
        }));
    }

    function logTodoCounts(lid) {
        const rows = DB.q("SELECT status FROM monitoring_log_items WHERE log_id=? AND TRIM(todo_text)<>''", [lid]);
        const total = rows.length;
        const done = rows.filter((x) => x.status === '已完成').length;
        return { total: total, done: done, open: total - done };
    }

    function withTodoCounts(log, lid) {
        const c = logTodoCounts(lid);
        log.has_workbook = true;
        log.todo_total = c.total;
        log.todo_done = c.done;
        log.todo_open = c.open;
        return log;
    }

    function normItemStatus(v) {
        return v === '已完成' ? '已完成' : '未完成';
    }

    /* ---------------- 下次监查计划 ---------------- */
    function computePlans(pid, centerId) {
        let where = 'project_id=? AND deleted_at IS NULL';
        const params = [pid];
        if (centerId == null) {
            where += " AND archived_at=''";
        } else {
            where += ' AND id=?';
            params.push(centerId);
        }
        const rows = DB.q('SELECT * FROM centers WHERE ' + where + ' ORDER BY CAST(center_no AS INTEGER), center_no', params);

        const freqMap = {};
        DB.q('SELECT center_id, freq_months, freq_cases FROM monitoring_center_freq WHERE project_id=?', [pid])
            .forEach((f) => { freqMap[f.center_id] = [f.freq_months, f.freq_cases]; });

        const today = U.todayISO();
        const todayD = parseYmd(today);

        // 各中心最近一次已完成监查的结束日（结束日为空按开始日；未来结束日视为进行中，不计入）
        const lastLog = {};
        DB.q("SELECT center_id, MAX(COALESCE(NULLIF(end_date,''), monitor_date)) AS d FROM monitoring_logs " +
            "WHERE project_id=? AND deleted_at IS NULL AND monitor_date<>'' " +
            "AND COALESCE(NULLIF(end_date,''), monitor_date) <= ? GROUP BY center_id", [pid, today])
            .forEach((x) => { lastLog[x.center_id] = x.d; });

        // 录入过最终监查的中心，监查计划终止
        const closed = {};
        DB.q("SELECT DISTINCT center_id FROM monitoring_logs WHERE project_id=? AND deleted_at IS NULL AND monitor_type='最终监查'", [pid])
            .forEach((x) => { closed[x.center_id] = true; });

        // 首例入组日期
        const firstEnr = {};
        DB.q("SELECT center_id, MIN(enrollment_date) AS d FROM subjects WHERE project_id=? AND status='入组' " +
            "AND deleted_at IS NULL AND enrollment_date<>'' GROUP BY center_id", [pid])
            .forEach((x) => { firstEnr[x.center_id] = x.d; });

        // 全部入组受试者（数 base 之后新增例数）
        const enrDates = {};
        DB.q("SELECT center_id, enrollment_date FROM subjects WHERE project_id=? AND status='入组' " +
            "AND deleted_at IS NULL AND enrollment_date<>''", [pid])
            .forEach((x) => { (enrDates[x.center_id] = enrDates[x.center_id] || []).push(x.enrollment_date); });

        function emptyPlan(last, badge, statusText, isClosed) {
            return {
                last_date: last || null, next_date: null, badge: badge, status_text: statusText,
                closed: !!isClosed, cases_new: null, cases_target: null, cases_reached: false,
            };
        }

        function buildPlan(cid, fm, fk) {
            const last = lastLog[cid] || null;
            if (closed[cid]) return emptyPlan(last, 'ended', '已结束', true);
            const monthsOn = !!fm;
            const casesOn = !!fk;
            if (!monthsOn && !casesOn) return emptyPlan(last, 'none', '—', false);

            const base = last || firstEnr[cid] || null;
            const baseD = base ? parseYmd(base) : null;

            // 例数：有监查→数末次监查结束日之后（严格晚于）；从未监查→首例起全部计入
            let newCases = 0;
            let caseTriggerD = null;
            if (casesOn && baseD) {
                let after;
                if (last) {
                    after = (enrDates[cid] || []).filter((ds) => {
                        const dd = parseYmd(ds);
                        return dd && dd.getTime() > baseD.getTime();
                    }).sort();
                } else {
                    after = (enrDates[cid] || []).slice().sort();
                }
                newCases = after.length;
                if (newCases >= fk) caseTriggerD = parseYmd(after[fk - 1]);
            }

            const monthsD = (monthsOn && baseD) ? U.addMonths(baseD, fm) : null;
            let nextD = null;
            [monthsD, caseTriggerD].forEach((d) => {
                if (d && (!nextD || d.getTime() < nextD.getTime())) nextD = d;
            });

            let badge = 'none';
            let statusText = '—';
            if (nextD) {
                const days = U.diffDays(nextD, todayD);
                if (days < 0) {
                    badge = 'over';
                    statusText = '超期' + (-days) + '天';
                } else if (days === 0) {
                    badge = 'today';
                    statusText = '今日监查';
                } else {
                    badge = 'future';
                    statusText = '距监查' + days + '天';
                }
            }
            return {
                last_date: last, next_date: nextD ? U.fmtDate(nextD) : null,
                badge: badge, status_text: statusText, closed: false,
                cases_new: newCases,
                cases_target: casesOn ? fk : null,
                cases_reached: !!(casesOn && newCases >= fk),
            };
        }

        const out = [];
        rows.forEach((r) => {
            const hasFreq = Object.prototype.hasOwnProperty.call(freqMap, r.id);
            const fm = hasFreq ? freqMap[r.id][0] : 2;
            const fk = hasFreq ? freqMap[r.id][1] : 2;
            const logCount = DB.scalar(
                'SELECT COUNT(*) FROM monitoring_logs WHERE center_id=? AND project_id=? AND deleted_at IS NULL',
                [r.id, pid]) || 0;
            out.push({
                id: r.id, center_no: r.center_no, center_name: r.center_name,
                freq_months: fm, freq_cases: fk, log_count: logCount,
                plan: buildPlan(r.id, fm, fk),
            });
        });
        return out;
    }

    API.get('/api/projects/:pid/monitoring-centers', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        let cid = null;
        const raw = ctx.query.center_id;
        if (raw != null && raw !== '') {
            cid = Number(raw);
            if (!Number.isInteger(cid)) cid = null;
            else D.getCenter(cid, pid);
        }
        return { ok: true, centers: computePlans(pid, cid) };
    });

    function parseFreq(v) {
        if (v == null) return { ok: true, n: null };
        if (typeof v === 'boolean') return { ok: false };
        const n = Number(v);
        if (!Number.isInteger(n) || n < 1 || n > 999) return { ok: false };
        return { ok: true, n: n };
    }

    API.put('/api/projects/:pid/monitoring-centers/:cid/freq', (ctx) => {
        const pid = ctx.params.pid;
        const cid = ctx.params.cid;
        D.getProject(pid);
        const center = DB.q1('SELECT id FROM centers WHERE id=? AND project_id=? AND deleted_at IS NULL', [cid, pid]);
        if (!center) throw new API.Error(404, '中心不存在');
        const data = ctx.body || {};
        const months = parseFreq(data.freq_months);
        const cases = parseFreq(data.freq_cases);
        if (!months.ok || !cases.ok) throw new API.Error(400, '启用的监查频率需为 1~999 的整数');
        const now = U.nowTs();
        const row = DB.q1('SELECT id FROM monitoring_center_freq WHERE project_id=? AND center_id=?', [pid, cid]);
        if (row) {
            DB.run('UPDATE monitoring_center_freq SET freq_months=?, freq_cases=?, updated_at=? WHERE id=?',
                [months.n, cases.n, now, row.id]);
        } else {
            DB.run('INSERT INTO monitoring_center_freq (project_id, center_id, freq_months, freq_cases, created_at, updated_at) ' +
                'VALUES (?,?,?,?,?,?)', [pid, cid, months.n, cases.n, now, now]);
        }
        return { ok: true, freq_months: months.n, freq_cases: cases.n };
    });

    /* ---------------- 监查记录 ---------------- */
    function parseFlags(data) {
        const out = {};
        [
            ['confirm_sent', 'confirm_date', '确认信发送日期'],
            ['report_done', 'report_date', '报告完成日期'],
        ].forEach(([onKey, dateKey, label]) => {
            const on = data[onKey] ? 1 : 0;
            const d = text(data[dateKey]);
            if (on && !d) throw new API.Error(400, '请选择' + label);
            out[onKey] = on;
            out[dateKey] = on ? d : '';
        });
        const na = data.followup_na ? 1 : 0;
        const on = na ? 0 : (data.followup_sent ? 1 : 0);
        const d = text(data.followup_date);
        if (on && !d) throw new API.Error(400, '请选择随访信发送日期');
        const note = na ? text(data.followup_note) : '';
        if (note.length > 200) throw new API.Error(400, '随访信备注不超过200字');
        out.followup_sent = on;
        out.followup_date = on ? d : '';
        out.followup_na = na;
        out.followup_note = note;
        return out;
    }

    function buildLogPayload(data, fallback) {
        const fb = fallback || null;
        let start = text(data.monitor_date);
        if (!start && fb) start = fb.monitor_date || '';
        let end = text(data.end_date);
        if (!end && fb) end = fb.end_date || '';
        if (!start) throw new API.Error(400, '请选择监查开始日期');
        if (end && end < start) throw new API.Error(400, '结束日期不能早于开始日期');

        const monitorType = text(data.monitor_type) || (fb ? fb.monitor_type : '常规监查');
        if (VISIT_TYPES.indexOf(monitorType) < 0) throw new API.Error(400, '访视类型无效');
        const visitMode = text(data.visit_mode) || (fb ? fb.visit_mode : '现场监查');
        if (VISIT_MODES.indexOf(visitMode) < 0) throw new API.Error(400, '访视方式无效');
        let remoteReason = text(data.remote_reason);
        if (visitMode === '远程监查') {
            if (!remoteReason && fb) remoteReason = text(fb.remote_reason);
            if (!remoteReason) throw new API.Error(400, '请填写远程监查原因');
        } else {
            remoteReason = '';
        }
        const flags = parseFlags(data);
        return {
            monitor_date: start, end_date: end, monitor_type: monitorType,
            visit_mode: visitMode, remote_reason: remoteReason,
            confirm_sent: flags.confirm_sent, confirm_date: flags.confirm_date,
            report_done: flags.report_done, report_date: flags.report_date,
            followup_sent: flags.followup_sent, followup_date: flags.followup_date,
            followup_na: flags.followup_na, followup_note: flags.followup_note,
        };
    }

    API.get('/api/projects/:pid/monitoring/logs', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const cid = Number(ctx.query.center_id || 0);
        if (!cid) throw new API.Error(400, '缺少 center_id');
        const rows = DB.q(
            'SELECT * FROM monitoring_logs WHERE project_id=? AND center_id=? AND deleted_at IS NULL ' +
            'ORDER BY monitor_date ASC, id ASC', [pid, cid]);
        const logs = rows.map((r) => withTodoCounts(rowToLog(r), r.id));
        return { ok: true, logs: logs };
    });

    API.get('/api/monitoring/logs/:lid', (ctx) => {
        const lid = ctx.params.lid;
        const row = DB.q1('SELECT * FROM monitoring_logs WHERE id=? AND deleted_at IS NULL', [lid]);
        if (!row) throw new API.Error(404, '监查记录不存在');
        const prow = DB.q1('SELECT id, short_name FROM projects WHERE id=?', [row.project_id]);
        const crow = DB.q1('SELECT id, center_no, center_name, archived_at FROM centers WHERE id=?', [row.center_id]);
        const all = DB.q('SELECT id FROM monitoring_logs WHERE project_id=? AND center_id=? AND deleted_at IS NULL ' +
            'ORDER BY monitor_date ASC, id ASC', [row.project_id, row.center_id]);
        const index = all.findIndex((x) => x.id === row.id) + 1;
        return {
            ok: true,
            log: withTodoCounts(rowToLog(row), row.id),
            items: loadItems(row.id),
            index: index,
            project: prow || null,
            center: crow || null,
        };
    });

    API.put('/api/monitoring/logs/:lid/items', (ctx) => {
        const lid = ctx.params.lid;
        const row = DB.q1('SELECT * FROM monitoring_logs WHERE id=? AND deleted_at IS NULL', [lid]);
        if (!row) throw new API.Error(404, '监查记录不存在');
        const raw = ctx.body && ctx.body.items;
        if (!Array.isArray(raw)) throw new API.Error(400, '记录内容格式不正确');
        if (raw.length > 500) throw new API.Error(400, '单次监查最多记录 500 行');
        const cleaned = [];
        raw.forEach((it) => {
            if (!it || typeof it !== 'object') return;
            const content = text(it.content);
            const todoText = text(it.text);
            const note = text(it.note);
            if (!content && !todoText && !note) return;
            if (content.length > 500) throw new API.Error(400, '监查内容不超过 500 字');
            if (todoText.length > 2000) throw new API.Error(400, '待办事项不超过 2000 字');
            if (note.length > 500) throw new API.Error(400, '备注不超过 500 字');
            cleaned.push({ content, todo_text: todoText, status: normItemStatus(it.status), note });
        });
        const now = U.nowTs();
        DB.tx(() => {
            DB.run('DELETE FROM monitoring_log_items WHERE log_id=?', [lid]);
            cleaned.forEach((x, i) => {
                DB.run('INSERT INTO monitoring_log_items (log_id, project_id, center_id, seq, content, todo_text, status, note, created_at, updated_at) ' +
                    'VALUES (?,?,?,?,?,?,?,?,?,?)',
                    [lid, row.project_id, row.center_id, i + 1, x.content, x.todo_text, x.status, x.note, now, now]);
            });
        });
        return { ok: true, items: loadItems(lid), log: withTodoCounts(rowToLog(row), row.id) };
    });

    API.put('/api/monitoring/logs/:lid/todos/:row', (ctx) => {
        const lid = ctx.params.lid;
        const rid = ctx.params.row;
        const log = DB.q1('SELECT * FROM monitoring_logs WHERE id=? AND deleted_at IS NULL', [lid]);
        if (!log) throw new API.Error(404, '监查记录不存在');
        const item = DB.q1('SELECT * FROM monitoring_log_items WHERE id=? AND log_id=?', [rid, lid]);
        if (!item) throw new API.Error(404, '待办事项不存在');
        const b = ctx.body || {};
        const content = b.content != null ? text(b.content) : (item.content || '');
        const todoText = b.text != null ? text(b.text) : text(item.todo_text);
        if (!todoText) throw new API.Error(400, '待办事项不能为空');
        if (content.length > 500) throw new API.Error(400, '监查内容不超过 500 字');
        if (todoText.length > 2000) throw new API.Error(400, '待办事项不超过 2000 字');
        const note = b.note != null ? text(b.note) : (item.note || '');
        if (note.length > 500) throw new API.Error(400, '备注不超过 500 字');
        const status = normItemStatus(b.status);
        DB.run('UPDATE monitoring_log_items SET content=?, todo_text=?, status=?, note=?, updated_at=? WHERE id=?',
            [content, todoText, status, note, U.nowTs(), rid]);
        return { ok: true, item: { id: Number(rid), seq: item.seq, content: content, text: todoText, status: status, note: note } };
    });

    API.del('/api/monitoring/logs/:lid/todos/:row', (ctx) => {
        const lid = ctx.params.lid;
        const rid = ctx.params.row;
        const log = DB.q1('SELECT * FROM monitoring_logs WHERE id=? AND deleted_at IS NULL', [lid]);
        if (!log) throw new API.Error(404, '监查记录不存在');
        const item = DB.q1('SELECT * FROM monitoring_log_items WHERE id=? AND log_id=?', [rid, lid]);
        if (!item) throw new API.Error(404, '待办事项不存在');
        DB.tx(() => {
            DB.run('DELETE FROM monitoring_log_items WHERE id=? AND log_id=?', [rid, lid]);
            const rest = DB.q('SELECT id FROM monitoring_log_items WHERE log_id=? ORDER BY seq ASC, id ASC', [lid]);
            rest.forEach((r, i) => { DB.run('UPDATE monitoring_log_items SET seq=? WHERE id=?', [i + 1, r.id]); });
        });
        return { ok: true };
    });

    /* 中心层数据导出：本中心全部监查记录列表 */
    API.get('/api/projects/:pid/monitoring/export', (ctx) => {
        const pid = ctx.params.pid;
        const project = D.getProject(pid);
        const cid = Number(ctx.query.center || 0);
        if (!cid) throw new API.Error(400, '缺少中心');
        const center = D.getCenter(cid, pid);
        const logs = DB.q('SELECT * FROM monitoring_logs WHERE project_id=? AND center_id=? AND deleted_at IS NULL ' +
            'ORDER BY monitor_date ASC, id ASC', [pid, cid]);
        const rows = logs.map((l, i) => {
            const c = logTodoCounts(l.id);
            const todoText = c.total ? ('未完成 ' + c.open + ' / 共 ' + c.total + ' 条') : '暂无待办';
            return [
                i + 1, l.monitor_type || '', l.visit_mode || '', l.monitor_date || '', l.end_date || '',
                l.confirm_sent ? '已发送' : '未发送', l.confirm_sent ? (l.confirm_date || '') : '',
                l.report_done ? '已完成' : '未完成', l.report_done ? (l.report_date || '') : '',
                l.followup_na ? '不适用' : (l.followup_sent ? '已发送' : '未发送'),
                l.followup_na ? (l.followup_note || '') : (l.followup_sent ? (l.followup_date || '') : ''),
                todoText,
            ];
        });
        const payload = {
            workbook_name: '监查记录',
            sheets: [{
                name: '监查记录', single_header: true,
                columns: [
                    { label: '序号', width: 56 }, { label: '访视类型', width: 96 }, { label: '访视方式', width: 96 },
                    { label: '监查开始日期', width: 108 }, { label: '监查结束日期', width: 108 },
                    { label: '确认信', width: 76 }, { label: '确认信日期', width: 108 },
                    { label: '完成报告', width: 84 }, { label: '完成报告日期', width: 108 },
                    { label: '随访信', width: 76 }, { label: '随访信日期 / 备注', width: 150 },
                    { label: '监查待办', width: 140 },
                ],
                rows: rows,
            }],
        };
        const blob = window.CRA_EXPORT.buildTableBlob(payload);
        const p = D.rowToProject(project);
        const name = (p.short_name || '项目') + '-' + (center.center_no || '') + '中心-监查记录-' + U.todayISO() + '.xlsx';
        return {
            __blob: blob,
            headers: {
                'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(name),
                'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            },
        };
    });

    API.post('/api/projects/:pid/monitoring/logs', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const data = ctx.body || {};
        const cid = Number(data.center_id || 0);
        if (!cid) throw new API.Error(400, '缺少中心');
        D.getCenter(cid, pid);
        const p = buildLogPayload(data, null);
        const now = U.nowTs();
        const r = DB.run(
            'INSERT INTO monitoring_logs (project_id, center_id, monitor_date, end_date, monitor_type, visit_mode, ' +
            'remote_reason, confirm_sent, confirm_date, report_done, report_date, followup_sent, followup_date, ' +
            'followup_na, followup_note, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
            [pid, cid, p.monitor_date, p.end_date, p.monitor_type, p.visit_mode, p.remote_reason,
                p.confirm_sent, p.confirm_date, p.report_done, p.report_date, p.followup_sent,
                p.followup_date, p.followup_na, p.followup_note, now]);
        const row = DB.q1('SELECT * FROM monitoring_logs WHERE id=?', [r.lastId]);
        return { ok: true, log: rowToLog(row) };
    });

    API.put('/api/monitoring/logs/:lid', (ctx) => {
        const lid = ctx.params.lid;
        const row = DB.q1('SELECT * FROM monitoring_logs WHERE id=? AND deleted_at IS NULL', [lid]);
        if (!row) throw new API.Error(404, '监查记录不存在');
        const p = buildLogPayload(ctx.body || {}, row);
        DB.run(
            'UPDATE monitoring_logs SET monitor_date=?, end_date=?, monitor_type=?, visit_mode=?, remote_reason=?, ' +
            'confirm_sent=?, confirm_date=?, report_done=?, report_date=?, followup_sent=?, followup_date=?, ' +
            'followup_na=?, followup_note=? WHERE id=?',
            [p.monitor_date, p.end_date, p.monitor_type, p.visit_mode, p.remote_reason,
                p.confirm_sent, p.confirm_date, p.report_done, p.report_date, p.followup_sent,
                p.followup_date, p.followup_na, p.followup_note, lid]);
        const updated = DB.q1('SELECT * FROM monitoring_logs WHERE id=?', [lid]);
        return { ok: true, log: rowToLog(updated) };
    });

    API.del('/api/monitoring/logs/:lid', (ctx) => {
        const lid = ctx.params.lid;
        const row = DB.q1('SELECT * FROM monitoring_logs WHERE id=? AND deleted_at IS NULL', [lid]);
        if (!row) throw new API.Error(404, '监查记录不存在');
        D.softDeleteOne('monitoring_logs', row.id);
        return { ok: true };
    });

    /* 供待办通知等其他模块复用下次监查日推算口径 */
    window.CRA_MONITORING = { computePlans: computePlans };
})();
