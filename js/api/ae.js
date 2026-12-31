/* AE / SAE 接口：项目词表与上报时限、AE 版本链、SAE 报告及 AE 关联。
   接口路径与响应结构与桌面版 app.py 保持一致，供原页面脚本直接调用。 */
(function () {
    const API = window.CRA_API;
    const DB = window.CRA_DB;
    const D = window.CRA_DOMAIN;
    const U = window.CRA_UTIL;
    const { nowTs } = U;

    const AE_SAE_LISTS = ['severity', 'ae_relation', 'sae_relation', 'sae_categories'];
    const AE_SAE_LABELS = {
        severity: '严重程度',
        ae_relation: 'AE 与试验关系',
        sae_relation: 'SAE 与试验关系',
        sae_categories: 'SAE 严重不良事件分类',
    };
    const AE_SAE_FLAGS = ['death', 'other'];

    const SAE_ROOT_TYPES = ['首次报告', '首次+总结'];
    const SAE_FOLLOW_TYPES = ['随访报告', '总结报告', '随访+总结'];
    const SAE_OVERDUE_TYPES = ['首次报告', '首次+总结'];
    const SAE_OUTCOMES = ['症状消失', '症状持续', '症状缓解', '症状加重', '死亡', '其他'];
    const SAE_RECORD_FIELDS = [
        'sae_name', 'occur_at', 'found_at', 'report_at', 'relation', 'outcome',
        'withdraw', 'important', 'report_type', 'serious_categories', 'death_date',
        'serious_other', 'expected', 'note',
    ];

    const AE_OUTCOMES = ['持续中', '好转', '痊愈', '恶化', '死亡', '其他'];
    const AE_UPDATE_REASONS = ['病情变化', '检查结果更新', '治疗措施变化', '转归更新', '其他'];
    const AE_CONTENT_FIELDS = [
        'ae_name', 'occur_date', 'occur_time', 'end_date', 'end_time', 'severity',
        'description', 'is_sae', 'outcome', 'sequelae', 'sequelae_desc', 'withdrew',
        'withdraw_date', 'withdraw_reason', 'action', 'relation', 'note',
        'is_recorded', 'record_date',
    ];

    function opt(n, note, flag) {
        return { n: n || '', note: note || '', flag: flag || '' };
    }
    const SEVERITY_CTCAE = [
        opt('1级', '轻度'), opt('2级', '中度'), opt('3级', '重度'),
        opt('4级', '危及生命'), opt('5级', '死亡'),
    ];
    const SEVERITY_GRADE3 = [opt('轻度'), opt('中度'), opt('重度')];
    const RELATION_FIVE = [
        opt('未评估'),
        opt('肯定有关', '有合理时间关系；符合已知作用机制、特性或不良反应；去激发阳性；再激发阳性；无其他合理解释'),
        opt('很可能有关', '有合理时间关系；符合已知作用机制、特性或不良反应；去激发阳性；缺乏再激发阳性证据；无其他合理解释'),
        opt('可能有关', '有合理时间关系；缺乏再激发阳性证据；且符合任一：符合已知机制且去激发阳性但可用其他原因解释；符合已知机制但无去激发证据且无其他解释；不符合已知机制但去激发阳性且无其他解释；不符合已知机制且无去激发证据也无其他解释'),
        opt('可能无关', '时间关系不能排除；缺乏去激发、再激发阳性证据；且符合任一：符合已知机制但可用更合理的原因解释；不符合已知机制且可用其他原因解释'),
        opt('无关', '无合理时间关系；不符合已知作用机制、特性或不良反应；缺乏去激发、再激发阳性证据；可用其他合理解释'),
    ];
    const DEVICE_RELATED_ITEMS = '（1）两者存在合理时间关系；（2）试验医疗器械已知风险或者可以用试验医疗器械的机理去解释；（3）停止使用后伤害减轻或者消失；（4）再次使用后伤害再次出现；（5）无法用其他影响因素解释。';
    const DEVICE_UNRELATED_ITEMS = '（1）两者不存在合理时间关系；（2）该不良事件为该试验医疗器械不可能导致的事件类型；（3）该不良事件可用合并用械/药、患者病情进展、其他治疗影响来解释。';
    const RELATION_DEVICE4 = [
        opt('未评估'),
        opt('肯定有关', '同时满足以下五条：' + DEVICE_RELATED_ITEMS),
        opt('可能有关', '以下五条中至少满足两条，但没有五条全部满足：' + DEVICE_RELATED_ITEMS),
        opt('可能无关', '以下三条中至少满足一条，但没有三条全部满足：' + DEVICE_UNRELATED_ITEMS),
        opt('肯定无关', '同时满足以下三条：' + DEVICE_UNRELATED_ITEMS),
    ];
    const SAE_CATEGORIES_DEVICE = [
        opt('导致死亡', '', 'death'),
        opt('致命的疾病或者伤害'),
        opt('身体结构或者身体功能的永久性缺陷'),
        opt('需住院治疗或者延长住院时间'),
        opt('需要采取医疗措施以避免对身体结构或者身体功能造成永久性缺陷'),
        opt('导致胎儿窘迫、胎儿死亡或者先天性异常、先天缺损'),
        opt('其他', '', 'other'),
    ];
    const SAE_CATEGORIES_ICH = [
        opt('导致死亡', '', 'death'),
        opt('危及生命'),
        opt('需要住院治疗或延长住院时间'),
        opt('导致永久或严重的残疾/功能丧失'),
        opt('导致先天性异常/出生缺陷'),
        opt('其他重要医学事件'),
    ];

    function defaultAeSaeConfig(projectType) {
        if (projectType === '器械') {
            return {
                severity: SEVERITY_GRADE3.slice(),
                ae_relation: RELATION_DEVICE4.slice(),
                sae_relation: RELATION_DEVICE4.slice(),
                sae_categories: SAE_CATEGORIES_DEVICE.slice(),
            };
        }
        return {
            severity: SEVERITY_CTCAE.slice(),
            ae_relation: RELATION_FIVE.slice(),
            sae_relation: RELATION_FIVE.slice(),
            sae_categories: SAE_CATEGORIES_ICH.slice(),
        };
    }

    function parseOptionList(raw, defList) {
        let items;
        try { items = JSON.parse(raw || '[]'); } catch (e) { items = []; }
        const clean = [];
        (Array.isArray(items) ? items : []).forEach((item) => {
            if (!item || typeof item !== 'object') return;
            const name = String(item.n || '').trim();
            if (!name) return;
            clean.push({
                n: name,
                note: String(item.note || '').trim(),
                flag: AE_SAE_FLAGS.indexOf(item.flag) >= 0 ? item.flag : '',
            });
        });
        return clean.length ? clean : defList;
    }

    function getProjectRow(pid) {
        return D.getProject(pid);
    }
    function getSubjectRow(sid, pid) {
        return D.getSubject(sid, pid);
    }

    function getSaeSetting(pid) {
        const row = DB.q1('SELECT deadline_hours FROM sae_settings WHERE project_id=?', [pid]);
        return row ? Number(row.deadline_hours) || 24 : 24;
    }

    function getAeSaeConfig(pid) {
        const row = DB.q1('SELECT * FROM ae_sae_settings WHERE project_id=?', [pid]);
        const project = DB.q1('SELECT project_type FROM projects WHERE id=?', [pid]);
        const defaults = defaultAeSaeConfig(project ? project.project_type : '其他');
        if (!row) {
            DB.run(
                'INSERT OR REPLACE INTO ae_sae_settings (project_id, severity, ae_relation, sae_relation, sae_categories, updated_at) VALUES (?,?,?,?,?,?)',
                [pid, JSON.stringify(defaults.severity), JSON.stringify(defaults.ae_relation),
                 JSON.stringify(defaults.sae_relation), JSON.stringify(defaults.sae_categories), nowTs()]
            );
            return defaults;
        }
        const out = {};
        AE_SAE_LISTS.forEach((key) => { out[key] = parseOptionList(row[key], defaults[key]); });
        return out;
    }

    function normalizeOptionList(raw, label, keepFlags) {
        if (!Array.isArray(raw) || !raw.length) throw new API.Error(400, label + '至少保留一个选项');
        const names = new Set();
        const items = [];
        raw.forEach((item) => {
            if (!item || typeof item !== 'object') throw new API.Error(400, label + '格式不正确');
            const name = String(item.n || '').trim();
            const note = String(item.note || '').trim();
            const flag = keepFlags && AE_SAE_FLAGS.indexOf(item.flag) >= 0 ? item.flag : '';
            if (!name) throw new API.Error(400, label + '存在空选项');
            if (name.length > 50) throw new API.Error(400, label + '选项名称不能超过 50 个字符');
            if (names.has(name)) throw new API.Error(400, label + '存在重复选项：' + name);
            names.add(name);
            items.push({ n: name, note: note.slice(0, 500), flag });
        });
        return items;
    }

    function parseDateTimeParts(text) {
        const t = String(text || '').trim();
        const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(t);
        if (!m) return null;
        const d = U.parseISO(m[1] + '-' + m[2] + '-' + m[3]);
        if (!d) return null;
        let h = 0, mi = 0;
        if (m[4] != null) { h = Number(m[4]); mi = Number(m[5]); }
        return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, mi, 0, 0);
    }

    function computeSaeOverdueMinutes(foundAt, reportAt, reportType, deadlineHours) {
        if (!foundAt) return 0;
        if (SAE_OVERDUE_TYPES.indexOf(reportType || '') < 0) return 0;
        const fa = parseDateTimeParts(foundAt);
        if (!fa) return 0;
        const deadline = new Date(fa.getTime() + Number(deadlineHours || 0) * 3600000);
        let ref = reportAt ? parseDateTimeParts(reportAt) : null;
        if (!ref) ref = new Date();
        const delta = (ref.getTime() - deadline.getTime()) / 60000;
        return delta > 0 ? Math.trunc(delta) : 0;
    }

    function saeOverdueText(minutes) {
        if (minutes <= 0) return '';
        const hours = Math.floor(minutes / 60);
        if (hours < 1) return '超时上报<1小时';
        return '超时上报' + hours + '小时';
    }

    function pickSaeType(value, allowed, current) {
        const v = String(value || '').trim();
        if (allowed.indexOf(v) >= 0) return v;
        return allowed.indexOf(current) >= 0 ? current : allowed[0];
    }

    function rowToSae(row, subject, center) {
        if (!row) return null;
        let cats = [];
        try { cats = JSON.parse(row.serious_categories || '[]'); } catch (e) { cats = []; }
        if (!Array.isArray(cats)) cats = [];
        const d = {
            id: row.id, project_id: row.project_id, center_id: row.center_id, subject_id: row.subject_id,
            sae_name: row.sae_name || '', occur_at: row.occur_at || '', found_at: row.found_at || '',
            report_at: row.report_at || '', relation: row.relation || '', outcome: row.outcome || '',
            withdraw: row.withdraw || '否', important: !!row.important, report_type: row.report_type || '',
            parent_id: row.parent_id != null ? row.parent_id : null,
            ae_group_id: row.ae_group_id != null ? row.ae_group_id : null,
            serious_categories: cats,
            death_date: row.death_date || '', serious_other: row.serious_other || '',
            expected: row.expected || '', note: row.note || '', created_at: row.created_at || '',
        };
        if (subject) {
            d.subject_name = subject.name || '';
            d.screening_no = subject.screening_no || '';
            d.random_no = subject.random_no || '';
            d.group_name = subject.group_name || '';
            d.enrollment_date = subject.enrollment_date || '';
        }
        if (center) {
            d.center_no = center.center_no || '';
            d.center_name = center.center_name || '';
        }
        return d;
    }

    function rowToAe(row) {
        return {
            id: row.id, project_id: row.project_id, center_id: row.center_id, subject_id: row.subject_id,
            ae_name: row.ae_name || '', occur_date: row.occur_date || '', occur_time: row.occur_time || '',
            end_date: row.end_date || '', end_time: row.end_time || '', severity: row.severity || '',
            description: row.description || '', is_sae: row.is_sae || '否', outcome: row.outcome || '',
            sequelae: row.sequelae || '否', sequelae_desc: row.sequelae_desc || '',
            withdrew: row.withdrew || '否', withdraw_date: row.withdraw_date || '',
            withdraw_reason: row.withdraw_reason || '', action: row.action || '',
            relation: row.relation || '', note: row.note || '',
            is_recorded: row.is_recorded || '否', record_date: row.record_date || '',
            group_id: row.group_id != null ? row.group_id : null,
            version: row.version || 1, update_reason: row.update_reason || '',
            update_note: row.update_note || '',
            created_at: row.created_at || '', updated_at: row.updated_at || '',
        };
    }

    const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
    function asDate(v) { const t = String(v || '').trim(); return U.parseISOStrict(t); }
    function txt(data, key) { return String((data && data[key]) || '').trim(); }

    function normAePayload(data, projectId, current) {
        const d = {
            ae_name: txt(data, 'ae_name'), occur_date: txt(data, 'occur_date'), occur_time: txt(data, 'occur_time'),
            end_date: txt(data, 'end_date'), end_time: txt(data, 'end_time'), severity: txt(data, 'severity'),
            description: txt(data, 'description'), is_sae: data && data.is_sae === '是' ? '是' : '否',
            outcome: txt(data, 'outcome'), sequelae: data && data.sequelae === '是' ? '是' : '否',
            sequelae_desc: txt(data, 'sequelae_desc'), withdrew: data && data.withdrew === '是' ? '是' : '否',
            withdraw_date: txt(data, 'withdraw_date'), withdraw_reason: txt(data, 'withdraw_reason'),
            action: txt(data, 'action'), relation: txt(data, 'relation'), note: txt(data, 'note'),
            is_recorded: data && data.is_recorded === '是' ? '是' : '否', record_date: txt(data, 'record_date'),
        };
        if (!d.ae_name) throw new API.Error(400, '请填写事件名称');
        if (!d.occur_date) throw new API.Error(400, '请选择发生日期');
        if (!asDate(d.occur_date)) throw new API.Error(400, '发生日期格式不正确');
        if (d.end_date) {
            if (!asDate(d.end_date)) throw new API.Error(400, '结束日期格式不正确');
            if (d.end_date < d.occur_date) throw new API.Error(400, '结束日期不能早于发生日期');
        } else {
            d.end_time = '';
        }
        if (d.occur_time && !TIME_RE.test(d.occur_time)) throw new API.Error(400, '发生时间格式不正确');
        if (d.end_time && !TIME_RE.test(d.end_time)) throw new API.Error(400, '结束时间格式不正确');
        if (d.outcome && AE_OUTCOMES.indexOf(d.outcome) < 0) throw new API.Error(400, '转归不在可选范围');
        if (projectId != null) {
            const cfg = getAeSaeConfig(projectId);
            [['severity', 'severity', '严重程度'], ['relation', 'ae_relation', '与试验关系']].forEach(([key, kind, label]) => {
                const allowed = cfg[kind].map((o) => o.n);
                const kept = current ? String(current[key] || '') : '';
                if (d[key] && allowed.indexOf(d[key]) < 0 && d[key] !== kept) {
                    throw new API.Error(400, label + '不在可选范围');
                }
            });
        }
        if (d.sequelae === '是' && !d.sequelae_desc) throw new API.Error(400, '选择有后遗症时请填写后遗症描述');
        if (d.sequelae !== '是') d.sequelae_desc = '';
        if (d.withdrew === '是') {
            if (!d.withdraw_date) throw new API.Error(400, '请选择退出试验日期');
            if (!asDate(d.withdraw_date)) throw new API.Error(400, '退出试验日期格式不正确');
            if (!d.withdraw_reason) throw new API.Error(400, '请填写退出试验原因');
        } else {
            d.withdraw_date = '';
            d.withdraw_reason = '';
        }
        if (d.is_recorded === '是') {
            if (!d.record_date) throw new API.Error(400, '请选择记录日期');
            if (!asDate(d.record_date)) throw new API.Error(400, '记录日期格式不正确');
            if (d.record_date < d.occur_date) throw new API.Error(400, '记录日期不能早于发生日期');
        } else {
            d.record_date = '';
        }
        return d;
    }

    function normSaePayload(data, opts) {
        opts = opts || {};
        const projectId = opts.projectId != null ? opts.projectId : null;
        const current = opts.current || null;
        const requireOccur = opts.requireOccur !== false;
        const reportTypes = opts.reportTypes || SAE_ROOT_TYPES;
        const defaultType = opts.defaultType || '首次报告';

        function joinDt(dateKey, timeKey, atKey, label) {
            let d = txt(data, dateKey);
            let t = txt(data, timeKey);
            if (!d && !t) {
                const parts = txt(data, atKey).replace('T', ' ').split(' ');
                d = parts[0] || '';
                t = (parts[1] || '').trim();
            }
            if (d && !asDate(d)) throw new API.Error(400, label + '日期格式不正确');
            if (t && !TIME_RE.test(t)) throw new API.Error(400, label + '时间格式不正确');
            if (t && !d) throw new API.Error(400, '请选择' + label + '日期');
            return d && t ? d + ' ' + t : d;
        }
        const occurAt = joinDt('occur_date', 'occur_time', 'occur_at', '发生');
        const foundAt = joinDt('found_date', 'found_time', 'found_at', '发现');
        const reportAt = joinDt('report_date', 'report_time', 'report_at', '上报');
        const saeName = txt(data, 'sae_name');
        if (!saeName) throw new API.Error(400, '请填写 SAE 名称');
        if (requireOccur && !occurAt) throw new API.Error(400, '请选择发生日期');
        const cfg = projectId != null ? getAeSaeConfig(projectId) : null;
        const allCats = new Set(cfg ? cfg.sae_categories.map((o) => o.n) : []);
        let legacyCats = new Set();
        if (current) {
            try { legacyCats = new Set(JSON.parse(current.serious_categories || '[]')); } catch (e) { legacyCats = new Set(); }
        }
        const rawCats = data.serious_categories;
        const cats = [];
        if (Array.isArray(rawCats)) {
            rawCats.forEach((raw) => {
                const c = String(raw || '').trim();
                if (!c) return;
                if (!cfg || allCats.has(c) || legacyCats.has(c)) {
                    if (cats.indexOf(c) < 0) cats.push(c);
                }
            });
        }
        const deathNames = new Set(cfg ? cfg.sae_categories.filter((o) => o.flag === 'death').map((o) => o.n) : []);
        const otherNames = new Set(cfg ? cfg.sae_categories.filter((o) => o.flag === 'other').map((o) => o.n) : []);
        let deathDate = txt(data, 'death_date');
        if (deathDate && !asDate(deathDate)) throw new API.Error(400, '死亡日期格式不正确');
        if (!cats.some((c) => deathNames.has(c))) deathDate = '';
        let seriousOther = txt(data, 'serious_other');
        if (!cats.some((c) => otherNames.has(c))) seriousOther = '';
        const outcome = txt(data, 'outcome');
        if (outcome && SAE_OUTCOMES.indexOf(outcome) < 0) throw new API.Error(400, '转归不在可选范围');
        const relation = txt(data, 'relation');
        if (cfg) {
            const allowed = cfg.sae_relation.map((o) => o.n);
            const kept = current ? String(current.relation || '') : '';
            if (relation && allowed.indexOf(relation) < 0 && relation !== kept) {
                throw new API.Error(400, '与试验关系不在可选范围');
            }
        }
        let expected = txt(data, 'expected');
        if (expected !== '是' && expected !== '否') expected = '';
        return {
            sae_name: saeName,
            occur_at: occurAt,
            found_at: foundAt,
            report_at: reportAt,
            relation: relation,
            outcome: outcome,
            withdraw: data.withdraw === '是' ? '是' : '否',
            important: data.important ? 1 : 0,
            expected: expected,
            report_type: pickSaeType(txt(data, 'report_type'), reportTypes, defaultType),
            serious_categories: JSON.stringify(cats),
            death_date: deathDate,
            serious_other: seriousOther,
            note: txt(data, 'note'),
        };
    }

    function saeAeGroup(aeId, subjectId) {
        const ae = DB.q1('SELECT * FROM ae_records WHERE id=? AND deleted_at IS NULL', [aeId]);
        if (!ae || Number(ae.subject_id) !== Number(subjectId)) throw new API.Error(400, '关联的 AE 不存在');
        const groupId = ae.group_id || ae.id;
        const latest = DB.q1(
            'SELECT is_sae FROM ae_records WHERE group_id=? AND deleted_at IS NULL ORDER BY version DESC, id DESC LIMIT 1',
            [groupId]
        );
        if (!latest || latest.is_sae !== '是') throw new API.Error(400, '该 AE 未标记为 SAE，不能关联 SAE');
        return groupId;
    }

    function saveSaeRecord(data, opts) {
        let projectId = opts.projectId;
        let centerId = opts.centerId;
        let subjectId = opts.subjectId;
        let parentId = opts.parentId || null;
        const record = opts.record || null;
        let aeGroupId = opts.aeGroupId != null ? opts.aeGroupId : undefined;
        if (record) parentId = record.parent_id;
        let parent = null;
        if (parentId) {
            parent = DB.q1('SELECT * FROM sae_records WHERE id=? AND deleted_at IS NULL', [parentId]);
            if (!parent || Number(parent.project_id) !== Number(projectId)) throw new API.Error(400, '所属 SAE 首条不存在');
            if (parent.parent_id != null) throw new API.Error(400, '后续报告下不能再新增后续报告');
            if (subjectId != null && Number(parent.subject_id) !== Number(subjectId)) throw new API.Error(400, '所属 SAE 首条不存在');
            subjectId = parent.subject_id;
            centerId = parent.center_id;
        } else if (record) {
            subjectId = record.subject_id;
            centerId = record.center_id;
        } else {
            if (!centerId) throw new API.Error(400, '请选择中心');
            if (!subjectId) throw new API.Error(400, '请选择受试者');
            const center = DB.q1('SELECT id FROM centers WHERE id=? AND project_id=? AND deleted_at IS NULL', [centerId, projectId]);
            if (!center) throw new API.Error(400, '中心不存在');
            const subject = DB.q1('SELECT id FROM subjects WHERE id=? AND project_id=? AND deleted_at IS NULL', [subjectId, projectId]);
            if (!subject) throw new API.Error(400, '受试者不存在');
        }
        let payload;
        if (parent) {
            const current = record || parent;
            const defaultType = SAE_FOLLOW_TYPES.indexOf(current.report_type) >= 0 ? current.report_type : '随访报告';
            payload = normSaePayload(data, {
                projectId: projectId, current: current, requireOccur: false,
                reportTypes: SAE_FOLLOW_TYPES, defaultType: defaultType,
            });
            payload.occur_at = parent.occur_at || '';
            payload.found_at = parent.found_at || '';
        } else {
            payload = normSaePayload(data, { projectId: projectId, current: record });
            if (aeGroupId) {
                const latest = DB.q1(
                    'SELECT is_sae FROM ae_records WHERE group_id=? AND subject_id=? AND deleted_at IS NULL ORDER BY version DESC, id DESC LIMIT 1',
                    [aeGroupId, subjectId]
                );
                if (!latest) throw new API.Error(400, '关联的 AE 不存在');
                if (latest.is_sae !== '是') throw new API.Error(400, '关联的 AE 未标记为 SAE');
                const busy = DB.q1(
                    'SELECT id FROM sae_records WHERE ae_group_id=? AND parent_id IS NULL AND deleted_at IS NULL AND id<>?',
                    [aeGroupId, record ? record.id : 0]
                );
                if (busy) throw new API.Error(400, record ? '该 AE 已关联其他 SAE' : '该 AE 已添加 SAE');
            }
        }
        let rid;
        if (record) {
            const sets = SAE_RECORD_FIELDS.map((f) => f + '=?').join(', ');
            DB.run('UPDATE sae_records SET ' + sets + ' WHERE id=?',
                SAE_RECORD_FIELDS.map((f) => payload[f]).concat([record.id]));
            rid = record.id;
            if (!parent) {
                DB.run('UPDATE sae_records SET occur_at=?, found_at=? WHERE parent_id=? AND deleted_at IS NULL',
                    [payload.occur_at, payload.found_at, rid]);
                if (aeGroupId) DB.run('UPDATE sae_records SET ae_group_id=? WHERE id=?', [aeGroupId, rid]);
            }
        } else {
            const cols = ['project_id', 'center_id', 'subject_id'].concat(SAE_RECORD_FIELDS).concat(['parent_id', 'ae_group_id', 'created_at']);
            const vals = [projectId, centerId, subjectId]
                .concat(SAE_RECORD_FIELDS.map((f) => payload[f]))
                .concat([parentId, parent ? null : (aeGroupId == null ? null : aeGroupId), nowTs()]);
            const r = DB.run(
                'INSERT INTO sae_records (' + cols.join(', ') + ') VALUES (' + cols.map(() => '?').join(',') + ')',
                vals
            );
            rid = r.lastId;
        }
        return DB.q1('SELECT * FROM sae_records WHERE id=?', [rid]);
    }

    function createAeVersion(row, data) {
        const payload = normAePayload(data, row.project_id, row);
        const groupId = row.group_id || row.id;
        if (payload.is_sae !== '是') {
            const linked = DB.q1('SELECT id FROM sae_records WHERE ae_group_id=? AND parent_id IS NULL AND deleted_at IS NULL', [groupId]);
            if (linked) throw new API.Error(400, '已关联 SAE，如需改为否请先解除关联');
        }
        let reason = txt(data, 'update_reason');
        let reasonNote = txt(data, 'update_note');
        if (AE_UPDATE_REASONS.indexOf(reason) < 0) throw new API.Error(400, '请选择更新原因');
        if (reason === '其他' && !reasonNote) throw new API.Error(400, '请填写其他原因');
        if (reason !== '其他') reasonNote = '';
        if (AE_CONTENT_FIELDS.every((f) => String(row[f] || '') === payload[f])) {
            throw new API.Error(400, '内容没有变化，未生成新版本');
        }
        const maxVersion = DB.scalar('SELECT MAX(version) AS v FROM ae_records WHERE group_id=? AND deleted_at IS NULL', [groupId]) || 0;
        const now = nowTs();
        const cols = [
            'project_id', 'center_id', 'subject_id', 'ae_name', 'occur_date', 'occur_time', 'end_date', 'end_time',
            'severity', 'description', 'is_sae', 'outcome', 'sequelae', 'sequelae_desc', 'withdrew',
            'withdraw_date', 'withdraw_reason', 'action', 'relation', 'note', 'is_recorded', 'record_date',
            'group_id', 'version', 'update_reason', 'update_note', 'created_at', 'updated_at',
        ];
        const vals = [
            row.project_id, row.center_id, row.subject_id, payload.ae_name, payload.occur_date, payload.occur_time,
            payload.end_date, payload.end_time, payload.severity, payload.description, payload.is_sae,
            payload.outcome, payload.sequelae, payload.sequelae_desc, payload.withdrew, payload.withdraw_date,
            payload.withdraw_reason, payload.action, payload.relation, payload.note, payload.is_recorded,
            payload.record_date, groupId, Number(maxVersion) + 1, reason, reasonNote, now, now,
        ];
        const r = DB.run('INSERT INTO ae_records (' + cols.join(', ') + ') VALUES (' + cols.map(() => '?').join(',') + ')', vals);
        return DB.q1('SELECT * FROM ae_records WHERE id=?', [r.lastId]);
    }

    // ---------------------------------------------------------------- 项目设置
    API.get('/api/projects/:pid/sae-setting', (ctx) => {
        getProjectRow(ctx.params.pid);
        return { ok: true, deadline_hours: getSaeSetting(ctx.params.pid) };
    });
    API.put('/api/projects/:pid/sae-setting', (ctx) => {
        const pid = ctx.params.pid;
        getProjectRow(pid);
        const data = ctx.body || {};
        const raw = String(data.deadline_hours == null ? '' : data.deadline_hours).trim();
        if (!raw || !/^\d+$/.test(raw)) throw new API.Error(400, '上报时限需为正整数（小时）');
        const hours = Number(raw);
        if (hours < 1 || hours > 999) throw new API.Error(400, '上报时限应在 1~999 小时之间');
        const existing = DB.q1('SELECT id FROM sae_settings WHERE project_id=?', [pid]);
        if (existing) DB.run('UPDATE sae_settings SET deadline_hours=? WHERE project_id=?', [hours, pid]);
        else DB.run('INSERT INTO sae_settings (project_id, deadline_hours, created_at) VALUES (?,?,?)', [pid, hours, nowTs()]);
        return { ok: true, deadline_hours: hours };
    });

    API.get('/api/projects/:pid/ae-sae-config', (ctx) => {
        const pid = ctx.params.pid;
        getProjectRow(pid);
        const cfg = getAeSaeConfig(pid);
        cfg.deadline_hours = getSaeSetting(pid);
        return { ok: true, config: cfg };
    });
    API.put('/api/projects/:pid/ae-sae-config', (ctx) => {
        const pid = ctx.params.pid;
        getProjectRow(pid);
        const data = ctx.body || {};
        const update = {};
        AE_SAE_LISTS.forEach((key) => {
            if (!(key in data)) return;
            update[key] = normalizeOptionList(data[key], AE_SAE_LABELS[key], key === 'sae_categories');
        });
        if (!Object.keys(update).length) throw new API.Error(400, '没有需要保存的配置');
        getAeSaeConfig(pid);
        const keys = Object.keys(update);
        const sets = keys.map((k) => k + '=?').join(', ');
        const params = keys.map((k) => JSON.stringify(update[k])).concat([nowTs(), pid]);
        DB.run('UPDATE ae_sae_settings SET ' + sets + ', updated_at=? WHERE project_id=?', params);
        const cfg = getAeSaeConfig(pid);
        cfg.deadline_hours = getSaeSetting(pid);
        return { ok: true, config: cfg };
    });

    // ---------------------------------------------------------------- SAE 详情 / 删除
    API.get('/api/sae-records/:sid', (ctx) => {
        const sae = DB.q1('SELECT * FROM sae_records WHERE id=? AND deleted_at IS NULL', [ctx.params.sid]);
        if (!sae) throw new API.Error(404, 'SAE 记录不存在');
        const subject = DB.q1('SELECT * FROM subjects WHERE id=?', [sae.subject_id]);
        const center = DB.q1('SELECT * FROM centers WHERE id=?', [sae.center_id]);
        const deadline = getSaeSetting(sae.project_id);
        const rec = rowToSae(sae, subject, center);
        const minutes = computeSaeOverdueMinutes(sae.found_at, sae.report_at, sae.report_type, deadline);
        rec.overdue = minutes > 0;
        rec.overdue_minutes = minutes;
        rec.overdue_text = saeOverdueText(minutes);
        rec.children_count = sae.parent_id == null
            ? (DB.scalar('SELECT COUNT(*) AS c FROM sae_records WHERE parent_id=? AND deleted_at IS NULL', [sae.id]) || 0)
            : 0;
        return { ok: true, record: rec, deadline_hours: deadline };
    });
    API.del('/api/sae-records/:sid', (ctx) => {
        const sae = DB.q1('SELECT * FROM sae_records WHERE id=? AND deleted_at IS NULL', [ctx.params.sid]);
        if (!sae) throw new API.Error(404, 'SAE 记录不存在');
        const res = D.softDeleteTree('sae_records', [sae.id]);
        let childrenDeleted = 0;
        if (sae.parent_id == null) {
            childrenDeleted = DB.scalar('SELECT COUNT(*) FROM sae_records WHERE parent_id=? AND deletion_batch_id=?', [sae.id, res.batch]) || 0;
        }
        const changed = ['sae'].concat(sae.parent_id == null && sae.ae_group_id ? ['ae'] : []);
        return { ok: true, deleted: true, children_deleted: childrenDeleted, changed: changed };
    });

    // ---------------------------------------------------------------- AE
    API.get('/api/subjects/:sid/ae-records', (ctx) => {
        const subject = getSubjectRow(ctx.params.sid);
        const rows = DB.q(
            'SELECT a.*, s.id AS linked_sae_id, s.sae_name AS linked_sae_name, ' +
            '  (SELECT COUNT(*) FROM sae_records c ' +
            '   JOIN sae_records cr ON cr.id = COALESCE(c.parent_id, c.id) ' +
            '   WHERE cr.ae_group_id=a.group_id AND c.deleted_at IS NULL) AS linked_sae_count ' +
            'FROM ae_records a ' +
            'LEFT JOIN sae_records s ON s.id = (' +
            '    SELECT MIN(x.id) FROM sae_records x ' +
            '    WHERE x.ae_group_id=a.group_id AND x.parent_id IS NULL AND x.deleted_at IS NULL) ' +
            'WHERE a.subject_id=? AND a.deleted_at IS NULL ' +
            'AND a.version=(SELECT MAX(b.version) FROM ae_records b ' +
            '               WHERE b.group_id=a.group_id AND b.deleted_at IS NULL) ' +
            'ORDER BY a.occur_date ASC, a.id ASC',
            [subject.id]
        );
        const records = rows.map((r) => {
            const item = rowToAe(r);
            item.sae_id = r.linked_sae_id != null ? r.linked_sae_id : null;
            item.sae_name = r.linked_sae_name || '';
            item.sae_count = r.linked_sae_count || 0;
            return item;
        });
        return { ok: true, records: records };
    });

    API.post('/api/subjects/:sid/ae-records', (ctx) => {
        const subject = getSubjectRow(ctx.params.sid);
        const p = normAePayload(ctx.body || {}, subject.project_id, null);
        const now = nowTs();
        const cols = [
            'project_id', 'center_id', 'subject_id', 'ae_name', 'occur_date', 'occur_time', 'end_date', 'end_time',
            'severity', 'description', 'is_sae', 'outcome', 'sequelae', 'sequelae_desc', 'withdrew',
            'withdraw_date', 'withdraw_reason', 'action', 'relation', 'note', 'is_recorded', 'record_date',
            'created_at', 'updated_at',
        ];
        const vals = [
            subject.project_id, subject.center_id, subject.id, p.ae_name, p.occur_date, p.occur_time,
            p.end_date, p.end_time, p.severity, p.description, p.is_sae, p.outcome, p.sequelae,
            p.sequelae_desc, p.withdrew, p.withdraw_date, p.withdraw_reason, p.action, p.relation,
            p.note, p.is_recorded, p.record_date, now, now,
        ];
        let rid = 0;
        DB.tx(() => {
            const r = DB.run('INSERT INTO ae_records (' + cols.join(', ') + ') VALUES (' + cols.map(() => '?').join(',') + ')', vals);
            rid = r.lastId;
            DB.run('UPDATE ae_records SET group_id=? WHERE id=?', [rid, rid]);
        });
        const row = DB.q1('SELECT * FROM ae_records WHERE id=?', [rid]);
        return { ok: true, record: rowToAe(row), changed: ['ae', 'sae'] };
    });

    API.put('/api/ae-records/:aid', (ctx) => {
        const row = DB.q1('SELECT * FROM ae_records WHERE id=? AND deleted_at IS NULL', [ctx.params.aid]);
        if (!row) throw new API.Error(404, 'AE 记录不存在');
        const p = normAePayload(ctx.body || {}, row.project_id, row);
        const groupId = row.group_id || row.id;
        if (p.is_sae !== '是') {
            const linked = DB.q1('SELECT id FROM sae_records WHERE ae_group_id=? AND parent_id IS NULL AND deleted_at IS NULL', [groupId]);
            if (linked) throw new API.Error(400, '已关联 SAE，如需改为否请先解除关联');
        }
        if (AE_CONTENT_FIELDS.every((f) => String(row[f] || '') === p[f])) {
            throw new API.Error(400, '内容没有变化，无需保存');
        }
        DB.run(
            'UPDATE ae_records SET ae_name=?, occur_date=?, occur_time=?, end_date=?, end_time=?, ' +
            'severity=?, description=?, is_sae=?, outcome=?, sequelae=?, sequelae_desc=?, withdrew=?, ' +
            'withdraw_date=?, withdraw_reason=?, action=?, relation=?, note=?, is_recorded=?, record_date=?, updated_at=? WHERE id=?',
            [p.ae_name, p.occur_date, p.occur_time, p.end_date, p.end_time, p.severity, p.description,
             p.is_sae, p.outcome, p.sequelae, p.sequelae_desc, p.withdrew, p.withdraw_date,
             p.withdraw_reason, p.action, p.relation, p.note, p.is_recorded, p.record_date, nowTs(), row.id]
        );
        const updated = DB.q1('SELECT * FROM ae_records WHERE id=?', [row.id]);
        return { ok: true, record: rowToAe(updated), changed: ['ae', 'sae'] };
    });

    API.post('/api/ae-records/:aid/update', (ctx) => {
        const row = DB.q1('SELECT * FROM ae_records WHERE id=? AND deleted_at IS NULL', [ctx.params.aid]);
        if (!row) throw new API.Error(404, 'AE 记录不存在');
        let newRow;
        DB.tx(() => { newRow = createAeVersion(row, ctx.body || {}); });
        return { ok: true, record: rowToAe(newRow), changed: ['ae', 'sae'] };
    });

    API.get('/api/ae-records/:aid/history', (ctx) => {
        const row = DB.q1('SELECT * FROM ae_records WHERE id=? AND deleted_at IS NULL', [ctx.params.aid]);
        if (!row) throw new API.Error(404, 'AE 记录不存在');
        const groupId = row.group_id || row.id;
        const rows = DB.q(
            'SELECT * FROM ae_records WHERE group_id=? AND deleted_at IS NULL ORDER BY version DESC, id DESC',
            [groupId]
        );
        return {
            ok: true,
            records: rows.map((r) => {
                const item = rowToAe(r);
                item.version = r.version || 1;
                item.update_reason = r.update_reason || '';
                item.update_note = r.update_note || '';
                return item;
            }),
        };
    });

    API.del('/api/ae-records/:aid', (ctx) => {
        const row = DB.q1('SELECT * FROM ae_records WHERE id=? AND deleted_at IS NULL', [ctx.params.aid]);
        if (!row) throw new API.Error(404, 'AE 记录不存在');
        const groupId = row.group_id || row.id;
        DB.tx(() => {
            D.softDeleteOne('ae_records', row.id);
            const remaining = DB.q1('SELECT id FROM ae_records WHERE group_id=? AND deleted_at IS NULL LIMIT 1', [groupId]);
            if (!remaining) {
                DB.run('UPDATE sae_records SET ae_group_id=NULL WHERE ae_group_id=? AND parent_id IS NULL AND deleted_at IS NULL', [groupId]);
            }
        });
        return { ok: true, deleted: true, changed: ['ae', 'sae'] };
    });

    // ---------------------------------------------------------------- 受试者 SAE
    API.get('/api/subjects/:sid/sae-records', (ctx) => {
        const subject = getSubjectRow(ctx.params.sid);
        const deadline = getSaeSetting(subject.project_id);
        const rows = DB.q(
            'SELECT s.*, a.id AS linked_ae_id, a.ae_name AS linked_ae_name ' +
            'FROM sae_records s ' +
            'LEFT JOIN sae_records r ON r.id = COALESCE(s.parent_id, s.id) ' +
            'LEFT JOIN ae_records a ON a.id = (' +
            '    SELECT x.id FROM ae_records x ' +
            '    WHERE x.group_id=r.ae_group_id AND x.deleted_at IS NULL ' +
            '    ORDER BY x.version DESC, x.id DESC LIMIT 1) ' +
            'WHERE s.subject_id=? AND s.deleted_at IS NULL ' +
            'ORDER BY s.id',
            [subject.id]
        );
        const records = rows.map((r) => {
            const item = rowToSae(r);
            item.ae_id = r.linked_ae_id != null ? r.linked_ae_id : null;
            item.ae_name = r.linked_ae_name || '';
            const minutes = computeSaeOverdueMinutes(item.found_at, item.report_at, item.report_type, deadline);
            item.overdue = minutes > 0;
            item.overdue_minutes = minutes;
            item.overdue_text = saeOverdueText(minutes);
            return item;
        });
        return { ok: true, records: records, deadline_hours: deadline };
    });

    API.post('/api/subjects/:sid/sae-records', (ctx) => {
        const subject = getSubjectRow(ctx.params.sid);
        const data = ctx.body || {};
        let aeGroupId = data.ae_group_id != null ? data.ae_group_id : null;
        if (data.ae_id) aeGroupId = saeAeGroup(data.ae_id, subject.id);
        let row;
        DB.tx(() => {
            row = saveSaeRecord(data, {
                projectId: subject.project_id, centerId: subject.center_id, subjectId: subject.id,
                parentId: data.parent_id || null, aeGroupId: aeGroupId,
            });
        });
        const changed = ['sae'].concat(row.ae_group_id ? ['ae'] : []);
        return { ok: true, record: rowToSae(row), changed: changed };
    });

    API.put('/api/subjects/:sid/sae-records/:rid', (ctx) => {
        const rec = DB.q1('SELECT * FROM sae_records WHERE id=? AND subject_id=? AND deleted_at IS NULL', [ctx.params.rid, ctx.params.sid]);
        if (!rec) throw new API.Error(404, 'SAE 记录不存在');
        const data = ctx.body || {};
        let row;
        DB.tx(() => {
            row = saveSaeRecord(data, {
                projectId: rec.project_id, record: rec,
                aeGroupId: data.ae_group_id != null ? data.ae_group_id : undefined,
            });
        });
        const changed = ['sae'].concat(row.parent_id == null ? ['ae'] : []);
        return { ok: true, record: rowToSae(row), changed: changed };
    });

    API.put('/api/sae-records/:rid/ae-link', (ctx) => {
        const rec = DB.q1('SELECT * FROM sae_records WHERE id=? AND deleted_at IS NULL', [ctx.params.rid]);
        if (!rec) throw new API.Error(404, 'SAE 记录不存在');
        if (rec.parent_id != null) throw new API.Error(400, '后续报告不能单独关联 AE');
        const aeId = (ctx.body || {}).ae_id;
        let aeGroupId = null;
        if (aeId) {
            const ae = DB.q1('SELECT * FROM ae_records WHERE id=? AND deleted_at IS NULL', [aeId]);
            if (!ae || Number(ae.subject_id) !== Number(rec.subject_id)) throw new API.Error(400, '关联的 AE 不存在');
            if (ae.is_sae !== '是') throw new API.Error(400, '该 AE 未标记为 SAE，不能关联 SAE');
            const groupId = ae.group_id || ae.id;
            const occupied = DB.q1(
                'SELECT id FROM sae_records WHERE ae_group_id=? AND parent_id IS NULL AND deleted_at IS NULL AND id<>?',
                [groupId, rec.id]
            );
            if (occupied) throw new API.Error(400, '该 AE 已关联其他 SAE');
            aeGroupId = groupId;
        }
        DB.run('UPDATE sae_records SET ae_group_id=? WHERE id=?', [aeGroupId, rec.id]);
        const row = DB.q1('SELECT * FROM sae_records WHERE id=?', [rec.id]);
        return { ok: true, record: rowToSae(row), changed: ['ae', 'sae'] };
    });

    API.put('/api/ae-records/:aid/sae-link', (ctx) => {
        const ae = DB.q1('SELECT * FROM ae_records WHERE id=? AND deleted_at IS NULL', [ctx.params.aid]);
        if (!ae) throw new API.Error(404, 'AE 记录不存在');
        if (ae.is_sae !== '是') throw new API.Error(400, '该 AE 未标记为 SAE，不能关联 SAE');
        const saeId = (ctx.body || {}).sae_id;
        const groupId = ae.group_id || ae.id;
        if (saeId) {
            const sae = DB.q1('SELECT * FROM sae_records WHERE id=? AND deleted_at IS NULL', [saeId]);
            if (!sae || Number(sae.subject_id) !== Number(ae.subject_id)) throw new API.Error(400, '关联的 SAE 不存在');
            if (sae.parent_id != null) throw new API.Error(400, '只能关联 SAE 首条');
            DB.run(
                'UPDATE sae_records SET ae_group_id=NULL WHERE ae_group_id=? AND parent_id IS NULL AND deleted_at IS NULL AND id<>?',
                [groupId, saeId]
            );
            DB.run('UPDATE sae_records SET ae_group_id=? WHERE id=?', [groupId, saeId]);
        } else {
            DB.run(
                'UPDATE sae_records SET ae_group_id=NULL WHERE ae_group_id=? AND parent_id IS NULL AND deleted_at IS NULL',
                [groupId]
            );
        }
        return { ok: true, changed: ['ae', 'sae'] };
    });

    API.get('/api/ae-records/:aid/sae', (ctx) => {
        const ae = DB.q1('SELECT * FROM ae_records WHERE id=? AND deleted_at IS NULL', [ctx.params.aid]);
        if (!ae) throw new API.Error(404, 'AE 记录不存在');
        const groupId = ae.group_id || ae.id;
        const row = DB.q1(
            'SELECT * FROM sae_records WHERE ae_group_id=? AND parent_id IS NULL AND deleted_at IS NULL ORDER BY id LIMIT 1',
            [groupId]
        );
        return { ok: true, record: row ? rowToSae(row) : null };
    });

    window.CRA_AE = {
        getAeSaeConfig, getSaeSetting, computeSaeOverdueMinutes, saeOverdueText,
        rowToAe, rowToSae, defaultAeSaeConfig,
    };
})();
