/* 领域层：与桌面版 app.py 对应的数据派生规则（规则集 / 窗期 / 生命周期 / 统计 / 软删除） */
(function () {
    const DB = window.CRA_DB;
    const U = window.CRA_UTIL;
    const { jsonList, nowTs } = U;

    const PROJECT_TYPES = ['药物', '器械', '其他'];
    const PROJECT_TYPE_PREFIX = { '药物': '[药]', '器械': '[械]', '其他': '[他]' };
    const SUPPLY_MODES = ['device', 'drug'];
    const SUPPLY_MODE_MAP = { '药物': 'drug', '器械': 'device', '其他': '' };
    const ARCHIVE_TYPES = ['正常结题', '交接他人', '暂停搁置'];
    const VISIT_STATUS = ['未随访', '已随访', '失访', '死亡', '退出', '脱落'];
    const ENDPOINT_STATUS = ['待完成', '已完成', '未做终点随访'];
    const SUBJECT_STOP_REASONS = ['死亡', '失访', '退出', '脱落', '其他'];
    const VISIT_NEAR_EXIT_DAYS = 7;
    const SETTING_KEYS = ['sender', 'smtp_host', 'smtp_port', 'smtp_enc', 'smtp_user', 'smtp_pass', 'recipients'];

    const SOFT_DELETE_TABLES = [
        'projects', 'centers', 'subjects', 'visit_records', 'endpoint_records',
        'visit_rules', 'endpoints', 'project_rulesets', 'project_groups',
        'monitoring_logs', 'sae_records', 'ae_records',
        'subject_histories', 'pd_records', 'conmed_records', 'unscheduled_visits',
        'investigators', 'ethics_contacts', 'mounts', 'ethics_reviews',
        'equipment', 'custom_trackers', 'expense_records', 'expense_plan_nodes',
        'task_logs', 'project_notes', 'project_materials',
        'device_streams', 'device_records', 'device_outbounds', 'device_pack_returns',
        'drugs', 'drug_lots', 'drug_loose', 'drug_movements',
        'drug_dispense_returns', 'drug_packs', 'drug_pack_returns',
    ];
    const SOFT_DELETE_SET = new Set(SOFT_DELETE_TABLES);

    const SOFT_DELETE_CASCADE = {
        projects: [
            ['centers', 'project_id'], ['project_rulesets', 'project_id'], ['project_groups', 'project_id'],
            ['visit_rules', 'project_id'], ['endpoints', 'project_id'], ['subjects', 'project_id'],
            ['monitoring_logs', 'project_id'], ['sae_records', 'project_id'], ['ae_records', 'project_id'],
            ['subject_histories', 'project_id'], ['pd_records', 'project_id'], ['conmed_records', 'project_id'],
            ['ethics_reviews', 'project_id'], ['equipment', 'project_id'], ['custom_trackers', 'project_id'],
            ['expense_records', 'project_id'], ['expense_plan_nodes', 'project_id'], ['task_logs', 'project_id'],
            ['project_notes', 'project_id'], ['project_materials', 'project_id'],
        ],
        centers: [
            ['project_materials', 'center_id'], ['subjects', 'center_id'], ['monitoring_logs', 'center_id'],
            ['device_streams', 'center_id'], ['device_pack_returns', 'center_id'], ['drugs', 'center_id'],
            ['drug_pack_returns', 'center_id'], ['drug_packs', 'center_id'], ['investigators', 'center_id'],
            ['ethics_contacts', 'center_id'], ['mounts', 'center_id'], ['ethics_reviews', 'center_id'],
            ['equipment', 'center_id'], ['custom_trackers', 'center_id'], ['expense_records', 'center_id'],
            ['expense_plan_nodes', 'center_id'], ['task_logs', 'center_id'],
        ],
        subjects: [
            ['visit_records', 'subject_id'], ['endpoint_records', 'subject_id'], ['unscheduled_visits', 'subject_id'],
            ['sae_records', 'subject_id'], ['ae_records', 'subject_id'], ['subject_histories', 'subject_id'],
            ['pd_records', 'subject_id'], ['conmed_records', 'subject_id'],
        ],
        project_rulesets: [['visit_rules', 'ruleset_id']],
        visit_rules: [['endpoints', 'rule_id'], ['visit_records', 'rule_id']],
        endpoints: [['endpoint_records', 'endpoint_id']],
        sae_records: [['sae_records', 'parent_id']],
        device_streams: [['device_records', 'stream_id']],
        device_records: [['device_outbounds', 'record_id']],
        drugs: [
            ['drug_lots', 'drug_id'], ['drug_loose', 'drug_id'], ['drug_movements', 'drug_id'],
            ['drug_packs', 'drug_id'], ['drug_pack_returns', 'drug_id'],
        ],
        drug_movements: [['drug_dispense_returns', 'mov_id'], ['drug_packs', 'src_mov_id']],
    };

    const IMPACT_LABELS = {
        centers: '中心', project_rulesets: '随访规则集', project_groups: '方案分组', visit_rules: '随访规则',
        endpoints: '终点事件', subjects: '受试者', visit_records: '随访记录', endpoint_records: '终点记录',
        unscheduled_visits: '计划外访视', investigators: '研究者', ethics_contacts: '伦理联系人', mounts: '中心挂载',
        ethics_reviews: '伦理年审', equipment: '仪器设备', custom_trackers: '自定义追踪', task_logs: '任务记录',
        project_notes: '项目记事', project_materials: '项目资料', monitoring_logs: '监查记录',
        device_streams: '器械流水', device_records: '器械入库记录', device_outbounds: '器械出库记录',
        device_pack_returns: '空包装回收', drugs: '药品流水', drug_lots: '药品批次', drug_loose: '散片库存',
        drug_movements: '发药记录', drug_dispense_returns: '药物处置', drug_packs: '药物空包装',
        drug_pack_returns: '空盒回收', expense_records: '费用记录', expense_plan_nodes: '付款计划',
        sae_records: 'SAE 记录', ae_records: 'AE 记录',
    };

    function dedupKey(v) {
        return String(v == null ? '' : v).toLowerCase().replace(/\s+/g, '');
    }
    function normIdValue(v) {
        return String(v == null ? '' : v).trim();
    }

    // ---------------- 行转换 ----------------
    function rowToProject(r) {
        if (!r) return null;
        return {
            id: r.id,
            short_name: r.short_name,
            seq_letter: U.cleanProjectLetter(r.sort_letter) || U.indexToLetter(r.sort_index || 1),
            project_type: r.project_type,
            type_tag: PROJECT_TYPE_PREFIX[r.project_type] || '',
            supply_mode: r.supply_mode,
            protocol_version: r.protocol_version,
            sponsor: r.sponsor,
            scheme_code: r.scheme_code,
            created_at: r.created_at,
            deleted_at: r.deleted_at,
            archived_at: r.archived_at,
            archive_type: r.archive_type,
            group_mode: r.group_mode,
        };
    }

    function rowToCenter(r) {
        if (!r) return null;
        const d = {
            id: r.id, project_id: r.project_id, center_no: r.center_no, center_name: r.center_name,
            pi_name: r.pi_name, planned: r.planned, start_date: r.start_date || '', end_date: r.end_date || '',
            created_at: r.created_at, archived_at: r.archived_at || '',
        };
        if ('gcp_issue_count' in r) d.gcp_issue_count = r.gcp_issue_count;
        return d;
    }

    function rowToSubject(r) {
        return {
            id: r.id, project_id: r.project_id, center_id: r.center_id,
            screening_no: r.screening_no, random_no: r.random_no, name: r.name, sex: r.sex,
            group_name: r.group_name, consent_date: r.consent_date, enrollment_date: r.enrollment_date,
            baseline_date: r.baseline_date || r.enrollment_date, status: r.status,
            screen_failure_reason: r.screen_failure_reason, screen_failure_date: r.screen_failure_date,
            stopped_at: r.stopped_at, stop_reason: r.stop_reason, created_at: r.created_at,
        };
    }

    function rowToVisitRule(r) {
        return {
            id: r.id, sequence: r.sequence, name: r.name, base_days: r.base_days,
            entry_offset_days: r.entry_offset_days, exit_offset_days: r.exit_offset_days,
            checklist: jsonList(r.checklist),
        };
    }
    function rowToEndpoint(r) {
        return { id: r.id, rule_id: r.rule_id, name: r.name, checklist: jsonList(r.checklist) };
    }
    function rowToVisitRecord(r) {
        const o = Object.assign({}, r);
        o.checklist_done = jsonList(r.checklist_done);
        return o;
    }
    function rowToEndpointRecord(r) {
        const o = Object.assign({}, r);
        o.checklist_done = jsonList(r.checklist_done);
        return o;
    }
    function rowToUnscheduled(r) {
        return { id: r.id, date: r.visit_date, reason: r.reason, content: r.content };
    }
    function rowToTaskLog(r) {
        return {
            id: r.id, project_id: r.project_id, log_date: r.log_date, source: r.source,
            task_type: r.task_type, center_id: r.center_id, task_name: r.task_name,
            remark: r.remark, status: r.status || 'log', created_at: r.created_at,
        };
    }

    // ---------------- 取数 ----------------
    function getProject(pid, includeDeleted) {
        const row = DB.q1('SELECT * FROM projects WHERE id=?' + (includeDeleted ? '' : ' AND deleted_at IS NULL'), [pid]);
        if (!row) throw new window.CRA_API.Error(404, '项目不存在');
        return row;
    }
    function getCenter(cid, pid) {
        let sql = 'SELECT * FROM centers WHERE id=? AND deleted_at IS NULL';
        const params = [cid];
        if (pid != null) { sql += ' AND project_id=?'; params.push(pid); }
        const row = DB.q1(sql, params);
        if (!row) throw new window.CRA_API.Error(404, '中心不存在');
        return row;
    }
    function getSubject(sid, pid) {
        let sql = 'SELECT * FROM subjects WHERE id=? AND deleted_at IS NULL';
        const params = [sid];
        if (pid != null) { sql += ' AND project_id=?'; params.push(pid); }
        const row = DB.q1(sql, params);
        if (!row) throw new window.CRA_API.Error(404, '受试者不存在');
        return row;
    }
    function enrolledCount(cid) {
        return DB.scalar("SELECT COUNT(*) FROM subjects WHERE center_id=? AND status='入组' AND deleted_at IS NULL", [cid]) || 0;
    }

    // ---------------- 规则集 / 组别 ----------------
    function defaultRuleset(pid) {
        let row = DB.q1('SELECT * FROM project_rulesets WHERE project_id=? AND deleted_at IS NULL ORDER BY id ASC LIMIT 1', [pid]);
        if (!row) {
            const id = DB.run("INSERT INTO project_rulesets (project_id, name, sequence, created_at) VALUES (?, '规则1', 1, ?)", [pid, nowTs()]).lastId;
            row = DB.q1('SELECT * FROM project_rulesets WHERE id=?', [id]);
        }
        return row;
    }
    function rulesetRow(pid, rulesetId) {
        return DB.q1('SELECT * FROM project_rulesets WHERE id=? AND project_id=? AND deleted_at IS NULL', [rulesetId, pid]);
    }
    function projectRulesets(pid) {
        return DB.q('SELECT * FROM project_rulesets WHERE project_id=? AND deleted_at IS NULL ORDER BY sequence ASC, id ASC', [pid]);
    }
    function projectGroups(pid) {
        return DB.q('SELECT * FROM project_groups WHERE project_id=? AND deleted_at IS NULL ORDER BY sequence ASC, id ASC', [pid]);
    }
    function groupByName(pid, name) {
        return DB.q1('SELECT * FROM project_groups WHERE project_id=? AND name=? AND deleted_at IS NULL', [pid, name]);
    }
    function groupMode(pid) {
        const row = DB.q1('SELECT group_mode FROM projects WHERE id=?', [pid]);
        return (row && row.group_mode) || 'same';
    }
    function rulesetForGroup(pid, groupName) {
        const def = defaultRuleset(pid);
        if (groupName && groupMode(pid) === 'different') {
            const group = groupByName(pid, groupName);
            if (group && group.ruleset_id) {
                const rs = rulesetRow(pid, group.ruleset_id);
                if (rs) return rs;
            }
        }
        return def;
    }
    function activeRulesets(pid) {
        const def = defaultRuleset(pid);
        const rulesets = projectRulesets(pid);
        if (groupMode(pid) !== 'different') return rulesets.filter((rs) => rs.id === def.id);
        const bound = new Set(projectGroups(pid).map((g) => g.ruleset_id).filter(Boolean));
        return rulesets.filter((rs) => rs.id === def.id || bound.has(rs.id));
    }
    function rulesForRuleset(pid, rulesetId) {
        return DB.q('SELECT * FROM visit_rules WHERE project_id=? AND ruleset_id=? AND deleted_at IS NULL ORDER BY sequence ASC, id ASC', [pid, rulesetId]);
    }
    function endpointsForRuleset(pid, rulesetId) {
        return DB.q(
            'SELECT e.* FROM endpoints e JOIN visit_rules r ON r.id=e.rule_id ' +
            'WHERE e.project_id=? AND e.deleted_at IS NULL AND r.ruleset_id=? AND r.deleted_at IS NULL ORDER BY e.id ASC',
            [pid, rulesetId]);
    }
    function rulesJson(pid, rulesetId) {
        const rules = rulesForRuleset(pid, rulesetId);
        const epByRule = {};
        for (const ep of endpointsForRuleset(pid, rulesetId)) {
            (epByRule[ep.rule_id] = epByRule[ep.rule_id] || []).push(rowToEndpoint(ep));
        }
        return rules.map((r, i) => {
            const item = rowToVisitRule(r);
            item.endpoints = epByRule[r.id] || [];
            item.is_exit = i === rules.length - 1;
            return item;
        });
    }
    function subjectsForRuleset(pid, rulesetId) {
        const names = projectGroups(pid).filter((g) => rulesetForGroup(pid, g.name).id === rulesetId).map((g) => g.name);
        if (!names.length) return [];
        const marks = names.map(() => '?').join(',');
        return DB.q("SELECT * FROM subjects WHERE project_id=? AND status='入组' AND deleted_at IS NULL AND group_name IN (" + marks + ')', [pid, ...names]);
    }

    // ---------------- 窗期 ----------------
    function visitWindowAnchor(subject) {
        return String((subject.baseline_date || subject.enrollment_date || '')).trim();
    }
    function visitWindow(anchor, rule) {
        if (!anchor || !rule) return null;
        const d = typeof anchor === 'string' ? U.parseISO(anchor) : anchor;
        if (!d) return null;
        const target = U.addDays(d, Number(rule.base_days || 0));
        return {
            anchor: d, target,
            entry: U.addDays(target, -Number(rule.entry_offset_days || 0)),
            exit: U.addDays(target, Number(rule.exit_offset_days || 0)),
        };
    }
    function iso(d) { return d ? U.fmtDate(d) : ''; }
    function visitWindowActualState(actual, win) {
        if (typeof actual === 'string') actual = U.parseISO(actual.trim());
        if (!actual || !win) return null;
        if (actual < win.entry) {
            const days = U.diffDays(win.entry, actual);
            return { state: 'early', label: '提前 ' + days + ' 天', overdue: false, early_days: days, late_days: 0 };
        }
        if (actual > win.exit) {
            const days = U.diffDays(actual, win.exit);
            return { state: 'late', label: '超窗 ' + days + ' 天', overdue: true, early_days: 0, late_days: days };
        }
        return { state: 'in', label: '窗内', overdue: false, early_days: 0, late_days: 0 };
    }
    function visitWindowTodayState(win, today) {
        if (!win) return { state: 'no_anchor', label: '待补基线日期', overdue: false, near_exit: false, days_to_entry: null, days_left: null, overdue_days: 0 };
        let t = today || new Date();
        if (typeof t === 'string') t = U.parseISO(t.trim()) || new Date();
        t = new Date(t.getFullYear(), t.getMonth(), t.getDate());
        if (t < win.entry) {
            return { state: 'pending', label: '未入窗', overdue: false, near_exit: false, days_to_entry: U.diffDays(win.entry, t), days_left: U.diffDays(win.exit, t), overdue_days: 0 };
        }
        if (t > win.exit) {
            const days = U.diffDays(t, win.exit);
            return { state: 'overdue', label: '超窗 ' + days + ' 天', overdue: true, near_exit: false, days_to_entry: 0, days_left: -days, overdue_days: days };
        }
        const left = U.diffDays(win.exit, t);
        const near = left <= VISIT_NEAR_EXIT_DAYS;
        let label = '窗期中 · 剩 ' + left + ' 天';
        if (left === 0) label = '今日出窗';
        else if (near) label = '临近超窗 · 剩 ' + left + ' 天';
        return { state: 'in', label, overdue: false, near_exit: near, days_to_entry: 0, days_left: left, overdue_days: 0 };
    }

    // ---------------- 生命周期 / 统计 ----------------
    function lastRules(pid) {
        const out = {};
        for (const rs of projectRulesets(pid)) {
            const row = DB.q1(
                'SELECT * FROM visit_rules WHERE project_id=? AND ruleset_id=? AND deleted_at IS NULL ORDER BY sequence DESC, id DESC LIMIT 1',
                [pid, rs.id]);
            if (row) out[rs.id] = row;
        }
        return out;
    }
    function stopReasonCategory(raw) {
        return String(raw || '').split('：')[0].trim();
    }
    function subjectLifecycles(rows, pid) {
        rows = rows.slice();
        if (!rows.length) return {};
        const defId = defaultRuleset(pid).id;
        const groupRuleset = {};
        for (const g of projectGroups(pid)) groupRuleset[g.name] = rulesetForGroup(pid, g.name).id;
        const lastMap = lastRules(pid);
        const sids = rows.map((r) => r.id);
        const marks = sids.map(() => '?').join(',');
        const statusMap = {};
        for (const v of DB.q('SELECT subject_id, rule_id, status FROM visit_records WHERE subject_id IN (' + marks + ') AND deleted_at IS NULL ORDER BY id ASC', sids)) {
            statusMap[v.subject_id + ':' + v.rule_id] = v.status;
        }
        const out = {};
        for (const row of rows) {
            const stopped = !!row.stopped_at;
            let state = row.status === '筛败' ? 'screen_failed' : 'active';
            let lastRule = null;
            let exitCompleted = false;
            if (row.status === '入组') {
                const rid = groupRuleset[row.group_name || ''] || defId;
                lastRule = lastMap[rid] || null;
                if (lastRule) exitCompleted = statusMap[row.id + ':' + lastRule.id] === '已随访';
                if (stopped) state = 'stopped';
            }
            out[row.id] = {
                state, stopped,
                stop_category: stopped ? stopReasonCategory(row.stop_reason) : '',
                exit_completed: exitCompleted,
                last_rule_id: lastRule ? lastRule.id : null,
            };
        }
        return out;
    }
    function aeCountMap(pid, sids) {
        const out = {};
        if (sids && !sids.length) return out;
        let sql = 'SELECT subject_id, COUNT(DISTINCT group_id) AS c FROM ae_records WHERE project_id=? AND deleted_at IS NULL';
        const params = [pid];
        if (sids) { sql += ' AND subject_id IN (' + sids.map(() => '?').join(',') + ')'; params.push(...sids); }
        for (const r of DB.q(sql + ' GROUP BY subject_id', params)) out[r.subject_id] = r.c;
        return out;
    }
    function saeCountMap(pid, sids) {
        const out = {};
        if (sids && !sids.length) return out;
        let sql = 'SELECT subject_id, SUM(CASE WHEN parent_id IS NULL THEN 1 ELSE 0 END) AS events, COUNT(*) AS reports FROM sae_records WHERE project_id=? AND deleted_at IS NULL';
        const params = [pid];
        if (sids) { sql += ' AND subject_id IN (' + sids.map(() => '?').join(',') + ')'; params.push(...sids); }
        for (const r of DB.q(sql + ' GROUP BY subject_id', params)) out[r.subject_id] = [r.events || 0, r.reports || 0];
        return out;
    }
    function subjectStats(rows, pid) {
        rows = rows.slice();
        if (!rows.length) return {};
        const sids = rows.map((r) => r.id);
        const marks = sids.map(() => '?').join(',');
        const lifecycles = subjectLifecycles(rows, pid);
        const defId = defaultRuleset(pid).id;
        const groupRuleset = {};
        for (const g of projectGroups(pid)) groupRuleset[g.name] = rulesetForGroup(pid, g.name).id;
        const rulesByRuleset = {};
        for (const rule of DB.q('SELECT id, ruleset_id FROM visit_rules WHERE project_id=? AND deleted_at IS NULL', [pid])) {
            (rulesByRuleset[rule.ruleset_id] = rulesByRuleset[rule.ruleset_id] || new Set()).add(rule.id);
        }
        const epRuleset = {};
        const epTotal = {};
        for (const ep of DB.q('SELECT e.id, r.ruleset_id FROM endpoints e JOIN visit_rules r ON r.id=e.rule_id WHERE e.project_id=? AND e.deleted_at IS NULL AND r.deleted_at IS NULL', [pid])) {
            epRuleset[ep.id] = ep.ruleset_id;
            epTotal[ep.ruleset_id] = (epTotal[ep.ruleset_id] || 0) + 1;
        }
        const visitStatus = {};
        for (const v of DB.q('SELECT subject_id, rule_id, status FROM visit_records WHERE subject_id IN (' + marks + ') AND deleted_at IS NULL ORDER BY id ASC', sids)) {
            visitStatus[v.subject_id + ':' + v.rule_id] = v.status;
        }
        const epDone = {};
        for (const rec of DB.q('SELECT subject_id, endpoint_id, status FROM endpoint_records WHERE subject_id IN (' + marks + ') AND deleted_at IS NULL ORDER BY id ASC', sids)) {
            if (rec.status === '已完成') {
                const key = rec.subject_id + ':' + epRuleset[rec.endpoint_id];
                epDone[key] = (epDone[key] || 0) + 1;
            }
        }
        const aeCounts = aeCountMap(pid, sids);
        const saeCounts = saeCountMap(pid, sids);
        const out = {};
        for (const row of rows) {
            const sid = row.id;
            const lc = lifecycles[sid];
            const sr = saeCounts[sid] || [0, 0];
            const item = {
                status: row.status, state: lc.state, stopped: lc.stopped, stop_category: lc.stop_category,
                exit_completed: lc.exit_completed, visit_total: 0, visit_done: 0,
                endpoint_total: 0, endpoint_done: 0, endpoint_complete: false,
                ae_count: aeCounts[sid] || 0, sae_events: sr[0], sae_reports: sr[1],
            };
            if (row.status === '入组') {
                const rid = groupRuleset[row.group_name || ''] || defId;
                const ids = rulesByRuleset[rid] ? Array.from(rulesByRuleset[rid]) : [];
                item.visit_total = ids.length;
                item.visit_done = ids.filter((id) => visitStatus[sid + ':' + id] === '已随访').length;
                item.endpoint_total = epTotal[rid] || 0;
                item.endpoint_done = epDone[sid + ':' + rid] || 0;
                item.endpoint_complete = item.endpoint_total > 0 && item.endpoint_done === item.endpoint_total;
            }
            out[sid] = item;
        }
        return out;
    }
    function subjectStatsSummary(stats) {
        let enrolled = 0, completed = 0, denominator = 0, deaths = 0, endpointDone = 0;
        let aeCount = 0, saeEvents = 0, saeReports = 0;
        for (const key of Object.keys(stats)) {
            const it = stats[key];
            aeCount += it.ae_count; saeEvents += it.sae_events; saeReports += it.sae_reports;
            if (it.status !== '入组') continue;
            enrolled += 1;
            if (it.exit_completed) completed += 1;
            if (!(it.stopped && !it.exit_completed)) denominator += 1;
            if (it.stop_category === '死亡') deaths += 1;
            if (it.endpoint_complete) endpointDone += 1;
        }
        return {
            enrolled, completed, completion_denominator: denominator,
            completion_rate: denominator ? Math.round(completed / denominator * 1000) / 10 : 0,
            deaths, endpoint_done: endpointDone, ae_count: aeCount,
            sae_events: saeEvents, sae_reports: saeReports,
        };
    }
    function subjectJson(row, lifecycle) {
        const item = rowToSubject(row);
        item.lifecycle = lifecycle || subjectLifecycles([row], row.project_id)[row.id];
        return item;
    }
    function subjectsJson(rows, pid) {
        const lcs = subjectLifecycles(rows, pid);
        return rows.map((r) => subjectJson(r, lcs[r.id]));
    }
    function subjectWindowsMap(pid, rows) {
        rows = rows.slice();
        if (!rows.length) return {};
        const defId = defaultRuleset(pid).id;
        const groupRuleset = {};
        for (const g of projectGroups(pid)) groupRuleset[g.name] = rulesetForGroup(pid, g.name).id;
        const rulesByRuleset = {};
        for (const rule of DB.q('SELECT * FROM visit_rules WHERE project_id=? AND deleted_at IS NULL ORDER BY sequence, id', [pid])) {
            (rulesByRuleset[rule.ruleset_id] = rulesByRuleset[rule.ruleset_id] || []).push(rule);
        }
        const recMap = {};
        const sids = rows.map((r) => r.id);
        for (const rec of DB.q('SELECT id, subject_id, rule_id, actual_date, status FROM visit_records WHERE subject_id IN (' + sids.map(() => '?').join(',') + ') AND deleted_at IS NULL ORDER BY id ASC', sids)) {
            recMap[rec.subject_id + ':' + rec.rule_id] = rec;
        }
        const today = new Date();
        const out = {};
        for (const s of rows) {
            const anchor = visitWindowAnchor(s);
            const rid = groupRuleset[s.group_name || ''] || defId;
            const items = [];
            for (const rule of rulesByRuleset[rid] || []) {
                const win = visitWindow(anchor, rule);
                const rec = recMap[s.id + ':' + rule.id];
                const actual = rec ? String(rec.actual_date || '').trim() : '';
                items.push({
                    rule_id: rule.id, name: rule.name || '', sequence: rule.sequence,
                    base_days: rule.base_days, entry_offset_days: rule.entry_offset_days, exit_offset_days: rule.exit_offset_days,
                    target: win ? iso(win.target) : '', entry: win ? iso(win.entry) : '', exit: win ? iso(win.exit) : '',
                    record_id: rec ? rec.id : null, status: rec ? (rec.status || '未随访') : '未随访',
                    actual_date: actual,
                    actual: visitWindowActualState(actual, win),
                    today: visitWindowTodayState(win, today),
                });
            }
            out[s.id] = { anchor, rules: items };
        }
        return out;
    }

    // ---------------- 记录同步 ----------------
    function syncVisitRecords(sid, pid) {
        const sub = DB.q1('SELECT * FROM subjects WHERE id=? AND deleted_at IS NULL', [sid]);
        if (!sub || sub.status !== '入组' || !sub.enrollment_date) return;
        const rs = rulesetForGroup(pid, sub.group_name);
        for (const r of rulesForRuleset(pid, rs.id)) {
            const ex = DB.q1('SELECT 1 FROM visit_records WHERE subject_id=? AND rule_id=? AND deleted_at IS NULL', [sid, r.id]);
            if (!ex) DB.run('INSERT INTO visit_records (subject_id, rule_id, created_at) VALUES (?,?,?)', [sid, r.id, nowTs()]);
        }
        for (const ep of endpointsForRuleset(pid, rs.id)) {
            const ex = DB.q1('SELECT 1 FROM endpoint_records WHERE subject_id=? AND endpoint_id=? AND deleted_at IS NULL', [sid, ep.id]);
            if (!ex) DB.run("INSERT INTO endpoint_records (subject_id, endpoint_id, status, created_at) VALUES (?,?,'待完成',?)", [sid, ep.id, nowTs()]);
        }
    }
    function resyncSubjectRecords(sid, pid) {
        const sub = DB.q1('SELECT * FROM subjects WHERE id=? AND deleted_at IS NULL', [sid]);
        if (!sub || sub.status !== '入组' || !sub.enrollment_date) return;
        const rs = rulesetForGroup(pid, sub.group_name);
        const ruleIds = rulesForRuleset(pid, rs.id).map((r) => r.id);
        if (ruleIds.length) {
            DB.run(
                "DELETE FROM visit_records WHERE subject_id=? AND rule_id NOT IN (" + ruleIds.map(() => '?').join(',') + ") "
                + "AND deleted_at IS NULL AND actual_date='' AND note='' AND status='未随访' AND checklist_done IN ('','[]')",
                [sid, ...ruleIds]);
        } else {
            DB.run("DELETE FROM visit_records WHERE subject_id=? AND deleted_at IS NULL AND actual_date='' AND note='' AND status='未随访' AND checklist_done IN ('','[]')", [sid]);
        }
        const epIds = endpointsForRuleset(pid, rs.id).map((ep) => ep.id);
        if (epIds.length) {
            DB.run(
                "DELETE FROM endpoint_records WHERE subject_id=? AND endpoint_id NOT IN (" + epIds.map(() => '?').join(',') + ") "
                + "AND deleted_at IS NULL AND done_date='' AND status='待完成' AND note='' AND checklist_done IN ('','[]')",
                [sid, ...epIds]);
        } else {
            DB.run("DELETE FROM endpoint_records WHERE subject_id=? AND deleted_at IS NULL AND done_date='' AND status='待完成' AND note='' AND checklist_done IN ('','[]')", [sid]);
        }
        syncVisitRecords(sid, pid);
    }
    function subjectFilled(sid) {
        if (DB.q1("SELECT 1 FROM visit_records WHERE subject_id=? AND deleted_at IS NULL AND (actual_date!='' OR note!='' OR status!='未随访' OR checklist_done NOT IN ('','[]')) LIMIT 1", [sid])) return true;
        return !!DB.q1("SELECT 1 FROM endpoint_records WHERE subject_id=? AND deleted_at IS NULL AND (done_date!='' OR status!='待完成' OR note!='' OR checklist_done NOT IN ('','[]')) LIMIT 1", [sid]);
    }

    // ---------------- 软删除 ----------------
    function newBatch() {
        const d = new Date();
        return 'D' + d.getFullYear() + U.pad2(d.getMonth() + 1) + U.pad2(d.getDate()) + U.pad2(d.getHours()) + U.pad2(d.getMinutes()) + U.pad2(d.getSeconds()) + U.uid().slice(0, 5);
    }
    function hasId(table) {
        return DB.q('PRAGMA table_info(' + table + ')').some((r) => r.name === 'id');
    }
    function stampDeleteTree(table, ids, batch, ts, counts) {
        const uniq = Array.from(new Set(ids.filter((x) => x != null).map(Number))).sort((a, b) => a - b);
        if (!uniq.length) return;
        const marks = uniq.map(() => '?').join(',');
        const cur = DB.run('UPDATE ' + table + ' SET deleted_at=?, deletion_batch_id=? WHERE id IN (' + marks + ') AND deleted_at IS NULL', [ts, batch, ...uniq]);
        counts[table] = (counts[table] || 0) + cur.changes;
        for (const [child, fk] of (SOFT_DELETE_CASCADE[table] || [])) {
            if (!SOFT_DELETE_SET.has(child)) continue;
            const childRows = DB.q('SELECT id FROM ' + child + ' WHERE ' + fk + ' IN (' + marks + ') AND deleted_at IS NULL', uniq);
            stampDeleteTree(child, childRows.map((r) => r.id), batch, ts, counts);
        }
    }
    function softDeleteTree(table, ids, batch) {
        batch = batch || newBatch();
        const ts = nowTs();
        const counts = {};
        stampDeleteTree(table, ids, batch, ts, counts);
        return { batch, ts, counts };
    }
    function softDeleteOne(table, id, batch) {
        const r = softDeleteTree(table, [id], batch);
        return { batch: r.batch, changes: r.counts[table] || 0 };
    }
    function restoreBatch(batch) {
        if (!batch) return 0;
        let total = 0;
        for (const t of SOFT_DELETE_TABLES) {
            total += DB.run('UPDATE ' + t + ' SET deleted_at=NULL, deletion_batch_id=NULL WHERE deletion_batch_id=?', [batch]).changes;
        }
        return total;
    }
    function restoreDeleteSubtree(table, rowId) {
        const row = DB.q1('SELECT deletion_batch_id FROM ' + table + ' WHERE id=?', [rowId]);
        if (!row) return {};
        const batch = row.deletion_batch_id;
        if (!batch) {
            DB.run('UPDATE ' + table + ' SET deleted_at=NULL, deletion_batch_id=NULL WHERE id=?', [rowId]);
            return { [table]: 1 };
        }
        const counts = {};
        (function restoreSub(tbl, ids) {
            const uniq = ids.slice();
            if (!uniq.length) return;
            const marks = uniq.map(() => '?').join(',');
            for (const [child, fk] of (SOFT_DELETE_CASCADE[tbl] || [])) {
                if (!SOFT_DELETE_SET.has(child)) continue;
                const childRows = DB.q('SELECT id FROM ' + child + ' WHERE ' + fk + ' IN (' + marks + ') AND deletion_batch_id=?', [...uniq, batch]);
                restoreSub(child, childRows.map((r) => r.id));
            }
            const cur = DB.run('UPDATE ' + tbl + ' SET deleted_at=NULL, deletion_batch_id=NULL WHERE id IN (' + marks + ') AND deletion_batch_id=?', [...uniq, batch]);
            counts[tbl] = (counts[tbl] || 0) + cur.changes;
        })(table, [rowId]);
        return counts;
    }
    const PURGE_TREE = Object.assign({}, SOFT_DELETE_CASCADE, {
        projects: (SOFT_DELETE_CASCADE.projects || []).concat([
            ['notify_settings', 'project_id'], ['notify_log', 'project_id'], ['project_note_workbooks', 'project_id'],
            ['sae_settings', 'project_id'], ['ae_sae_settings', 'project_id'],
        ]),
        centers: (SOFT_DELETE_CASCADE.centers || []).concat([['monitoring_center_freq', 'center_id']]),
    });
    function collectIds(table, ids, out, includeDeleted) {
        const cfg = includeDeleted ? PURGE_TREE : SOFT_DELETE_CASCADE;
        for (const [child, fk] of (cfg[table] || [])) {
            if (!includeDeleted && (child === 'notify_settings' || child === 'notify_log')) continue;
            const marks = ids.map(() => '?').join(',');
            let sql = 'SELECT id FROM ' + child + ' WHERE ' + fk + ' IN (' + marks + ')';
            if (!includeDeleted) sql += ' AND deleted_at IS NULL';
            const childIds = DB.q(sql, ids).map((r) => r.id);
            if (!childIds.length) continue;
            (out[child] = out[child] || new Set());
            childIds.forEach((id) => out[child].add(id));
            collectIds(child, childIds, out, includeDeleted);
        }
    }
    function impactCounts(table, ids, includeDeleted) {
        const out = {};
        const sets = {};
        collectIds(table, ids, sets, includeDeleted);
        for (const t of Object.keys(sets)) out[t] = sets[t].size;
        return out;
    }
    function impactLines(counts) {
        return Object.keys(counts).filter((k) => counts[k] > 0).map((k) => ({ key: k, label: IMPACT_LABELS[k] || k, count: counts[k] }));
    }
    function purgeRows(table, ids) {
        const sets = {};
        collectIds(table, ids, sets, true);
        const order = [];
        for (const t of Object.keys(sets)) order.push(t);
        // 先删所有后代表，再删根
        for (const t of order.slice().reverse()) {
            if (!hasId(t)) continue;
            const arr = Array.from(sets[t]);
            DB.run('DELETE FROM ' + t + ' WHERE id IN (' + arr.map(() => '?').join(',') + ')', arr);
        }
        if (table === 'projects') DB.run('DELETE FROM notify_settings WHERE project_id IN (' + ids.map(() => '?').join(',') + ')', ids);
        if (hasId(table)) DB.run('DELETE FROM ' + table + ' WHERE id IN (' + ids.map(() => '?').join(',') + ')', ids);
    }

    window.CRA_DOMAIN = {
        PROJECT_TYPES, PROJECT_TYPE_PREFIX, SUPPLY_MODES, SUPPLY_MODE_MAP, ARCHIVE_TYPES,
        VISIT_STATUS, ENDPOINT_STATUS, SUBJECT_STOP_REASONS, SETTING_KEYS,
        SOFT_DELETE_TABLES, SOFT_DELETE_SET, dedupKey, normIdValue,
        rowToProject, rowToCenter, rowToSubject, rowToVisitRule, rowToEndpoint,
        rowToVisitRecord, rowToEndpointRecord, rowToUnscheduled, rowToTaskLog,
        getProject, getCenter, getSubject, enrolledCount,
        defaultRuleset, rulesetRow, projectRulesets, projectGroups, groupByName, groupMode,
        rulesetForGroup, activeRulesets, rulesForRuleset, endpointsForRuleset, rulesJson, subjectsForRuleset,
        visitWindowAnchor, visitWindow, visitWindowActualState, visitWindowTodayState,
        subjectLifecycles, subjectStats, subjectStatsSummary, subjectJson, subjectsJson, subjectWindowsMap,
        syncVisitRecords, resyncSubjectRecords, subjectFilled,
        newBatch, softDeleteTree, softDeleteOne, restoreBatch, restoreDeleteSubtree,
        impactCounts, impactLines, purgeRows,
    };
})();
