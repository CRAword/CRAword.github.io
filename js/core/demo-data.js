/* 网页版示例（测试）数据：首次打开浏览器时自动载入一次，也可在首页「设置 → 数据备份」中手动重新载入。
   通过正式 API 写入，保证与真实操作产生的数据结构完全一致（浏览器 IndexedDB / sql.js）。 */
(function () {
    const U = window.CRA_UTIL;
    const STORAGE_KEY = 'cra_demo_seeded_v1';
    const DEMO_PREFIX = 'DEMO-';

    function nowDate() { return new Date(); }
    function d(offset) { return U.fmtDate(U.addDays(nowDate(), offset)); }

    async function call(method, url, body) {
        try {
            return await api(method, url, body);
        } catch (e) {
            throw new Error(method + ' ' + url + ' 失败：' + ((e && e.message) || e));
        }
    }

    async function demoProjects() {
        const list = await call('GET', '/api/projects');
        const arr = Array.isArray(list) ? list : [];
        return arr.filter((p) => String(p.scheme_code || '').startsWith(DEMO_PREFIX));
    }

    async function newProject(ctx, data) {
        const res = await call('POST', '/api/projects', data);
        const p = res.project;
        ctx.pids.push(p.id);
        return p;
    }

    async function addRule(pid, rule) {
        const res = await call('POST', '/api/projects/' + pid + '/visit-rules', {
            name: rule.name, base_days: rule.base_days,
            entry_offset_days: rule.entry_offset_days, exit_offset_days: rule.exit_offset_days,
            checklist: rule.checklist || [],
        });
        const created = res.rule;
        created.endpoints = [];
        for (const ep of (rule.endpoints || [])) {
            const er = await call('POST', '/api/projects/' + pid + '/endpoints', {
                rule_id: created.id, name: ep.name, checklist: ep.checklist || [],
            });
            created.endpoints.push(er.endpoint);
        }
        return created;
    }

    async function addSubject(pid, centerId, data) {
        const body = Object.assign({
            center_id: centerId, sex: '男', status: '入组',
            consent_date: data.consent_date, enrollment_date: data.enrollment_date,
        }, data);
        const res = await call('POST', '/api/projects/' + pid + '/subjects', body);
        return res.subject;
    }

    async function fillVisits(pid, sid, plan) {
        const v = await call('GET', '/api/subjects/' + sid + '/visits');
        const ruleByName = {};
        v.rules.forEach((r) => { ruleByName[r.name] = r; });
        const vrecByRule = {};
        v.visit_records.forEach((r) => { vrecByRule[r.rule_id] = r; });
        const erecByEp = {};
        v.endpoint_records.forEach((r) => { erecByEp[r.endpoint_id] = r; });
        for (const ruleName of Object.keys(plan || {})) {
            const entry = plan[ruleName];
            const rule = ruleByName[ruleName];
            if (!rule) throw new Error('规则不存在：' + ruleName);
            const rec = vrecByRule[rule.id];
            if (!rec) throw new Error('随访记录不存在：' + ruleName);
            await call('PUT', '/api/visit-records/' + rec.id, {
                actual_date: entry.actual_date || '', status: entry.status || '已随访',
                checklist_done: entry.checklist_done || [], note: entry.note || '',
            });
            for (const epName of Object.keys(entry.endpoints || {})) {
                const ep = (rule.endpoints || []).find((e) => e.name === epName);
                if (!ep) throw new Error('终点不存在：' + epName);
                const er = erecByEp[ep.id];
                const ed = entry.endpoints[epName];
                await call('PUT', '/api/endpoint-records/' + er.id, {
                    done_date: ed.done_date || '', status: ed.status || '已完成',
                    checklist_done: ed.checklist_done || [], note: ed.note || '',
                });
            }
        }
    }

    async function addAe(sid, data) {
        const body = Object.assign({
            ae_name: '', occur_date: '', occur_time: '', end_date: '', end_time: '',
            severity: '', description: '', is_sae: '否', outcome: '', sequelae: '否',
            sequelae_desc: '', withdrew: '否', withdraw_date: '', withdraw_reason: '',
            action: '', relation: '', note: '', is_recorded: '否', record_date: '',
        }, data);
        const res = await call('POST', '/api/subjects/' + sid + '/ae-records', body);
        return res.record;
    }

    async function addSae(sid, data, parentId) {
        const body = Object.assign({
            sae_name: '', occur_date: '', occur_time: '', found_date: '', found_time: '',
            report_date: '', report_time: '', relation: '', outcome: '', withdraw: '否',
            important: false, expected: '', report_type: '首次报告', serious_categories: [],
            death_date: '', serious_other: '', note: '',
        }, data);
        if (parentId) body.parent_id = parentId;
        if (data.ae_id != null) body.ae_id = data.ae_id;
        const res = await call('POST', '/api/subjects/' + sid + '/sae-records', body);
        return res.record;
    }

    async function addHistory(sid, data) { await call('POST', '/api/subjects/' + sid + '/histories', data); }
    async function addPd(sid, data) { await call('POST', '/api/subjects/' + sid + '/pd-records', data); }
    async function addConmed(sid, data) { await call('POST', '/api/subjects/' + sid + '/conmed-records', data); }
    async function addUnscheduled(sid, data) { await call('POST', '/api/subjects/' + sid + '/unscheduled', data); }

    async function planNode(pid, body) {
        const res = await call('POST', '/api/projects/' + pid + '/expenses/plan', body);
        return res.node;
    }
    async function addExpense(pid, body) {
        return await call('POST', '/api/projects/' + pid + '/expenses', body);
    }

    async function addTaskLog(pid, body) { await call('POST', '/api/projects/' + pid + '/task-logs', body); }
    async function addNote(pid, title, body) {
        await call('POST', '/api/projects/' + pid + '/note-items', { title: title, body: body });
    }

    // ================================================================
    // 项目 A：药物项目
    // ================================================================
    async function seedDrug(ctx) {
        const p = await newProject(ctx, {
            short_name: '阿托伐他汀Ⅲ期', project_type: '药物', supply_mode: 'drug',
            protocol_version: 'V2.0', sponsor: '示例药业有限公司', scheme_code: 'DEMO-A-001',
        });
        const pid = p.id;
        const c1 = (await call('POST', '/api/projects/' + pid + '/centers', {
            center_no: '1', center_name: '北京示例中心', pi_name: '张建国', planned: 20, start_date: d(-180),
        })).center;
        const c2 = (await call('POST', '/api/projects/' + pid + '/centers', {
            center_no: '2', center_name: '上海示例中心', pi_name: '李海峰', planned: 15, start_date: d(-120),
        })).center;
        const c3 = (await call('POST', '/api/projects/' + pid + '/centers', {
            center_no: '3', center_name: '广州示例中心', pi_name: '陈晓明', planned: 10, start_date: d(-60),
        })).center;
        const c4 = (await call('POST', '/api/projects/' + pid + '/centers', {
            center_no: '4', center_name: '成都示例中心', pi_name: '周文', planned: 8, start_date: d(-30),
        })).center;
        await call('POST', '/api/centers/' + c4.id + '/archive', {});

        const vr0 = await call('GET', '/api/projects/' + pid + '/visit-rules');
        const defId = vr0.default_ruleset_id;
        await call('PUT', '/api/rulesets/' + defId, { name: '试验组规则' });
        await addRule(pid, {
            name: '访视1（基线）', base_days: 1, entry_offset_days: 3, exit_offset_days: 3,
            checklist: ['生命体征', '体格检查', '血常规', '生化全项', '心电图', '合并用药核对'],
            endpoints: [{ name: 'PK血样采集', checklist: ['采血前记录', '采血完成', '样本寄送'] }],
        });
        await addRule(pid, {
            name: '访视2（第4周）', base_days: 28, entry_offset_days: 4, exit_offset_days: 4,
            checklist: ['生命体征', '血常规', '生化全项', '不良事件评估', '合并用药核对'],
        });
        await addRule(pid, {
            name: '访视3（第8周）', base_days: 56, entry_offset_days: 5, exit_offset_days: 5,
            checklist: ['生命体征', '血常规', '生化全项', '心电图', '不良事件评估'],
        });
        await addRule(pid, {
            name: '访视4（第12周）', base_days: 84, entry_offset_days: 7, exit_offset_days: 7,
            checklist: ['生命体征', '血常规', '生化全项', '心电图', '终点评估'],
            endpoints: [{ name: '主要疗效终点', checklist: ['量表评分', '影像评估'] }],
        });
        await addRule(pid, {
            name: '访视5（结束）', base_days: 112, entry_offset_days: 7, exit_offset_days: 7,
            checklist: ['生命体征', '实验室检查', '终点评估', '研究药物回收'],
            endpoints: [{ name: '次要终点', checklist: ['安全性评估', '依从性统计'] }],
        });

        // 分组采用「不同组不同规则集」，随访汇总可看到两张规则表
        await call('PUT', '/api/projects/' + pid + '/group-mode', { mode: 'different' });
        await call('POST', '/api/projects/' + pid + '/groups', { name: '试验组', ruleset_id: defId });
        const copyRs = (await call('POST', '/api/projects/' + pid + '/rulesets', {
            name: '对照组规则', copy_from: defId,
        })).ruleset;
        await call('POST', '/api/projects/' + pid + '/groups', { name: '对照组', ruleset_id: copyRs.id });

        const s001 = await addSubject(pid, c1.id, {
            screening_no: 'S001', random_no: 'R001', name: '张伟', sex: '男', group_name: '试验组',
            consent_date: d(-32), enrollment_date: d(-30),
        });
        const s002 = await addSubject(pid, c1.id, {
            screening_no: 'S002', random_no: 'R002', name: '李娜', sex: '女', group_name: '对照组',
            consent_date: d(-58), enrollment_date: d(-56),
        });
        const s003 = await addSubject(pid, c2.id, {
            screening_no: 'S003', random_no: 'R003', name: '王芳', sex: '女', group_name: '试验组',
            consent_date: d(-15), enrollment_date: d(-14),
        });
        const s004 = await addSubject(pid, c2.id, {
            screening_no: 'S004', random_no: 'R004', name: '赵强', sex: '男', group_name: '对照组',
            consent_date: d(-80), enrollment_date: d(-78),
        });
        const s005 = await addSubject(pid, c3.id, {
            screening_no: 'S005', random_no: 'R005', name: '陈晨', sex: '女', group_name: '试验组',
            consent_date: d(-6), enrollment_date: d(-5),
        });
        await addSubject(pid, c3.id, {
            screening_no: 'S006', random_no: 'R006', name: '刘洋', sex: '男', group_name: '对照组',
            consent_date: d(-2), enrollment_date: d(-1),
        });
        await addSubject(pid, c1.id, {
            screening_no: 'S007', name: '周敏', sex: '女', status: '筛败',
            consent_date: d(-12), screen_failure_date: d(-10), screen_failure_reason: '血常规异常（白细胞偏低）',
        });
        await addSubject(pid, c2.id, {
            screening_no: 'S008', name: '吴磊', sex: '男', status: '筛败',
            consent_date: d(-9), screen_failure_date: d(-8), screen_failure_reason: '既往病史不符合入排标准',
        });

        await fillVisits(pid, s001.id, {
            '访视1（基线）': {
                actual_date: d(-29), checklist_done: [0, 1, 2, 3, 4, 5], note: '首次给药，无不适',
                endpoints: { 'PK血样采集': { done_date: d(-29), checklist_done: [0, 1, 2], note: '样本已寄出' } },
            },
            '访视2（第4周）': { actual_date: d(-2), checklist_done: [0, 1, 2, 3, 4], note: '轻度乏力，继续观察' },
        });
        await fillVisits(pid, s002.id, {
            '访视1（基线）': {
                actual_date: d(-55), checklist_done: [0, 1, 2, 3, 4, 5], note: '基线检查完成',
                endpoints: { 'PK血样采集': { done_date: d(-55), checklist_done: [0, 1, 2], note: '样本已寄出' } },
            },
            '访视2（第4周）': { actual_date: d(-28), checklist_done: [0, 1, 2, 3, 4], note: '无不良事件' },
            '访视3（第8周）': { actual_date: d(0), checklist_done: [0, 1, 2, 3, 4], note: '按时随访，皮疹已好转' },
        });
        await fillVisits(pid, s003.id, {
            '访视1（基线）': {
                actual_date: d(-13), checklist_done: [0, 1, 2, 3, 4, 5], note: '基线检查完成，开始用药',
                endpoints: { 'PK血样采集': { done_date: d(-13), checklist_done: [0, 1, 2], note: '样本已寄出' } },
            },
        });
        await fillVisits(pid, s004.id, {
            '访视1（基线）': {
                actual_date: d(-77), checklist_done: [0, 1, 2, 3, 4, 5], note: '基线检查完成',
                endpoints: { 'PK血样采集': { done_date: d(-77), checklist_done: [0, 1, 2], note: '样本已寄出' } },
            },
            '访视2（第4周）': { actual_date: d(-50), checklist_done: [0, 1, 2, 3, 4], note: '无不适' },
            '访视3（第8周）': { actual_date: d(-21), checklist_done: [0, 1, 2, 3, 4], note: '肝酶轻度升高，已复查' },
        });

        // 既往史 / PD / 合并用药 / 计划外访视
        await addHistory(s001.id, { history_name: '高血压', start_date: d(-1000), ongoing: '是', treatment: '氨氯地平 5mg qd', note: '血压控制良好' });
        await addHistory(s002.id, { history_name: '2型糖尿病', start_date: d(-800), end_date: d(-300), ongoing: '否', treatment: '二甲双胍', note: '已停药' });
        await addHistory(s003.id, { history_name: '偏头痛', start_date: d(-500), end_date: d(-100), ongoing: '否', treatment: '对症治疗', note: '' });
        await addPd(s002.id, { event_desc: '访视窗超窗', occur_date: d(-8), report_date: d(-7), action: '已记录并培训研究者', note: '第 3 次访视超窗 2 天' });
        await addConmed(s001.id, { drug_name: '氨氯地平片', indication: '高血压', spec: '5mg', route: '口服', frequency: 'qd', start_date: d(-1000), ongoing: '是', note: '' });
        await addConmed(s004.id, { drug_name: '水飞蓟宾胶囊', indication: '肝酶升高', spec: '70mg', route: '口服', frequency: 'tid', start_date: d(-19), end_date: d(-8), ongoing: '否', note: '肝功能恢复后停用' });
        await addUnscheduled(s002.id, { date: d(-5), reason: '皮疹加重复诊', content: '急诊就诊，予抗过敏治疗，暂停研究用药。' });

        // AE / SAE
        await addAe(s001.id, {
            ae_name: '恶心', occur_date: d(-20), end_date: d(-16), severity: '1级', relation: '可能有关',
            outcome: '痊愈', action: '饭后服用，继续观察', note: '伴轻度食欲下降', is_recorded: '是', record_date: d(-19),
        });
        await addAe(s001.id, {
            ae_name: '乏力', occur_date: d(-2), severity: '1级', relation: '可能有关', outcome: '持续中',
            action: '继续观察', note: '第 4 周访视诉轻度乏力', is_recorded: '否',
        });
        const aeRash = await addAe(s002.id, {
            ae_name: '严重皮疹', occur_date: d(-10), end_date: d(0), severity: '3级', relation: '很可能有关',
            is_sae: '是', outcome: '好转', action: '暂停用药并给予抗过敏治疗',
            description: '躯干及四肢散在皮疹，伴瘙痒', note: '已按 SAE 流程上报', is_recorded: '是', record_date: d(-9),
        });
        const saeRoot = await addSae(s002.id, {
            sae_name: '严重皮疹', occur_date: d(-10), occur_time: '08:30',
            found_date: d(-10), found_time: '09:10', report_date: d(-9), report_time: '11:00',
            relation: '很可能有关', outcome: '症状缓解', withdraw: '否', important: true, expected: '否',
            report_type: '首次报告', serious_categories: ['需要住院治疗或延长住院时间'],
            note: '已上报伦理及申办方', ae_id: aeRash.id,
        });
        await addSae(s002.id, {
            sae_name: '严重皮疹', report_date: d(-4), report_time: '15:00', relation: '很可能有关',
            outcome: '症状消失', withdraw: '否', important: true, expected: '否',
            report_type: '随访报告', serious_categories: ['需要住院治疗或延长住院时间'],
            note: '皮疹消退，已痊愈',
        }, saeRoot.id);
        await addAe(s003.id, {
            ae_name: '头晕', occur_date: d(-7), end_date: d(-5), severity: '1级', relation: '可能无关',
            outcome: '好转', action: '继续观察', note: '', is_recorded: '否',
        });
        await addAe(s004.id, {
            ae_name: '肝酶升高', occur_date: d(-20), end_date: d(-8), severity: '2级', relation: '可能有关',
            outcome: '痊愈', action: '复查肝功能，继续观察', note: 'ALT 约 2.5 倍正常上限', is_recorded: '是', record_date: d(-19),
        });

        // 药物管理：中心 1 批次、发药、返还处置、空包装回收
        const drug1 = (await call('POST', '/api/centers/' + c1.id + '/drugs', {
            name: '阿托伐他汀钙片', spec: '20mg×7片/盒', alias: '立普妥', pack_unit: '盒',
            conv: true, per_pack: 7, content_unit: '片', reminder_days: 60,
        })).drug;
        const lot1 = (await call('POST', '/api/drugs/' + drug1.id + '/lots', {
            lot: 'LOT2026A', serial: 'SN-DEMO-001', expiry: d(420), kit_no: 'KIT-001',
            qty: 12, status: '已入库', recv_date: d(-25), note: '首批入库',
        })).lot;
        await call('POST', '/api/drugs/' + drug1.id + '/lots', {
            lot: 'LOT2026B', serial: 'SN-DEMO-002', expiry: d(25), kit_no: 'KIT-001',
            qty: 4, status: '已入库', recv_date: d(-5), note: '近效期批次',
        });
        const mov1 = (await call('POST', '/api/drugs/' + drug1.id + '/movements', {
            kind: 'dispense', src_type: 'lot', src_id: lot1.id, qty: 1, mov_date: d(-14),
            subject_id: s001.id, win: '第1周期', status: '已返还', ret_date: d(-7),
            taken: 4, lost: 1, ret_remain: 2, ret_pack: 1, pack_qty: 1, pack_reason: '',
            note: '第1周期发药',
        })).movement;
        await call('POST', '/api/drug-movements/' + mov1.id + '/returns', {
            dest: 'in', qty: 2, ret_date: d(-7), note: '剩余药片退回散片池',
        });
        await call('POST', '/api/drugs/' + drug1.id + '/movements', {
            kind: 'dispense', src_type: 'lot', src_id: lot1.id, qty: 1, mov_date: d(-1),
            subject_id: s002.id, win: '第1周期', status: '使用中', note: '第1周期发药',
        });
        const packs1 = await call('GET', '/api/centers/' + c1.id + '/packs');
        const autoPack = packs1.packs.find((x) => x.subject_id === s001.id && x.return_id == null);
        if (autoPack) {
            await call('POST', '/api/centers/' + c1.id + '/packs/returns', {
                ids: [autoPack.id], ret_date: d(-5), track_no: 'SF-DEMO-001', note: '空包装回收',
            });
        }
        await call('POST', '/api/centers/' + c1.id + '/packs', {
            drug_id: drug1.id, qty: 2, recv_date: d(-3), lot: 'LOT2026A', kit_no: 'KIT-001',
            subject_id: s002.id, note: '患者带回空盒待回收',
        });

        const drug2 = (await call('POST', '/api/centers/' + c2.id + '/drugs', {
            name: '阿托伐他汀钙片', spec: '20mg×7片/盒', alias: '立普妥', pack_unit: '盒',
            conv: true, per_pack: 7, content_unit: '片', reminder_days: 60,
        })).drug;
        const lot2 = (await call('POST', '/api/drugs/' + drug2.id + '/lots', {
            lot: 'LOT2026A', serial: 'SN-SH-001', expiry: d(300), kit_no: 'KIT-SH-001',
            qty: 8, status: '已入库', recv_date: d(-10), note: '分中心首批入库',
        })).lot;
        await call('POST', '/api/drugs/' + drug2.id + '/movements', {
            kind: 'dispense', src_type: 'lot', src_id: lot2.id, qty: 1, mov_date: d(-7),
            subject_id: s003.id, win: '第1周期', status: '使用中', note: '第1周期发药',
        });
        const drug3 = (await call('POST', '/api/centers/' + c3.id + '/drugs', {
            name: '阿托伐他汀钙片', spec: '20mg×7片/盒', alias: '立普妥', pack_unit: '盒',
            conv: true, per_pack: 7, content_unit: '片', reminder_days: 60,
        })).drug;
        await call('POST', '/api/drugs/' + drug3.id + '/lots', {
            lot: 'LOT2026C', serial: 'SN-GZ-001', expiry: d(500), kit_no: 'KIT-GZ-001',
            qty: 2, status: '已入库', recv_date: d(-3), note: '分中心备货',
        });

        // 费用与付款计划（中心 1 展示四种节点状态）
        const nodeDone = await planNode(pid, {
            center_id: c1.id, node_type: 'enrollment', content: '入组达 2 例款（10%）', ratio: 10,
        });
        await planNode(pid, { center_id: c1.id, node_type: 'enrollment', content: '入组过半款（50%）', ratio: 50 });
        await planNode(pid, {
            center_id: c1.id, node_type: 'custom', content: '伦理年审尾款', reminder_date: d(-3), advance_days: 7,
        });
        await planNode(pid, {
            center_id: c1.id, node_type: 'custom', content: '资料归档尾款', reminder_date: d(40), advance_days: 10,
        });
        await addExpense(pid, {
            center_id: c1.id, category: '合同款', pay_date: d(-1), content: '入组达 2 例款（10%）',
            amount: 30000, oa_no: 'OA-2026-018', remark: '已付款', plan_node_id: nodeDone.id,
        });
        await addExpense(pid, {
            center_id: c1.id, category: '合同款', pay_date: d(-35), content: '首期合同款（20%）',
            amount: 80000, oa_no: 'OA-2026-006', remark: '首付款已到账',
        });
        await addExpense(pid, {
            center_id: c1.id, category: '伦理审查', pay_date: d(-40), content: '初始伦理审查费',
            amount: 8000, oa_no: 'OA-2026-002', remark: '',
        });
        await addExpense(pid, {
            center_id: c1.id, category: '其他费用', pay_date: d(-5), content: '受试者交通补贴',
            amount: 3000, oa_no: '', remark: '按例结算',
        });
        await planNode(pid, {
            center_id: c2.id, node_type: 'custom', content: '分中心启动款', reminder_date: d(5), advance_days: 10,
        });
        await addExpense(pid, {
            center_id: c2.id, category: '伦理审查', pay_date: d(-60), content: '分中心伦理审查费',
            amount: 5000, oa_no: 'OA-2026-003', remark: '',
        });

        // 追踪与预警：伦理年审 / 仪器设备 / 自定义追踪 / 研究者 GCP / 联系人 / 挂载
        await call('POST', '/api/projects/' + pid + '/ethics', {
            center_id: c1.id, review_year: '2026', approval_no: 'EC-2026-018', due_date: d(20), reminder_days: 60,
        });
        await call('POST', '/api/projects/' + pid + '/ethics', {
            center_id: c2.id, review_year: '2027', approval_no: 'EC-2027-005', due_date: d(120), reminder_days: 60,
        });
        await call('POST', '/api/projects/' + pid + '/equipment', {
            center_id: c1.id, device_name: '低温离心机', device_no: 'EQ-001',
            check_date: d(-330), due_date: d(15), reminder_days: 60,
        });
        await call('POST', '/api/projects/' + pid + '/custom', {
            center_id: null, title: '年度注册核查资料准备', due_date: d(8), reminder_days: 30,
        });
        await call('POST', '/api/centers/' + c1.id + '/investigators', {
            name: '张建国', role: '主要研究者', phone: '13800000001', email: 'zhang@example.com',
            auth_date: d(-200), gcp_expiry: d(20), reminder_days: 60, remark: 'GCP 证书即将到期',
        });
        await call('POST', '/api/centers/' + c1.id + '/investigators', {
            name: '王丽', role: 'Sub-I', phone: '13800000002', email: 'wang@example.com',
            auth_date: d(-180), gcp_expiry: d(300), reminder_days: 60, remark: '',
        });
        await call('POST', '/api/centers/' + c1.id + '/ethics', {
            name: '刘敏', position: '伦理秘书', phone: '13800000003', email: 'liu@example.com', remark: '伦理递交联系人',
        });
        await call('POST', '/api/centers/' + c1.id + '/mounts', {
            title: '项目共享资料（示例）', url: 'https://example.com/demo', path: '',
        });
        await call('POST', '/api/projects/' + pid + '/materials', {
            center_id: null, title: '入排标准速查',
            content: '1. 年龄 18–75 岁；\n2. 确诊高胆固醇血症；\n3. 自愿签署知情同意书。',
        });
        await call('POST', '/api/projects/' + pid + '/materials', {
            center_id: c1.id, title: '中心启动会纪要',
            content: '启动会要点：\n- 访视窗按方案执行\n- SAE 24 小时内上报\n- 研究药物按台账登记发放',
        });
        await addTaskLog(pid, {
            log_date: d(0), state: 'log', task_type: '中心监查', center_id: c1.id,
            task_name: '核对知情同意书与原始病历', remark: '已核对 3 例，无异常',
        });
        await addTaskLog(pid, {
            log_date: d(0), state: 'todo', task_type: '随访提醒', center_id: c1.id,
            task_name: '提醒 S005 完成首次访视', remark: '电话联系 CRC',
        });
        await addTaskLog(pid, {
            log_date: d(2), state: 'todo', task_type: '物资准备', center_id: c2.id,
            task_name: '准备第 8 周随访物资', remark: '离心管、采血管',
        });
        await addNote(pid, '本周待跟进事项',
            '1. 跟进 S005 首次访视安排，确认研究者排班；\n2. 催收中心 1 受试者带出的空药盒，跟踪顺丰单号；\n3. 中心 2 近效期批次 LOT2026B 下周盘点，提前和药房确认回收流程。');
        await addNote(pid, '中心 1 沟通记录',
            '与张主任、CRC 小刘开短会：\n- 第 3 次访视超窗 2 天的问题已记录为 PD，后续提前 3 天提醒；\n- 严重皮疹受试者已暂停研究用药，随访报告已上报；\n- 3 月注册核查前，各中心资料按清单逐份自查。');

        return { pid: pid, name: p.short_name };
    }

    // ================================================================
    // 项目 B：器械项目
    // ================================================================
    async function seedDevice(ctx) {
        const p = await newProject(ctx, {
            short_name: '可降解支架临床', project_type: '器械', supply_mode: 'device',
            protocol_version: 'V1.1', sponsor: '示例医疗器械有限公司', scheme_code: 'DEMO-B-001',
        });
        const pid = p.id;
        const c1 = (await call('POST', '/api/projects/' + pid + '/centers', {
            center_no: '1', center_name: '北京示例医院', pi_name: '陈主任', planned: 12, start_date: d(-90),
        })).center;
        const c2 = (await call('POST', '/api/projects/' + pid + '/centers', {
            center_no: '2', center_name: '天津示例医院', pi_name: '孙主任', planned: 8, start_date: d(-70),
        })).center;

        const vrDev0 = await call('GET', '/api/projects/' + pid + '/visit-rules');
        await call('PUT', '/api/rulesets/' + vrDev0.default_ruleset_id, { name: '标准随访规则' });
        await call('POST', '/api/projects/' + pid + '/groups', { name: '试验组' });
        await call('POST', '/api/projects/' + pid + '/groups', { name: '对照组' });
        await addRule(pid, {
            name: '术前访视', base_days: 3, entry_offset_days: 3, exit_offset_days: 3,
            checklist: ['生命体征', '血常规', '凝血功能', '心电图', '器械准备核对'],
        });
        const r2 = await addRule(pid, {
            name: '术后30天随访', base_days: 30, entry_offset_days: 5, exit_offset_days: 5,
            checklist: ['生命体征', '器械相关不良事件', '用药依从性', '终点评估'],
            endpoints: [{ name: '主要终点（器械成功率）', checklist: ['影像判读', '事件记录'] }],
        });
        await addRule(pid, {
            name: '术后180天随访', base_days: 180, entry_offset_days: 14, exit_offset_days: 14,
            checklist: ['生命体征', '器械相关不良事件', '影像评估', '终点评估'],
            endpoints: [{ name: '次要终点', checklist: ['安全评估', '随访完成'] }],
        });

        const d001 = await addSubject(pid, c1.id, {
            screening_no: 'D001', random_no: 'DR001', name: '孙悦', sex: '女', group_name: '试验组',
            consent_date: d(-40), enrollment_date: d(-38),
        });
        const d002 = await addSubject(pid, c1.id, {
            screening_no: 'D002', random_no: 'DR002', name: '马超', sex: '男', group_name: '对照组',
            consent_date: d(-25), enrollment_date: d(-23),
        });
        const d003 = await addSubject(pid, c2.id, {
            screening_no: 'D003', random_no: 'DR003', name: '何静', sex: '女', group_name: '试验组',
            consent_date: d(-60), enrollment_date: d(-58),
        });
        const d004 = await addSubject(pid, c2.id, {
            screening_no: 'D004', random_no: 'DR004', name: '郭涛', sex: '男', group_name: '对照组',
            consent_date: d(-5), enrollment_date: d(-4),
        });
        await addSubject(pid, c1.id, {
            screening_no: 'D005', name: '林霞', sex: '女', status: '筛败',
            consent_date: d(-16), screen_failure_date: d(-14), screen_failure_reason: '凝血功能异常',
        });

        await fillVisits(pid, d001.id, {
            '术前访视': { actual_date: d(-35), checklist_done: [0, 1, 2, 3, 4], note: '术前检查完成，符合入组条件' },
            '术后30天随访': {
                actual_date: d(-8), checklist_done: [0, 1, 2, 3], note: '术后恢复良好，无器械相关不良事件',
                endpoints: { '主要终点（器械成功率）': { done_date: d(-8), checklist_done: [0, 1], note: '影像判读成功' } },
            },
        });
        await fillVisits(pid, d002.id, {
            '术前访视': { actual_date: d(-20), checklist_done: [0, 1, 2, 3, 4], note: '术前检查完成' },
        });
        await fillVisits(pid, d003.id, {
            '术前访视': { actual_date: d(-55), checklist_done: [0, 1, 2, 3, 4], note: '术前检查完成' },
            '术后30天随访': {
                actual_date: d(-28), checklist_done: [0, 1, 2, 3], note: '术后恢复可，继续随访',
                endpoints: { '主要终点（器械成功率）': { done_date: d(-28), checklist_done: [0, 1], note: '影像判读成功' } },
            },
        });

        await addAe(d002.id, {
            ae_name: '穿刺部位血肿', occur_date: d(-19), end_date: d(-15), severity: '轻度', relation: '肯定有关',
            outcome: '好转', action: '局部压迫，继续观察', note: '术后穿刺点局部血肿，范围约 2cm', is_recorded: '是', record_date: d(-18),
        });
        const aeDev = await addAe(d003.id, {
            ae_name: '器械相关血栓', occur_date: d(-20), end_date: d(-10), severity: '重度', relation: '可能有关',
            is_sae: '是', outcome: '好转', action: '抗凝治疗并住院观察', description: '术后复查提示支架内血栓形成',
            note: '已按 SAE 流程上报', is_recorded: '是', record_date: d(-19),
        });
        const saeDev = await addSae(d003.id, {
            sae_name: '器械相关血栓', occur_date: d(-20), occur_time: '14:00',
            found_date: d(-20), found_time: '16:30', report_date: d(-19), report_time: '08:00',
            relation: '可能有关', outcome: '症状缓解', withdraw: '否', important: true, expected: '是',
            report_type: '首次报告',
            serious_categories: ['需要采取医疗措施以避免对身体结构或者身体功能造成永久性缺陷'],
            note: '已上报伦理及申办方', ae_id: aeDev.id,
        });
        await addSae(d003.id, {
            sae_name: '器械相关血栓', report_date: d(-5), report_time: '10:00', relation: '可能有关',
            outcome: '症状消失', withdraw: '否', important: true, expected: '是',
            report_type: '总结报告',
            serious_categories: ['需要采取医疗措施以避免对身体结构或者身体功能造成永久性缺陷'],
            note: '血栓消退，抗凝疗程结束',
        }, saeDev.id);
        await addHistory(d001.id, { history_name: '高脂血症', start_date: d(-600), ongoing: '是', treatment: '他汀类药物', note: '' });
        await addHistory(d003.id, { history_name: '冠心病', start_date: d(-700), ongoing: '是', treatment: '阿司匹林', note: '规范服用' });
        await addConmed(d001.id, { drug_name: '阿司匹林肠溶片', indication: '抗血小板', spec: '100mg', route: '口服', frequency: 'qd', start_date: d(-40), ongoing: '是', note: '' });
        await addConmed(d003.id, { drug_name: '华法林钠片', indication: '抗凝治疗', spec: '3mg', route: '口服', frequency: 'qd', start_date: d(-20), end_date: d(-5), ongoing: '否', note: 'SAE 期间加用' });
        await addPd(d001.id, { event_desc: '器械储存温湿度记录缺失', occur_date: d(-12), report_date: d(-11), action: '已补充记录并培训', note: '' });
        await addUnscheduled(d003.id, { date: d(-18), reason: '术后不适复诊', content: '复查影像提示血栓形成，收住院抗凝治疗。' });

        // 器械管理：中心 1 试验器械 / 对照器械流水、入库、使用、回收、空包装回收
        const streamA = (await call('POST', '/api/centers/' + c1.id + '/device-streams', {
            name: '试验器械', reminder_days: 60,
        })).stream;
        await call('PUT', '/api/device-streams/' + streamA.id, { group_name: '试验组' });
        const streamB = (await call('POST', '/api/centers/' + c1.id + '/device-streams', {
            name: '对照器械', reminder_days: 60,
        })).stream;
        await call('PUT', '/api/device-streams/' + streamB.id, { group_name: '对照组' });

        const recA1 = (await call('POST', '/api/device-streams/' + streamA.id + '/records', {
            inbound_date: d(-45), spec_model: '可降解支架 A型', batch_no: 'DEV-2026-01',
            serial_no: '', expiry_date: d(400), qty: 6, note: '首批器械入库',
        })).record;
        const recA2 = (await call('POST', '/api/device-streams/' + streamA.id + '/records', {
            inbound_date: d(-20), spec_model: '可降解支架 A型', batch_no: 'DEV-2026-02',
            serial_no: '', expiry_date: d(25), qty: 2, note: '近效期批次',
        })).record;
        const outA1 = (await call('POST', '/api/device-records/' + recA1.id + '/outbounds', {
            kind: 'use', use_date: d(-38), qty: 1, subject_id: d001.id, empty_pack: '有', note: '首次植入',
        })).record;
        const outA1Id = outA1.outbounds[outA1.outbounds.length - 1].id;
        await call('POST', '/api/device-records/' + recA1.id + '/outbounds', {
            kind: 'recover', use_date: d(-30), qty: 1, doc_no: 'REC-001', reason: '术后剩余未使用回收', note: '',
        });

        const recB1 = (await call('POST', '/api/device-streams/' + streamB.id + '/records', {
            inbound_date: d(-45), spec_model: '对照器械 B型', batch_no: 'DEV-2026-03',
            serial_no: '', expiry_date: d(380), qty: 6, note: '首批对照器械入库',
        })).record;
        const recB2 = (await call('POST', '/api/device-streams/' + streamB.id + '/records', {
            inbound_date: d(-20), spec_model: '对照器械 B型', batch_no: 'DEV-2026-04',
            serial_no: '', expiry_date: d(18), qty: 2, note: '近效期批次',
        })).record;
        const outB1 = (await call('POST', '/api/device-records/' + recB1.id + '/outbounds', {
            kind: 'use', use_date: d(-23), qty: 1, subject_id: d002.id, empty_pack: '有', note: '首次植入',
        })).record;
        const outB1Id = outB1.outbounds[outB1.outbounds.length - 1].id;
        await call('POST', '/api/centers/' + c1.id + '/device-pack-returns', {
            ids: [outA1Id, outB1Id], ret_date: d(-4), track_no: 'SF-DEV-001', note: '空包装回收',
        });

        const streamC = (await call('POST', '/api/centers/' + c2.id + '/device-streams', {
            name: '试验器械', reminder_days: 60,
        })).stream;
        await call('PUT', '/api/device-streams/' + streamC.id, { group_name: '试验组' });
        const streamD = (await call('POST', '/api/centers/' + c2.id + '/device-streams', {
            name: '对照器械', reminder_days: 60,
        })).stream;
        await call('PUT', '/api/device-streams/' + streamD.id, { group_name: '对照组' });
        const recC1 = (await call('POST', '/api/device-streams/' + streamC.id + '/records', {
            inbound_date: d(-70), spec_model: '可降解支架 A型', batch_no: 'DEV-2026-05',
            serial_no: '', expiry_date: d(350), qty: 4, note: '分中心首批入库',
        })).record;
        await call('POST', '/api/device-records/' + recC1.id + '/outbounds', {
            kind: 'use', use_date: d(-58), qty: 1, subject_id: d003.id, empty_pack: '有', note: '首次植入',
        });
        await call('POST', '/api/device-streams/' + streamC.id + '/records', {
            inbound_date: d(-15), spec_model: '可降解支架 A型', batch_no: 'DEV-2026-06',
            serial_no: '', expiry_date: d(15), qty: 1, note: '近效期批次',
        });
        await call('POST', '/api/device-streams/' + streamD.id + '/records', {
            inbound_date: d(-60), spec_model: '对照器械 B型', batch_no: 'DEV-2026-07',
            serial_no: '', expiry_date: d(360), qty: 3, note: '',
        });

        // 费用与付款计划
        const nodeDevDone = await planNode(pid, {
            center_id: c1.id, node_type: 'enrollment', content: '入组达 2 例款（15%）', ratio: 10,
        });
        await planNode(pid, { center_id: c1.id, node_type: 'enrollment', content: '入组过半款（50%）', ratio: 50 });
        await planNode(pid, {
            center_id: c1.id, node_type: 'custom', content: '伦理年审尾款', reminder_date: d(-2), advance_days: 5,
        });
        await planNode(pid, {
            center_id: c1.id, node_type: 'custom', content: '末例随访尾款', reminder_date: d(60), advance_days: 10,
        });
        await addExpense(pid, {
            center_id: c1.id, category: '合同款', pay_date: d(-10), content: '入组达 2 例款（15%）',
            amount: 45000, oa_no: 'OA-DEV-012', remark: '已付款', plan_node_id: nodeDevDone.id,
        });
        await addExpense(pid, {
            center_id: c1.id, category: '合同款', pay_date: d(-35), content: '首期合同款（20%）',
            amount: 80000, oa_no: 'OA-DEV-005', remark: '',
        });
        await addExpense(pid, {
            center_id: c1.id, category: '伦理审查', pay_date: d(-40), content: '初始伦理审查费',
            amount: 6000, oa_no: 'OA-DEV-002', remark: '',
        });
        await addExpense(pid, {
            center_id: c1.id, category: '其他费用', pay_date: d(-5), content: '受试者随访交通补助',
            amount: 2400, oa_no: '', remark: '按例结算',
        });

        // 追踪与预警
        await call('POST', '/api/projects/' + pid + '/ethics', {
            center_id: c1.id, review_year: '2026', approval_no: 'EC-DEV-009', due_date: d(30), reminder_days: 60,
        });
        await call('POST', '/api/projects/' + pid + '/equipment', {
            center_id: c1.id, device_name: '影像工作站', device_no: 'EQ-DEV-01',
            check_date: d(-350), due_date: d(12), reminder_days: 60,
        });
        await call('POST', '/api/projects/' + pid + '/custom', {
            center_id: null, title: '器械年度国内注册资料', due_date: d(15), reminder_days: 30,
        });
        await call('POST', '/api/centers/' + c1.id + '/investigators', {
            name: '陈主任', role: '主要研究者', phone: '13900000001', email: 'chen@example.com',
            auth_date: d(-220), gcp_expiry: d(35), reminder_days: 60, remark: '',
        });
        await call('POST', '/api/centers/' + c1.id + '/ethics', {
            name: '赵秘书', position: '伦理秘书', phone: '13900000002', email: 'zhao@example.com', remark: '',
        });
        await call('POST', '/api/centers/' + c1.id + '/mounts', {
            title: '器械操作规范（示例）', url: 'https://example.com/device', path: '',
        });
        await call('POST', '/api/projects/' + pid + '/materials', {
            center_id: null, title: '器械储存与使用要点',
            content: '1. 器械存放于干燥阴凉处，温湿度每日记录；\n2. 近效期批次优先使用；\n3. 空包装回收后统一寄回申办方。',
        });
        await addTaskLog(pid, {
            log_date: d(0), state: 'log', task_type: '器械盘点', center_id: c1.id,
            task_name: '核对试验器械库存与效期', remark: '已完成，近效期批次已标记',
        });
        await addTaskLog(pid, {
            log_date: d(2), state: 'todo', task_type: '监查准备', center_id: c1.id,
            task_name: '准备术后 30 天访视监查资料', remark: '',
        });
        await addNote(pid, '器械盘点备忘',
            '中心 1 试验器械 A 型：在库 4 件，近效期批次 DEV-2026-02 共 2 件，已贴黄色标识。\n中心 1 对照器械 B 型：在库 5 件，近效期批次 2 件。\n空包装 2 个已通过顺丰回收，单号 SF-DEV-001。');
        await addNote(pid, '术后随访沟通',
            '何静（D003）血栓事件已完成总结报告，抗凝疗程结束；\n马超（D002）穿刺点血肿已好转，下次术后 30 天随访记得核对影像。');

        return { pid: pid, name: p.short_name };
    }

    // ================================================================
    // 项目 C：其他类型项目
    // ================================================================
    async function seedOther(ctx) {
        const p = await newProject(ctx, {
            short_name: '数字化康复随访', project_type: '其他', supply_mode: 'drug',
            protocol_version: 'V1.0', sponsor: '示例康复研究中心', scheme_code: 'DEMO-C-001',
        });
        const pid = p.id;
        const c1 = (await call('POST', '/api/projects/' + pid + '/centers', {
            center_no: '1', center_name: '杭州示例中心', pi_name: '许主任', planned: 10, start_date: d(-50),
        })).center;
        const vrOth0 = await call('GET', '/api/projects/' + pid + '/visit-rules');
        await call('PUT', '/api/rulesets/' + vrOth0.default_ruleset_id, { name: '康复随访规则' });
        await call('POST', '/api/projects/' + pid + '/groups', { name: '试验组' });
        await call('POST', '/api/projects/' + pid + '/groups', { name: '对照组' });
        await addRule(pid, {
            name: '基线评估', base_days: 3, entry_offset_days: 2, exit_offset_days: 2,
            checklist: ['量表评估', '康复计划制定'],
        });
        await addRule(pid, {
            name: '第2周随访', base_days: 14, entry_offset_days: 3, exit_offset_days: 3,
            checklist: ['量表复评', '依从性记录'],
        });
        await addRule(pid, {
            name: '第4周随访', base_days: 28, entry_offset_days: 3, exit_offset_days: 3,
            checklist: ['量表复评', '满意度调查'],
            endpoints: [{ name: '量表评分', checklist: ['主要量表', '次要量表'] }],
        });

        const t001 = await addSubject(pid, c1.id, {
            screening_no: 'T001', random_no: 'TR001', name: '许静', sex: '女', group_name: '试验组',
            consent_date: d(-20), enrollment_date: d(-18),
        });
        const t002 = await addSubject(pid, c1.id, {
            screening_no: 'T002', random_no: 'TR002', name: '唐磊', sex: '男', group_name: '对照组',
            consent_date: d(-10), enrollment_date: d(-8),
        });
        await addSubject(pid, c1.id, {
            screening_no: 'T003', name: '秦雪', sex: '女', status: '筛败',
            consent_date: d(-7), screen_failure_date: d(-6), screen_failure_reason: '不同意随访计划',
        });

        await fillVisits(pid, t001.id, {
            '基线评估': { actual_date: d(-15), checklist_done: [0, 1], note: '已制定康复计划' },
            '第2周随访': { actual_date: d(-4), checklist_done: [0, 1], note: '依从性良好' },
        });
        await fillVisits(pid, t002.id, {
            '基线评估': { actual_date: d(-5), checklist_done: [0, 1], note: '已制定康复计划' },
        });
        await addHistory(t001.id, { history_name: '颈椎病', start_date: d(-400), ongoing: '是', treatment: '理疗', note: '' });
        await addConmed(t001.id, { drug_name: '甲钴胺片', indication: '颈椎病', spec: '0.5mg', route: '口服', frequency: 'tid', start_date: d(-30), ongoing: '是', note: '' });
        await addAe(t002.id, {
            ae_name: '轻微头晕', occur_date: d(-3), end_date: d(-2), severity: '1级', relation: '可能无关',
            outcome: '好转', action: '继续观察', note: '', is_recorded: '否',
        });

        await planNode(pid, { center_id: c1.id, node_type: 'enrollment', content: '入组过半款（50%）', ratio: 50 });
        await planNode(pid, {
            center_id: c1.id, node_type: 'custom', content: '中期评估款', reminder_date: d(-1), advance_days: 3,
        });
        await addExpense(pid, {
            center_id: c1.id, category: '合同款', pay_date: d(-18), content: '首期合同款（30%）',
            amount: 50000, oa_no: 'OA-OTH-006', remark: '',
        });
        await addExpense(pid, {
            center_id: c1.id, category: '伦理审查', pay_date: d(-25), content: '初始伦理审查费',
            amount: 5000, oa_no: 'OA-OTH-002', remark: '',
        });

        await call('POST', '/api/projects/' + pid + '/ethics', {
            center_id: c1.id, review_year: '2026', approval_no: 'EC-OTH-003', due_date: d(45), reminder_days: 60,
        });
        await call('POST', '/api/projects/' + pid + '/custom', {
            center_id: null, title: '年度随访总结报告', due_date: d(5), reminder_days: 30,
        });
        await call('POST', '/api/centers/' + c1.id + '/investigators', {
            name: '许主任', role: '主要研究者', phone: '13700000001', email: 'xu@example.com',
            auth_date: d(-150), gcp_expiry: d(90), reminder_days: 60, remark: '',
        });
        await call('POST', '/api/projects/' + pid + '/materials', {
            center_id: null, title: '康复评估量表说明',
            content: '基线、第 2 周、第 4 周分别完成量表评估，并在系统内记录依从性。',
        });
        await addTaskLog(pid, {
            log_date: d(0), state: 'todo', task_type: '资料整理', center_id: c1.id,
            task_name: '整理第 2 周随访问卷', remark: '',
        });
        await addNote(pid, '康复随访计划调整',
            '许静（T001）第 4 周随访改到下周三上午；\n唐磊（T002）第 2 周随访未到窗，提前 2 天电话提醒；\n年度随访总结报告 5 天后到期，先收齐各中心量表。');

        return { pid: pid, name: p.short_name };
    }

    async function ensure(opts) {
        opts = opts || {};
        if (!opts.force && localStorage.getItem(STORAGE_KEY) === '1') {
            return { created: false, skipped: true };
        }
        if (!opts.force) {
            const existing = await demoProjects();
            if (existing.length) {
                localStorage.setItem(STORAGE_KEY, '1');
                return { created: false, existing: existing.map((p) => ({ id: p.id, name: p.short_name })) };
            }
        }
        if (opts.force) {
            const existing = await demoProjects();
            for (const p of existing) {
                try { await call('DELETE', '/api/projects/' + p.id + '?purge=1'); } catch (e) { /* 忽略清理失败 */ }
            }
        }
        const ctx = { pids: [] };
        try {
            const a = await seedDrug(ctx);
            const b = await seedDevice(ctx);
            const c = await seedOther(ctx);
            localStorage.setItem(STORAGE_KEY, '1');
            return { created: true, projects: [a, b, c] };
        } catch (e) {
            for (const pid of ctx.pids) {
                try { await call('DELETE', '/api/projects/' + pid + '?purge=1'); } catch (e2) { /* 忽略 */ }
            }
            throw e;
        }
    }

    window.CRA_DEMO = {
        STORAGE_KEY: STORAGE_KEY,
        isSeeded: function () { return localStorage.getItem(STORAGE_KEY) === '1'; },
        hasDemo: async function () { return (await demoProjects()).length > 0; },
        ensure: ensure,
        seed: function () { return ensure({ force: true }); },
    };
})();
