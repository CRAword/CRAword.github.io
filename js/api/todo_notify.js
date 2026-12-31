/* 待办通知：按桌面版 collect_notify_items 的提醒规则，汇总单个中心当前应提醒事项，
   供首页「待办通知」生成可复制 / 可截图的文字内容（不发邮件）。 */
(function () {
    const API = window.CRA_API;
    const DB = window.CRA_DB;
    const D = window.CRA_DOMAIN;
    const U = window.CRA_UTIL;
    const { parseISO, fmtDate, addDays } = U;

    const RULE_META = {
        visit: { category: '待随访', on: 'visit_on', order: 0 },
        ethics: { category: '年审', on: 'ethics_on', order: 1 },
        ae: { category: 'AE未记录', on: 'ae_on', order: 2 },
        custom: { category: '自定义追踪', on: 'custom_on', order: 3 },
        gcp: { category: 'GCP到期提醒', on: 'gcp_on', order: 4 },
        equipment: { category: '仪器设备到期提醒', on: 'equipment_on', order: 5 },
        device: { category: '器械/药物有效期到期提醒', on: 'device_on', order: 6 },
        manual: { category: '自设待办', on: 'manual_on', order: 7 },
        monitoring: { category: '监查计划', on: 'monitoring_on', order: 8 },
        monitor_todo: { category: '监查待办', on: 'monitor_todo_on', order: 9 },
        payment: { category: '付款计划', on: 'payment_on', order: 10 },
    };
    const NOTIFY_LEAD_DEFAULTS = { ethics: 60, gcp: 60, equipment: 60, custom: 30, device: 60 };

    function todayDate() {
        const now = new Date();
        return new Date(now.getFullYear(), now.getMonth(), now.getDate());
    }
    function isoDate(s) { return parseISO(String(s || '').trim()); }
    function padNo(v, n) { return String(v == null ? '' : v).padStart(n || 6, '0'); }
    function dayDiff(a, b) {
        const ua = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
        const ub = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
        return Math.round((ua - ub) / 86400000);
    }
    function ensureNotifyRow(pid) {
        let row = DB.q1('SELECT * FROM notify_settings WHERE project_id=?', [pid]);
        if (!row) {
            DB.run('INSERT INTO notify_settings(project_id) VALUES (?)', [pid]);
            row = DB.q1('SELECT * FROM notify_settings WHERE project_id=?', [pid]);
        }
        return row;
    }
    function notifyLead(cfg, key, rowVal) {
        if (rowVal != null && rowVal !== '') return Number(rowVal);
        if (cfg && cfg[key + '_lead'] != null) return Number(cfg[key + '_lead']);
        return NOTIFY_LEAD_DEFAULTS[key] || 60;
    }
    function notifyStatus(due, today) {
        const dd = dayDiff(due, today);
        if (dd > 0) return ['剩 ' + dd + ' 天', dd <= 7 ? 'warn' : ''];
        if (dd === 0) return ['今日到期', 'warn'];
        return ['超期 ' + (-dd) + ' 天', 'danger'];
    }
    function notifySpan(a, b) {
        if (a.getFullYear() === b.getFullYear()) {
            const p = (d) => String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
            return p(a) + ' ~ ' + p(b);
        }
        return fmtDate(a) + ' ~ ' + fmtDate(b);
    }
    function subjectLabel(s) {
        let ident = s.screening_no || '';
        if (s.random_no) ident = ident ? (ident + '/' + s.random_no) : s.random_no;
        return [ident, s.name || ''].filter(Boolean).join(' ');
    }
    function centerTitle(center) {
        const no = String(center.center_no || '').trim();
        return no ? (no + '中心') : (center.center_name || '中心');
    }
    function buildText(project, center, todayIso, categories, total) {
        const lines = [];
        lines.push('【' + centerTitle(center) + ' · 待办通知】');
        const proj = [project.short_name || '', project.scheme_code ? ('（' + project.scheme_code + '）') : ''].filter(Boolean).join('');
        if (proj) lines.push('项目：' + proj);
        lines.push('中心：' + [centerTitle(center), center.center_name || ''].filter(Boolean).join(' · '));
        lines.push('日期：' + todayIso + '　共 ' + total + ' 项');
        const normalCats = categories.filter(function (c) { return c.kind !== 'inventory'; });
        const invCat = categories.find(function (c) { return c.kind === 'inventory'; });
        if (!total && !invCat) {
            lines.push('');
            lines.push('本中心当前没有需要提醒的待办事项。');
            return lines.join('\n');
        }
        if (!total && invCat) {
            lines.push('');
            lines.push('本中心当前没有需要提醒的待办事项。');
        }
        for (const cat of normalCats) {
            lines.push('');
            lines.push('【' + cat.name + '】' + cat.items.length + ' 项');
            cat.items.forEach((it, i) => {
                const meta = [it.date_text, it.status_text].filter(Boolean).join('｜');
                lines.push((i + 1) + '. ' + it.title + (meta ? ('（' + meta + '）') : ''));
            });
        }
        if (invCat) {
            lines.push('');
            lines.push('【库存记录】截止 ' + todayIso + ' 的剩余库存');
            if (!invCat.items.length) {
                lines.push('暂无剩余库存');
            } else {
                invCat.items.forEach((it, i) => {
                    lines.push((i + 1) + '. ' + it.title + (it.meta ? ('（' + it.meta + '）') : ''));
                });
            }
        }
        lines.push('');
        lines.push('—— 来自 CRA 工作台');
        return lines.join('\n');
    }

    API.get('/api/centers/:cid/todo-notify', (ctx) => {
        const cid = Number(ctx.params.cid);
        const center = DB.q1('SELECT * FROM centers WHERE id=? AND deleted_at IS NULL', [cid]);
        if (!center) throw new API.Error(404, '中心不存在');
        if (center.archived_at) throw new API.Error(409, '该中心已归档，无法生成待办通知');
        const pid = center.project_id;
        const project = DB.q1('SELECT * FROM projects WHERE id=? AND deleted_at IS NULL', [pid]);
        if (!project) throw new API.Error(404, '项目不存在');
        const today = todayDate();
        const todayIso = fmtDate(today);
        const cfg = ensureNotifyRow(pid);
        const items = [];

        function add(ruleKey, title, dateText, statusText, tone, sortKey, subjectId) {
            const meta = RULE_META[ruleKey];
            if (!meta) return;
            const on = Number(cfg[meta.on] == null ? 1 : cfg[meta.on]) !== 0;
            if (!on) return;
            items.push({
                rule_key: ruleKey,
                category: meta.category,
                cat_order: meta.order,
                rule_order: meta.order,
                title: String(title || '').trim(),
                date_text: String(dateText || ''),
                status_text: String(statusText || ''),
                tone: tone || '',
                sort_key: String(sortKey || ''),
                subject_id: subjectId == null ? null : subjectId,
            });
        }

        /* 1. 待随访：入窗后每日提醒；随访已做但终点未完成仍提醒 */
        const subjectRows = DB.q(
            "SELECT * FROM subjects WHERE project_id=? AND center_id=? AND status='入组' AND deleted_at IS NULL AND enrollment_date<>''",
            [pid, cid]);
        if (subjectRows.length) {
            const lcs = D.subjectLifecycles(subjectRows, pid);
            const subjects = subjectRows.filter((s) => lcs[s.id] && lcs[s.id].state === 'active');
            if (subjects.length) {
                const subjById = {};
                subjects.forEach((s) => { subjById[s.id] = s; });
                const ruleById = {};
                DB.q('SELECT id, name, sequence, base_days, entry_offset_days, exit_offset_days FROM visit_rules WHERE project_id=? AND deleted_at IS NULL', [pid])
                    .forEach((r) => { ruleById[r.id] = r; });
                const epByRule = {};
                DB.q('SELECT id, rule_id FROM endpoints WHERE project_id=? AND deleted_at IS NULL', [pid])
                    .forEach((ep) => { (epByRule[ep.rule_id] = epByRule[ep.rule_id] || []).push(ep.id); });
                const sids = subjects.map((s) => s.id);
                const marks = sids.map(() => '?').join(',');
                const epOpen = new Set();
                DB.q('SELECT subject_id, endpoint_id, status FROM endpoint_records WHERE deleted_at IS NULL AND subject_id IN (' + marks + ')', sids)
                    .forEach((er) => {
                        if ((er.status || '待完成') === '待完成') epOpen.add(er.subject_id + ':' + er.endpoint_id);
                    });
                const vrecs = DB.q('SELECT id, subject_id, rule_id, status, actual_date FROM visit_records WHERE deleted_at IS NULL AND subject_id IN (' + marks + ')', sids);
                for (const v of vrecs) {
                    const s = subjById[v.subject_id];
                    const r = ruleById[v.rule_id];
                    if (!s || !r) continue;
                    const win = D.visitWindow(D.visitWindowAnchor(s), r);
                    if (!win || today < win.entry) continue;
                    const vStatus = v.status || '未随访';
                    const epPending = (epByRule[r.id] || []).some((eid) => epOpen.has(s.id + ':' + eid));
                    if (vStatus !== '未随访' && !epPending) continue;
                    const label = subjectLabel(s);
                    const rn = r.name || ('第' + (r.sequence || '') + '次随访');
                    const title = label ? (label + ' · ' + rn) : rn;
                    const sortKey = fmtDate(win.exit) + ':' + padNo(s.id, 6) + ':' + padNo(r.id, 3);
                    if (vStatus === '未随访') {
                        const state = D.visitWindowTodayState(win, today);
                        add('visit', title, notifySpan(win.entry, win.exit), state.label,
                            state.overdue ? 'danger' : (state.near_exit ? 'warn' : ''), sortKey, s.id);
                    } else {
                        add('visit', title + ' · 终点待完成', '随访 ' + (v.actual_date || '已完成'), '终点待完成', 'warn', sortKey, s.id);
                    }
                }
            }
        }

        /* 2. 年审 */
        for (const r of DB.q("SELECT * FROM ethics_reviews WHERE project_id=? AND center_id=? AND deleted_at IS NULL AND due_date<>''", [pid, cid])) {
            const due = isoDate(r.due_date);
            const lead = notifyLead(cfg, 'ethics', r.reminder_days);
            if (!due || today < addDays(due, -lead)) continue;
            const label = r.review_year || r.approval_no || '';
            const st = notifyStatus(due, today);
            add('ethics', label ? (label + '年度伦理年审') : '伦理年审', fmtDate(due), st[0], st[1], fmtDate(due));
        }

        /* 3. AE 未记录：每个事件链只取最新版本 */
        for (const r of DB.q(
            "SELECT a.*, s.screening_no, s.random_no, s.name FROM ae_records a " +
            "JOIN subjects s ON s.id=a.subject_id AND s.deleted_at IS NULL " +
            "WHERE a.project_id=? AND a.center_id=? AND a.deleted_at IS NULL AND a.is_recorded<>'是' " +
            "AND a.version=(SELECT MAX(a2.version) FROM ae_records a2 WHERE a2.deleted_at IS NULL " +
            "  AND COALESCE(a2.group_id, a2.id)=COALESCE(a.group_id, a.id)) " +
            "ORDER BY a.occur_date, s.screening_no, a.id", [pid, cid])) {
            const label = subjectLabel(r);
            const title = [label, r.ae_name || 'AE'].filter(Boolean).join(' · ');
            const gid = r.group_id || r.id;
            add('ae', title, r.occur_date || '', '未记录', 'warn',
                (r.occur_date || '9999-12-31') + ':' + padNo(gid, 6), r.subject_id);
        }

        /* 4. GCP 到期 */
        for (const r of DB.q(
            "SELECT i.* FROM investigators i JOIN centers c ON c.id=i.center_id " +
            "WHERE c.project_id=? AND c.id=? AND c.deleted_at IS NULL AND i.deleted_at IS NULL AND i.gcp_expiry<>''", [pid, cid])) {
            const due = isoDate(r.gcp_expiry);
            const lead = notifyLead(cfg, 'gcp', r.reminder_days);
            if (!due || today < addDays(due, -lead)) continue;
            const st = notifyStatus(due, today);
            add('gcp', 'GCP 有效期 · ' + (r.name || '研究成员'), fmtDate(due), st[0], st[1], fmtDate(due));
        }

        /* 5. 仪器设备到期 */
        for (const r of DB.q("SELECT * FROM equipment WHERE project_id=? AND center_id=? AND deleted_at IS NULL AND due_date<>''", [pid, cid])) {
            const due = isoDate(r.due_date);
            const lead = notifyLead(cfg, 'equipment', r.reminder_days);
            if (!due || today < addDays(due, -lead)) continue;
            const label = [r.device_name, r.device_no].filter(Boolean).join(' / ') || '仪器设备';
            const st = notifyStatus(due, today);
            add('equipment', '仪器设备 · ' + label, fmtDate(due), st[0], st[1], fmtDate(due));
        }

        /* 6. 自定义追踪 */
        for (const r of DB.q("SELECT * FROM custom_trackers WHERE project_id=? AND center_id=? AND deleted_at IS NULL AND due_date<>''", [pid, cid])) {
            const due = isoDate(r.due_date);
            const lead = notifyLead(cfg, 'custom', r.reminder_days);
            if (!due || today < addDays(due, -lead)) continue;
            const st = notifyStatus(due, today);
            add('custom', '自定义追踪 · ' + (r.title || ''), fmtDate(due), st[0], st[1], fmtDate(due));
        }

        /* 7. 器械 / 药物有效期（仅剩余库存 > 0），流水级提醒天数 */
        if (window.CRA_SUPPLY) {
            for (const r of window.CRA_SUPPLY.inventoryExpiryItems(pid, cid)) {
                if (r.center_id !== cid) continue;
                const due = isoDate(r.due_date);
                if (!due || today < addDays(due, -(Number(r.reminder_days) || 0))) continue;
                const kind = r.source === 'device' ? '器械' : '药物';
                const st = notifyStatus(due, today);
                add('device', kind + ' · ' + r.title + '（' + r.remaining_text + '）', fmtDate(due), st[0], st[1],
                    fmtDate(due) + ':' + padNo(r.record_id, 6));
            }
        }

        /* 8. 自设待办 */
        for (const r of DB.q(
            "SELECT * FROM task_logs WHERE project_id=? AND center_id=? AND deleted_at IS NULL " +
            "AND source='manual' AND status='todo' AND log_date<>''", [pid, cid])) {
            const due = isoDate(r.log_date);
            if (!due || today < due) continue;
            const d = dayDiff(today, due);
            add('manual', r.task_name || '自设待办', fmtDate(due),
                d === 0 ? '今日到期' : ('超期 ' + d + ' 天'), d === 0 ? 'warn' : 'danger',
                fmtDate(due) + ':' + padNo(r.id, 6));
        }

        /* 9. 监查待办：本次监查里有未完成的监查详情 */
        for (const l of DB.q(
            'SELECT * FROM monitoring_logs WHERE project_id=? AND center_id=? AND deleted_at IS NULL ' +
            'ORDER BY monitor_date DESC, id DESC', [pid, cid])) {
            const rows = DB.q("SELECT * FROM monitoring_log_items WHERE log_id=? AND TRIM(todo_text)<>'' ORDER BY seq ASC, id ASC", [l.id]);
            if (!rows.length) continue;
            const open = rows.filter((x) => (x.status === '已完成' ? '已完成' : '未完成') !== '已完成');
            if (!open.length) continue;
            const base = l.report_date || l.end_date || l.monitor_date;
            const bd = isoDate(base);
            const followDays = bd ? Math.max(0, dayDiff(today, bd)) : 0;
            const title = [l.monitor_type || '监查', l.monitor_date || ''].filter(Boolean).join(' ');
            add('monitor_todo', title, l.monitor_date || '',
                '未完成 ' + open.length + '/' + rows.length + ' 项 · 待跟进 ' + followDays + ' 天', 'warn',
                todayIso + ':' + padNo(l.id, 6));
        }

        /* 10. 监查计划：下次监查日已到 / 超期 */
        if (window.CRA_MONITORING) {
            const plans = window.CRA_MONITORING.computePlans(pid, cid) || [];
            const mine = plans.find((x) => x.id === cid);
            if (mine && mine.plan && mine.plan.next_date) {
                const nd = isoDate(mine.plan.next_date);
                if (nd && nd <= today) {
                    const d = dayDiff(today, nd);
                    add('monitoring', '监查计划', mine.plan.next_date,
                        d === 0 ? '今日监查' : ('超期 ' + d + ' 天'), d === 0 ? 'warn' : 'danger',
                        mine.plan.next_date + ':' + padNo(center.center_no, 6));
                }
            }
        }

        /* 11. 付款计划：待付款节点 */
        const expApi = window.CRA_EXPENSE;
        if (expApi) {
            for (const n of DB.q(
                'SELECT n.* FROM expense_plan_nodes n JOIN centers c ON n.center_id=c.id ' +
                'WHERE n.project_id=? AND n.center_id=? AND n.deleted_at IS NULL AND c.deleted_at IS NULL', [pid, cid])) {
                const enrolled = D.enrolledCount(cid);
                const st = expApi.planNodeStatus(n, enrolled);
                if (st.status !== '待付款') continue;
                let dateText = '';
                let text = '';
                let tone = '';
                if (n.node_type === 'custom') {
                    const rd = isoDate(n.reminder_date);
                    if (!rd) {
                        text = '待付款'; tone = 'warn';
                    } else {
                        const d = dayDiff(rd, today);
                        dateText = fmtDate(rd);
                        if (d > 0) { text = '剩 ' + d + ' 天'; tone = d <= 7 ? 'warn' : ''; }
                        else if (d === 0) { text = '今日到期'; tone = 'warn'; }
                        else { text = '已逾期 ' + (-d) + ' 天'; tone = 'danger'; }
                    }
                } else {
                    text = '已达 ' + (st.trigger_count || 0) + ' 例，待付款';
                }
                add('payment', n.content || '付款计划', dateText, text, tone,
                    (dateText || todayIso) + ':' + padNo(n.id, 6));
            }
        }

        /* 汇总排序与分类 */
        items.sort((a, b) => (a.cat_order - b.cat_order) || (a.rule_order - b.rule_order) ||
            String(a.sort_key).localeCompare(String(b.sort_key)));
        const catOrder = [];
        const catMap = {};
        for (const it of items) {
            if (!catMap[it.category]) {
                catMap[it.category] = { name: it.category, items: [] };
                catOrder.push(it.category);
            }
            catMap[it.category].items.push({
                title: it.title,
                date_text: it.date_text,
                status_text: it.status_text,
                tone: it.tone,
            });
        }
        const categories = catOrder.map((name) => catMap[name]);
        const total = items.length;

        /* 库存记录：随通知附本中心剩余库存（受项目提醒设置 inventory_on 控制） */
        const inventoryOn = Number(cfg.inventory_on == null ? 1 : cfg.inventory_on) !== 0;
        if (inventoryOn) {
            let invItems = [];
            if (window.CRA_SUPPLY && window.CRA_SUPPLY.inventorySnapshot) {
                const snapGroups = window.CRA_SUPPLY.inventorySnapshot(pid, cid) || [];
                for (const g of snapGroups) {
                    if (g.kind === '器械') {
                        const specs = (g.rows || []).map((r) => r.spec + ' ' + r.remain).join(' / ');
                        invItems.push({
                            title: '器械 · ' + g.name,
                            meta: '合计 ' + g.total + ' 件' + (specs ? ('：' + specs) : ''),
                        });
                    } else {
                        const label = [g.name, g.spec].filter(Boolean).join(' / ');
                        invItems.push({ title: '药物 · ' + label, meta: g.remain || '' });
                    }
                }
            }
            categories.push({
                name: '库存记录',
                kind: 'inventory',
                note: '截止 ' + todayIso + ' 的剩余库存',
                items: invItems,
            });
        }
        const centerOut = {
            id: center.id,
            center_no: center.center_no || '',
            center_name: center.center_name || '',
        };
        const projectOut = {
            id: project.id,
            short_name: project.short_name || '',
            scheme_code: project.scheme_code || '',
            project_type: project.project_type || '',
        };
        return {
            ok: true,
            today: todayIso,
            project: projectOut,
            center: centerOut,
            total: total,
            categories: categories,
            text: buildText(projectOut, centerOut, todayIso, categories, total),
        };
    });
})();
