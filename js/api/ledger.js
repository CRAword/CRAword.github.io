/* 中心层「流转台账」：药物 / 器械流转汇总与明细导出。
   口径与桌面版 app.py 的 _supply_ledger_payload / _drug_ledger_export_sheets /
   _device_ledger_export_sheets 保持一致；网页版用于点击侧栏直接导出 Excel。 */
(function () {
    const API = window.CRA_API;
    const DB = window.CRA_DB;
    const U = window.CRA_UTIL;

    function intOrZero(v) { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : 0; }
    function subjLabel(r) {
        if (!r || r.subject_id == null) return '';
        let label = [r.s_random, r.s_name].filter(Boolean).join(' · ');
        if (r.s_group) label += '（' + r.s_group + '）';
        return label;
    }
    function combineNote(a, b) { return [a, b].filter((x) => x).join('；'); }

    function nodeBase(srcType, srcId) {
        const r = srcType === 'loose'
            ? DB.q1('SELECT qty, drug_id FROM drug_loose WHERE id=? AND deleted_at IS NULL', [srcId])
            : DB.q1('SELECT qty, drug_id FROM drug_lots WHERE id=? AND deleted_at IS NULL', [srcId]);
        return r ? [intOrZero(r.qty), r.drug_id] : [null, null];
    }
    function nodeOut(srcType, srcId) {
        return intOrZero(DB.scalar(
            'SELECT COALESCE(SUM(qty), 0) AS s FROM drug_movements WHERE src_type=? AND src_id=? AND deleted_at IS NULL',
            [srcType, srcId]));
    }
    function nodeBack(srcType, srcId) {
        return intOrZero(DB.scalar(
            "SELECT COALESCE(SUM(CASE WHEN rt.dest='in_pack' THEN rt.packs ELSE rt.qty END), 0) AS s " +
            'FROM drug_dispense_returns rt JOIN drug_movements m ON m.id = rt.mov_id ' +
            "WHERE m.src_type=? AND m.src_id=? AND m.deleted_at IS NULL AND rt.dest IN ('in', 'in_pack') " +
            'AND rt.loose_id IS NULL AND rt.deleted_at IS NULL', [srcType, srcId]));
    }
    function nodeRemain(srcType, srcId) {
        const [base] = nodeBase(srcType, srcId);
        if (base === null) return null;
        return base - nodeOut(srcType, srcId) + nodeBack(srcType, srcId);
    }

    function getProjectOr404(pid) {
        const row = DB.q1('SELECT * FROM projects WHERE id=? AND deleted_at IS NULL', [pid]);
        if (!row) throw new API.Error(404, '项目不存在');
        return row;
    }
    function getCenterOr404(pid, cid) {
        const row = DB.q1('SELECT * FROM centers WHERE id=? AND project_id=? AND deleted_at IS NULL', [cid, pid]);
        if (!row) throw new API.Error(404, '中心不存在');
        return row;
    }

    function sheetCols(defs) {
        return defs.map(([key, label, width, kind]) => ({ key: key, label: label, width: width, kind: kind }));
    }
    function ledgerBatchSheet(cid, center, colDefs, rows, workbookName) {
        if (!rows.length) return { sheets: [], total: 0, workbook_name: workbookName };
        const raw = [center.center_no, center.center_name].filter(Boolean).join(' · ') || '未命名中心';
        const name = raw.replace(/[\[\]:*?\/\\]/g, '-').slice(0, 31) || '中心';
        return {
            sheets: [{
                sheet_id: 'center-' + cid, name: name,
                columns: sheetCols(colDefs), groups: [], single_header: true,
                auto_filter: true, freeze_columns: 2, rows: rows,
            }],
            total: rows.length,
            workbook_name: workbookName,
        };
    }
    function detailSheet(name, headers, rows) {
        return {
            name: name,
            columns: headers.map((h, i) => ({ key: 'c' + i, label: h, width: 120, kind: 'fixed' })),
            groups: [], single_header: true, auto_filter: false, rows: rows,
        };
    }

    const DEVICE_BATCH_COLS = [
        ['date', '入库日期', 100, 'date'], ['stream', '流水', 160, 'note'],
        ['model', '型号', 150, 'note'], ['batch', '批号', 120, 'fixed'],
        ['serial', '序列号', 140, 'fixed'], ['expiry', '效期', 100, 'date'],
        ['qty_in', '入库', 64, 'result'], ['used', '已使用', 64, 'result'],
        ['recovered', '已回收', 64, 'result'], ['pack_pending', '空包待退', 80, 'result'],
        ['remaining', '当前库存', 80, 'result'],
    ];
    const DRUG_BATCH_COLS = [
        ['date', '入库日期', 100, 'date'], ['drug', '药品', 140, 'note'],
        ['spec', '规格', 100, 'note'], ['batch', '批号', 110, 'fixed'],
        ['serial', '序列号', 130, 'fixed'], ['expiry', '效期', 100, 'date'],
        ['qty_in', '入库', 64, 'result'], ['unit', '单位', 60, 'result'],
        ['dispensed', '发药', 64, 'result'], ['disposed', '处置', 64, 'result'],
        ['pack_remain', '整盒剩余', 84, 'result'], ['loose_remain', '散片库存', 84, 'result'],
        ['status', '状态', 76, 'result'],
    ];

    // ================================================================
    // 器械流转
    // ================================================================
    function deviceLedgerMain(pid, cid) {
        const center = getCenterOr404(pid, cid);
        const batches = [];
        DB.q('SELECT * FROM device_streams WHERE center_id=? AND deleted_at IS NULL ORDER BY seq ASC, id ASC', [cid])
            .forEach((s) => {
                DB.q('SELECT * FROM device_records WHERE stream_id=? AND deleted_at IS NULL ORDER BY id ASC', [s.id])
                    .forEach((rec) => batches.push({ s: s, r: rec }));
            });
        batches.sort((a, b) => {
            const da = a.r.inbound_date || '', db = b.r.inbound_date || '';
            if (!da !== !db) return da ? -1 : 1;
            if (da !== db) return da < db ? -1 : 1;
            if ((a.s.seq || 0) !== (b.s.seq || 0)) return (a.s.seq || 0) - (b.s.seq || 0);
            return a.r.id - b.r.id;
        });
        const rows = [];
        let recCount = 0, totalIn = 0, totalUse = 0, totalRecover = 0, totalPending = 0;
        batches.forEach((item) => {
            recCount++;
            const rec = item.r, s = item.s;
            const qtyIn = intOrZero(rec.qty);
            let used = 0, recovered = 0, pending = 0;
            DB.q('SELECT * FROM device_outbounds WHERE record_id=? AND deleted_at IS NULL', [rec.id])
                .forEach((ob) => {
                    const qty = intOrZero(ob.qty);
                    if ((ob.kind || 'use') === 'recover') { recovered += qty; return; }
                    used += qty;
                    if ((ob.empty_pack || '') === '有' && !ob.pack_return_id) pending += qty;
                });
            totalIn += qtyIn; totalUse += used; totalRecover += recovered; totalPending += pending;
            rows.push([
                rec.inbound_date || '', s.name || '', rec.spec_model || '', rec.batch_no || '',
                rec.serial_no || '', rec.expiry_date || '', qtyIn, used, recovered, pending,
                qtyIn - used - recovered,
            ]);
        });
        const payload = ledgerBatchSheet(cid, center, DEVICE_BATCH_COLS, rows, '器械流转');
        payload.meta = recCount + ' 批入库 · 入库 ' + totalIn + ' 件 · 使用 ' + totalUse +
            ' 件 · 回收 ' + totalRecover + ' 件 · 空包待退 ' + totalPending + ' 件';
        return payload;
    }

    function deviceDetailSheets(cid) {
        const packRets = {};
        DB.q('SELECT * FROM device_pack_returns WHERE center_id=? AND deleted_at IS NULL', [cid])
            .forEach((r) => { packRets[r.id] = r; });
        const recs = DB.q(
            'SELECT r.*, s.name AS stream_name FROM device_records r ' +
            'JOIN device_streams s ON s.id = r.stream_id ' +
            'WHERE s.center_id=? AND r.deleted_at IS NULL AND s.deleted_at IS NULL ' +
            'ORDER BY r.inbound_date ASC, r.id ASC', [cid]);
        const useRows = [], recoverRows = [], packRows = [];
        recs.forEach((rec) => {
            const obs = DB.q(
                'SELECT o.*, sub.random_no AS s_random, sub.name AS s_name, sub.group_name AS s_group ' +
                'FROM device_outbounds o LEFT JOIN subjects sub ON sub.id = o.subject_id ' +
                'WHERE o.record_id=? AND o.deleted_at IS NULL ORDER BY o.use_date ASC, o.id ASC', [rec.id]);
            obs.forEach((ob) => {
                const qty = intOrZero(ob.qty);
                const subject = subjLabel(ob);
                const stream = rec.stream_name || '', model = rec.spec_model || '';
                const batch = rec.batch_no || '', serial = rec.serial_no || '';
                if ((ob.kind || 'use') === 'recover') {
                    recoverRows.push([
                        stream, model, batch, serial, ob.use_date || '', qty,
                        ob.doc_no || '', ob.reason || '', ob.note || '',
                    ]);
                    return;
                }
                useRows.push([
                    stream, model, batch, serial, ob.use_date || '', subject || '—', qty,
                    ob.empty_pack || '—', ob.doc_no || '', ob.reason || '', ob.note || '',
                ]);
                if ((ob.empty_pack || '') !== '有') return;
                const pr = ob.pack_return_id ? packRets[ob.pack_return_id] : null;
                packRows.push([
                    stream, model, batch, ob.use_date || '', qty, subject || '—',
                    pr ? '已回收' : '待回收', pr ? pr.ret_date || '' : '', pr ? pr.track_no || '' : '',
                    combineNote(ob.note || '', pr ? pr.note || '' : ''),
                ]);
            });
        });
        return [
            detailSheet('使用明细',
                ['流水', '型号', '批号', '序列号', '使用日期', '受试者', '数量', '空包装', '单据号', '原因', '备注'],
                useRows),
            detailSheet('回收明细',
                ['流水', '型号', '批号', '序列号', '回收日期', '数量', '单据号', '原因', '备注'],
                recoverRows),
            detailSheet('空包明细',
                ['流水', '型号', '批号', '使用日期', '数量', '受试者', '状态', '回收日期', '回收单号', '备注'],
                packRows),
        ];
    }

    // ================================================================
    // 药物流转
    // ================================================================
    function drugLedgerMain(pid, cid) {
        const center = getCenterOr404(pid, cid);
        const drugs = DB.q('SELECT * FROM drugs WHERE center_id=? AND deleted_at IS NULL ORDER BY seq ASC, id ASC', [cid]);
        const batches = [];
        let drugCount = 0;
        drugs.forEach((drug) => {
            drugCount++;
            DB.q('SELECT * FROM drug_lots WHERE drug_id=? AND deleted_at IS NULL ORDER BY id ASC', [drug.id])
                .forEach((lot) => batches.push({ d: drug, lot: lot }));
        });
        batches.sort((a, b) => {
            const da = a.lot.recv_date || '', db = b.lot.recv_date || '';
            if (!da !== !db) return da ? -1 : 1;
            if (da !== db) return da < db ? -1 : 1;
            if ((a.d.seq || 0) !== (b.d.seq || 0)) return (a.d.seq || 0) - (b.d.seq || 0);
            return a.lot.id - b.lot.id;
        });
        const rows = [];
        batches.forEach((item) => {
            const drug = item.d, lot = item.lot;
            const kinds = DB.q(
                "SELECT kind, COALESCE(SUM(qty), 0) AS s FROM drug_movements " +
                "WHERE src_type='lot' AND src_id=? AND deleted_at IS NULL GROUP BY kind", [lot.id]);
            let dispensed = 0, disposed = 0;
            kinds.forEach((k) => {
                if (k.kind === 'dispense') dispensed += intOrZero(k.s);
                if (k.kind === 'return' || k.kind === 'destroy') disposed += intOrZero(k.s);
            });
            let looseRemain = 0;
            DB.q('SELECT id FROM drug_loose WHERE batch_id=? AND deleted_at IS NULL', [lot.id])
                .forEach((lo) => { looseRemain += nodeRemain('loose', lo.id) || 0; });
            const remain = nodeRemain('lot', lot.id) || 0;
            let status;
            if ((lot.status || '已入库') !== '已入库') status = '待入库';
            else if (remain > 0 || looseRemain > 0) status = '在库';
            else status = '已出清';
            rows.push([
                lot.recv_date || '', drug.name || '', drug.spec || '', lot.lot || '', lot.serial || '',
                lot.expiry || '', intOrZero(lot.qty), drug.pack_unit || '', dispensed, disposed,
                remain, looseRemain, status,
            ]);
        });
        const dispCount = intOrZero(DB.scalar(
            "SELECT COUNT(*) AS s FROM drug_movements m JOIN drugs d ON d.id = m.drug_id " +
            "WHERE d.center_id=? AND m.deleted_at IS NULL AND d.deleted_at IS NULL AND m.kind='dispense'", [cid]));
        const packPending = intOrZero(DB.scalar(
            'SELECT COALESCE(SUM(p.qty), 0) AS s FROM drug_packs p JOIN drugs d ON d.id = p.drug_id ' +
            'WHERE d.center_id=? AND p.deleted_at IS NULL AND d.deleted_at IS NULL AND p.return_id IS NULL', [cid]));
        const payload = ledgerBatchSheet(cid, center, DRUG_BATCH_COLS, rows, '药物流转');
        payload.meta = batches.length + ' 个批次 · ' + drugCount + ' 种药品 · 发药 ' + dispCount +
            ' 次 · 空包待回收 ' + packPending + ' 个';
        return payload;
    }

    function drugDetailSheets(cid) {
        const packRets = {};
        DB.q('SELECT * FROM drug_pack_returns WHERE center_id=? AND deleted_at IS NULL', [cid])
            .forEach((r) => { packRets[r.id] = r; });
        const packRows = DB.q(
            'SELECT p.*, d.name AS d_name, sub.random_no AS s_random, sub.name AS s_name, sub.group_name AS s_group ' +
            'FROM drug_packs p JOIN drugs d ON d.id = p.drug_id ' +
            'LEFT JOIN subjects sub ON sub.id = p.subject_id ' +
            'WHERE d.center_id=? AND p.deleted_at IS NULL AND d.deleted_at IS NULL ' +
            'ORDER BY p.recv_date ASC, p.id ASC', [cid]).map((p) => {
            const pr = p.return_id ? packRets[p.return_id] : null;
            return [
                p.d_name || '', p.lot || '—', p.kit_no || '', intOrZero(p.qty),
                subjLabel(p) || '—', p.recv_date || '', pr ? '已回收' : '待回收',
                pr ? pr.ret_date || '' : '', pr ? pr.track_no || '' : '',
                combineNote(p.note || '', pr ? pr.note || '' : ''),
            ];
        });

        const dispenseRows = [], returnRows = [], looseRows = [];
        const lots = DB.q(
            'SELECT l.*, d.name AS drug_name, d.spec AS drug_spec, d.pack_unit, d.conv, ' +
            'd.content_unit, d.center_id AS d_center_id ' +
            'FROM drug_lots l JOIN drugs d ON d.id = l.drug_id ' +
            'WHERE d.center_id=? AND l.deleted_at IS NULL AND d.deleted_at IS NULL ' +
            'ORDER BY l.recv_date ASC, l.id ASC', [cid]);
        lots.forEach((lot) => {
            const mu = lot.conv ? (lot.content_unit || '片') : (lot.pack_unit || '');
            const packUnit = lot.pack_unit || '';
            const loose = DB.q('SELECT * FROM drug_loose WHERE batch_id=? AND deleted_at IS NULL ORDER BY id ASC', [lot.id]);
            const looseIds = new Set(loose.map((lo) => lo.id));
            const movs = DB.q(
                'SELECT m.*, sub.random_no AS s_random, sub.name AS s_name, sub.group_name AS s_group ' +
                'FROM drug_movements m LEFT JOIN subjects sub ON sub.id = m.subject_id ' +
                'WHERE m.drug_id=? AND m.deleted_at IS NULL ORDER BY m.mov_date ASC, m.id ASC', [lot.drug_id]);
            const lotMovs = movs.filter((m) =>
                (m.src_type === 'lot' && Number(m.src_id) === Number(lot.id)) ||
                (m.src_type === 'loose' && looseIds.has(Number(m.src_id))));
            const lotMovIds = new Set(lotMovs.map((m) => m.id));
            const lotRets = DB.q(
                'SELECT rt.*, m.subject_id AS subject_id, m.win AS win, ' +
                'sub.random_no AS s_random, sub.name AS s_name, sub.group_name AS s_group ' +
                'FROM drug_dispense_returns rt JOIN drug_movements m ON m.id = rt.mov_id ' +
                'LEFT JOIN subjects sub ON sub.id = m.subject_id ' +
                'WHERE rt.deleted_at IS NULL AND m.deleted_at IS NULL AND m.drug_id=? ' +
                'ORDER BY rt.ret_date ASC, rt.id ASC', [lot.drug_id])
                .filter((rt) => lotMovIds.has(rt.mov_id));
            const batchLabel = lot.lot || '—';

            lotMovs.forEach((m) => {
                const unit = m.src_type === 'lot' ? packUnit : mu;
                if (m.kind === 'dispense') {
                    dispenseRows.push([
                        lot.drug_name || '', lot.drug_spec || '', batchLabel, m.mov_date || '',
                        m.src_type === 'lot' ? '整盒' : '散片', subjLabel(m) || '—', m.win || '',
                        intOrZero(m.qty), unit, m.status || '使用中',
                        (m.status || '') === '已返还' ? (m.ret_date || '') : '',
                        m.track_no || '', m.note || '',
                    ]);
                    return;
                }
                if (m.src_type === 'lot') {
                    returnRows.push([
                        lot.drug_name || '', batchLabel, m.mov_date || '',
                        m.kind === 'return' ? '退回申办方' : '销毁', '—',
                        intOrZero(m.qty), unit, m.track_no || '', m.note || '',
                    ]);
                }
            });
            lotRets.forEach((rt) => {
                let label, qty, unit;
                if (rt.dest === 'in_pack') { label = '入库 · 完整包装'; qty = intOrZero(rt.packs); unit = packUnit; }
                else if (rt.dest === 'in') {
                    if (rt.loose_id) { label = '入库 · 拆零散片'; qty = intOrZero(rt.qty); unit = mu; }
                    else { label = '入库补回'; qty = intOrZero(rt.qty); unit = packUnit; }
                } else if (rt.dest === 'return') { label = '退回申办方'; qty = intOrZero(rt.qty); unit = mu; }
                else { label = '销毁'; qty = intOrZero(rt.qty); unit = mu; }
                returnRows.push([
                    lot.drug_name || '', batchLabel, rt.ret_date || '', label,
                    subjLabel(rt) || '—', qty, unit, rt.track_no || '', rt.note || '',
                ]);
            });
            loose.forEach((lo) => {
                const poolLabel = '散片池 ' + (lo.recv_date || lo.id);
                lotRets.filter((rt) => Number(rt.loose_id) === Number(lo.id)).forEach((rt) => {
                    looseRows.push([
                        lot.drug_name || '', batchLabel, poolLabel, rt.ret_date || '', '入池',
                        subjLabel(rt) || '—', intOrZero(rt.qty), mu, rt.track_no || '', rt.note || '',
                    ]);
                });
                lotMovs.filter((m) => m.src_type === 'loose' && Number(m.src_id) === Number(lo.id)).forEach((m) => {
                    const kind = m.kind === 'dispense' ? '发放'
                        : (m.kind === 'return' ? '退回申办方' : '销毁');
                    looseRows.push([
                        lot.drug_name || '', batchLabel, poolLabel, m.mov_date || '', kind,
                        (m.kind === 'dispense' ? subjLabel(m) : '') || '—',
                        intOrZero(m.qty), mu, m.track_no || '', m.note || '',
                    ]);
                });
            });
        });
        return [
            detailSheet('发药明细',
                ['药品', '规格', '入库批次', '日期', '来源', '受试者', '窗期', '数量', '单位', '状态', '返还日', '单据号', '备注'],
                dispenseRows),
            detailSheet('返还与处置',
                ['药品', '入库批次', '日期', '去向', '受试者', '数量', '单位', '单据号', '备注'],
                returnRows),
            detailSheet('散片明细',
                ['药品', '入库批次', '散片池', '日期', '方向', '受试者', '数量', '单位', '单据号', '备注'],
                looseRows),
            detailSheet('空包明细',
                ['药品', '批号', 'Kit编号', '数量', '受试者', '登记日期', '状态', '回收日期', '回收单号', '备注'],
                packRows),
        ];
    }

    function ledgerPayload(pid, cid, includeDetails) {
        const project = getProjectOr404(pid);
        const mode = (project.supply_mode || 'device') === 'drug' ? 'drug' : 'device';
        const main = mode === 'drug' ? drugLedgerMain(pid, cid) : deviceLedgerMain(pid, cid);
        const payload = {
            sheets: (main.sheets || []).slice(),
            total: main.total || 0,
            meta: main.meta || '',
            workbook_name: main.workbook_name || (mode === 'drug' ? '药物流转' : '器械流转'),
        };
        if (includeDetails) {
            const details = mode === 'drug' ? drugDetailSheets(cid) : deviceDetailSheets(cid);
            payload.sheets = payload.sheets.concat(details);
            payload.total += details.reduce((n, s) => n + (s.rows || []).length, 0);
        }
        return { mode: mode, payload: payload };
    }

    function ledgerFileName(pid, cid) {
        const project = getProjectOr404(pid);
        const center = getCenterOr404(pid, cid);
        const mode = (project.supply_mode || 'device') === 'drug' ? 'drug' : 'device';
        const label = mode === 'drug' ? '药物流转' : '器械流转';
        const centerLabel = center.center_no ? (center.center_no + '中心') : (center.center_name || '中心');
        return centerLabel + '-' + label + '-' + U.todayISO() + '.xlsx';
    }

    function exportCenter(pid, cid) {
        const built = ledgerPayload(pid, cid, true);
        const filename = ledgerFileName(pid, cid);
        return window.CRA_EXPORT.downloadPayload(built.payload, filename);
    }

    API.get('/api/projects/:pid/centers/:cid/supply-ledger', (ctx) => {
        const built = ledgerPayload(ctx.params.pid, ctx.params.cid, false);
        return Object.assign({ ok: true }, built.payload);
    });
    API.get('/api/projects/:pid/centers/:cid/supply-ledger/export', (ctx) => {
        const built = ledgerPayload(ctx.params.pid, ctx.params.cid, true);
        const filename = ledgerFileName(ctx.params.pid, ctx.params.cid);
        const blob = window.CRA_EXPORT.buildTableBlob(built.payload);
        return {
            __blob: blob,
            headers: {
                'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(filename),
                'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            },
        };
    });

    window.CRA_LEDGER = {
        ledgerPayload: ledgerPayload,
        ledgerFileName: ledgerFileName,
        exportCenter: exportCenter,
    };
})();
