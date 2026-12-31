/* 器械/药物 · 中心内部页
   - 流水 TAB：自定义名称（双击重命名）、＋新增、悬停 × 居中确认删除
   - 每个流水 = 独立 Excel 式入库工作区（固定表头 / 内部滚动 / 横向滚动 / 点击行弹窗编辑）
   - 入库支持单件（一条一件）与同批多件（一条 N 件），数量按件数汇总
   - 出库分两类：受试者使用 / 申办者回收；一行可多次出库，事件在行内堆叠显示，数量列扣减为剩余件数
   - 点击入库块编辑入库记录，点击事件行编辑该次出库（原因可切换，删除软删进回收站）
   - 空包装记录：「使用 + 空包装=有」自动生成待回收条目，可勾选批量回收（退回申办者 / 中心销毁）；
     已回收的使用事件锁编辑，删除 / 清空 / 删流水均需先撤销回收
   - 库存浏览：只读，按 流水 + 型号 实时汇总，不另建库存数据 */
(function () {
    const page = document.querySelector('.dv-detail-page');
    if (!page) return;
    const CENTER_ID = Number(page.dataset.center);
    const PROJECT_ID = Number(page.dataset.project);
    const READ_ONLY = !!page.closest('[data-center-archived="1"]');
    const tabsEl = document.getElementById('dv-tabs');
    const panelsEl = document.getElementById('dv-panels');

    /* 入库表列定义：key / 表头 / 固定列宽（合计 99.2rem）；nowrap=日期/数量短列保持一行，
       文本列（型号/批号/序列号/备注）在单元格内自动换行、行高自适应；
       出库列只占「出库」两个字宽；出库列之后为出库事件块（类型 + 日期/数量/对象/空包装/备注，可堆叠多次） */
    const COLS = [
        { key: 'inbound_date', label: '入库日期', width: '6rem', nowrap: true },
        { key: 'spec_model', label: '规格/型号', width: '9rem' },
        { key: 'batch_no', label: '批号', width: '6.4rem' },
        { key: 'serial_no', label: '序列号', width: '10rem' },
        { key: 'expiry_date', label: '有效期', width: '7rem', dot: true, nowrap: true },
        { key: 'qty', label: '数量', width: '3rem', nowrap: true },
        { key: 'note', label: '备注', width: '12rem' },
        { key: 'outbound', label: '', width: '2.4rem', nowrap: true },
        { key: 'kind', label: '类型', width: '3rem', nowrap: true },
        { key: 'use_date', label: '日期', width: '6rem', nowrap: true },
        { key: 'use_qty', label: '数量', width: '3rem', nowrap: true },
        { key: 'subject', label: '受试者 / 回收单号', width: '12rem' },
        { key: 'empty_pack', label: '空包装 / 回收理由', width: '7.4rem' },
        { key: 'use_note', label: '备注', width: '12rem' },
    ];
    const INBOUND_COLS = COLS.slice(0, 7);
    const USE_COLS = COLS.slice(8);
    const TRASH_ICON = '<svg viewBox="0 0 24 24">' +
        '<path d="M4.5 7h15"/>' +
        '<path d="M9 7V5.2a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1V7"/>' +
        '<path d="M6.5 7l.9 12.3a1 1 0 0 0 1 .9h7.2a1 1 0 0 0 1-.9L17.5 7"/></svg>';

    let streams = [];
    let groupOptions = [];   // 项目方案分组名称，绑定组别弹窗的预设选项
    let recordsCache = {};   // streamId -> records[]
    let activeKey = null;    // stream id（数字）、'inventory' 或 'empty-pack'
    let inventoryData = null;
    let packReturns = [];    // 空包装回收记录（中心级，一次回收一条）
    let packSel = {};        // outbound id -> 勾选
    let packOpen = {};       // 回收记录 id -> 展开
    let subjects = [];       // 本中心入组受试者，出库弹窗的受试者选项
    let deepLink = null;     // 工作日志定位：流水 / 出库行 / 空包装回收组

    function todayStr() {
        const d = new Date();
        return d.getFullYear() + '-' +
            String(d.getMonth() + 1).padStart(2, '0') + '-' +
            String(d.getDate()).padStart(2, '0');
    }

    /* 有效期状态点：绿 有效(≥60天) / 黄 不足60天到期 / 红 已过期（按当前日期实时计算） */
    function devStatus(val) {
        if (!val) return null;
        const d = new Date(val + 'T00:00:00');
        if (isNaN(d)) return null;
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const diff = Math.round((d - today) / 86400000);
        if (diff < 0) return { cls: 'gcp-dot--exp', tip: '已超期 ' + (-diff) + ' 天' };
        if (diff < 60) return { cls: 'gcp-dot--warn', tip: '60天内到期，剩余 ' + diff + ' 天' };
        return { cls: 'gcp-dot--ok', tip: '有效，剩余 ' + diff + ' 天' };
    }

    function recordQty(r) {
        const n = Number(r.qty);
        return n > 0 ? n : 1;
    }

    function remainingOf(r) {
        const n = Number(r.remaining_qty);
        return isNaN(n) ? recordQty(r) : n;
    }

    function subjLabel(s) {
        const base = [s.random_no, s.name].filter(Boolean).join(' · ') ||
            ('受试者#' + s.id);
        return s.group_name ? base + '（' + s.group_name + '）' : base;
    }

    /* ---------------- 数据加载 ---------------- */
    async function loadStreams() {
        let data = await api('GET', '/api/centers/' + CENTER_ID + '/device-streams');
        if (!(data.streams || []).length && !READ_ONLY) {
            /* 首次进入：默认创建 流水1 / 流水2；归档中心只读取历史，不自动补建 */
            await api('POST', '/api/centers/' + CENTER_ID + '/device-streams', { name: '流水1' });
            await api('POST', '/api/centers/' + CENTER_ID + '/device-streams', { name: '流水2' });
            data = await api('GET', '/api/centers/' + CENTER_ID + '/device-streams');
        }
        streams = data.streams || [];
        groupOptions = data.groups || [];
        if (activeKey === null ||
            (activeKey !== 'inventory' && activeKey !== 'empty-pack' &&
                !streams.some((s) => s.id === activeKey))) {
            activeKey = streams.length ? streams[0].id : 'inventory';
        }
    }

    async function loadRecords(sid) {
        const data = await api('GET', '/api/device-streams/' + sid + '/records');
        recordsCache[sid] = data.records || [];
        return recordsCache[sid];
    }

    async function loadInventory() {
        const data = await api('GET', '/api/centers/' + CENTER_ID + '/device-inventory');
        inventoryData = data.streams || [];
        packReturns = data.pack_returns || [];
    }

    async function loadInventorySafe() {
        try { await loadInventory(); } catch (e) { inventoryData = null; }
    }

    /* 入库/出库/删除任何记录后：重拉本流水与全中心库存，库存浏览标签计数与空包装记录同步刷新 */
    async function refreshStream(sid) {
        delete recordsCache[sid];
        await Promise.all([loadRecords(sid), loadInventorySafe()]);
    }

    async function loadSubjects() {
        try {
            const data = await api('GET', '/api/projects/' + PROJECT_ID +
                '/subjects-by-center?center_id=' + CENTER_ID);
            subjects = (data.subjects || []).slice().sort((a, b) => {
                const an = parseInt((a.random_no || '').replace(/\D/g, ''), 10);
                const bn = parseInt((b.random_no || '').replace(/\D/g, ''), 10);
                return ((isNaN(an) ? Infinity : an) - (isNaN(bn) ? Infinity : bn)) || a.id - b.id;
            });
        } catch (e) { subjects = []; }
    }

    async function ensureActiveData() {
        if (activeKey === 'inventory' || activeKey === 'empty-pack') {
            if (inventoryData === null) await loadInventory();
        } else if (!recordsCache[activeKey]) {
            await loadRecords(activeKey);
        }
    }

    /* ---------------- TAB 栏 ---------------- */
    /* 空包装条目 = 使用事件中「空包装=有」的一条，日期取使用日期；return_id 非空即已回收 */
    function packEntries() {
        const rows = [];
        (inventoryData || []).forEach((s) => {
            (s.records || []).forEach((r) => {
                (r.outbounds || []).forEach((ob) => {
                    if (ob.kind === 'recover' || ob.empty_pack !== '有') return;
                    rows.push({
                        id: ob.id, date: ob.use_date || '', spec_model: r.spec_model,
                        qty: Number(ob.qty) || 0, subject: ob.subject_label, note: ob.note,
                        stream: s.name, return_id: ob.pack_return_id,
                    });
                });
            });
        });
        return rows;
    }

    function packPending() {
        return packEntries().filter((e) => e.return_id == null);
    }

    async function deleteStream(s) {
        try {
            await api('DELETE', '/api/device-streams/' + s.id);
            delete recordsCache[s.id];
            inventoryData = null;
            if (activeKey === s.id) activeKey = null;
            await loadStreams();
            await Promise.all([ensureActiveData(), loadInventorySafe()]);
            render();
        } catch (err) { alert(err.message); }
    }

    function renderTabs() {
        tabsEl.innerHTML = '';
        streams.forEach((s) => {
            const tab = document.createElement('div');
            tab.className = 'cd-tab dv-tab' + (activeKey === s.id ? ' active' : '');
            tab.dataset.sid = s.id;
            tab.setAttribute('role', 'tab');
            const name = document.createElement('span');
            name.className = 'dv-tab-name';
            name.textContent = s.name;
            name.title = '双击编辑流水';
            const x = document.createElement('span');
            x.className = 'dv-tab-x';
            x.textContent = '×';
            x.title = '删除流水';
            x.setAttribute('role', 'button');
            x.setAttribute('aria-label', '删除流水：' + s.name);
            tab.append(name, x);
            x.addEventListener('click', async (e) => {
                e.stopPropagation();
                const ok = await confirmDelete({
                    title: '删除流水？',
                    message: '流水「' + s.name + '」及其全部器械记录将进入回收站，可随时恢复。',
                    confirmText: '确认删除',
                });
                if (ok) deleteStream(s);
            });
            tab.addEventListener('click', () => switchTab(s.id));
            name.addEventListener('dblclick', (e) => { e.stopPropagation(); openStreamModal(s); });
            tabsEl.appendChild(tab);
        });

        /* ＋ 新增流水（位于流水与库存浏览之间） */
        const add = document.createElement('button');
        add.type = 'button';
        add.className = 'cd-tab dv-tab-add';
        add.textContent = '＋';
        add.title = '新增流水';
        add.addEventListener('click', addStream);
        tabsEl.appendChild(add);

        /* 库存浏览：始终紧跟在所有流水后面（只读）；标题带全中心剩余库存总件数 */
        const inv = document.createElement('div');
        inv.className = 'cd-tab dv-tab' + (activeKey === 'inventory' ? ' active' : '');
        let invTotal = 0;
        (inventoryData || []).forEach((s) => {
            (s.records || []).forEach((r) => {
                invTotal += remainingOf(r);
            });
        });
        inv.textContent = '库存浏览（' + invTotal + '）';
        inv.setAttribute('role', 'tab');
        inv.addEventListener('click', () => switchTab('inventory'));
        tabsEl.appendChild(inv);

        /* 空包装记录：待回收条目数，固定排在库存浏览之后 */
        const pack = document.createElement('div');
        pack.className = 'cd-tab dv-tab' + (activeKey === 'empty-pack' ? ' active' : '');
        pack.textContent = '空包装记录（待回收 ' + packPending().length + '）';
        pack.setAttribute('role', 'tab');
        pack.addEventListener('click', () => switchTab('empty-pack'));
        tabsEl.appendChild(pack);
    }

    async function switchTab(key) {
        if (activeKey === key) return;
        activeKey = key;
        try {
            await ensureActiveData();
        } catch (err) { alert(err.message); }
        render();
    }

    function addStream() {
        let n = streams.length + 1;
        streams.forEach((s) => {
            const m = /^流水(\d+)$/.exec(s.name);
            if (m) n = Math.max(n, parseInt(m[1], 10) + 1);
        });
        openStreamModal(null, '流水' + n);
    }

    /* 新增 / 编辑流水：双击 TAB 进入编辑；到期提醒决定有效期满前多少天进入待办 */
    function openStreamModal(stream, defaultName) {
        const isNew = !stream;
        openModal(isNew ? '新增器械流水' : ('编辑器械流水 · ' + stream.name), (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form ui-form--2">' +
                CraForm.field('流水名', CraForm.text('name', isNew ? (defaultName || '') : stream.name)) +
                CraForm.field('到期提醒（天）',
                    '<input type="number" min="0" max="3650" class="input input-sm" data-k="reminder_days">') +
                '</div>';
            const q = (key) => body.querySelector('[data-k="' + key + '"]');
            const nameEl = q('name');
            const rdEl = q('reminder_days');
            rdEl.value = (!isNew && (stream.reminder_days === 0 || stream.reminder_days))
                ? stream.reminder_days : 60;
            nameEl.focus();
            nameEl.select();

            return async () => {
                const name = nameEl.value.trim();
                if (!name) { ctx.setMsg('流水名不能为空', 'error'); nameEl.focus(); return; }
                const reminderDays = Math.min(3650, Math.max(0,
                    rdEl.value.trim() === '' ? 60 : (parseInt(rdEl.value, 10) || 0)));
                ctx.disableSave(true);
                try {
                    if (isNew) {
                        const data = await api('POST', '/api/centers/' + CENTER_ID + '/device-streams',
                            { name: name, reminder_days: reminderDays });
                        await loadStreams();
                        activeKey = data.stream.id;
                        recordsCache[data.stream.id] = [];
                    } else {
                        await api('PUT', '/api/device-streams/' + stream.id,
                            { name: name, reminder_days: reminderDays });
                        await loadStreams();
                    }
                    ctx.close();
                    render();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ---------------- 入库弹窗（新增 / 编辑） ---------------- */
    function openInboundModal(stream, rec) {
        const isEdit = !!rec;
        openModal((isEdit ? '编辑入库（' : '新增入库（') + esc(stream.name) + '）', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form ui-form--2">' +
                CraForm.field('入库日期', CraForm.date('inbound_date', isEdit ? rec.inbound_date : todayStr())) +
                CraForm.field('规格/型号', CraForm.text('spec_model', isEdit ? rec.spec_model : '', '如 6×40mm')) +
                CraForm.field('批号', CraForm.text('batch_no', isEdit ? rec.batch_no : '', '可选')) +
                CraForm.field('序列号', CraForm.text('serial_no', isEdit ? rec.serial_no : '', '可选')) +
                CraForm.field('有效期', CraForm.date('expiry_date', isEdit ? rec.expiry_date : '')) +
                CraForm.field('数量',
                    '<input type="number" min="1" max="999" step="1" class="input input-sm" data-k="quantity" placeholder="1~999"' +
                    (isEdit ? ' value="' + recordQty(rec) + '"' : '') + '>') +
                (isEdit ? '' : CraForm.radioField('入库方式', 'dv-inbound-mode',
                    ['单件（一条一件）', '同批多件（一条 N 件）'], '单件（一条一件）')) +
                CraForm.field('备注', CraForm.textarea('note', isEdit ? rec.note : '', '可选', 1), 'full') +
                '</div>';
            const q = (key) => body.querySelector('[data-k="' + key + '"]');
            CraForm.autoGrow(body);

            if (isEdit) {
                /* 删除只放在编辑弹窗左下角：点一次变「确认删除」，再点执行软删除 */
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'btn btn-ghost btn-sm ov-mt-del';
                delBtn.textContent = '删除';
                ctx.foot.insertBefore(delBtn, ctx.foot.firstChild);
                armButton(delBtn, async () => {
                    try {
                        await api('DELETE', '/api/device-records/' + rec.id);
                        await refreshStream(stream.id);
                        render();
                        ctx.close();
                    } catch (err) { ctx.setMsg(err.message, 'error'); }
                }, '确认删除');
            }

            return async () => {
                const payload = {
                    inbound_date: q('inbound_date').value,
                    spec_model: q('spec_model').value.trim(),
                    expiry_date: q('expiry_date').value,
                    batch_no: q('batch_no').value.trim(),
                    serial_no: q('serial_no').value.trim(),
                    note: q('note').value.trim(),
                };
                const quantity = q('quantity').value.trim();
                if (!payload.inbound_date) { ctx.setMsg('请选择入库日期', 'error'); q('inbound_date').focus(); return; }
                if (!payload.spec_model) { ctx.setMsg('请填写器械规格/型号', 'error'); q('spec_model').focus(); return; }
                if (!payload.expiry_date) { ctx.setMsg('请选择有效期', 'error'); q('expiry_date').focus(); return; }
                const qty = parseInt(quantity, 10);
                if (!/^\d+$/.test(quantity) || qty < 1 || qty > 999) {
                    ctx.setMsg('数量必须为 1~999 的正整数', 'error'); q('quantity').focus(); return;
                }
                ctx.disableSave(true);
                try {
                    if (isEdit) {
                        await api('PUT', '/api/device-records/' + rec.id,
                            Object.assign(payload, { qty: qty }));
                    } else {
                        await api('POST', '/api/device-streams/' + stream.id + '/records/batch',
                            Object.assign(payload, {
                                quantity: qty,
                                mode: CraForm.radioValue(body, 'dv-inbound-mode').indexOf('同批') === 0 ? 'merged' : 'unit',
                            }));
                    }
                    await refreshStream(stream.id);
                    render();
                    ctx.close();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ---------------- 出库弹窗（新增 / 编辑；受试者使用 / 申办者回收） ---------------- */
    function openOutboundModal(stream, rec, ob) {
        const isEdit = !!ob;
        /* 空包装已回收的使用事件锁为只读：先到「空包装记录」撤销回收才能改 */
        const locked = isEdit && ob.pack_return_id != null;
        const packRet = locked ? packReturns.find((r) => Number(r.id) === Number(ob.pack_return_id)) : null;
        /* 编辑时本次事件的数量可占用自己释放的份额：上限 = 剩余 + 本次数量 */
        const maxQty = remainingOf(rec) + (isEdit ? (Number(ob.qty) || 0) : 0);
        const kindNow = isEdit && ob.kind === 'recover' ? '申办者回收' : '受试者使用';
        const usePrefill = isEdit && kindNow === '受试者使用';
        const recoverPrefill = isEdit && kindNow === '申办者回收';
        openModal((locked ? '查看出库 · 使用' : (isEdit ? '编辑出库 · ' + (recoverPrefill ? '回收' : '使用') : '出库')) +
            '（' + esc(stream.name) + '）', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            const titleEl = body.closest('.ov-modal').querySelector('.ov-modal-title');
            const titleBase = locked ? '查看出库 · ' : (isEdit ? '编辑出库 · ' : '出库');
            body.innerHTML =
                (locked ? '<div class="dr-ro">该空包装已回收' +
                    (packRet ? '（' + esc(packRet.ret_date) +
                        (packRet.track_no ? '，单号 ' + esc(packRet.track_no) : '') + '）' : '') +
                    '，需先到「空包装记录」撤销对应回收记录才能修改。</div>' : '') +
                '<div class="ui-form ui-form--2">' +
                CraForm.radioField('出库原因', 'dv-out-kind', ['受试者使用', '申办者回收'], kindNow, 'full') +
                '<div class="dv-out-group" data-g="use">' +
                    CraForm.field('使用日期', CraForm.date('use_date', usePrefill ? ob.use_date : todayStr())) +
                    CraForm.field('使用数量',
                        '<input type="number" min="1" max="' + maxQty + '" step="1" class="input input-sm"' +
                        ' data-k="use_qty" value="' + (usePrefill ? ob.qty : 1) +
                        '" placeholder="1~' + maxQty + '">') +
                    CraForm.field('受试者', CraForm.select('subject',
                        subjects.map((s) => ({ value: s.id, label: subjLabel(s) })),
                        usePrefill ? String(ob.subject_id || '') : '', '— 选择 —'), 'full') +
                    CraForm.radioField('是否有空包装', 'dv-out-pack', ['有', '无'],
                        usePrefill ? ob.empty_pack : '', 'full') +
                '</div>' +
                '<div class="dv-out-group" data-g="recover" hidden>' +
                    CraForm.field('回收日期', CraForm.date('recover_date', recoverPrefill ? ob.use_date : todayStr())) +
                    CraForm.field('回收数量',
                        '<input type="number" min="1" max="' + maxQty + '" step="1" class="input input-sm"' +
                        ' data-k="recover_qty" value="' + (recoverPrefill ? ob.qty : 1) +
                        '" placeholder="1~' + maxQty + '">') +
                    CraForm.field('回收单号', CraForm.text('doc_no', recoverPrefill ? ob.doc_no : '', '可选'), 'full') +
                    CraForm.field('回收理由', CraForm.text('reason', recoverPrefill ? ob.reason : '',
                        '可选，如结题退回、过期、破损'), 'full') +
                '</div>' +
                CraForm.field('备注', CraForm.textarea('note', isEdit ? ob.note : '', '可选', 1), 'full') +
                '</div>';
            CraForm.autoGrow(body);
            const syncKind = () => {
                const isUse = CraForm.radioValue(body, 'dv-out-kind') === '受试者使用';
                body.querySelector('[data-g="use"]').hidden = !isUse;
                body.querySelector('[data-g="recover"]').hidden = isUse;
                body.querySelector('[data-k="note"]').placeholder =
                    isUse ? '可选：空包装选 [无] 时可填写原因' : '可选';
                titleEl.textContent = titleBase + (isEdit ? (isUse ? '使用' : '回收') : '') +
                    '（' + stream.name + '）';
            };
            syncKind();
            body.addEventListener('change', (e) => {
                if (e.target.name !== 'dv-out-kind') return;
                /* 切换原因时数量跟随：两边共用同一上限，改原因不必重填 */
                const isUse = e.target.value === '受试者使用';
                body.querySelector('[data-k="' + (isUse ? 'use_qty' : 'recover_qty') + '"]').value =
                    body.querySelector('[data-k="' + (isUse ? 'recover_qty' : 'use_qty') + '"]').value;
                syncKind();
            });

            if (locked) {
                body.querySelectorAll('input, select, textarea').forEach((el) => { el.disabled = true; });
                ctx.disableSave(true);
            }

            if (isEdit && !locked) {
                /* 删除只放在编辑弹窗左下角：点一次变「确认删除」，再点软删进回收站 */
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'btn btn-ghost btn-sm ov-mt-del';
                delBtn.textContent = '删除';
                ctx.foot.insertBefore(delBtn, ctx.foot.firstChild);
                armButton(delBtn, async () => {
                    try {
                        await api('DELETE', '/api/device-outbounds/' + ob.id);
                        await refreshStream(stream.id);
                        render();
                        ctx.close();
                    } catch (err) { ctx.setMsg(err.message, 'error'); }
                }, '确认删除');
            }

            return async () => {
                const isUse = CraForm.radioValue(body, 'dv-out-kind') === '受试者使用';
                const useDate = CraForm.value(body, isUse ? 'use_date' : 'recover_date');
                const qtyRaw = CraForm.value(body, isUse ? 'use_qty' : 'recover_qty');
                if (!useDate) { ctx.setMsg('请选择' + (isUse ? '使用日期' : '回收日期'), 'error'); return; }
                const qty = parseInt(qtyRaw, 10);
                if (!/^\d+$/.test(qtyRaw) || qty < 1 || qty > maxQty) {
                    ctx.setMsg((isUse ? '使用数量' : '回收数量') + '必须为 1~' + maxQty + ' 的正整数', 'error');
                    return;
                }
                const payload = {
                    kind: isUse ? 'use' : 'recover',
                    use_date: useDate,
                    qty: qty,
                    note: CraForm.value(body, 'note'),
                };
                if (isUse) {
                    const subjectId = CraForm.value(body, 'subject');
                    const emptyPack = CraForm.radioValue(body, 'dv-out-pack');
                    if (!subjectId) { ctx.setMsg('请选择受试者', 'error'); return; }
                    if (!emptyPack) { ctx.setMsg('请选择是否有空包装', 'error'); return; }
                    payload.subject_id = Number(subjectId);
                    payload.empty_pack = emptyPack;
                } else {
                    payload.doc_no = CraForm.value(body, 'doc_no');
                    payload.reason = CraForm.value(body, 'reason');
                }
                ctx.disableSave(true);
                try {
                    await api(isEdit ? 'PUT' : 'POST', isEdit
                        ? '/api/device-outbounds/' + ob.id
                        : '/api/device-records/' + rec.id + '/outbounds', payload);
                    await refreshStream(stream.id);
                    render();
                    ctx.close();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ---------------- 绑定组别（仅标记，供后续受试者过滤） ---------------- */
    function openGroupBindModal(stream) {
        openModal('绑定组别（' + stream.name + '）', (body, ctx) => {
            const options = ['全部组别'].concat(groupOptions);
            body.innerHTML = '<div class="ui-form">' +
                CraForm.radioField('本流水使用的组别', 'dv-bind-group', options,
                    stream.group_name || '全部组别', 'full') +
                '<div class="ui-field-hint ui-field--full">不绑定显示全部组别受试者；绑定只作标记，不改动现有入库与库存统计。</div>' +
                '</div>';
            return async () => {
                const picked = CraForm.radioValue(body, 'dv-bind-group');
                ctx.disableSave(true);
                try {
                    const data = await api('PUT', '/api/device-streams/' + stream.id,
                        { group_name: picked === '全部组别' ? '' : picked });
                    streams = streams.map((s) => (s.id === stream.id ? data.stream : s));
                    ctx.close();
                    render();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ---------------- 流水表面板 ---------------- */
    function buildStreamPanel(sid) {
        const stream = streams.find((s) => s.id === sid);
        const panel = document.createElement('div');
        panel.className = 'dv-panel';
        if (!stream) return panel;
        const recs = recordsCache[sid];

        /* 工具栏：清空图标 + 流水名与规格数量汇总在左；新增入库靠右 */
        const toolbar = document.createElement('div');
        toolbar.className = 'cd-toolbar';
        const summary = document.createElement('span');
        summary.className = 'cd-count dv-sum';
        const addBtn = document.createElement('button');
        addBtn.className = 'btn btn-primary btn-sm';
        addBtn.textContent = '新增入库';

        /* 一键清空库存：小垃圾桶图标贴最左、汇总之前，软删本流水已保存的全部记录；
           两次确认后执行，空流水时隐藏 */
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'clear-ico dv-clear-btn';
        clearBtn.title = '清空本流水全部已保存记录（可在回收站恢复）';
        clearBtn.setAttribute('aria-label', '清空库存');
        clearBtn.innerHTML = TRASH_ICON;
        clearBtn.hidden = true;

        /* 绑定组别标记：清空图标之后；未绑定显示「全部组别」 */
        const bindBtn = document.createElement('button');
        bindBtn.type = 'button';
        bindBtn.className = 'dv-group-chip' + (stream.group_name ? ' is-bound' : '');
        bindBtn.innerHTML = '组别：' + esc(stream.group_name || '全部组别') +
            '<span class="dv-group-chip-caret">▾</span>';
        bindBtn.title = '绑定组别（仅作标记，后续按受试者组别过滤用）';
        bindBtn.addEventListener('click', () => openGroupBindModal(stream));
        toolbar.append(clearBtn, bindBtn, summary);
        const barActions = document.createElement('div');
        barActions.className = 'bar-actions';
        barActions.append(addBtn);
        toolbar.append(barActions);
        panel.appendChild(toolbar);

        clearBtn.addEventListener('click', async () => {
            const ok = await confirmDelete({
                title: '清空流水记录？',
                message: '流水「' + stream.name + '」下的全部器械记录将进入回收站，流水本身保留。',
                confirmText: '确认清空',
            });
            if (!ok) return;
            try {
                await api('POST', '/api/device-streams/' + sid + '/records/clear', {});
                await refreshStream(sid);
                render();
            } catch (err) { alert(err.message); render(); }
        });

        addBtn.addEventListener('click', () => openInboundModal(stream));

        const scroll = document.createElement('div');
        scroll.className = 'cd-table-scroll';
        const table = document.createElement('table');
        table.className = 'cd-table dv-table';
        table.innerHTML =
            '<colgroup>' + COLS.map((c) => '<col style="width:' + c.width + '">').join('') + '</colgroup>' +
            '<thead><tr>' + COLS.map((c) => '<th' + (c.nowrap ? ' class="dv-nowrap"' : '') + '>' +
                c.label + '</th>').join('') + '</tr></thead>';
        const tbody = document.createElement('tbody');
        table.appendChild(tbody);
        scroll.appendChild(table);
        panel.appendChild(scroll);

        if (!recs) {
            summary.textContent = '加载中……';
            return panel;
        }

        /* 规格汇总：型号 → 入库总件数（同批多件按 qty 累加），自然排序 */
        const totals = new Map();
        recs.forEach((r) => {
            const key = r.spec_model || '（未填写型号）';
            totals.set(key, (totals.get(key) || 0) + recordQty(r));
        });
        const parts = [...totals.entries()]
            .sort((a, b) => naturalCompare(a[0], b[0], '（未填写型号）'))
            .map(([model, n]) => model + ' ' + n + '件');
        summary.textContent = parts.join(' · ') || '暂无入库';

        tbody.innerHTML = '';
        recs.forEach((r) => buildRecordView(stream, r).forEach((tr) => tbody.appendChild(tr)));
        if (!recs.length) {
            const tr = document.createElement('tr');
            tr.className = 'cd-row';
            tr.innerHTML = '<td colspan="' + COLS.length + '" class="cd-cell dv-empty-row">' +
                '暂无入库记录，点击「新增入库」入库</td>';
            tbody.appendChild(tr);
        }
        clearBtn.hidden = recs.length === 0;
        return panel;
    }

    /* 一行入库记录 = 左侧入库块（跨全部使用行）+ 出库列 + 右侧使用块；
       每次出库在行内追加一条使用行，入库块用 rowSpan 贯穿 */
    function buildRecordView(stream, rec) {
        const lines = rec.outbounds || [];
        const rowSpan = Math.max(lines.length, 1);
        const trs = [];

        const first = document.createElement('tr');
        first.className = 'cd-row';
        INBOUND_COLS.forEach((col) => {
            const td = document.createElement('td');
            td.rowSpan = rowSpan;
            td.className = 'cd-cell' + (col.nowrap ? ' dv-nowrap' : '');
            if (col.key === 'qty') {
                td.textContent = remainingOf(rec);
            } else if (col.dot) {
                const v = rec[col.key];
                if (v) {
                    td.textContent = v;
                    const stt = devStatus(v);
                    if (stt) {
                        const dot = document.createElement('span');
                        dot.className = 'gcp-dot ' + stt.cls;
                        dot.dataset.tip = stt.tip;
                        if (stt.cls === 'gcp-dot--exp') dot.dataset.tipTone = 'danger';
                        else if (stt.cls === 'gcp-dot--warn') dot.dataset.tipTone = 'warn';
                        td.appendChild(dot);
                    }
                } else td.innerHTML = '<span class="cd-empty">—</span>';
            } else if (rec[col.key]) {
                td.textContent = rec[col.key];
            } else {
                td.innerHTML = '<span class="cd-empty">—</span>';
            }
            first.appendChild(td);
        });

        /* 出库列：跨全部事件行垂直居中，剩余 0 件不显示按钮 */
        const opTd = document.createElement('td');
        opTd.className = 'cd-cell dv-nowrap dv-out-cell';
        opTd.rowSpan = rowSpan;
        if (remainingOf(rec) > 0) {
            const outBtn = document.createElement('button');
            outBtn.type = 'button';
            outBtn.className = 'dv-out-link';
            outBtn.textContent = '出库';
            outBtn.setAttribute('aria-label', '出库：' +
                (rec.spec_model || rec.serial_no || ('记录 ' + rec.id)));
            outBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                openOutboundModal(stream, rec);
            });
            opTd.appendChild(outBtn);
        }
        first.appendChild(opTd);
        trs.push(first);

        (lines.length ? lines : [null]).forEach((ob, i) => {
            const tr = i === 0 ? first : document.createElement('tr');
            if (i > 0) {
                tr.className = 'cd-row';
                trs.push(tr);
            }
            if (ob) tr.dataset.outbound = ob.id;
            USE_COLS.forEach((col) => {
                const td = document.createElement('td');
                td.className = 'cd-cell' + (col.nowrap ? ' dv-nowrap' : '');
                let v = '';
                let chipOnly = false;
                if (ob) {
                    const isUse = ob.kind !== 'recover';
                    if (col.key === 'kind') {
                        const chip = document.createElement('span');
                        chip.className = 'dv-kind-chip dv-kind-chip--' + (isUse ? 'use' : 'recover');
                        chip.textContent = isUse ? '使用' : '回收';
                        td.appendChild(chip);
                        chipOnly = true;
                    } else {
                        if (col.key === 'use_date') v = ob.use_date;
                        else if (col.key === 'use_qty') v = ob.qty;
                        else if (col.key === 'subject') v = isUse ? ob.subject_label : ob.doc_no;
                        else if (col.key === 'empty_pack') v = isUse ? ob.empty_pack : ob.reason;
                        else if (col.key === 'use_note') v = ob.note;
                    }
                    /* 事件行整行可点：编辑该次出库（原因/数量/字段可改，删除进回收站） */
                    td.addEventListener('click', (e) => {
                        e.stopPropagation();
                        openOutboundModal(stream, rec, ob);
                    });
                }
                if (!chipOnly) {
                    if (v) td.textContent = v;
                    else td.innerHTML = '<span class="cd-empty">—</span>';
                }
                tr.appendChild(td);
            });
        });

        trs.forEach((tr) => CraTable.bindEditRow(tr, () => openInboundModal(stream, rec),
            '编辑器械记录：' + (rec.spec_model || rec.serial_no || rec.id)));
        return trs;
    }

    /* ---------------- 库存浏览（只读） ---------------- */
    function buildInventoryPanel() {
        const panel = document.createElement('div');
        panel.className = 'dv-panel';
        if (!inventoryData) {
            panel.innerHTML = '<div class="cd-count">库存统计加载中……</div>';
            return panel;
        }
        if (!inventoryData.length) {
            panel.innerHTML = '<div class="empty-state"><div class="empty-title">暂无流水</div></div>';
            return panel;
        }
        const wrap = document.createElement('div');
        wrap.className = 'dvi-wrap';
        inventoryData.forEach((s) => {
            const group = document.createElement('div');
            group.className = 'dvi-group';
            const title = document.createElement('div');
            title.className = 'dvi-group-title';
            group.appendChild(title);

            /* 按 流水 + 型号 汇总：剩余库存/已使用/空包装/空包装待退/空包装已退；
               空包装 = 使用出库时选择「空包装=有」的件数，空包装待退 = 尚未关联回收记录，
               空包装已退 = 已关联回收记录；
               同时按概览页同口径统计本流水剩余件效期：exp60/exp30 均含已超期（层层包含），
               expired 单列，空有效期不计 */
            const models = new Map();
            let unused = 0, exp60 = 0, exp30 = 0, expired = 0;
            const today0 = new Date(); today0.setHours(0, 0, 0, 0);
            const d60ms = today0.getTime() + 60 * 86400000;
            const d30ms = today0.getTime() + 30 * 86400000;
            (s.records || []).forEach((r) => {
                const key = r.spec_model || '（未填写型号）';
                if (!models.has(key)) {
                    models.set(key, { model: key, stock: 0, used: 0, packTotal: 0, waitRet: 0, sentRet: 0 });
                }
                const m = models.get(key);
                const remaining = remainingOf(r);
                m.stock += remaining;
                m.used += Number(r.used_qty) || 0;
                unused += remaining;
                (r.outbounds || []).forEach((ob) => {
                    if (ob.kind === 'recover' || ob.empty_pack !== '有') return;
                    m.packTotal += ob.qty;
                    if (ob.pack_return_id == null) m.waitRet += ob.qty;
                    else m.sentRet += ob.qty;
                });
                if (remaining > 0 && r.expiry_date) {
                    const d = new Date(r.expiry_date + 'T00:00:00');
                    if (!isNaN(d)) {
                        const ms = d.getTime();
                        if (ms < d60ms) exp60 += remaining;
                        if (ms < d30ms) exp30 += remaining;
                        if (d < today0) expired += remaining;
                    }
                }
            });
            /* 自然排序：数字段按数值（型号2 < 型号10）、文字段拼音/不区分大小写，未填写型号最后；
               与概览页库存卡片同一规则（common.js naturalCompare） */
            const rows = [...models.values()].sort((a, b) => naturalCompare(a.model, b.model, '（未填写型号）'));
            /* 组别标题：组名 + 该组未使用库存（全角空格分隔） */
            title.textContent = s.name + '　' + unused;

            const scroll = document.createElement('div');
            scroll.className = 'cd-table-scroll dvi-scroll';
            const table = document.createElement('table');
            table.className = 'cd-table dvi-table';
            /* 半页宽并排表：型号列固定 5.6rem（常规型号一行显示，更长的自动换行）；
               5 个数量/状态列按表头实际字数紧凑固定（th 0.74rem + 6px 内边距），表头完整不截断 */
            table.innerHTML =
                '<colgroup><col style="width:5.6rem"><col style="width:4rem"><col style="width:3.4rem">' +
                '<col style="width:3.4rem"><col style="width:4.8rem"><col style="width:4.8rem"></colgroup>' +
                '<thead><tr><th>型号</th><th>剩余库存</th><th>已使用</th><th>空包装</th>' +
                '<th>空包装待退</th><th>空包装已退</th></tr></thead>';
            const tbody = document.createElement('tbody');
            if (!rows.length) {
                const tr = document.createElement('tr');
                tr.className = 'cd-row';
                tr.innerHTML = '<td colspan="6" class="cd-cell dv-empty-row">暂无流水记录</td>';
                tbody.appendChild(tr);
            } else {
                rows.forEach((m) => {
                    const tr = document.createElement('tr');
                    tr.className = 'cd-row';
                    [m.model, m.stock, m.used, m.packTotal, m.waitRet, m.sentRet].forEach((v, i) => {
                        const td = document.createElement('td');
                        td.className = 'cd-cell' + (i === 0 ? ' dvi-model' : ' dvi-num');
                        td.textContent = v;
                        tr.appendChild(td);
                    });
                    tbody.appendChild(tr);
                });
            }
            table.appendChild(tbody);
            scroll.appendChild(table);
            group.appendChild(scroll);

            /* 表底效期统计：本流水全部未使用件的 60天内到期 / 30天内到期（均含已超期，层层包含）/ 已超期，
               与概览页库存卡片同口径同款圆点；有未使用件的流水才显示该行 */
            if (unused > 0) {
                const exp = document.createElement('div');
                exp.className = 'dvi-exp';
                exp.innerHTML =
                    '<span class="inv-exp-item' + (exp60 ? ' is-warn' : '') + '"><i></i>60天内到期 <b>' + exp60 + '</b></span>' +
                    '<span class="inv-exp-item' + (exp30 ? ' is-warn30' : '') + '"><i></i>30天内到期 <b>' + exp30 + '</b></span>' +
                    '<span class="inv-exp-item' + (expired ? ' is-danger' : '') + '"><i></i>已超期 <b>' + expired + '</b></span>';
                group.appendChild(exp);
            }
            wrap.appendChild(group);
        });
        panel.appendChild(wrap);
        return panel;
    }

    /* ---------------- 空包装记录（待回收 / 回收记录） ---------------- */
    const PACK_COLS = [
        { key: 'date', label: '日期', width: '6rem', nowrap: true },
        { key: 'spec_model', label: '器械型号', width: '9rem' },
        { key: 'qty', label: '数量', width: '3rem', nowrap: true },
        { key: 'subject', label: '受试者', width: '9rem' },
        { key: 'note', label: '备注', width: '12rem' },
        { key: 'ops', label: '操作', width: '4rem', nowrap: true },
    ];

    function packItemHtml(e) {
        return '<div class="dr-retitem">' +
            '<span class="dr-k">流水</span><span class="dr-v">' + esc(e.stream) + '</span>' +
            '<span class="dr-k">日期</span><span class="dr-v">' + esc(e.date) + '</span>' +
            '<span class="dr-v"><b>' + esc(e.spec_model || '（未填写型号）') + '</b></span>' +
            '<span class="dr-v"><b>' + e.qty + ' 件</b></span>' +
            (e.subject ? '<span class="dr-v">' + esc(e.subject) + '</span>' : '') +
            (e.note ? '<span class="dr-muted dr-ell" data-tip="' + esc(e.note) + '" data-tip-overflow>' + esc(e.note) + '</span>' : '') +
            '</div>';
    }

    /* 勾选变化只更新按钮态，整页重渲染会丢滚动位置 */
    function syncPackSel() {
        const cks = [...panelsEl.querySelectorAll('.dv-pk-ck')];
        const n = cks.filter((c) => c.checked).length;
        const btn = panelsEl.querySelector('#dv-pk-retsel');
        if (btn) {
            btn.disabled = !n;
            btn.textContent = '回收所选' + (n ? '（' + n + '）' : '');
        }
        const all = panelsEl.querySelector('#dv-pk-all');
        if (all) all.checked = !!cks.length && n === cks.length;
    }

    /* 回收 / 撤销回收后：流水缓存里的事件带着旧的回收关联，全部作废重拉 */
    async function reloadAfterPackChange() {
        recordsCache = {};
        try { await loadInventory(); } catch (e) { alert(e.message); }
        render();
    }

    /* 一次回收一条记录，可跨流水 / 型号；退回申办者填物流单号，中心销毁可留空 */
    function openPackReturnModal(ids) {
        const rows = packPending().filter((e) => ids.indexOf(e.id) >= 0)
            .sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.id - b.id);
        if (!rows.length) return;
        const models = [...new Set(rows.map((e) => e.spec_model || '（未填写型号）'))];
        const total = rows.reduce((n, e) => n + e.qty, 0);
        openModal('回收空包装 · ' + (models.length > 1 ? models.length + ' 种型号' : models[0]), (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal', 'ui-record-modal--wide');
            body.innerHTML =
                '<div class="dr-ro">本次回收 <b>' + total + ' 件</b>（' + rows.length + ' 条登记' +
                (models.length > 1 ? ' · ' + models.length + ' 种型号' : '') + '）</div>' +
                '<div class="dr-retlist">' + rows.map(packItemHtml).join('') + '</div>' +
                '<div class="ui-form ui-form--2" style="margin-top:10px">' +
                CraForm.field('回收日期', CraForm.date('ret_date', todayStr())) +
                CraForm.field('单号', CraForm.text('track_no', '', '退回申办者填物流单号；中心销毁可留空')) +
                CraForm.field('备注', CraForm.textarea('note', '',
                    '如 交机构按医疗废弃物销毁 / 顺丰退回申办者', 1), 'full') +
                '</div>';
            CraForm.autoGrow(body);
            return async () => {
                const retDate = CraForm.value(body, 'ret_date');
                if (!retDate) { ctx.setMsg('请填写回收日期', 'error'); return; }
                ctx.disableSave(true);
                try {
                    await api('POST', '/api/centers/' + CENTER_ID + '/device-pack-returns', {
                        ids: rows.map((e) => e.id), ret_date: retDate,
                        track_no: CraForm.value(body, 'track_no'),
                        note: CraForm.value(body, 'note'),
                    });
                    ctx.close();
                    packSel = {};
                    await reloadAfterPackChange();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    function buildEmptyPackPanel() {
        const panel = document.createElement('div');
        panel.className = 'dv-panel';
        if (!inventoryData) {
            panel.innerHTML = '<div class="cd-count">空包装记录加载中……</div>';
            return panel;
        }
        const all = packEntries();
        const pending = all.filter((e) => e.return_id == null)
            .sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.id - b.id);
        const returns = packReturns.slice();
        const checkedNow = pending.filter((e) => packSel[e.id]).length;

        const toolbar = document.createElement('div');
        toolbar.className = 'cd-toolbar';
        const summary = document.createElement('span');
        summary.className = 'cd-count';
        summary.innerHTML = '待回收 <b>' + pending.length + '</b> 条 · 已回收 <b>' + returns.length + '</b> 次';
        const barActions = document.createElement('div');
        barActions.className = 'bar-actions';
        const retSel = document.createElement('button');
        retSel.type = 'button';
        retSel.id = 'dv-pk-retsel';
        retSel.className = 'btn btn-ghost btn-sm';
        retSel.disabled = !checkedNow;
        retSel.textContent = '回收所选' + (checkedNow ? '（' + checkedNow + '）' : '');
        retSel.addEventListener('click', () => {
            const ids = [...panel.querySelectorAll('.dv-pk-ck')]
                .filter((c) => c.checked).map((c) => Number(c.dataset.ovk));
            if (ids.length) openPackReturnModal(ids);
        });
        barActions.appendChild(retSel);
        toolbar.append(summary, barActions);
        panel.appendChild(toolbar);

        const scroll = document.createElement('div');
        scroll.className = 'cd-table-scroll';
        const table = document.createElement('table');
        table.className = 'cd-table dv-table dv-pack-table';
        table.innerHTML =
            '<colgroup><col style="width:2.6rem">' +
            PACK_COLS.map((c) => '<col style="width:' + c.width + '">').join('') + '</colgroup>' +
            '<thead><tr><th class="dv-nowrap"><input type="checkbox" id="dv-pk-all" aria-label="全选待回收空包装"></th>' +
            PACK_COLS.map((c) => '<th' + (c.nowrap ? ' class="dv-nowrap"' : '') + '>' + c.label + '</th>').join('') +
            '</tr></thead>';
        const tbody = document.createElement('tbody');
        table.appendChild(tbody);
        scroll.appendChild(table);
        panel.appendChild(scroll);

        if (!pending.length) {
            tbody.innerHTML = '<tr class="dv-pack-row"><td colspan="' + (PACK_COLS.length + 1) +
                '" class="cd-cell dv-empty-row">暂无待回收的空包装（受试者使用出库时选择「空包装=有」后自动出现在这里）</td></tr>';
        } else {
            pending.forEach((e) => {
                const tr = document.createElement('tr');
                tr.className = 'dv-pack-row';
                const ckTd = document.createElement('td');
                ckTd.className = 'cd-cell dv-nowrap';
                const ck = document.createElement('input');
                ck.type = 'checkbox';
                ck.className = 'dv-pk-ck';
                ck.dataset.ovk = e.id;
                ck.checked = !!packSel[e.id];
                ck.setAttribute('aria-label', '选择空包装：' + (e.spec_model || '') + ' ' + e.date);
                ck.addEventListener('change', syncPackSel);
                ckTd.appendChild(ck);
                tr.appendChild(ckTd);
                PACK_COLS.forEach((col) => {
                    const td = document.createElement('td');
                    td.className = 'cd-cell' + (col.nowrap ? ' dv-nowrap' : '');
                    if (col.key === 'ops') {
                        const back = document.createElement('a');
                        back.className = 'dr-link dr-link--primary';
                        back.dataset.dvpkret = e.id;
                        back.textContent = '回收';
                        back.addEventListener('click', () => openPackReturnModal([e.id]));
                        td.appendChild(back);
                    } else if (e[col.key] || col.key === 'qty') {
                        td.textContent = e[col.key];
                    } else {
                        td.innerHTML = '<span class="cd-empty">—</span>';
                    }
                    tr.appendChild(td);
                });
                tbody.appendChild(tr);
            });
        }

        const allCk = table.querySelector('#dv-pk-all');
        allCk.disabled = !pending.length;
        allCk.checked = !!pending.length && checkedNow === pending.length;
        allCk.addEventListener('change', () => {
            tbody.querySelectorAll('.dv-pk-ck').forEach((c) => { c.checked = allCk.checked; });
            syncPackSel();
        });

        if (returns.length) {
            const box = document.createElement('div');
            box.className = 'dr-pkrets';
            const boxTitle = document.createElement('div');
            boxTitle.className = 'dr-pkrets-title';
            boxTitle.textContent = '回收记录（点行展开看本次回收的空包装）';
            box.appendChild(boxTitle);
            returns.forEach((r) => {
                const items = all.filter((e) => e.return_id === r.id)
                    .sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.id - b.id);
                const models = [...new Set(items.map((e) => e.spec_model || '（未填写型号）'))];
                const streams = [...new Set(items.map((e) => e.stream))];
                const totalQty = items.reduce((n, e) => n + e.qty, 0);
                const op = !!packOpen[r.id];
                const grp = document.createElement('div');
                grp.className = 'dr-pkgrp';
                grp.dataset.packReturn = r.id;
                const head = document.createElement('div');
                head.className = 'dr-pkgrp-head';
                head.innerHTML =
                    '<span class="dr-pkcaret">' + (op ? '▾' : '▸') + '</span>' +
                    '<span class="dr-k">回收</span><span class="dr-v">' + esc(r.ret_date) + '</span>' +
                    (models.length
                        ? '<span class="dr-v"><b>' + esc(models.join(' · ')) + '</b>' +
                            (models.length > 1 ? ' <span class="dr-muted">' + models.length + ' 种型号</span>' : '') +
                            (streams.length > 1 ? ' <span class="dr-muted">' + streams.length + ' 个流水</span>' : '') +
                            '</span>'
                        : '<span class="dr-muted">该回收记录下的空包装登记已删除</span>') +
                    '<span class="dr-v"><b>' + totalQty + ' 件</b></span>' +
                    '<span class="dr-muted">' + items.length + ' 条</span>' +
                    (r.track_no ? '<span class="dr-k">单号</span><span class="dr-v">' + esc(r.track_no) + '</span>'
                        : '<span class="dr-muted">未填单号</span>') +
                    (r.note ? '<span class="dr-muted dr-ell" data-tip="' + esc(r.note) + '" data-tip-overflow>' + esc(r.note) + '</span>' : '') +
                    '<span class="flex-space"></span>';
                const revoke = document.createElement('a');
                revoke.className = 'dr-link dr-link--danger';
                revoke.dataset.dvpkrevoke = r.id;
                revoke.textContent = '撤销回收';
                head.appendChild(revoke);
                armButton(revoke, async () => {
                    try {
                        await api('DELETE', '/api/device-pack-returns/' + r.id);
                    } catch (err) { alert(err.message); return; }
                    delete packOpen[r.id];
                    await reloadAfterPackChange();
                }, '再点撤销');

                const bodyEl = document.createElement('div');
                bodyEl.className = 'dr-pkgrp-body';
                bodyEl.hidden = !op;
                bodyEl.innerHTML = items.length
                    ? '<div class="dr-retlist">' + items.map(packItemHtml).join('') + '</div>'
                    : '<div class="dr-muted">该回收记录下的空包装登记已删除</div>';
                const caret = head.querySelector('.dr-pkcaret');
                head.addEventListener('click', (ev) => {
                    if (ev.target.closest('[data-dvpkrevoke]')) return;
                    packOpen[r.id] = !packOpen[r.id];
                    bodyEl.hidden = !packOpen[r.id];
                    caret.textContent = packOpen[r.id] ? '▾' : '▸';
                });
                grp.append(head, bodyEl);
                box.appendChild(grp);
            });
            panel.appendChild(box);
        }
        return panel;
    }

    function focusDeepLink() {
        if (!deepLink) return;
        const link = deepLink;
        deepLink = null;
        const el = link.packReturn != null
            ? panelsEl.querySelector('[data-pack-return="' + link.packReturn + '"]')
            : panelsEl.querySelector('[data-outbound="' + link.outbound + '"]');
        if (!el) return;
        el.classList.add(link.packReturn != null ? 'dr-pkgrp--flash' : 'dr-row--flash');
        el.scrollIntoView({ block: 'center' });
    }

    function render() {
        renderTabs();
        panelsEl.innerHTML = '';
        if (activeKey === 'inventory') panelsEl.appendChild(buildInventoryPanel());
        else if (activeKey === 'empty-pack') panelsEl.appendChild(buildEmptyPackPanel());
        else panelsEl.appendChild(buildStreamPanel(activeKey));
    }

    /* ---------------- 初始化 ---------------- */
    (async function init() {
        try {
            const params = new URLSearchParams(location.search);
            const streamId = Number(params.get('stream'));
            const outboundId = Number(params.get('outbound'));
            const packReturnId = Number(params.get('pack_return'));
            if (params.get('tab') === 'empty-pack' && packReturnId) {
                activeKey = 'empty-pack';
                packOpen[packReturnId] = true;
                deepLink = { packReturn: packReturnId };
            } else if (streamId && outboundId) {
                activeKey = streamId;
                deepLink = { outbound: outboundId };
            }
            await Promise.all([loadStreams(), loadSubjects(), loadInventorySafe()]);
            await ensureActiveData();
            render();
            focusDeepLink();
        } catch (err) {
            panelsEl.innerHTML = '<div class="empty-state"><div class="empty-title">' +
                esc(err.message) + '</div></div>';
        }
    })();
})();
