/* 受试者档案 · AE 页签：受试者级不良事件登记。
   列表只显示每个事件的最新版本，按发生日期正序；点击行编辑当前版本，删除走两次点击确认、
   上一版本自动顶上来；「更新」先选原因再生成新版本，旧版本保留在链上，「历史」查看各版本当时内容；
   名称下的小字管理 AE 与 SAE 的关联：未关联显示「关联 SAE」，可挑未关联的 SAE 或直接新增；
   已关联显示「SAE · 名称」，点开可切换或解除；「是否 SAE」格内已关联时显示「SAE n 条」并跳转该组；
   已关联 SAE 的 AE 在编辑与更新里锁定「是否 SAE」，需先解除关联才能改为否；
   计数行列出未关联 SAE 的 AE 名称。 */
(function () {
    const page = document.querySelector('.sd-page');
    if (!page) return;
    const SUBJECT_ID = Number(page.dataset.subject);
    const PROJECT_ID = Number(page.dataset.project);
    const listEl = document.getElementById('ae-list');
    const countEl = document.getElementById('ae-count');
    const emptyEl = document.getElementById('ae-empty');
    const scrollEl = document.getElementById('ae-scroll');
    const addBtn = document.getElementById('ae-add');
    if (!listEl || !addBtn) return;

    const OUTCOMES = ['持续中', '好转', '痊愈', '恶化', '死亡', '其他'];
    const UPDATE_REASONS = ['病情变化', '检查结果更新', '治疗措施变化', '转归更新', '其他'];
    const CONTENT_KEYS = [
        'ae_name', 'occur_date', 'occur_time', 'end_date', 'end_time', 'severity',
        'description', 'is_sae', 'outcome', 'sequelae', 'sequelae_desc', 'withdrew',
        'withdraw_date', 'withdraw_reason', 'action', 'relation', 'note',
        'is_recorded', 'record_date',
    ];

    let records = [];
    let CFG = null;

    /* 严重程度 / 与试验关系词表来自项目配置 → AE·SAE，按项目取一次缓存 */
    function loadCfg() {
        if (CFG) return Promise.resolve(CFG);
        return api('GET', '/api/projects/' + PROJECT_ID + '/ae-sae-config')
            .then((res) => { CFG = res.config; return CFG; });
    }

    /* 记录携带的旧值不在词表内时，补一个「旧值」选项，保证原样展示与保存 */
    function cfgOptions(list, current) {
        const opts = list.map((o) => ({ value: o.n, label: o.n }));
        const cur = (current || '').trim();
        if (cur && !opts.some((o) => o.value === cur)) {
            opts.unshift({ value: cur, label: cur + '（旧值）' });
        }
        return opts;
    }

    function cfgField(label, key, list, current, columns) {
        const empty = list.some((o) => o.n === '未评估') ? '未选择' : '未评估';
        return '<label class="ui-field' + (columns ? ' ui-field--' + columns : '') + '">' +
            '<span class="ui-field-label">' + esc(label) + '</span>' +
            CraForm.select(key, cfgOptions(list, current), current, empty) +
            '<span class="ui-field-hint" data-note-for="' + key + '" hidden></span></label>';
    }

    function bindNotes(body, pairs) {
        pairs.forEach((p) => {
            const sel = body.querySelector('[data-k="' + p.key + '"]');
            const hint = body.querySelector('[data-note-for="' + p.key + '"]');
            if (!sel || !hint) return;
            const map = {};
            p.list.forEach((o) => { if (o.note) map[o.n] = o.note; });
            const sync = () => {
                const note = map[sel.value] || '';
                hint.textContent = note;
                hint.hidden = !note;
            };
            sel.addEventListener('change', sync);
            sync();
        });
    }

    function dash(v) { return v ? esc(v) : '<span class="cd-empty">—</span>'; }
    function dateCell(d, t) {
        if (!d) return '<span class="cd-empty">-</span>';
        return '<div class="ui-date-line">' + esc(d) + '</div>' +
            '<div class="ui-date-line">' + (t ? esc(t) : '&nbsp;') + '</div>';
    }
    function clipCell(v) {
        return v
            ? '<span class="ui-clip" data-tip="' + esc(v) + '" data-tip-overflow>' + esc(v) + '</span>'
            : '<span class="cd-empty">—</span>';
    }

    function saeCell(r) {
        if (r.is_sae !== '是') return '<td>否</td>';
        const yes = '<b class="ae-sae-yes">是</b>';
        if (!r.sae_id) return '<td>' + yes + '</td>';
        const n = r.sae_count || 1;
        return '<td class="ae-sae-cell">' + yes +
            '<span class="ae-sae-dot">·</span>' +
            '<button type="button" class="ae-sae-jump" data-sae="' + r.sae_id +
            '" title="在 SAE 页签查看该组报告">SAE ' + n + ' 条 ›</button></td>';
    }

    function saeLinkLine(r) {
        if (r.is_sae !== '是') return '';
        if (r.sae_id) {
            return '<button type="button" class="ae-sae-link" data-act="sae-link" ' +
                'title="切换或解除该 AE 关联的 SAE">SAE · ' + esc(r.sae_name) +
                ' ›</button>';
        }
        return '<button type="button" class="ae-sae-link" data-act="sae-link" ' +
            'title="关联未关联的 SAE 或新增">关联 SAE ›</button>';
    }

    function rowHtml(r) {
        const unrec = r.is_recorded === '是' ? '' :
            '<span class="gcp-dot gcp-dot--warn ae-unrec-dot" data-tip="未记录" data-tip-tone="warn"></span>';
        return '<td class="ae-name-cell">' +
            '<div class="ae-name-line"><span class="ae-name">' + esc(r.ae_name) + '</span>' +
            unrec + '</div>' +
            saeLinkLine(r) + '</td>' +
            '<td class="ui-date">' + dateCell(r.occur_date, r.occur_time) + '</td>' +
            '<td class="ui-date">' + dateCell(r.end_date, r.end_time) + '</td>' +
            '<td>' + dash(r.severity) + '</td>' +
            '<td>' + dash(r.outcome) + '</td>' +
            '<td>' + (r.sequelae === '是' ? '是' : '否') + '</td>' +
            '<td>' + clipCell(r.action) + '</td>' +
            '<td>' + dash(r.relation) + '</td>' +
            saeCell(r) +
            '<td>' + (r.withdrew === '是' ? '是' : '否') + '</td>' +
            '<td>' + clipCell(r.note) + '</td>' +
            '<td class="ae-ops">' +
            '<button type="button" class="cm-act-btn" data-act="update" ' +
            'title="选择原因后更新 AE">更新</button>' +
            '<button type="button" class="cm-act-btn" data-act="history" ' +
            'title="查看历史版本">历史</button></td>';
    }

    /* SAE 页签是报告的管理面：从「SAE n 条」跳过去时滚到该组首条并高亮 */
    function switchToSaeTab() {
        const tab = page.querySelector('.sd-tabs .cd-tab[data-tab="sae"]');
        if (tab) tab.click();
    }

    function focusSae(id) {
        switchToSaeTab();
        if (window.SubjectSaeForm) window.SubjectSaeForm.focus(id);
    }

    function openSaeLinkPicker(ae) {
        window.SubjectLinkPicker.open({
            title: '关联 SAE',
            target: 'SAE',
            current: ae.sae_id ? { id: ae.sae_id } : null,
            unlinkLabel: '不关联 SAE',
            emptyText: '该受试者暂无未关联的 SAE',
            extra: ae.sae_id ? null : {
                label: '新增 SAE',
                onClick: () => {
                    if (window.SubjectSaeForm) window.SubjectSaeForm.openForAe(ae);
                },
            },
            load: async () => {
                const res = await api('GET', '/api/subjects/' + SUBJECT_ID + '/sae-records');
                const all = res.records || [];
                const counts = {};
                all.forEach((x) => {
                    const rootId = x.parent_id || x.id;
                    counts[rootId] = (counts[rootId] || 0) + 1;
                });
                return all.filter((x) => !x.parent_id)
                    .filter((x) => !x.ae_id || Number(x.id) === Number(ae.sae_id))
                    .map((x) => {
                        const date = x.occur_at ? String(x.occur_at).split(' ')[0] : '';
                        return {
                            id: x.id,
                            name: x.sae_name,
                            meta: (date ? date + ' · ' : '') + (counts[x.id] || 1) + ' 报',
                        };
                    });
            },
            onSave: async (id) => {
                await api('PUT', '/api/ae-records/' + ae.id + '/sae-link', { sae_id: id });
            },
        });
    }

    function bindRow(tr, rec) {
        CraTable.bindEditRow(tr, () => openAeModal(rec), '编辑不良事件：' + rec.ae_name);
        tr.querySelector('[data-act="update"]').addEventListener('click', (e) => {
            e.stopPropagation();
            openUpdateReasonModal(rec);
        });
        tr.querySelector('[data-act="history"]').addEventListener('click', (e) => {
            e.stopPropagation();
            openHistoryModal(rec);
        });
        const jump = tr.querySelector('.ae-sae-jump');
        if (jump) {
            jump.addEventListener('click', (e) => {
                e.stopPropagation();
                focusSae(rec.sae_id);
            });
        }
        const linkBtn = tr.querySelector('[data-act="sae-link"]');
        if (linkBtn) {
            linkBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                openSaeLinkPicker(rec);
            });
        }
    }

    function render() {
        const names = records.filter((r) => r.is_sae === '是' && !r.sae_id)
            .map((r) => r.ae_name);
        const note = names.length
            ? ' · ' + names.length + ' 条未关联 SAE：' + names.join('、')
            : '';
        countEl.textContent = records.length ? '共 ' + records.length + ' 条' + note : '';
        if (names.length) {
            countEl.dataset.tip = '未关联 SAE：' + names.join('、');
            countEl.dataset.tipTone = 'warn';
        } else {
            delete countEl.dataset.tip;
            delete countEl.dataset.tipTone;
        }
        emptyEl.hidden = records.length > 0;
        scrollEl.hidden = records.length === 0;
        listEl.innerHTML = '';
        records.forEach((r) => {
            const tr = document.createElement('tr');
            tr.className = 'cd-row ae-row';
            tr.innerHTML = rowHtml(r);
            bindRow(tr, r);
            listEl.appendChild(tr);
        });
    }

    async function load() {
        const res = await api('GET', '/api/subjects/' + SUBJECT_ID + '/ae-records');
        records = res.records || [];
        render();
    }

    /* ---------- 历史版本 ---------- */
    function fmtTime(s) {
        return s ? String(s).replace('T', ' ').slice(0, 16) : '';
    }

    function histField(label, value, cls) {
        return '<div class="ae-hist-f' + (cls ? ' ' + cls : '') + '">' +
            '<span class="ae-hist-k">' + label + '</span>' +
            '<span class="ae-hist-v">' + (value || '<span class="cd-empty">—</span>') + '</span>' +
            '</div>';
    }

    function histDetail(v) {
        const dt = (d, t) => (d ? esc(d) + (t ? ' ' + esc(t) : '') : '');
        const lines = (s) => esc(s).replace(/\n/g, '<br>');
        let html = '<div class="ae-hist-grid">';
        html += histField('更新原因', v.version > 1
            ? esc(v.update_reason) + (v.update_note ? '（' + esc(v.update_note) + '）' : '')
            : '创建', 'ae-hist-f--full');
        html += histField('发生日期', dt(v.occur_date, v.occur_time));
        html += histField('结束日期', dt(v.end_date, v.end_time));
        html += histField('严重程度', esc(v.severity));
        html += histField('是否 SAE', v.is_sae === '是' ? '是' : '否');
        html += histField('转归', esc(v.outcome));
        html += histField('后遗症', v.sequelae === '是'
            ? '是' + (v.sequelae_desc ? '：' + esc(v.sequelae_desc) : '')
            : '否');
        html += histField('采取措施', esc(v.action));
        html += histField('与试验关系', esc(v.relation));
        html += histField('是否退出', v.withdrew === '是' ? '是' : '否');
        if (v.withdrew === '是') {
            html += histField('退出试验',
                [esc(v.withdraw_date), esc(v.withdraw_reason)].filter(Boolean).join(' · '));
        }
        html += histField('事件描述', v.description ? lines(v.description) : '', 'ae-hist-f--full');
        html += histField('备注', v.note ? lines(v.note) : '', 'ae-hist-f--full');
        return html + '</div>';
    }

    function histItem(v, isCurrent) {
        return '<div class="ae-hist-item">' +
            '<button type="button" class="ae-hist-bar">' +
            '<span class="ae-hist-ver">v' + v.version + '</span>' +
            '<span class="ae-hist-reason">' +
            (v.version > 1 ? esc(v.update_reason || '更新') : '创建') + '</span>' +
            (isCurrent ? '<span class="ae-hist-cur">当前</span>' : '') +
            '<span class="ae-hist-time">' +
            esc(fmtTime(v.updated_at || v.created_at)) + '</span>' +
            '<span class="ae-hist-caret">›</span>' +
            '</button>' +
            '<div class="ae-hist-detail" hidden>' + histDetail(v) + '</div>' +
            '</div>';
    }

    function openHistoryModal(rec) {
        openModal('AE 历史', (body, ctx) => {
            ctx.saveBtn.style.display = 'none';
            const cancelBtn = body.closest('.ov-modal').querySelector('.ov-cancel');
            if (cancelBtn) cancelBtn.textContent = '关闭';
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ae-hist"><div class="ae-hist-tip">加载中…</div></div>';
            const wrap = body.querySelector('.ae-hist');
            api('GET', '/api/ae-records/' + rec.id + '/history').then((res) => {
                const versions = res.records || [];
                wrap.innerHTML =
                    '<div class="ae-hist-tip">' + esc(rec.ae_name) +
                    ' · 共 ' + versions.length + ' 个版本，点击版本查看当时内容</div>' +
                    versions.map((v, i) => histItem(v, i === 0)).join('');
                wrap.querySelectorAll('.ae-hist-bar').forEach((bar) => {
                    bar.addEventListener('click', () => {
                        const item = bar.closest('.ae-hist-item');
                        const detail = item.querySelector('.ae-hist-detail');
                        detail.hidden = !detail.hidden;
                        item.classList.toggle('open', !detail.hidden);
                    });
                });
            }).catch((err) => {
                wrap.innerHTML = '<div class="ae-hist-tip">' + esc(err.message) + '</div>';
            });
            return () => {};
        });
    }

    function openUpdateReasonModal(rec) {
        openModal('更新 AE', (body, ctx) => {
            ctx.saveBtn.textContent = '下一步';
            body.innerHTML =
                '<div class="ae-reason">' +
                '<div class="ae-reason-tip">选择本次更新的原因</div>' +
                '<div class="ae-reason-list">' +
                UPDATE_REASONS.map((x) =>
                    '<label class="ae-reason-opt">' +
                    '<input type="radio" name="ae-update-reason" value="' + x + '">' +
                    '<span>' + x + '</span></label>'
                ).join('') +
                '</div>' +
                '<label class="ui-field ae-reason-note" hidden>' +
                '<span class="ui-field-label">原因说明 *</span>' +
                CraForm.text('ae-update-note', '', '简要说明本次更新原因') + '</label>' +
                '</div>';
            const noteRow = body.querySelector('.ae-reason-note');
            const noteEl = body.querySelector('[data-k="ae-update-note"]');
            body.querySelectorAll('input[name="ae-update-reason"]').forEach((el) => {
                el.addEventListener('change', () => {
                    noteRow.hidden = CraForm.radioValue(body, 'ae-update-reason') !== '其他';
                    if (!noteRow.hidden) noteEl.focus();
                });
            });
            return async () => {
                ctx.setMsg('');
                const reason = CraForm.radioValue(body, 'ae-update-reason');
                if (!reason) { ctx.setMsg('请选择更新原因', 'error'); return; }
                const note = noteEl.value.trim();
                if (reason === '其他' && !note) {
                    ctx.setMsg('请填写其他原因', 'error');
                    noteEl.focus();
                    return;
                }
                ctx.close();
                openAeModal(rec, { reason: reason, note: note });
            };
        });
    }

    async function openAeModal(rec, opts) {
        let cfg;
        try {
            cfg = await loadCfg();
        } catch (err) {
            alert(err.message);
            return;
        }
        const editing = !!rec;
        const update = !!(opts && opts.reason);
        const r = rec || { is_sae: '否', sequelae: '否', withdrew: '否', is_recorded: '否' };
        const saeLocked = !!(rec && rec.sae_id);
        const title = update
            ? '更新 AE · ' + opts.reason
            : (editing ? '编辑 AE' : '新增 AE');
        openModal(title, (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal', 'ui-record-modal--wide');
            let html = '<div class="ui-form">';
            html += '<div class="ui-form-section">基本信息</div>';
            html += CraForm.field('事件名称 *', CraForm.text('ae_name', r.ae_name, '如：皮疹'), 'full');
            html += CraForm.field('发生日期 *',
                '<span class="ui-dt">' + CraForm.date('occur_date', r.occur_date) +
                CraForm.time('occur_time', r.occur_time) + '</span>', '2');
            html += CraForm.field('结束日期',
                '<span class="ui-dt">' + CraForm.date('end_date', r.end_date) +
                CraForm.time('end_time', r.end_time) + '</span>', '2');
            html += cfgField('严重程度', 'severity', cfg.severity, r.severity);
            html += '<div class="ui-field">' +
                '<span class="ui-field-label">是否为 SAE</span>' +
                CraForm.radios('ae-is-sae', ['否', '是'], r.is_sae || '否') +
                (saeLocked
                    ? '<span class="ui-field-hint">已关联 SAE，如需改为否请先解除关联</span>'
                    : '') +
                '</div>';
            html += CraForm.field('事件描述',
                CraForm.textarea('description', r.description, '事件经过、伴随症状、检查结果等', 3), 'full');

            html += '<div class="ui-form-section">转归与受试者处理</div>';
            html += '<div class="ae-outcome-row">';
            html += '<label class="ui-field ae-of-outcome">' +
                '<span class="ui-field-label">转归</span>' +
                CraForm.select('outcome', OUTCOMES, r.outcome, '未填写') + '</label>';
            html += '<div class="ui-field ae-of-seq"><span class="ui-field-label">后遗症</span>' +
                CraForm.radios('ae-sequelae', ['否', '是'], r.sequelae || '否') + '</div>';
            html += '<div class="ui-field ae-of-desc" data-cond="sequelae" hidden>' +
                '<span class="ui-field-label">后遗症描述 *</span>' +
                CraForm.text('sequelae_desc', r.sequelae_desc, '后遗症名称与表现') + '</div>';
            html += '<div class="ui-field ae-of-exit">' +
                '<span class="ui-field-label">是否因该 AE 退出试验</span>' +
                CraForm.radios('ae-withdrew', ['否', '是'], r.withdrew || '否') + '</div>';
            html += '<div class="ui-field ae-of-date" data-cond="withdraw" hidden>' +
                '<span class="ui-field-label">退出日期 *</span>' +
                CraForm.date('withdraw_date', r.withdraw_date) + '</div>';
            html += '<div class="ui-field ae-of-reason" data-cond="withdraw" hidden>' +
                '<span class="ui-field-label">退出原因 *</span>' +
                CraForm.text('withdraw_reason', r.withdraw_reason, '如：无法耐受') + '</div>';
            html += '</div>';

            html += '<div class="ui-form-section">处理与相关性</div>';
            html += CraForm.field('采取措施',
                CraForm.text('action', r.action, '如：停药、对症处理、观察'), '3');
            html += cfgField('与试验关系', 'relation', cfg.ae_relation, r.relation, '3');
            html += '<div class="ui-field ui-field--3">' +
                '<span class="ui-field-label">是否记录</span>' +
                CraForm.radios('ae-recorded', ['否', '是'], r.is_recorded || '否') + '</div>';
            html += '<div class="ui-field ui-field--3" data-cond="recorded" hidden>' +
                '<span class="ui-field-label">记录日期 *</span>' +
                CraForm.date('record_date', r.record_date) + '</div>';
            html += CraForm.field('备注',
                CraForm.textarea('note', r.note, '其他需要记录的信息', 2), 'full');
            html += '</div>';
            body.innerHTML = html;
            CraForm.autoGrow(body);
            bindNotes(body, [
                { key: 'severity', list: cfg.severity },
                { key: 'relation', list: cfg.ae_relation },
            ]);
            if (saeLocked) {
                body.querySelectorAll('input[name="ae-is-sae"]').forEach((el) => {
                    el.disabled = true;
                });
            }

            const setCond = (cond, on) => {
                body.querySelectorAll('[data-cond="' + cond + '"]')
                    .forEach((el) => { el.hidden = !on; });
            };
            const recordDateEl = body.querySelector('[data-k="record_date"]');
            const syncCond = () => {
                setCond('sequelae', CraForm.radioValue(body, 'ae-sequelae') === '是');
                setCond('withdraw', CraForm.radioValue(body, 'ae-withdrew') === '是');
                const recorded = CraForm.radioValue(body, 'ae-recorded') === '是';
                setCond('recorded', recorded);
                if (recorded && !recordDateEl.value) recordDateEl.value = todayStr();
                if (!recorded) recordDateEl.value = '';
            };
            body.querySelectorAll('input[name="ae-sequelae"], input[name="ae-withdrew"], ' +
                'input[name="ae-recorded"]').forEach((el) => el.addEventListener('change', syncCond));
            syncCond();
            body.querySelector('[data-k="ae_name"]').focus();

            if (editing && !update) {
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'btn btn-ghost btn-sm ov-mt-del';
                delBtn.textContent = '删除';
                ctx.foot.insertBefore(delBtn, ctx.foot.firstChild);
                armButton(delBtn, async () => {
                    try {
                        await api('DELETE', '/api/ae-records/' + rec.id);
                        ctx.close();
                        await load();
                    } catch (err) {
                        ctx.setMsg(err.message, 'error');
                    }
                }, '确认删除');
            }

            return async () => {
                ctx.setMsg('');
                const isRecorded = CraForm.radioValue(body, 'ae-recorded') || '否';
                const payload = {
                    ae_name: CraForm.value(body, 'ae_name'),
                    occur_date: CraForm.value(body, 'occur_date'),
                    occur_time: CraForm.value(body, 'occur_time'),
                    end_date: CraForm.value(body, 'end_date'),
                    end_time: CraForm.value(body, 'end_time'),
                    severity: CraForm.value(body, 'severity'),
                    description: CraForm.value(body, 'description'),
                    is_sae: CraForm.radioValue(body, 'ae-is-sae') || '否',
                    outcome: CraForm.value(body, 'outcome'),
                    sequelae: CraForm.radioValue(body, 'ae-sequelae') || '否',
                    sequelae_desc: CraForm.value(body, 'sequelae_desc'),
                    withdrew: CraForm.radioValue(body, 'ae-withdrew') || '否',
                    withdraw_date: CraForm.value(body, 'withdraw_date'),
                    withdraw_reason: CraForm.value(body, 'withdraw_reason'),
                    action: CraForm.value(body, 'action'),
                    relation: CraForm.value(body, 'relation'),
                    note: CraForm.value(body, 'note'),
                    is_recorded: isRecorded,
                    record_date: isRecorded === '是' ? CraForm.value(body, 'record_date') : '',
                };
                if (!payload.ae_name) { ctx.setMsg('请填写事件名称', 'error'); body.querySelector('[data-k="ae_name"]').focus(); return; }
                if (!payload.occur_date) { ctx.setMsg('请选择发生日期', 'error'); body.querySelector('[data-k="occur_date"]').focus(); return; }
                if (payload.end_date && payload.end_date < payload.occur_date) {
                    ctx.setMsg('结束日期不能早于发生日期', 'error');
                    body.querySelector('[data-k="end_date"]').focus();
                    return;
                }
                if (payload.sequelae === '是' && !payload.sequelae_desc) {
                    ctx.setMsg('选择有后遗症时请填写后遗症描述', 'error');
                    body.querySelector('[data-k="sequelae_desc"]').focus();
                    return;
                }
                if (payload.withdrew === '是') {
                    if (!payload.withdraw_date) {
                        ctx.setMsg('请选择退出试验日期', 'error');
                        body.querySelector('[data-k="withdraw_date"]').focus();
                        return;
                    }
                    if (!payload.withdraw_reason) {
                        ctx.setMsg('请填写退出试验原因', 'error');
                        body.querySelector('[data-k="withdraw_reason"]').focus();
                        return;
                    }
                }
                if (payload.is_recorded === '是') {
                    if (!payload.record_date) {
                        ctx.setMsg('请选择记录日期', 'error');
                        body.querySelector('[data-k="record_date"]').focus();
                        return;
                    }
                    if (payload.record_date < payload.occur_date) {
                        ctx.setMsg('记录日期不能早于发生日期', 'error');
                        body.querySelector('[data-k="record_date"]').focus();
                        return;
                    }
                }
                let method = 'POST';
                let url = '/api/subjects/' + SUBJECT_ID + '/ae-records';
                if (editing) {
                    if (CONTENT_KEYS.every((k) => (r[k] || '') === (payload[k] || ''))) {
                        ctx.setMsg(update ? '内容没有变化，未生成新版本' : '内容没有变化，无需保存', 'error');
                        return;
                    }
                    if (update) {
                        method = 'POST';
                        url = '/api/ae-records/' + rec.id + '/update';
                        payload.update_reason = opts.reason;
                        payload.update_note = opts.reason === '其他' ? opts.note : '';
                    } else {
                        method = 'PUT';
                        url = '/api/ae-records/' + rec.id;
                    }
                }
                ctx.disableSave(true);
                try {
                    await api(method, url, payload);
                    ctx.close();
                    await load();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    addBtn.addEventListener('click', () => openAeModal(null));
    document.addEventListener('sae:changed', () => {
        load().catch((err) => { countEl.textContent = err.message; });
    });
    document.addEventListener('link:changed', () => {
        load().catch((err) => { countEl.textContent = err.message; });
    });
    load().catch((err) => { countEl.textContent = err.message; });
})();
