/* 项目 / 中心 / 资料 / 设置 / 备份 / 回收站 接口 */
(function () {
    const API = window.CRA_API;
    const DB = window.CRA_DB;
    const D = window.CRA_DOMAIN;
    const U = window.CRA_UTIL;
    const { nowTs } = U;

    // ---------------- 全局设置 ----------------
    API.get('/api/settings', () => {
        const cfg = {};
        D.SETTING_KEYS.forEach((k) => { cfg[k] = ''; });
        for (const r of DB.q('SELECT key, value FROM settings')) cfg[r.key] = r.value;
        return cfg;
    });
    API.post('/api/settings', (ctx) => {
        DB.tx(() => {
            for (const key of D.SETTING_KEYS) {
                const value = String(ctx.body[key] || '').trim();
                DB.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [key, value]);
            }
        });
        return { ok: true };
    });

    // ---------------- 备份（网页版：完整 .sqlite 导出 / 导入替换） ----------------
    API.get('/api/backup/export-options', () => {
        const rows = DB.q("SELECT * FROM projects WHERE deleted_at IS NULL ORDER BY sort_index ASC, id ASC");
        const items = rows.map((r) => {
            const p = D.rowToProject(r);
            return {
                id: p.id, sort_letter: p.seq_letter, short_name: p.short_name, scheme_code: p.scheme_code,
                center_count: DB.scalar('SELECT COUNT(*) FROM centers WHERE project_id=? AND deleted_at IS NULL', [p.id]) || 0,
                subject_count: DB.scalar('SELECT COUNT(*) FROM subjects WHERE project_id=? AND deleted_at IS NULL', [p.id]) || 0,
                archived: !!p.archived_at,
            };
        });
        return { ok: true, items };
    });
    API.post('/api/backup/export', async () => {
        const bytes = DB.exportBytes();
        const d = new Date();
        const stamp = d.getFullYear() + U.pad2(d.getMonth() + 1) + U.pad2(d.getDate()) + '_' + U.pad2(d.getHours()) + U.pad2(d.getMinutes());
        const fname = 'CRA工作台备份_' + stamp + '.sqlite';
        return {
            __blob: new Blob([bytes], { type: 'application/octet-stream' }),
            headers: {
                'Content-Type': 'application/octet-stream',
                'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(fname),
            },
        };
    });
    API.post('/api/backup/import', async (ctx) => {
        const body = ctx.body;
        if (!body || typeof body.get !== 'function') throw new API.Error(400, '请选择备份文件（.sqlite）');
        const file = body.get('file');
        if (!file) throw new API.Error(400, '请选择备份文件（.sqlite）');
        const buf = await file.arrayBuffer();
        await DB.replaceWithBytes(new Uint8Array(buf));
        const imported = DB.q("SELECT * FROM projects WHERE deleted_at IS NULL ORDER BY sort_index ASC, id ASC").map((r) => {
            const p = D.rowToProject(r);
            return { letter: p.seq_letter, name: p.short_name, archived: !!p.archived_at };
        });
        return { ok: true, imported, warnings: ['已用备份文件替换当前浏览器内数据库（网页版为整库恢复）'] };
    });

    // ---------------- 项目 ----------------
    API.get('/api/projects', (ctx) => {
        const deleted = ctx.query.deleted === '1';
        const sql = 'SELECT * FROM projects ' + (deleted
            ? 'WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC'
            : "WHERE deleted_at IS NULL AND archived_at='' ORDER BY sort_index ASC, id ASC");
        return DB.q(sql).map(D.rowToProject);
    });

    function usedLetters(pid) {
        const rows = DB.q('SELECT sort_letter FROM projects WHERE deleted_at IS NULL AND id<>?', [-1 == pid ? -1 : (pid == null ? -1 : pid)]);
        return new Set(rows.map((r) => U.cleanProjectLetter(r.sort_letter)).filter(Boolean));
    }
    function nextLetter(used) {
        let n = 1;
        while (used.has(U.indexToLetter(n))) n++;
        return U.indexToLetter(n);
    }
    function projectPayload(body) {
        const shortName = String(body.short_name || '').trim();
        if (!shortName) throw new API.Error(400, '项目简称不能为空');
        let projectType = String(body.project_type || '其他').trim();
        if (!D.PROJECT_TYPES.includes(projectType)) projectType = '其他';
        let supplyMode = String(body.supply_mode || '').trim();
        if (!D.SUPPLY_MODES.includes(supplyMode)) {
            supplyMode = D.SUPPLY_MODE_MAP[projectType] || '';
            if (!D.SUPPLY_MODES.includes(supplyMode)) supplyMode = 'drug';
        }
        return {
            short_name: shortName, project_type: projectType, supply_mode: supplyMode,
            protocol_version: String(body.protocol_version || '').trim(),
            sponsor: String(body.sponsor || '').trim(),
            scheme_code: String(body.scheme_code || '').trim(),
        };
    }
    API.post('/api/projects', (ctx) => {
        const data = projectPayload(ctx.body);
        const used = usedLetters(null);
        let letter;
        if (ctx.body.seq_letter) {
            letter = U.cleanProjectLetter(ctx.body.seq_letter);
            if (!letter) throw new API.Error(400, '项目序号只能使用大写英文字母（A、B、C…）');
            if (used.has(letter)) throw new API.Error(400, '序号 ' + letter + ' 已被其他项目使用');
        } else letter = nextLetter(used);
        if (data.scheme_code) {
            if (DB.q1('SELECT id FROM projects WHERE scheme_code=? AND id<>? AND deleted_at IS NULL', [data.scheme_code, -1])) {
                throw new API.Error(400, '方案编号 ' + data.scheme_code + ' 已被其他项目使用');
            }
        }
        return DB.tx(() => {
            const r = DB.run(
                'INSERT INTO projects (short_name, project_type, supply_mode, protocol_version, sponsor, scheme_code, sort_index, sort_letter, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
                [data.short_name, data.project_type, data.supply_mode, data.protocol_version, data.sponsor, data.scheme_code, U.letterToIndex(letter), letter, nowTs()]);
            DB.run('INSERT INTO notify_settings(project_id) VALUES (?)', [r.lastId]);
            D.defaultRuleset(r.lastId);
            return { ok: true, project: D.rowToProject(DB.q1('SELECT * FROM projects WHERE id=?', [r.lastId])) };
        });
    });
    API.put('/api/projects/:pid', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const data = projectPayload(ctx.body);
        if (data.scheme_code && DB.q1('SELECT id FROM projects WHERE scheme_code=? AND id<>? AND deleted_at IS NULL', [data.scheme_code, pid])) {
            throw new API.Error(400, '方案编号 ' + data.scheme_code + ' 已被其他项目使用');
        }
        let letter = null;
        if (ctx.body.seq_letter) {
            letter = U.cleanProjectLetter(ctx.body.seq_letter);
            if (!letter) throw new API.Error(400, '项目序号只能使用大写英文字母（A、B、C…）');
            if (usedLetters(pid).has(letter)) throw new API.Error(400, '序号 ' + letter + ' 已被其他项目使用');
        }
        if (letter) {
            DB.run('UPDATE projects SET short_name=?, project_type=?, supply_mode=?, protocol_version=?, sponsor=?, scheme_code=?, sort_index=?, sort_letter=? WHERE id=? AND deleted_at IS NULL',
                [data.short_name, data.project_type, data.supply_mode, data.protocol_version, data.sponsor, data.scheme_code, U.letterToIndex(letter), letter, pid]);
        } else {
            DB.run('UPDATE projects SET short_name=?, project_type=?, supply_mode=?, protocol_version=?, sponsor=?, scheme_code=? WHERE id=? AND deleted_at IS NULL',
                [data.short_name, data.project_type, data.supply_mode, data.protocol_version, data.sponsor, data.scheme_code, pid]);
        }
        return { ok: true, project: D.rowToProject(DB.q1('SELECT * FROM projects WHERE id=?', [pid])) };
    });
    API.del('/api/projects/:pid', (ctx) => {
        const pid = ctx.params.pid;
        if (ctx.query.purge === '1') {
            D.getProject(pid, true);
            DB.tx(() => D.purgeRows('projects', [pid]));
            return { ok: true, purged: true };
        }
        D.getProject(pid);
        const r = DB.tx(() => D.softDeleteTree('projects', [pid]));
        return { ok: true, deleted: true, batch: r.batch, counts: r.counts };
    });
    API.post('/api/projects/:pid/restore', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid, true);
        const row = DB.q1('SELECT sort_letter, scheme_code, deletion_batch_id FROM projects WHERE id=?', [pid]);
        if (row && row.scheme_code && DB.q1('SELECT id FROM projects WHERE scheme_code=? AND id<>? AND deleted_at IS NULL', [row.scheme_code, pid])) {
            throw new API.Error(400, '方案编号 ' + row.scheme_code + ' 已被其他项目使用，请先调整编号后再恢复');
        }
        const used = usedLetters(pid);
        let letter = U.cleanProjectLetter(row && row.sort_letter);
        if (!letter || used.has(letter)) letter = nextLetter(used);
        DB.tx(() => {
            DB.run('UPDATE projects SET sort_index=?, sort_letter=? WHERE id=? AND deleted_at IS NOT NULL', [U.letterToIndex(letter), letter, pid]);
            D.restoreBatch(row ? row.deletion_batch_id : null);
        });
        const p = D.rowToProject(DB.q1('SELECT * FROM projects WHERE id=?', [pid]));
        return { ok: true, seq_letter: letter, scheme_code: p.scheme_code, project: p };
    });
    API.post('/api/projects/:pid/archive', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        let atype = String(ctx.body.archive_type || '').trim();
        if (!D.ARCHIVE_TYPES.includes(atype)) atype = '';
        DB.run("UPDATE projects SET archived_at=?, archive_type=? WHERE id=? AND deleted_at IS NULL", [nowTs(), atype, pid]);
        return { ok: true };
    });
    API.post('/api/projects/:pid/unarchive', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        DB.run("UPDATE projects SET archived_at='', archive_type='' WHERE id=? AND deleted_at IS NULL", [pid]);
        return { ok: true };
    });

    // ---------------- 中心 ----------------
    function normalizeCenterNo(raw) {
        const t = String(raw == null ? '' : raw).trim();
        if (!/^\d+$/.test(t)) return '';
        const n = parseInt(t, 10);
        return n >= 1 ? String(n) : '';
    }
    function normalizeDate(raw) {
        const t = String(raw == null ? '' : raw).trim();
        if (!t) return '';
        return U.parseISOStrict(t) || null;
    }
    function centerPayload(body, pid, excludeId) {
        const centerNo = normalizeCenterNo(body.center_no);
        if (!centerNo) throw new API.Error(400, '中心号需为正整数，如 1、2、10');
        const centerName = String(body.center_name || '').trim();
        if (!centerName) throw new API.Error(400, '中心名称不能为空');
        const piName = String(body.pi_name || '').trim();
        const plannedRaw = String(body.planned == null ? '' : body.planned).trim();
        let planned = null;
        if (plannedRaw) {
            if (!/^\d+$/.test(plannedRaw)) throw new API.Error(400, '计划入组需为非负整数');
            planned = parseInt(plannedRaw, 10);
        }
        const startDate = normalizeDate(body.start_date);
        const endDate = normalizeDate(body.end_date);
        if (startDate === null) throw new API.Error(400, '启动时间格式应为 YYYY-MM-DD');
        if (endDate === null) throw new API.Error(400, '结束时间格式应为 YYYY-MM-DD');
        if (startDate && endDate && startDate > endDate) throw new API.Error(400, '启动时间不能晚于结束时间');
        let sql = 'SELECT id FROM centers WHERE project_id=? AND center_no=? AND deleted_at IS NULL';
        const params = [pid, centerNo];
        if (excludeId != null) { sql += ' AND id<>?'; params.push(excludeId); }
        if (DB.q1(sql, params)) throw new API.Error(400, '中心号 ' + centerNo + ' 已存在');
        return { center_no: centerNo, center_name: centerName, pi_name: piName, planned, start_date: startDate, end_date: endDate };
    }
    API.get('/api/projects/:pid/centers', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const archived = ctx.query.archived || '0';
        if (!['0', '1', 'all'].includes(archived)) throw new API.Error(400, '归档筛选参数不正确');
        let where = 'c.project_id=? AND c.deleted_at IS NULL';
        let order = 'CAST(c.center_no AS INTEGER) ASC, c.id ASC';
        if (archived === '0') where += " AND c.archived_at=''";
        else if (archived === '1') { where += " AND c.archived_at<>''"; order = 'c.archived_at DESC, ' + order; }
        const rows = DB.q(
            'SELECT c.*, (SELECT COUNT(*) FROM investigators i WHERE i.center_id=c.id AND i.deleted_at IS NULL AND i.gcp_expiry<>"" AND i.gcp_expiry <= date("now", "+" || COALESCE(i.reminder_days,60) || " days")) AS gcp_issue_count FROM centers c WHERE ' + where + ' ORDER BY ' + order,
            [pid]);
        const centers = rows.map(D.rowToCenter);
        centers.forEach((c) => { c.enrolled = D.enrolledCount(c.id); });
        return { ok: true, centers };
    });
    API.post('/api/projects/:pid/centers', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const data = centerPayload(ctx.body, pid, null);
        const r = DB.run('INSERT INTO centers (project_id, center_no, center_name, pi_name, planned, start_date, end_date, created_at) VALUES (?,?,?,?,?,?,?,?)',
            [pid, data.center_no, data.center_name, data.pi_name, data.planned, data.start_date, data.end_date, nowTs()]);
        return { ok: true, center: D.rowToCenter(DB.q1('SELECT * FROM centers WHERE id=?', [r.lastId])) };
    });
    API.put('/api/centers/:cid', (ctx) => {
        const row = D.getCenter(ctx.params.cid);
        const data = centerPayload(ctx.body, row.project_id, row.id);
        DB.run('UPDATE centers SET center_no=?, center_name=?, pi_name=?, planned=?, start_date=?, end_date=? WHERE id=? AND deleted_at IS NULL',
            [data.center_no, data.center_name, data.pi_name, data.planned, data.start_date, data.end_date, row.id]);
        return { ok: true, center: D.rowToCenter(DB.q1('SELECT * FROM centers WHERE id=?', [row.id])) };
    });
    API.post('/api/centers/:cid/archive', (ctx) => {
        const row = D.getCenter(ctx.params.cid);
        DB.run("UPDATE centers SET archived_at=? WHERE id=? AND deleted_at IS NULL AND archived_at=''", [nowTs(), row.id]);
        return { ok: true, center: D.rowToCenter(DB.q1('SELECT * FROM centers WHERE id=?', [row.id])) };
    });
    API.post('/api/centers/:cid/unarchive', (ctx) => {
        const row = D.getCenter(ctx.params.cid);
        DB.run("UPDATE centers SET archived_at='' WHERE id=? AND deleted_at IS NULL", [row.id]);
        return { ok: true, center: D.rowToCenter(DB.q1('SELECT * FROM centers WHERE id=?', [row.id])) };
    });
    API.del('/api/centers/:cid', (ctx) => {
        const row = D.getCenter(ctx.params.cid);
        DB.tx(() => D.softDeleteTree('centers', [row.id]));
        return { ok: true, deleted: true };
    });

    // ---------------- 项目资料 ----------------
    function materialRow(row) {
        const centerLabel = row.center_id == null ? '全项目' : ((row.center_no || '') + '中心｜' + (row.center_name || ''));
        return {
            id: row.id, project_id: row.project_id, center_id: row.center_id, center_label: centerLabel,
            title: row.title, content: row.content, created_at: row.created_at, updated_at: row.updated_at,
        };
    }
    function materialPayload(body, pid) {
        let centerId = null;
        if (body.center_id != null && String(body.center_id).trim() !== '') {
            const text = String(body.center_id).trim();
            if (!/^\d+$/.test(text) || Number(text) < 1) throw new API.Error(400, '资料归属请选择全项目或当前项目中心');
            const c = DB.q1('SELECT id FROM centers WHERE id=? AND project_id=? AND deleted_at IS NULL', [Number(text), pid]);
            if (!c) throw new API.Error(400, '资料归属请选择全项目或当前项目中心');
            centerId = Number(text);
        }
        const title = String(body.title || '').trim();
        const content = String(body.content || '').trim();
        if (!title) throw new API.Error(400, '请填写资料标题');
        if (title.length > 200) throw new API.Error(400, '资料标题最多 200 字');
        if (!content) throw new API.Error(400, '请填写资料内容');
        if (content.length > 50000) throw new API.Error(400, '资料内容最多 50000 字');
        return { center_id: centerId, title, content };
    }
    API.get('/api/projects/:pid/materials', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const where = ['m.project_id=?', 'm.deleted_at IS NULL'];
        const params = [pid];
        if (ctx.query.center_id) {
            const cid = Number(ctx.query.center_id);
            const c = DB.q1('SELECT id FROM centers WHERE id=? AND project_id=? AND deleted_at IS NULL', [cid, pid]);
            if (!c) throw new API.Error(400, '资料归属请选择全项目或当前项目中心');
            where.push('(m.center_id IS NULL OR m.center_id=?)'); params.push(cid);
        }
        const q = String(ctx.query.q || '').trim();
        if (q) { where.push('(instr(LOWER(m.title), LOWER(?))>0 OR instr(LOWER(m.content), LOWER(?))>0)'); params.push(q, q); }
        const rows = DB.q('SELECT m.*, c.center_no, c.center_name FROM project_materials m LEFT JOIN centers c ON c.id=m.center_id WHERE ' + where.join(' AND ') + ' ORDER BY m.updated_at DESC, m.id DESC', params);
        return { ok: true, items: rows.map(materialRow) };
    });
    API.post('/api/projects/:pid/materials', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const data = materialPayload(ctx.body, pid);
        const ts = nowTs();
        const r = DB.run('INSERT INTO project_materials (project_id, center_id, title, content, created_at, updated_at) VALUES (?,?,?,?,?,?)',
            [pid, data.center_id, data.title, data.content, ts, ts]);
        return { ok: true, item: materialRow(DB.q1('SELECT m.*, c.center_no, c.center_name FROM project_materials m LEFT JOIN centers c ON c.id=m.center_id WHERE m.id=?', [r.lastId])) };
    });
    API.put('/api/projects/:pid/materials/:mid', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const row = DB.q1('SELECT * FROM project_materials WHERE id=? AND project_id=? AND deleted_at IS NULL', [ctx.params.mid, pid]);
        if (!row) throw new API.Error(404, '资料不存在');
        const data = materialPayload(ctx.body, pid);
        const ts = nowTs();
        DB.run('UPDATE project_materials SET center_id=?, title=?, content=?, updated_at=? WHERE id=?', [data.center_id, data.title, data.content, ts, row.id]);
        return { ok: true, item: materialRow(DB.q1('SELECT m.*, c.center_no, c.center_name FROM project_materials m LEFT JOIN centers c ON c.id=m.center_id WHERE m.id=?', [row.id])) };
    });
    API.del('/api/projects/:pid/materials/:mid', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const row = DB.q1('SELECT * FROM project_materials WHERE id=? AND project_id=? AND deleted_at IS NULL', [ctx.params.mid, pid]);
        if (!row) throw new API.Error(404, '资料不存在');
        DB.tx(() => D.softDeleteTree('project_materials', [row.id]));
        return { ok: true, deleted: true };
    });

    // ---------------- 删除影响预览 ----------------
    const RECYCLE_TABLES = {
        centers: ['研究中心', 'project_id=?'],
        project_rulesets: ['随访规则集', 'project_id=?'],
        project_groups: ['方案分组', 'project_id=?'],
        visit_rules: ['随访规则', 'project_id=?'],
        endpoints: ['终点事件', 'project_id=?'],
        subjects: ['受试者', 'project_id=?'],
        monitoring_logs: ['监查记录', 'project_id=?'],
        sae_records: ['SAE记录', 'project_id=?'],
        ae_records: ['AE记录', 'project_id=?'],
        subject_histories: ['既往史', 'project_id=?'],
        pd_records: ['PD记录', 'project_id=?'],
        conmed_records: ['合并用药', 'project_id=?'],
        ethics_reviews: ['伦理年审', 'project_id=?'],
        equipment: ['仪器设备', 'project_id=?'],
        custom_trackers: ['自定义追踪', 'project_id=?'],
        task_logs: ['任务记录', 'project_id=?'],
        unscheduled_visits: ['计划外访视', 'subject_id IN (SELECT id FROM subjects WHERE project_id=?)'],
        project_notes: ['项目记事', 'project_id=?'],
        project_materials: ['项目资料', 'project_id=?'],
        investigators: ['研究者', 'center_id IN (SELECT id FROM centers WHERE project_id=?)'],
        ethics_contacts: ['伦理联系人', 'center_id IN (SELECT id FROM centers WHERE project_id=?)'],
        mounts: ['中心挂载', 'center_id IN (SELECT id FROM centers WHERE project_id=?)'],
    };
    const RECYCLE_PARENT = {
        subjects: ['centers', 'center_id'], project_materials: ['centers', 'center_id'],
        project_groups: ['project_rulesets', 'ruleset_id'], visit_rules: ['project_rulesets', 'ruleset_id'],
        endpoints: ['visit_rules', 'rule_id'], investigators: ['centers', 'center_id'],
        ethics_contacts: ['centers', 'center_id'], mounts: ['centers', 'center_id'],
        task_logs: ['centers', 'center_id'], ethics_reviews: ['centers', 'center_id'],
        equipment: ['centers', 'center_id'], custom_trackers: ['centers', 'center_id'],
        monitoring_logs: ['centers', 'center_id'], ae_records: ['subjects', 'subject_id'],
        sae_records: ['subjects', 'subject_id'], subject_histories: ['subjects', 'subject_id'],
        pd_records: ['subjects', 'subject_id'], conmed_records: ['subjects', 'subject_id'],
        unscheduled_visits: ['subjects', 'subject_id'],
    };
    function recycleLabel(table, row) {
        const d = row;
        if (table === 'centers') return (d.center_no || '') + ' · ' + (d.center_name || '（未命名）');
        if (['visit_rules', 'project_rulesets', 'project_groups', 'endpoints', 'equipment', 'custom_trackers'].includes(table)) return d.name || '（未命名）';
        if (table === 'subjects') {
            const parts = [];
            if (d.screening_no) parts.push('筛选号 ' + d.screening_no);
            if (d.random_no) parts.push('随机号 ' + d.random_no);
            if (d.name) parts.push(d.name);
            return parts.join(' · ') || '（未命名）';
        }
        if (table === 'monitoring_logs') return (d.monitor_date || '') + ' ' + (d.monitor_type || '');
        if (table === 'ae_records') return (d.ae_name || '（未命名）') + ' · v' + (d.version || 1);
        if (table === 'sae_records') return d.sae_name || '（未命名）';
        if (table === 'ethics_reviews') return (d.review_year || '') + '年度 · ' + (d.approval_no || '（未批准）');
        if (table === 'task_logs') return d.task_name || '（空）';
        if (table === 'unscheduled_visits') return (d.visit_date || '') + ' · ' + String(d.reason || '').slice(0, 30);
        if (table === 'project_materials') return d.title || '（无标题资料）';
        if (table === 'project_notes') return d.title || '（无标题便签）';
        if (table === 'investigators') return (d.name || '') + ' · ' + (d.role || '');
        if (table === 'ethics_contacts') return (d.name || '') + ' · ' + (d.position || '');
        if (table === 'mounts') return d.title || '（未命名）';
        if (table === 'subject_histories') return d.history_name || '（未命名）';
        if (table === 'pd_records') return String(d.event_desc || '').slice(0, 50) || '（空）';
        if (table === 'conmed_records') return d.drug_name || '（未命名）';
        return d.id != null ? String(d.id) : '?';
    }
    function recycleCenterInfo(table, row, pid) {
        const hasCenter = ['centers', 'subjects', 'investigators', 'ethics_contacts', 'mounts', 'ethics_reviews', 'equipment', 'custom_trackers', 'monitoring_logs', 'task_logs', 'project_materials'].includes(table);
        let cid = row.center_id;
        if (table === 'centers') return [row.center_no || '', row.center_name || ''];
        if (table === 'subjects') cid = row.center_id;
        if (!hasCenter || !cid) return ['', ''];
        const c = DB.q1('SELECT center_no, center_name FROM centers WHERE id=?', [cid]);
        return c ? [c.center_no || '', c.center_name || ''] : ['', ''];
    }
    function recycleBlockReason(table, row, pid) {
        if (table === 'subjects') {
            const clash = DB.q1('SELECT id FROM subjects WHERE project_id=? AND center_id=? AND screening_norm=? AND id<>? AND deleted_at IS NULL', [pid, row.center_id, row.screening_norm, row.id]);
            if (clash) return '筛选号 ' + row.screening_no + ' 已被其他受试者占用';
            if (row.random_norm) {
                const clash2 = DB.q1('SELECT id FROM subjects WHERE project_id=? AND random_norm=? AND id<>? AND deleted_at IS NULL', [pid, row.random_norm, row.id]);
                if (clash2) return '随机号 ' + row.random_no + ' 已被其他受试者占用';
            }
        } else if (table === 'project_groups') {
            if (DB.q1('SELECT id FROM project_groups WHERE project_id=? AND name=? AND id<>? AND deleted_at IS NULL', [pid, row.name, row.id])) return '组别名称「' + row.name + '」已被占用';
        } else if (table === 'project_rulesets') {
            if (DB.q1('SELECT id FROM project_rulesets WHERE project_id=? AND name=? AND id<>? AND deleted_at IS NULL', [pid, row.name, row.id])) return '规则集名称「' + row.name + '」已被占用';
        }
        const parent = RECYCLE_PARENT[table];
        if (parent) {
            const [pt, fk] = parent;
            const pidVal = row[fk];
            if (pidVal) {
                const p = DB.q1('SELECT deleted_at FROM ' + pt + ' WHERE id=?', [pidVal]);
                if (!p) return '所属' + (RECYCLE_TABLES[pt] ? RECYCLE_TABLES[pt][0] : pt) + '不存在';
                if (p.deleted_at != null) return '所属' + (RECYCLE_TABLES[pt] ? RECYCLE_TABLES[pt][0] : pt) + '仍在回收站，请先恢复';
            }
        }
        return null;
    }
    function resyncAfterRestore(table, row, pid) {
        if (table === 'subjects') { D.resyncSubjectRecords(row.id, pid); return; }
        if (['project_rulesets', 'visit_rules', 'endpoints'].includes(table)) {
            let rulesetId;
            if (table === 'project_rulesets') rulesetId = row.id;
            else if (table === 'visit_rules') rulesetId = row.ruleset_id || D.defaultRuleset(pid).id;
            else {
                const rule = DB.q1('SELECT ruleset_id, deleted_at FROM visit_rules WHERE id=?', [row.rule_id]);
                if (!rule || rule.deleted_at != null) return;
                rulesetId = rule.ruleset_id || D.defaultRuleset(pid).id;
            }
            for (const s of DB.q("SELECT id, group_name FROM subjects WHERE project_id=? AND status='入组' AND deleted_at IS NULL", [pid])) {
                if (D.rulesetForGroup(pid, s.group_name).id === rulesetId) D.resyncSubjectRecords(s.id, pid);
            }
        }
    }

    API.post('/api/deletion-impact', (ctx) => {
        const body = ctx.body;
        const table = String(body.table || '');
        const mode = body.mode || 'soft';
        const raw = Array.isArray(body.ids) ? body.ids : [body.id];
        const ids = raw.map(Number).filter((n) => Number.isFinite(n) && n > 0);
        if (!table || !ids.length) throw new API.Error(400, '删除对象不正确');
        const counts = D.impactCounts(table, ids, mode === 'purge');
        let blockers = [];
        if (table === 'subjects' && ids.length === 1) {
            const sid = ids[0];
            const checks = [
                ['发药记录', "SELECT COUNT(*) FROM drug_movements WHERE subject_id=? AND kind='dispense' AND deleted_at IS NULL"],
                ['器械使用记录', "SELECT COUNT(*) FROM device_outbounds WHERE subject_id=? AND kind='use' AND deleted_at IS NULL"],
                ['药物空包装', 'SELECT COUNT(*) FROM drug_packs WHERE subject_id=? AND deleted_at IS NULL'],
            ];
            for (const [label, sql] of checks) {
                const n = DB.scalar(sql, [sid]) || 0;
                if (n) blockers.push({ label, count: n });
            }
        }
        return { ok: true, table, mode, counts, lines: D.impactLines(counts), blockers };
    });

    API.get('/api/projects/:pid/recycle', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const items = [];
        const summary = {};
        for (const table of Object.keys(RECYCLE_TABLES)) {
            const [typeName, whereTpl] = RECYCLE_TABLES[table];
            const rows = DB.q('SELECT * FROM ' + table + ' WHERE ' + whereTpl + ' AND deleted_at IS NOT NULL', [pid]);
            if (!rows.length) continue;
            summary[typeName] = (summary[typeName] || 0) + rows.length;
            for (const r of rows) {
                const [cno, cname] = recycleCenterInfo(table, r, pid);
                const reason = recycleBlockReason(table, r, pid);
                items.push({
                    table, type: typeName, id: r.id, label: recycleLabel(table, r),
                    center_no: cno, center_name: cname, deleted_at: r.deleted_at || '',
                    restorable: reason == null, restore_block_reason: reason || '',
                });
            }
        }
        items.sort((a, b) => String(b.deleted_at).localeCompare(String(a.deleted_at)));
        return { ok: true, items, summary, total: items.length };
    });
    API.post('/api/projects/:pid/recycle/restore', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const items = Array.isArray(ctx.body.items) ? ctx.body.items : [];
        let restored = 0;
        const failed = [];
        DB.tx(() => {
            const ordered = items.slice().sort((a, b) => {
                const rank = (t) => (['centers', 'project_rulesets', 'project_notes'].includes(t) ? 0
                    : ['subjects', 'project_groups', 'visit_rules', 'project_materials', 'investigators', 'ethics_contacts', 'mounts', 'equipment', 'ethics_reviews', 'custom_trackers', 'task_logs', 'monitoring_logs'].includes(t) ? 1 : 2);
                return rank(a.table) - rank(b.table);
            });
            for (const it of ordered) {
                const table = it.table || '';
                const rowId = Number(it.id);
                if (!RECYCLE_TABLES[table]) { failed.push({ table, id: rowId, reason: '未知表' }); continue; }
                const [typeName, whereTpl] = RECYCLE_TABLES[table];
                const row = DB.q1('SELECT * FROM ' + table + ' WHERE id=? AND ' + whereTpl + ' AND deleted_at IS NOT NULL', [rowId, pid]);
                if (!row) {
                    const active = DB.q1('SELECT 1 FROM ' + table + ' WHERE id=? AND ' + whereTpl + ' AND deleted_at IS NULL', [rowId, pid]);
                    if (active) restored += 1;
                    else failed.push({ table, type: typeName, label: '', id: rowId, reason: '记录不存在' });
                    continue;
                }
                const reason = recycleBlockReason(table, row, pid);
                if (reason) { failed.push({ table, type: typeName, label: recycleLabel(table, row), id: rowId, reason }); continue; }
                D.restoreDeleteSubtree(table, rowId);
                resyncAfterRestore(table, row, pid);
                restored += 1;
            }
        });
        return { ok: true, restored, failed };
    });
    API.del('/api/projects/:pid/recycle/purge', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const items = Array.isArray(ctx.body.items) ? ctx.body.items : [];
        let purged = 0;
        const failed = [];
        DB.tx(() => {
            for (const it of items) {
                const table = it.table || '';
                const rowId = Number(it.id);
                if (!RECYCLE_TABLES[table]) { failed.push({ table, id: rowId, reason: '未知表' }); continue; }
                const [typeName, whereTpl] = RECYCLE_TABLES[table];
                const row = DB.q1('SELECT * FROM ' + table + ' WHERE id=? AND ' + whereTpl + ' AND deleted_at IS NOT NULL', [rowId, pid]);
                if (!row) { failed.push({ table, type: typeName, label: '', id: rowId, reason: '记录不存在' }); continue; }
                D.purgeRows(table, [rowId]);
                purged += 1;
            }
        });
        return { ok: true, purged, failed };
    });
    API.del('/api/projects/:pid/recycle/purge-all', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        let total = 0;
        const detail = {};
        DB.tx(() => {
            for (const table of Object.keys(RECYCLE_TABLES)) {
                const [typeName, whereTpl] = RECYCLE_TABLES[table];
                const ids = DB.q('SELECT id FROM ' + table + ' WHERE ' + whereTpl + ' AND deleted_at IS NOT NULL', [pid]).map((r) => r.id);
                if (!ids.length) continue;
                D.purgeRows(table, ids);
                detail[typeName] = (detail[typeName] || 0) + ids.length;
                total += ids.length;
            }
        });
        return { ok: true, purged: total, detail };
    });

    // ---------------- 项目记事（工作簿快照） ----------------
    API.get('/api/projects/:pid/notes', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const row = DB.q1('SELECT snapshot, updated_at FROM project_note_workbooks WHERE project_id=?', [pid]);
        let snapshot = null;
        if (row && row.snapshot) { try { snapshot = JSON.parse(row.snapshot); } catch (e) { snapshot = null; } }
        return { ok: true, snapshot, updated_at: row ? row.updated_at : '' };
    });
    API.put('/api/projects/:pid/notes', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const snapshot = ctx.body;
        if (!snapshot || typeof snapshot !== 'object' || !snapshot.sheets || typeof snapshot.sheets !== 'object') {
            throw new API.Error(400, '表格数据不正确');
        }
        const content = JSON.stringify(snapshot);
        if (content.length > 8 * 1024 * 1024) throw new API.Error(400, '记事内容过大，请拆分或导出后清理');
        const ts = nowTs();
        DB.run('INSERT INTO project_note_workbooks (project_id, snapshot, updated_at) VALUES (?,?,?) ON CONFLICT(project_id) DO UPDATE SET snapshot=excluded.snapshot, updated_at=excluded.updated_at', [pid, content, ts]);
        return { ok: true, updated_at: ts };
    });
})();
