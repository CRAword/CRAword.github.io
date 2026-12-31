/* 数据与记录汇总接口：随访汇总、AE / SAE 汇总。
   口径与桌面版 app.py 的 _followup_table_payload / _ae_sae_table_payload 保持一致。 */
(function () {
    const API = window.CRA_API;
    const DB = window.CRA_DB;
    const D = window.CRA_DOMAIN;
    const U = window.CRA_UTIL;

    const FOLLOWUP_FIXED = [
        ['center', '中心号', 70], ['random', '随机号', 90],
        ['screening', '筛选号', 90], ['name', '受试者姓名', 90],
        ['consent', '知情日期', 100], ['enrollment', '入组日期', 100],
        ['group', '组别', 80], ['baseline', '基线日期', 100],
    ];
    const FOLLOWUP_VISIT_COLS = [
        ['entry', '入窗日期', 100, 'computed'],
        ['exit', '出窗日期', 100, 'computed'],
        ['date', '实际随访日期', 110, 'date'],
        ['status', '随访状态', 80, 'result'],
        ['content', '随访内容', 360, 'content'],
        ['note', '备注', 200, 'note'],
    ];
    const FOLLOWUP_ENDPOINT_COLS = [
        ['date', '完成日期', 110, 'date'],
        ['content', '随访内容', 360, 'content'],
        ['note', '备注', 200, 'note'],
    ];
    const UNSCHEDULED_SHEET_NAME = '计划外访视';
    const UNSCHEDULED_COLS = [
        ['date', '访视日期', 110, 'date'],
        ['reason', '访视原因', 160, 'note'],
        ['content', '随访内容', 360, 'content'],
    ];

    const AE_TABLE_COLS = [
        ['ae_name', '事件名称', 200, 'note'],
        ['occur_date', '发生日期', 100, 'date'],
        ['occur_time', '发生时间', 65, 'date'],
        ['end_date', '结束日期', 100, 'date'],
        ['end_time', '结束时间', 65, 'date'],
        ['severity', '严重程度', 90, 'result'],
        ['is_sae', '是否 SAE', 80, 'result'],
        ['linked_sae', '关联 SAE', 180, 'note'],
        ['description', '事件描述', 300, 'note'],
        ['outcome', '转归', 90, 'result'],
        ['sequelae', '后遗症', 70, 'result'],
        ['sequelae_desc', '后遗症描述', 180, 'note'],
        ['withdrew', '是否因该 AE 退出试验', 160, 'result'],
        ['withdraw_date', '退出日期', 100, 'date'],
        ['withdraw_reason', '退出原因', 160, 'note'],
        ['action', '采取措施', 160, 'note'],
        ['relation', '与试验关系', 90, 'result'],
        ['note', '备注', 200, 'note'],
    ];
    const SAE_TABLE_COLS = [
        ['sae_name', 'SAE名称', 200, 'note'],
        ['occur_date', '发生日期', 100, 'date'],
        ['occur_time', '发生时间', 65, 'date'],
        ['found_date', '发现日期', 100, 'date'],
        ['found_time', '发现时间', 65, 'date'],
        ['report_date', '上报日期', 100, 'date'],
        ['report_time', '上报时间', 65, 'date'],
        ['overdue', '是否超时', 70, 'result'],
        ['relation', '与试验关系', 90, 'result'],
        ['outcome', '转归', 90, 'result'],
        ['withdraw', '是否退出', 70, 'result'],
        ['important', '重要SAE', 60, 'result'],
        ['report_type', '报告类型', 100, 'result'],
        ['note', '备注', 200, 'note'],
    ];

    function marks(n) { return new Array(n).fill('?').join(','); }

    // 自然排序：数字段按数值比较，其余按小写字符比较
    function tokenize(v) {
        const out = [];
        const s = String(v == null ? '' : v);
        let buf = '';
        let digits = '';
        const flushDigits = () => {
            if (digits) { out.push([0, Number(digits), '']); digits = ''; }
        };
        for (const ch of s) {
            if (ch >= '0' && ch <= '9') {
                if (buf) { out.push([1, 0, buf.toLowerCase()]); buf = ''; }
                digits += ch;
            } else {
                flushDigits();
                buf += ch;
            }
        }
        flushDigits();
        if (buf) out.push([1, 0, buf.toLowerCase()]);
        return out;
    }
    function natCmp(a, b) {
        const ta = tokenize(a), tb = tokenize(b);
        const n = Math.max(ta.length, tb.length);
        for (let i = 0; i < n; i++) {
            if (i >= ta.length) return -1;
            if (i >= tb.length) return 1;
            const x = ta[i], y = tb[i];
            if (x[0] !== y[0]) return x[0] - y[0];
            if (x[0] === 0) {
                if (x[1] !== y[1]) return x[1] - y[1];
            } else if (x[2] !== y[2]) {
                return x[2] < y[2] ? -1 : 1;
            }
        }
        return 0;
    }

    function splitDateTime(value) {
        const text = String(value || '').trim();
        const idx = text.indexOf(' ');
        if (idx < 0) return [text, ''];
        return [text.slice(0, idx), text.slice(idx + 1, idx + 6)];
    }

    function followupContent(checklistJson, doneJson) {
        const items = U.jsonList(checklistJson);
        if (!items.length) return '—';
        const done = new Set(U.jsonList(doneJson));
        return items.map((item, index) => (done.has(index) ? '✓' : '☐') + String(item)).join(' ');
    }

    function followupPayload(pid) {
        D.defaultRuleset(pid);
        const rulesets = D.activeRulesets(pid);
        let subjects = DB.q(
            'SELECT s.id, s.screening_no, s.random_no, s.name, s.consent_date, s.enrollment_date, ' +
            's.baseline_date, s.group_name, c.center_no ' +
            'FROM subjects s LEFT JOIN centers c ON c.id = s.center_id ' +
            "WHERE s.project_id=? AND s.status='入组' AND s.deleted_at IS NULL " +
            "AND c.deleted_at IS NULL AND c.archived_at=''",
            [pid]
        );
        subjects.sort((a, b) =>
            natCmp(a.center_no, b.center_no) || natCmp(a.random_no, b.random_no) ||
            natCmp(a.screening_no, b.screening_no) || (a.id - b.id));

        const epsByRule = {};
        DB.q('SELECT id, rule_id, name, checklist FROM endpoints WHERE project_id=? AND deleted_at IS NULL ORDER BY id ASC', [pid])
            .forEach((ep) => { (epsByRule[ep.rule_id] = epsByRule[ep.rule_id] || []).push(ep); });

        const sids = subjects.map((s) => s.id);
        const vrec = {}, erec = {}, unsched = {};
        if (sids.length) {
            const mk = marks(sids.length);
            DB.q('SELECT subject_id, rule_id, actual_date, status, note, checklist_done FROM visit_records WHERE subject_id IN (' + mk + ') AND deleted_at IS NULL', sids)
                .forEach((r) => { vrec[r.subject_id + ':' + r.rule_id] = r; });
            DB.q('SELECT subject_id, endpoint_id, done_date, note, checklist_done FROM endpoint_records WHERE subject_id IN (' + mk + ') AND deleted_at IS NULL', sids)
                .forEach((r) => { erec[r.subject_id + ':' + r.endpoint_id] = r; });
            DB.q('SELECT subject_id, visit_date, reason, content FROM unscheduled_visits WHERE subject_id IN (' + mk + ') AND deleted_at IS NULL ORDER BY visit_date ASC, id ASC', sids)
                .forEach((r) => { (unsched[r.subject_id] = unsched[r.subject_id] || []).push(r); });
        }

        const sheets = [];
        const usedNames = new Set();
        let total = 0;
        rulesets.forEach((ruleset) => {
            const rules = D.rulesForRuleset(pid, ruleset.id);
            const columns = FOLLOWUP_FIXED.map(([key, label, width]) => ({ key, label, width, kind: 'fixed' }));
            const groups = [];
            rules.forEach((rule) => {
                groups.push({ label: rule.name || '', start: columns.length, count: FOLLOWUP_VISIT_COLS.length });
                FOLLOWUP_VISIT_COLS.forEach(([key, label, width, kind]) => {
                    columns.push({ key: 'visit:' + rule.id + ':' + key, label, width, kind });
                });
                (epsByRule[rule.id] || []).forEach((ep) => {
                    groups.push({ label: '终点：' + (ep.name || '未命名'), start: columns.length, count: FOLLOWUP_ENDPOINT_COLS.length });
                    FOLLOWUP_ENDPOINT_COLS.forEach(([key, label, width, kind]) => {
                        columns.push({ key: 'endpoint:' + ep.id + ':' + key, label, width, kind });
                    });
                });
            });
            const rsubs = subjects.filter((s) => D.rulesetForGroup(pid, s.group_name).id === ruleset.id);
            const rows = [];
            rsubs.forEach((s) => {
                const row = [
                    s.center_no || '', s.random_no || '', s.screening_no || '', s.name || '',
                    s.consent_date || '', s.enrollment_date || '', s.group_name || '', s.baseline_date || '',
                ];
                const anchor = D.visitWindowAnchor(s);
                rules.forEach((rule) => {
                    const win = D.visitWindow(anchor, rule);
                    const entry = win ? U.fmtDate(win.entry) : '';
                    const exit = win ? U.fmtDate(win.exit) : '';
                    const rec = vrec[s.id + ':' + rule.id];
                    row.push(
                        entry, exit,
                        (rec && rec.actual_date) || '',
                        (rec && rec.status) || '未随访',
                        followupContent(rule.checklist, rec ? rec.checklist_done : '[]'),
                        (rec && rec.note) || ''
                    );
                    (epsByRule[rule.id] || []).forEach((ep) => {
                        const er = erec[s.id + ':' + ep.id];
                        row.push(
                            (er && er.done_date) || '',
                            followupContent(ep.checklist, er ? er.checklist_done : '[]'),
                            (er && er.note) || ''
                        );
                    });
                });
                rows.push(row);
            });
            let name = String(ruleset.name || '随访汇总').replace(/[\[\]:*?\/\\]/g, '-').slice(0, 31);
            if (usedNames.has(name)) {
                name = (name.slice(0, 28) + String(sheets.length + 1)).slice(0, 31);
            }
            usedNames.add(name);
            total += rows.length;
            sheets.push({
                ruleset_id: ruleset.id, name: name, columns: columns, groups: groups,
                auto_filter: true, rows: rows,
            });
        });

        const unscheduledRows = [];
        subjects.forEach((s) => {
            (unsched[s.id] || []).forEach((u) => {
                unscheduledRows.push([
                    s.center_no || '', s.random_no || '', s.screening_no || '', s.name || '',
                    u.visit_date || '', u.reason || '', u.content || '',
                ]);
            });
        });
        if (unscheduledRows.length) {
            sheets.push({
                ruleset_id: 'unscheduled', unscheduled: true, name: UNSCHEDULED_SHEET_NAME,
                columns: FOLLOWUP_FIXED.slice(0, 4).map(([key, label, width]) => ({ key, label, width, kind: 'fixed' }))
                    .concat(UNSCHEDULED_COLS.map(([key, label, width, kind]) => ({
                        key: 'unscheduled:' + key, label, width, kind,
                    }))),
                groups: [], auto_filter: true, rows: unscheduledRows,
            });
        }
        return {
            sheets: sheets,
            total: total,
            meta: total + ' 名受试者 · ' + rulesets.length + ' 套规则',
            workbook_name: '随访汇总',
        };
    }

    function aeSaePayload(pid, includeSaeDetails) {
        const aeRows = DB.q(
            'SELECT a.*, sub.name AS subject_name, sub.screening_no, sub.random_no, ' +
            'sub.consent_date, sub.enrollment_date, sub.baseline_date, sub.group_name, ' +
            'c.center_no, s.sae_name AS linked_sae_name ' +
            'FROM ae_records a ' +
            'JOIN subjects sub ON sub.id = a.subject_id ' +
            'LEFT JOIN centers c ON c.id = a.center_id ' +
            'LEFT JOIN sae_records s ON s.id = (' +
            '    SELECT MIN(x.id) FROM sae_records x ' +
            '    WHERE x.ae_group_id=a.group_id AND x.parent_id IS NULL ' +
            '    AND x.deleted_at IS NULL) ' +
            'WHERE a.project_id=? AND a.deleted_at IS NULL ' +
            "AND c.deleted_at IS NULL AND c.archived_at='' " +
            'AND a.version=(SELECT MAX(b.version) FROM ae_records b ' +
            '               WHERE b.group_id=a.group_id AND b.deleted_at IS NULL)',
            [pid]
        );
        aeRows.sort((a, b) =>
            natCmp(a.center_no, b.center_no) || natCmp(a.random_no, b.random_no) ||
            natCmp(a.screening_no, b.screening_no) || (a.subject_id - b.subject_id) ||
            String(a.occur_date || '').localeCompare(String(b.occur_date || '')) || (a.id - b.id));

        const aeColumns = FOLLOWUP_FIXED.map(([key, label, width]) => ({ key, label, width, kind: 'fixed' }))
            .concat(AE_TABLE_COLS.map(([key, label, width, kind]) => ({ key: 'ae:' + key, label, width, kind })));
        const aeTableRows = aeRows.map((r) => {
            const linked = r.is_sae === '是' ? (r.linked_sae_name || '未关联') : '—';
            return [
                r.center_no || '', r.random_no || '', r.screening_no || '', r.subject_name || '',
                r.consent_date || '', r.enrollment_date || '', r.group_name || '', r.baseline_date || '',
                r.ae_name || '', r.occur_date || '', r.occur_time || '', r.end_date || '', r.end_time || '',
                r.severity || '', r.is_sae || '', linked, r.description || '', r.outcome || '',
                r.sequelae || '', r.sequelae_desc || '', r.withdrew || '', r.withdraw_date || '',
                r.withdraw_reason || '', r.action || '', r.relation || '', r.note || '',
            ];
        });
        const aeSheet = {
            ruleset_id: 'ae', name: 'AE 汇总', columns: aeColumns,
            groups: [{ label: 'AE信息', start: FOLLOWUP_FIXED.length, count: AE_TABLE_COLS.length }],
            auto_filter: true, rows: aeTableRows,
        };

        const rows = DB.q(
            'SELECT s.*, sub.name AS subject_name, sub.screening_no, sub.random_no, ' +
            'sub.consent_date, sub.enrollment_date, sub.baseline_date, sub.group_name, ' +
            'c.center_no ' +
            'FROM sae_records s ' +
            'JOIN subjects sub ON sub.id = s.subject_id ' +
            'JOIN centers c ON c.id = s.center_id ' +
            "WHERE s.project_id=? AND s.deleted_at IS NULL AND c.deleted_at IS NULL AND c.archived_at=''",
            [pid]
        );
        const byId = {};
        rows.forEach((r) => { byId[r.id] = r; });
        function saeSort(a, b) {
            let c = natCmp(a.center_no, b.center_no) || natCmp(a.random_no, b.random_no) ||
                natCmp(a.screening_no, b.screening_no) || (a.subject_id - b.subject_id);
            if (c) return c;
            const ra = byId[a.parent_id] || a;
            const rb = byId[b.parent_id] || b;
            const raReport = ra.report_at || '';
            const rbReport = rb.report_at || '';
            c = ((!raReport ? 1 : 0) - (!rbReport ? 1 : 0));
            if (c) return c;
            if (raReport !== rbReport) return raReport < rbReport ? -1 : 1;
            if (ra.id !== rb.id) return ra.id - rb.id;
            c = ((a.parent_id == null ? 0 : 1) - (b.parent_id == null ? 0 : 1));
            if (c) return c;
            const ar = a.report_at || '';
            const br = b.report_at || '';
            c = ((!ar ? 1 : 0) - (!br ? 1 : 0));
            if (c) return c;
            if (ar !== br) return ar < br ? -1 : 1;
            return a.id - b.id;
        }
        rows.sort(saeSort);
        const deadline = window.CRA_AE.getSaeSetting(pid);

        let saeCols = SAE_TABLE_COLS;
        if (includeSaeDetails) {
            saeCols = SAE_TABLE_COLS.slice(0, 9)
                .concat([
                    ['serious_categories', '严重不良事件分类', 220, 'result'],
                    ['death_date', '死亡日期', 100, 'date'],
                    ['serious_other', '其他分类说明', 180, 'note'],
                ])
                .concat(SAE_TABLE_COLS.slice(9, 12))
                .concat([['expected', '是否预期', 80, 'result']])
                .concat(SAE_TABLE_COLS.slice(12));
        }
        const columns = FOLLOWUP_FIXED.map(([key, label, width]) => ({ key, label, width, kind: 'fixed' }))
            .concat(saeCols.map(([key, label, width, kind]) => ({ key: 'sae:' + key, label, width, kind })));
        const tableRows = rows.map((r) => {
            const overdue = window.CRA_AE.computeSaeOverdueMinutes(r.found_at, r.report_at, r.report_type, deadline) > 0;
            const occur = splitDateTime(r.occur_at);
            const found = splitDateTime(r.found_at);
            const report = splitDateTime(r.report_at);
            let cats = [];
            try { cats = JSON.parse(r.serious_categories || '[]'); } catch (e) { cats = []; }
            const values = {
                sae_name: r.sae_name || '',
                occur_date: occur[0], occur_time: occur[1],
                found_date: found[0], found_time: found[1],
                report_date: report[0], report_time: report[1],
                overdue: overdue ? '是' : '',
                relation: r.relation || '',
                serious_categories: Array.isArray(cats) ? cats.join('、') : '',
                death_date: r.death_date || '',
                serious_other: r.serious_other || '',
                outcome: r.outcome || '',
                withdraw: r.withdraw || '否',
                important: r.important ? '★' : '',
                expected: r.expected || '',
                report_type: r.report_type || '',
                note: r.note || '',
            };
            return [
                r.center_no || '', r.random_no || '', r.screening_no || '', r.subject_name || '',
                r.consent_date || '', r.enrollment_date || '', r.group_name || '', r.baseline_date || '',
            ].concat(saeCols.map(([key]) => values[key] || ''));
        });
        const subjectIds = new Set();
        aeRows.forEach((r) => subjectIds.add(r.subject_id));
        rows.forEach((r) => subjectIds.add(r.subject_id));
        return {
            sheets: [
                aeSheet,
                {
                    ruleset_id: 'sae', name: 'SAE 汇总', columns: columns,
                    groups: [{ label: 'SAE信息', start: FOLLOWUP_FIXED.length, count: saeCols.length }],
                    auto_filter: true, rows: tableRows,
                },
            ],
            total: aeTableRows.length + tableRows.length,
            meta: subjectIds.size + ' 名受试者 · ' + aeTableRows.length + ' 条 AE · ' + tableRows.length + ' 条 SAE 报告',
            workbook_name: 'AE / SAE 汇总',
        };
    }

    API.get('/api/projects/:pid/followup-table', (ctx) => {
        D.getProject(ctx.params.pid);
        return Object.assign({ ok: true }, followupPayload(ctx.params.pid));
    });
    API.get('/api/projects/:pid/sae-table', (ctx) => {
        D.getProject(ctx.params.pid);
        return Object.assign({ ok: true }, aeSaePayload(ctx.params.pid));
    });
    API.get('/api/projects/:pid/followup-table/export', (ctx) => {
        const project = D.rowToProject(D.getProject(ctx.params.pid));
        const payload = followupPayload(ctx.params.pid);
        const blob = window.CRA_EXPORT.buildTableBlob(payload);
        const name = (project.short_name || '项目') + '-随访汇总-' + U.todayISO() + '.xlsx';
        return { __blob: blob, headers: { 'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(name), 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } };
    });
    API.get('/api/projects/:pid/sae-table/export', (ctx) => {
        const project = D.rowToProject(D.getProject(ctx.params.pid));
        const payload = aeSaePayload(ctx.params.pid);
        const blob = window.CRA_EXPORT.buildTableBlob(payload);
        const name = (project.short_name || '项目') + '-AE·SAE汇总-' + U.todayISO() + '.xlsx';
        return { __blob: blob, headers: { 'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(name), 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } };
    });

    window.CRA_REPORTS = { followupPayload, aeSaePayload };
})();
