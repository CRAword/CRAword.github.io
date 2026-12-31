/* 费用记录接口：中心费用记录（合同款 / 伦理审查 / 其他费用）+ 付款计划节点
   与桌面版 app.py 费用模块 API 同口径；关联付款节点的费用保存后写入完成账本（pay）。 */
(function () {
    const API = window.CRA_API;
    const DB = window.CRA_DB;
    const D = window.CRA_DOMAIN;
    const U = window.CRA_UTIL;
    const { nowTs, parseISO, todayISO } = U;

    const EXPENSE_CATEGORIES = ['合同款', '伦理审查', '其他费用'];

    function trim(v) { return String(v == null ? '' : v).trim(); }
    function strictInt(v, def) {
        if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
        if (typeof v === 'string' && /^\s*[+-]?\d+\s*$/.test(v)) return parseInt(v, 10);
        return def;
    }
    function parseAmount(v) {
        if (v == null || v === '') return 0;
        const n = Number(v);
        return Number.isFinite(n) ? n : 0;
    }
    function fmtG(v) {
        const n = Number(v) || 0;
        if (n === 0) return '0';
        return String(Number(n.toPrecision(6)));
    }
    function enrolledCount(cid) {
        return Number(DB.scalar("SELECT COUNT(*) AS c FROM subjects WHERE center_id=? AND status='入组' AND deleted_at IS NULL", [cid])) || 0;
    }
    function rowToExpenseRecord(row) {
        return {
            id: row.id, project_id: row.project_id, center_id: row.center_id,
            category: row.category || '', pay_date: row.pay_date || '',
            content: row.content || '', amount: Number(row.amount) || 0,
            oa_no: row.oa_no || '', remark: row.remark || '',
            plan_node_id: row.plan_node_id == null ? null : row.plan_node_id,
            created_at: row.created_at || '',
        };
    }
    function getExpenseOr404(eid, pid) {
        let sql = 'SELECT * FROM expense_records WHERE id=? AND deleted_at IS NULL';
        const params = [eid];
        if (pid != null) { sql += ' AND project_id=?'; params.push(pid); }
        const row = DB.q1(sql, params);
        if (!row) throw new API.Error(404, '费用记录不存在');
        return row;
    }
    function getPlanNodeOr404(nid, pid) {
        let sql = 'SELECT * FROM expense_plan_nodes WHERE id=? AND deleted_at IS NULL';
        const params = [nid];
        if (pid != null) { sql += ' AND project_id=?'; params.push(pid); }
        const row = DB.q1(sql, params);
        if (!row) throw new API.Error(404, '付款节点不存在');
        return row;
    }
    function planNodeStatus(node, enrolled) {
        const linked = !!DB.q1('SELECT id FROM expense_records WHERE plan_node_id=? AND deleted_at IS NULL LIMIT 1', [node.id]);
        let triggerCount = null;
        let status;
        if (node.node_type === 'enrollment') {
            const planned = node.planned == null ? 0 : Number(node.planned);
            if (planned) triggerCount = Math.ceil(planned * (Number(node.ratio) || 0) / 100);
            if (linked) status = '已完成';
            else if (triggerCount !== null && enrolled >= triggerCount) status = '待付款';
            else status = '未达到';
        } else {
            if (linked) status = '已完成';
            else {
                const rd = parseISO(node.reminder_date || '');
                if (!rd) status = '未到提醒时间';
                else {
                    const triggerDate = U.fmtDate(U.addDays(rd, -(Number(node.advance_days) || 0)));
                    status = todayISO() >= triggerDate ? '待付款' : '未到提醒时间';
                }
            }
        }
        return { status, trigger_count: triggerCount };
    }
    function rowToPlanNode(row, enrolled) {
        const d = {
            id: row.id, project_id: row.project_id, center_id: row.center_id,
            node_type: row.node_type || '', content: row.content || '',
            ratio: row.ratio == null ? null : row.ratio,
            reminder_date: row.reminder_date || '',
            advance_days: Number(row.advance_days) || 0,
            created_at: row.created_at || '',
        };
        d.planned = row.planned == null ? null : row.planned;
        if (enrolled == null) enrolled = enrolledCount(row.center_id);
        d.enrolled = enrolled;
        const st = planNodeStatus(row, enrolled);
        d.status = st.status;
        d.trigger_count = st.trigger_count;
        return d;
    }

    function expenseDoneEntry(eid) {
        const rec = DB.q1(
            'SELECT e.*, c.center_no FROM expense_records e LEFT JOIN centers c ON c.id=e.center_id ' +
            'WHERE e.id=? AND e.deleted_at IS NULL', [eid]);
        if (!rec || !rec.plan_node_id) return null;
        const node = DB.q1('SELECT id, content, node_type FROM expense_plan_nodes WHERE id=? AND deleted_at IS NULL', [rec.plan_node_id]);
        return {
            title: '付款 · ' + (rec.content || ''),
            sub: (rec.center_no || '') + '中心 · ¥' + fmtG(rec.amount || 0) + ' · ' + (rec.pay_date || ''),
            nodeId: rec.plan_node_id,
            node: node ? { id: node.id, content: node.content || '', node_type: node.node_type || '' } : null,
        };
    }
    function expenseSyncDone(eid, hadNode) {
        const key = 'pay:' + eid;
        const entry = expenseDoneEntry(eid);
        if (!entry) {
            DB.run("DELETE FROM todo_done WHERE kind='pay' AND biz_key=?", [key]);
            return;
        }
        const hit = DB.q1("SELECT id FROM todo_done WHERE kind='pay' AND biz_key=? ORDER BY done_date DESC, id DESC LIMIT 1", [key]);
        if (hadNode) {
            if (hit) DB.run('UPDATE todo_done SET title=?, sub=?, result_key=? WHERE id=?', [entry.title, entry.sub, String(entry.nodeId), hit.id]);
            return;
        }
        if (hit) DB.run('UPDATE todo_done SET title=?, sub=?, result_key=? WHERE id=?', [entry.title, entry.sub, String(entry.nodeId), hit.id]);
        else {
            const ts = nowTs();
            DB.run('INSERT INTO todo_done (done_date, done_at, kind, biz_key, result_key, title, sub) VALUES (?,?,?,?,?,?,?)',
                [ts.slice(0, 10), ts, 'pay', key, String(entry.nodeId), entry.title, entry.sub]);
        }
    }

    // ---------------- 费用记录 ----------------
    API.get('/api/projects/:pid/expenses', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const cid = ctx.query.center_id ? Number(ctx.query.center_id) : 0;
        if (!cid) throw new API.Error(400, '缺少 center_id');
        D.getCenter(cid, pid);
        const rows = DB.q(
            "SELECT * FROM expense_records WHERE project_id=? AND center_id=? AND deleted_at IS NULL " +
            "ORDER BY CASE WHEN pay_date='' THEN 1 ELSE 0 END, pay_date ASC, id ASC", [pid, cid]);
        const nodeIds = rows.filter((r) => r.plan_node_id).map((r) => r.plan_node_id);
        const nodeMap = {};
        if (nodeIds.length) {
            DB.q('SELECT id, content, node_type FROM expense_plan_nodes WHERE id IN (' + nodeIds.map(() => '?').join(',') + ')', nodeIds)
                .forEach((n) => { nodeMap[n.id] = n; });
        }
        const out = rows.map((r) => {
            const d = rowToExpenseRecord(r);
            if (r.plan_node_id && nodeMap[r.plan_node_id]) {
                d.plan_node_content = nodeMap[r.plan_node_id].content;
                d.plan_node_type = nodeMap[r.plan_node_id].node_type;
            }
            return d;
        });
        return { ok: true, records: out };
    });
    API.post('/api/projects/:pid/expenses', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const data = ctx.body || {};
        const cid = data.center_id;
        if (!cid) throw new API.Error(400, '缺少中心');
        D.getCenter(cid, pid);
        const category = trim(data.category);
        if (!EXPENSE_CATEGORIES.includes(category)) throw new API.Error(400, '费用类别无效');
        const payDate = trim(data.pay_date);
        const content = trim(data.content);
        if (!content) throw new API.Error(400, '付款内容不能为空');
        const amount = parseAmount(data.amount);
        const oaNo = trim(data.oa_no);
        const remark = trim(data.remark);
        let planNodeId = data.plan_node_id || null;
        if (planNodeId) {
            if (category !== '合同款') throw new API.Error(400, '仅合同款可关联付款节点');
            const node = getPlanNodeOr404(planNodeId, pid);
            if (Number(node.center_id) !== Number(cid)) throw new API.Error(400, '付款节点不属于该中心');
            if (DB.q1('SELECT id FROM expense_records WHERE plan_node_id=? AND deleted_at IS NULL', [planNodeId])) {
                throw new API.Error(400, '该付款节点已有关联的费用记录');
            }
        } else planNodeId = null;
        const cur = DB.run(
            'INSERT INTO expense_records (project_id, center_id, category, pay_date, content, amount, oa_no, remark, plan_node_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
            [pid, cid, category, payDate, content, amount, oaNo, remark, planNodeId, nowTs()]);
        expenseSyncDone(cur.lastId, false);
        return { ok: true, record: rowToExpenseRecord(DB.q1('SELECT * FROM expense_records WHERE id=?', [cur.lastId])) };
    });
    API.put('/api/expenses/:eid', (ctx) => {
        const rec = getExpenseOr404(ctx.params.eid);
        const data = ctx.body || {};
        const category = trim(data.category);
        if (!EXPENSE_CATEGORIES.includes(category)) throw new API.Error(400, '费用类别无效');
        const payDate = trim(data.pay_date);
        const content = trim(data.content);
        if (!content) throw new API.Error(400, '付款内容不能为空');
        const amount = parseAmount(data.amount);
        const oaNo = trim(data.oa_no);
        const remark = trim(data.remark);
        let planNodeId = data.plan_node_id || null;
        if (planNodeId) {
            if (category !== '合同款') throw new API.Error(400, '仅合同款可关联付款节点');
            const node = getPlanNodeOr404(planNodeId, rec.project_id);
            if (Number(node.center_id) !== Number(rec.center_id)) throw new API.Error(400, '付款节点不属于该中心');
            if (DB.q1('SELECT id FROM expense_records WHERE plan_node_id=? AND id!=? AND deleted_at IS NULL', [planNodeId, rec.id])) {
                throw new API.Error(400, '该付款节点已有关联的费用记录');
            }
        } else planNodeId = null;
        const hadNode = !!rec.plan_node_id;
        DB.run(
            'UPDATE expense_records SET category=?, pay_date=?, content=?, amount=?, oa_no=?, remark=?, plan_node_id=? WHERE id=?',
            [category, payDate, content, amount, oaNo, remark, planNodeId, rec.id]);
        expenseSyncDone(rec.id, hadNode);
        return { ok: true, record: rowToExpenseRecord(DB.q1('SELECT * FROM expense_records WHERE id=?', [rec.id])) };
    });
    API.del('/api/expenses/:eid', (ctx) => {
        const rec = getExpenseOr404(ctx.params.eid);
        D.softDeleteOne('expense_records', rec.id);
        DB.run("DELETE FROM todo_done WHERE kind='pay' AND biz_key=?", ['pay:' + rec.id]);
        return { ok: true, deleted: true };
    });

    // ---------------- 付款计划节点 ----------------
    API.get('/api/projects/:pid/expenses/plan', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const cid = ctx.query.center_id ? Number(ctx.query.center_id) : 0;
        if (!cid) throw new API.Error(400, '缺少 center_id');
        const center = D.getCenter(cid, pid);
        const rows = DB.q(
            'SELECT n.*, c.planned FROM expense_plan_nodes n JOIN centers c ON n.center_id=c.id ' +
            'WHERE n.project_id=? AND n.center_id=? AND n.deleted_at IS NULL ORDER BY n.node_type, n.ratio ASC, n.id ASC', [pid, cid]);
        const enrolled = enrolledCount(cid);
        const out = rows.map((r) => rowToPlanNode(r, enrolled));
        return {
            ok: true, nodes: out, enrolled, planned: center.planned == null ? null : center.planned,
            pending_nodes: out.filter((n) => n.status === '待付款').map((n) => ({ id: n.id, content: n.content, node_type: n.node_type })),
        };
    });
    API.post('/api/projects/:pid/expenses/plan', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const data = ctx.body || {};
        const cid = data.center_id;
        if (!cid) throw new API.Error(400, '缺少中心');
        D.getCenter(cid, pid);
        const nodeType = trim(data.node_type);
        if (nodeType !== 'enrollment' && nodeType !== 'custom') throw new API.Error(400, '节点类型无效');
        const content = trim(data.content);
        if (!content) throw new API.Error(400, '付款内容不能为空');
        let ratio = null, reminderDate = '', advanceDays = 0;
        if (nodeType === 'enrollment') {
            ratio = strictInt(data.ratio, NaN);
            if (!Number.isFinite(ratio) || ratio < 1 || ratio > 100) throw new API.Error(400, '入组比例需为 1~100 的整数');
        } else {
            reminderDate = trim(data.reminder_date);
            if (!reminderDate) throw new API.Error(400, '提醒日期不能为空');
            advanceDays = strictInt(data.advance_days == null || data.advance_days === '' ? 0 : data.advance_days, 0);
            if (advanceDays < 0 || advanceDays > 365) throw new API.Error(400, '提前提醒天数需为 0~365');
        }
        const cur = DB.run(
            'INSERT INTO expense_plan_nodes (project_id, center_id, node_type, content, ratio, reminder_date, advance_days, created_at) VALUES (?,?,?,?,?,?,?,?)',
            [pid, cid, nodeType, content, ratio, reminderDate, advanceDays, nowTs()]);
        const row = DB.q1('SELECT n.*, c.planned FROM expense_plan_nodes n JOIN centers c ON n.center_id=c.id WHERE n.id=?', [cur.lastId]);
        return { ok: true, node: rowToPlanNode(row, enrolledCount(cid)) };
    });
    API.put('/api/expenses/plan/:nid', (ctx) => {
        const node = getPlanNodeOr404(ctx.params.nid);
        const data = ctx.body || {};
        const content = trim(data.content);
        if (!content) throw new API.Error(400, '付款内容不能为空');
        let ratio = node.ratio, reminderDate = node.reminder_date || '', advanceDays = Number(node.advance_days) || 0;
        const nt = data.node_type || node.node_type;
        if (nt === 'enrollment') {
            ratio = strictInt(data.ratio, NaN);
            if (!Number.isFinite(ratio) || ratio < 1 || ratio > 100) throw new API.Error(400, '入组比例需为 1~100 的整数');
        } else {
            reminderDate = trim(data.reminder_date);
            if (!reminderDate) throw new API.Error(400, '提醒日期不能为空');
            advanceDays = strictInt(data.advance_days == null || data.advance_days === '' ? 0 : data.advance_days, 0);
            if (advanceDays < 0 || advanceDays > 365) throw new API.Error(400, '提前提醒天数需为 0~365');
        }
        DB.run('UPDATE expense_plan_nodes SET content=?, ratio=?, reminder_date=?, advance_days=? WHERE id=?',
            [content, ratio, reminderDate, advanceDays, node.id]);
        const row = DB.q1('SELECT n.*, c.planned FROM expense_plan_nodes n JOIN centers c ON n.center_id=c.id WHERE n.id=?', [node.id]);
        return { ok: true, node: rowToPlanNode(row, enrolledCount(node.center_id)) };
    });
    API.del('/api/expenses/plan/:nid', (ctx) => {
        const node = getPlanNodeOr404(ctx.params.nid);
        DB.run('UPDATE expense_records SET plan_node_id=NULL WHERE plan_node_id=? AND deleted_at IS NULL', [node.id]);
        D.softDeleteOne('expense_plan_nodes', node.id);
        return { ok: true, deleted: true };
    });

    window.CRA_EXPENSE = { planNodeStatus, enrolledCount, fmtG };
})();
