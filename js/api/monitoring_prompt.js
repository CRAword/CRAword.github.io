/* 监查提示（网页版）：本中心当前业务记录的实时汇总，供监查时逐条核对是否查过。
   与客户端口径一致，但网页版无中心文件，去掉「中心文件夹」类别。
   勾选状态存 monitoring_prompt_checks：未监查 / 已监查 / 已归档；内容变化时指纹变化自动回到未监查。 */
(function () {
    const API = window.CRA_API;
    const DB = window.CRA_DB;
    const D = window.CRA_DOMAIN;
    const U = window.CRA_UTIL;

    const CATEGORIES = ['入组', '筛败', '随访', 'AE', 'SAE', 'PD', '药物管理', '器械管理'];

    function str(v) { return v == null ? '' : String(v).trim(); }
    function joinParts(parts) {
        return (parts || []).map(str).filter(Boolean).join(' · ');
    }
    function subjectNo(r) {
        const no = str(r.screening_no);
        const rnd = str(r.random_no);
        return no && rnd ? (no + '/' + rnd) : (no || rnd);
    }
    function identity(r) {
        return [subjectNo(r), str(r.s_name), str(r.s_group)].filter(Boolean).join(' ');
    }
    function checklistText(checklist, done) {
        let items;
        try { items = JSON.parse(checklist || '[]'); } catch (e) { items = []; }
        if (!Array.isArray(items) || !items.length) return '';
        let doneSet = new Set();
        try {
            const arr = JSON.parse(done || '[]');
            if (Array.isArray(arr)) doneSet = new Set(arr.map(Number));
        } catch (e) { /* 忽略损坏数据 */ }
        return items.map((text, i) => (doneSet.has(i) ? '✓' : '×') + String(text)).join(' ');
    }
    function drugName(r) {
        const alias = str(r.alias);
        if (alias) return alias;
        return [str(r.name), str(r.spec)].filter(Boolean).join(' ');
    }
    function drugQty(qty, srcType, r) {
        const n = parseInt(qty || 0, 10) || 0;
        if (srcType === 'lot') {
            let text = n + str(r.pack_unit);
            const per = Number(r.per_pack) || 0;
            if (r.conv && per > 0) text += '（' + (n * per) + str(r.content_unit || '片') + '）';
            return text;
        }
        return n + str(r.content_unit || '片');
    }

    /* 与 Python hashlib.sha1(...).hexdigest()[:16] 一致（UTF-8） */
    function sha1Hex(input) {
        const bytes = new TextEncoder().encode(String(input));
        const bitLen = bytes.length * 8;
        const totalLen = Math.ceil((bytes.length + 9) / 64) * 64;
        const data = new Uint8Array(totalLen);
        data.set(bytes);
        data[bytes.length] = 0x80;
        const dv = new DataView(data.buffer);
        dv.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000), false);
        dv.setUint32(totalLen - 4, (bitLen >>> 0), false);
        let h0 = 0x67452301, h1 = 0xEFCDAB89, h2 = 0x98BADCFE, h3 = 0x10325476, h4 = 0xC3D2E1F0;
        const w = new Uint32Array(80);
        for (let i = 0; i < totalLen; i += 64) {
            for (let j = 0; j < 16; j++) w[j] = dv.getUint32(i + j * 4, false);
            for (let j = 16; j < 80; j++) {
                const x = w[j - 3] ^ w[j - 8] ^ w[j - 14] ^ w[j - 16];
                w[j] = ((x << 1) | (x >>> 31)) >>> 0;
            }
            let a = h0, b = h1, c = h2, d = h3, e = h4;
            for (let j = 0; j < 80; j++) {
                let f, k;
                if (j < 20) { f = (b & c) | ((~b) & d); k = 0x5A827999; }
                else if (j < 40) { f = b ^ c ^ d; k = 0x6ED9EBA1; }
                else if (j < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8F1BBCDC; }
                else { f = b ^ c ^ d; k = 0xCA62C1D6; }
                const temp = ((((a << 5) | (a >>> 27)) >>> 0) + (f >>> 0) + e + k + w[j]) >>> 0;
                e = d; d = c; c = (((b << 30) | (b >>> 2)) >>> 0); b = a; a = temp;
            }
            h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0;
            h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
        }
        return [h0, h1, h2, h3, h4].map((x) => x.toString(16).padStart(8, '0')).join('');
    }

    function fingerprint(row) {
        const raw = [row.category, row.content, row.detail, row.date, row.extra || ''].join('\x1f');
        return sha1Hex(raw).slice(0, 16);
    }

    function cmpSort(a, b) {
        const aa = Array.isArray(a) ? a : [a];
        const bb = Array.isArray(b) ? b : [b];
        const len = Math.max(aa.length, bb.length);
        for (let i = 0; i < len; i++) {
            const x = str(aa[i]);
            const y = str(bb[i]);
            if (x < y) return -1;
            if (x > y) return 1;
        }
        return 0;
    }

    function buildRows(project, center) {
        const pid = project.id;
        const cid = center.id;
        const rows = [];
        const subjectCols = 's.id AS subject_id, s.screening_no, s.random_no, s.name AS s_name, s.group_name AS s_group';
        function add(category, content, detail, date, sort, kind, recordId, extra, dateLabel, flag) {
            rows.push({
                category: category, content: content || '', detail: detail || '',
                date: date || '', date_label: dateLabel || '', sort: sort,
                kind: kind, record_id: String(recordId), extra: extra || '', flag: flag || '',
            });
        }

        // 入组 / 筛败
        DB.q("SELECT " + subjectCols + ", s.consent_date, s.baseline_date, s.enrollment_date FROM subjects s " +
            "WHERE s.project_id=? AND s.center_id=? AND s.deleted_at IS NULL AND s.status='入组' " +
            "ORDER BY s.enrollment_date, s.screening_no, s.id", [pid, cid]).forEach((r) => {
            add('入组', subjectNo(r), joinParts([
                r.s_group,
                r.consent_date ? '知情 ' + r.consent_date : '',
                r.baseline_date ? '基线 ' + r.baseline_date : '',
            ]), r.enrollment_date, [r.enrollment_date || '', subjectNo(r)], 'subject', r.subject_id, '', '入组', '');
        });
        DB.q("SELECT " + subjectCols + ", s.consent_date, s.screen_failure_reason, s.screen_failure_date FROM subjects s " +
            "WHERE s.project_id=? AND s.center_id=? AND s.deleted_at IS NULL AND s.status='筛败' " +
            "ORDER BY COALESCE(NULLIF(s.screen_failure_date,''), s.consent_date), s.screening_no, s.id", [pid, cid]).forEach((r) => {
            const day = str(r.screen_failure_date) || str(r.consent_date);
            add('筛败', subjectNo(r), joinParts([
                r.screen_failure_reason,
                r.consent_date ? '知情 ' + r.consent_date : '',
            ]), day, [day, subjectNo(r)], 'subject', r.subject_id, '', '筛败', '');
        });

        // 随访：常规 / 计划外 / 终点
        const visitRows = [];
        DB.q("SELECT " + subjectCols + ", s.baseline_date, s.enrollment_date, v.id AS vid, " +
            "v.actual_date, v.updated_at, v.checklist_done, r.name AS rule_name, r.base_days, " +
            "r.entry_offset_days, r.exit_offset_days, r.checklist, r.sequence " +
            "FROM visit_records v JOIN subjects s ON s.id=v.subject_id AND s.deleted_at IS NULL " +
            "LEFT JOIN visit_rules r ON r.id=v.rule_id " +
            "WHERE s.project_id=? AND s.center_id=? AND v.deleted_at IS NULL AND v.actual_date <> '' " +
            "ORDER BY v.actual_date, s.screening_no, s.id, r.sequence, v.id", [pid, cid]).forEach((r) => {
            let state = '';
            if (r.rule_name) {
                const anchor = D.visitWindowAnchor(r);
                const win = D.visitWindow(anchor, r);
                const st = D.visitWindowActualState(r.actual_date, win);
                state = st ? st.label : '';
            }
            visitRows.push({
                category: '随访', content: subjectNo(r),
                detail: joinParts([
                    r.rule_name || '随访', state,
                    checklistText(r.checklist, r.checklist_done),
                ]),
                date: r.actual_date || '', date_label: '访视',
                sort: [r.actual_date || '', '0', subjectNo(r), String(r.sequence || 0)],
                kind: 'visit', record_id: String(r.vid), extra: r.updated_at || '', flag: '',
            });
        });
        DB.q("SELECT " + subjectCols + ", u.id AS uid, u.visit_date, u.updated_at, u.reason, u.content " +
            "FROM unscheduled_visits u JOIN subjects s ON s.id=u.subject_id AND s.deleted_at IS NULL " +
            "WHERE s.project_id=? AND s.center_id=? AND u.deleted_at IS NULL " +
            "ORDER BY u.visit_date, s.screening_no, u.id", [pid, cid]).forEach((r) => {
            visitRows.push({
                category: '随访', content: subjectNo(r),
                detail: joinParts(['计划外访视', r.reason, r.content]),
                date: r.visit_date || '', date_label: '访视',
                sort: [r.visit_date || '', '1', subjectNo(r), ''],
                kind: 'unscheduled', record_id: String(r.uid), extra: r.updated_at || '', flag: '',
            });
        });
        DB.q("SELECT " + subjectCols + ", e.id AS eid, e.done_date, e.checklist_done, " +
            "ep.name AS endpoint_name, ep.checklist " +
            "FROM endpoint_records e JOIN subjects s ON s.id=e.subject_id AND s.deleted_at IS NULL " +
            "LEFT JOIN endpoints ep ON ep.id=e.endpoint_id " +
            "WHERE s.project_id=? AND s.center_id=? AND e.deleted_at IS NULL AND e.done_date <> '' " +
            "ORDER BY e.done_date, s.screening_no, e.id", [pid, cid]).forEach((r) => {
            visitRows.push({
                category: '随访', content: subjectNo(r),
                detail: joinParts([
                    '终点', r.endpoint_name || '',
                    checklistText(r.checklist, r.checklist_done),
                ]),
                date: r.done_date || '', date_label: '完成',
                sort: [r.done_date || '', '2', subjectNo(r), r.endpoint_name || ''],
                kind: 'endpoint', record_id: String(r.eid), extra: '', flag: '',
            });
        });
        visitRows.sort((a, b) => cmpSort(a.sort, b.sort));
        visitRows.forEach((x) => rows.push(x));

        // AE：每个事件链只显示最新版本
        DB.q("SELECT " + subjectCols + ", a.* FROM ae_records a " +
            "JOIN subjects s ON s.id=a.subject_id AND s.deleted_at IS NULL " +
            "WHERE a.project_id=? AND a.center_id=? AND a.deleted_at IS NULL " +
            "AND a.version = (SELECT MAX(a2.version) FROM ae_records a2 WHERE a2.deleted_at IS NULL " +
            "   AND COALESCE(a2.group_id, a2.id)=COALESCE(a.group_id, a.id)) " +
            "ORDER BY a.occur_date, s.screening_no, a.id", [pid, cid]).forEach((r) => {
            const gid = r.group_id || r.id;
            const saeNames = DB.q('SELECT sae_name FROM sae_records WHERE ae_group_id=? AND deleted_at IS NULL ORDER BY id', [gid])
                .map((x) => x.sae_name).filter(Boolean);
            const label = Number(r.version || 1) <= 1 ? '新增' : ('更新 v' + r.version);
            add('AE', identity(r), joinParts([
                label, r.ae_name,
                r.severity ? '严重程度 ' + r.severity : '',
                r.outcome ? '转归 ' + r.outcome : '',
                r.action ? '采取措施 ' + r.action : '',
                r.relation ? '与试验关系 ' + r.relation : '',
                r.is_sae === '是' ? '是SAE' : '非SAE',
                saeNames.length ? '关联SAE ' + saeNames.join('、') : '',
            ]), r.occur_date, [r.occur_date || '', subjectNo(r), r.ae_name || ''],
                'ae', r.id, r.updated_at || r.created_at || '', '发生', r.is_recorded === '是' ? '' : '未记录');
        });

        // SAE：一次报告一行
        DB.q("SELECT " + subjectCols + ", r.* FROM sae_records r " +
            "JOIN subjects s ON s.id=r.subject_id AND s.deleted_at IS NULL " +
            "WHERE r.project_id=? AND r.center_id=? AND r.deleted_at IS NULL " +
            "ORDER BY r.report_at, s.screening_no, r.id", [pid, cid]).forEach((r) => {
            let cats = [];
            try {
                const arr = JSON.parse(r.serious_categories || '[]');
                if (Array.isArray(arr)) cats = arr;
            } catch (e) { cats = []; }
            let aeName = '';
            if (r.ae_group_id) {
                const ae = DB.q1('SELECT ae_name FROM ae_records WHERE (group_id=? OR id=?) AND deleted_at IS NULL ORDER BY version DESC, id DESC LIMIT 1',
                    [r.ae_group_id, r.ae_group_id]);
                aeName = ae ? (ae.ae_name || '') : '';
            }
            add('SAE', subjectNo(r), joinParts([
                r.sae_name,
                r.occur_at ? '发生 ' + r.occur_at : '',
                r.found_at ? '发现 ' + r.found_at : '',
                r.relation ? '与试验关系 ' + r.relation : '',
                cats.length ? '严重不良事件分类 ' + cats.join('、') : '',
                r.outcome ? '转归 ' + r.outcome : '',
                r.important ? '重要SAE' : '',
                r.expected === '是' ? '预期' : (r.expected === '否' ? '非预期' : ''),
                r.report_type,
                aeName ? '关联AE ' + aeName : '',
            ]), (r.report_at || '').slice(0, 10), [r.report_at || '', subjectNo(r), r.sae_name || ''],
                'sae', r.id, r.created_at || '', '报告', '');
        });

        // PD
        DB.q("SELECT " + subjectCols + ", p.* FROM pd_records p " +
            "JOIN subjects s ON s.id=p.subject_id AND s.deleted_at IS NULL " +
            "WHERE s.project_id=? AND s.center_id=? AND p.deleted_at IS NULL " +
            "ORDER BY p.report_date, s.screening_no, p.id", [pid, cid]).forEach((r) => {
            add('PD', identity(r), joinParts([
                r.event_desc,
                r.occur_date ? '发生日期 ' + r.occur_date : '',
                r.action ? '处理措施 ' + r.action : '',
            ]), r.report_date || r.occur_date,
                [r.report_date || r.occur_date || '', subjectNo(r), r.event_desc || ''],
                'pd', r.id, r.updated_at || '',
                r.report_date ? '报告' : '发生', r.report_date ? '' : '未上报');
        });

        // 药物管理：入库 / 发放 / 退回·销毁 / 发药返还处置
        DB.q("SELECT dl.id AS lot_id, dl.recv_date, dl.lot, dl.serial, dl.expiry, dl.qty, " +
            "d.name, d.spec, d.alias, d.conv, d.per_pack, d.pack_unit, d.content_unit " +
            "FROM drug_lots dl JOIN drugs d ON d.id=dl.drug_id AND d.deleted_at IS NULL " +
            "WHERE d.center_id=? AND dl.deleted_at IS NULL AND dl.status='已入库' " +
            "ORDER BY dl.recv_date, d.id, dl.id", [cid]).forEach((r) => {
            const n = parseInt(r.qty || 0, 10) || 0;
            let qtyText = n + str(r.pack_unit);
            const per = Number(r.per_pack) || 0;
            if (r.conv && per > 0) qtyText += '（' + (n * per) + str(r.content_unit || '片') + '）';
            add('药物管理', drugName(r), joinParts([
                qtyText,
                (r.lot || r.serial) ? '批号 ' + (r.lot || r.serial) : '',
                r.expiry ? '效期 ' + r.expiry : '',
            ]), r.recv_date, [r.recv_date || '', drugName(r), '0'],
                'drug_lot', r.lot_id, '', '入库', '');
        });
        DB.q("SELECT " + subjectCols + ", m.*, d.name, d.spec, d.alias, d.conv, " +
            "d.per_pack, d.pack_unit, d.content_unit " +
            "FROM drug_movements m JOIN drugs d ON d.id=m.drug_id AND d.deleted_at IS NULL " +
            "JOIN subjects s ON s.id=m.subject_id AND s.deleted_at IS NULL " +
            "WHERE d.center_id=? AND m.deleted_at IS NULL AND m.kind='dispense' " +
            "ORDER BY m.mov_date, s.screening_no, m.id", [cid]).forEach((r) => {
            add('药物管理', drugName(r), joinParts([
                identity(r),
                drugQty(r.qty, r.src_type, r),
                '状态 ' + (r.status || '使用中'),
                r.win ? '窗期' + r.win : '',
            ]), r.mov_date, [r.mov_date || '', drugName(r), '1'],
                'drug_move', r.id, '', '发放', '');
        });
        DB.q("SELECT m.*, d.name, d.spec, d.alias, d.conv, d.per_pack, d.pack_unit, " +
            "d.content_unit, COALESCE(dl.lot, dlo.lot, '') AS lot_no " +
            "FROM drug_movements m JOIN drugs d ON d.id=m.drug_id AND d.deleted_at IS NULL " +
            "LEFT JOIN drug_lots dl ON m.src_type='lot' AND dl.id=m.src_id " +
            "LEFT JOIN drug_loose dlo ON m.src_type='loose' AND dlo.id=m.src_id " +
            "WHERE d.center_id=? AND m.deleted_at IS NULL AND m.kind IN ('return','destroy') " +
            "ORDER BY m.mov_date, m.id", [cid]).forEach((r) => {
            const unit = r.src_type === 'lot' ? str(r.pack_unit) : str(r.content_unit || '片');
            add('药物管理', drugName(r), joinParts([
                r.lot_no ? '批号 ' + r.lot_no : '',
                (parseInt(r.qty || 0, 10) || 0) + unit,
            ]), r.mov_date, [r.mov_date || '', drugName(r), '2'],
                'drug_move', r.id, '', r.kind === 'return' ? '退回' : '销毁', '');
        });
        DB.q("SELECT " + subjectCols + ", rr.*, m.src_type, d.name, d.spec, d.alias, " +
            "d.conv, d.per_pack, d.pack_unit, d.content_unit, COALESCE(dl.lot, dlo.lot, '') AS lot_no " +
            "FROM drug_dispense_returns rr " +
            "JOIN drug_movements m ON m.id=rr.mov_id AND m.deleted_at IS NULL " +
            "JOIN drugs d ON d.id=m.drug_id AND d.deleted_at IS NULL " +
            "JOIN subjects s ON s.id=m.subject_id AND s.deleted_at IS NULL " +
            "LEFT JOIN drug_lots dl ON m.src_type='lot' AND dl.id=m.src_id " +
            "LEFT JOIN drug_loose dlo ON m.src_type='loose' AND dlo.id=m.src_id " +
            "WHERE d.center_id=? AND rr.deleted_at IS NULL AND rr.dest IN ('return','destroy') " +
            "ORDER BY rr.ret_date, rr.id", [cid]).forEach((r) => {
            const mu = (r.src_type === 'lot' && r.conv) ? str(r.content_unit || '片') : str(r.pack_unit);
            add('药物管理', drugName(r), joinParts([
                identity(r),
                r.lot_no ? '批号 ' + r.lot_no : '',
                (parseInt(r.qty || 0, 10) || 0) + mu,
            ]), r.ret_date, [r.ret_date || '', drugName(r), '2'],
                'drug_return', r.id, '', r.dest === 'return' ? '退回' : '销毁', '');
        });

        // 器械管理：入库 / 使用 / 回收 / 空包装回收
        DB.q("SELECT dr.id AS did, dr.inbound_date, dr.spec_model, dr.batch_no, dr.serial_no, " +
            "dr.expiry_date, dr.qty, ds.name AS stream_name " +
            "FROM device_records dr JOIN device_streams ds ON ds.id=dr.stream_id AND ds.deleted_at IS NULL " +
            "WHERE ds.center_id=? AND dr.deleted_at IS NULL " +
            "ORDER BY dr.inbound_date, ds.seq, ds.id, dr.id", [cid]).forEach((r) => {
            add('器械管理', r.stream_name || '器械', joinParts([
                str(r.spec_model || '未填型号') + ' ' + (parseInt(r.qty || 0, 10) || 0) + '件' +
                    (r.expiry_date ? '（效期' + r.expiry_date + '）' : ''),
                r.batch_no ? '批号 ' + r.batch_no : '',
                r.serial_no ? '序列号 ' + r.serial_no : '',
            ]), r.inbound_date, [r.inbound_date || '', r.stream_name || '', '0'],
                'device_in', r.did, '', '入库', '');
        });
        DB.q("SELECT o.id AS oid, o.kind, o.use_date, o.qty, o.doc_no, o.reason, dr.spec_model, " +
            "dr.batch_no, dr.serial_no, ds.name AS stream_name, " + subjectCols + " " +
            "FROM device_outbounds o " +
            "JOIN device_records dr ON dr.id=o.record_id AND dr.deleted_at IS NULL " +
            "JOIN device_streams ds ON ds.id=dr.stream_id AND ds.deleted_at IS NULL " +
            "LEFT JOIN subjects s ON s.id=o.subject_id AND s.deleted_at IS NULL " +
            "WHERE ds.center_id=? AND o.deleted_at IS NULL " +
            "ORDER BY o.use_date, o.id", [cid]).forEach((r) => {
            const kind = (r.kind || 'use') === 'use' ? '使用' : '回收';
            const parts = [
                identity(r), r.spec_model || '未填型号',
                r.serial_no ? '序列号 ' + r.serial_no : (r.batch_no ? '批号 ' + r.batch_no : ''),
                (parseInt(r.qty || 0, 10) || 0) + '件',
            ];
            if (kind === '回收') {
                if (r.doc_no) parts.push('单号 ' + r.doc_no);
                if (r.reason) parts.push(r.reason);
            }
            add('器械管理', r.stream_name || '器械', joinParts(parts), r.use_date,
                [r.use_date || '', r.stream_name || '', kind === '使用' ? '1' : '2'],
                'device_out', r.oid, '', kind, '');
        });
        DB.q('SELECT id, ret_date, track_no, note FROM device_pack_returns WHERE center_id=? AND deleted_at IS NULL ORDER BY ret_date, id', [cid]).forEach((pr) => {
            const models = DB.q("SELECT dr.spec_model, SUM(o.qty) AS n, COUNT(*) AS c " +
                "FROM device_outbounds o JOIN device_records dr ON dr.id=o.record_id AND dr.deleted_at IS NULL " +
                "WHERE o.pack_return_id=? AND o.deleted_at IS NULL GROUP BY dr.spec_model ORDER BY dr.spec_model", [pr.id]);
            const totalCount = models.reduce((s, m) => s + (parseInt(m.c || 0, 10) || 0), 0);
            add('器械管理', '空包装', joinParts([
                '×' + totalCount + ' 件',
                models.map((m) => (m.spec_model || '未填型号') + ' ×' + (m.n || 0)).join(' · '),
                pr.track_no ? '单号 ' + pr.track_no : '',
                pr.note,
            ]), pr.ret_date, [pr.ret_date || '', '空包装', '3'],
                'device_pack', pr.id, '', '回收', '');
        });

        const order = {};
        CATEGORIES.forEach((name, i) => { order[name] = i; });
        rows.sort((a, b) => {
            const ca = order[a.category] == null ? CATEGORIES.length : order[a.category];
            const cb = order[b.category] == null ? CATEGORIES.length : order[b.category];
            if (ca !== cb) return ca - cb;
            return cmpSort(a.sort, b.sort);
        });
        return rows;
    }

    function checkedRows(center) {
        const project = DB.q1('SELECT * FROM projects WHERE id=?', [center.project_id]);
        if (!project) return [];
        const rows = buildRows(project, center);
        const checks = {};
        DB.q('SELECT kind, record_id, fingerprint, checked_at, archived_at FROM monitoring_prompt_checks WHERE center_id=?', [center.id])
            .forEach((r) => { checks[r.kind + '|' + r.record_id] = r; });
        rows.forEach((row) => {
            const fp = fingerprint(row);
            const hit = checks[row.kind + '|' + row.record_id];
            row.fingerprint = fp;
            row.checked = !!(hit && hit.fingerprint === fp);
            row.archived = !!(row.checked && hit.archived_at);
            row.checked_at = row.checked ? (hit.checked_at || '') : '';
            row.archived_at = row.archived ? (hit.archived_at || '') : '';
            delete row.sort;
        });
        return rows;
    }

    API.get('/api/centers/:cid/monitoring-prompt', (ctx) => {
        const center = DB.q1('SELECT * FROM centers WHERE id=? AND deleted_at IS NULL', [ctx.params.cid]);
        if (!center) throw new API.Error(404, '中心不存在');
        const rows = checkedRows(center);
        return { ok: true, rows: rows, categories: CATEGORIES.slice(), total: rows.length };
    });

    API.post('/api/centers/:cid/monitoring-prompt/check', (ctx) => {
        const center = DB.q1('SELECT * FROM centers WHERE id=? AND deleted_at IS NULL', [ctx.params.cid]);
        if (!center) throw new API.Error(404, '中心不存在');
        const data = ctx.body || {};
        const action = str(data.action);
        if (['check', 'uncheck', 'archive', 'unarchive'].indexOf(action) < 0) throw new API.Error(400, '未知操作');
        const list = Array.isArray(data.items) ? data.items : [data];
        const cleaned = [];
        list.forEach((it) => {
            if (!it || typeof it !== 'object') return;
            const kind = str(it.kind);
            const rid = str(it.record_id);
            const fp = str(it.fingerprint);
            if (kind && rid && fp) cleaned.push([kind, rid, fp]);
        });
        if (!cleaned.length) throw new API.Error(400, '勾选参数不完整');
        const ts = U.nowTs();
        DB.tx(() => {
            cleaned.forEach(([kind, rid, fp]) => {
                const cur = DB.q1('SELECT 1 FROM monitoring_prompt_checks WHERE center_id=? AND kind=? AND record_id=?', [center.id, kind, rid]);
                if (action === 'uncheck') {
                    DB.run('DELETE FROM monitoring_prompt_checks WHERE center_id=? AND kind=? AND record_id=?', [center.id, kind, rid]);
                } else if (action === 'check') {
                    if (cur) {
                        DB.run("UPDATE monitoring_prompt_checks SET fingerprint=?, checked_at=?, archived_at='' WHERE center_id=? AND kind=? AND record_id=?",
                            [fp, ts, center.id, kind, rid]);
                    } else {
                        DB.run('INSERT INTO monitoring_prompt_checks (center_id, kind, record_id, fingerprint, checked_at) VALUES (?,?,?,?,?)',
                            [center.id, kind, rid, fp, ts]);
                    }
                } else if (action === 'archive') {
                    if (cur) {
                        DB.run('UPDATE monitoring_prompt_checks SET fingerprint=?, checked_at=?, archived_at=? WHERE center_id=? AND kind=? AND record_id=?',
                            [fp, ts, ts, center.id, kind, rid]);
                    } else {
                        DB.run('INSERT INTO monitoring_prompt_checks (center_id, kind, record_id, fingerprint, checked_at, archived_at) VALUES (?,?,?,?,?,?)',
                            [center.id, kind, rid, fp, ts, ts]);
                    }
                } else if (cur) {
                    DB.run("UPDATE monitoring_prompt_checks SET archived_at='' WHERE center_id=? AND kind=? AND record_id=?",
                        [center.id, kind, rid]);
                }
            });
        });
        return { ok: true, action: action, updated: cleaned.length };
    });
})();
