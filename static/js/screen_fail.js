/* 筛选失败页：筛败受试者独立管理。
   新增 / 编辑走居中弹窗；「转入组」保留行内补填随机号 / 随机日期 / 组别后移入受试者档案；
   删除两次点击确认（软删）。同中心筛选号跨入组 + 筛败联合判重由后端校验。 */
(function () {
    const page = document.querySelector('.sf-page');
    if (!page) return;
    const PROJECT_ID = Number(page.dataset.project);
    /* 中心上下文（从中心页进入）：data-center 存在即锁定本中心——
       列表只含本中心筛败、中心列收起、新增预填中心；项目层无 data-center 时展示全部筛败 */
    const CENTER_ID = page.dataset.center ? Number(page.dataset.center) : null;
    const listEl = document.getElementById('sf-list');
    const countEl = document.getElementById('sf-count');
    const emptyEl = document.getElementById('sf-empty');
    const addBtn = document.getElementById('sf-add');
    const searchEl = document.getElementById('sf-search');
    const centerFilterEl = document.getElementById('sf-filter-center'); // 中心筛选下拉

    let subjects = [];
    let centers = [];
    let groups = [];       // 项目组别（转入组时选择）
    let enrollId = null;   // 转入组中的受试者 id
    let keyword = '';
    let selCenter = '';    // 中心筛选选中的 center_id（'' = 全部中心）

    function centerOf(id) {
        return centers.find((c) => c.id === Number(id)) || null;
    }

    /* 筛败增删改会影响档案页「筛选」计数，通知档案刷新 */
    function notifyChanged() {
        document.dispatchEvent(new CustomEvent('data:imported'));
    }

    /* ---------- 新增 / 编辑弹窗（sub 为空 = 新增） ---------- */
    function openFormModal(sub) {
        const editing = !!sub;
        const current = sub || {};
        openModal(editing ? '编辑筛败记录' : '新增筛败记录', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            const centerOptions = centers.map((c) => ({
                value: c.id,
                label: c.center_no + ' · ' + c.center_name,
            }));
            body.innerHTML = '<div class="ui-form ui-form--2">' +
                CraForm.field('中心 *', CraForm.select('center_id', centerOptions,
                    CENTER_ID || current.center_id || '', '请选择中心')) +
                CraForm.field('筛选号', CraForm.text('screening_no', current.screening_no, '筛选号')) +
                CraForm.field('姓名', CraForm.text('name', current.name, '可留空')) +
                CraForm.field('知情同意日期', CraForm.date('consent_date', current.consent_date)) +
                CraForm.field('筛败日期 *', CraForm.date('screen_failure_date', current.screen_failure_date)) +
                CraForm.field('筛败原因 *', CraForm.textarea('screen_failure_reason',
                    current.screen_failure_reason, '支持多行，Ctrl+Enter 保存', 2), 'full') +
                '</div>';
            const fCenter = body.querySelector('[data-k="center_id"]');
            const fScreen = body.querySelector('[data-k="screening_no"]');
            const fFdate = body.querySelector('[data-k="screen_failure_date"]');
            const fReason = body.querySelector('[data-k="screen_failure_reason"]');

            /* 中心上下文：中心预填并锁定（disabled 下拉的值仍会随表单提交） */
            if (CENTER_ID) fCenter.disabled = true;
            CraForm.autoGrow(body);
            /* Ctrl/⌘+Enter 保存（普通 Enter 在 textarea 内换行） */
            fReason.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    ctx.saveBtn.click();
                }
            });
            fScreen.focus();

            return async () => {
                if (!fCenter.value) { ctx.setMsg('请选择中心', 'error'); fCenter.focus(); return; }
                if (!fFdate.value) { ctx.setMsg('请选择筛败日期', 'error'); fFdate.focus(); return; }
                if (!fReason.value.trim()) { ctx.setMsg('请填写筛败原因', 'error'); fReason.focus(); return; }
                const payload = {
                    center_id: fCenter.value,
                    screening_no: CraForm.value(body, 'screening_no'),
                    name: CraForm.value(body, 'name'),
                    consent_date: CraForm.value(body, 'consent_date'),
                    screen_failure_date: fFdate.value,
                    screen_failure_reason: fReason.value,
                    status: '筛败',
                };
                ctx.disableSave(true);
                try {
                    if (editing) await api('PUT', '/api/subjects/' + sub.id, payload);
                    else await api('POST', '/api/projects/' + PROJECT_ID + '/subjects', payload);
                    ctx.close();
                    await load();
                    notifyChanged();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ---------- 转入组表单行：补填随机号 / 随机日期 / 组别 ---------- */
    function enrollRow(sub) {
        const tr = document.createElement('tr');
        tr.className = 'cd-row cd-row--form';
        tr.innerHTML =
            '<td class="cd-cell--form" colspan="' + (CENTER_ID ? 5 : 7) + '">' +
            '  <span class="cf-label">转入组（筛败原因保留仅供参考）· 随机号</span>' +
            '  <input class="input input-sm se-random" placeholder="如 R001" style="width:96px">' +
            '  <span class="cf-label">随机日期</span>' +
            '  <input type="date" class="input input-sm se-rdate">' +
            '  <span class="cf-label">组别</span>' +
            '  <select class="input input-sm se-group" style="width:110px">' +
            '<option value="">请选择</option>' +
            groups.map((g) => '<option value="' + esc(g.name) + '">' + esc(g.name) + '</option>').join('') +
            '</select>' +
            '  <span class="cf-label">姓名</span>' +
            '  <input class="input input-sm se-name" placeholder="可留空" style="width:90px">' +
            '  <span class="cd-hint" style="margin:0">保存后从本列表移除，进入「受试者档案」，窗期从随机日期开始计算</span>' +
            '</td>' +
            '<td class="cd-cell--actions">' +
            '  <button class="btn btn-primary btn-sm se-save">保存</button>' +
            '  <button class="btn btn-ghost btn-sm se-cancel">取消</button>' +
            '  <div class="form-msg se-msg"></div>' +
            '</td>';
        tr.querySelector('.se-name').value = sub.name || '';
        const msg = tr.querySelector('.se-msg');
        const close = () => { enrollId = null; render(); };
        const submit = async () => {
            const group = tr.querySelector('.se-group').value;
            if (!group) { setMsg(msg, '请选择组别', 'error'); return; }
            try {
                await api('PUT', '/api/subjects/' + sub.id, {
                    to_enroll: true,
                    random_no: tr.querySelector('.se-random').value,
                    enrollment_date: tr.querySelector('.se-rdate').value,
                    group_name: group,
                    name: tr.querySelector('.se-name').value,
                });
                enrollId = null;
                await load();
                notifyChanged();
            } catch (err) { setMsg(msg, err.message, 'error'); }
        };
        tr.querySelector('.se-save').addEventListener('click', submit);
        tr.querySelector('.se-cancel').addEventListener('click', close);
        tr.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && e.target.classList.contains('input')) { e.preventDefault(); submit(); }
            if (e.key === 'Escape') close();
        });
        setTimeout(() => { const el = tr.querySelector('.se-random'); el && el.focus(); }, 0);
        return tr;
    }

    /* ---------- 展示行 ---------- */
    function viewRow(sub) {
        const c = centerOf(sub.center_id);
        /* 中心上下文隐去中心两列（整页都是本中心，重复显示纯噪音） */
        const centerCells = CENTER_ID ? '' :
            '<td>' + (c ? esc(c.center_no) : '<span class="cd-empty">—</span>') + '</td>' +
            '<td>' + (c ? esc(c.center_name) : '<span class="cd-empty">—</span>') + '</td>';
        const tr = document.createElement('tr');
        tr.className = 'cd-row';
        tr.innerHTML =
            centerCells +
            '<td>' + esc(sub.screening_no) + '</td>' +
            '<td>' + (sub.name ? esc(sub.name) : '<span class="cd-empty">—</span>') + '</td>' +
            '<td>' + (sub.consent_date ? esc(sub.consent_date) : '<span class="cd-empty">—</span>') + '</td>' +
            '<td>' + (sub.screen_failure_date ? esc(sub.screen_failure_date) : '<span class="cd-empty">—</span>') + '</td>' +
            '<td class="sf-cell--reason">' + esc(sub.screen_failure_reason) + '</td>' +
            '<td class="cd-cell--actions">' +
            '  <button class="btn btn-primary btn-sm sf-enroll">转入组</button>' +
            '  <button class="btn btn-ghost btn-sm sf-edit">编辑</button>' +
            '  <button class="btn btn-ghost btn-sm sf-del">删除</button>' +
            '</td>';
        tr.querySelector('.sf-enroll').addEventListener('click', () => {
            enrollId = sub.id;
            render();
        });
        const edit = () => {
            enrollId = null;
            openFormModal(sub);
        };
        CraTable.bindEditRow(tr, edit, '编辑筛败记录：' + (sub.screening_no || ''));
        tr.querySelector('.sf-edit').addEventListener('click', edit);
        tr.querySelector('.sf-del').addEventListener('click', async () => {
            const ok = await confirmDeleteWithImpact({
                table: 'subjects',
                ids: [sub.id],
                title: '删除筛败记录？',
                lead: '受试者「' + (sub.screening_no || '') + (sub.name ? ' ' + sub.name : '') + '」将进入回收站，可随时恢复。',
                confirmText: '确认删除',
            });
            if (!ok) return;
            try {
                await api('DELETE', '/api/subjects/' + sub.id);
                await load();
                notifyChanged();
            } catch (err) { alert(err.message); }
        });
        return tr;
    }

    function render() {
        listEl.innerHTML = '';
        const kw = keyword.trim().toLowerCase();
        const shown = subjects.filter((s) => {
            /* 搜索仅匹配筛选号（忽略大小写包含）；中心筛选精确匹配 */
            if (kw && !(s.screening_no || '').toLowerCase().includes(kw)) return false;
            if (selCenter && String(s.center_id) !== String(selCenter)) return false;
            return true;
        });
        shown.forEach((s) => {
            if (enrollId === s.id) listEl.appendChild(enrollRow(s));
            else listEl.appendChild(viewRow(s));
        });
        countEl.textContent = subjects.length
            ? '共 ' + subjects.length + ' 条筛败记录' + ((kw || selCenter) ? '（筛出 ' + shown.length + '）' : '')
            : '';
        emptyEl.hidden = subjects.length > 0;
    }

    async function load() {
        const [r1, r2, r3] = await Promise.all([
            api('GET', '/api/projects/' + PROJECT_ID + '/subjects?status=' + encodeURIComponent('筛败')),
            api('GET', '/api/projects/' + PROJECT_ID + '/centers'),
            api('GET', '/api/projects/' + PROJECT_ID + '/rulesets'),
        ]);
        subjects = CENTER_ID
            ? (r1.subjects || []).filter((s) => Number(s.center_id) === CENTER_ID)
            : (r1.subjects || []);
        centers = r2.centers || [];
        groups = r3.groups || [];
        /* 中心筛选下拉：仅显示当前有筛败记录的中心（从 subjects 去重生成），非项目全部中心。
           中心上下文没有这个下拉（中心已锁定），跳过 */
        if (centerFilterEl) {
            const curC = selCenter;
            const usedIds = [...new Set(subjects.map((s) => s.center_id).filter((id) => id != null))];
            usedIds.sort((a, b) => {
                const ca = centers.find((c) => c.id === Number(a));
                const cb = centers.find((c) => c.id === Number(b));
                const na = ca ? ca.center_no : 'ZZZ';
                const nb = cb ? cb.center_no : 'ZZZ';
                return na.localeCompare(nb, 'zh');
            });
            centerFilterEl.innerHTML = '<option value="">全部中心</option>' +
                usedIds.map((id) => {
                    const c = centers.find((c) => c.id === Number(id));
                    return c ? '<option value="' + c.id + '">' + esc(c.center_no) + ' · ' + esc(c.center_name) + '</option>' : '';
                }).join('');
            if (curC && [...centerFilterEl.options].some((o) => String(o.value) === String(curC))) centerFilterEl.value = curC;
            else { selCenter = ''; centerFilterEl.value = ''; }
        } else {
            selCenter = '';
        }
        render();
    }

    addBtn.addEventListener('click', () => {
        if (!centers.length) { alert('请先在「中心」页面添加中心，再录入筛败记录'); return; }
        enrollId = null;
        render();
        openFormModal(null);
    });

    searchEl.addEventListener('input', () => { keyword = searchEl.value; render(); });
    if (centerFilterEl) centerFilterEl.addEventListener('change', () => { selCenter = centerFilterEl.value; render(); });

    /* 档案计数弹窗（项目层 / 中心层）：每次打开重新拉取；独立页面直接加载 */
    if (page.closest('.mgmt-mask')) {
        document.addEventListener('mgmt:open', (e) => {
            if (e.detail && e.detail.key === 'screen_fail') {
                load().catch((err) => setMsg(countEl, err.message, 'error'));
            }
        });
    } else {
        load().catch((err) => setMsg(countEl, err.message, 'error'));
    }
})();
