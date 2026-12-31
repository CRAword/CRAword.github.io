/* 随访规则 / 规则集 / 分组 / 终点 / 窗期与统计 接口 */
(function () {
    const API = window.CRA_API;
    const DB = window.CRA_DB;
    const D = window.CRA_DOMAIN;
    const U = window.CRA_UTIL;
    const { nowTs } = U;

    function renumberRules(pid, rulesetId) {
        const rows = DB.q('SELECT id FROM visit_rules WHERE project_id=? AND ruleset_id=? AND deleted_at IS NULL ORDER BY sequence ASC, id ASC', [pid, rulesetId]);
        rows.forEach((r, i) => DB.run('UPDATE visit_rules SET sequence=? WHERE id=?', [i + 1, r.id]));
    }
    function visitRulePayload(body) {
        const name = String(body.name || '').trim();
        if (!name) throw new API.Error(400, '窗期名称不能为空');
        if (name.length > 40) throw new API.Error(400, '窗期名称不超过 40 个字符');
        const nums = {};
        for (const key of ['base_days', 'entry_offset_days', 'exit_offset_days']) {
            const raw = String(body[key] == null ? '' : body[key]).trim();
            if (!/^-?\d+$/.test(raw)) throw new API.Error(400, '基准天数 / 偏移天数需为整数');
            nums[key] = parseInt(raw, 10);
        }
        const labels = { base_days: '基准天数', entry_offset_days: '入窗偏移', exit_offset_days: '出窗偏移' };
        for (const key of Object.keys(labels)) {
            if (nums[key] <= 0) throw new API.Error(400, labels[key] + '需为正整数（大于 0）');
        }
        const rawList = Array.isArray(body.checklist) ? body.checklist : [];
        const checklist = rawList.map((x) => String(x).trim()).filter(Boolean);
        return { name, ...nums, checklist };
    }
    function endpointPayload(body, pid) {
        const name = String(body.name || '').trim();
        if (!name) throw new API.Error(400, '终点名称不能为空');
        const rawList = body.checklist == null ? [] : body.checklist;
        if (!Array.isArray(rawList)) throw new API.Error(400, '随访内容格式不正确');
        const checklist = rawList.map((x) => String(x).trim()).filter(Boolean);
        const ruleId = Number(body.rule_id);
        const rule = DB.q1('SELECT id FROM visit_rules WHERE id=? AND project_id=? AND deleted_at IS NULL', [ruleId, pid]);
        if (!rule) throw new API.Error(400, '请选择关联窗期');
        return { rule_id: rule.id, name, checklist };
    }
    function groupJson(row, pid) {
        return {
            id: row.id, name: row.name, ruleset_id: row.ruleset_id ? row.ruleset_id : null,
            sequence: row.sequence,
            subjects: DB.scalar('SELECT COUNT(*) FROM subjects WHERE project_id=? AND group_name=? AND deleted_at IS NULL', [pid, row.name]) || 0,
        };
    }
    function groupFilledCount(pid, name) {
        const subIds = DB.q("SELECT id FROM subjects WHERE project_id=? AND group_name=? AND status='入组' AND deleted_at IS NULL", [pid, name]).map((r) => r.id);
        if (!subIds.length) return 0;
        const marks = subIds.map(() => '?').join(',');
        const v = DB.scalar("SELECT COUNT(DISTINCT subject_id) FROM visit_records WHERE subject_id IN (" + marks + ") AND deleted_at IS NULL AND (actual_date<>'' OR note<>'' OR status<>'未随访' OR checklist_done NOT IN ('','[]'))", subIds) || 0;
        const e = DB.scalar("SELECT COUNT(DISTINCT subject_id) FROM endpoint_records WHERE subject_id IN (" + marks + ") AND deleted_at IS NULL AND (done_date<>'' OR status<>'待完成' OR note<>'' OR checklist_done NOT IN ('','[]'))", subIds) || 0;
        return Math.max(v, e);
    }
    function cleanGroupName(pid, raw, excludeId) {
        const name = String(raw || '').trim();
        if (!name) throw new API.Error(400, '组别名称不能为空');
        if (name.length > 30) throw new API.Error(400, '组别名称不超过 30 个字符');
        let sql = 'SELECT id FROM project_groups WHERE project_id=? AND name=? AND deleted_at IS NULL';
        const params = [pid, name];
        if (excludeId != null) { sql += ' AND id<>?'; params.push(excludeId); }
        if (DB.q1(sql, params)) throw new API.Error(400, '组别名称「' + name + '」已存在');
        return name;
    }
    function cleanRulesetName(pid, raw, excludeId) {
        const name = String(raw || '').trim();
        if (!name) throw new API.Error(400, '规则集名称不能为空');
        if (name.length > 30) throw new API.Error(400, '规则集名称不超过 30 个字符');
        let sql = 'SELECT id FROM project_rulesets WHERE project_id=? AND name=? AND deleted_at IS NULL';
        const params = [pid, name];
        if (excludeId != null) { sql += ' AND id<>?'; params.push(excludeId); }
        if (DB.q1(sql, params)) throw new API.Error(400, '规则集名称「' + name + '」已存在');
        return name;
    }

    // ---------------- 随访规则 ----------------
    API.get('/api/projects/:pid/visit-rules', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const def = D.defaultRuleset(pid);
        const rulesets = D.projectRulesets(pid);
        const groups = D.projectGroups(pid);
        let ruleset = null;
        if (ctx.query.ruleset) ruleset = D.rulesetRow(pid, Number(ctx.query.ruleset));
        if (!ruleset && ctx.query.group) ruleset = D.rulesetForGroup(pid, String(ctx.query.group).trim());
        if (!ruleset) ruleset = def;
        const counts = {};
        DB.q("SELECT group_name, COUNT(*) AS c FROM subjects WHERE project_id=? AND deleted_at IS NULL AND group_name<>'' GROUP BY group_name", [pid]).forEach((r) => { counts[r.group_name] = r.c; });
        const ruleCounts = {};
        DB.q('SELECT ruleset_id, COUNT(*) AS c FROM visit_rules WHERE project_id=? AND deleted_at IS NULL GROUP BY ruleset_id', [pid]).forEach((r) => { ruleCounts[r.ruleset_id] = r.c; });
        const epCounts = {};
        DB.q('SELECT r.ruleset_id, COUNT(*) AS c FROM endpoints e JOIN visit_rules r ON r.id=e.rule_id AND r.deleted_at IS NULL WHERE e.project_id=? AND e.deleted_at IS NULL GROUP BY r.ruleset_id', [pid]).forEach((r) => { epCounts[r.ruleset_id] = r.c; });
        const bindings = {};
        groups.forEach((g) => { if (g.ruleset_id) (bindings[g.ruleset_id] = bindings[g.ruleset_id] || []).push(g.name); });
        return {
            ok: true, group_mode: D.groupMode(pid), default_ruleset_id: def.id,
            ruleset: { id: ruleset.id, name: ruleset.name },
            rulesets: rulesets.map((rs) => ({
                id: rs.id, name: rs.name, sequence: rs.sequence, groups: bindings[rs.id] || [],
                rule_count: ruleCounts[rs.id] || 0, endpoint_count: epCounts[rs.id] || 0,
            })),
            groups: groups.map((g) => ({ id: g.id, name: g.name, ruleset_id: g.ruleset_id, sequence: g.sequence, subjects: counts[g.name] || 0 })),
            rules: D.rulesJson(pid, ruleset.id),
        };
    });
    API.post('/api/projects/:pid/visit-rules', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const data = visitRulePayload(ctx.body);
        let ruleset = D.defaultRuleset(pid);
        if (ctx.body.ruleset_id != null && ctx.body.ruleset_id !== '') {
            ruleset = D.rulesetRow(pid, Number(ctx.body.ruleset_id));
            if (!ruleset) throw new API.Error(400, '规则集不存在');
        }
        return DB.tx(() => {
            const seq = (DB.scalar('SELECT COUNT(*) FROM visit_rules WHERE project_id=? AND ruleset_id=? AND deleted_at IS NULL', [pid, ruleset.id]) || 0) + 1;
            const r = DB.run('INSERT INTO visit_rules (project_id, ruleset_id, sequence, name, base_days, entry_offset_days, exit_offset_days, checklist, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
                [pid, ruleset.id, seq, data.name, data.base_days, data.entry_offset_days, data.exit_offset_days, JSON.stringify(data.checklist), nowTs()]);
            renumberRules(pid, ruleset.id);
            for (const s of D.subjectsForRuleset(pid, ruleset.id)) D.syncVisitRecords(s.id, pid);
            const row = DB.q1('SELECT * FROM visit_rules WHERE id=?', [r.lastId]);
            const item = D.rowToVisitRule(row);
            item.endpoints = [];
            return { ok: true, rule: item };
        });
    });
    API.put('/api/visit-rules/:rid', (ctx) => {
        const row = DB.q1('SELECT * FROM visit_rules WHERE id=? AND deleted_at IS NULL', [ctx.params.rid]);
        if (!row) throw new API.Error(404, '规则不存在');
        const data = visitRulePayload(ctx.body);
        DB.run('UPDATE visit_rules SET name=?, base_days=?, entry_offset_days=?, exit_offset_days=?, checklist=? WHERE id=?',
            [data.name, data.base_days, data.entry_offset_days, data.exit_offset_days, JSON.stringify(data.checklist), row.id]);
        return { ok: true, rule: D.rowToVisitRule(DB.q1('SELECT * FROM visit_rules WHERE id=?', [row.id])) };
    });
    API.del('/api/visit-rules/:rid', (ctx) => {
        const row = DB.q1('SELECT * FROM visit_rules WHERE id=? AND deleted_at IS NULL', [ctx.params.rid]);
        if (!row) throw new API.Error(404, '规则不存在');
        DB.tx(() => {
            D.softDeleteTree('visit_rules', [row.id]);
            renumberRules(row.project_id, row.ruleset_id || D.defaultRuleset(row.project_id).id);
        });
        return { ok: true, deleted: true };
    });

    // ---------------- 终点 ----------------
    API.post('/api/projects/:pid/endpoints', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const data = endpointPayload(ctx.body, pid);
        return DB.tx(() => {
            const r = DB.run('INSERT INTO endpoints (project_id, rule_id, name, checklist, created_at) VALUES (?,?,?,?,?)',
                [pid, data.rule_id, data.name, JSON.stringify(data.checklist), nowTs()]);
            const rule = DB.q1('SELECT * FROM visit_rules WHERE id=?', [data.rule_id]);
            const rulesetId = (rule && rule.ruleset_id) || D.defaultRuleset(pid).id;
            for (const s of D.subjectsForRuleset(pid, rulesetId)) D.syncVisitRecords(s.id, pid);
            return { ok: true, endpoint: D.rowToEndpoint(DB.q1('SELECT * FROM endpoints WHERE id=?', [r.lastId])) };
        });
    });
    API.put('/api/endpoints/:eid', (ctx) => {
        const row = DB.q1('SELECT * FROM endpoints WHERE id=? AND deleted_at IS NULL', [ctx.params.eid]);
        if (!row) throw new API.Error(404, '终点不存在');
        const data = endpointPayload(ctx.body, row.project_id);
        if (data.rule_id !== row.rule_id && DB.q1(
            "SELECT 1 FROM endpoint_records WHERE endpoint_id=? AND deleted_at IS NULL AND (done_date<>'' OR status<>'待完成' OR note<>'' OR checklist_done NOT IN ('','[]')) LIMIT 1", [row.id])) {
            throw new API.Error(400, '该终点已有填写记录，不能换挂靠规则');
        }
        const oldRule = DB.q1('SELECT * FROM visit_rules WHERE id=?', [row.rule_id]);
        DB.tx(() => {
            DB.run('UPDATE endpoints SET rule_id=?, name=?, checklist=? WHERE id=?', [data.rule_id, data.name, JSON.stringify(data.checklist), row.id]);
            const newRule = DB.q1('SELECT * FROM visit_rules WHERE id=?', [data.rule_id]);
            for (const rule of [oldRule, newRule]) {
                if (!rule) continue;
                const rsId = rule.ruleset_id || D.defaultRuleset(row.project_id).id;
                for (const s of D.subjectsForRuleset(row.project_id, rsId)) D.resyncSubjectRecords(s.id, row.project_id);
            }
        });
        return { ok: true, endpoint: D.rowToEndpoint(DB.q1('SELECT * FROM endpoints WHERE id=?', [row.id])) };
    });
    API.del('/api/endpoints/:eid', (ctx) => {
        const row = DB.q1('SELECT * FROM endpoints WHERE id=? AND deleted_at IS NULL', [ctx.params.eid]);
        if (!row) throw new API.Error(404, '终点不存在');
        D.softDeleteTree('endpoints', [row.id]);
        return { ok: true, deleted: true };
    });

    // ---------------- 方案分组 ----------------
    API.put('/api/projects/:pid/group-mode', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const mode = String(ctx.body.mode || '').trim();
        if (!['same', 'different'].includes(mode)) throw new API.Error(400, '分组模式不正确');
        const def = D.defaultRuleset(pid);
        const groups = D.projectGroups(pid);
        return DB.tx(() => {
            if (mode === 'same') {
                for (const g of groups) {
                    if (!g.ruleset_id || g.ruleset_id === def.id) continue;
                    const filled = groupFilledCount(pid, g.name);
                    if (filled) throw new API.Error(400, '组别「' + g.name + '」已有 ' + filled + ' 名受试者的随访记录，不能切回组别规则相同');
                }
                DB.run("UPDATE projects SET group_mode='same' WHERE id=?", [pid]);
                for (const g of groups) {
                    if (!g.ruleset_id || g.ruleset_id === def.id) continue;
                    for (const s of DB.q("SELECT id FROM subjects WHERE project_id=? AND group_name=? AND status='入组' AND deleted_at IS NULL", [pid, g.name])) {
                        D.resyncSubjectRecords(s.id, pid);
                    }
                }
            } else {
                DB.run("UPDATE projects SET group_mode='different' WHERE id=?", [pid]);
                DB.run('UPDATE project_groups SET ruleset_id=? WHERE project_id=? AND ruleset_id IS NULL AND deleted_at IS NULL', [def.id, pid]);
            }
            return { ok: true, group_mode: mode };
        });
    });
    API.post('/api/projects/:pid/groups', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const name = cleanGroupName(pid, ctx.body.name, null);
        let rulesetId = null;
        if (D.groupMode(pid) === 'different') {
            let rs = D.defaultRuleset(pid);
            if (ctx.body.ruleset_id != null && ctx.body.ruleset_id !== '') {
                rs = D.rulesetRow(pid, Number(ctx.body.ruleset_id));
                if (!rs) throw new API.Error(400, '规则集不存在');
            }
            rulesetId = rs.id;
        }
        const seq = (DB.scalar('SELECT COUNT(*) FROM project_groups WHERE project_id=? AND deleted_at IS NULL', [pid]) || 0) + 1;
        const r = DB.run('INSERT INTO project_groups (project_id, name, ruleset_id, sequence, created_at) VALUES (?,?,?,?,?)', [pid, name, rulesetId, seq, nowTs()]);
        return { ok: true, group: groupJson(DB.q1('SELECT * FROM project_groups WHERE id=?', [r.lastId]), pid) };
    });
    API.put('/api/groups/:gid', (ctx) => {
        const row = DB.q1('SELECT * FROM project_groups WHERE id=? AND deleted_at IS NULL', [ctx.params.gid]);
        if (!row) throw new API.Error(404, '组别不存在');
        const pid = row.project_id;
        let name = row.name;
        if ('name' in ctx.body) name = cleanGroupName(pid, ctx.body.name, row.id);
        let rulesetId = row.ruleset_id;
        if ('ruleset_id' in ctx.body && D.groupMode(pid) === 'different') {
            const rs = D.rulesetRow(pid, Number(ctx.body.ruleset_id));
            if (!rs) throw new API.Error(400, '请选择规则集');
            rulesetId = rs.id;
        }
        if (rulesetId !== row.ruleset_id) {
            const filled = groupFilledCount(pid, row.name);
            if (filled) throw new API.Error(400, '组别「' + row.name + '」已有 ' + filled + ' 名受试者的随访记录，不能换绑规则集');
        }
        DB.tx(() => {
            DB.run('UPDATE project_groups SET name=?, ruleset_id=? WHERE id=?', [name, rulesetId, row.id]);
            if (name !== row.name) DB.run('UPDATE subjects SET group_name=? WHERE project_id=? AND group_name=?', [name, pid, row.name]);
            if (rulesetId !== row.ruleset_id) {
                for (const s of DB.q("SELECT id FROM subjects WHERE project_id=? AND group_name=? AND status='入组' AND deleted_at IS NULL", [pid, name])) {
                    D.resyncSubjectRecords(s.id, pid);
                }
            }
        });
        return { ok: true, group: groupJson(DB.q1('SELECT * FROM project_groups WHERE id=?', [row.id]), pid) };
    });
    API.del('/api/groups/:gid', (ctx) => {
        const row = DB.q1('SELECT * FROM project_groups WHERE id=? AND deleted_at IS NULL', [ctx.params.gid]);
        if (!row) throw new API.Error(404, '组别不存在');
        const count = DB.scalar('SELECT COUNT(*) FROM subjects WHERE project_id=? AND group_name=? AND deleted_at IS NULL', [row.project_id, row.name]) || 0;
        if (count) throw new API.Error(400, '该组还有 ' + count + ' 名受试者，先调整受试者组别再删除');
        D.softDeleteOne('project_groups', row.id);
        return { ok: true, deleted: true };
    });

    // ---------------- 规则集 ----------------
    API.get('/api/projects/:pid/rulesets', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const def = D.defaultRuleset(pid);
        const groups = D.projectGroups(pid);
        const bindings = {};
        groups.forEach((g) => { if (g.ruleset_id) (bindings[g.ruleset_id] = bindings[g.ruleset_id] || []).push(g.name); });
        const rulesets = D.projectRulesets(pid).map((rs) => {
            const items = D.rulesJson(pid, rs.id);
            return {
                id: rs.id, name: rs.name, sequence: rs.sequence, groups: bindings[rs.id] || [],
                rule_count: items.length, rules: items,
            };
        });
        return { ok: true, group_mode: D.groupMode(pid), default_ruleset_id: def.id, rulesets, groups: groups.map((g) => groupJson(g, pid)) };
    });
    API.post('/api/projects/:pid/rulesets', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const name = cleanRulesetName(pid, ctx.body.name, null);
        let source = null;
        if (ctx.body.copy_from != null && ctx.body.copy_from !== '') {
            source = D.rulesetRow(pid, Number(ctx.body.copy_from));
            if (!source) throw new API.Error(400, '复制来源规则集不存在');
        }
        return DB.tx(() => {
            const seq = (DB.scalar('SELECT COUNT(*) FROM project_rulesets WHERE project_id=? AND deleted_at IS NULL', [pid]) || 0) + 1;
            const r = DB.run('INSERT INTO project_rulesets (project_id, name, sequence, created_at) VALUES (?,?,?,?)', [pid, name, seq, nowTs()]);
            const newId = r.lastId;
            let ruleCount = 0;
            if (source) {
                for (const rule of DB.q('SELECT * FROM visit_rules WHERE project_id=? AND ruleset_id=? AND deleted_at IS NULL ORDER BY sequence ASC, id ASC', [pid, source.id])) {
                    const rr = DB.run('INSERT INTO visit_rules (project_id, ruleset_id, sequence, name, base_days, entry_offset_days, exit_offset_days, checklist, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
                        [pid, newId, rule.sequence, rule.name, rule.base_days, rule.entry_offset_days, rule.exit_offset_days, rule.checklist, nowTs()]);
                    ruleCount++;
                    for (const ep of DB.q('SELECT * FROM endpoints WHERE rule_id=? AND deleted_at IS NULL ORDER BY id ASC', [rule.id])) {
                        DB.run('INSERT INTO endpoints (project_id, rule_id, name, checklist, created_at) VALUES (?,?,?,?,?)', [pid, rr.lastId, ep.name, ep.checklist, nowTs()]);
                    }
                }
            }
            const row = DB.q1('SELECT * FROM project_rulesets WHERE id=?', [newId]);
            return { ok: true, ruleset: { id: row.id, name: row.name, sequence: row.sequence, groups: [], rule_count: ruleCount } };
        });
    });
    API.put('/api/rulesets/:rsid', (ctx) => {
        const row = DB.q1('SELECT * FROM project_rulesets WHERE id=? AND deleted_at IS NULL', [ctx.params.rsid]);
        if (!row) throw new API.Error(404, '规则集不存在');
        const name = cleanRulesetName(row.project_id, ctx.body.name, row.id);
        DB.run('UPDATE project_rulesets SET name=? WHERE id=?', [name, row.id]);
        return { ok: true, ruleset: { id: row.id, name } };
    });
    API.del('/api/rulesets/:rsid', (ctx) => {
        const row = DB.q1('SELECT * FROM project_rulesets WHERE id=? AND deleted_at IS NULL', [ctx.params.rsid]);
        if (!row) throw new API.Error(404, '规则集不存在');
        const pid = row.project_id;
        if (row.id === D.defaultRuleset(pid).id) throw new API.Error(400, '默认规则集不能删除');
        const bound = DB.q('SELECT name FROM project_groups WHERE project_id=? AND ruleset_id=? AND deleted_at IS NULL', [pid, row.id]);
        if (bound.length) throw new API.Error(400, '规则集「' + row.name + '」已绑定组别：' + bound.map((g) => g.name).join('、') + '，先调整绑定再删除');
        D.softDeleteTree('project_rulesets', [row.id]);
        return { ok: true, deleted: true };
    });

    // ---------------- 统计 / 窗期 ----------------
    API.get('/api/projects/:pid/overview-stats', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const rows = DB.q("SELECT s.* FROM subjects s JOIN centers c ON c.id=s.center_id AND c.deleted_at IS NULL AND c.archived_at='' WHERE s.project_id=? AND s.status='入组' AND s.deleted_at IS NULL", [pid]);
        const summary = D.subjectStatsSummary(D.subjectStats(rows, pid));
        const centerCount = DB.scalar("SELECT COUNT(*) FROM centers WHERE project_id=? AND deleted_at IS NULL AND archived_at=''", [pid]) || 0;
        return {
            ok: true, enrolled: summary.enrolled, completed: summary.completed,
            completion_denominator: summary.completion_denominator, completion_rate: summary.completion_rate,
            center_count: centerCount,
        };
    });
    API.get('/api/projects/:pid/subject-stats', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        let rows;
        if (ctx.query.center_id) {
            const cid = Number(ctx.query.center_id);
            if (!DB.q1('SELECT id FROM centers WHERE id=? AND project_id=? AND deleted_at IS NULL', [cid, pid])) throw new API.Error(404, '中心不存在');
            rows = DB.q('SELECT * FROM subjects WHERE project_id=? AND center_id=? AND deleted_at IS NULL', [pid, cid]);
        } else {
            rows = DB.q("SELECT s.* FROM subjects s JOIN centers c ON c.id=s.center_id AND c.deleted_at IS NULL AND c.archived_at='' WHERE s.project_id=? AND s.deleted_at IS NULL", [pid]);
        }
        const stats = D.subjectStats(rows, pid);
        const out = {};
        Object.keys(stats).forEach((sid) => { out[String(sid)] = stats[sid]; });
        return { ok: true, summary: D.subjectStatsSummary(stats), subjects: out };
    });
    API.get('/api/projects/:pid/visit-windows', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const cid = ctx.query.center_id ? Number(ctx.query.center_id) : null;
        if (cid != null) D.getCenter(cid, pid);
        let sql = "SELECT s.* FROM subjects s JOIN centers c ON c.id=s.center_id AND c.deleted_at IS NULL WHERE s.project_id=? AND s.status='入组' AND s.deleted_at IS NULL";
        const params = [pid];
        if (cid == null) sql += " AND c.archived_at=''";
        else { sql += ' AND s.center_id=?'; params.push(cid); }
        const rows = DB.q(sql + ' ORDER BY s.id', params);
        const map = D.subjectWindowsMap(pid, rows);
        const out = {};
        Object.keys(map).forEach((sid) => { out[String(sid)] = map[sid]; });
        return { ok: true, today: U.todayISO(), near_exit_days: 7, subjects: out };
    });
    // ---------------- 项目配置导出 / 导入 ----------------
    const CONFIG_FORMAT = 'cra-workbench-project-config';
    const CONFIG_VERSION = 1;
    const NOTIFY_LEAD_FIELDS = [['ethics_lead', 60], ['gcp_lead', 60], ['equipment_lead', 60], ['custom_lead', 60]];
    const NOTIFY_RULE_KEYS = ['visit', 'ethics', 'ae', 'gcp', 'equipment', 'device', 'custom', 'manual', 'monitoring', 'monitor_todo', 'payment', 'inventory'];
    function buildProjectConfig(pid) {
        const mode = D.groupMode(pid);
        const rulesets = D.projectRulesets(pid);
        const rsName = {}; rulesets.forEach((rs) => { rsName[rs.id] = rs.name; });
        const visitSets = rulesets.map((rs) => {
            const rules = D.rulesJson(pid, rs.id).map((r) => ({
                name: r.name, base_days: r.base_days, entry_offset_days: r.entry_offset_days,
                exit_offset_days: r.exit_offset_days, checklist: r.checklist,
                endpoints: (r.endpoints || []).map((ep) => ({ name: ep.name, checklist: ep.checklist })),
            }));
            return { name: rs.name, rules };
        });
        const groups = D.projectGroups(pid).map((g) => ({
            name: g.name,
            ruleset: mode === 'different' ? (rsName[g.ruleset_id] || '') : '',
        }));
        const notifyRow = DB.q1('SELECT * FROM notify_settings WHERE project_id=?', [pid]) || {};
        const notify = {};
        for (const [field, def] of NOTIFY_LEAD_FIELDS) notify[field] = Number(notifyRow[field] != null ? notifyRow[field] : def);
        for (const key of NOTIFY_RULE_KEYS) notify[key + '_on'] = notifyRow[key + '_on'] != null ? (notifyRow[key + '_on'] ? 1 : 0) : 1;
        notify.scan_time = notifyRow.scan_time || '10:00';
        return {
            format: CONFIG_FORMAT, version: CONFIG_VERSION, exported_at: nowTs(),
            visit: { group_mode: mode, rulesets: visitSets, groups },
            ae_sae: {
                severity: ['轻', '中', '重'], ae_relation: ['肯定有关', '可能有关', '可能无关', '无关'],
                sae_relation: ['肯定有关', '可能有关', '可能无关', '无关'], sae_categories: [], deadline_hours: 24,
            },
            notify,
        };
    }
    API.get('/api/projects/:pid/config-export', (ctx) => {
        const pid = ctx.params.pid;
        const project = D.getProject(pid);
        const payload = buildProjectConfig(pid);
        const safe = String(project.short_name || '项目').replace(/[\\/:*?"<>|]+/g, '_');
        const d = new Date();
        const fname = safe + '-配置-' + d.getFullYear() + U.pad2(d.getMonth() + 1) + U.pad2(d.getDate()) + '.json';
        const body = JSON.stringify(payload, null, 2);
        return {
            __blob: new Blob([body], { type: 'application/json' }),
            headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(fname),
            },
        };
    });
    API.post('/api/projects/:pid/config-import', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const raw = ctx.body;
        if (!raw || typeof raw !== 'object') throw new API.Error(400, '配置文件格式不正确');
        if (raw.format !== CONFIG_FORMAT) throw new API.Error(400, '不是 CRA 工作台项目配置文件');
        if (raw.version !== CONFIG_VERSION) throw new API.Error(400, '配置文件版本不支持（需要版本 ' + CONFIG_VERSION + '）');
        const visit = raw.visit;
        if (!visit || typeof visit !== 'object') throw new API.Error(400, '配置文件缺少随访规则');
        const mode = visit.group_mode || 'same';
        if (!['same', 'different'].includes(mode)) throw new API.Error(400, '分组模式不正确');
        if (!Array.isArray(visit.rulesets) || !visit.rulesets.length) throw new API.Error(400, '配置文件没有随访规则集');
        const rsNames = new Set();
        const cleanedSets = visit.rulesets.map((rs) => {
            const nm = String((rs && rs.name) || '').trim();
            if (!nm) throw new API.Error(400, '规则集名称不能为空');
            if (nm.length > 30) throw new API.Error(400, '规则集名称「' + nm + '」不超过 30 个字符');
            if (rsNames.has(nm)) throw new API.Error(400, '规则集名称「' + nm + '」重复');
            rsNames.add(nm);
            const rules = Array.isArray(rs.rules) ? rs.rules.map((r) => {
                const rn = String((r && r.name) || '').trim();
                if (!rn) throw new API.Error(400, '窗期名称不能为空');
                const nums = {};
                for (const [key, label] of [['base_days', '基准天数'], ['entry_offset_days', '入窗偏移'], ['exit_offset_days', '出窗偏移']]) {
                    const n = Number(String(r[key]).trim());
                    if (!Number.isInteger(n) || n <= 0) throw new API.Error(400, '规则「' + rn + '」' + label + '需为正整数');
                    nums[key] = n;
                }
                const eps = (Array.isArray(r.endpoints) ? r.endpoints : []).map((ep) => {
                    const en = String((ep && ep.name) || '').trim();
                    if (!en) throw new API.Error(400, '终点名称不能为空');
                    return { name: en, checklist: (Array.isArray(ep.checklist) ? ep.checklist : []).map((x) => String(x).trim()).filter(Boolean) };
                });
                return { name: rn, ...nums, checklist: (Array.isArray(r.checklist) ? r.checklist : []).map((x) => String(x).trim()).filter(Boolean), endpoints: eps };
            }) : [];
            return { name: nm, rules };
        });
        const groupNames = new Set();
        const cleanedGroups = (Array.isArray(visit.groups) ? visit.groups : []).map((g) => {
            const gn = String((g && g.name) || '').trim();
            if (!gn) throw new API.Error(400, '组别名称不能为空');
            if (gn.length > 30) throw new API.Error(400, '组别名称「' + gn + '」不超过 30 个字符');
            if (groupNames.has(gn)) throw new API.Error(400, '组别名称「' + gn + '」重复');
            groupNames.add(gn);
            const rsn = mode === 'different' ? String((g && g.ruleset) || '').trim() : '';
            if (mode === 'different' && rsn && !rsNames.has(rsn)) throw new API.Error(400, '组别「' + gn + '」绑定的规则集「' + rsn + '」不在文件中');
            return { name: gn, ruleset: rsn };
        });
        const visitFilled = DB.scalar(
            "SELECT COUNT(*) FROM visit_records WHERE (subject_id IN (SELECT id FROM subjects WHERE project_id=?) OR rule_id IN (SELECT id FROM visit_rules WHERE project_id=?)) AND (actual_date<>'' OR note<>'' OR status<>'未随访' OR checklist_done NOT IN ('','[]'))",
            [pid, pid]) || 0;
        const epFilled = DB.scalar(
            "SELECT COUNT(*) FROM endpoint_records WHERE (subject_id IN (SELECT id FROM subjects WHERE project_id=?) OR endpoint_id IN (SELECT id FROM endpoints WHERE project_id=?)) AND (done_date<>'' OR status<>'待完成' OR note<>'' OR checklist_done NOT IN ('','[]'))",
            [pid, pid]) || 0;
        if (visitFilled || epFilled) {
            throw new API.Error(409, '该项目已有 ' + visitFilled + ' 条随访记录、' + epFilled + ' 条终点记录，不能替换配置；请导入到新项目。');
        }
        let summary = { rulesets: 0, rules: 0, endpoints: 0, groups: 0 };
        DB.tx(() => {
            DB.run('DELETE FROM visit_records WHERE subject_id IN (SELECT id FROM subjects WHERE project_id=?) OR rule_id IN (SELECT id FROM visit_rules WHERE project_id=?)', [pid, pid]);
            DB.run('DELETE FROM endpoint_records WHERE subject_id IN (SELECT id FROM subjects WHERE project_id=?) OR endpoint_id IN (SELECT id FROM endpoints WHERE project_id=?)', [pid, pid]);
            DB.run('DELETE FROM endpoints WHERE project_id=?', [pid]);
            DB.run('DELETE FROM visit_rules WHERE project_id=?', [pid]);
            DB.run('DELETE FROM project_groups WHERE project_id=?', [pid]);
            DB.run('DELETE FROM project_rulesets WHERE project_id=?', [pid]);
            DB.run('UPDATE projects SET group_mode=? WHERE id=?', [mode, pid]);
            const rsIds = {};
            cleanedSets.forEach((rs, i) => {
                const rid = DB.run('INSERT INTO project_rulesets (project_id, name, sequence, created_at) VALUES (?,?,?,?)', [pid, rs.name, i + 1, nowTs()]).lastId;
                rsIds[rs.name] = rid; summary.rulesets++;
                rs.rules.forEach((r, j) => {
                    const ruleId = DB.run('INSERT INTO visit_rules (project_id, ruleset_id, sequence, name, base_days, entry_offset_days, exit_offset_days, checklist, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
                        [pid, rid, j + 1, r.name, r.base_days, r.entry_offset_days, r.exit_offset_days, JSON.stringify(r.checklist), nowTs()]).lastId;
                    summary.rules++;
                    r.endpoints.forEach((ep) => {
                        DB.run('INSERT INTO endpoints (project_id, rule_id, name, checklist, created_at) VALUES (?,?,?,?,?)', [pid, ruleId, ep.name, JSON.stringify(ep.checklist), nowTs()]);
                        summary.endpoints++;
                    });
                });
            });
            cleanedGroups.forEach((g, i) => {
                DB.run('INSERT INTO project_groups (project_id, name, ruleset_id, sequence, created_at) VALUES (?,?,?,?,?)',
                    [pid, g.name, g.ruleset ? rsIds[g.ruleset] : null, i + 1, nowTs()]);
                summary.groups++;
            });
            for (const g of DB.q('SELECT name, ruleset_id FROM project_groups WHERE project_id=? AND deleted_at IS NULL', [pid])) {
                if (!g.ruleset_id) DB.run('UPDATE project_groups SET ruleset_id=? WHERE project_id=? AND name=?', [D.defaultRuleset(pid).id, pid, g.name]);
            }
            if (raw.notify && typeof raw.notify === 'object') {
                DB.run('INSERT OR IGNORE INTO notify_settings(project_id) VALUES (?)', [pid]);
                for (const [field] of NOTIFY_LEAD_FIELDS) {
                    const n = Number(raw.notify[field]);
                    if (Number.isFinite(n) && n >= 0 && n <= 365) DB.run('UPDATE notify_settings SET ' + field + '=? WHERE project_id=?', [Math.trunc(n), pid]);
                }
                for (const key of NOTIFY_RULE_KEYS) {
                    if (key + '_on' in raw.notify) DB.run('UPDATE notify_settings SET ' + key + '_on=? WHERE project_id=?', [raw.notify[key + '_on'] ? 1 : 0, pid]);
                }
                if (/^\d{2}:\d{2}$/.test(String(raw.notify.scan_time || ''))) DB.run('UPDATE notify_settings SET scan_time=? WHERE project_id=?', [String(raw.notify.scan_time), pid]);
            }
            // 已有受试者的空白计划行按新配置重建
            for (const s of DB.q("SELECT * FROM subjects WHERE project_id=? AND status='入组' AND deleted_at IS NULL", [pid])) {
                D.resyncSubjectRecords(s.id, pid);
            }
        });
        return { ok: true, summary };
    });

    API.get('/api/projects/:pid/subject-pd-counts', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const counts = {};
        DB.q('SELECT subject_id, COUNT(*) AS c FROM pd_records WHERE project_id=? AND deleted_at IS NULL GROUP BY subject_id', [pid]).forEach((r) => { counts[String(r.subject_id)] = r.c; });
        return { ok: true, counts };
    });
})();
