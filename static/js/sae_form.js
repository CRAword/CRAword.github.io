/* SAE 表单唯一实现：项目/中心「新增 SAE」快捷入口、档案 SAE 页签、AE 页签新增共用。
   已知受试者时直接按该受试者提交；项目层入口在表单内选择中心与受试者。
   保存统一提交 POST /api/subjects/<sid>/sae-records 与
   PUT /api/subjects/<sid>/sae-records/<rid>；删除走 DELETE /api/sae-records/<rid>。 */
(function () {
    const SAE_OUTCOMES = ['症状消失', '症状持续', '症状缓解', '症状加重', '死亡', '其他'];
    const SAE_ROOT_TYPES = ['首次报告', '首次+总结'];
    const SAE_FOLLOW_TYPES = ['随访报告', '总结报告', '随访+总结'];
    const CFG = {};

    function loadCfg(projectId) {
        if (CFG[projectId]) return Promise.resolve(CFG[projectId]);
        return api('GET', '/api/projects/' + projectId + '/ae-sae-config')
            .then((res) => { CFG[projectId] = res.config; return CFG[projectId]; });
    }

    function splitDt(v) {
        const s = (v || '').trim().replace('T', ' ');
        const i = s.indexOf(' ');
        return i < 0 ? { d: s, t: '' } : { d: s.slice(0, i), t: s.slice(i + 1) };
    }

    function dtText(v) {
        const p = splitDt(v);
        if (!p.d) return '—';
        return p.t ? p.d + ' ' + p.t : p.d;
    }

    function bindRelationNotes(body, list) {
        const sel = body.querySelector('[data-k="relation"]');
        const hint = body.querySelector('[data-note-for="relation"]');
        if (!sel || !hint) return;
        const map = {};
        list.forEach((o) => { if (o.note) map[o.n] = o.note; });
        const sync = () => {
            const note = map[sel.value] || '';
            hint.textContent = note;
            hint.hidden = !note;
        };
        sel.addEventListener('change', sync);
        sync();
    }

    function saeCatField(cfg, cats, deathDate, other) {
        const set = {};
        (cats || []).forEach((c) => { set[c] = true; });
        const items = cfg.sae_categories.map((o) => ({
            n: o.n, note: o.note || '', flag: o.flag || '',
        }));
        (cats || []).forEach((c) => {
            if (!items.some((x) => x.n === c)) items.push({ n: c, note: '', flag: '' });
        });
        return '<div class="ui-field ui-field--full sae-cat-field">' +
            '<span class="ui-field-label">严重不良事件分类</span>' +
            '<div class="sae-cat-grid">' +
            items.map((o) =>
                '<label class="sae-cat-opt"><input type="checkbox" name="sae-cat" value="' +
                esc(o.n) + '" data-flag="' + esc(o.flag) + '"' + (set[o.n] ? ' checked' : '') + '>' +
                '<span class="sae-cat-text"><span>' + esc(o.n) + '</span>' +
                (o.note ? '<span class="sae-cat-note">' + esc(o.note) + '</span>' : '') +
                '</span></label>'
            ).join('') +
            '</div>' +
            '<div class="sae-cat-cond" data-cond="sae-death" hidden>' +
            '<span class="ui-inline-label">死亡日期</span>' +
            CraForm.date('death_date', deathDate) + '</div>' +
            '<div class="sae-cat-cond" data-cond="sae-other" hidden>' +
            '<span class="ui-inline-label">其他分类说明</span>' +
            CraForm.text('serious_other', other, '') + '</div>' +
            '</div>';
    }

    function relationField(cfg, current) {
        const list = cfg.sae_relation;
        const opts = list.map((o) => ({ value: o.n, label: o.n }));
        const cur = (current || '').trim();
        if (cur && !opts.some((o) => o.value === cur)) {
            opts.unshift({ value: cur, label: cur + '（旧值）' });
        }
        const empty = list.some((o) => o.n === '未评估') ? '未选择' : '未评估';
        return '<label class="ui-field ui-field--2">' +
            '<span class="ui-field-label">与试验关系</span>' +
            CraForm.select('relation', opts, current, empty) +
            '<span class="ui-field-hint" data-note-for="relation" hidden></span></label>';
    }

    function starToggle(on) {
        return '<button type="button" class="sae-star-btn' + (on ? ' sae-star-on' : '') +
            '" data-on="' + (on ? '1' : '0') + '" title="标记为重要 SAE">★</button>';
    }

    function open(opts) {
        loadCfg(Number(opts.projectId)).then((cfg) => {
            if (opts.ae && opts.ae.sae_id && !opts.rec) {
                api('GET', '/api/ae-records/' + opts.ae.id + '/sae').then((res) => {
                    build(Object.assign({}, opts, { rec: res.record }), cfg);
                }).catch((err) => alert(err.message));
                return;
            }
            build(opts, cfg);
        }).catch((err) => alert(err.message));
    }

    function build(opts, cfg) {
        const projectId = Number(opts.projectId);
        const fixedSubjectId = opts.subjectId ? Number(opts.subjectId) : null;
        const lockedCenterId = opts.centerId == null ? null : Number(opts.centerId);
        const ae = opts.ae || null;
        const rec = opts.rec || null;
        const parent = opts.parent || null;
        const isEdit = !!rec;
        const isFollow = !!parent || !!(rec && rec.parent_id);
        const root = parent || (isFollow ? opts.root || null : null);
        const title = isFollow
            ? (isEdit ? '编辑后续报告' : '新增后续报告')
            : (isEdit ? '编辑 SAE' : '新增 SAE');
        const reportTypes = isFollow ? SAE_FOLLOW_TYPES : SAE_ROOT_TYPES;
        let type0 = rec ? rec.report_type : (isFollow ? '随访报告' : '首次报告');
        if (reportTypes.indexOf(type0) < 0) type0 = reportTypes[0];
        const name0 = rec ? rec.sae_name : (parent ? parent.sae_name : (ae ? ae.ae_name : ''));
        const now0 = opts.defaultNow && !rec && !parent && !ae ? splitDt(nowLocal()) : null;
        const occur0 = rec ? splitDt(rec.occur_at) : (parent ? splitDt(parent.occur_at) :
            (ae ? { d: ae.occur_date || '', t: ae.occur_time || '' } : (now0 || { d: '', t: '' })));
        const found0 = rec ? splitDt(rec.found_at) : (parent ? splitDt(parent.found_at) :
            (now0 || { d: '', t: '' }));
        const report0 = rec ? splitDt(rec.report_at) : { d: '', t: '' };
        let selectedSubject = fixedSubjectId ? { id: fixedSubjectId } : null;
        let subjects = [];

        openModal(title, (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal', 'ui-record-modal--wide');
            let html = '<div class="ui-form">';
            if (!fixedSubjectId) {
                html += '<div class="ui-form-section">受试者</div>';
                if (lockedCenterId == null) {
                    html += CraForm.field('中心', CraForm.select('center_id', [], '', '请选择'), '2');
                }
                html += CraForm.field('筛选号', CraForm.text('screening_no', '', '如 S-001'), '2');
                html += CraForm.field('随机号', CraForm.text('random_no', '', '如 R001'), '2');
                html += '<div class="sae-subject-preview ui-field--full" hidden>' +
                    '<span class="sae-subject-label">已选中</span>' +
                    '<div class="sae-subject-info"></div></div>';
            }
            html += '<div class="ui-form-section">基本信息</div>';
            if (isFollow) {
                html += '<div class="ui-field ui-field--full sae-ref-line">' +
                    '<span class="ui-field-label">所属 SAE</span>' +
                    '<span class="sae-ref">' + esc(root ? root.sae_name : name0) + '</span></div>';
            } else if (ae || isEdit) {
                const aeLabel = ae ? ae.ae_name : (rec.ae_name || (rec.ae_group_id ? '已关联 AE' : ''));
                if (aeLabel) {
                    html += '<div class="ui-field ui-field--full sae-ref-line">' +
                        '<span class="ui-field-label">关联 AE</span>' +
                        '<span class="sae-ref">' + esc(aeLabel) + '</span></div>';
                }
            } else {
                html += CraForm.field('关联 AE（可选）',
                    CraForm.select('ae_id', [], '', '选择受试者后加载'), 'full');
            }
            html += CraForm.field('SAE 名称 *', CraForm.text('sae_name', name0, '如：肺部感染'), 'full');
            if (isFollow) {
                html += CraForm.field('发生日期',
                    '<span class="sae-locked">' +
                    esc(dtText(occur0.d ? (occur0.d + ' ' + occur0.t) : '')) + '</span>', '2');
                html += CraForm.field('发现日期',
                    '<span class="sae-locked">' +
                    esc(dtText(found0.d ? (found0.d + ' ' + found0.t) : '')) + '</span>', '2');
                html += CraForm.field('上报日期',
                    '<span class="ui-dt">' + CraForm.date('report_date', report0.d) +
                    CraForm.time('report_time', report0.t) + '</span>', '2');
            } else {
                html += CraForm.field('发生日期 *',
                    '<span class="ui-dt">' + CraForm.date('occur_date', occur0.d) +
                    CraForm.time('occur_time', occur0.t) + '</span>', '2');
                html += CraForm.field('发现日期',
                    '<span class="ui-dt">' + CraForm.date('found_date', found0.d) +
                    CraForm.time('found_time', found0.t) + '</span>', '2');
                html += CraForm.field('上报日期',
                    '<span class="ui-dt">' + CraForm.date('report_date', report0.d) +
                    CraForm.time('report_time', report0.t) + '</span>', '2');
            }
            html += relationField(cfg, rec ? rec.relation : '');
            html += saeCatField(cfg, rec && rec.serious_categories, rec && rec.death_date,
                rec && rec.serious_other);
            html += CraForm.field('转归',
                CraForm.select('outcome', SAE_OUTCOMES, rec ? rec.outcome : '', '未填写'), '2');
            html += CraForm.radioField('是否退出', 'sae-withdraw', ['否', '是'],
                rec ? (rec.withdraw || '否') : '否', '2');
            html += '<div class="ui-field ui-field--2"><span class="ui-field-label">重要 SAE</span>' +
                starToggle(!!(rec && rec.important)) + '</div>';
            html += CraForm.radioField('是否预期', 'sae-expected', ['是', '否'],
                rec ? (rec.expected || '') : '', '2');
            html += CraForm.radioField('报告类型', 'sae-report-type', reportTypes, type0, '2');
            html += CraForm.field('备注',
                CraForm.textarea('note', rec ? rec.note : '', '其他需要记录的信息', 2), 'full');
            html += '</div>';
            body.innerHTML = html;
            CraForm.autoGrow(body);
            bindRelationNotes(body, cfg.sae_relation);

            const catBoxes = Array.from(body.querySelectorAll('input[name="sae-cat"]'));
            const syncCats = () => {
                const flags = new Set(catBoxes.filter((el) => el.checked)
                    .map((el) => el.dataset.flag).filter(Boolean));
                body.querySelector('[data-cond="sae-death"]').hidden = !flags.has('death');
                body.querySelector('[data-cond="sae-other"]').hidden = !flags.has('other');
            };
            catBoxes.forEach((el) => el.addEventListener('change', syncCats));
            syncCats();

            const star = body.querySelector('.sae-star-btn');
            star.addEventListener('click', () => {
                const on = star.dataset.on !== '1';
                star.dataset.on = on ? '1' : '0';
                star.classList.toggle('sae-star-on', on);
            });

            const aeSel = body.querySelector('[data-k="ae_id"]');
            function loadAeCandidates() {
                if (!aeSel) return;
                if (!selectedSubject) {
                    aeSel.disabled = true;
                    aeSel.innerHTML = '<option value="">选择受试者后加载</option>';
                    return;
                }
                api('GET', '/api/subjects/' + selectedSubject.id + '/ae-records').then((res) => {
                    if (!aeSel.isConnected) return;
                    const current = aeSel.value;
                    const options = (res.records || []).filter((a) => a.is_sae === '是' && !a.sae_id);
                    aeSel.disabled = false;
                    aeSel.innerHTML = '<option value="">不关联 AE</option>' +
                        options.map((a) => '<option value="' + a.id + '">' + esc(a.ae_name) +
                            '（' + esc(a.occur_date || '') + '）</option>').join('');
                    if (current && options.some((a) => String(a.id) === current)) aeSel.value = current;
                    aeSel.onchange = () => {
                        const chosen = options.find((a) => String(a.id) === aeSel.value);
                        if (!chosen) return;
                        const nameEl = body.querySelector('[data-k="sae_name"]');
                        const dateEl = body.querySelector('[data-k="occur_date"]');
                        const timeEl = body.querySelector('[data-k="occur_time"]');
                        if (nameEl && !nameEl.value.trim()) nameEl.value = chosen.ae_name;
                        if (dateEl && !dateEl.value) {
                            dateEl.value = chosen.occur_date || '';
                            if (timeEl) timeEl.value = chosen.occur_time || '';
                        }
                    };
                }).catch(() => {});
            }

            if (!fixedSubjectId) {
                const centerSel = body.querySelector('[data-k="center_id"]');
                const screenInp = body.querySelector('[data-k="screening_no"]');
                const randomInp = body.querySelector('[data-k="random_no"]');
                const preview = body.querySelector('.sae-subject-preview');
                const previewInfo = body.querySelector('.sae-subject-info');

                function pickSubject() {
                    const s = screenInp.value.trim().toLowerCase();
                    const r = randomInp.value.trim().toLowerCase();
                    if (!s && !r) { selectedSubject = null; preview.hidden = true; loadAeCandidates(); return; }
                    const match = subjects.find((sub) => {
                        const okS = !s || (sub.screening_no || '').toLowerCase().includes(s);
                        const okR = !r || (sub.random_no || '').toLowerCase().includes(r);
                        return okS && okR;
                    });
                    selectedSubject = match || null;
                    preview.hidden = !match;
                    if (match) {
                        previewInfo.innerHTML =
                            '<div class="sae-sub-line">' + esc(match.screening_no + ' / ' + match.random_no) + '</div>' +
                            '<div class="sae-sub-line">' + esc((match.group_name || '—') + ' · ' + (match.enrollment_date || '—')) + '</div>';
                    }
                    loadAeCandidates();
                }

                function loadSubjects(cid) {
                    selectedSubject = null;
                    preview.hidden = true;
                    subjects = [];
                    screenInp.value = '';
                    randomInp.value = '';
                    loadAeCandidates();
                    if (!cid) return;
                    api('GET', '/api/projects/' + projectId + '/subjects-by-center?center_id=' + cid)
                        .then((d) => { subjects = d.subjects || []; })
                        .catch((err) => ctx.setMsg(err.message, 'error'));
                }

                if (lockedCenterId == null) {
                    const list = [];
                    api('GET', '/api/projects/' + projectId + '/centers').then((data) => {
                        (data.centers || []).forEach((c) => {
                            list.push(c);
                            const o = document.createElement('option');
                            o.value = c.id;
                            o.textContent = c.center_no + ' · ' + c.center_name;
                            centerSel.appendChild(o);
                        });
                    }).catch((err) => ctx.setMsg(err.message, 'error'));
                    centerSel.addEventListener('change', () => loadSubjects(Number(centerSel.value)));
                } else {
                    loadSubjects(lockedCenterId);
                }
                screenInp.addEventListener('input', pickSubject);
                randomInp.addEventListener('input', pickSubject);
            } else {
                loadAeCandidates();
            }

            if (isEdit) {
                const children = isFollow ? 0 : (opts.children || 0);
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'btn btn-ghost btn-sm ov-mt-del';
                delBtn.textContent = '删除';
                ctx.foot.insertBefore(delBtn, ctx.foot.firstChild);
                armButton(delBtn, async () => {
                    try {
                        await api('DELETE', '/api/sae-records/' + rec.id);
                        ctx.close();
                        if (typeof opts.onSaved === 'function') await opts.onSaved();
                    } catch (err) {
                        ctx.setMsg(err.message, 'error');
                    }
                }, children ? '确认删除（含 ' + children + ' 条后续）' : '确认删除');
            }

            body.querySelector('[data-k="sae_name"]').focus();

            return async () => {
                ctx.setMsg('');
                const sid = fixedSubjectId || (selectedSubject && selectedSubject.id);
                if (!sid) {
                    ctx.setMsg('请输入筛/随号选中受试者', 'error');
                    const el = body.querySelector('[data-k="screening_no"]');
                    if (el) el.focus();
                    return;
                }
                const payload = {
                    sae_name: CraForm.value(body, 'sae_name'),
                    report_date: CraForm.value(body, 'report_date'),
                    report_time: CraForm.value(body, 'report_time'),
                    relation: CraForm.value(body, 'relation'),
                    serious_categories: catBoxes.filter((el) => el.checked).map((el) => el.value),
                    death_date: CraForm.value(body, 'death_date'),
                    serious_other: CraForm.value(body, 'serious_other'),
                    outcome: CraForm.value(body, 'outcome'),
                    withdraw: CraForm.radioValue(body, 'sae-withdraw') || '否',
                    important: star.dataset.on === '1',
                    expected: CraForm.radioValue(body, 'sae-expected'),
                    report_type: CraForm.radioValue(body, 'sae-report-type') || reportTypes[0],
                    note: CraForm.value(body, 'note'),
                };
                if (!isFollow) {
                    payload.occur_date = CraForm.value(body, 'occur_date');
                    payload.occur_time = CraForm.value(body, 'occur_time');
                    payload.found_date = CraForm.value(body, 'found_date');
                    payload.found_time = CraForm.value(body, 'found_time');
                }
                if (!payload.sae_name) {
                    ctx.setMsg('请填写 SAE 名称', 'error');
                    body.querySelector('[data-k="sae_name"]').focus();
                    return;
                }
                if (!isFollow && !payload.occur_date) {
                    ctx.setMsg('请选择发生日期', 'error');
                    body.querySelector('[data-k="occur_date"]').focus();
                    return;
                }
                if (isFollow) {
                    payload.parent_id = parent ? parent.id : rec.parent_id;
                } else if (!isEdit) {
                    payload.ae_id = ae ? ae.id : (aeSel && aeSel.value ? Number(aeSel.value) : null);
                }
                const url = '/api/subjects/' + sid + '/sae-records' + (isEdit ? '/' + rec.id : '');
                ctx.disableSave(true);
                try {
                    await api(isEdit ? 'PUT' : 'POST', url, payload);
                    ctx.close();
                    if (typeof opts.onSaved === 'function') await opts.onSaved();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    window.SaeForm = { open: open };
})();
