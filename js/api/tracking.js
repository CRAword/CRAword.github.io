/* 事项追踪（伦理年审 / 仪器设备 / 自定义追踪 / GCP）、中心联系人/研究者/挂载、中心概览统计 */
(function () {
    const API = window.CRA_API;
    const DB = window.CRA_DB;
    const D = window.CRA_DOMAIN;
    const U = window.CRA_UTIL;
    const { nowTs, parseISOStrict, addDays, todayISO } = U;

    function reminderDays(v, def) {
        const n = Number(v);
        if (v === '' || v == null || !Number.isFinite(n)) return def;
        const t = Math.trunc(n);
        return (t >= 0 && t <= 3650) ? t : def;
    }
    function centerMap(pid) {
        const map = {};
        DB.q('SELECT id, center_no, center_name FROM centers WHERE project_id=? AND deleted_at IS NULL', [pid]).forEach((c) => { map[c.id] = c; });
        return map;
    }
    function centerList(map) {
        return Object.keys(map).map((id) => ({ id: map[id].id, center_no: map[id].center_no, center_name: map[id].center_name }));
    }
    function ensureNotifyRow(pid) {
        let row = DB.q1('SELECT * FROM notify_settings WHERE project_id=?', [pid]);
        if (!row) { DB.run('INSERT INTO notify_settings(project_id) VALUES (?)', [pid]); row = DB.q1('SELECT * FROM notify_settings WHERE project_id=?', [pid]); }
        return row;
    }
    function notifyLead(cfg, key, rowValue) {
        if (rowValue != null && rowValue !== '') return Number(rowValue);
        if (cfg && cfg[key + '_lead'] != null) return Number(cfg[key + '_lead']);
        return ({ ethics: 60, gcp: 60, equipment: 60, custom: 30, device: 60 })[key] || 60;
    }
    function validDate(raw, msg) {
        const t = String(raw == null ? '' : raw).trim();
        if (!t) throw new API.Error(400, msg || '请填写到期日');
        const d = parseISOStrict(t);
        if (!d) throw new API.Error(400, msg || '日期格式应为 YYYY-MM-DD');
        return d;
    }

    // ---------------- 伦理年审 ----------------
    function ethicsJson(r, center) {
        return {
            id: r.id, project_id: r.project_id, center_id: r.center_id,
            review_year: r.review_year, approval_no: r.approval_no, due_date: r.due_date,
            reminder_days: r.reminder_days, updated_at: r.updated_at || '', created_at: r.created_at,
            center_no: center ? center.center_no : undefined, center_name: center ? center.center_name : undefined,
        };
    }
    API.get('/api/projects/:pid/ethics', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const centers = centerMap(pid);
        const items = [];
        for (const r of DB.q('SELECT * FROM ethics_reviews WHERE project_id=? AND deleted_at IS NULL ORDER BY due_date ASC, id ASC', [pid])) {
            const c = centers[r.center_id];
            if (!c) continue;
            items.push(ethicsJson(r, c));
        }
        return { ok: true, items, centers: centerList(centers) };
    });
    API.post('/api/projects/:pid/ethics', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const b = ctx.body || {};
        if (!b.center_id) throw new API.Error(400, '请选择中心');
        const c = D.getCenter(Number(b.center_id), pid);
        const due = validDate(b.due_date, '请填写到期日');
        const ts = nowTs();
        const r = DB.run('INSERT INTO ethics_reviews (project_id, center_id, review_year, approval_no, due_date, reminder_days, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)',
            [pid, c.id, String(b.review_year || '').trim(), String(b.approval_no || '').trim(), due, reminderDays(b.reminder_days, 60), ts, ts]);
        return { ok: true, item: ethicsJson(DB.q1('SELECT * FROM ethics_reviews WHERE id=?', [r.lastId]), c) };
    });
    API.put('/api/ethics-reviews/:eid', (ctx) => {
        const rev = DB.q1('SELECT * FROM ethics_reviews WHERE id=? AND deleted_at IS NULL', [ctx.params.eid]);
        if (!rev) throw new API.Error(404, '记录不存在');
        const b = ctx.body || {};
        let c = D.getCenter(rev.center_id, rev.project_id);
        if (b.center_id != null && Number(b.center_id) !== rev.center_id) c = D.getCenter(Number(b.center_id), rev.project_id);
        const due = validDate(b.due_date || rev.due_date, '到期日不能为空');
        DB.run('UPDATE ethics_reviews SET center_id=?, review_year=?, approval_no=?, due_date=?, reminder_days=?, updated_at=? WHERE id=?',
            [c.id, b.review_year != null ? String(b.review_year).trim() : (rev.review_year || ''),
             b.approval_no != null ? String(b.approval_no).trim() : (rev.approval_no || ''), due,
             reminderDays('reminder_days' in b ? b.reminder_days : rev.reminder_days, 60), nowTs(), rev.id]);
        return { ok: true, item: ethicsJson(DB.q1('SELECT * FROM ethics_reviews WHERE id=?', [rev.id]), c) };
    });
    API.del('/api/ethics-reviews/:eid', (ctx) => {
        const rev = DB.q1('SELECT * FROM ethics_reviews WHERE id=? AND deleted_at IS NULL', [ctx.params.eid]);
        if (!rev) throw new API.Error(404, '记录不存在');
        D.softDeleteOne('ethics_reviews', rev.id);
        return { ok: true };
    });

    // ---------------- 仪器设备 ----------------
    function equipJson(r, center) {
        return {
            id: r.id, project_id: r.project_id, center_id: r.center_id,
            device_name: r.device_name, device_no: r.device_no, check_date: r.check_date,
            due_date: r.due_date, reminder_days: r.reminder_days, updated_at: r.updated_at || '', created_at: r.created_at,
            center_no: center ? center.center_no : undefined, center_name: center ? center.center_name : undefined,
        };
    }
    API.get('/api/projects/:pid/equipment', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const centers = centerMap(pid);
        const items = [];
        for (const r of DB.q('SELECT * FROM equipment WHERE project_id=? AND deleted_at IS NULL ORDER BY due_date ASC, id ASC', [pid])) {
            const c = centers[r.center_id];
            if (!c) continue;
            items.push(equipJson(r, c));
        }
        return { ok: true, items, centers: centerList(centers) };
    });
    API.post('/api/projects/:pid/equipment', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const b = ctx.body || {};
        if (!b.center_id) throw new API.Error(400, '请选择中心');
        const c = D.getCenter(Number(b.center_id), pid);
        const due = validDate(b.due_date, '请填写到期日');
        const ts = nowTs();
        const r = DB.run('INSERT INTO equipment (project_id, center_id, device_name, device_no, check_date, due_date, reminder_days, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
            [pid, c.id, String(b.device_name || '').trim(), String(b.device_no || '').trim(), String(b.check_date || '').trim(), due, reminderDays(b.reminder_days, 60), ts, ts]);
        return { ok: true, item: equipJson(DB.q1('SELECT * FROM equipment WHERE id=?', [r.lastId]), c) };
    });
    API.put('/api/equipment/:eid', (ctx) => {
        const eq = DB.q1('SELECT * FROM equipment WHERE id=? AND deleted_at IS NULL', [ctx.params.eid]);
        if (!eq) throw new API.Error(404, '记录不存在');
        const b = ctx.body || {};
        let c = D.getCenter(eq.center_id, eq.project_id);
        if (b.center_id != null && Number(b.center_id) !== eq.center_id) c = D.getCenter(Number(b.center_id), eq.project_id);
        const due = validDate(b.due_date || eq.due_date, '到期日不能为空');
        DB.run('UPDATE equipment SET center_id=?, device_name=?, device_no=?, check_date=?, due_date=?, reminder_days=?, updated_at=? WHERE id=?',
            [c.id, b.device_name != null ? String(b.device_name).trim() : (eq.device_name || ''),
             b.device_no != null ? String(b.device_no).trim() : (eq.device_no || ''),
             b.check_date != null ? String(b.check_date).trim() : (eq.check_date || ''), due,
             reminderDays('reminder_days' in b ? b.reminder_days : eq.reminder_days, 60), nowTs(), eq.id]);
        return { ok: true, item: equipJson(DB.q1('SELECT * FROM equipment WHERE id=?', [eq.id]), c) };
    });
    API.del('/api/equipment/:eid', (ctx) => {
        const eq = DB.q1('SELECT * FROM equipment WHERE id=? AND deleted_at IS NULL', [ctx.params.eid]);
        if (!eq) throw new API.Error(404, '记录不存在');
        D.softDeleteOne('equipment', eq.id);
        return { ok: true };
    });

    // ---------------- 自定义追踪 ----------------
    function customJson(r, center) {
        const d = {
            id: r.id, project_id: r.project_id, center_id: r.center_id,
            title: r.title, due_date: r.due_date, reminder_days: r.reminder_days,
            updated_at: r.updated_at || '', created_at: r.created_at,
        };
        if (center) { d.center_no = center.center_no; d.center_name = center.center_name; }
        return d;
    }
    API.get('/api/projects/:pid/custom', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const centers = centerMap(pid);
        const items = DB.q('SELECT * FROM custom_trackers WHERE project_id=? AND deleted_at IS NULL ORDER BY due_date ASC, id ASC', [pid])
            .map((r) => customJson(r, r.center_id ? centers[r.center_id] : null));
        const today = new Date();
        for (const g of DB.q(
            "SELECT i.* FROM investigators i JOIN centers c ON c.id=i.center_id WHERE c.project_id=? AND c.deleted_at IS NULL AND i.deleted_at IS NULL AND i.gcp_expiry<>'' " +
            "AND i.gcp_expiry <= date('now', '+' || COALESCE(i.reminder_days, 60) || ' days') ORDER BY i.gcp_expiry ASC, i.id ASC", [pid])) {
            const c = centers[g.center_id];
            items.push({
                id: 'gcp' + g.id, kind: 'gcp', investigator_id: g.id, project_id: pid,
                center_id: g.center_id, title: (g.name || '') + ' GCP证书', due_date: g.gcp_expiry,
                reminder_days: g.reminder_days != null ? g.reminder_days : 60, updated_at: g.updated_at || '',
                center_no: c ? c.center_no : '', center_name: c ? c.center_name : '',
                inv: { name: g.name || '', role: g.role || '', phone: g.phone || '', email: g.email || '', auth_date: g.auth_date || '', gcp_expiry: g.gcp_expiry || '', remark: g.remark || '' },
            });
        }
        return { ok: true, items, centers: centerList(centers) };
    });
    API.post('/api/projects/:pid/custom', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const b = ctx.body || {};
        let cid = null;
        if (b.center_id) {
            cid = Number(b.center_id);
            if (!Number.isFinite(cid)) throw new API.Error(400, '中心无效');
            D.getCenter(cid, pid);
        }
        const due = validDate(b.due_date, '请填写到期日');
        const ts = nowTs();
        const r = DB.run('INSERT INTO custom_trackers (project_id, center_id, title, due_date, reminder_days, created_at, updated_at) VALUES (?,?,?,?,?,?,?)',
            [pid, cid, String(b.title || '').trim(), due, reminderDays(b.reminder_days, 30), ts, ts]);
        const centers = centerMap(pid);
        return { ok: true, item: customJson(DB.q1('SELECT * FROM custom_trackers WHERE id=?', [r.lastId]), cid ? centers[cid] : null) };
    });
    API.put('/api/custom/:cid', (ctx) => {
        const ct = DB.q1('SELECT * FROM custom_trackers WHERE id=? AND deleted_at IS NULL', [ctx.params.cid]);
        if (!ct) throw new API.Error(404, '记录不存在');
        const b = ctx.body || {};
        let cid = ct.center_id;
        if ('center_id' in b) {
            if (b.center_id) {
                cid = Number(b.center_id);
                if (!Number.isFinite(cid)) throw new API.Error(400, '中心无效');
                D.getCenter(cid, ct.project_id);
            } else cid = null;
        }
        const due = validDate(b.due_date || ct.due_date, '到期日不能为空');
        DB.run('UPDATE custom_trackers SET center_id=?, title=?, due_date=?, reminder_days=?, updated_at=? WHERE id=?',
            [cid, b.title != null ? String(b.title).trim() : (ct.title || ''), due,
             reminderDays('reminder_days' in b ? b.reminder_days : ct.reminder_days, 30), nowTs(), ct.id]);
        const centers = centerMap(ct.project_id);
        return { ok: true, item: customJson(DB.q1('SELECT * FROM custom_trackers WHERE id=?', [ct.id]), cid ? centers[cid] : null) };
    });
    API.del('/api/custom/:cid', (ctx) => {
        const ct = DB.q1('SELECT * FROM custom_trackers WHERE id=? AND deleted_at IS NULL', [ctx.params.cid]);
        if (!ct) throw new API.Error(404, '记录不存在');
        D.softDeleteOne('custom_trackers', ct.id);
        return { ok: true };
    });

    // ---------------- 追踪与预警聚合 ----------------
    function trackingItems(pid, centerId) {
        const centers = centerMap(pid);
        const cinfo = {};
        DB.q('SELECT id, center_no, center_name, archived_at FROM centers WHERE project_id=? AND deleted_at IS NULL', [pid]).forEach((c) => { cinfo[c.id] = c; });
        const cfg = ensureNotifyRow(pid);
        const today = new Date();
        const items = [];
        const ethicsRows = centerId != null
            ? DB.q('SELECT * FROM ethics_reviews WHERE project_id=? AND deleted_at IS NULL AND center_id=? ORDER BY due_date ASC, id ASC', [pid, centerId])
            : DB.q('SELECT * FROM ethics_reviews WHERE project_id=? AND deleted_at IS NULL ORDER BY due_date ASC, id ASC', [pid]);
        for (const r of ethicsRows) {
            const c = cinfo[r.center_id];
            items.push({
                kind: 'ethics', id: r.id, center_id: r.center_id, center_no: c ? c.center_no : '', center_name: c ? c.center_name : '',
                title: [r.review_year || '', r.approval_no ? '· ' + r.approval_no : ''].join('').replace(/^ · /, '') || '—',
                review_year: r.review_year || '', approval_no: r.approval_no || '', due_date: r.due_date,
                reminder_days: notifyLead(cfg, 'ethics', r.reminder_days), updated_at: r.updated_at || '',
            });
        }
        const equipRows = centerId != null
            ? DB.q('SELECT * FROM equipment WHERE project_id=? AND deleted_at IS NULL AND center_id=? ORDER BY due_date ASC, id ASC', [pid, centerId])
            : DB.q('SELECT * FROM equipment WHERE project_id=? AND deleted_at IS NULL ORDER BY due_date ASC, id ASC', [pid]);
        for (const r of equipRows) {
            const c = cinfo[r.center_id];
            items.push({
                kind: 'equipment', id: r.id, center_id: r.center_id, center_no: c ? c.center_no : '', center_name: c ? c.center_name : '',
                title: [r.device_name || '', r.device_no ? '· ' + r.device_no : ''].join('').replace(/^ · /, '') || '—',
                device_name: r.device_name || '', device_no: r.device_no || '', check_date: r.check_date || '',
                due_date: r.due_date, reminder_days: notifyLead(cfg, 'equipment', r.reminder_days), updated_at: r.updated_at || '',
            });
        }
        const customRows = centerId == null
            ? DB.q('SELECT * FROM custom_trackers WHERE project_id=? AND deleted_at IS NULL ORDER BY due_date ASC, id ASC', [pid])
            : DB.q('SELECT * FROM custom_trackers WHERE project_id=? AND deleted_at IS NULL AND (center_id=? OR center_id IS NULL) ORDER BY due_date ASC, id ASC', [pid, centerId]);
        for (const r of customRows) {
            const isPublic = r.center_id == null;
            const c = cinfo[r.center_id];
            items.push({
                kind: 'custom', id: r.id, center_id: r.center_id, center_no: isPublic ? '' : (c ? c.center_no : ''),
                center_name: isPublic ? '' : (c ? c.center_name : ''), is_public: isPublic,
                title: r.title || '', due_date: r.due_date, reminder_days: notifyLead(cfg, 'custom', r.reminder_days), updated_at: r.updated_at || '',
            });
        }
        const gcpWhere = centerId != null
            ? "SELECT i.* FROM investigators i JOIN centers c ON c.id=i.center_id WHERE i.deleted_at IS NULL AND c.deleted_at IS NULL AND c.project_id=? AND i.gcp_expiry<>'' AND i.center_id=? ORDER BY i.gcp_expiry ASC, i.id ASC"
            : "SELECT i.* FROM investigators i JOIN centers c ON c.id=i.center_id WHERE i.deleted_at IS NULL AND c.deleted_at IS NULL AND c.project_id=? AND i.gcp_expiry<>'' ORDER BY i.gcp_expiry ASC, i.id ASC";
        const gcpParams = centerId != null ? [pid, centerId] : [pid];
        for (const g of DB.q(gcpWhere, gcpParams)) {
            const due = U.parseISO(g.gcp_expiry);
            const rd = notifyLead(cfg, 'gcp', g.reminder_days);
            if (!due || today < addDays(due, -rd)) continue;
            const c = cinfo[g.center_id];
            items.push({
                kind: 'gcp', id: 'gcp' + g.id, investigator_id: g.id, center_id: g.center_id,
                center_no: c ? c.center_no : '', center_name: c ? c.center_name : '',
                title: (g.name || '') + ' GCP证书', due_date: g.gcp_expiry, reminder_days: rd, updated_at: g.updated_at || '',
                inv: { name: g.name || '', role: g.role || '', phone: g.phone || '', email: g.email || '', auth_date: g.auth_date || '', gcp_expiry: g.gcp_expiry || '', remark: g.remark || '' },
            });
        }
        // 器械/药物库存有效期：仅剩余库存，提前窗口取流水/药品自己的「到期提醒（天）」
        for (const inv of (window.CRA_SUPPLY ? window.CRA_SUPPLY.inventoryExpiryItems(pid, centerId) : [])) {
            const due = U.parseISO(inv.due_date);
            if (!due) continue;
            const rd = Number(inv.reminder_days) || 0;
            if (today < addDays(due, -rd)) continue;
            items.push(inv);
        }
        if (centerId == null) {
            const archivedCids = new Set(DB.q('SELECT id FROM centers WHERE project_id=? AND deleted_at IS NULL AND archived_at<>\'\'', [pid]).map((c) => c.id));
            for (let i = items.length - 1; i >= 0; i--) {
                if (items[i].center_id != null && archivedCids.has(items[i].center_id)) items.splice(i, 1);
            }
        }
        const order = { ethics: 0, equipment: 1, custom: 2, gcp: 3, inventory: 4 };
        items.sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)) || ((order[a.kind] || 9) - (order[b.kind] || 9)));
        return items;
    }
    API.get('/api/projects/:pid/tracking', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        return { ok: true, items: trackingItems(pid, null) };
    });
    API.get('/api/projects/:pid/centers/:cid/tracking', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const c = D.getCenter(ctx.params.cid, pid);
        return { ok: true, items: trackingItems(pid, c.id) };
    });

    // ---------------- 研究者 / 伦理联系人 / 挂载 ----------------
    function investigatorJson(r) {
        return {
            id: r.id, center_id: r.center_id, name: r.name, role: r.role, phone: r.phone, email: r.email,
            auth_date: r.auth_date, gcp_expiry: r.gcp_expiry,
            reminder_days: r.reminder_days != null ? r.reminder_days : 60, updated_at: r.updated_at || '', remark: r.remark,
        };
    }
    API.get('/api/centers/:cid/investigators', (ctx) => {
        const c = D.getCenter(ctx.params.cid);
        return { ok: true, items: DB.q('SELECT * FROM investigators WHERE center_id=? AND deleted_at IS NULL ORDER BY id DESC', [c.id]).map(investigatorJson) };
    });
    API.post('/api/centers/:cid/investigators', (ctx) => {
        const c = D.getCenter(ctx.params.cid);
        const b = ctx.body || {};
        const name = String(b.name || '').trim();
        if (!name) throw new API.Error(400, '姓名不能为空');
        const ts = nowTs();
        const r = DB.run('INSERT INTO investigators (center_id, name, role, phone, email, auth_date, gcp_expiry, reminder_days, remark, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
            [c.id, name, String(b.role || '').trim(), String(b.phone || '').trim(), String(b.email || '').trim(), String(b.auth_date || '').trim(), String(b.gcp_expiry || '').trim(), reminderDays(b.reminder_days, 60), String(b.remark || '').trim(), ts, ts]);
        return { ok: true, item: investigatorJson(DB.q1('SELECT * FROM investigators WHERE id=?', [r.lastId])) };
    });
    API.put('/api/investigators/:iid', (ctx) => {
        const row = DB.q1('SELECT * FROM investigators WHERE id=? AND deleted_at IS NULL', [ctx.params.iid]);
        if (!row) throw new API.Error(404, '研究者不存在');
        const b = ctx.body || {};
        if ('name' in b && !String(b.name || '').trim()) throw new API.Error(400, '姓名不能为空');
        const fields = [], args = [];
        for (const col of ['name', 'role', 'phone', 'email', 'auth_date', 'gcp_expiry', 'remark']) {
            if (col in b) { fields.push(col + '=?'); args.push(String(b[col] || '').trim()); }
        }
        if ('reminder_days' in b) { fields.push('reminder_days=?'); args.push(reminderDays(b.reminder_days, 60)); }
        if (!fields.length) throw new API.Error(400, '没有需要更新的字段');
        fields.push('updated_at=?'); args.push(nowTs());
        DB.run('UPDATE investigators SET ' + fields.join(', ') + ' WHERE id=? AND deleted_at IS NULL', [...args, row.id]);
        return { ok: true, item: investigatorJson(DB.q1('SELECT * FROM investigators WHERE id=?', [row.id])) };
    });
    API.del('/api/investigators/:iid', (ctx) => {
        const row = DB.q1('SELECT * FROM investigators WHERE id=? AND deleted_at IS NULL', [ctx.params.iid]);
        if (!row) throw new API.Error(404, '研究者不存在');
        D.softDeleteOne('investigators', row.id);
        return { ok: true, deleted: true };
    });

    function ethicsContactJson(r) {
        return { id: r.id, center_id: r.center_id, name: r.name, position: r.position, phone: r.phone, email: r.email, remark: r.remark };
    }
    API.get('/api/centers/:cid/ethics', (ctx) => {
        const c = D.getCenter(ctx.params.cid);
        return { ok: true, items: DB.q('SELECT * FROM ethics_contacts WHERE center_id=? AND deleted_at IS NULL ORDER BY id DESC', [c.id]).map(ethicsContactJson) };
    });
    API.post('/api/centers/:cid/ethics', (ctx) => {
        const c = D.getCenter(ctx.params.cid);
        const b = ctx.body || {};
        const name = String(b.name || '').trim();
        if (!name) throw new API.Error(400, '姓名不能为空');
        const r = DB.run('INSERT INTO ethics_contacts (center_id, name, position, phone, email, remark, created_at) VALUES (?,?,?,?,?,?,?)',
            [c.id, name, String(b.position || '').trim(), String(b.phone || '').trim(), String(b.email || '').trim(), String(b.remark || '').trim(), nowTs()]);
        return { ok: true, item: ethicsContactJson(DB.q1('SELECT * FROM ethics_contacts WHERE id=?', [r.lastId])) };
    });
    API.put('/api/ethics/:eid', (ctx) => {
        const row = DB.q1('SELECT * FROM ethics_contacts WHERE id=? AND deleted_at IS NULL', [ctx.params.eid]);
        if (!row) throw new API.Error(404, '联系人不存在');
        const b = ctx.body || {};
        const name = String(b.name || '').trim();
        if (!name) throw new API.Error(400, '姓名不能为空');
        DB.run('UPDATE ethics_contacts SET name=?, position=?, phone=?, email=?, remark=? WHERE id=? AND deleted_at IS NULL',
            [name, String(b.position || '').trim(), String(b.phone || '').trim(), String(b.email || '').trim(), String(b.remark || '').trim(), row.id]);
        return { ok: true, item: ethicsContactJson(DB.q1('SELECT * FROM ethics_contacts WHERE id=?', [row.id])) };
    });
    API.del('/api/ethics/:eid', (ctx) => {
        const row = DB.q1('SELECT * FROM ethics_contacts WHERE id=? AND deleted_at IS NULL', [ctx.params.eid]);
        if (!row) throw new API.Error(404, '联系人不存在');
        D.softDeleteOne('ethics_contacts', row.id);
        return { ok: true, deleted: true };
    });

    function mountJson(r) {
        return { id: r.id, center_id: r.center_id, title: r.title, url: r.url, path: r.path };
    }
    API.get('/api/centers/:cid/mounts', (ctx) => {
        const c = D.getCenter(ctx.params.cid);
        return { ok: true, items: DB.q('SELECT * FROM mounts WHERE center_id=? AND deleted_at IS NULL ORDER BY id DESC', [c.id]).map(mountJson) };
    });
    API.post('/api/centers/:cid/mounts', (ctx) => {
        const c = D.getCenter(ctx.params.cid);
        const b = ctx.body || {};
        const title = String(b.title || '').trim();
        if (!title) throw new API.Error(400, '标题不能为空');
        const r = DB.run('INSERT INTO mounts (center_id, title, url, path, created_at) VALUES (?,?,?,?,?)',
            [c.id, title, String(b.url || '').trim(), String(b.path || '').trim(), nowTs()]);
        return { ok: true, item: mountJson(DB.q1('SELECT * FROM mounts WHERE id=?', [r.lastId])) };
    });
    API.put('/api/mounts/:mid', (ctx) => {
        const row = DB.q1('SELECT * FROM mounts WHERE id=? AND deleted_at IS NULL', [ctx.params.mid]);
        if (!row) throw new API.Error(404, '挂载不存在');
        const b = ctx.body || {};
        const title = String(b.title || '').trim();
        if (!title) throw new API.Error(400, '标题不能为空');
        DB.run('UPDATE mounts SET title=?, url=?, path=? WHERE id=? AND deleted_at IS NULL',
            [title, String(b.url || '').trim(), String(b.path || '').trim(), row.id]);
        return { ok: true, item: mountJson(DB.q1('SELECT * FROM mounts WHERE id=?', [row.id])) };
    });
    API.del('/api/mounts/:mid', (ctx) => {
        const row = DB.q1('SELECT * FROM mounts WHERE id=? AND deleted_at IS NULL', [ctx.params.mid]);
        if (!row) throw new API.Error(404, '挂载不存在');
        D.softDeleteOne('mounts', row.id);
        return { ok: true, deleted: true };
    });
    API.post('/api/mounts/:mid/open', (ctx) => {
        const row = DB.q1('SELECT * FROM mounts WHERE id=? AND deleted_at IS NULL', [ctx.params.mid]);
        if (!row) throw new API.Error(404, '挂载不存在');
        if (row.url) return { ok: true, opened: true, url: row.url };
        throw new API.Error(400, '网页版无法直接打开本机文件/文件夹路径，请复制路径后在资源管理器中打开');
    });

    // ---------------- 中心概览统计 ----------------
    API.get('/api/centers/:cid/overview-stats', (ctx) => {
        const c = D.getCenter(ctx.params.cid);
        const pid = c.project_id;
        const rows = DB.q("SELECT * FROM subjects WHERE project_id=? AND center_id=? AND deleted_at IS NULL", [pid, c.id]);
        const stats = D.subjectStats(rows, pid);
        const summary = D.subjectStatsSummary(stats);
        const today = new Date();
        const year = today.getFullYear();
        const month = today.getMonth() + 1;
        const monday = addDays(today, -((today.getDay() + 6) % 7));
        const ws = U.fmtDate(monday);
        const we = U.fmtDate(addDays(monday, 6));
        const mStr = year + '-' + U.pad2(month);
        const yearStr = String(year);
        const enrolledWeek = DB.q("SELECT id FROM subjects WHERE project_id=? AND center_id=? AND deleted_at IS NULL AND status='入组' AND enrollment_date BETWEEN ? AND ?", [pid, c.id, ws, we]).length;
        const enrolledMonth = DB.q("SELECT id FROM subjects WHERE project_id=? AND center_id=? AND deleted_at IS NULL AND status='入组' AND enrollment_date LIKE ?", [pid, c.id, mStr + '%']).length;
        const enrolledYear = DB.q("SELECT id FROM subjects WHERE project_id=? AND center_id=? AND deleted_at IS NULL AND status='入组' AND enrollment_date LIKE ?", [pid, c.id, yearStr + '%']).length;
        const visitWeek = DB.scalar("SELECT COUNT(*) FROM visit_records v JOIN subjects s ON s.id=v.subject_id WHERE s.project_id=? AND s.center_id=? AND v.deleted_at IS NULL AND s.deleted_at IS NULL AND v.actual_date BETWEEN ? AND ?", [pid, c.id, ws, we]) || 0;
        const visitMonth = DB.scalar("SELECT COUNT(*) FROM visit_records v JOIN subjects s ON s.id=v.subject_id WHERE s.project_id=? AND s.center_id=? AND v.deleted_at IS NULL AND s.deleted_at IS NULL AND v.actual_date LIKE ?", [pid, c.id, mStr + '%']) || 0;
        const visitYear = DB.scalar("SELECT COUNT(*) FROM visit_records v JOIN subjects s ON s.id=v.subject_id WHERE s.project_id=? AND s.center_id=? AND v.deleted_at IS NULL AND s.deleted_at IS NULL AND v.actual_date LIKE ?", [pid, c.id, yearStr + '%']) || 0;
        const series = [], visitSeries = [], monitorSeries = [];
        for (let i = 11; i >= 0; i--) {
            const d = new Date(year, month - 1 - i, 1);
            const key = d.getFullYear() + '-' + U.pad2(d.getMonth() + 1);
            series.push({ month: key, count: DB.q("SELECT id FROM subjects WHERE project_id=? AND center_id=? AND deleted_at IS NULL AND status='入组' AND enrollment_date LIKE ?", [pid, c.id, key + '%']).length });
            visitSeries.push({ month: key, count: DB.scalar("SELECT COUNT(*) FROM visit_records v JOIN subjects s ON s.id=v.subject_id WHERE s.project_id=? AND s.center_id=? AND v.deleted_at IS NULL AND s.deleted_at IS NULL AND v.actual_date LIKE ?", [pid, c.id, key + '%']) || 0 });
            monitorSeries.push({ month: key, count: DB.scalar("SELECT COUNT(*) FROM monitoring_logs WHERE center_id=? AND deleted_at IS NULL AND monitor_date LIKE ?", [c.id, key + '%']) || 0 });
        }
        const exitDone = rows.filter((r) => r.status === '入组' && stats[r.id] && stats[r.id].exit_completed).length;
        const exitDen = rows.filter((r) => r.status === '入组' && stats[r.id] && !(stats[r.id].stopped && !stats[r.id].exit_completed)).length;
        const monMonth = DB.scalar("SELECT COUNT(*) FROM monitoring_logs WHERE center_id=? AND deleted_at IS NULL AND monitor_date LIKE ?", [c.id, mStr + '%']) || 0;
        const monYear = DB.scalar("SELECT COUNT(*) FROM monitoring_logs WHERE center_id=? AND deleted_at IS NULL AND monitor_date LIKE ?", [c.id, yearStr + '%']) || 0;
        const monTotal = DB.scalar('SELECT COUNT(*) FROM monitoring_logs WHERE center_id=? AND deleted_at IS NULL', [c.id]) || 0;
        return {
            ok: true,
            enrolled: summary.enrolled, planned: c.planned || 0,
            endpoint_done: summary.endpoint_done,
            exit_done: exitDone, exit_denominator: exitDen,
            sae_events: summary.sae_events,
            monitor_month: monMonth, monitor_year: monYear, monitor_total: monTotal,
            enrolled_week: enrolledWeek, enrolled_month: enrolledMonth, enrolled_year: enrolledYear,
            visit_week: visitWeek, visit_month: visitMonth, visit_year: visitYear,
            series, visit_series: visitSeries, monitor_series: monitorSeries,
        };
    });
})();
