/* 受试者 / 随访记录 / 终点记录 / 计划外访视 / 档案 接口 */
(function () {
    const API = window.CRA_API;
    const DB = window.CRA_DB;
    const D = window.CRA_DOMAIN;
    const U = window.CRA_UTIL;
    const { nowTs, parseISOStrict, todayISO } = U;

    function asDate(v) {
        const t = String(v == null ? '' : v).trim();
        if (!t) return '';
        return parseISOStrict(t) || null;
    }
    function subjectPayload(data, pid, excludeId) {
        const screeningNo = String(data.screening_no || '').trim();
        if (!screeningNo) throw new API.Error(400, '筛选号不能为空');
        const centerId = Number(data.center_id);
        if (!DB.q1('SELECT id FROM centers WHERE id=? AND project_id=? AND deleted_at IS NULL', [centerId, pid])) {
            throw new API.Error(400, '请选择所属中心');
        }
        const status = data.status || '入组';
        if (!['入组', '筛败'].includes(status)) throw new API.Error(400, '筛选结果需为入组或筛败');
        const consentDate = asDate(data.consent_date);
        if (consentDate === null) throw new API.Error(400, '请选择知情日期');
        if (!consentDate) throw new API.Error(400, '请选择知情日期');
        const sNorm = D.dedupKey(screeningNo);
        let sql = 'SELECT id FROM subjects WHERE project_id=? AND center_id=? AND screening_norm=? AND deleted_at IS NULL';
        const params = [pid, centerId, sNorm];
        if (excludeId != null) { sql += ' AND id<>?'; params.push(excludeId); }
        if (DB.q1(sql, params)) throw new API.Error(400, '该中心下筛选号 ' + screeningNo + ' 已存在');
        const payload = {
            center_id: centerId, screening_no: screeningNo, screening_norm: sNorm,
            name: String(data.name || '').trim(), sex: String(data.sex || '').trim(),
            consent_date: consentDate, status,
            random_no: '', random_norm: '', enrollment_date: '', baseline_date: '', group_name: '',
            screen_failure_reason: '',
            screen_failure_date: asDate(data.screen_failure_date) || '',
        };
        if (payload.screen_failure_date === null) payload.screen_failure_date = '';
        if (status === '入组') {
            const randomNo = D.normIdValue(data.random_no);
            if (!randomNo) throw new API.Error(400, '请填写随机号');
            const rNorm = D.dedupKey(randomNo);
            let sql2 = 'SELECT id FROM subjects WHERE project_id=? AND random_norm=? AND deleted_at IS NULL';
            const p2 = [pid, rNorm];
            if (excludeId != null) { sql2 += ' AND id<>?'; p2.push(excludeId); }
            if (DB.q1(sql2, p2)) throw new API.Error(400, '随机号 ' + randomNo + ' 已存在，项目内必须唯一（忽略大小写和空格）');
            const enrollDate = asDate(data.enrollment_date);
            if (!enrollDate) throw new API.Error(400, '请选择随机（入组）日期');
            const baselineDate = asDate(data.baseline_date) || enrollDate;
            const groupName = String(data.group_name || '').trim();
            if (!groupName) throw new API.Error(400, '请选择组别');
            if (!D.groupByName(pid, groupName)) throw new API.Error(400, '组别「' + groupName + '」不在项目组别中，请先在项目配置添加');
            Object.assign(payload, {
                random_no: randomNo, random_norm: rNorm, enrollment_date: enrollDate,
                baseline_date: baselineDate, group_name: groupName,
            });
        } else {
            const reason = String(data.screen_failure_reason || '').trim();
            if (!reason) throw new API.Error(400, '筛败必须填写筛败原因');
            if (!payload.screen_failure_date) throw new API.Error(400, '筛败必须填写筛败日期');
            payload.screen_failure_reason = reason;
        }
        return payload;
    }
    function createSubject(pid, data) {
        const r = DB.run(
            'INSERT INTO subjects (project_id, center_id, screening_no, screening_norm, random_no, random_norm, name, sex, group_name, consent_date, enrollment_date, baseline_date, status, screen_failure_reason, screen_failure_date, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
            [pid, data.center_id, data.screening_no, data.screening_norm, data.random_no, data.random_norm,
             data.name, data.sex, data.group_name, data.consent_date, data.enrollment_date, data.baseline_date,
             data.status, data.screen_failure_reason, data.screen_failure_date, nowTs()]);
        if (data.status === '入组') D.syncVisitRecords(r.lastId, pid);
        return r.lastId;
    }

    API.get('/api/projects/:pid/subjects', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const cid = ctx.query.center_id ? Number(ctx.query.center_id) : null;
        if (cid != null) D.getCenter(cid, pid);
        let sql = 'SELECT s.* FROM subjects s JOIN centers c ON c.id=s.center_id AND c.deleted_at IS NULL WHERE s.project_id=? AND s.deleted_at IS NULL';
        const params = [pid];
        if (cid == null) sql += " AND c.archived_at=''";
        else { sql += ' AND s.center_id=?'; params.push(cid); }
        if (['入组', '筛败'].includes(ctx.query.status)) { sql += ' AND s.status=?'; params.push(ctx.query.status); }
        sql += ' ORDER BY s.id DESC';
        return { ok: true, subjects: D.subjectsJson(DB.q(sql, params), pid) };
    });
    API.post('/api/projects/:pid/subjects', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const data = subjectPayload(ctx.body, pid, null);
        const sid = DB.tx(() => createSubject(pid, data));
        return { ok: true, subject: D.subjectJson(DB.q1('SELECT * FROM subjects WHERE id=?', [sid])) };
    });
    API.put('/api/subjects/:sid', (ctx) => {
        const row = D.getSubject(ctx.params.sid);
        const pid = row.project_id;
        const body = ctx.body || {};
        if (row.status === '筛败' && body.to_enroll) {
            const payload = {
                center_id: row.center_id, screening_no: row.screening_no, consent_date: row.consent_date,
                status: '入组', random_no: body.random_no, enrollment_date: body.enrollment_date,
                group_name: body.group_name, name: body.name != null ? body.name : row.name,
            };
            const data = subjectPayload(payload, pid, row.id);
            DB.tx(() => {
                DB.run("UPDATE subjects SET random_no=?, random_norm=?, enrollment_date=?, baseline_date=?, group_name=?, name=?, status='入组' WHERE id=?",
                    [data.random_no, data.random_norm, data.enrollment_date, data.baseline_date, data.group_name, data.name, row.id]);
                D.syncVisitRecords(row.id, pid);
            });
            return { ok: true, subject: D.subjectJson(DB.q1('SELECT * FROM subjects WHERE id=?', [row.id])) };
        }
        const oldEnroll = row.enrollment_date;
        const oldBase = row.baseline_date || oldEnroll;
        const data = {
            center_id: body.center_id != null ? body.center_id : row.center_id,
            screening_no: body.screening_no != null ? body.screening_no : row.screening_no,
            name: body.name != null ? body.name : row.name,
            sex: body.sex != null ? body.sex : row.sex,
            consent_date: body.consent_date != null ? body.consent_date : row.consent_date,
            status: row.status,
            random_no: body.random_no != null ? body.random_no : row.random_no,
            enrollment_date: body.enrollment_date != null ? body.enrollment_date : row.enrollment_date,
            baseline_date: body.baseline_date != null ? body.baseline_date : oldBase,
            group_name: body.group_name != null ? body.group_name : row.group_name,
            screen_failure_reason: body.screen_failure_reason != null ? body.screen_failure_reason : row.screen_failure_reason,
            screen_failure_date: body.screen_failure_date != null ? body.screen_failure_date : row.screen_failure_date,
        };
        const payload = subjectPayload(data, pid, row.id);
        if (!('baseline_date' in body) && oldBase === oldEnroll) payload.baseline_date = payload.enrollment_date;
        const groupChanged = payload.group_name !== row.group_name;
        if (groupChanged && payload.status === '入组') {
            const oldRs = D.rulesetForGroup(pid, row.group_name);
            const newRs = D.rulesetForGroup(pid, payload.group_name);
            if (oldRs.id !== newRs.id && D.subjectFilled(row.id)) {
                throw new API.Error(400, '该受试者已有随访记录，不能换到使用另一套规则的组别');
            }
        }
        DB.tx(() => {
            DB.run('UPDATE subjects SET center_id=?, screening_no=?, screening_norm=?, name=?, sex=?, consent_date=?, random_no=?, random_norm=?, enrollment_date=?, baseline_date=?, group_name=?, screen_failure_reason=?, screen_failure_date=? WHERE id=?',
                [payload.center_id, payload.screening_no, payload.screening_norm, payload.name, payload.sex, payload.consent_date, payload.random_no, payload.random_norm, payload.enrollment_date, payload.baseline_date, payload.group_name, payload.screen_failure_reason, payload.screen_failure_date, row.id]);
            if (payload.status === '入组') {
                if (groupChanged) D.resyncSubjectRecords(row.id, pid);
                else D.syncVisitRecords(row.id, pid);
            }
        });
        return { ok: true, subject: D.subjectJson(DB.q1('SELECT * FROM subjects WHERE id=?', [row.id])), enrollment_changed: oldEnroll !== payload.enrollment_date };
    });
    API.del('/api/subjects/:sid', (ctx) => {
        const row = D.getSubject(ctx.params.sid);
        const blockers = [];
        const checks = [
            ['发药记录', "SELECT COUNT(*) FROM drug_movements WHERE subject_id=? AND kind='dispense' AND deleted_at IS NULL"],
            ['器械使用记录', "SELECT COUNT(*) FROM device_outbounds WHERE subject_id=? AND kind='use' AND deleted_at IS NULL"],
            ['药物空包装', 'SELECT COUNT(*) FROM drug_packs WHERE subject_id=? AND deleted_at IS NULL'],
        ];
        for (const [label, sql] of checks) {
            const n = DB.scalar(sql, [row.id]) || 0;
            if (n) blockers.push({ label, count: n });
        }
        if (blockers.length) {
            throw new API.Error(400, '该受试者仍有' + blockers.map((b) => b.label + ' ' + b.count + ' 条').join('、') + '，请先在药械台账中删除对应记录，再删除受试者', { blockers });
        }
        const r = DB.tx(() => D.softDeleteTree('subjects', [row.id]));
        return { ok: true, deleted: true, batch: r.batch, counts: r.counts };
    });
    API.post('/api/subjects/:sid/stop-followup', (ctx) => {
        const row = D.getSubject(ctx.params.sid);
        const reason = String(ctx.body.reason || '').trim();
        const note = String(ctx.body.note || '').trim();
        if (!D.SUBJECT_STOP_REASONS.includes(reason)) throw new API.Error(400, '请选择终止原因');
        if (reason === '其他' && !note) throw new API.Error(400, '终止原因选择「其他」时请填写备注');
        const stopReason = note ? reason + '：' + note : reason;
        DB.run('UPDATE subjects SET stopped_at=?, stop_reason=? WHERE id=?', [nowTs(), stopReason, row.id]);
        return { ok: true, subject: D.subjectJson(DB.q1('SELECT * FROM subjects WHERE id=?', [row.id])) };
    });
    API.post('/api/subjects/:sid/resume-followup', (ctx) => {
        const row = D.getSubject(ctx.params.sid);
        DB.run("UPDATE subjects SET stopped_at=NULL, stop_reason='' WHERE id=?", [row.id]);
        return { ok: true, subject: D.subjectJson(DB.q1('SELECT * FROM subjects WHERE id=?', [row.id])) };
    });
    API.post('/api/projects/:pid/subjects/clear-all', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const ids = DB.q('SELECT id FROM subjects WHERE project_id=? AND deleted_at IS NULL', [pid]).map((r) => r.id);
        if (!ids.length) return { ok: true, deleted: 0 };
        DB.tx(() => { D.softDeleteTree('subjects', ids); });
        return { ok: true, deleted: ids.length };
    });

    // ---------------- 完成账本同步 ----------------
    function visitDoneContext(vid) {
        const row = DB.q1(
            "SELECT v.id, v.subject_id, v.rule_id, v.status, v.actual_date, v.note, v.checklist_done, s.project_id, s.screening_no, s.random_no, s.name, s.center_id, s.baseline_date, s.enrollment_date, r.name AS rule_name, r.checklist, r.base_days, r.entry_offset_days, r.exit_offset_days " +
            "FROM visit_records v JOIN subjects s ON s.id=v.subject_id JOIN visit_rules r ON r.id=v.rule_id " +
            "WHERE v.id=? AND v.deleted_at IS NULL AND s.deleted_at IS NULL AND r.deleted_at IS NULL", [vid]);
        if (!row) return null;
        const endpoints = DB.q(
            'SELECT e.id AS endpoint_id, e.name, er.id AS record_id, er.status, er.done_date, er.note FROM endpoints e ' +
            'JOIN endpoint_records er ON er.endpoint_id=e.id AND er.deleted_at IS NULL WHERE e.rule_id=? AND e.deleted_at IS NULL AND er.subject_id=? ORDER BY e.id ASC',
            [row.rule_id, row.subject_id]);
        const status = row.status || '未随访';
        const resolved = status !== '未随访' && !endpoints.some((ep) => (ep.status || '待完成') === '待完成');
        const center = DB.q1('SELECT center_no, center_name FROM centers WHERE id=?', [row.center_id]);
        return { row, endpoints, status, resolved, center, window: D.visitWindow(D.visitWindowAnchor(row), row) };
    }
    function visitDoneText(ctx) {
        const row = ctx.row;
        let who = row.screening_no || '';
        if (row.random_no) who += '/' + row.random_no;
        const title = (who + ' ' + (row.name || '') + ' · ' + (row.rule_name || '')).trim();
        let sub = ctx.status + (row.actual_date ? ' · ' + row.actual_date : '');
        if (ctx.endpoints.some((ep) => ep.status === '未做终点随访')) sub += ' · 终点未做';
        return [title, sub];
    }
    function visitSyncDone(vid, wasResolved, addEntry) {
        const key = 'fu:' + vid;
        const ctx = visitDoneContext(vid);
        if (!ctx || !ctx.resolved) {
            DB.run("DELETE FROM todo_done WHERE kind='followup' AND biz_key=?", [key]);
            return;
        }
        if (!wasResolved && addEntry === false) return;
        const [title, sub] = visitDoneText(ctx);
        const resultKey = String(ctx.row.subject_id);
        const hit = DB.q1("SELECT id FROM todo_done WHERE kind='followup' AND biz_key=? ORDER BY done_date DESC, id DESC LIMIT 1", [key]);
        if (wasResolved) {
            if (hit) DB.run('UPDATE todo_done SET title=?, sub=?, result_key=? WHERE id=?', [title, sub, resultKey, hit.id]);
        } else {
            if (hit) DB.run('UPDATE todo_done SET title=?, sub=?, result_key=? WHERE id=?', [title, sub, resultKey, hit.id]);
            else {
                const ts = nowTs();
                DB.run("INSERT INTO todo_done (done_date, done_at, kind, biz_key, result_key, title, sub) VALUES (?,?,?,?,?,?,?)", [ts.slice(0, 10), ts, 'followup', key, resultKey, title, sub]);
            }
        }
    }
    function checklistDoneOf(raw, checklistJson) {
        const allowed = U.jsonList(checklistJson).length;
        const set = new Set();
        if (Array.isArray(raw)) raw.forEach((i) => { if (Number.isInteger(i) && i >= 0 && i < allowed) set.add(i); });
        return JSON.stringify(Array.from(set).sort((a, b) => a - b));
    }

    // ---------------- 单人随访详情 ----------------
    API.get('/api/subjects/:sid/visits', (ctx) => {
        const row = D.getSubject(ctx.params.sid);
        const pid = row.project_id;
        const rs = D.rulesetForGroup(pid, row.group_name);
        const windows = D.subjectWindowsMap(pid, [row])[row.id];
        return {
            ok: true,
            subject: D.subjectJson(row),
            group_mode: D.groupMode(pid),
            ruleset: { id: rs.id, name: rs.name },
            groups: D.projectGroups(pid).map((g) => ({ id: g.id, name: g.name, ruleset_id: g.ruleset_id })),
            rules: D.rulesJson(pid, rs.id),
            windows: windows || { anchor: D.visitWindowAnchor(row), rules: [] },
            visit_records: DB.q('SELECT * FROM visit_records WHERE subject_id=? AND deleted_at IS NULL ORDER BY id ASC', [row.id]).map(D.rowToVisitRecord),
            endpoint_records: DB.q('SELECT * FROM endpoint_records WHERE subject_id=? AND deleted_at IS NULL ORDER BY id ASC', [row.id]).map(D.rowToEndpointRecord),
            unscheduled: DB.q('SELECT * FROM unscheduled_visits WHERE subject_id=? AND deleted_at IS NULL ORDER BY visit_date ASC, id ASC', [row.id]).map(D.rowToUnscheduled),
            supply: window.CRA_SUPPLY ? window.CRA_SUPPLY.subjectUsage(row.id) : { device: [], drug: [] },
        };
    });
    API.put('/api/visit-records/:vid', (ctx) => {
        const row = DB.q1('SELECT * FROM visit_records WHERE id=? AND deleted_at IS NULL', [ctx.params.vid]);
        if (!row) throw new API.Error(404, '随访记录不存在');
        const body = ctx.body || {};
        let actualDate = 'actual_date' in body ? asDate(body.actual_date) : row.actual_date;
        if (actualDate === null) actualDate = row.actual_date;
        let status = body.status != null ? body.status : row.status;
        if (!D.VISIT_STATUS.includes(status)) status = row.status;
        if ('actual_date' in body && !('status' in body)) {
            if (actualDate && status === '未随访') status = '已随访';
            else if (!actualDate) status = '未随访';
        }
        if (!actualDate && status === '已随访') status = '未随访';
        const note = body.note != null ? String(body.note) : (row.note || '');
        let checklistDone;
        if ('checklist_done' in body) {
            const ruleRow = DB.q1('SELECT checklist FROM visit_rules WHERE id=?', [row.rule_id]);
            checklistDone = checklistDoneOf(body.checklist_done, ruleRow ? ruleRow.checklist : '[]');
        } else {
            try { checklistDone = JSON.stringify(JSON.parse(row.checklist_done || '[]')); } catch (e) { checklistDone = '[]'; }
        }
        const wasResolved = !!(visitDoneContext(row.id) || {}).resolved;
        DB.tx(() => {
            DB.run('UPDATE visit_records SET actual_date=?, status=?, note=?, checklist_done=?, updated_at=? WHERE id=? AND deleted_at IS NULL',
                [actualDate || '', status, note || '', checklistDone, nowTs(), row.id]);
            visitSyncDone(row.id, wasResolved, true);
        });
        return { ok: true, record: D.rowToVisitRecord(DB.q1('SELECT * FROM visit_records WHERE id=?', [row.id])) };
    });
    API.put('/api/endpoint-records/:eid', (ctx) => {
        const row = DB.q1('SELECT * FROM endpoint_records WHERE id=? AND deleted_at IS NULL', [ctx.params.eid]);
        if (!row) throw new API.Error(404, '终点记录不存在');
        const body = ctx.body || {};
        let doneDate = 'done_date' in body ? asDate(body.done_date) : row.done_date;
        if (doneDate === null) doneDate = row.done_date || '';
        let status = D.ENDPOINT_STATUS.includes(row.status) ? row.status : (row.done_date ? '已完成' : '待完成');
        if (D.ENDPOINT_STATUS.includes(body.status)) status = body.status;
        else if ('done_date' in body) status = doneDate ? '已完成' : '待完成';
        if (status === '已完成' && !doneDate) doneDate = todayISO();
        else if (status !== '已完成') doneDate = '';
        const note = body.note != null ? String(body.note) : (row.note || '');
        let checklistDone;
        if ('checklist_done' in body) {
            const ep = DB.q1('SELECT checklist FROM endpoints WHERE id=?', [row.endpoint_id]);
            checklistDone = checklistDoneOf(body.checklist_done, ep ? ep.checklist : '[]');
        } else {
            try { checklistDone = JSON.stringify(JSON.parse(row.checklist_done || '[]')); } catch (e) { checklistDone = '[]'; }
        }
        const rule = DB.q1('SELECT rule_id FROM endpoints WHERE id=?', [row.endpoint_id]);
        let vid = null, wasResolved = false;
        if (rule) {
            const vr = DB.q1('SELECT id FROM visit_records WHERE subject_id=? AND rule_id=? AND deleted_at IS NULL ORDER BY id DESC LIMIT 1', [row.subject_id, rule.rule_id]);
            if (vr) { vid = vr.id; wasResolved = !!(visitDoneContext(vid) || {}).resolved; }
        }
        DB.tx(() => {
            DB.run('UPDATE endpoint_records SET done_date=?, status=?, note=?, checklist_done=? WHERE id=? AND deleted_at IS NULL',
                [doneDate || '', status, note || '', checklistDone, row.id]);
            if (vid != null) visitSyncDone(vid, wasResolved, true);
        });
        return { ok: true, record: D.rowToEndpointRecord(DB.q1('SELECT * FROM endpoint_records WHERE id=?', [row.id])) };
    });

    // ---------------- 计划外访视 ----------------
    function unscheduledPayload(body) {
        const visitDate = asDate(body.date);
        if (!visitDate) throw new API.Error(400, '请选择随访日期');
        const reason = String(body.reason || '').trim();
        if (!reason) throw new API.Error(400, '请填写访视原因');
        if (reason.length > 60) throw new API.Error(400, '访视原因不能超过 60 字');
        const content = String(body.content || '').trim();
        if (content.length > 2000) throw new API.Error(400, '随访内容不能超过 2000 字');
        return { date: visitDate, reason, content };
    }
    API.post('/api/subjects/:sid/unscheduled', (ctx) => {
        const row = D.getSubject(ctx.params.sid);
        const p = unscheduledPayload(ctx.body);
        const r = DB.run('INSERT INTO unscheduled_visits (subject_id, visit_date, reason, content, created_at) VALUES (?,?,?,?,?)', [row.id, p.date, p.reason, p.content, nowTs()]);
        return { ok: true, item: D.rowToUnscheduled(DB.q1('SELECT * FROM unscheduled_visits WHERE id=?', [r.lastId])) };
    });
    API.put('/api/unscheduled-visits/:uid', (ctx) => {
        const row = DB.q1('SELECT * FROM unscheduled_visits WHERE id=? AND deleted_at IS NULL', [ctx.params.uid]);
        if (!row) throw new API.Error(404, '计划外访视不存在');
        const p = unscheduledPayload(ctx.body);
        DB.run('UPDATE unscheduled_visits SET visit_date=?, reason=?, content=?, updated_at=? WHERE id=?', [p.date, p.reason, p.content, nowTs(), row.id]);
        return { ok: true, item: D.rowToUnscheduled(DB.q1('SELECT * FROM unscheduled_visits WHERE id=?', [row.id])) };
    });
    API.del('/api/unscheduled-visits/:uid', (ctx) => {
        const row = DB.q1('SELECT * FROM unscheduled_visits WHERE id=? AND deleted_at IS NULL', [ctx.params.uid]);
        if (!row) throw new API.Error(404, '计划外访视不存在');
        D.softDeleteOne('unscheduled_visits', row.id);
        return { ok: true };
    });

    // ---------------- 既往史 / PD / 合并用药 ----------------
    function rowToHistory(r) {
        return {
            id: r.id, project_id: r.project_id, center_id: r.center_id, subject_id: r.subject_id,
            history_name: r.history_name, start_date: r.start_date || '', end_date: r.end_date || '',
            ongoing: r.ongoing || '否', treatment: r.treatment || '', note: r.note || '',
            created_at: r.created_at || '', updated_at: r.updated_at || '',
        };
    }
    function rowToPd(r) {
        return {
            id: r.id, project_id: r.project_id, center_id: r.center_id, subject_id: r.subject_id,
            event_desc: r.event_desc || '', occur_date: r.occur_date || '', report_date: r.report_date || '',
            action: r.action || '', note: r.note || '', created_at: r.created_at || '', updated_at: r.updated_at || '',
        };
    }
    function rowToConmed(r) {
        return {
            id: r.id, project_id: r.project_id, center_id: r.center_id, subject_id: r.subject_id,
            drug_name: r.drug_name || '', indication: r.indication || '', spec: r.spec || '',
            route: r.route || '', frequency: r.frequency || '', start_date: r.start_date || '',
            end_date: r.end_date || '', ongoing: r.ongoing || '否', note: r.note || '',
            created_at: r.created_at || '', updated_at: r.updated_at || '',
        };
    }
    function normHistory(body) {
        const t = (k) => String(body[k] || '').trim();
        const d = {
            history_name: t('history_name'), start_date: t('start_date'), end_date: t('end_date'),
            ongoing: body.ongoing === '是' ? '是' : '否', treatment: t('treatment'), note: t('note'),
        };
        if (!d.history_name) throw new API.Error(400, '请填写病史名称');
        if (d.start_date && !parseISOStrict(d.start_date)) throw new API.Error(400, '开始日期格式不正确');
        if (d.end_date && !parseISOStrict(d.end_date)) throw new API.Error(400, '结束日期格式不正确');
        if (d.ongoing === '是') d.end_date = '';
        else if (d.start_date && d.end_date && d.end_date < d.start_date) throw new API.Error(400, '结束日期不能早于开始日期');
        return d;
    }
    API.get('/api/subjects/:sid/histories', (ctx) => {
        const s = D.getSubject(ctx.params.sid);
        return { ok: true, records: DB.q("SELECT * FROM subject_histories WHERE subject_id=? AND deleted_at IS NULL ORDER BY CASE WHEN start_date='' THEN 1 ELSE 0 END, start_date ASC, id ASC", [s.id]).map(rowToHistory) };
    });
    API.post('/api/subjects/:sid/histories', (ctx) => {
        const s = D.getSubject(ctx.params.sid);
        const d = normHistory(ctx.body || {});
        const ts = nowTs();
        const r = DB.run('INSERT INTO subject_histories (project_id, center_id, subject_id, history_name, start_date, end_date, ongoing, treatment, note, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
            [s.project_id, s.center_id, s.id, d.history_name, d.start_date, d.end_date, d.ongoing, d.treatment, d.note, ts, ts]);
        return { ok: true, record: rowToHistory(DB.q1('SELECT * FROM subject_histories WHERE id=?', [r.lastId])) };
    });
    API.put('/api/subject-histories/:hid', (ctx) => {
        const row = DB.q1('SELECT * FROM subject_histories WHERE id=? AND deleted_at IS NULL', [ctx.params.hid]);
        if (!row) throw new API.Error(404, '记录不存在');
        const d = normHistory(ctx.body || {});
        DB.run('UPDATE subject_histories SET history_name=?, start_date=?, end_date=?, ongoing=?, treatment=?, note=?, updated_at=? WHERE id=?',
            [d.history_name, d.start_date, d.end_date, d.ongoing, d.treatment, d.note, nowTs(), row.id]);
        return { ok: true, record: rowToHistory(DB.q1('SELECT * FROM subject_histories WHERE id=?', [row.id])) };
    });
    API.del('/api/subject-histories/:hid', (ctx) => {
        const row = DB.q1('SELECT * FROM subject_histories WHERE id=? AND deleted_at IS NULL', [ctx.params.hid]);
        if (!row) throw new API.Error(404, '记录不存在');
        D.softDeleteOne('subject_histories', row.id);
        return { ok: true, deleted: true };
    });

    function normPd(body) {
        const t = (k) => String(body[k] || '').trim();
        const d = { event_desc: t('event_desc'), occur_date: t('occur_date'), report_date: t('report_date'), action: t('action'), note: t('note') };
        if (!d.event_desc) throw new API.Error(400, '请填写偏离事件');
        if (!d.occur_date) throw new API.Error(400, '请选择发生日期');
        if (!parseISOStrict(d.occur_date)) throw new API.Error(400, '发生日期格式不正确');
        if (d.report_date) {
            if (!parseISOStrict(d.report_date)) throw new API.Error(400, '报告日期格式不正确');
            if (d.report_date < d.occur_date) throw new API.Error(400, '报告日期不能早于发生日期');
        }
        return d;
    }
    API.get('/api/subjects/:sid/pd-records', (ctx) => {
        const s = D.getSubject(ctx.params.sid);
        return { ok: true, records: DB.q('SELECT * FROM pd_records WHERE subject_id=? AND deleted_at IS NULL ORDER BY occur_date ASC, id ASC', [s.id]).map(rowToPd) };
    });
    API.post('/api/subjects/:sid/pd-records', (ctx) => {
        const s = D.getSubject(ctx.params.sid);
        const d = normPd(ctx.body || {});
        const ts = nowTs();
        const r = DB.run('INSERT INTO pd_records (project_id, center_id, subject_id, event_desc, occur_date, report_date, action, note, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
            [s.project_id, s.center_id, s.id, d.event_desc, d.occur_date, d.report_date, d.action, d.note, ts, ts]);
        return { ok: true, record: rowToPd(DB.q1('SELECT * FROM pd_records WHERE id=?', [r.lastId])) };
    });
    API.put('/api/pd-records/:rid', (ctx) => {
        const row = DB.q1('SELECT * FROM pd_records WHERE id=? AND deleted_at IS NULL', [ctx.params.rid]);
        if (!row) throw new API.Error(404, '记录不存在');
        const d = normPd(ctx.body || {});
        DB.run('UPDATE pd_records SET event_desc=?, occur_date=?, report_date=?, action=?, note=?, updated_at=? WHERE id=?',
            [d.event_desc, d.occur_date, d.report_date, d.action, d.note, nowTs(), row.id]);
        return { ok: true, record: rowToPd(DB.q1('SELECT * FROM pd_records WHERE id=?', [row.id])) };
    });
    API.del('/api/pd-records/:rid', (ctx) => {
        const row = DB.q1('SELECT * FROM pd_records WHERE id=? AND deleted_at IS NULL', [ctx.params.rid]);
        if (!row) throw new API.Error(404, '记录不存在');
        D.softDeleteOne('pd_records', row.id);
        return { ok: true, deleted: true };
    });

    function normConmed(body) {
        const t = (k) => String(body[k] || '').trim();
        const d = {
            drug_name: t('drug_name'), indication: t('indication'), spec: t('spec'), route: t('route'),
            frequency: t('frequency'), start_date: t('start_date'), end_date: t('end_date'),
            ongoing: body.ongoing === '是' ? '是' : '否', note: t('note'),
        };
        if (!d.drug_name) throw new API.Error(400, '请填写药物名称');
        if (!d.start_date) throw new API.Error(400, '请选择开始日期');
        if (!parseISOStrict(d.start_date)) throw new API.Error(400, '开始日期格式不正确');
        if (d.ongoing === '是') d.end_date = '';
        else if (d.end_date) {
            if (!parseISOStrict(d.end_date)) throw new API.Error(400, '结束日期格式不正确');
            if (d.end_date < d.start_date) throw new API.Error(400, '结束日期不能早于开始日期');
        }
        return d;
    }
    API.get('/api/subjects/:sid/conmed-records', (ctx) => {
        const s = D.getSubject(ctx.params.sid);
        return { ok: true, records: DB.q('SELECT * FROM conmed_records WHERE subject_id=? AND deleted_at IS NULL ORDER BY start_date ASC, id ASC', [s.id]).map(rowToConmed) };
    });
    API.post('/api/subjects/:sid/conmed-records', (ctx) => {
        const s = D.getSubject(ctx.params.sid);
        const d = normConmed(ctx.body || {});
        const ts = nowTs();
        const r = DB.run('INSERT INTO conmed_records (project_id, center_id, subject_id, drug_name, indication, spec, route, frequency, start_date, end_date, ongoing, note, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
            [s.project_id, s.center_id, s.id, d.drug_name, d.indication, d.spec, d.route, d.frequency, d.start_date, d.end_date, d.ongoing, d.note, ts, ts]);
        return { ok: true, record: rowToConmed(DB.q1('SELECT * FROM conmed_records WHERE id=?', [r.lastId])) };
    });
    API.put('/api/conmed-records/:mid', (ctx) => {
        const row = DB.q1('SELECT * FROM conmed_records WHERE id=? AND deleted_at IS NULL', [ctx.params.mid]);
        if (!row) throw new API.Error(404, '记录不存在');
        const d = normConmed(ctx.body || {});
        DB.run('UPDATE conmed_records SET drug_name=?, indication=?, spec=?, route=?, frequency=?, start_date=?, end_date=?, ongoing=?, note=?, updated_at=? WHERE id=?',
            [d.drug_name, d.indication, d.spec, d.route, d.frequency, d.start_date, d.end_date, d.ongoing, d.note, nowTs(), row.id]);
        return { ok: true, record: rowToConmed(DB.q1('SELECT * FROM conmed_records WHERE id=?', [row.id])) };
    });
    API.del('/api/conmed-records/:mid', (ctx) => {
        const row = DB.q1('SELECT * FROM conmed_records WHERE id=? AND deleted_at IS NULL', [ctx.params.mid]);
        if (!row) throw new API.Error(404, '记录不存在');
        D.softDeleteOne('conmed_records', row.id);
        return { ok: true, deleted: true };
    });

    // ---------------- 受试者档案 ----------------
    function field(label, value, wide, span) {
        if (typeof value === 'boolean') value = value ? '是' : '否';
        else if (Array.isArray(value)) value = value.join('、');
        if (value == null || value === '') value = '—';
        return { label, value: String(value), wide: !!wide, span: wide ? 12 : (span || 3) };
    }
    function record(title, fields, badge, children, compact, headNote) {
        return { title, badge: badge || '', head_note: headNote || '', fields, children: children || [], compact: compact || null };
    }
    function checklistText(checklist, done) {
        const items = checklist || [];
        if (!items.length) return '—';
        const set = new Set(done || []);
        return items.map((item, i) => (set.has(i) ? '✓ ' : '☐ ') + item).join('；');
    }
    API.get('/api/subjects/:sid/archive', (ctx) => {
        const srow = D.getSubject(ctx.params.sid);
        const pid = srow.project_id;
        const project = D.rowToProject(D.getProject(pid));
        const center = D.rowToCenter(D.getCenter(srow.center_id, pid));
        const subject = D.subjectJson(srow);
        const rs = D.rulesetForGroup(pid, srow.group_name);
        const rules = D.rulesJson(pid, rs.id);
        const visits = DB.q('SELECT * FROM visit_records WHERE subject_id=? AND deleted_at IS NULL ORDER BY id ASC', [srow.id]).map(D.rowToVisitRecord);
        const eps = DB.q('SELECT * FROM endpoint_records WHERE subject_id=? AND deleted_at IS NULL ORDER BY id ASC', [srow.id]).map(D.rowToEndpointRecord);
        const unscheduled = DB.q('SELECT * FROM unscheduled_visits WHERE subject_id=? AND deleted_at IS NULL ORDER BY visit_date ASC, id ASC', [srow.id]).map(D.rowToUnscheduled);
        const windows = D.subjectWindowsMap(pid, [srow])[srow.id] || { rules: [] };
        const visitByRule = {}; visits.forEach((x) => { visitByRule[x.rule_id] = x; });
        const epById = {}; eps.forEach((x) => { epById[x.endpoint_id] = x; });
        const winByRule = {}; (windows.rules || []).forEach((x) => { winByRule[x.rule_id] = x; });
        const lc = subject.lifecycle || {};
        const currentStatus = subject.status !== '入组' ? (subject.status || '—') : (lc.stopped ? '已终止随访' : (lc.exit_completed ? '完成试验' : '在组'));
        const basic = [
            field('项目名称', project.short_name, false, 6), field('方案编号', project.scheme_code),
            field('中心号', center.center_no), field('中心名称', center.center_name, false, 6),
            field('筛选号', subject.screening_no), field('随机号', subject.random_no),
            field('姓名', subject.name), field('性别', subject.sex), field('组别', subject.group_name),
            field('规则集', rs.name), field('当前状态', currentStatus), field('知情日期', subject.consent_date),
            field('随机日期', subject.enrollment_date), field('基线日期', subject.baseline_date),
        ];
        if (subject.status === '筛败') basic.push(field('筛败日期', subject.screen_failure_date), field('筛败原因', subject.screen_failure_reason, true));
        if (lc.stopped) basic.push(field('终止日期', String(subject.stopped_at || '').slice(0, 10)), field('终止原因', subject.stop_reason));
        const visitRecords = [];
        for (const rule of rules) {
            const rec = visitByRule[rule.id] || {};
            const win = winByRule[rule.id] || {};
            const status = rec.status || '未随访';
            let hint = '—';
            if (rec.actual_date) hint = (win.actual && win.actual.label) || '—';
            else if (status === '未随访') {
                const today = new Date();
                const entry = U.parseISO(win.entry);
                const exit = U.parseISO(win.exit);
                if (entry && today < entry) hint = '未入窗·距入窗 ' + U.diffDays(entry, today) + ' 天';
                else if (exit && today > exit) hint = '已超窗未随访·' + U.diffDays(today, exit) + ' 天';
                else if (entry) hint = '入窗待随访';
            }
            const fields = [
                field('目标日期', win.target), field('入窗日期', win.entry), field('出窗日期', win.exit),
                field('实际日期', rec.actual_date), field('状态', status), field('是否出组随访', rule.is_exit ? '是' : '否'),
                field('窗期判定', hint), field('随访内容', checklistText(rule.checklist, rec.checklist_done), true), field('备注', rec.note, true),
            ];
            const children = [];
            for (const ep of rule.endpoints || []) {
                const er = epById[ep.id] || {};
                const epStatus = er.status || (er.done_date ? '已完成' : '待完成');
                children.push(record('终点随访｜' + (ep.name || '未命名终点'), [
                    field('关联随访', rule.name), field('完成日期', er.done_date), field('状态', epStatus),
                    field('随访内容', checklistText(ep.checklist, er.checklist_done), true), field('备注', er.note, true),
                ], epStatus));
            }
            visitRecords.push(record('计划随访｜' + (rule.name || '未命名随访'), fields, status, children));
        }
        for (const u of unscheduled) {
            visitRecords.push(record('计划外访视｜' + (u.date || '未填写日期'), [
                field('访视日期', u.date), field('访视原因', u.reason, false, 6), field('随访内容', u.content, true),
            ]));
        }

        // ---------------- 档案汇总 AE / SAE ----------------
        const AEH = window.CRA_AE;
        function pad2(n) { return String(n).padStart(2, '0'); }
        function dt(v, t) { return v ? (t ? v + ' ' + t : v) : ''; }
        function aeFields(item) {
          let seq = item.sequelae || '—';
          if (item.sequelae === '是' && item.sequelae_desc) seq += '：' + item.sequelae_desc;
          return [
            field('发生日期', dt(item.occur_date, item.occur_time)),
            field('结束日期', dt(item.end_date, item.end_time)),
            field('严重程度', item.severity),
            field('是否 SAE', item.is_sae),
            field('转归', item.outcome),
            field('后遗症', seq),
            field('采取措施', item.action),
            field('与试验关系', item.relation),
            field('是否退出', item.withdrew),
            field('退出日期', item.withdraw_date),
            field('是否记录', item.is_recorded),
            field('记录日期', item.record_date),
            field('退出原因', item.withdraw_reason, false, 6),
            field('事件描述', item.description, true),
            field('备注', item.note, true),
          ];
        }
        function aeReason(v) {
          let r = v.update_reason || '更新';
          if (v.update_note) r += '：' + v.update_note;
          return r;
        }
        function saeFields(item, aeName) {
          return [
            field('发生日期', item.occur_at),
            field('发现日期', item.found_at),
            field('上报日期', item.report_at),
            field('与试验关系', item.relation),
            field('转归', item.outcome),
            field('是否退出', item.withdraw),
            field('重要 SAE', !!item.important),
            field('是否预期', item.expected),
            field('严重不良事件分类', (item.serious_categories || []).join('、'), false, 6),
            field('死亡日期', item.death_date),
            field('关联 AE', aeName || '未关联'),
            field('上报提示', item.overdue_text),
            field('其他严重事件说明', item.serious_other, true),
            field('备注', item.note, true),
          ];
        }
        const aeGroups = {};
        DB.q('SELECT * FROM ae_records WHERE subject_id=? AND deleted_at IS NULL ORDER BY occur_date ASC, id ASC', [srow.id])
          .forEach((row) => {
            const item = AEH.rowToAe(row);
            item.version = row.version || 1;
            item.update_reason = row.update_reason || '';
            item.update_note = row.update_note || '';
            const gid = row.group_id || row.id;
            (aeGroups[gid] = aeGroups[gid] || []).push(item);
          });
        const aeGroupList = Object.keys(aeGroups).map((k) => aeGroups[k]);
        aeGroupList.forEach((versions) => {
          versions.sort((a, b) => (b.version - a.version) || (b.id - a.id));
        });
        const aeCurrent = {};
        aeGroupList.forEach((versions) => { aeCurrent[String(versions[0].group_id || versions[0].id)] = versions[0]; });
        const saeRows = DB.q('SELECT * FROM sae_records WHERE subject_id=? AND deleted_at IS NULL ORDER BY id ASC', [srow.id])
          .map((row) => AEH.rowToSae(row));
        const saeRoots = saeRows.filter((x) => x.parent_id == null);
        const saeChildren = {};
        saeRows.forEach((x) => {
          if (x.parent_id != null) (saeChildren[x.parent_id] = saeChildren[x.parent_id] || []).push(x);
        });
        const saeRootByGroup = {};
        saeRoots.forEach((x) => { if (x.ae_group_id != null) saeRootByGroup[x.ae_group_id] = x; });
        const defaultDeadline = AEH.getSaeSetting(pid);
        const aeArchive = [];
        aeGroupList.sort((a, b) => String(a[0].occur_date || '').localeCompare(String(b[0].occur_date || '')) || (a[0].id - b[0].id));
        aeGroupList.forEach((versions, index) => {
          const current = versions[0];
          const gid = current.group_id || current.id;
          const linkedSae = saeRootByGroup[gid];
          const f = aeFields(current);
          const reasonIdx = f.findIndex((x) => x.label === '退出原因');
          const extra = [
            field('关联 SAE', linkedSae ? linkedSae.sae_name : '未关联'),
            field('SAE 报告数', linkedSae ? 1 + (saeChildren[linkedSae.id] || []).length : '—'),
          ];
          if (reasonIdx >= 0) f.splice(reasonIdx, 0, ...extra); else f.push(...extra);
          const children = versions.slice(1).map((v) => {
            if (v.version <= 1) return record('初始版本 v' + v.version, aeFields(v));
            return record('更新版本 v' + v.version + '　更新原因：' + aeReason(v), aeFields(v));
          });
          const headNote = current.version > 1 ? '更新原因：' + aeReason(current) : '';
          aeArchive.push(record('AE ' + pad2(index + 1) + '｜' + (current.ae_name || '未命名事件'),
            f, '当前版本 v' + current.version, children, null, headNote));
        });
        const saeArchive = [];
        saeRoots.forEach((root, index) => {
          const aeName = (aeCurrent[String(root.ae_group_id)] || {}).ae_name || '';
          const children = (saeChildren[root.id] || []).map((child) => {
            const minutes = AEH.computeSaeOverdueMinutes(child.found_at, child.report_at, child.report_type, defaultDeadline);
            child.overdue_text = AEH.saeOverdueText(minutes);
            return record('后续报告｜' + (child.report_at || child.id), saeFields(child, aeName), child.report_type || '');
          });
          const minutes = AEH.computeSaeOverdueMinutes(root.found_at, root.report_at, root.report_type, defaultDeadline);
          root.overdue_text = AEH.saeOverdueText(minutes);
          saeArchive.push(record('SAE ' + pad2(index + 1) + '｜' + (root.sae_name || '未命名事件'),
            saeFields(root, aeName), root.report_type || '', children));
        });
        const sections = [
            { key: 'basic', title: '基本信息', records: [record('受试者信息', basic)] },
            { key: 'visits', title: '随访与终点', records: visitRecords },
            { key: 'history', title: '既往史', records: [] },
            { key: 'ae', title: 'AE', records: aeArchive },
            { key: 'sae', title: 'SAE', records: saeArchive },
            { key: 'pd', title: 'PD', records: [] },
            { key: 'conmed', title: '合并用药', records: [] },
            { key: 'supply', title: project.supply_mode === 'drug' ? '药物发放 / 服用' : '器械使用', records: [] },
        ];
        const centerLabel = (center.center_no ? center.center_no + '中心｜' : '') + (center.center_name || '未命名中心');
        const identityParts = [subject.screening_no, subject.random_no, subject.name].filter(Boolean);
        const pageParts = [subject.screening_no, subject.random_no].filter(Boolean);
        return {
            ok: true,
            header: {
                title: '受试者档案',
                subtitle: [project.short_name || '', project.scheme_code || '', centerLabel].filter(Boolean).join(' · '),
                identity: identityParts.length ? identityParts.join(' / ') + ' · ' + currentStatus : currentStatus,
                page_label: pageParts.join(' / ') || ('受试者 ' + srow.id),
            },
            sections,
            exported_at: nowTs(),
        };
    });
})();
