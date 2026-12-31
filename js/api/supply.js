/* 药械管理接口：器械管理（流水/入库/出库/空包装回收）+ 药物管理（药品/批次/发药/返还处置/散片/空包装）
   与桌面版 app.py 中的 /api/device* /api/drug* /api/centers/:cid/packs 等接口保持同口径。 */
(function () {
    const API = window.CRA_API;
    const DB = window.CRA_DB;
    const D = window.CRA_DOMAIN;
    const U = window.CRA_UTIL;
    const { nowTs, parseISO, todayISO } = U;

    // ---------------- 通用小工具 ----------------
    function reminderDays(v, def) {
        if (v === '' || v == null) return def;
        const n = Number(v);
        if (!Number.isFinite(n)) return def;
        const t = Math.trunc(n);
        return (t >= 0 && t <= 3650) ? t : def;
    }
    function asDate(raw) {
        const s = String(raw == null ? '' : raw).trim();
        return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
    }
    function drugInt(v, def) {
        if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
        if (typeof v === 'string' && /^\s*[+-]?\d+\s*$/.test(v)) return parseInt(v, 10);
        return def;
    }
    function intOrZero(v) { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : 0; }
    function trim(v) { return String(v == null ? '' : v).trim(); }
    function has(obj, key) { return Object.prototype.hasOwnProperty.call(obj, key); }
    function marks(n) { return new Array(n).fill('?').join(','); }
    function softDeleteRows(table, whereSql, params, batch, ts) {
        const cur = DB.run('UPDATE ' + table + ' SET deleted_at=?, deletion_batch_id=? WHERE (' + whereSql + ') AND deleted_at IS NULL',
            [ts || nowTs(), batch, ...(params || [])]);
        return cur.changes || 0;
    }
    function notifyDeviceLead(pid) {
        const cfg = DB.q1('SELECT * FROM notify_settings WHERE project_id=?', [pid]);
        if (cfg && cfg.device_lead != null && cfg.device_lead !== '' && Number.isFinite(Number(cfg.device_lead))) return Number(cfg.device_lead);
        return 60;
    }
    function addDaysToToday(n) {
        return U.fmtDate(U.addDays(new Date(), n));
    }

    // ================================================================
    // 器械管理
    // ================================================================
    const DEVICE_OUTBOUND_SELECT =
        'SELECT o.*, sub.random_no AS s_random, sub.name AS s_name, sub.group_name AS s_group ' +
        'FROM device_outbounds o LEFT JOIN subjects sub ON sub.id = o.subject_id ';

    function rowToDeviceStream(r) {
        return {
            id: r.id, center_id: r.center_id, name: r.name,
            group_name: r.group_name || '', reminder_days: r.reminder_days || 0, seq: r.seq || 0,
        };
    }
    function getStreamOr404(sid) {
        const row = DB.q1('SELECT * FROM device_streams WHERE id=? AND deleted_at IS NULL', [sid]);
        if (!row) throw new API.Error(404, '器械流水不存在');
        return row;
    }
    function deviceSubjectLabel(r) {
        if (!r.subject_id) return '';
        let label = [r.s_random, r.s_name].filter(Boolean).join(' · ');
        if (r.s_group) label += '（' + r.s_group + '）';
        return label;
    }
    function rowToDeviceRecord(r) {
        const qty = intOrZero(r.qty);
        return {
            id: r.id, stream_id: r.stream_id,
            inbound_date: r.inbound_date || '', spec_model: r.spec_model || '',
            batch_no: r.batch_no || '', serial_no: r.serial_no || '',
            expiry_date: r.expiry_date || '', qty, status: r.status || '未使用', note: r.note || '',
            outbounds: [], used_qty: 0, recovered_qty: 0, remaining_qty: qty,
        };
    }
    function rowToDeviceOutbound(r) {
        return {
            id: r.id, record_id: r.record_id, kind: r.kind || 'use', use_date: r.use_date || '',
            qty: intOrZero(r.qty), subject_id: r.subject_id == null ? null : r.subject_id,
            subject_label: deviceSubjectLabel(r), empty_pack: r.empty_pack || '',
            pack_return_id: r.pack_return_id == null ? null : r.pack_return_id,
            doc_no: r.doc_no || '', reason: r.reason || '', note: r.note || '',
        };
    }
    function rowToDevicePackReturn(r) {
        return {
            id: r.id, center_id: r.center_id, ret_date: r.ret_date || '',
            track_no: r.track_no || '', note: r.note || '',
        };
    }
    function attachDeviceOutbounds(recs) {
        if (!recs.length) return recs;
        const ids = recs.map((r) => r.id);
        const rows = DB.q(DEVICE_OUTBOUND_SELECT + 'WHERE o.deleted_at IS NULL AND o.record_id IN (' + marks(ids.length) +
            ') ORDER BY o.use_date ASC, o.id ASC', ids);
        const byRecord = {};
        rows.forEach((r) => {
            (byRecord[r.record_id] = byRecord[r.record_id] || []).push(rowToDeviceOutbound(r));
        });
        recs.forEach((rec) => {
            const obs = byRecord[rec.id] || [];
            let used = 0, recovered = 0;
            obs.forEach((o) => { if (o.kind === 'use') used += o.qty; else if (o.kind === 'recover') recovered += o.qty; });
            rec.outbounds = obs;
            rec.used_qty = used;
            rec.recovered_qty = recovered;
            rec.remaining_qty = Math.max(rec.qty - used - recovered, 0);
        });
        return recs;
    }
    function deviceRecordPayload(data) {
        const specModel = trim(data.spec_model);
        if (!specModel) return [null, '器械规格/型号不能为空'];
        const inboundDate = asDate(data.inbound_date) || '';
        const expiryDate = asDate(data.expiry_date) || '';
        let qty = 1;
        const raw = data.qty;
        if (raw !== null && raw !== undefined && raw !== '') {
            const parsed = drugInt(raw, NaN);
            qty = Number.isFinite(parsed) ? parsed : 0;
        }
        if (qty < 1 || qty > 999) return [null, '数量必须为 1~999 的正整数'];
        return [{
            inbound_date: inboundDate, spec_model: specModel,
            batch_no: trim(data.batch_no), serial_no: trim(data.serial_no),
            expiry_date: expiryDate, qty, note: trim(data.note),
        }, null];
    }
    function deviceHasReturnedPacks(whereSql, params) {
        return !!DB.q1(
            'SELECT 1 FROM device_outbounds WHERE deleted_at IS NULL AND pack_return_id IS NOT NULL AND ' + whereSql + ' LIMIT 1',
            params);
    }
    function syncDeviceRecordStatus(row) {
        const used = intOrZero(DB.scalar('SELECT COALESCE(SUM(qty), 0) AS u FROM device_outbounds WHERE record_id=? AND deleted_at IS NULL', [row.id]));
        DB.run('UPDATE device_records SET status=? WHERE id=?',
            [intOrZero(row.qty) - used <= 0 ? '已使用' : '未使用', row.id]);
    }
    function deviceOutboundPayload(stream, rec, data, outboundId) {
        const kind = trim(data.kind || 'use');
        if (kind !== 'use' && kind !== 'recover') return [null, '出库原因不正确'];
        const isUse = kind === 'use';
        const dateLabel = isUse ? '使用日期' : '回收日期';
        const qtyLabel = isUse ? '使用数量' : '回收数量';
        const useDate = asDate(data.use_date) || '';
        if (!useDate) return [null, '请选择' + dateLabel];
        const qty = drugInt(data.qty, 0);
        if (qty < 1 || qty > 999) return [null, qtyLabel + '必须为 1~999 的正整数'];
        let sql = 'SELECT COALESCE(SUM(qty), 0) AS u FROM device_outbounds WHERE record_id=? AND deleted_at IS NULL';
        const params = [rec.id];
        if (outboundId != null) { sql += ' AND id!=?'; params.push(outboundId); }
        const used = intOrZero(DB.scalar(sql, params));
        const remaining = intOrZero(rec.qty) - used;
        if (qty > remaining) return [null, qtyLabel + '不能超过剩余 ' + remaining + ' 件'];
        let subjectId = null, emptyPack = '', docNo = '', reason = '';
        if (isUse) {
            emptyPack = trim(data.empty_pack);
            if (emptyPack !== '有' && emptyPack !== '无') return [null, '请选择是否有空包装'];
            const rawSub = data.subject_id;
            if (!rawSub) return [null, '请选择受试者'];
            const sub = DB.q1('SELECT s.id FROM subjects s WHERE s.id=? AND s.center_id=? AND s.deleted_at IS NULL', [rawSub, stream.center_id]);
            if (!sub) return [null, '请选择本中心入组的受试者'];
            subjectId = drugInt(rawSub, 0);
        } else {
            docNo = trim(data.doc_no);
            reason = trim(data.reason);
        }
        return [{
            kind, use_date: useDate, qty, subject_id: subjectId, empty_pack: emptyPack,
            doc_no: docNo, reason, note: trim(data.note),
        }, null];
    }

    API.get('/api/projects/:pid/subjects-by-center', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const cid = ctx.query.center_id ? Number(ctx.query.center_id) : 0;
        if (!cid) return { ok: true, subjects: [] };
        D.getCenter(cid, pid);
        const rows = DB.q(
            "SELECT id, screening_no, random_no, name, group_name, enrollment_date FROM subjects " +
            "WHERE project_id=? AND center_id=? AND status='入组' AND deleted_at IS NULL ORDER BY id ASC", [pid, cid]);
        return { ok: true, subjects: rows.map((r) => ({
            id: r.id, screening_no: r.screening_no, random_no: r.random_no, name: r.name,
            group_name: r.group_name, enrollment_date: r.enrollment_date,
        })) };
    });

    API.get('/api/projects/:pid/device-centers', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const centers = DB.q(
            "SELECT * FROM centers WHERE project_id=? AND deleted_at IS NULL AND archived_at='' " +
            'ORDER BY CAST(center_no AS INTEGER) ASC, id ASC', [pid]);
        const today = todayISO();
        const d60 = addDaysToToday(60), d30 = addDaysToToday(30);
        const stats = {};
        const rows = DB.q(
            "SELECT s.center_id AS cid, " +
            "SUM(CASE WHEN r.status='未使用' THEN r.qty - COALESCE(u.used, 0) ELSE 0 END) AS total_stock, " +
            "SUM(CASE WHEN r.status='未使用' AND r.expiry_date != '' AND r.expiry_date < ? THEN r.qty - COALESCE(u.used, 0) ELSE 0 END) AS exp60, " +
            "SUM(CASE WHEN r.status='未使用' AND r.expiry_date != '' AND r.expiry_date < ? THEN r.qty - COALESCE(u.used, 0) ELSE 0 END) AS exp30, " +
            "SUM(CASE WHEN r.status='未使用' AND r.expiry_date != '' AND r.expiry_date < ? THEN r.qty - COALESCE(u.used, 0) ELSE 0 END) AS expired " +
            'FROM device_streams s JOIN device_records r ON r.stream_id = s.id ' +
            'LEFT JOIN (SELECT record_id, SUM(qty) AS used FROM device_outbounds WHERE deleted_at IS NULL GROUP BY record_id) u ON u.record_id = r.id ' +
            'WHERE s.deleted_at IS NULL AND r.deleted_at IS NULL AND s.center_id IN ' +
            "(SELECT id FROM centers WHERE project_id=? AND deleted_at IS NULL AND archived_at='') GROUP BY s.center_id",
            [d60, d30, today, pid]);
        rows.forEach((r) => {
            stats[r.cid] = { total: intOrZero(r.total_stock), exp60: intOrZero(r.exp60), exp30: intOrZero(r.exp30), expired: intOrZero(r.expired) };
        });
        return { ok: true, centers: centers.map((c) => {
            const st = stats[c.id] || { total: 0, exp60: 0, exp30: 0, expired: 0 };
            return {
                id: c.id, center_no: c.center_no, center_name: c.center_name,
                total_stock: st.total, exp_60: st.exp60, exp_30: st.exp30, expired: st.expired,
            };
        }) };
    });

    API.get('/api/projects/:pid/device-inventory-overview', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const cid = ctx.query.center_id ? Number(ctx.query.center_id) : null;
        if (cid != null) D.getCenter(cid, pid);
        let centerWhere = 'c.project_id=? AND c.deleted_at IS NULL';
        const centerParams = [pid];
        if (cid == null) centerWhere += " AND c.archived_at=''";
        else { centerWhere += ' AND c.id=?'; centerParams.push(cid); }
        const centers = DB.q('SELECT c.* FROM centers c WHERE ' + centerWhere + ' ORDER BY CAST(c.center_no AS INTEGER) ASC, c.id ASC', centerParams);
        const today = todayISO();
        const lead = notifyDeviceLead(pid);
        const leadUntil = addDaysToToday(lead);
        const rows = DB.q(
            'SELECT s.center_id AS cid, s.id AS sid, s.seq AS seq, s.name AS sname, ' +
            'r.spec_model AS model, r.status AS status, r.expiry_date AS expiry, r.qty AS qty, COALESCE(u.used, 0) AS used ' +
            'FROM device_streams s JOIN device_records r ON r.stream_id = s.id ' +
            'LEFT JOIN (SELECT record_id, SUM(qty) AS used FROM device_outbounds WHERE deleted_at IS NULL GROUP BY record_id) u ON u.record_id = r.id ' +
            'WHERE s.deleted_at IS NULL AND r.deleted_at IS NULL AND s.center_id IN (SELECT c.id FROM centers c WHERE ' + centerWhere + ')',
            centerParams);
        const byCenter = {};
        rows.forEach((r) => {
            const groups = byCenter[r.cid] = byCenter[r.cid] || {};
            let g = groups[r.sid];
            if (!g) {
                g = groups[r.sid] = {
                    id: r.sid, seq: r.seq || 0, name: r.sname, total: 0, exp60: 0, expired: 0, models: {}, lead_days: lead,
                };
            }
            if (r.status !== '未使用') return;
            const qty = intOrZero(r.qty) - intOrZero(r.used);
            if (qty <= 0) return;
            g.total += qty;
            const exp = r.expiry || '';
            if (exp) {
                if (exp < today) g.expired += qty;
                if (exp < leadUntil) g.exp60 += qty;
            }
            const key = r.model || '（未填写型号）';
            g.models[key] = (g.models[key] || 0) + qty;
        });
        const items = centers.map((c) => {
            const groups = Object.values(byCenter[c.id] || {}).sort((a, b) => (a.seq - b.seq) || (a.id - b.id));
            return {
                id: c.id, center_no: c.center_no, center_name: c.center_name,
                streams: groups.map((g) => ({
                    id: g.id, name: g.name, total: g.total, exp60: g.exp60, expired: g.expired,
                    models: Object.keys(g.models).map((k) => ({ model: k, stock: g.models[k] })),
                    lead_days: lead,
                })),
            };
        });
        return { ok: true, centers: items, lead_days: lead };
    });

    API.get('/api/centers/:cid/device-streams', (ctx) => {
        const c = D.getCenter(ctx.params.cid);
        const rows = DB.q('SELECT * FROM device_streams WHERE center_id=? AND deleted_at IS NULL ORDER BY seq ASC, id ASC', [c.id]);
        return {
            ok: true, streams: rows.map(rowToDeviceStream),
            groups: D.projectGroups(c.project_id).map((g) => g.name),
        };
    });
    API.post('/api/centers/:cid/device-streams', (ctx) => {
        const c = D.getCenter(ctx.params.cid);
        const b = ctx.body || {};
        const name = trim(b.name);
        if (!name) throw new API.Error(400, '流水名称不能为空');
        const rd = reminderDays(b.reminder_days, 60);
        const maxSeq = intOrZero(DB.scalar('SELECT MAX(seq) AS m FROM device_streams WHERE center_id=? AND deleted_at IS NULL', [c.id]));
        const r = DB.run('INSERT INTO device_streams (center_id, name, reminder_days, seq, created_at) VALUES (?,?,?,?,?)',
            [c.id, name, rd, maxSeq + 1, nowTs()]);
        return { ok: true, stream: rowToDeviceStream(DB.q1('SELECT * FROM device_streams WHERE id=?', [r.lastId])) };
    });
    API.put('/api/device-streams/:sid', (ctx) => {
        const stream = getStreamOr404(ctx.params.sid);
        const b = ctx.body || {};
        let touched = false;
        if (has(b, 'name')) {
            const name = trim(b.name);
            if (!name) throw new API.Error(400, '流水名称不能为空');
            DB.run('UPDATE device_streams SET name=? WHERE id=? AND deleted_at IS NULL', [name, stream.id]);
            touched = true;
        }
        if (has(b, 'group_name')) {
            const groupName = trim(b.group_name);
            if (groupName) {
                const pid = DB.scalar('SELECT project_id FROM centers WHERE id=?', [stream.center_id]);
                if (!D.groupByName(pid, groupName)) throw new API.Error(400, '组别不在项目方案分组中，请先在项目配置添加');
            }
            DB.run('UPDATE device_streams SET group_name=? WHERE id=? AND deleted_at IS NULL', [groupName, stream.id]);
            touched = true;
        }
        if (has(b, 'reminder_days')) {
            DB.run('UPDATE device_streams SET reminder_days=? WHERE id=? AND deleted_at IS NULL',
                [reminderDays(b.reminder_days, stream.reminder_days), stream.id]);
            touched = true;
        }
        if (!touched) throw new API.Error(400, '没有要更新的内容');
        return { ok: true, stream: rowToDeviceStream(DB.q1('SELECT * FROM device_streams WHERE id=?', [stream.id])) };
    });
    API.del('/api/device-streams/:sid', (ctx) => {
        getStreamOr404(ctx.params.sid);
        if (deviceHasReturnedPacks('record_id IN (SELECT id FROM device_records WHERE stream_id=? AND deleted_at IS NULL)', [ctx.params.sid])) {
            throw new API.Error(400, '本流水有空包装已回收，请先在「空包装记录」撤销对应回收记录');
        }
        D.softDeleteTree('device_streams', [ctx.params.sid]);
        return { ok: true, deleted: true };
    });

    API.get('/api/device-streams/:sid/records', (ctx) => {
        getStreamOr404(ctx.params.sid);
        const rows = DB.q('SELECT r.* FROM device_records r WHERE r.stream_id=? AND r.deleted_at IS NULL ORDER BY r.id DESC', [ctx.params.sid]);
        return { ok: true, records: attachDeviceOutbounds(rows.map(rowToDeviceRecord)) };
    });
    API.post('/api/device-streams/:sid/records', (ctx) => {
        getStreamOr404(ctx.params.sid);
        const [data, err] = deviceRecordPayload(ctx.body || {});
        if (err) throw new API.Error(400, err);
        const r = DB.run(
            'INSERT INTO device_records (stream_id, inbound_date, spec_model, batch_no, serial_no, expiry_date, qty, status, note, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
            [ctx.params.sid, data.inbound_date, data.spec_model, data.batch_no, data.serial_no, data.expiry_date, data.qty, '未使用', data.note, nowTs()]);
        return { ok: true, record: rowToDeviceRecord(DB.q1('SELECT * FROM device_records WHERE id=?', [r.lastId])) };
    });
    API.post('/api/device-streams/:sid/records/batch', (ctx) => {
        getStreamOr404(ctx.params.sid);
        const data = ctx.body || {};
        const specModel = trim(data.spec_model);
        if (!specModel) throw new API.Error(400, '器械规格/型号不能为空');
        const inboundDate = asDate(data.inbound_date) || '';
        if (!inboundDate) throw new API.Error(400, '请选择入库日期');
        const expiryDate = asDate(data.expiry_date) || '';
        if (!expiryDate) throw new API.Error(400, '请选择有效期');
        const qty = drugInt(data.quantity, 0);
        if (qty < 1 || qty > 999) throw new API.Error(400, '数量必须为 1~999 的正整数');
        const mode = trim(data.mode || 'unit');
        if (mode !== 'unit' && mode !== 'merged') throw new API.Error(400, '入库方式无效');
        const batchNo = trim(data.batch_no), serialNo = trim(data.serial_no), note = trim(data.note);
        const ts = nowTs();
        DB.tx(() => {
            const count = mode === 'merged' ? 1 : qty;
            for (let i = 0; i < count; i++) {
                DB.run(
                    'INSERT INTO device_records (stream_id, inbound_date, spec_model, batch_no, serial_no, expiry_date, qty, status, note, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
                    [ctx.params.sid, inboundDate, specModel, batchNo, serialNo, expiryDate, mode === 'merged' ? qty : 1, '未使用', note, ts]);
            }
        });
        return { ok: true, created: qty };
    });
    API.post('/api/device-streams/:sid/records/clear', (ctx) => {
        getStreamOr404(ctx.params.sid);
        if (deviceHasReturnedPacks('record_id IN (SELECT id FROM device_records WHERE stream_id=? AND deleted_at IS NULL)', [ctx.params.sid])) {
            throw new API.Error(400, '本流水有空包装已回收，请先在「空包装记录」撤销对应回收记录');
        }
        const ids = DB.q('SELECT id FROM device_records WHERE stream_id=? AND deleted_at IS NULL', [ctx.params.sid]).map((r) => r.id);
        D.softDeleteTree('device_records', ids);
        return { ok: true, cleared: ids.length };
    });
    API.put('/api/device-records/:rid', (ctx) => {
        const row = DB.q1('SELECT * FROM device_records WHERE id=? AND deleted_at IS NULL', [ctx.params.rid]);
        if (!row) throw new API.Error(404, '记录不存在');
        const [data, err] = deviceRecordPayload(ctx.body || {});
        if (err) throw new API.Error(400, err);
        const used = intOrZero(DB.scalar('SELECT COALESCE(SUM(qty), 0) AS u FROM device_outbounds WHERE record_id=? AND deleted_at IS NULL', [row.id]));
        if (data.qty < used) throw new API.Error(400, '已出库 ' + used + ' 件，数量不能小于该值');
        DB.run(
            'UPDATE device_records SET inbound_date=?, spec_model=?, batch_no=?, serial_no=?, expiry_date=?, qty=?, status=?, note=? WHERE id=?',
            [data.inbound_date, data.spec_model, data.batch_no, data.serial_no, data.expiry_date, data.qty,
             data.qty <= used ? '已使用' : '未使用', data.note, row.id]);
        const r = DB.q1('SELECT * FROM device_records WHERE id=?', [row.id]);
        return { ok: true, record: attachDeviceOutbounds([rowToDeviceRecord(r)])[0] };
    });
    API.del('/api/device-records/:rid', (ctx) => {
        const row = DB.q1('SELECT * FROM device_records WHERE id=? AND deleted_at IS NULL', [ctx.params.rid]);
        if (!row) throw new API.Error(404, '记录不存在');
        if (deviceHasReturnedPacks('record_id=?', [row.id])) {
            throw new API.Error(400, '该入库记录有空包装已回收，请先在「空包装记录」撤销对应回收记录');
        }
        D.softDeleteTree('device_records', [row.id]);
        return { ok: true, deleted: true };
    });
    API.post('/api/device-records/:rid/outbounds', (ctx) => {
        const row = DB.q1('SELECT * FROM device_records WHERE id=? AND deleted_at IS NULL', [ctx.params.rid]);
        if (!row) throw new API.Error(404, '记录不存在');
        const stream = getStreamOr404(row.stream_id);
        const [fields, err] = deviceOutboundPayload(stream, row, ctx.body || {});
        if (err) throw new API.Error(400, err);
        DB.run(
            'INSERT INTO device_outbounds (record_id, kind, use_date, qty, subject_id, empty_pack, doc_no, reason, note, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
            [row.id, fields.kind, fields.use_date, fields.qty, fields.subject_id, fields.empty_pack, fields.doc_no, fields.reason, fields.note, nowTs()]);
        syncDeviceRecordStatus(row);
        const r = DB.q1('SELECT * FROM device_records WHERE id=?', [row.id]);
        return { ok: true, record: attachDeviceOutbounds([rowToDeviceRecord(r)])[0] };
    });
    API.put('/api/device-outbounds/:oid', (ctx) => {
        const ob = DB.q1('SELECT * FROM device_outbounds WHERE id=? AND deleted_at IS NULL', [ctx.params.oid]);
        if (!ob) throw new API.Error(404, '出库记录不存在');
        const row = DB.q1('SELECT * FROM device_records WHERE id=? AND deleted_at IS NULL', [ob.record_id]);
        if (!row) throw new API.Error(404, '记录不存在');
        const stream = getStreamOr404(row.stream_id);
        if (ob.pack_return_id != null) throw new API.Error(400, '该空包装已回收，请先在「空包装记录」撤销对应回收记录');
        const [fields, err] = deviceOutboundPayload(stream, row, ctx.body || {}, ob.id);
        if (err) throw new API.Error(400, err);
        DB.run(
            'UPDATE device_outbounds SET kind=?, use_date=?, qty=?, subject_id=?, empty_pack=?, doc_no=?, reason=?, note=? WHERE id=?',
            [fields.kind, fields.use_date, fields.qty, fields.subject_id, fields.empty_pack, fields.doc_no, fields.reason, fields.note, ob.id]);
        syncDeviceRecordStatus(row);
        const r = DB.q1('SELECT * FROM device_records WHERE id=?', [row.id]);
        return { ok: true, record: attachDeviceOutbounds([rowToDeviceRecord(r)])[0] };
    });
    API.del('/api/device-outbounds/:oid', (ctx) => {
        const ob = DB.q1('SELECT * FROM device_outbounds WHERE id=? AND deleted_at IS NULL', [ctx.params.oid]);
        if (!ob) throw new API.Error(404, '出库记录不存在');
        if (ob.pack_return_id != null) throw new API.Error(400, '该空包装已回收，请先在「空包装记录」撤销对应回收记录');
        const row = DB.q1('SELECT * FROM device_records WHERE id=? AND deleted_at IS NULL', [ob.record_id]);
        if (!row) throw new API.Error(404, '记录不存在');
        D.softDeleteOne('device_outbounds', ob.id);
        syncDeviceRecordStatus(row);
        const r = DB.q1('SELECT * FROM device_records WHERE id=?', [row.id]);
        return { ok: true, record: attachDeviceOutbounds([rowToDeviceRecord(r)])[0] };
    });
    API.post('/api/centers/:cid/device-pack-returns', (ctx) => {
        const c = D.getCenter(ctx.params.cid);
        const data = ctx.body || {};
        const ids = [];
        (data.ids || []).forEach((i) => {
            const v = drugInt(i, null);
            if (v !== null) ids.push(v);
        });
        if (!ids.length) throw new API.Error(400, '请勾选要回收的空包装');
        const retDate = asDate(data.ret_date) || '';
        if (!retDate) throw new API.Error(400, '请填写回收日期');
        const rows = DB.q(
            'SELECT o.* FROM device_outbounds o JOIN device_records r ON r.id=o.record_id JOIN device_streams ds ON ds.id=r.stream_id ' +
            'WHERE o.id IN (' + marks(ids.length) + ') AND ds.center_id=? AND o.deleted_at IS NULL AND r.deleted_at IS NULL AND ds.deleted_at IS NULL',
            [...ids, c.id]);
        if (rows.length !== ids.length) throw new API.Error(400, '部分空包装记录不存在，请刷新后重试');
        rows.forEach((r) => {
            if ((r.kind || 'use') !== 'use' || r.empty_pack !== '有') throw new API.Error(400, '仅「受试者使用 + 空包装=有」的条目可回收');
            if (r.pack_return_id != null) throw new API.Error(400, '勾选中有已回收的记录，请重新勾选');
        });
        const cur = DB.run('INSERT INTO device_pack_returns (center_id, ret_date, track_no, note, created_at) VALUES (?,?,?,?,?)',
            [c.id, retDate, trim(data.track_no), trim(data.note), nowTs()]);
        DB.run('UPDATE device_outbounds SET pack_return_id=? WHERE id IN (' + marks(ids.length) + ') AND deleted_at IS NULL', [cur.lastId, ...ids]);
        return { ok: true, return: rowToDevicePackReturn(DB.q1('SELECT * FROM device_pack_returns WHERE id=?', [cur.lastId])) };
    });
    API.del('/api/device-pack-returns/:rid', (ctx) => {
        const row = DB.q1('SELECT * FROM device_pack_returns WHERE id=? AND deleted_at IS NULL', [ctx.params.rid]);
        if (!row) throw new API.Error(404, '回收记录不存在');
        DB.run('UPDATE device_outbounds SET pack_return_id=NULL WHERE pack_return_id=? AND deleted_at IS NULL', [row.id]);
        D.softDeleteOne('device_pack_returns', row.id);
        return { ok: true };
    });
    API.get('/api/centers/:cid/device-inventory', (ctx) => {
        const c = D.getCenter(ctx.params.cid);
        const streams = DB.q('SELECT * FROM device_streams WHERE center_id=? AND deleted_at IS NULL ORDER BY seq ASC, id ASC', [c.id]);
        const out = streams.map((s) => {
            const rows = DB.q('SELECT r.* FROM device_records r WHERE r.stream_id=? AND r.deleted_at IS NULL ORDER BY r.id DESC', [s.id]);
            return { id: s.id, name: s.name, records: attachDeviceOutbounds(rows.map(rowToDeviceRecord)) };
        });
        const rets = DB.q('SELECT * FROM device_pack_returns WHERE center_id=? AND deleted_at IS NULL ORDER BY ret_date DESC, id DESC', [c.id]);
        return { ok: true, streams: out, pack_returns: rets.map(rowToDevicePackReturn) };
    });

    // ================================================================
    // 药物管理
    // ================================================================
    const DRUG_LOT_STATUS = ['待入库', '已入库'];
    const DRUG_MOV_KINDS = ['dispense', 'return', 'destroy'];
    const DRUG_SRC_TYPES = ['lot', 'loose'];
    const DRUG_RET_DESTS = ['in', 'in_pack', 'return', 'destroy'];
    const DRUG_MOV_SELECT =
        "SELECT m.*, sub.random_no AS s_random, sub.name AS s_name, sub.group_name AS s_group " +
        "FROM drug_movements m LEFT JOIN subjects sub ON sub.id = m.subject_id ";
    const DRUG_PACK_SELECT =
        "SELECT p.*, sub.random_no AS s_random, sub.name AS s_name, sub.group_name AS s_group " +
        "FROM drug_packs p LEFT JOIN subjects sub ON sub.id = p.subject_id ";

    function rowToDrug(r) {
        return {
            id: r.id, center_id: r.center_id, name: r.name || '', spec: r.spec || '',
            alias: r.alias || '', pack_unit: r.pack_unit || '', conv: !!r.conv,
            per_pack: r.per_pack == null ? null : r.per_pack, content_unit: r.content_unit || '',
            reminder_days: r.reminder_days || 0, seq: r.seq || 0,
        };
    }
    function rowToDrugLot(r) {
        return {
            id: r.id, drug_id: r.drug_id, lot: r.lot || '', serial: r.serial || '',
            expiry: r.expiry || '', kit_no: r.kit_no || '', qty: intOrZero(r.qty),
            status: r.status || '', recv_date: r.recv_date || '', note: r.note || '',
        };
    }
    function rowToDrugLoose(r) {
        return {
            id: r.id, batch_id: r.batch_id, drug_id: r.drug_id, lot: r.lot || '',
            expiry: r.expiry || '', qty: intOrZero(r.qty), recv_date: r.recv_date || '',
            src_subject_id: r.src_subject_id == null ? null : r.src_subject_id,
            note: r.note || '', src_mov_id: r.src_mov_id == null ? null : r.src_mov_id,
        };
    }
    function rowToDrugReturn(r) {
        return {
            id: r.id, dest: r.dest || '', qty: intOrZero(r.qty),
            packs: has(r, 'packs') ? intOrZero(r.packs) : 0,
            ret_date: r.ret_date || '', track_no: r.track_no || '', note: r.note || '',
            loose_id: r.loose_id == null ? null : r.loose_id,
        };
    }
    function drugSubjLabel(r) {
        if (!r.subject_id || !has(r, 's_random')) return '';
        let label = [r.s_random, r.s_name].filter(Boolean).join(' · ');
        if (r.s_group) label += '（' + r.s_group + '）';
        return label;
    }
    function rowToDrugPack(r) {
        return {
            id: r.id, drug_id: r.drug_id, qty: intOrZero(r.qty), lot: r.lot || '',
            kit_no: r.kit_no || '', subject_id: r.subject_id == null ? null : r.subject_id,
            subject_label: drugSubjLabel(r), recv_date: r.recv_date || '', note: r.note || '',
            return_id: r.return_id == null ? null : r.return_id,
            src_mov_id: r.src_mov_id == null ? null : r.src_mov_id,
        };
    }
    function rowToDrugPackReturn(r) {
        return {
            id: r.id, drug_id: r.drug_id == null ? null : r.drug_id, ret_date: r.ret_date || '',
            track_no: r.track_no || '', note: r.note || '',
        };
    }
    function rowToDrugMovement(r) {
        return {
            id: r.id, drug_id: r.drug_id, kind: r.kind || '', src_type: r.src_type || '',
            src_id: r.src_id, lot_id: r.lot_id == null ? null : r.lot_id, qty: intOrZero(r.qty),
            mov_date: r.mov_date || '', note: r.note || '', track_no: r.track_no || '',
            subject_id: r.subject_id == null ? null : r.subject_id,
            subject_label: drugSubjLabel(r), win: r.win || '', status: r.status || '',
            ret_date: r.ret_date || '', taken: intOrZero(r.taken), lost: intOrZero(r.lost),
            ret_remain: intOrZero(r.ret_remain), ret_pack: intOrZero(r.ret_pack),
            pack_reason: r.pack_reason || '',
        };
    }
    function getDrugOr404(did) {
        const row = DB.q1('SELECT * FROM drugs WHERE id=? AND deleted_at IS NULL', [did]);
        if (!row) throw new API.Error(404, '药品不存在');
        return row;
    }
    function drugNodeBase(srcType, srcId) {
        const r = srcType === 'loose'
            ? DB.q1('SELECT qty, drug_id FROM drug_loose WHERE id=? AND deleted_at IS NULL', [srcId])
            : DB.q1('SELECT qty, drug_id FROM drug_lots WHERE id=? AND deleted_at IS NULL', [srcId]);
        if (!r) return [null, null];
        return [intOrZero(r.qty), r.drug_id];
    }
    function drugNodeOut(srcType, srcId) {
        return intOrZero(DB.scalar('SELECT COALESCE(SUM(qty), 0) AS s FROM drug_movements WHERE src_type=? AND src_id=? AND deleted_at IS NULL', [srcType, srcId]));
    }
    function drugNodeBack(srcType, srcId) {
        return intOrZero(DB.scalar(
            "SELECT COALESCE(SUM(CASE WHEN rt.dest='in_pack' THEN rt.packs ELSE rt.qty END), 0) AS s " +
            'FROM drug_dispense_returns rt JOIN drug_movements m ON m.id = rt.mov_id ' +
            "WHERE m.src_type=? AND m.src_id=? AND m.deleted_at IS NULL AND rt.dest IN ('in', 'in_pack') " +
            'AND rt.loose_id IS NULL AND rt.deleted_at IS NULL', [srcType, srcId]));
    }
    function drugNodeRemain(srcType, srcId) {
        const [base] = drugNodeBase(srcType, srcId);
        if (base === null) return null;
        return base - drugNodeOut(srcType, srcId) + drugNodeBack(srcType, srcId);
    }
    function drugNodeBackPacks(srcType, srcId) {
        const r = DB.q1(
            "SELECT COALESCE(SUM(rt.packs), 0) AS n, COUNT(*) AS cnt, COALESCE(MAX(rt.ret_date), '') AS last " +
            'FROM drug_dispense_returns rt JOIN drug_movements m ON m.id = rt.mov_id ' +
            "WHERE m.src_type=? AND m.src_id=? AND m.deleted_at IS NULL AND rt.dest='in_pack' AND rt.deleted_at IS NULL",
            [srcType, srcId]);
        return { n: intOrZero(r.n), cnt: intOrZero(r.cnt), last: r.last || '' };
    }
    function drugAvail(srcType, srcId, editMid) {
        let remain = drugNodeRemain(srcType, srcId);
        if (remain === null) return null;
        if (editMid) {
            const r = DB.q1('SELECT qty FROM drug_movements WHERE id=? AND deleted_at IS NULL', [editMid]);
            if (r) remain += intOrZero(r.qty);
        }
        return remain;
    }
    function drugReturnsOf(mid) {
        return DB.q('SELECT * FROM drug_dispense_returns WHERE mov_id=? AND deleted_at IS NULL ORDER BY id ASC', [mid]);
    }
    function drugRetPending(midRow) {
        const used = intOrZero(DB.scalar('SELECT COALESCE(SUM(qty), 0) AS s FROM drug_dispense_returns WHERE mov_id=? AND deleted_at IS NULL', [midRow.id]));
        return intOrZero(midRow.ret_remain) - used;
    }
    function drugPerOf(srcType, drugRow) {
        return (srcType === 'lot' && drugRow.conv) ? intOrZero(drugRow.per_pack) : 1;
    }
    function readDrugFields(centerId, data, editId) {
        const name = trim(data.name), spec = trim(data.spec), packUnit = trim(data.pack_unit);
        if (!name) return [null, '请填写药品名称'];
        if (!spec) return [null, '请填写规格 / 剂型'];
        if (!packUnit) return [null, '请填写计量单位'];
        const conv = data.conv ? 1 : 0;
        const perPack = conv ? drugInt(data.per_pack, 0) : null;
        const contentUnit = conv ? trim(data.content_unit) : '';
        if (conv && perPack <= 0) return [null, '勾选了包装换算，请填写「每单位含」'];
        const dup = DB.q1('SELECT id FROM drugs WHERE center_id=? AND name=? AND spec=? AND deleted_at IS NULL AND id<>?',
            [centerId, name, spec, editId || 0]);
        if (dup) return [null, '已存在同名同规格的药品流水'];
        return [{
            name, spec, alias: trim(data.alias), pack_unit: packUnit, conv, per_pack: perPack,
            content_unit: contentUnit, reminder_days: reminderDays(data.reminder_days, 60),
        }, null];
    }
    function readLotFields(data) {
        const expiry = asDate(data.expiry) || '';
        if (!expiry) return [null, '请填写有效期'];
        const qty = drugInt(data.qty, 0);
        if (qty <= 0) return [null, '入库数量需大于 0'];
        if (qty > 99999) return [null, '入库数量过大'];
        let status = trim(data.status || '已入库');
        if (!DRUG_LOT_STATUS.includes(status)) status = '已入库';
        return [{
            lot: trim(data.lot), serial: trim(data.serial), expiry, kit_no: trim(data.kit_no),
            qty, status, recv_date: asDate(data.recv_date) || '', note: trim(data.note),
        }, null];
    }
    function readMovementFields(drugRow, data, editMid) {
        const kind = trim(data.kind);
        if (!DRUG_MOV_KINDS.includes(kind)) return [null, '出库类型无效'];
        const srcType = trim(data.src_type);
        if (!DRUG_SRC_TYPES.includes(srcType)) return [null, '来源类型无效'];
        const srcId = drugInt(data.src_id, 0);
        const [baseQty, nodeDrugId] = drugNodeBase(srcType, srcId);
        if (baseQty === null || nodeDrugId !== drugRow.id) return [null, '来源节点无效'];
        const avail = drugAvail(srcType, srcId, editMid);
        const qty = drugInt(data.qty, 0);
        if (qty <= 0) return [null, '数量需大于 0'];
        if (qty > avail) {
            const unit = srcType === 'lot' ? drugRow.pack_unit : (drugRow.content_unit || '片');
            return [null, '超过本行可出库数量（' + avail + ' ' + unit + '）'];
        }
        const movDate = asDate(data.mov_date) || '';
        if (!movDate) return [null, '请填写日期'];
        const fields = {
            kind, src_type: srcType, src_id: srcId, lot_id: srcType === 'lot' ? srcId : null,
            qty, mov_date: movDate, note: trim(data.note), track_no: trim(data.track_no),
        };
        if (kind !== 'dispense') return [fields, null];
        const rawSub = data.subject_id;
        if (!rawSub) return [null, '请选择受试者'];
        const sub = DB.q1(
            'SELECT s.id, s.random_no, s.name, s.group_name FROM subjects s JOIN centers c ON c.id = s.center_id ' +
            'WHERE s.id=? AND c.id=? AND s.deleted_at IS NULL', [rawSub, drugRow.center_id]);
        if (!sub) return [null, '请选择本中心的正式受试者'];
        let status = trim(data.status || '使用中');
        if (status !== '使用中' && status !== '已返还') status = '使用中';
        fields.subject_id = drugInt(rawSub, 0);
        fields.win = trim(data.win);
        fields.status = status;
        if (status === '使用中') {
            Object.assign(fields, {
                ret_date: '', taken: 0, lost: 0, ret_remain: 0, ret_pack: 0, pack_reason: '', pack_qty: 0,
            });
            return [fields, null];
        }
        const per = drugPerOf(srcType, drugRow);
        const minQty = qty * per;
        const mu = (srcType === 'lot' && drugRow.conv) ? (drugRow.content_unit || '片') : drugRow.pack_unit;
        const retDate = asDate(data.ret_date) || '';
        if (!retDate) return [null, '已返还请填写返还日期'];
        const taken = drugInt(data.taken, 0), lost = drugInt(data.lost, 0), retRemain = drugInt(data.ret_remain, 0);
        if (taken < 0 || lost < 0 || retRemain < 0) return [null, '服用 / 遗失 / 返还剩余不能为负'];
        if (taken + lost + retRemain !== minQty) return [null, '服用+遗失+返还剩余须等于发药折算（' + minQty + ' ' + mu + '）'];
        let used = 0;
        if (editMid) used = intOrZero(DB.scalar('SELECT COALESCE(SUM(qty), 0) AS s FROM drug_dispense_returns WHERE mov_id=? AND deleted_at IS NULL', [editMid]));
        if (used > minQty) return [null, '返还剩余小于已处置数量，请先撤销部分处置记录'];
        Object.assign(fields, { ret_date: retDate, taken, lost, ret_remain: retRemain });
        if (srcType !== 'lot') {
            const packQty = drugInt(data.pack_qty, 0);
            if (packQty < 0) return [null, '空包装数不能为负'];
            Object.assign(fields, { ret_pack: 0, pack_reason: '', pack_qty: packQty });
            return [fields, null];
        }
        const retPack = drugInt(data.ret_pack, 0);
        if (retPack < 0 || retPack > qty) return [null, '返还包装数需在 0~' + qty + ' ' + drugRow.pack_unit];
        if (retPack < qty) {
            const reason = trim(data.pack_reason);
            if (!reason) return [null, '有 ' + (qty - retPack) + ' ' + drugRow.pack_unit + ' 包装未返还，请填写原因'];
            fields.pack_reason = reason;
        } else fields.pack_reason = '';
        fields.ret_pack = retPack;
        const packQty = drugInt(data.pack_qty, 0);
        if (packQty < 0 || packQty > retPack) return [null, '空包装数需在 0~' + retPack + ' ' + drugRow.pack_unit + '（不超过返还包装数）'];
        fields.pack_qty = packQty;
        return [fields, null];
    }
    function syncDispensePack(drugRow, fields, mid) {
        const cur = DB.q1('SELECT * FROM drug_packs WHERE src_mov_id=? AND deleted_at IS NULL', [mid]);
        if (cur && cur.return_id != null) return;
        const packQty = intOrZero(fields.pack_qty);
        if (packQty <= 0) {
            if (cur) D.softDeleteOne('drug_packs', cur.id);
            return;
        }
        let lotNo = '', kitNo = '';
        if (fields.src_type === 'lot') {
            const src = DB.q1('SELECT lot, kit_no FROM drug_lots WHERE id=? AND deleted_at IS NULL', [fields.src_id]);
            if (src) { lotNo = src.lot || ''; kitNo = src.kit_no || ''; }
        } else {
            const pool = DB.q1('SELECT lot FROM drug_loose WHERE id=? AND deleted_at IS NULL', [fields.src_id]);
            if (pool) lotNo = pool.lot || '';
        }
        const subjectId = fields.subject_id == null ? null : fields.subject_id;
        const recvDate = fields.ret_date || '';
        if (!cur) {
            DB.run(
                'INSERT INTO drug_packs (center_id, drug_id, qty, lot, kit_no, subject_id, recv_date, note, src_mov_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
                [drugRow.center_id, drugRow.id, packQty, lotNo, kitNo, subjectId, recvDate, '', mid, nowTs()]);
        } else {
            DB.run(
                'UPDATE drug_packs SET drug_id=?, qty=?, lot=?, kit_no=?, subject_id=?, recv_date=? WHERE id=? AND deleted_at IS NULL',
                [drugRow.id, packQty, lotNo, kitNo, subjectId, recvDate, cur.id]);
        }
    }

    API.get('/api/centers/:cid/drugs', (ctx) => {
        const c = D.getCenter(ctx.params.cid);
        const rows = DB.q('SELECT * FROM drugs WHERE center_id=? AND deleted_at IS NULL ORDER BY seq ASC, id ASC', [c.id]);
        return { ok: true, drugs: rows.map(rowToDrug) };
    });
    API.post('/api/centers/:cid/drugs', (ctx) => {
        const c = D.getCenter(ctx.params.cid);
        const [fields, err] = readDrugFields(c.id, ctx.body || {});
        if (err) throw new API.Error(400, err);
        const maxSeq = intOrZero(DB.scalar('SELECT MAX(seq) AS m FROM drugs WHERE center_id=? AND deleted_at IS NULL', [c.id]));
        const r = DB.run(
            'INSERT INTO drugs (center_id, name, spec, alias, pack_unit, conv, per_pack, content_unit, reminder_days, seq, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
            [c.id, fields.name, fields.spec, fields.alias, fields.pack_unit, fields.conv, fields.per_pack, fields.content_unit, fields.reminder_days, maxSeq + 1, nowTs()]);
        return { ok: true, drug: rowToDrug(DB.q1('SELECT * FROM drugs WHERE id=?', [r.lastId])) };
    });
    API.put('/api/drugs/:did', (ctx) => {
        const drug = getDrugOr404(ctx.params.did);
        const [fields, err] = readDrugFields(drug.center_id, ctx.body || {}, drug.id);
        if (err) throw new API.Error(400, err);
        const unitChanged = fields.pack_unit !== drug.pack_unit || fields.conv !== (drug.conv ? 1 : 0) ||
            (fields.per_pack || 0) !== (drug.per_pack || 0) || fields.content_unit !== (drug.content_unit || '');
        if (unitChanged) {
            const used = intOrZero(DB.scalar('SELECT COUNT(*) AS n FROM drug_movements WHERE drug_id=? AND deleted_at IS NULL', [drug.id]));
            if (used) throw new API.Error(400, '该药品已有出库记录，计量单位组不可修改');
        }
        DB.run(
            'UPDATE drugs SET name=?, spec=?, alias=?, pack_unit=?, conv=?, per_pack=?, content_unit=?, reminder_days=? WHERE id=? AND deleted_at IS NULL',
            [fields.name, fields.spec, fields.alias, fields.pack_unit, fields.conv, fields.per_pack, fields.content_unit, fields.reminder_days, drug.id]);
        return { ok: true, drug: rowToDrug(getDrugOr404(drug.id)) };
    });
    API.del('/api/drugs/:did', (ctx) => {
        const drug = getDrugOr404(ctx.params.did);
        const n = intOrZero(DB.scalar(
            'SELECT (SELECT COUNT(*) FROM drug_lots WHERE drug_id=? AND deleted_at IS NULL) ' +
            '+ (SELECT COUNT(*) FROM drug_loose WHERE drug_id=? AND deleted_at IS NULL) ' +
            '+ (SELECT COUNT(*) FROM drug_packs WHERE drug_id=? AND deleted_at IS NULL) AS n',
            [drug.id, drug.id, drug.id]));
        if (n) throw new API.Error(400, '该药品流水下还有批次、散片库存或空包装，请先清空');
        D.softDeleteOne('drugs', drug.id);
        return { ok: true };
    });
    API.post('/api/drugs/:did/records/clear', (ctx) => {
        const drug = getDrugOr404(ctx.params.did);
        const batch = D.newBatch();
        const ts = nowTs();
        let cleared = 0;
        cleared += softDeleteRows('drug_dispense_returns',
            'mov_id IN (SELECT id FROM drug_movements WHERE drug_id=? AND deleted_at IS NULL)', [drug.id], batch, ts);
        cleared += softDeleteRows('drug_loose', 'drug_id=?', [drug.id], batch, ts);
        cleared += softDeleteRows('drug_movements', 'drug_id=?', [drug.id], batch, ts);
        cleared += softDeleteRows('drug_lots', 'drug_id=?', [drug.id], batch, ts);
        cleared += softDeleteRows('drug_packs', 'drug_id=?', [drug.id], batch, ts);
        cleared += softDeleteRows('drug_pack_returns', 'drug_id=?', [drug.id], batch, ts);
        return { ok: true, cleared };
    });
    API.get('/api/drugs/:did/stock', (ctx) => {
        const drug = getDrugOr404(ctx.params.did);
        const lots = DB.q('SELECT * FROM drug_lots WHERE drug_id=? AND deleted_at IS NULL ORDER BY recv_date ASC, id ASC', [drug.id]);
        const loose = DB.q('SELECT * FROM drug_loose WHERE drug_id=? AND deleted_at IS NULL ORDER BY id ASC', [drug.id]);
        const movs = DB.q(DRUG_MOV_SELECT + 'WHERE m.drug_id=? AND m.deleted_at IS NULL ORDER BY m.mov_date ASC, m.id ASC', [drug.id]);
        const rets = DB.q('SELECT * FROM drug_dispense_returns WHERE deleted_at IS NULL ORDER BY id ASC');
        const byMov = {};
        rets.forEach((r) => { (byMov[r.mov_id] = byMov[r.mov_id] || []).push(rowToDrugReturn(r)); });
        const movements = movs.map((m) => {
            const item = rowToDrugMovement(m);
            item.ret = byMov[m.id] || [];
            item.ret_pending = drugRetPending(m);
            return item;
        });
        const lotItems = lots.map((r) => {
            const item = rowToDrugLot(r);
            item.remain = drugNodeRemain('lot', r.id) || 0;
            item.back_packs = drugNodeBackPacks('lot', r.id);
            return item;
        });
        const looseItems = loose.map((r) => {
            const item = rowToDrugLoose(r);
            item.remain = drugNodeRemain('loose', r.id) || 0;
            return item;
        });
        return { ok: true, drug: rowToDrug(getDrugOr404(drug.id)), lots: lotItems, loose: looseItems, movements };
    });
    API.post('/api/drugs/:did/lots', (ctx) => {
        const drug = getDrugOr404(ctx.params.did);
        const [fields, err] = readLotFields(ctx.body || {});
        if (err) throw new API.Error(400, err);
        const maxSeq = intOrZero(DB.scalar('SELECT MAX(seq) AS m FROM drug_lots WHERE drug_id=? AND deleted_at IS NULL', [drug.id]));
        const r = DB.run(
            'INSERT INTO drug_lots (drug_id, lot, serial, expiry, kit_no, qty, status, recv_date, note, seq, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
            [drug.id, fields.lot, fields.serial, fields.expiry, fields.kit_no, fields.qty, fields.status, fields.recv_date, fields.note, maxSeq + 1, nowTs()]);
        return { ok: true, lot: rowToDrugLot(DB.q1('SELECT * FROM drug_lots WHERE id=?', [r.lastId])) };
    });
    API.put('/api/drug-lots/:lid', (ctx) => {
        const row = DB.q1('SELECT * FROM drug_lots WHERE id=? AND deleted_at IS NULL', [ctx.params.lid]);
        if (!row) throw new API.Error(404, '批次不存在');
        const [fields, err] = readLotFields(ctx.body || {});
        if (err) throw new API.Error(400, err);
        const minQty = drugNodeOut('lot', row.id) - drugNodeBack('lot', row.id);
        if (fields.qty < minQty) throw new API.Error(400, '入库数量不得小于已消耗量（' + minQty + '）');
        DB.run('UPDATE drug_lots SET lot=?, serial=?, expiry=?, kit_no=?, qty=?, status=?, recv_date=?, note=? WHERE id=? AND deleted_at IS NULL',
            [fields.lot, fields.serial, fields.expiry, fields.kit_no, fields.qty, fields.status, fields.recv_date, fields.note, row.id]);
        return { ok: true, lot: rowToDrugLot(DB.q1('SELECT * FROM drug_lots WHERE id=?', [row.id])) };
    });
    API.del('/api/drug-lots/:lid', (ctx) => {
        const row = DB.q1('SELECT * FROM drug_lots WHERE id=? AND deleted_at IS NULL', [ctx.params.lid]);
        if (!row) throw new API.Error(404, '批次不存在');
        if (drugNodeOut('lot', row.id) > 0) throw new API.Error(400, '该批次已有出库记录，请先删除其出库记录');
        if (DB.q1('SELECT 1 FROM drug_loose WHERE batch_id=? AND deleted_at IS NULL', [row.id])) {
            throw new API.Error(400, '该批次已有散片池，请先在对应处置明细中撤销全部「入库」');
        }
        D.softDeleteOne('drug_lots', row.id);
        return { ok: true };
    });
    API.del('/api/drug-loose/:loose_id', (ctx) => {
        const lo = DB.q1('SELECT * FROM drug_loose WHERE id=? AND deleted_at IS NULL', [ctx.params.loose_id]);
        if (!lo) throw new API.Error(404, '散片池不存在');
        if (drugNodeOut('loose', lo.id) > 0) throw new API.Error(400, '该散片池已有出库记录，请先删除其出库记录');
        if (DB.q1('SELECT 1 FROM drug_dispense_returns WHERE loose_id=? AND deleted_at IS NULL', [lo.id])) {
            throw new API.Error(400, '该散片池由发药返还「入库」累计生成，请在对应处置明细中逐笔撤销');
        }
        D.softDeleteOne('drug_loose', lo.id);
        return { ok: true };
    });

    API.post('/api/drugs/:did/movements', (ctx) => {
        const drugRow = getDrugOr404(ctx.params.did);
        const [fields, err] = readMovementFields(drugRow, ctx.body || {});
        if (err) throw new API.Error(400, err);
        const cur = DB.run(
            'INSERT INTO drug_movements (drug_id, kind, src_type, src_id, lot_id, qty, mov_date, note, track_no, subject_id, win, status, ret_date, taken, lost, ret_remain, ret_pack, pack_reason, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
            [drugRow.id, fields.kind, fields.src_type, fields.src_id, fields.lot_id != null ? fields.lot_id : null,
             fields.qty, fields.mov_date, fields.note, fields.track_no,
             fields.subject_id != null ? fields.subject_id : null, fields.win || '', fields.status || '',
             fields.ret_date || '', fields.taken || 0, fields.lost || 0, fields.ret_remain || 0,
             fields.ret_pack || 0, fields.pack_reason || '', nowTs()]);
        if (fields.kind === 'dispense') syncDispensePack(drugRow, fields, cur.lastId);
        const r = DB.q1(DRUG_MOV_SELECT + 'WHERE m.id=?', [cur.lastId]);
        const item = rowToDrugMovement(r);
        item.ret = [];
        return { ok: true, movement: item };
    });
    API.put('/api/drug-movements/:mid', (ctx) => {
        const row = DB.q1('SELECT * FROM drug_movements WHERE id=? AND deleted_at IS NULL', [ctx.params.mid]);
        if (!row) throw new API.Error(404, '出库记录不存在');
        const drugRow = getDrugOr404(row.drug_id);
        const [fields, err] = readMovementFields(drugRow, ctx.body || {}, row.id);
        if (err) throw new API.Error(400, err);
        if (fields.kind !== row.kind) throw new API.Error(400, '不可变更出库类型');
        DB.run(
            'UPDATE drug_movements SET src_type=?, src_id=?, lot_id=?, qty=?, mov_date=?, note=?, track_no=?, subject_id=?, win=?, status=?, ret_date=?, taken=?, lost=?, ret_remain=?, ret_pack=?, pack_reason=? WHERE id=? AND deleted_at IS NULL',
            [fields.src_type, fields.src_id, fields.lot_id != null ? fields.lot_id : null, fields.qty,
             fields.mov_date, fields.note, fields.track_no,
             fields.subject_id != null ? fields.subject_id : null, fields.win || '', fields.status || '',
             fields.ret_date || '', fields.taken || 0, fields.lost || 0, fields.ret_remain || 0,
             fields.ret_pack || 0, fields.pack_reason || '', row.id]);
        if (fields.kind === 'dispense') syncDispensePack(drugRow, fields, row.id);
        const r = DB.q1(DRUG_MOV_SELECT + 'WHERE m.id=?', [row.id]);
        const item = rowToDrugMovement(r);
        item.ret = drugReturnsOf(row.id).map(rowToDrugReturn);
        return { ok: true, movement: item };
    });
    API.del('/api/drug-movements/:mid', (ctx) => {
        const row = DB.q1('SELECT * FROM drug_movements WHERE id=? AND deleted_at IS NULL', [ctx.params.mid]);
        if (!row) throw new API.Error(404, '出库记录不存在');
        if (drugReturnsOf(row.id).length) throw new API.Error(400, '该发药已有返还处置记录，请先逐笔撤销处置，再删除发药');
        if (row.kind === 'dispense' && row.status === '已返还' && drugRetPending(row) > 0) {
            throw new API.Error(400, '仍有待处置数量，请先处置或撤销后再删除');
        }
        const autoPack = DB.q1('SELECT * FROM drug_packs WHERE src_mov_id=? AND deleted_at IS NULL', [row.id]);
        if (autoPack && autoPack.return_id != null) throw new API.Error(400, '该发药登记的空包装已回收，请先撤销对应回收记录');
        const batch = D.newBatch();
        D.softDeleteOne('drug_movements', row.id, batch);
        if (autoPack) D.softDeleteOne('drug_packs', autoPack.id, batch);
        return { ok: true };
    });
    API.post('/api/drug-movements/:mid/returns', (ctx) => {
        const row = DB.q1('SELECT * FROM drug_movements WHERE id=? AND deleted_at IS NULL', [ctx.params.mid]);
        if (!row) throw new API.Error(404, '出库记录不存在');
        if (row.kind !== 'dispense') throw new API.Error(400, '仅发药行可登记返还处置');
        if (row.status !== '已返还') throw new API.Error(400, '该发药尚未登记返还');
        const data = ctx.body || {};
        const dest = trim(data.dest);
        if (!DRUG_RET_DESTS.includes(dest)) throw new API.Error(400, '处置去向无效');
        const drugRow = getDrugOr404(row.drug_id);
        const pending = drugRetPending(row);
        if (pending <= 0) throw new API.Error(400, '返还剩余已全部处置');
        const mu = (row.src_type === 'lot' && drugRow.conv) ? (drugRow.content_unit || '片') : drugRow.pack_unit;
        let qty = drugInt(data.qty, 0);
        if (qty <= 0) throw new API.Error(400, '数量需大于 0');
        let packsQty = 0;
        if (dest === 'in_pack') {
            const per = intOrZero(drugRow.per_pack);
            if (row.src_type !== 'lot' || !drugRow.conv || per <= 0) {
                throw new API.Error(400, '「入库-完整包装」只适用于可拆零药品、来源为批次的发药返还');
            }
            packsQty = qty;
            qty = packsQty * per;
            if (qty > pending) {
                throw new API.Error(400, '补 ' + packsQty + ' ' + drugRow.pack_unit + ' = ' + qty + ' ' + mu + '，超过待处置 ' + pending + ' ' + mu);
            }
        } else if (qty > pending) {
            throw new API.Error(400, '超过待处置数量（' + pending + ' ' + mu + '）');
        }
        const retDate = asDate(data.ret_date) || '';
        if (!retDate) throw new API.Error(400, '请填写日期');
        const trackNo = dest === 'return' ? trim(data.track_no) : '';
        let looseId = null;
        if (dest === 'in' && row.src_type === 'lot' && drugRow.conv) {
            const src = DB.q1('SELECT * FROM drug_lots WHERE id=? AND deleted_at IS NULL', [row.src_id]);
            if (!src) throw new API.Error(400, '来源批次不存在');
            const pool = DB.q1('SELECT id FROM drug_loose WHERE batch_id=? AND deleted_at IS NULL ORDER BY id LIMIT 1', [src.id]);
            if (pool) {
                DB.run('UPDATE drug_loose SET qty = qty + ? WHERE id=?', [qty, pool.id]);
                looseId = pool.id;
            } else {
                const cur = DB.run(
                    'INSERT INTO drug_loose (batch_id, drug_id, lot, expiry, qty, recv_date, src_subject_id, note, src_mov_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
                    [src.id, row.drug_id, src.lot || '', src.expiry || '', qty, retDate, null, '', row.id, nowTs()]);
                looseId = cur.lastId;
            }
        }
        const cur = DB.run(
            'INSERT INTO drug_dispense_returns (mov_id, dest, qty, packs, ret_date, track_no, note, loose_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
            [row.id, dest, qty, packsQty, retDate, trackNo, trim(data.note), looseId, nowTs()]);
        return { ok: true, return: rowToDrugReturn(DB.q1('SELECT * FROM drug_dispense_returns WHERE id=?', [cur.lastId])) };
    });
    API.del('/api/drug-returns/:rid', (ctx) => {
        const row = DB.q1('SELECT * FROM drug_dispense_returns WHERE id=? AND deleted_at IS NULL', [ctx.params.rid]);
        if (!row) throw new API.Error(404, '处置记录不存在');
        if (row.loose_id) {
            const lo = DB.q1('SELECT * FROM drug_loose WHERE id=? AND deleted_at IS NULL', [row.loose_id]);
            if (lo) {
                const remain = drugNodeRemain('loose', lo.id);
                if (remain === null || remain < intOrZero(row.qty)) {
                    throw new API.Error(400, '散片池剩余不足，该笔入库已被消耗，无法撤销');
                }
                const newQty = intOrZero(lo.qty) - intOrZero(row.qty);
                if (newQty <= 0 && drugNodeOut('loose', lo.id) === 0) D.softDeleteOne('drug_loose', lo.id);
                else DB.run('UPDATE drug_loose SET qty=? WHERE id=? AND deleted_at IS NULL', [newQty, lo.id]);
            }
        } else if (row.dest === 'in_pack') {
            const m = DB.q1('SELECT src_type, src_id FROM drug_movements WHERE id=?', [row.mov_id]);
            if (m) {
                const remain = drugNodeRemain(m.src_type, m.src_id);
                if (remain !== null && remain < intOrZero(row.packs)) {
                    throw new API.Error(400, '批次剩余不足，该笔补回的整包装已再发出，无法撤销');
                }
            }
        }
        D.softDeleteOne('drug_dispense_returns', row.id);
        return { ok: true };
    });

    function drugPackFields(cid, data) {
        const drugId = drugInt(data.drug_id, 0);
        const drug = DB.q1('SELECT id FROM drugs WHERE id=? AND center_id=? AND deleted_at IS NULL', [drugId, cid]);
        if (!drug) return [null, '请选择药品'];
        const qty = drugInt(data.qty, 0);
        if (qty <= 0) return [null, '数量需大于 0'];
        const recvDate = asDate(data.recv_date) || '';
        if (!recvDate) return [null, '请填写带回日期'];
        return [{
            drug_id: drugId, qty, recv_date: recvDate, lot: trim(data.lot), kit_no: trim(data.kit_no),
            subject_id: drugInt(data.subject_id, 0) || null, note: trim(data.note),
        }, null];
    }
    API.get('/api/centers/:cid/packs', (ctx) => {
        const c = D.getCenter(ctx.params.cid);
        const packs = DB.q(DRUG_PACK_SELECT + 'WHERE p.center_id=? AND p.deleted_at IS NULL ORDER BY p.return_id IS NOT NULL, p.recv_date ASC, p.id ASC', [c.id]);
        const rets = DB.q('SELECT * FROM drug_pack_returns WHERE center_id=? AND deleted_at IS NULL ORDER BY ret_date ASC, id ASC', [c.id]);
        return { ok: true, packs: packs.map(rowToDrugPack), returns: rets.map(rowToDrugPackReturn) };
    });
    API.post('/api/centers/:cid/packs', (ctx) => {
        const c = D.getCenter(ctx.params.cid);
        const [fields, err] = drugPackFields(c.id, ctx.body || {});
        if (err) throw new API.Error(400, err);
        const r = DB.run(
            'INSERT INTO drug_packs (center_id, drug_id, qty, lot, kit_no, subject_id, recv_date, note, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
            [c.id, fields.drug_id, fields.qty, fields.lot, fields.kit_no, fields.subject_id, fields.recv_date, fields.note, nowTs()]);
        return { ok: true, pack: rowToDrugPack(DB.q1(DRUG_PACK_SELECT + 'WHERE p.id=?', [r.lastId])) };
    });
    API.put('/api/drug-packs/:pkid', (ctx) => {
        const row = DB.q1('SELECT * FROM drug_packs WHERE id=? AND deleted_at IS NULL', [ctx.params.pkid]);
        if (!row) throw new API.Error(404, '空包装记录不存在');
        if (row.return_id != null) throw new API.Error(400, '该空包装已回收，请先撤销对应回收记录');
        const [fields, err] = drugPackFields(row.center_id, ctx.body || {});
        if (err) throw new API.Error(400, err);
        DB.run('UPDATE drug_packs SET drug_id=?, qty=?, lot=?, kit_no=?, subject_id=?, recv_date=?, note=? WHERE id=? AND deleted_at IS NULL',
            [fields.drug_id, fields.qty, fields.lot, fields.kit_no, fields.subject_id, fields.recv_date, fields.note, row.id]);
        return { ok: true, pack: rowToDrugPack(DB.q1(DRUG_PACK_SELECT + 'WHERE p.id=?', [row.id])) };
    });
    API.del('/api/drug-packs/:pkid', (ctx) => {
        const row = DB.q1('SELECT * FROM drug_packs WHERE id=? AND deleted_at IS NULL', [ctx.params.pkid]);
        if (!row) throw new API.Error(404, '空包装记录不存在');
        if (row.return_id != null) throw new API.Error(400, '该空包装已回收，请先撤销对应回收记录');
        D.softDeleteOne('drug_packs', row.id);
        return { ok: true };
    });
    API.post('/api/centers/:cid/packs/returns', (ctx) => {
        const c = D.getCenter(ctx.params.cid);
        const data = ctx.body || {};
        const ids = [];
        (data.ids || []).forEach((i) => { const v = drugInt(i, null); if (v !== null) ids.push(v); });
        if (!ids.length) throw new API.Error(400, '请勾选要回收的空包装');
        const retDate = asDate(data.ret_date) || '';
        if (!retDate) throw new API.Error(400, '请填写回收日期');
        const rows = DB.q('SELECT * FROM drug_packs WHERE id IN (' + marks(ids.length) + ') AND center_id=? AND deleted_at IS NULL', [...ids, c.id]);
        if (rows.length !== ids.length) throw new API.Error(400, '部分空包装记录不存在，请刷新后重试');
        const drugIds = new Set(rows.map((r) => r.drug_id));
        const drugId = drugIds.size === 1 ? Array.from(drugIds)[0] : null;
        rows.forEach((r) => { if (r.return_id != null) throw new API.Error(400, '勾选中有已回收的记录，请重新勾选'); });
        const cur = DB.run('INSERT INTO drug_pack_returns (center_id, drug_id, ret_date, track_no, note, created_at) VALUES (?,?,?,?,?,?)',
            [c.id, drugId, retDate, trim(data.track_no), trim(data.note), nowTs()]);
        DB.run('UPDATE drug_packs SET return_id=? WHERE id IN (' + marks(ids.length) + ') AND deleted_at IS NULL', [cur.lastId, ...ids]);
        return { ok: true, return: rowToDrugPackReturn(DB.q1('SELECT * FROM drug_pack_returns WHERE id=?', [cur.lastId])) };
    });
    API.del('/api/drug-pack-returns/:rid', (ctx) => {
        const row = DB.q1('SELECT * FROM drug_pack_returns WHERE id=? AND deleted_at IS NULL', [ctx.params.rid]);
        if (!row) throw new API.Error(404, '回收记录不存在');
        DB.run('UPDATE drug_packs SET return_id=NULL WHERE return_id=? AND deleted_at IS NULL', [row.id]);
        D.softDeleteOne('drug_pack_returns', row.id);
        return { ok: true };
    });

    API.get('/api/projects/:pid/drug-inventory-overview', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const cid = ctx.query.center_id ? Number(ctx.query.center_id) : null;
        if (cid != null) D.getCenter(cid, pid);
        let centerWhere = 'c.project_id=? AND c.deleted_at IS NULL';
        const centerParams = [pid];
        if (cid == null) centerWhere += " AND c.archived_at=''";
        else { centerWhere += ' AND c.id=?'; centerParams.push(cid); }
        const centers = DB.q('SELECT c.* FROM centers c WHERE ' + centerWhere + ' ORDER BY CAST(c.center_no AS INTEGER) ASC, c.id ASC', centerParams);
        const today = todayISO();
        const lead = notifyDeviceLead(pid);
        const leadUntil = addDaysToToday(lead);
        const drugs = DB.q(
            'SELECT d.*, d.center_id AS _cid FROM drugs d JOIN centers c ON c.id = d.center_id WHERE ' + centerWhere +
            ' AND d.deleted_at IS NULL ORDER BY d.seq ASC, d.id ASC', centerParams);
        const byCenter = {};
        drugs.forEach((d) => {
            const lots = DB.q('SELECT id, qty, status, expiry FROM drug_lots WHERE drug_id=? AND deleted_at IS NULL', [d.id]);
            const loose = DB.q('SELECT id FROM drug_loose WHERE drug_id=? AND deleted_at IS NULL', [d.id]);
            const inUse = intOrZero(DB.scalar(
                "SELECT COUNT(*) AS n FROM drug_movements WHERE drug_id=? AND kind='dispense' AND status='使用中' AND deleted_at IS NULL", [d.id]));
            let inQty = 0, pend = 0, expSoon = 0, expired = 0;
            lots.forEach((l) => {
                if (l.status === '已入库') {
                    inQty += drugNodeRemain('lot', l.id) || 0;
                    const exp = l.expiry || '';
                    if (exp) {
                        if (exp < today) expired += 1;
                        if (exp < leadUntil) expSoon += 1;
                    }
                } else pend += intOrZero(l.qty);
            });
            const looseRemain = loose.reduce((n, lo) => n + (drugNodeRemain('loose', lo.id) || 0), 0);
            (byCenter[d._cid] = byCenter[d._cid] || []).push({
                id: d.id, name: d.name, spec: d.spec, alias: d.alias, pack_unit: d.pack_unit,
                conv: !!d.conv, per_pack: d.per_pack, content_unit: d.content_unit,
                in_qty: inQty, pend, loose_remain: looseRemain, in_use: inUse,
                exp_soon: expSoon, expired, lead_days: lead,
            });
        });
        return {
            ok: true, lead_days: lead,
            centers: centers.map((c) => ({
                id: c.id, center_no: c.center_no, center_name: c.center_name,
                drugs: byCenter[c.id] || [],
            })),
        };
    });

    // ================================================================
    // 供追踪预警 / 首页日历 / 受试者档案共用的药械派生数据
    // ================================================================
    function inventoryExpiryItems(pid, centerId) {
        const items = [];
        let where = ["s.deleted_at IS NULL", 'd.deleted_at IS NULL', "d.status='未使用'", "d.expiry_date<>''", 'c.deleted_at IS NULL', 'c.project_id=?'];
        let params = [pid];
        if (centerId != null) { where.push('s.center_id=?'); params.push(centerId); }
        const devRows = DB.q(
            'SELECT d.id, d.expiry_date, d.spec_model, d.batch_no, d.serial_no, s.center_id, ' +
            's.name AS stream_name, s.reminder_days AS stream_lead, c.center_no, c.center_name, ' +
            'd.qty - COALESCE((SELECT SUM(o.qty) FROM device_outbounds o WHERE o.record_id=d.id AND o.deleted_at IS NULL), 0) AS remaining ' +
            'FROM device_records d JOIN device_streams s ON d.stream_id=s.id JOIN centers c ON c.id=s.center_id ' +
            'WHERE ' + where.join(' AND ') + ' ORDER BY d.expiry_date ASC, d.id ASC', params);
        devRows.forEach((r) => {
            const remaining = intOrZero(r.remaining);
            if (remaining <= 0 || !parseISO(r.expiry_date)) return;
            const title = [r.spec_model, r.batch_no, r.serial_no].filter(Boolean).join(' / ') || r.stream_name || '器械';
            items.push({
                kind: 'inventory', id: 'device' + r.id, source: 'device', record_id: r.id,
                center_id: r.center_id, center_no: r.center_no || '', center_name: r.center_name || '',
                title, remaining_text: '剩余 ' + remaining, due_date: r.expiry_date,
                reminder_days: r.stream_lead || 0, readonly: true,
                url: '/project/' + pid + '/centers/' + r.center_id + '/devices',
            });
        });
        where = ['c.deleted_at IS NULL', 'dr.deleted_at IS NULL', 'l.deleted_at IS NULL', "l.status='已入库'", "l.expiry<>''", 'c.project_id=?'];
        params = [pid];
        if (centerId != null) { where.push('c.id=?'); params.push(centerId); }
        const drugRows = DB.q(
            'SELECT l.id, l.lot, l.expiry, dr.name AS drug_name, dr.spec, dr.reminder_days AS drug_lead, ' +
            'dr.pack_unit, dr.content_unit, c.id AS center_id, c.center_no, c.center_name ' +
            'FROM drug_lots l JOIN drugs dr ON dr.id=l.drug_id JOIN centers c ON c.id=dr.center_id ' +
            'WHERE ' + where.join(' AND ') + ' ORDER BY l.expiry ASC, l.id ASC', params);
        drugRows.forEach((r) => {
            if (!parseISO(r.expiry)) return;
            const lotRemain = drugNodeRemain('lot', r.id) || 0;
            const looseRows = DB.q('SELECT id FROM drug_loose WHERE batch_id=? AND deleted_at IS NULL', [r.id]);
            const looseRemain = looseRows.reduce((n, lo) => n + (drugNodeRemain('loose', lo.id) || 0), 0);
            if (lotRemain <= 0 && looseRemain <= 0) return;
            const parts = [];
            if (lotRemain > 0) parts.push('整包剩余 ' + lotRemain + ' ' + (r.pack_unit || ''));
            if (looseRemain > 0) parts.push('散片剩余 ' + looseRemain + ' ' + (r.content_unit || '片'));
            const title = [r.drug_name, r.spec, r.lot ? '批号 ' + r.lot : ''].filter(Boolean).join(' / ') || '药物';
            items.push({
                kind: 'inventory', id: 'drug' + r.id, source: 'drug', record_id: r.id,
                center_id: r.center_id, center_no: r.center_no || '', center_name: r.center_name || '',
                title, remaining_text: parts.join(' · '), due_date: r.expiry,
                reminder_days: r.drug_lead || 0, readonly: true,
                url: '/project/' + pid + '/centers/' + r.center_id + '/drugs',
            });
        });
        return items;
    }

    function subjectUsage(sid) {
        const devices = {};
        const devRows = DB.q(
            'SELECT dr.spec_model, dr.serial_no, o.use_date, SUM(o.qty) AS n ' +
            'FROM device_outbounds o JOIN device_records dr ON dr.id = o.record_id ' +
            'WHERE o.subject_id=? AND o.deleted_at IS NULL AND dr.deleted_at IS NULL ' +
            'GROUP BY dr.spec_model, dr.serial_no, o.use_date ORDER BY o.use_date ASC, MIN(o.id) ASC', [sid]);
        devRows.forEach((r) => {
            const key = [r.spec_model || '', r.serial_no || '', r.use_date || ''].join('|');
            if (devices[key]) devices[key].qty += intOrZero(r.n);
            else devices[key] = { model: r.spec_model || '', serial: r.serial_no || '', date: r.use_date || '', qty: intOrZero(r.n) };
        });
        const drugs = {};
        const drugRows = DB.q(
            "SELECT d.name AS drug_name, d.spec AS drug_spec, m.src_type, m.mov_date, m.qty, m.status, m.taken, d.pack_unit, d.content_unit, l.kit_no " +
            "FROM drug_movements m JOIN drugs d ON d.id = m.drug_id AND d.deleted_at IS NULL " +
            "LEFT JOIN drug_lots l ON l.id = m.lot_id AND l.deleted_at IS NULL " +
            "WHERE m.subject_id=? AND m.kind='dispense' AND m.deleted_at IS NULL ORDER BY m.mov_date ASC, m.id ASC", [sid]);
        drugRows.forEach((r) => {
            const qtyUnit = r.src_type === 'lot' ? (r.pack_unit || '') : (r.content_unit || '片');
            const key = [r.drug_name || '', r.drug_spec || '', r.kit_no || '', r.mov_date || '', r.status || '', qtyUnit].join('|');
            if (drugs[key]) {
                drugs[key].qty += intOrZero(r.qty);
                if (r.status === '已返还') drugs[key].taken += intOrZero(r.taken);
            } else {
                drugs[key] = {
                    name: r.drug_name || '', spec: r.drug_spec || '', kit: r.kit_no || '', date: r.mov_date || '',
                    qty: intOrZero(r.qty), qty_unit: qtyUnit,
                    taken: r.status === '已返还' ? intOrZero(r.taken) : 0,
                    taken_unit: r.content_unit || '片', status: r.status || '',
                };
            }
        });
        return { device: Object.values(devices), drug: Object.values(drugs) };
    }

    /* 单个中心的剩余库存快照（与桌面版邮件附带库存口径一致）：
       器械按流水汇总型号剩余件数；药物按药品汇总整包 / 散片剩余 */
    function inventorySnapshot(pid, centerId) {
        const groups = [];
        const deviceGroups = {};
        const devRows = DB.q(
            'SELECT d.id, d.qty, d.spec_model, s.id AS stream_id, s.center_id, s.name AS stream_name, ' +
            "(SELECT COALESCE(SUM(o.qty), 0) FROM device_outbounds o WHERE o.record_id=d.id AND o.deleted_at IS NULL AND o.kind='use') AS used, " +
            "(SELECT COALESCE(SUM(o.qty), 0) FROM device_outbounds o WHERE o.record_id=d.id AND o.deleted_at IS NULL AND o.kind='recover') AS recovered " +
            'FROM device_records d JOIN device_streams s ON d.stream_id=s.id ' +
            "WHERE s.deleted_at IS NULL AND d.deleted_at IS NULL AND d.status='未使用' AND s.center_id=? " +
            'ORDER BY s.seq ASC, s.id ASC, d.id ASC', [centerId]);
        for (const r of devRows) {
            const remain = intOrZero(r.qty) - intOrZero(r.used) - intOrZero(r.recovered);
            if (remain <= 0) continue;
            let group = deviceGroups[r.stream_id];
            if (!group) {
                group = { kind: '器械', name: r.stream_name || '器械流水', total: 0, rows: [] };
                deviceGroups[r.stream_id] = group;
                groups.push(group);
            }
            const model = r.spec_model || '（未填写型号）';
            let row = group.rows.find((x) => x.spec === model);
            if (!row) { row = { spec: model, remain: 0 }; group.rows.push(row); }
            row.remain += remain;
            group.total += remain;
        }
        for (const group of Object.values(deviceGroups)) {
            group.rows.sort((a, b) => a.spec.localeCompare(b.spec, 'zh-CN', { numeric: true }));
            group.rows.forEach((x) => { x.remain = x.remain + ' 件'; });
        }
        const drugGroups = {};
        const drugRows = DB.q(
            'SELECT l.id, dr.id AS drug_id, dr.name, dr.spec, dr.pack_unit, dr.content_unit, dr.center_id ' +
            'FROM drug_lots l JOIN drugs dr ON dr.id=l.drug_id ' +
            "WHERE dr.deleted_at IS NULL AND l.deleted_at IS NULL AND l.status='已入库' AND dr.center_id=? " +
            'ORDER BY dr.seq ASC, dr.id ASC, l.id ASC', [centerId]);
        for (const r of drugRows) {
            const lotRemain = drugNodeRemain('lot', r.id) || 0;
            let looseRemain = 0;
            const looseRows = DB.q('SELECT id FROM drug_loose WHERE batch_id=? AND deleted_at IS NULL', [r.id]);
            for (const lo of looseRows) looseRemain += drugNodeRemain('loose', lo.id) || 0;
            if (lotRemain <= 0 && looseRemain <= 0) continue;
            let group = drugGroups[r.drug_id];
            if (!group) {
                group = {
                    kind: '药物', name: r.name || '药物', spec: r.spec || '',
                    pack_unit: r.pack_unit || '', content_unit: r.content_unit || '片',
                    lot_remain: 0, loose_remain: 0,
                };
                drugGroups[r.drug_id] = group;
                groups.push(group);
            }
            group.lot_remain += lotRemain;
            group.loose_remain += looseRemain;
        }
        for (const group of Object.values(drugGroups)) {
            const parts = [];
            if (group.lot_remain > 0) parts.push((group.lot_remain + ' ' + (group.pack_unit || '')).trim());
            if (group.loose_remain > 0) parts.push('散 ' + group.loose_remain + ' ' + (group.content_unit || '片'));
            group.remain = parts.join(' · ').trim();
            delete group.lot_remain;
            delete group.loose_remain;
            delete group.pack_unit;
            delete group.content_unit;
        }
        return groups;
    }

    window.CRA_SUPPLY = { inventoryExpiryItems, subjectUsage, inventorySnapshot };
})();
