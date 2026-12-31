/* 随访规则页：方案分组（组别 → 规则集）+ 规则集切换 + Excel 式规则表。
   组别规则相同时所有组别共用默认规则集；不同时每个组别可绑定一套规则集。
   新增 / 编辑均走居中弹窗；删除两次点击确认。
   业务规则：入窗日期 = 随机日期 + 基准天数 − 入窗偏移；出窗日期 = 随机日期 + 基准天数 + 出窗偏移；
             三个天数均填正整数；最后一条规则由后端标记为「出组随访」；
             随访内容按行存储（每行一条），规则表内展示前两条摘要；
             修改规则只重算窗期，绝不清空已填的实际随访日期。 */
(function () {
    const page = document.querySelector('.vr-page');
    if (!page) return;
    const PROJECT_ID = Number(page.dataset.project);
    const listEl = document.getElementById('vr-list');
    const countEl = document.getElementById('vr-count');
    const emptyEl = document.getElementById('vr-empty');
    const addRuleBtn = document.getElementById('vr-add');
    const addEpBtn = document.getElementById('ep-add');
    const modeRadios = page.querySelectorAll('input[name="vr-group-mode"]');
    const grpMsgEl = document.getElementById('grp-msg');
    const grpAddBtn = document.getElementById('grp-add');
    const grpListEl = document.getElementById('grp-list');
    const grpHintEl = document.getElementById('grp-hint');
    const rsetTabsEl = document.getElementById('vr-rsets-tabs');
    const bindChipsEl = document.getElementById('vr-bindchips');
    const rsetAddBtn = document.getElementById('rs-add');

    let groupMode = 'same';
    let defaultRulesetId = null;
    let currentRulesetId = null;
    let rulesets = [];
    let groups = [];
    let rules = [];

    function visibleRulesets() {
        return groupMode === 'same'
            ? rulesets.filter(function (rs) { return rs.id === defaultRulesetId; })
            : rulesets;
    }

    function splitLines(text) {
        return String(text || '').split('\n')
            .map(function (line) { return line.trim(); })
            .filter(Boolean);
    }

    /* ---------- 规则 新增 / 编辑弹窗 ---------- */
    function openRuleModal(rule) {
        const editing = !!rule;
        const current = rule || {};
        const entryOffset = editing ? rule.entry_offset_days : 7;
        const exitOffset = editing ? rule.exit_offset_days : 7;
        openModal(editing ? '编辑随访规则' : '新增随访规则', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form ui-form--2">' +
                CraForm.field('窗期名称', CraForm.text('name', current.name, '如 V2 28天随访'), 'full') +
                CraForm.field('基线后第几天',
                    '<input class="input input-sm" data-k="base_days" inputmode="numeric" ' +
                    'placeholder="如 28" value="' + esc(current.base_days) + '">') +
                '<div class="ui-field"><span class="ui-field-label">偏移方式</span>' +
                '<label class="ui-radio-row ui-inline-label"><input type="checkbox" class="nr-check" ' +
                'data-role="sym"> 前后对称</label></div>' +
                CraForm.field('对称偏移（± 天）',
                    '<input class="input input-sm" data-k="offset" inputmode="numeric" ' +
                    'placeholder="如 3" value="' + esc(entryOffset) + '">') +
                CraForm.field('提前天数（入窗）',
                    '<input class="input input-sm" data-k="entry_offset" inputmode="numeric" ' +
                    'placeholder="如 3" value="' + esc(entryOffset) + '">') +
                CraForm.field('延后天数（出窗）',
                    '<input class="input input-sm" data-k="exit_offset" inputmode="numeric" ' +
                    'placeholder="如 3" value="' + esc(exitOffset) + '">') +
                CraForm.field('本窗期随访内容（每行一条）', CraForm.textarea('checklist',
                    (current.checklist || []).join('\n'), '如：生命体征\n血常规、肝肾功能\n心电图', 4), 'full') +
                '</div>';
            const fName = body.querySelector('[data-k="name"]');
            const fBase = body.querySelector('[data-k="base_days"]');
            const fSym = body.querySelector('[data-role="sym"]');
            const fOff = body.querySelector('[data-k="offset"]');
            const fIn = body.querySelector('[data-k="entry_offset"]');
            const fOut = body.querySelector('[data-k="exit_offset"]');
            const fContent = body.querySelector('[data-k="checklist"]');
            const symRow = fOff.closest('.ui-field');
            const asymEls = [fIn.closest('.ui-field'), fOut.closest('.ui-field')];
            fSym.checked = editing ? rule.entry_offset_days === rule.exit_offset_days : true;

            /* 对称 → 只露「± N 天」；取消勾选 → 露「提前 / 延后」两个框 */
            function syncSym() {
                symRow.hidden = !fSym.checked;
                asymEls.forEach((el) => { el.hidden = fSym.checked; });
            }
            syncSym();
            fSym.addEventListener('change', syncSym);
            CraForm.autoGrow(body);
            fName.focus();

            return async () => {
                const posInt = (v) => {
                    const n = Number(String(v).trim());
                    return Number.isInteger(n) && n > 0 ? n : null;
                };
                const base = posInt(fBase.value);
                const offIn = posInt(fSym.checked ? fOff.value : fIn.value);
                const offOut = posInt(fSym.checked ? fOff.value : fOut.value);
                if (base === null || offIn === null || offOut === null) {
                    ctx.setMsg('基线后天数与偏移天数均需填写正整数（大于 0）', 'error');
                    return;
                }
                const payload = {
                    name: fName.value,
                    base_days: base,
                    entry_offset_days: offIn,
                    exit_offset_days: offOut,
                    checklist: splitLines(fContent.value),
                };
                ctx.disableSave(true);
                try {
                    if (editing) {
                        await api('PUT', '/api/visit-rules/' + rule.id, payload);
                    } else {
                        payload.ruleset_id = currentRulesetId;
                        await api('POST', '/api/projects/' + PROJECT_ID + '/visit-rules', payload);
                    }
                    ctx.close();
                    await load(currentRulesetId);
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ---------- 终点随访 新增 / 编辑弹窗 ---------- */
    function openEpModal(ep) {
        const editing = !!ep;
        const current = ep || {};
        openModal(editing ? '编辑终点随访' : '新增终点随访', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form ui-form--2">' +
                CraForm.field('关联窗期', CraForm.select('rule_id',
                    rules.map((r) => ({ value: r.id, label: r.name })),
                    editing ? ep.rule_id : (rules[0] ? rules[0].id : ''), false)) +
                CraForm.field('终点名称', CraForm.text('name', current.name, '如 主要终点影像学评价')) +
                CraForm.field('本终点需完成内容（每行一条）', CraForm.textarea('checklist',
                    (current.checklist || []).join('\n'), '如：影像学评估报告\n终点事件判定', 4), 'full') +
                '</div>';
            const fRule = body.querySelector('[data-k="rule_id"]');
            const fName = body.querySelector('[data-k="name"]');
            const fContent = body.querySelector('[data-k="checklist"]');
            CraForm.autoGrow(body);
            fName.focus();

            return async () => {
                const payload = {
                    rule_id: fRule.value,
                    name: fName.value,
                    checklist: splitLines(fContent.value),
                };
                ctx.disableSave(true);
                try {
                    if (editing) await api('PUT', '/api/endpoints/' + ep.id, payload);
                    else await api('POST', '/api/projects/' + PROJECT_ID + '/endpoints', payload);
                    ctx.close();
                    await load(currentRulesetId);
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ---------- 方案分组 ---------- */
    function openGroupModal(group) {
        const editing = !!group;
        openModal(editing ? '重命名组别' : '新增组别', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form ui-form--1">' +
                CraForm.field('组别名称 *', CraForm.text('name', editing ? group.name : '', '如 试验组')) +
                '</div>';
            const fName = body.querySelector('[data-k="name"]');
            fName.focus();

            return async () => {
                const name = fName.value.trim();
                if (!name) {
                    ctx.setMsg('组别名称不能为空', 'error');
                    fName.focus();
                    return;
                }
                ctx.disableSave(true);
                try {
                    if (editing) await api('PUT', '/api/groups/' + group.id, { name: name });
                    else await api('POST', '/api/projects/' + PROJECT_ID + '/groups', { name: name });
                    ctx.close();
                    await load(currentRulesetId);
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    function renderGroups() {
        Array.prototype.forEach.call(modeRadios, function (r) {
            r.checked = r.value === groupMode;
        });
        const multi = groupMode === 'different';
        rsetAddBtn.hidden = !multi;
        grpHintEl.textContent = multi
            ? '组别规则不同时，每个组别可绑定一套规则集；受试者按所在组别的规则集生成随访计划。已有随访记录的组别不能换绑规则集。'
            : '组别规则相同时，所有组别共用默认规则集；受试者入组后按组别自动生成同一套随访计划。';

        grpListEl.innerHTML = '';
        if (!groups.length) {
            const empty = document.createElement('div');
            empty.className = 'vr-gempty';
            empty.textContent = '暂无组别，点击「新增组别」添加';
            grpListEl.appendChild(empty);
            return;
        }
        groups.forEach(function (g) {
            const card = document.createElement('div');
            card.className = 'vr-gcard';

            const nameBtn = document.createElement('button');
            nameBtn.type = 'button';
            nameBtn.className = 'vr-gcard-name';
            nameBtn.title = '重命名组别';
            nameBtn.innerHTML = '<span class="vr-gcard-name-text">' + esc(g.name) + '</span>' +
                '<span class="vr-gcard-pencil">✎</span>';
            nameBtn.addEventListener('click', function () { openGroupModal(g); });

            const bindRow = document.createElement('div');
            bindRow.className = 'vr-gcard-bind';
            const bindLabel = document.createElement('span');
            bindLabel.className = 'vr-gcard-bind-label';
            bindLabel.textContent = '关联';
            const sel = document.createElement('select');
            sel.className = 'vr-gcard-select';
            sel.setAttribute('aria-label', g.name + ' 使用的规则集');
            const boundId = multi ? (g.ruleset_id || defaultRulesetId) : defaultRulesetId;
            visibleRulesets().forEach(function (rs) {
                const opt = document.createElement('option');
                opt.value = rs.id;
                opt.textContent = rs.name;
                if (rs.id === boundId) opt.selected = true;
                sel.appendChild(opt);
            });
            sel.disabled = !multi;
            if (multi) {
                sel.addEventListener('change', async function (e) {
                    setMsg(grpMsgEl, '', '');
                    try {
                        await api('PUT', '/api/groups/' + g.id, { ruleset_id: Number(e.target.value) });
                        await load(currentRulesetId);
                    } catch (err) {
                        setMsg(grpMsgEl, err.message, 'error');
                        renderGroups();
                    }
                });
            }
            bindRow.appendChild(bindLabel);
            bindRow.appendChild(sel);

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'vr-gcard-del';
            delBtn.textContent = '✕';
            delBtn.title = '删除组别';
            delBtn.setAttribute('aria-label', '删除组别 ' + g.name);
            delBtn.addEventListener('click', async function () {
                const ok = await confirmDelete({
                    title: '删除组别？',
                    message: '组别「' + g.name + '」将进入回收站，可随时恢复。',
                    confirmText: '确认删除',
                });
                if (!ok) return;
                setMsg(grpMsgEl, '', '');
                try {
                    await api('DELETE', '/api/groups/' + g.id);
                    await load(currentRulesetId);
                } catch (err) {
                    setMsg(grpMsgEl, err.message, 'error');
                }
            });

            card.appendChild(nameBtn);
            card.appendChild(bindRow);
            card.appendChild(delBtn);
            grpListEl.appendChild(card);
        });
    }

    /* ---------- 规则集 ---------- */
    function openRulesetModal(ruleset) {
        const editing = !!ruleset;
        openModal(editing ? '重命名规则集' : '新增规则集', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form ui-form--1">' +
                CraForm.field('规则集名称 *', CraForm.text('name', editing ? ruleset.name : '', '如 试验组方案')) +
                (editing ? '' :
                    CraForm.field('复制来源', CraForm.select('copy_from',
                        rulesets.map((rs) => ({ value: rs.id, label: rs.name })),
                        currentRulesetId, '不复制（空白规则集）')) +
                    '<div class="ui-field-hint" data-role="copy-hint"></div>') +
                '</div>';
            const fName = body.querySelector('[data-k="name"]');
            const fCopy = body.querySelector('[data-k="copy_from"]');
            const hint = body.querySelector('[data-role="copy-hint"]');

            function updateCopyHint() {
                if (!fCopy || !hint) return;
                const src = rulesets.find(function (rs) { return String(rs.id) === fCopy.value; });
                hint.textContent = src
                    ? '会复制「' + src.name + '」的 ' + src.rule_count + ' 条规则、' +
                      (src.endpoint_count || 0) + ' 个终点作为起点，之后两边互不影响。'
                    : '不复制规则，新规则集从空白开始。';
            }
            if (fCopy) {
                updateCopyHint();
                fCopy.addEventListener('change', updateCopyHint);
            }
            fName.focus();

            return async () => {
                const name = fName.value.trim();
                if (!name) {
                    ctx.setMsg('规则集名称不能为空', 'error');
                    fName.focus();
                    return;
                }
                ctx.disableSave(true);
                try {
                    if (editing) {
                        await api('PUT', '/api/rulesets/' + ruleset.id, { name: name });
                        ctx.close();
                        await load(currentRulesetId);
                    } else {
                        const payload = { name: name };
                        if (fCopy.value) payload.copy_from = Number(fCopy.value);
                        const res = await api('POST', '/api/projects/' + PROJECT_ID + '/rulesets', payload);
                        ctx.close();
                        await load(res.ruleset.id);
                    }
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    function renderRulesets() {
        rsetTabsEl.innerHTML = '';
        const multi = groupMode === 'different';
        visibleRulesets().forEach(function (rs) {
            const active = rs.id === currentRulesetId;
            const bound = (rs.groups || []).length;

            const wrap = document.createElement('div');
            wrap.className = 'vr-rtab-wrap';
            wrap.setAttribute('role', 'presentation');

            const tab = document.createElement('div');
            tab.className = 'vr-rtab' + (active ? ' active' : '');
            tab.setAttribute('role', 'tab');
            tab.setAttribute('tabindex', '0');
            tab.setAttribute('aria-selected', active ? 'true' : 'false');
            tab.innerHTML = '<span class="vr-rtab-name">' + esc(rs.name) + '</span>' +
                '<span class="vr-rtab-slot">' +
                '<span class="vr-rtab-meta' + (bound ? '' : ' is-unbound') + '">' +
                (bound ? bound + ' 组' : '未绑定') + '</span>' +
                '</span>';
            tab.dataset.tip = rs.groups.length
                ? '组别：' + rs.groups.join('、')
                : (rs.id === defaultRulesetId ? '默认规则集' : '未绑定组别');
            function switchToThis() {
                if (rs.id !== currentRulesetId) {
                    load(rs.id).catch(function (err) { setMsg(grpMsgEl, err.message, 'error'); });
                }
            }
            tab.addEventListener('click', switchToThis);
            tab.addEventListener('keydown', function (e) {
                if (e.target === tab && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    switchToThis();
                }
            });
            wrap.appendChild(tab);

            if (multi) {
                const acts = document.createElement('span');
                acts.className = 'vr-rtab-acts';

                const editBtn = document.createElement('button');
                editBtn.type = 'button';
                editBtn.className = 'vr-rtab-act';
                editBtn.title = '重命名规则集';
                editBtn.textContent = '✎';
                editBtn.addEventListener('click', function (e) {
                    e.stopPropagation();
                    openRulesetModal(rs);
                });

                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'vr-rtab-act vr-rtab-act--danger';
                delBtn.title = '删除本套';
                delBtn.textContent = '✕';
                delBtn.addEventListener('click', async function () {
                    const ok = await confirmDeleteWithImpact({
                        table: 'project_rulesets',
                        ids: [rs.id],
                        title: '删除规则集？',
                        lead: '「' + rs.name + '」及其窗期规则、终点与清单将进入回收站，可随时恢复。',
                        confirmText: '确认删除',
                    });
                    if (!ok) return;
                    setMsg(grpMsgEl, '', '');
                    try {
                        const nextId = rs.id === currentRulesetId ? defaultRulesetId : currentRulesetId;
                        await api('DELETE', '/api/rulesets/' + rs.id);
                        await load(nextId);
                    } catch (err) {
                        setMsg(grpMsgEl, err.message, 'error');
                    }
                });

                acts.appendChild(editBtn);
                acts.appendChild(delBtn);
                tab.querySelector('.vr-rtab-slot').appendChild(acts);
            }

            rsetTabsEl.appendChild(wrap);
        });
    }

    function renderBindChips() {
        if (!bindChipsEl) return;
        bindChipsEl.innerHTML = '';
        const rs = rulesets.find(function (r) { return r.id === currentRulesetId; });
        const names = rs ? (rs.groups || []) : [];
        if (!names.length) {
            const chip = document.createElement('span');
            chip.className = 'vr-bindchip is-unbound';
            chip.textContent = '未绑定组别';
            bindChipsEl.appendChild(chip);
            return;
        }
        names.forEach(function (name) {
            const chip = document.createElement('span');
            chip.className = 'vr-bindchip';
            chip.textContent = name;
            bindChipsEl.appendChild(chip);
        });
    }

    /* ---------- 展示行 ---------- */
    /* 窗期文案：D28 · ±3天 / D28 · -3/+7天（两端相等就显示 ±） */
    function winText(rule) {
        const a = rule.entry_offset_days;
        const b = rule.exit_offset_days;
        return 'D' + rule.base_days + ' · ' + (a === b ? '±' + a + '天' : '-' + a + '/+' + b + '天');
    }

    function contentText(items) {
        if (!items || !items.length) return '—';
        const head = items.slice(0, 2).join(' / ');
        return items.length > 2 ? head + ' 等 ' + items.length + ' 项' : head;
    }

    function ruleRow(rule, seq) {
        const isLast = !!rule.is_exit;
        const tr = document.createElement('tr');
        tr.className = 'cd-row';
        const checklist = rule.checklist || [];
        tr.innerHTML =
            '<td>' + seq + '</td>' +
            '<td><b>' + esc(rule.name) + '</b></td>' +
            '<td class="vr-win">' + winText(rule) + '</td>' +
            '<td class="vr-content' + (checklist.length ? '' : ' cd-empty') + '"' +
            (checklist.length ? ' data-tip="' + esc(checklist.join('\n')) + '" data-tip-overflow' : '') + '>' +
            esc(contentText(checklist)) + '</td>' +
            '<td>' + (isLast ? '<span class="v-tag v-tag--exit">出组随访</span>' : '<span class="v-tag">普通</span>') + '</td>' +
            '<td class="cd-cell--actions">' +
            '  <button class="btn btn-text btn-sm vr-edit">编辑</button>' +
            '  <button class="btn btn-text btn-sm btn-text--danger vr-del">删除</button>' +
            '</td>';
        CraTable.bindEditRow(tr, () => openRuleModal(rule), '编辑随访规则：' + rule.name);
        tr.querySelector('.vr-edit').addEventListener('click', () => openRuleModal(rule));
        tr.querySelector('.vr-del').addEventListener('click', async () => {
            const ok = await confirmDeleteWithImpact({
                table: 'visit_rules',
                ids: [rule.id],
                title: '删除随访规则？',
                lead: '「' + rule.name + '」及其终点配置将进入回收站，可随时恢复。',
                confirmText: '确认删除',
            });
            if (!ok) return;
            setMsg(grpMsgEl, '', '');
            try {
                await api('DELETE', '/api/visit-rules/' + rule.id);
                await load(currentRulesetId);
            } catch (err) {
                setMsg(grpMsgEl, err.message, 'error');
            }
        });
        return tr;
    }

    function epRow(ep, rule) {
        const tr = document.createElement('tr');
        tr.className = 'cd-row cd-row--ep';
        const checklist = ep.checklist || [];
        tr.innerHTML =
            '<td></td>' +
            '<td><span class="v-ep-name">' + esc(ep.name) + '</span></td>' +
            '<td class="v-ep-hint">' + winText(rule) + '</td>' +
            '<td class="vr-content' + (checklist.length ? '' : ' cd-empty') + '"' +
            (checklist.length ? ' data-tip="' + esc(checklist.join('\n')) + '" data-tip-overflow' : '') + '>' +
            esc(contentText(checklist)) + '</td>' +
            '<td><span class="v-tag v-tag--ep">终点</span></td>' +
            '<td class="cd-cell--actions">' +
            '  <button class="btn btn-text btn-sm vr-ep-edit">编辑</button>' +
            '  <button class="btn btn-text btn-sm btn-text--danger vr-ep-del">删除</button>' +
            '</td>';
        tr.dataset.tip = '终点随访：借用关联窗期「' + rule.name + '」的窗口；完成日期和随访内容在受试者档案填写';
        CraTable.bindEditRow(tr, () => openEpModal(ep), '编辑终点随访：' + ep.name);
        tr.querySelector('.vr-ep-edit').addEventListener('click', () => openEpModal(ep));
        tr.querySelector('.vr-ep-del').addEventListener('click', async () => {
            const ok = await confirmDeleteWithImpact({
                table: 'endpoints',
                ids: [ep.id],
                title: '删除终点随访？',
                lead: '终点「' + ep.name + '」将进入回收站，可随时恢复。',
                confirmText: '确认删除',
            });
            if (!ok) return;
            setMsg(grpMsgEl, '', '');
            try {
                await api('DELETE', '/api/endpoints/' + ep.id);
                await load(currentRulesetId);
            } catch (err) {
                setMsg(grpMsgEl, err.message, 'error');
            }
        });
        return tr;
    }

    function render() {
        listEl.innerHTML = '';
        rules.forEach((r, i) => {
            listEl.appendChild(ruleRow(r, i + 1));
            r.endpoints.forEach((ep) => {
                listEl.appendChild(epRow(ep, r));
            });
        });
        const totalEp = rules.reduce((n, r) => n + r.endpoints.length, 0);
        countEl.textContent = rules.length
            ? '共 ' + rules.length + ' 条规则' + (totalEp ? ' · ' + totalEp + ' 个终点' : '')
            : '';
        renderBindChips();
        emptyEl.hidden = rules.length > 0;
    }

    async function load(rulesetId) {
        const qs = rulesetId ? '?ruleset=' + encodeURIComponent(rulesetId) : '';
        const data = await api('GET', '/api/projects/' + PROJECT_ID + '/visit-rules' + qs);
        groupMode = data.group_mode;
        defaultRulesetId = data.default_ruleset_id;
        rulesets = data.rulesets || [];
        groups = data.groups || [];
        currentRulesetId = data.ruleset.id;
        rules = data.rules || [];
        renderGroups();
        renderRulesets();
        render();
    }

    addRuleBtn.addEventListener('click', () => openRuleModal(null));

    addEpBtn.addEventListener('click', () => {
        if (!rules.length) { alert('请先创建至少一条随访规则，再添加终点随访'); return; }
        openEpModal(null);
    });

    grpAddBtn.addEventListener('click', () => openGroupModal(null));
    rsetAddBtn.addEventListener('click', () => openRulesetModal(null));

    Array.prototype.forEach.call(modeRadios, function (radio) {
        radio.addEventListener('change', async function () {
            if (!radio.checked || radio.value === groupMode) return;
            const target = radio.value;
            setMsg(grpMsgEl, '', '');
            try {
                await api('PUT', '/api/projects/' + PROJECT_ID + '/group-mode', { mode: target });
                await load(target === 'same' ? defaultRulesetId : currentRulesetId);
            } catch (err) {
                setMsg(grpMsgEl, err.message, 'error');
                renderGroups();
            }
        });
    });

    load().catch((err) => setMsg(grpMsgEl, err.message, 'error'));
})();
