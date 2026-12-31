/* 首页接口：总览 / 周日历待办 / 工作日志 / 工作报表 / 完成账本 / 手动任务 */
(function () {
    const API = window.CRA_API;
    const DB = window.CRA_DB;
    const D = window.CRA_DOMAIN;
    const U = window.CRA_UTIL;
    const { nowTs, parseISO, fmtDate, addDays, diffDays } = U;

    function isoOf(d) { return fmtDate(d); }
    function parseIsoDate(v) { return parseISO(String(v || '').trim()); }

    // ---------------- 首页总览 ----------------
    API.get('/api/home/overview', () => {
        const projects = DB.q("SELECT * FROM projects WHERE deleted_at IS NULL AND archived_at='' ORDER BY sort_index ASC, id ASC");
        const archived = DB.q("SELECT * FROM projects WHERE deleted_at IS NULL AND archived_at<>'' ORDER BY archived_at DESC, id ASC");
        const letterOf = {};
        projects.forEach((p) => {
            const pr = D.rowToProject(p);
            letterOf[p.id] = pr.seq_letter;
        });
        const used = new Set(Object.values(letterOf));
        let n = 1;
        while (used.has(U.indexToLetter(n))) n++;
        const centersTotal = DB.scalar(
            "SELECT COUNT(*) FROM centers c JOIN projects p ON p.id=c.project_id AND p.deleted_at IS NULL AND p.archived_at='' WHERE c.deleted_at IS NULL AND c.archived_at=''") || 0;
        return {
            ok: true,
            stats: { projects: projects.length, centers: centersTotal },
            letters: { used: Array.from(used).sort(), next: U.indexToLetter(n) },
            projects: projects.map((p) => {
                const pr = D.rowToProject(p);
                return {
                    id: pr.id, letter: letterOf[p.id], short_name: pr.short_name,
                    project_type: pr.project_type, type_tag: pr.type_tag, scheme_code: pr.scheme_code,
                    archived: false,
                };
            }),
            archived_projects: archived.map(D.rowToProject),
        };
    });

    // ---------------- 提醒设置（项目级） ----------------
    function ensureNotifyRow(pid) {
        let row = DB.q1('SELECT * FROM notify_settings WHERE project_id=?', [pid]);
        if (!row) {
            DB.run('INSERT INTO notify_settings(project_id) VALUES (?)', [pid]);
            row = DB.q1('SELECT * FROM notify_settings WHERE project_id=?', [pid]);
        }
        return row;
    }
    API.get('/api/projects/:pid/notify-settings', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const row = ensureNotifyRow(pid);
        return { ok: true, settings: row, rules: [], last_scan: null };
    });
    API.put('/api/projects/:pid/notify-settings', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        ensureNotifyRow(pid);
        const b = ctx.body || {};
        const leadCols = ['ethics_lead', 'gcp_lead', 'equipment_lead', 'custom_lead'];
        const onCols = ['visit_on', 'ethics_on', 'ae_on', 'gcp_on', 'equipment_on', 'device_on', 'custom_on', 'manual_on', 'monitoring_on', 'monitor_todo_on', 'payment_on', 'inventory_on'];
        const sets = [];
        const params = [];
        for (const col of leadCols) {
            if (b[col] != null && b[col] !== '') {
                const v = Math.max(0, Math.min(365, Math.trunc(Number(b[col]) || 0)));
                sets.push(col + '=?'); params.push(v);
            }
        }
        for (const col of onCols) {
            if (col in b) { sets.push(col + '=?'); params.push(b[col] ? 1 : 0); }
        }
        if (b.scan_time && /^\d{2}:\d{2}$/.test(String(b.scan_time))) { sets.push('scan_time=?'); params.push(String(b.scan_time)); }
        if (b.recipients != null) { sets.push('recipients=?'); params.push(String(b.recipients || '').trim()); }
        if (sets.length) {
            sets.push('updated_at=?'); params.push(nowTs());
            DB.run('UPDATE notify_settings SET ' + sets.join(', ') + ' WHERE project_id=?', [...params, pid]);
        }
        return { ok: true, settings: DB.q1('SELECT * FROM notify_settings WHERE project_id=?', [pid]) };
    });

    // ---------------- 通知设置（占位） ----------------
    API.get('/api/notify-settings', () => ({ ok: true, rules: [], recipients: '' }));
    API.put('/api/notify-settings', () => ({ ok: true }));
    API.post('/api/notify-scan', () => ({ ok: true, hits: 0, sent: 0, failed: 0, msg: '网页版不发送邮件；请在桌面版配置邮件提醒' }));

    // ---------------- 周日历待办 ----------------
    const NOTIFY_LEAD_DEFAULTS = { ethics: 60, gcp: 60, equipment: 60, custom: 30, device: 60 };
    function notifyLead(cfg, key, rowVal) {
        if (rowVal != null && rowVal !== '') return Number(rowVal);
        if (cfg && cfg[key + '_lead'] != null) return Number(cfg[key + '_lead']);
        return NOTIFY_LEAD_DEFAULTS[key] || 60;
    }
    function weeklyTodoItems(pid, ws, winDays, today, centerId) {
        const we = addDays(ws, winDays - 1);
        const isCurrentWeek = ws <= today && today <= we;
        const cfg = ensureNotifyRow(pid);
        const disabled = new Set(DB.q("SELECT id FROM centers WHERE project_id=? AND (deleted_at IS NOT NULL OR archived_at<>'')", [pid]).map((r) => r.id));
        const items = [];
        function clampDay(d) {
            if (isCurrentWeek && d < today) return new Date(today);
            return (ws <= d && d <= we) ? d : null;
        }
        function spanCalc(due, remindDays) {
            if (!due) return null;
            if (isCurrentWeek && due < today) return [new Date(today), new Date(today), due];
            const spanStart = addDays(due, -remindDays);
            if (due < ws || spanStart > we) return null;
            let start = spanStart < ws ? ws : spanStart;
            if (isCurrentWeek && start < today) start = today;
            const end = due > we ? we : due;
            if (start > end) return null;
            return [start, end, due];
        }
        function push(type, label, startD, endD, sortD, subtype, cid, url, entityId, record, extra) {
            const days = diffDays(sortD, today);
            const item = {
                type, subtype: subtype || '', label, start: isoOf(startD), end: isoOf(endD),
                days, overdue: days < 0, center_id: cid == null ? null : cid, url: url || '',
            };
            if (entityId != null) item.id = entityId;
            if (record != null) item.record = record;
            if (extra) Object.assign(item, extra);
            items.push(item);
        }

        // 待随访
        const subjectRows = DB.q(
            "SELECT s.*, c.center_no, c.center_name FROM subjects s LEFT JOIN centers c ON c.id=s.center_id " +
            "WHERE s.project_id=? AND s.status='入组' AND s.deleted_at IS NULL AND s.enrollment_date<>''", [pid]);
        const lcs = D.subjectLifecycles(subjectRows, pid);
        const subjects = subjectRows.filter((s) => lcs[s.id] && lcs[s.id].state === 'active');
        if (subjects.length) {
            const subjById = {};
            subjects.forEach((s) => { subjById[s.id] = s; });
            const ruleById = {};
            DB.q('SELECT id, name, base_days, entry_offset_days, exit_offset_days, checklist FROM visit_rules WHERE project_id=? AND deleted_at IS NULL', [pid]).forEach((r) => { ruleById[r.id] = r; });
            const epByRule = {};
            const epIds = [];
            DB.q('SELECT id, rule_id, name FROM endpoints WHERE project_id=? AND deleted_at IS NULL ORDER BY id ASC', [pid]).forEach((ep) => {
                (epByRule[ep.rule_id] = epByRule[ep.rule_id] || []).push(ep);
                epIds.push(ep.id);
            });
            const epRecMap = {};
            if (epIds.length) {
                for (const er of DB.q('SELECT id, subject_id, endpoint_id, done_date, status, note FROM endpoint_records WHERE endpoint_id IN (' + epIds.map(() => '?').join(',') + ') AND deleted_at IS NULL', epIds)) {
                    epRecMap[er.subject_id + ':' + er.endpoint_id] = er;
                }
            }
            const vrecs = DB.q('SELECT id, subject_id, rule_id, note, checklist_done, status, actual_date FROM visit_records WHERE subject_id IN (' + subjects.map(() => '?').join(',') + ') AND deleted_at IS NULL', subjects.map((s) => s.id));
            for (const v of vrecs) {
                const s = subjById[v.subject_id];
                const r = ruleById[v.rule_id];
                if (!s || !r) continue;
                const win = D.visitWindow(D.visitWindowAnchor(s), r);
                if (!win) continue;
                const vStatus = v.status || '未随访';
                const eps = [];
                for (const ep of epByRule[r.id] || []) {
                    const rec = epRecMap[s.id + ':' + ep.id];
                    if (!rec) continue;
                    eps.push({
                        endpoint_id: ep.id, name: ep.name || '', record_id: rec.id,
                        status: rec.status || '待完成', done_date: rec.done_date || '', note: rec.note || '',
                    });
                }
                const epPending = eps.some((x) => x.status === '待完成');
                if (vStatus !== '未随访' && !epPending) continue;
                const span = spanCalc(win.exit, diffDays(win.exit, win.entry));
                if (!span) continue;
                let label = (s.center_no || '') + '中心 ' + (s.screening_no || '') +
                    (s.random_no ? '/' + s.random_no : '') + ' ' + (s.name || '') + ' ' + (r.name || '');
                if (vStatus !== '未随访') label += ' · 终点待完成';
                push('followup', label.replace(/\s+/g, ' ').trim(), span[0], span[1], span[2], '', s.center_id,
                    '/project/' + pid + '/subjects/' + s.id, null, null, {
                        visit_record_id: v.id, subject_id: s.id,
                        center_no: s.center_no || '', center_name: s.center_name || '',
                        screening_no: s.screening_no || '', random_no: s.random_no || '',
                        name: s.name || '', group_name: s.group_name || '',
                        rule_id: r.id, rule_name: r.name || '', note: v.note || '',
                        entry_date: isoOf(win.entry), exit_date: isoOf(win.exit),
                        status: vStatus, actual_date: v.actual_date || '',
                        checklist: U.jsonList(r.checklist), checklist_done: U.jsonList(v.checklist_done),
                        endpoints: eps,
                    });
            }
        }

        // 事项追踪
        for (const r of DB.q('SELECT r.*, c.center_no, c.center_name FROM ethics_reviews r LEFT JOIN centers c ON c.id=r.center_id WHERE r.project_id=? AND r.deleted_at IS NULL AND r.due_date<>\'\'', [pid])) {
            const rd = notifyLead(cfg, 'ethics', r.reminder_days);
            const span = spanCalc(parseIsoDate(r.due_date), rd);
            if (!span) continue;
            push('tracker', (r.center_no || '') + '中心 ' + (r.review_year || '') + '年度', span[0], span[1], span[2], 'ethics',
                r.center_id, '/project/' + pid + '/centers/' + r.center_id, r.id,
                { review_year: r.review_year || '', approval_no: r.approval_no || '', due_date: r.due_date, reminder_days: rd },
                { center_no: r.center_no || '', center_name: r.center_name || '', due_date: r.due_date });
        }
        for (const r of DB.q('SELECT r.*, c.center_no, c.center_name FROM equipment r LEFT JOIN centers c ON c.id=r.center_id WHERE r.project_id=? AND r.deleted_at IS NULL AND r.due_date<>\'\'', [pid])) {
            const rd = notifyLead(cfg, 'equipment', r.reminder_days);
            const span = spanCalc(parseIsoDate(r.due_date), rd);
            if (!span) continue;
            push('tracker', (r.center_no || '') + '中心 ' + (r.device_name || ''), span[0], span[1], span[2], 'equipment',
                r.center_id, '/project/' + pid + '/centers/' + r.center_id, r.id,
                { device_name: r.device_name || '', device_no: r.device_no || '', check_date: r.check_date || '', due_date: r.due_date, reminder_days: rd },
                { center_no: r.center_no || '', center_name: r.center_name || '', due_date: r.due_date });
        }
        for (const r of DB.q('SELECT r.*, c.center_no, c.center_name FROM custom_trackers r LEFT JOIN centers c ON c.id=r.center_id WHERE r.project_id=? AND r.deleted_at IS NULL AND r.due_date<>\'\'', [pid])) {
            const rd = notifyLead(cfg, 'custom', r.reminder_days);
            const span = spanCalc(parseIsoDate(r.due_date), rd);
            if (!span) continue;
            const scope = r.center_id ? ((r.center_no || '') + '中心') : '全项目';
            push('tracker', scope + ' ' + (r.title || ''), span[0], span[1], span[2], 'custom',
                r.center_id, '/project/' + pid + '/subjects#mgmt=custom', r.id,
                { title: r.title || '', due_date: r.due_date, reminder_days: rd },
                { center_no: r.center_no || '', center_name: r.center_name || '', due_date: r.due_date, readonly: true, source: 'custom' });
        }
        for (const r of DB.q('SELECT i.*, c.center_no, c.center_name FROM investigators i JOIN centers c ON c.id=i.center_id WHERE c.project_id=? AND c.deleted_at IS NULL AND i.deleted_at IS NULL AND i.gcp_expiry<>\'\'', [pid])) {
            const rd = notifyLead(cfg, 'gcp', r.reminder_days);
            const span = spanCalc(parseIsoDate(r.gcp_expiry), rd);
            if (!span) continue;
            push('tracker', (r.center_no || '') + '中心 ' + (r.name || ''), span[0], span[1], span[2], 'gcp',
                r.center_id, '/project/' + pid + '/centers/' + r.center_id, r.id,
                { name: r.name || '', role: r.role || '', phone: r.phone || '', email: r.email || '', auth_date: r.auth_date || '', gcp_expiry: r.gcp_expiry, reminder_days: rd, remark: r.remark || '' },
                { center_no: r.center_no || '', center_name: r.center_name || '', due_date: r.gcp_expiry });
        }

        // 剩余器械/药物库存的有效期：只读，点击跳对应库存页
        for (const r of (window.CRA_SUPPLY ? window.CRA_SUPPLY.inventoryExpiryItems(pid, centerId) : [])) {
            const span = spanCalc(parseIsoDate(r.due_date), Number(r.reminder_days) || 0);
            if (!span) continue;
            const subtype = r.source === 'device' ? 'device_expiry' : 'drug_expiry';
            const label = ((r.center_no || '') + '中心 ' + r.title + ' · ' + r.remaining_text).replace(/\s+/g, ' ').trim();
            push('tracker', label, span[0], span[1], span[2], subtype, r.center_id, r.url, r.record_id,
                { title: r.title, remaining_text: r.remaining_text, due_date: r.due_date, reminder_days: r.reminder_days },
                { center_no: r.center_no || '', center_name: r.center_name || '', due_date: r.due_date, readonly: true, source: r.source });
        }

        // 付款计划：待付款节点；时间型压提醒日，比例型压今天（仅当前周）
        const expApi = window.CRA_EXPENSE;
        if (expApi) {
            for (const n of DB.q(
                'SELECT n.*, c.center_no, c.center_name, c.planned FROM expense_plan_nodes n ' +
                'JOIN centers c ON n.center_id=c.id WHERE n.project_id=? AND n.deleted_at IS NULL AND c.deleted_at IS NULL', [pid])) {
                if (disabled.has(n.center_id)) continue;
                const enrolled = D.enrolledCount(n.center_id);
                const st = expApi.planNodeStatus(n, enrolled);
                if (st.status !== '待付款') continue;
                let span;
                if (n.node_type === 'custom') {
                    const rd = parseIsoDate(n.reminder_date);
                    if (!rd) continue;
                    span = spanCalc(rd, Number(n.advance_days) || 0);
                    if (!span) continue;
                } else {
                    if (!isCurrentWeek) continue;
                    span = [new Date(today), new Date(today), new Date(today)];
                }
                const label = (((n.center_no || '') + '中心 ' + (n.content || ''))).replace(/\s+/g, ' ').trim();
                push('pay', label, span[0], span[1], span[2], '', n.center_id,
                    '/project/' + pid + '/centers/' + n.center_id + '/expenses', n.id, null, {
                        center_no: n.center_no || '', center_name: n.center_name || '',
                        node_type: n.node_type || '', content: n.content || '',
                        reminder_date: n.reminder_date || '',
                        enrolled: enrolled, trigger_count: st.trigger_count,
                    });
            }
        }

        // 自设待办
        for (const r of DB.q(
            "SELECT t.*, c.center_no, c.center_name FROM task_logs t LEFT JOIN centers c ON c.id=t.center_id " +
            "WHERE t.project_id=? AND t.deleted_at IS NULL AND t.source='manual' AND t.status='todo' AND t.log_date<>''", [pid])) {
            const due = parseIsoDate(r.log_date);
            if (!due) continue;
            const day = clampDay(due);
            if (!day) continue;
            const scope = r.center_id ? ((r.center_no || '') + '中心') : '全项目';
            push('todo', scope + ' ' + (r.task_name || ''), day, day, due, '', r.center_id, '', r.id, null, {
                due_date: r.log_date, log_date: r.log_date,
                center_no: r.center_no || '', center_name: r.center_name || '',
                task_type: r.task_type || '', task_name: r.task_name || '', remark: r.remark || '',
            });
        }

        // 监查待办：本次监查里「待办事项」非空且状态为「未完成」的行，今日待办按监查记录成组展示
        if (isCurrentWeek && cfg.monitor_todo_on !== 0) {
            const logs = DB.q(
                'SELECT l.*, c.center_no, c.center_name FROM monitoring_logs l ' +
                'JOIN centers c ON c.id=l.center_id WHERE l.project_id=? AND l.deleted_at IS NULL ' +
                "AND c.deleted_at IS NULL AND c.archived_at='' ORDER BY l.monitor_date DESC, l.id DESC", [pid]);
            for (const l of logs) {
                const rows = DB.q("SELECT * FROM monitoring_log_items WHERE log_id=? AND TRIM(todo_text)<>'' ORDER BY seq ASC, id ASC", [l.id]);
                if (!rows.length) continue;
                const todos = rows.map((x) => ({
                    row: x.id, seq: x.seq,
                    content: x.content || '',
                    text: x.todo_text || '',
                    status: x.status === '已完成' ? '已完成' : '未完成',
                    note: x.note || '',
                }));
                const open = todos.filter((t) => t.status !== '已完成');
                if (!open.length) continue;
                const base = l.report_date || l.end_date || l.monitor_date;
                const bd = parseIsoDate(base);
                const followDays = bd ? Math.max(0, diffDays(today, bd)) : 0;
                const label = (((l.center_no || '') + '中心 ' + (l.monitor_type || '监查')).replace(/\s+/g, ' ')).trim();
                push('mn', label, today, today, today, '', l.center_id,
                    '/project/' + pid + '/centers/' + l.center_id + '/monitoring/log/' + l.id, l.id, null, {
                        center_no: l.center_no || '', center_name: l.center_name || '',
                        monitor_type: l.monitor_type || '', visit_mode: l.visit_mode || '',
                        date: l.monitor_date || '', end_date: l.end_date || '', report_date: l.report_date || '',
                        follow_days: followDays, unfinished: open.length, total: todos.length,
                        snapshot_at: '', columns: { content: 1, text: 2, status: 3, note: 4 },
                        todos: todos,
                    });
            }
        }

        let out = items.filter((it) => !disabled.has(it.center_id));
        if (centerId != null) out = out.filter((it) => it.center_id === centerId);
        const order = { followup: 0, tracker: 1, todo: 2, monitor: 3, mn: 4, pay: 5 };
        out.sort((a, b) => (a.days - b.days) || ((order[a.type] == null ? 9 : order[a.type]) - (order[b.type] == null ? 9 : order[b.type])));
        return out;
    }
    function projectFallbackLetter(p) {
        return U.cleanProjectLetter(p.sort_letter) || U.indexToLetter(p.sort_index || 1);
    }

    API.get('/api/home/weekly-todos', (ctx) => {
        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const startRaw = ctx.query.start || ctx.query.week_start || '';
        let ws = parseIsoDate(startRaw);
        if (!ws) { ws = new Date(today.getFullYear(), today.getMonth(), today.getDate()); ws = addDays(ws, -((ws.getDay() + 6) % 7)); }
        const projects = DB.q("SELECT * FROM projects WHERE deleted_at IS NULL AND archived_at='' ORDER BY sort_index ASC, id ASC");
        const letterOf = {};
        const nameOf = {};
        const codeOf = {};
        const typeOf = {};
        projects.forEach((p) => {
            letterOf[p.id] = projectFallbackLetter(p);
            nameOf[p.id] = p.short_name;
            codeOf[p.id] = p.scheme_code || '';
            typeOf[p.id] = p.project_type;
        });
        let items = [];
        for (const p of projects) {
            const arr = weeklyTodoItems(p.id, ws, 7, today, null);
            for (const it of arr) {
                it.project_id = p.id;
                it.project_letter = letterOf[p.id];
                it.project_name = p.short_name;
                it.type_tag = D.PROJECT_TYPE_PREFIX[p.project_type] || '';
                it.scheme_code = p.scheme_code || '';
                items.push(it);
            }
        }
        const centers = DB.q(
            "SELECT c.id, c.center_no, c.center_name, c.project_id FROM centers c " +
            "JOIN projects p ON p.id=c.project_id AND p.deleted_at IS NULL AND p.archived_at='' " +
            "WHERE c.deleted_at IS NULL AND c.archived_at='' ORDER BY c.project_id, CAST(c.center_no AS INTEGER)");
        return {
            ok: true, start: isoOf(ws), end: isoOf(addDays(ws, 6)), today: isoOf(today),
            projects: projects.map((p) => ({
                id: p.id, letter: letterOf[p.id], short_name: p.short_name, project_type: p.project_type,
                type_tag: D.PROJECT_TYPE_PREFIX[p.project_type] || '', scheme_code: p.scheme_code || '',
            })),
            centers: centers.map((c) => ({
                id: c.id, center_no: c.center_no, center_name: c.center_name, project_id: c.project_id,
                project_letter: letterOf[c.project_id] || '', project_name: nameOf[c.project_id] || '',
                scheme_code: codeOf[c.project_id] || '',
            })),
            items,
        };
    });

    API.get('/api/projects/:pid/weekly-todos', (ctx) => {
        const pid = ctx.params.pid;
        const project = D.getProject(pid);
        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        let ws = parseIsoDate(ctx.query.start || ctx.query.week_start || '');
        if (!ws) { ws = new Date(today.getFullYear(), today.getMonth(), today.getDate()); ws = addDays(ws, -((ws.getDay() + 6) % 7)); }
        let winDays = parseInt(ctx.query.days || '7', 10);
        if (!Number.isFinite(winDays)) winDays = 7;
        winDays = Math.max(1, Math.min(42, winDays));
        const cid = ctx.query.center_id ? Number(ctx.query.center_id) : null;
        const letter = projectFallbackLetter(project);
        const items = weeklyTodoItems(pid, ws, winDays, today, cid);
        const typeTag = D.PROJECT_TYPE_PREFIX[project.project_type] || '';
        for (const it of items) {
            it.project_id = pid; it.project_letter = letter; it.project_name = project.short_name;
            it.type_tag = typeTag; it.scheme_code = project.scheme_code || '';
        }
        return {
            ok: true, start: isoOf(ws), end: isoOf(addDays(ws, winDays - 1)), today: isoOf(today),
            project: { id: pid, letter, short_name: project.short_name, project_type: project.project_type, type_tag: typeTag, scheme_code: project.scheme_code || '' },
            items,
        };
    });

    // ---------------- 工作日志条目（简化版：核心业务事件 + 手动补记） ----------------
    const REPORT_MANUAL_GROUP = {
        '立项': 'manual_flow', '伦理初审': 'manual_flow', '合同签署': 'manual_flow', '启动': 'manual_flow',
        '稽查/检查准备': 'manual_flow', 'CAPA整改': 'manual_flow',
        '数据核查': 'manual_data', '文件整理': 'manual_data', '资料核对': 'manual_data',
        '文件撰写': 'manual_data', '文件审核': 'manual_data', '影像处理': 'manual_data', '邮件与系统处理': 'manual_data',
        '项目会议': 'manual_meeting', '中心沟通': 'manual_meeting', '问题跟进': 'manual_meeting', '问题回复': 'manual_meeting',
        '培训': 'manual_training', '方案学习': 'manual_training', '内部学习': 'manual_training',
        '样本/物资跟进': 'manual_supply', '费用报销': 'manual_supply', '其他': 'manual_supply',
    };
    function checklistViews(rawItems, rawDone) {
        const items = U.jsonList(rawItems).map((x) => String(x).trim()).filter(Boolean);
        const done = U.jsonList(rawDone).filter((i) => Number.isInteger(i) && i >= 0 && i < items.length);
        const doneSet = new Set(done);
        if (!items.length) return ['', ''];
        const n = doneSet.size;
        let compact = n + '/' + items.length;
        if (n > 0 && n < items.length) compact += '（缺' + items.filter((_, i) => !doneSet.has(i)).join('、') + '）';
        const full = n + '/' + items.length + '（' + items.map((t, i) => t + (doneSet.has(i) ? '✓' : '☐')).join(' ') + '）';
        return ['随访内容 ' + compact, '随访内容 ' + full];
    }
    function subjectIdentity(r) {
        let no = r.screening_no || '';
        if (r.random_no) no = (no ? no + '/' : '') + r.random_no;
        return ['', no, r.name || '', r.group_name || ''].filter(Boolean).join(' ').replace(/^ /, '');
    }
    function taskLogItems(pid, ws, we) {
        const wsS = isoOf(ws);
        const weS = isoOf(we);
        const out = [];
        // 入组
        for (const r of DB.q(
            "SELECT s.id AS sid, s.screening_no, s.random_no, s.name, s.group_name, s.consent_date, s.enrollment_date, s.baseline_date, s.center_id, c.center_no " +
            "FROM subjects s LEFT JOIN centers c ON c.id=s.center_id WHERE s.project_id=? AND s.deleted_at IS NULL AND s.status='入组' " +
            "AND s.enrollment_date<>'' AND s.enrollment_date BETWEEN ? AND ? ORDER BY c.center_no, s.screening_no, s.id", [pid, wsS, weS])) {
            let no = r.screening_no || '';
            if (r.random_no) no += '/' + r.random_no;
            let content = [((r.center_no || '') + '中心'), no, r.name || '', r.group_name || ''].filter(Boolean).join(' ');
            const notes = [];
            if (r.consent_date) notes.push('知情' + r.consent_date);
            if (r.baseline_date) notes.push('基线' + r.baseline_date);
            if (notes.length) content += '（' + notes.join(' · ') + '）';
            out.push({
                id: 'e' + r.sid, kind: 'enroll', project_id: pid, log_date: r.enrollment_date,
                content, table_content: content, source: 'enroll', subject_id: r.sid, center_id: r.center_id,
                _p: 0, _k: (r.center_no || '') + '|' + (r.screening_no || '') + '|' + r.sid,
            });
        }
        // 筛败
        for (const r of DB.q(
            "SELECT s.id AS sid, s.screening_no, s.name, s.screen_failure_reason, s.consent_date, " +
            "COALESCE(NULLIF(s.screen_failure_date,''), s.consent_date) AS fail_date, s.center_id, c.center_no " +
            "FROM subjects s LEFT JOIN centers c ON c.id=s.center_id WHERE s.project_id=? AND s.deleted_at IS NULL AND s.status='筛败' " +
            "AND COALESCE(NULLIF(s.screen_failure_date,''), s.consent_date)<>'' AND COALESCE(NULLIF(s.screen_failure_date,''), s.consent_date) BETWEEN ? AND ? ORDER BY c.center_no, s.screening_no, s.id", [pid, wsS, weS])) {
            let identity = [((r.center_no || '') + '中心'), r.screening_no || '', r.name || ''].filter(Boolean).join(' ');
            if (r.consent_date) identity += '（知情' + r.consent_date + '）';
            const content = [identity, r.screen_failure_reason || ''].filter(Boolean).join(' ');
            out.push({
                id: 'f' + r.sid, kind: 'fail', project_id: pid, log_date: r.fail_date,
                content, table_content: content, source: 'fail', subject_id: r.sid, center_id: r.center_id,
                _p: 1, _k: (r.center_no || '') + '|' + (r.screening_no || '') + '|' + r.sid,
            });
        }
        // 随访
        for (const v of DB.q(
            "SELECT v.id AS vid, v.actual_date, v.status, v.note, v.checklist_done, s.id AS sid, s.screening_no, s.random_no, s.name, s.group_name, " +
            "s.center_id, c.center_no, r.name AS rule_name, r.checklist FROM visit_records v JOIN subjects s ON s.id=v.subject_id " +
            "LEFT JOIN centers c ON c.id=s.center_id LEFT JOIN visit_rules r ON r.id=v.rule_id AND r.deleted_at IS NULL " +
            "WHERE s.project_id=? AND s.deleted_at IS NULL AND v.deleted_at IS NULL AND v.actual_date BETWEEN ? AND ? AND v.status<>'未随访' ORDER BY c.center_no, s.screening_no, v.id", [pid, wsS, weS])) {
            let no = v.screening_no || '';
            if (v.random_no) no += '/' + v.random_no;
            let identity = [((v.center_no || '') + '中心'), no, v.name || '', v.group_name || ''].filter(Boolean).join(' ');
            const [compact, full] = checklistViews(v.checklist, v.checklist_done);
            const segs = [identity];
            const tsegs = [identity];
            if (v.rule_name) { segs.push('窗期 ' + v.rule_name); tsegs.push('窗期 ' + v.rule_name); }
            if (v.status) { segs.push(v.status); tsegs.push(v.status); }
            if (compact) { segs.push(compact); tsegs.push(full); }
            if (v.note) segs.push('备注 ' + v.note);
            out.push({
                id: 'v' + v.vid, kind: 'visit', project_id: pid, log_date: v.actual_date,
                content: segs.join(' · '), table_content: tsegs.join(' · '), remark: v.note || '',
                source: 'followup', subject_id: v.sid, center_id: v.center_id,
                _p: 2, _k: (v.center_no || '') + '|' + (v.screening_no || '') + '|' + v.vid,
            });
        }
        // 计划外访视
        for (const u of DB.q(
            "SELECT u.id AS uid, u.visit_date, u.reason, u.content, s.id AS sid, s.screening_no, s.random_no, s.name, s.group_name, s.center_id, c.center_no " +
            "FROM unscheduled_visits u JOIN subjects s ON s.id=u.subject_id AND s.deleted_at IS NULL LEFT JOIN centers c ON c.id=s.center_id " +
            "WHERE s.project_id=? AND u.deleted_at IS NULL AND u.visit_date<>'' AND u.visit_date BETWEEN ? AND ? ORDER BY c.center_no, s.screening_no, u.id", [pid, wsS, weS])) {
            const segs = [subjectIdentity(u)];
            if (u.reason) segs.push('原因 ' + u.reason);
            if (u.content) segs.push('内容 ' + u.content);
            const content = segs.join(' · ');
            out.push({
                id: 'uv' + u.uid, kind: 'unscheduled', project_id: pid, log_date: u.visit_date,
                content, table_content: content, source: 'unscheduled', subject_id: u.sid, center_id: u.center_id,
                _p: 2.05, _k: (u.center_no || '') + '|' + (u.screening_no || '') + '|' + u.uid,
            });
        }
        // 终点随访
        for (const e of DB.q(
            "SELECT er.id AS erid, er.done_date, er.status, er.note, er.checklist_done, e.name AS endpoint_name, e.checklist, " +
            "s.id AS sid, s.screening_no, s.random_no, s.name, s.group_name, s.center_id, c.center_no FROM endpoint_records er " +
            "JOIN endpoints e ON e.id=er.endpoint_id AND e.deleted_at IS NULL JOIN subjects s ON s.id=er.subject_id AND s.deleted_at IS NULL " +
            "LEFT JOIN centers c ON c.id=s.center_id WHERE e.project_id=? AND er.deleted_at IS NULL AND er.status='已完成' AND er.done_date<>'' " +
            "AND er.done_date BETWEEN ? AND ? ORDER BY c.center_no, s.screening_no, er.id", [pid, wsS, weS])) {
            let no = e.screening_no || '';
            if (e.random_no) no += '/' + e.random_no;
            let identity = [((e.center_no || '') + '中心'), no, e.name || '', e.group_name || ''].filter(Boolean).join(' ');
            const [compact, full] = checklistViews(e.checklist, e.checklist_done);
            const segs = [identity];
            const tsegs = [identity];
            if (e.endpoint_name) { segs.push('终点 ' + e.endpoint_name); tsegs.push('终点 ' + e.endpoint_name); }
            segs.push(e.status); tsegs.push(e.status);
            if (compact) { segs.push(compact); tsegs.push(full); }
            if (e.note) segs.push('备注 ' + e.note);
            out.push({
                id: 'ep' + e.erid, kind: 'endpoint', project_id: pid, log_date: e.done_date,
                content: segs.join(' · '), table_content: tsegs.join(' · '), remark: e.note || '',
                source: 'endpoint', subject_id: e.sid, center_id: e.center_id,
                _p: 2.1, _k: (e.center_no || '') + '|' + (e.screening_no || '') + '|' + e.erid,
            });
        }
        // 动态付款（按付款日期落格；类别/金额/备注/日期改删实时联动）
        for (const r of DB.q(
            "SELECT e.id AS eid, e.pay_date, e.category, e.content, e.amount, e.oa_no, e.remark, " +
            "n.content AS plan_node_content, e.center_id, c.center_no " +
            "FROM expense_records e LEFT JOIN centers c ON c.id=e.center_id " +
            "LEFT JOIN expense_plan_nodes n ON n.id=e.plan_node_id AND n.deleted_at IS NULL " +
            "WHERE e.project_id=? AND e.deleted_at IS NULL AND e.pay_date<>'' AND e.pay_date BETWEEN ? AND ? " +
            "ORDER BY c.center_no, e.pay_date, e.id", [pid, wsS, weS])) {
            const label = [r.category || '', r.content || ''].filter(Boolean).join('·');
            const amount = Number(r.amount) || 0;
            const tableParts = [label, '¥' + amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })];
            if (r.oa_no) tableParts.push('OA号 ' + r.oa_no);
            if (r.plan_node_content) tableParts.push('计划节点 ' + r.plan_node_content);
            let content = [((r.center_no || '') + '中心')].concat(tableParts).filter(Boolean).join(' ');
            if (r.remark) content += ' 备注 ' + r.remark;
            out.push({
                id: 'exp' + r.eid, kind: 'expense', project_id: pid, log_date: r.pay_date,
                content, table_content: tableParts.filter(Boolean).join(' '), remark: r.remark || '',
                source: 'expense', center_id: r.center_id,
                _p: 9, _k: (r.center_no || '') + '|' + String(r.eid).padStart(10, '0'),
            });
        }

        // 手动补记
        for (const r of DB.q(
            "SELECT t.*, c.center_no AS center_no FROM task_logs t LEFT JOIN centers c ON c.id=t.center_id " +
            "WHERE t.project_id=? AND t.deleted_at IS NULL AND t.source='manual' AND t.status='log' AND t.log_date BETWEEN ? AND ? ORDER BY t.log_date, t.id", [pid, wsS, weS])) {
            const item = D.rowToTaskLog(r);
            item.kind = 'log'; item.content = (r.center_no ? r.center_no + '中心 ' : '全项目 ') + (r.task_name || '') + (r.remark ? ' · ' + r.remark : '');
            item.center_no = r.center_no || '';
            item.id = r.id;
            item._p = 10; item._k = String(r.id).padStart(10, '0');
            out.push(item);
        }
        const archived = new Set(DB.q("SELECT id FROM centers WHERE project_id=? AND deleted_at IS NULL AND archived_at<>''", [pid]).map((r) => r.id));
        const filtered = out.filter((it) => !archived.has(it.center_id));
        filtered.sort((a, b) => String(a.log_date).localeCompare(String(b.log_date)) || (a._p - b._p) || String(a._k).localeCompare(String(b._k)));
        filtered.forEach((it) => { delete it._p; delete it._k; });
        return filtered;
    }

    API.get('/api/projects/:pid/task-logs', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const today = new Date();
        let ws = parseIsoDate(ctx.query.week_start || '');
        if (!ws) { ws = addDays(today, -((today.getDay() + 6) % 7)); }
        const we = addDays(ws, 6);
        return { ok: true, week_start: isoOf(ws), week_end: isoOf(we), items: taskLogItems(pid, ws, we) };
    });
    API.get('/api/home/task-logs', (ctx) => {
        const today = new Date();
        let ws = parseIsoDate(ctx.query.week_start || '');
        if (!ws) ws = addDays(today, -((today.getDay() + 6) % 7));
        const we = addDays(ws, 6);
        const projects = DB.q("SELECT * FROM projects WHERE deleted_at IS NULL AND archived_at='' ORDER BY sort_index ASC, id ASC");
        const items = [];
        const orderOf = {};
        projects.forEach((p, idx) => {
            orderOf[p.id] = idx;
            const letter = projectFallbackLetter(p);
            const typeTag = D.PROJECT_TYPE_PREFIX[p.project_type] || '';
            for (const it of taskLogItems(p.id, ws, we)) {
                it.project_id = p.id; it.project_letter = letter; it.project_name = p.short_name;
                it.type_tag = typeTag; it.scheme_code = p.scheme_code || '';
                items.push(it);
            }
        });
        items.sort((a, b) => String(a.log_date).localeCompare(String(b.log_date)) || (orderOf[a.project_id] - orderOf[b.project_id]));
        return {
            ok: true, week_start: isoOf(ws), week_end: isoOf(we),
            projects: projects.map((p) => ({
                id: p.id, letter: projectFallbackLetter(p), short_name: p.short_name,
                project_type: p.project_type, type_tag: D.PROJECT_TYPE_PREFIX[p.project_type] || '', scheme_code: p.scheme_code || '',
            })),
            items,
        };
    });

    // ---------------- 手动任务 CRUD ----------------
    function readManualFields(pid, body) {
        const taskType = String(body.task_type || '自定义任务').trim() || '自定义任务';
        const taskName = String(body.task_name || '').trim();
        if (!taskName) throw new API.Error(400, '请填写任务名称');
        if (taskName.length > 120) throw new API.Error(400, '任务名称最多 120 字');
        const remark = String(body.remark || '').trim();
        let centerId = null;
        if (body.center_id != null && String(body.center_id).trim() !== '') {
            const c = DB.q1('SELECT id FROM centers WHERE id=? AND project_id=? AND deleted_at IS NULL', [Number(body.center_id), pid]);
            if (!c) throw new API.Error(400, '所选中心不属于当前项目');
            centerId = c.id;
        }
        return { task_type: taskType, center_id: centerId, task_name: taskName, remark };
    }
    API.post('/api/projects/:pid/task-logs', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const logDate = U.parseISOStrict(ctx.body.log_date);
        if (!logDate) throw new API.Error(400, '日期无效');
        const state = String(ctx.body.state || 'log').trim();
        if (!['log', 'todo'].includes(state)) throw new API.Error(400, '状态无效');
        const f = readManualFields(pid, ctx.body);
        const r = DB.run('INSERT INTO task_logs (project_id, log_date, source, task_type, center_id, task_name, remark, status, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
            [pid, logDate, 'manual', f.task_type, f.center_id, f.task_name, f.remark, state, nowTs()]);
        return { ok: true, item: D.rowToTaskLog(DB.q1('SELECT * FROM task_logs WHERE id=?', [r.lastId])) };
    });
    API.put('/api/task-logs/:lid', (ctx) => {
        const row = DB.q1("SELECT * FROM task_logs WHERE id=? AND deleted_at IS NULL AND source='manual'", [ctx.params.lid]);
        if (!row) throw new API.Error(404, '任务不存在');
        const f = readManualFields(row.project_id, ctx.body);
        let logDate = row.log_date;
        if (ctx.body.log_date != null && ctx.body.log_date !== '') {
            logDate = U.parseISOStrict(ctx.body.log_date);
            if (!logDate) throw new API.Error(400, '日期无效');
        }
        let state = row.status || 'log';
        if (ctx.body.state != null && ctx.body.state !== '') {
            state = String(ctx.body.state).trim();
            if (!['log', 'todo'].includes(state)) throw new API.Error(400, '状态无效');
        }
        const prev = row.status || 'log';
        DB.run('UPDATE task_logs SET task_type=?, center_id=?, task_name=?, remark=?, log_date=?, status=? WHERE id=?',
            [f.task_type, f.center_id, f.task_name, f.remark, logDate, state, row.id]);
        syncTaskDone(row.id, prev);
        return { ok: true, updated: true, item: D.rowToTaskLog(DB.q1('SELECT * FROM task_logs WHERE id=?', [row.id])) };
    });
    API.del('/api/task-logs/:lid', (ctx) => {
        const row = DB.q1('SELECT id FROM task_logs WHERE id=? AND deleted_at IS NULL', [ctx.params.lid]);
        if (!row) throw new API.Error(404, '任务不存在');
        D.softDeleteOne('task_logs', row.id);
        DB.run("DELETE FROM todo_done WHERE kind='todo' AND biz_key=?", ['todo:' + row.id]);
        return { ok: true, deleted: true };
    });

    function syncTaskDone(tid, prevStatus) {
        const row = DB.q1("SELECT t.*, c.center_no FROM task_logs t LEFT JOIN centers c ON c.id=t.center_id WHERE t.id=? AND t.deleted_at IS NULL AND t.source='manual'", [tid]);
        const key = 'todo:' + tid;
        const today = U.todayISO();
        if (!row || (row.status || 'log') !== 'log' || row.log_date !== today) {
            DB.run("DELETE FROM todo_done WHERE kind='todo' AND biz_key=?", [key]);
            return;
        }
        const title = row.task_name || '自定义任务';
        const sub = [row.task_type || '自定义任务', row.log_date ? '完成 ' + row.log_date : ''].filter(Boolean).join(' · ');
        const hit = DB.q1("SELECT id FROM todo_done WHERE kind='todo' AND biz_key=? ORDER BY done_date DESC, id DESC LIMIT 1", [key]);
        if (hit) DB.run('UPDATE todo_done SET title=?, sub=? WHERE id=?', [title, sub, hit.id]);
        else if (prevStatus === 'todo') {
            const ts = nowTs();
            DB.run("INSERT INTO todo_done (done_date, done_at, kind, biz_key, result_key, title, sub) VALUES (?,?,?,?,?,?,?)", [today, ts, 'todo', key, '', title, sub]);
        }
    }

    // ---------------- 完成账本 ----------------
    function doneEntry(r) {
        const kind = r.kind;
        const key = r.biz_key;
        const timeText = String(r.done_at || '').slice(11, 16);
        let pid;
        try { pid = Number(String(key).split(':')[1]); } catch (e) { return null; }
        if (kind === 'followup') {
            const row = DB.q1(
                "SELECT v.id, v.subject_id, v.rule_id, v.status, v.actual_date, v.note, v.checklist_done, s.project_id, s.screening_no, s.random_no, s.name, s.center_id, s.baseline_date, s.enrollment_date, " +
                "r.name AS rule_name, r.checklist, r.base_days, r.entry_offset_days, r.exit_offset_days, c.center_no, c.center_name " +
                "FROM visit_records v JOIN subjects s ON s.id=v.subject_id JOIN visit_rules r ON r.id=v.rule_id LEFT JOIN centers c ON c.id=s.center_id " +
                "WHERE v.id=? AND v.deleted_at IS NULL AND s.deleted_at IS NULL AND r.deleted_at IS NULL", [pid]);
            if (!row) return null;
            const endpoints = DB.q(
                "SELECT e.id AS endpoint_id, e.name, er.id AS record_id, er.status, er.done_date, er.note FROM endpoints e " +
                "JOIN endpoint_records er ON er.endpoint_id=e.id AND er.deleted_at IS NULL WHERE e.rule_id=? AND e.deleted_at IS NULL AND er.subject_id=? ORDER BY e.id ASC",
                [row.rule_id, row.subject_id]).map((ep) => ({
                    endpoint_id: ep.endpoint_id, name: ep.name || '', record_id: ep.record_id,
                    status: ep.status || '待完成', done_date: ep.done_date || '', note: ep.note || '',
                }));
            const status = row.status || '未随访';
            const resolved = status !== '未随访' && !endpoints.some((ep) => ep.status === '待完成');
            if (!resolved) return null;
            const meta = projectMeta(row.project_id);
            let who = row.screening_no || '';
            if (row.random_no) who += '/' + row.random_no;
            const title = (who + ' ' + (row.name || '') + ' · ' + (row.rule_name || '')).trim();
            let sub = status + (row.actual_date ? ' · ' + row.actual_date : '');
            if (endpoints.some((ep) => ep.status === '未做终点随访')) sub += ' · 终点未做';
            const win = D.visitWindow(D.visitWindowAnchor(row), row);
            const item = {
                visit_record_id: row.id, subject_id: row.subject_id, project_id: row.project_id,
                center_id: row.center_id, center_no: row.center_no || '', center_name: row.center_name || '',
                screening_no: row.screening_no || '', random_no: row.random_no || '', name: row.name || '',
                rule_id: row.rule_id, rule_name: row.rule_name || '', status, actual_date: row.actual_date || '',
                note: row.note || '', checklist: U.jsonList(row.checklist), checklist_done: U.jsonList(row.checklist_done),
                endpoints, entry_date: win ? isoOf(win.entry) : '', exit_date: win ? isoOf(win.exit) : '',
                type_tag: meta.type_tag, project_name: meta.project_name, scheme_code: meta.scheme_code,
            };
            return Object.assign({ key, kind: 'followup', title: r.title || title, sub: r.sub || sub, time: timeText, done_date: r.done_date, project_id: row.project_id, center_id: row.center_id }, meta, { item });
        }
        if (kind === 'todo') {
            const row = DB.q1("SELECT t.*, c.center_no FROM task_logs t LEFT JOIN centers c ON c.id=t.center_id WHERE t.id=? AND t.deleted_at IS NULL AND t.source='manual'", [pid]);
            if (!row || (row.status || 'log') !== 'log' || row.log_date !== r.done_date) return null;
            const meta = projectMeta(row.project_id);
            const title = row.task_name || '自定义任务';
            const sub = [row.task_type || '自定义任务', row.log_date ? '完成 ' + row.log_date : ''].filter(Boolean).join(' · ');
            return Object.assign({ key, kind: 'todo', title: r.title || title, sub: r.sub || sub, time: timeText, done_date: r.done_date, project_id: row.project_id, center_id: row.center_id }, meta, { item: D.rowToTaskLog(row) });
        }
        if (kind === 'pay') {
            const rec = DB.q1(
                'SELECT e.*, c.center_no FROM expense_records e LEFT JOIN centers c ON c.id=e.center_id ' +
                'WHERE e.id=? AND e.deleted_at IS NULL', [pid]);
            if (!rec || !rec.plan_node_id) return null;
            const node = DB.q1('SELECT id, content, node_type FROM expense_plan_nodes WHERE id=? AND deleted_at IS NULL', [rec.plan_node_id]);
            const meta = projectMeta(rec.project_id);
            const title = '付款 · ' + (rec.content || '');
            const fmtG = window.CRA_EXPENSE ? window.CRA_EXPENSE.fmtG : (v) => String(Number(v) || 0);
            const sub = (rec.center_no || '') + '中心 · ¥' + fmtG(rec.amount || 0) + ' · ' + (rec.pay_date || '');
            const item = {
                record: {
                    id: rec.id, project_id: rec.project_id, center_id: rec.center_id,
                    category: rec.category || '', pay_date: rec.pay_date || '', content: rec.content || '',
                    amount: Number(rec.amount) || 0, oa_no: rec.oa_no || '', remark: rec.remark || '',
                    plan_node_id: rec.plan_node_id, created_at: rec.created_at || '',
                },
                node: node ? { id: node.id, content: node.content || '', node_type: node.node_type || '' } : null,
            };
            return Object.assign({ key, kind: 'pay', title: r.title || title, sub: r.sub || sub, time: timeText, done_date: r.done_date, project_id: rec.project_id, center_id: rec.center_id }, meta, { item });
        }
        return null;
    }
    function projectMeta(pid) {
        const row = DB.q1('SELECT * FROM projects WHERE id=?', [pid]);
        if (!row) return { project_letter: '', project_name: '', type_tag: '', scheme_code: '' };
        const p = D.rowToProject(row);
        return { project_letter: p.seq_letter, project_name: p.short_name, type_tag: p.type_tag, scheme_code: p.scheme_code || '' };
    }
    API.get('/api/todo-done', (ctx) => {
        const today = U.todayISO();
        const day = U.parseISOStrict(ctx.query.date) || today;
        const items = [];
        for (const r of DB.q("SELECT * FROM todo_done WHERE done_date=? AND kind IN ('followup','pay','todo') ORDER BY done_at DESC, id DESC", [day])) {
            const e = doneEntry(r);
            if (e) items.push(e);
        }
        return { ok: true, date: day, today, items };
    });
    API.post('/api/todo-done/import', (ctx) => {
        const day = U.parseISOStrict(ctx.body.date);
        const raw = ctx.body.items;
        if (!day || !Array.isArray(raw)) throw new API.Error(400, '导入数据不正确');
        let imported = 0;
        const kindMap = { followup: 'followup', pay: 'pay', todo: 'todo' };
        for (const item of raw.slice(0, 500)) {
            if (!item || typeof item !== 'object') continue;
            const kind = kindMap[String(item.kind || '')];
            const key = String(item.key || '').trim();
            if (!kind || !key || key.length > 64) continue;
            const title = String(item.title || '').trim().slice(0, 200);
            const sub = String(item.sub || '').trim().slice(0, 300);
            const t = String(item.time || '').trim();
            const doneAt = /^\d{2}:\d{2}$/.test(t) ? day + ' ' + t + ':00' : day + ' 00:00:00';
            const cur = DB.run('INSERT INTO todo_done (done_date, done_at, kind, biz_key, result_key, title, sub) VALUES (?,?,?,?,?,?,?) ON CONFLICT(done_date, kind, biz_key) DO NOTHING',
                [day, doneAt, kind, key, '', title, sub]);
            imported += cur.changes;
        }
        return { ok: true, imported };
    });

    // ---------------- 工作报表 ----------------
    const REPORT_TYPE_DEFS = [
        ['enroll', '入组', '例'], ['fail', '筛败', '例'], ['visit', '随访', '例次'],
        ['ae', 'AE记录', '条'], ['pd', 'PD上报', '次'], ['sae', 'SAE上报', '次'],
        ['supply', '药械', '项'], ['monitor', '监查', '次'], ['expense', '付款', '笔'],
        ['manual_flow', '流程与合规', '项'], ['manual_data', '数据与文件', '项'], ['manual_meeting', '会议与沟通', '项'],
        ['manual_training', '培训与学习', '项'], ['manual_supply', '物资与其他', '项'], ['manual_other', '其他', '项'],
    ];
    const REPORT_LABEL = {};
    const REPORT_UNIT = {};
    const REPORT_ORDER = {};
    REPORT_TYPE_DEFS.forEach(([k, label, unit], i) => { REPORT_LABEL[k] = label; REPORT_UNIT[k] = unit; REPORT_ORDER[k] = i; });
    const REPORT_GROUP = {
        enroll: 'sys', fail: 'sys', visit: 'sys', ae: 'sys', pd: 'sys', sae: 'sys', supply: 'sys', monitor: 'sys', expense: 'sys',
        manual_flow: 'man', manual_data: 'man', manual_meeting: 'man', manual_training: 'man', manual_supply: 'man', manual_other: 'man',
    };
    function reportHit(it) {
        if (it.kind === 'enroll') return ['enroll', null, 1, null];
        if (it.kind === 'fail') return ['fail', null, 1, null];
        if (it.kind === 'visit') return ['visit', 'regular', 1, it.subject_id];
        if (it.kind === 'endpoint') return ['visit', 'endpoint', 1, it.subject_id];
        if (it.kind === 'unscheduled') return ['visit', 'unscheduled', 1, it.subject_id];
        if (it.kind === 'expense') return ['expense', null, 1, null];
        if (it.source === 'manual') {
            const tt = String(it.task_type || '').trim() || '自定义任务';
            return [REPORT_MANUAL_GROUP[tt] || 'manual_other', tt, 1, null];
        }
        return null;
    }
    function newAcc() { return { total: 0, rows: {}, daily: {}, days: new Set() }; }
    function addAcc(acc, key, sub, n, day) {
        let row = acc.rows[key];
        if (!row) row = acc.rows[key] = { count: 0, subs: {} };
        row.count += n;
        if (sub != null) row.subs[sub] = (row.subs[sub] || 0) + n;
        acc.total += n;
        const d = acc.daily[day] || (acc.daily[day] = { sys: 0, man: 0 });
        d[REPORT_GROUP[key] || 'sys'] += n;
        acc.days.add(day);
    }
    function reportRows(rows) {
        const out = [];
        for (const key of Object.keys(rows)) {
            const row = rows[key];
            if (row.count <= 0) continue;
            const item = { key, label: REPORT_LABEL[key], unit: REPORT_UNIT[key], count: row.count, group: REPORT_GROUP[key] || 'sys' };
            if (key === 'visit') {
                const regular = row.subs.regular || 0, endpoint = row.subs.endpoint || 0, unscheduled = row.subs.unscheduled || 0;
                const children = [];
                if (regular + endpoint > 0) {
                    const pc = [];
                    if (regular) pc.push({ label: '常规随访', count: regular });
                    if (endpoint) pc.push({ label: '终点随访', count: endpoint });
                    children.push({ label: '计划随访', count: regular + endpoint, children: pc });
                }
                if (unscheduled) children.push({ label: '计划外访视', count: unscheduled });
                item.children = children;
            } else if (key.startsWith('manual_')) {
                item.children = Object.keys(row.subs).filter((s) => row.subs[s] > 0).map((s) => ({ label: s, count: row.subs[s] })).sort((a, b) => b.count - a.count);
            }
            out.push(item);
        }
        out.sort((a, b) => REPORT_ORDER[a.key] - REPORT_ORDER[b.key]);
        return out;
    }
    function reportContext(ctx) {
        const today = new Date();
        const todayIso = isoOf(today);
        let start = parseIsoDate(ctx.query.start) || new Date(today.getFullYear(), today.getMonth(), 1);
        let end = parseIsoDate(ctx.query.end) || today;
        if (isoOf(end) > todayIso) end = today;
        if (start > end) start = end;
        const pidFilter = ctx.query.project_id ? Number(ctx.query.project_id) : null;
        const projects = DB.q("SELECT * FROM projects WHERE deleted_at IS NULL AND archived_at='' ORDER BY sort_index ASC, id ASC");
        if (pidFilter != null && !projects.some((p) => p.id === pidFilter)) throw new API.Error(404, '项目不存在');
        return { start, end, pidFilter, projects };
    }
    API.get('/api/home/work-report', (ctx) => {
        const { start, end, pidFilter, projects } = reportContext(ctx);
        const gacc = newAcc();
        const outProjects = [];
        for (const p of projects) {
            const pacc = newAcc();
            for (const it of taskLogItems(p.id, start, end)) {
                const hit = reportHit(it);
                if (!hit) continue;
                addAcc(pacc, hit[0], hit[1], hit[2], it.log_date);
                if (pidFilter == null || p.id === pidFilter) addAcc(gacc, hit[0], hit[1], hit[2], it.log_date);
            }
            if (pacc.total > 0) {
                const letter = projectFallbackLetter(p);
                outProjects.push({
                    id: p.id, letter, short_name: p.short_name,
                    type_tag: D.PROJECT_TYPE_PREFIX[p.project_type] || '', scheme_code: p.scheme_code || '',
                    total: pacc.total, types: reportRows(pacc.rows),
                });
            }
        }
        outProjects.sort((a, b) => (b.total - a.total) || String(a.letter).localeCompare(String(b.letter)));
        const days = gacc.days.size;
        const total = gacc.total;
        return {
            ok: true, start: isoOf(start), end: isoOf(end), project_id: pidFilter,
            total, days, avg: days ? Math.round(total / days * 10) / 10 : 0,
            daily: Object.keys(gacc.daily).sort().reduce((o, k) => { o[k] = gacc.daily[k]; return o; }, {}),
            types: reportRows(gacc.rows), projects: outProjects,
        };
    });
    API.get('/api/home/work-report/items', (ctx) => {
        const reportKey = String(ctx.query.type || '').trim();
        if (!REPORT_LABEL[reportKey]) throw new API.Error(400, '报表类型不正确');
        const { start, end, pidFilter, projects } = reportContext(ctx);
        const items = [];
        for (const p of projects) {
            if (pidFilter != null && p.id !== pidFilter) continue;
            const letter = projectFallbackLetter(p);
            const projectLabel = (letter + ' ' + (p.short_name || '')).trim();
            for (const it of taskLogItems(p.id, start, end)) {
                const hit = reportHit(it);
                if (!hit || hit[0] !== reportKey) continue;
                let content;
                if (it.source === 'manual') {
                    const center = it.center_no ? it.center_no + '中心' : '全中心';
                    content = [center, it.task_name || '', it.remark || ''].filter(Boolean).join(' ');
                } else content = it.content || '';
                items.push({ id: String(it.id || ''), project_id: p.id, project_label: projectLabel, content, count: hit[2], log_date: it.log_date || '' });
            }
        }
        return { ok: true, items };
    });

    // ---------------- 工具：访视窗期计算（工具箱） ----------------
    API.post('/api/tools/visit-windows', (ctx) => {
        const b = ctx.body || {};
        const start = U.parseISOStrict(b.baseline_date || b.start_date || b.anchor);
        if (!start) throw new API.Error(400, '请选择基线日期');
        const rules = Array.isArray(b.rules) ? b.rules : [];
        const d0 = parseIsoDate(start);
        const out = [];
        rules.forEach((r, i) => {
            const base = Number(r.base_days);
            const entry = Math.max(0, Number(r.entry_offset_days) || 0);
            const exit = Math.max(0, Number(r.exit_offset_days) || 0);
            if (!Number.isFinite(base)) return;
            const target = addDays(d0, base);
            const win = { entry: addDays(target, -entry), exit: addDays(target, exit) };
            let actual = null;
            if (r.actual_date) {
                actual = D.visitWindowActualState(r.actual_date, { entry: win.entry, exit: win.exit });
            }
            out.push({
                index: i, name: String(r.name || ''), target: isoOf(target), entry: isoOf(win.entry), exit: isoOf(win.exit),
                entry_offset_days: entry, exit_offset_days: exit, actual,
            });
        });
        return { ok: true, baseline_date: start, items: out };
    });
})();
