/* 药物管理 · 中心内部页
   - 药品流水 TAB：双击重命名（写 alias）、＋ 新增、悬停 ✕ 居中确认删除
   - 每个药品流水 = 批次卡树：
       批次 → 发药 → 返还处置（胶囊：退/毁/补，点击弹明细）；
       「入库-拆零散片」并入本批次散片池，「入库-完整包装」按登记时的整盒数补回批次可用量
       批次卡头 / 散片池行 → 出库胶囊（退/毁），点击弹明细（编辑 / 删除）
   - 库存浏览：只读汇总（剩余 = 库存 − 出库 + 返还入库，含使用中）
   说明：后端只存原始事实，本页所有「剩余 / 守恒」均为派生值，口径与后端一致。 */
(function () {
    const page = document.querySelector('.dr-detail-page');
    if (!page) return;
    const CENTER_ID = Number(page.dataset.center);
    const PROJECT_ID = Number(page.dataset.project);
    const tabsEl = document.getElementById('dr-tabs');
    const panelsEl = document.getElementById('dr-panels');

    const LEAD_DAYS = 60;            // 效期预警提前天数（与器械模块口径一致）
    const WIN_PRESET = ['筛选期', 'V1', 'V2', 'V3', 'V4', '计划外'];
    const TRASH_ICON = '<svg viewBox="0 0 24 24">' +
        '<path d="M4.5 7h15"/>' +
        '<path d="M9 7V5.2a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1V7"/>' +
        '<path d="M6.5 7l.9 12.3a1 1 0 0 0 1 .9h7.2a1 1 0 0 0 1-.9L17.5 7"/></svg>';

    let drugs = [];                  // 本中心药品流水（按显示名排序）
    let stockMap = {};               // drugId -> { drug, lots, loose, movements }
    let subjects = [];               // 本中心已入组受试者
    let winNames = [];               // 项目访视窗期名（可手输）
    let activeKey = null;            // drugId / 'inventory' / 'packs'
    let packs = [];                  // 空包装条目（独立留痕，不参与药品数量守恒）
    let packRets = [];               // 空包装回收记录（一次回收 = 一条，核销多条条目）
    let packFilter = '';             // '' = 全部药品，否则 drugId
    let packSel = {};                // 待回收列表多选状态
    let packOpen = {};               // 回收记录折叠状态
    let packsLoaded = false;         // 空包装条目是否已拉取（药品 TAB 上「空包 n」标记要用它）
    let packFocus = null;            // 从发药行跳转过来时需要定位高亮的空包装条目 id
    let deepLink = null;             // 工作日志定位：药品 / 发药 / 处置 / 空包装回收

    /* ---------------- 小工具 ---------------- */
    function q(sel, root) { return (root || document).querySelector(sel); }
    function qa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
    function pad2(n) { return String(n).padStart(2, '0'); }
    function today() {
        const d = new Date();
        return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    }
    function daysUntil(iso) {
        if (!iso) return null;
        const d = new Date(iso + 'T00:00:00');
        if (isNaN(d)) return null;
        const t = new Date(); t.setHours(0, 0, 0, 0);
        return Math.round((d - t) / 86400000);
    }
    function displayName(d) { const a = (d.alias || '').trim(); return a || defaultName(d); }
    function defaultName(d) { return (d.name + ' ' + (d.spec || '')).trim(); }
    function perOf(srcType, d) { return (srcType === 'lot' && d.conv) ? (Number(d.per_pack) || 0) : 1; }
    function minUnit(d) { return d.conv ? (d.content_unit || '片') : d.pack_unit; }
    function nodeUnit(srcType, d) { return srcType === 'loose' ? (d.content_unit || '片') : d.pack_unit; }
    function unitDesc(d) {
        const per = d.conv ? (Number(d.per_pack) || 0) : 0;
        return d.pack_unit + (per > 0 ? ('（每' + d.pack_unit + ' ' + per + ' ' + (d.content_unit || '') + '）') : '（不拆零）');
    }
    function unitShort(d) {
        const per = d.conv ? (Number(d.per_pack) || 0) : 0;
        return d.pack_unit + (per > 0 ? (' · 每' + d.pack_unit + per + (d.content_unit || '')) : ' · 不拆零');
    }
    function qtyText(d, qty) {
        const per = d.conv ? (Number(d.per_pack) || 0) : 0;
        /* 数字与单位用不换行空格粘连，窄列折行时单位不落单 */
        const base = qty + '\u00a0' + d.pack_unit;
        return per > 0 ? base + ' <span class="dr-muted">（' + (qty * per) + '\u00a0' + (d.content_unit || '') + '）</span>' : base;
    }
    function qtyPlain(d, qty) { return qtyText(d, qty).replace(/<[^>]+>/g, '').trim(); }
    function expCell(iso) {
        if (!iso) return '<span class="dr-muted">—</span>';
        const dd = daysUntil(iso);
        if (dd == null) return '<span class="mono">' + esc(iso) + '</span>';
        if (dd < 0) return '<span class="dr-exp--over">' + esc(iso) + '</span>' +
            '<span class="dr-muted dr-exp--over"> 过期' + (-dd) + '天</span>';
        if (dd <= LEAD_DAYS) return '<span class="dr-exp--soon">' + esc(iso) + '</span>' +
            '<span class="dr-muted dr-exp--soon"> 剩' + dd + '天</span>';
        return '<span class="mono">' + esc(iso) + '</span>';
    }
    function subjLabel(s) {
        let t = s.random_no || '';
        if (s.name) t += (t ? ' · ' : '') + s.name;
        if (s.group_name) t += '（' + s.group_name + '）';
        return t || ('受试者#' + s.id);
    }
    function subjById(sid) { return subjects.find((s) => String(s.id) === String(sid)) || null; }
    /* 跨中心/已删除的受试者：历史记录仍要能显示，用后端带出的标签兜底 */
    function subjTextOf(m) {
        const s = subjById(m.subject_id);
        if (s) return subjLabel(s);
        return m.subject_label || ('受试者#' + m.subject_id);
    }
    /* 药品计量单位组是否已锁定（仅有出库记录后不可改，避免历史数量口径错乱） */
    function unitLocked(d) {
        const st = stockMap[d.id];
        if (!st) return false;
        /* 仅「有出库流水」才锁计量单位组：入库批次只存盒数，片数是派生值，改单位属纠错；
           一旦有出库（发药/处置/退回/销毁），已发出的记录口径会被追溯改写，故锁定 */
        return (st.movements || []).length > 0;
    }

    /* ---------------- 派生量（按药品上下文现算） ---------------- */
    function nodesOf(st, srcType) { return srcType === 'loose' ? (st.loose || []) : (st.lots || []); }
    function nodeOf(st, srcType, id) {
        return nodesOf(st, srcType).find((x) => String(x.id) === String(id)) || null;
    }
    function movsOf(st, srcType, id) {
        return (st.movements || []).filter((m) => m.src_type === srcType && String(m.src_id) === String(id));
    }
    /* 剩余 / 返还补回 / 发药待处置均由后端派生（remain / back_packs / ret_pending），前端只读取 */
    function nodeBackPacks(st, lid) {
        const l = nodeOf(st, 'lot', lid);
        const b = (l && l.back_packs) || {};
        return { n: Number(b.n) || 0, cnt: Number(b.cnt) || 0, last: b.last || '' };
    }
    function sumBackPacks(list) {
        return list.reduce((a, l) => {
            const b = l.back_packs || {};
            const last = b.last || '';
            return { n: a.n + (Number(b.n) || 0), cnt: a.cnt + (Number(b.cnt) || 0),
                     last: a.last > last ? a.last : last };
        }, { n: 0, cnt: 0, last: '' });
    }
    function backPackTag(b, unit) {
        if (!b.n) return '';
        return '<span class="dr-tag dr-tag--back" data-tip="' +
            esc(b.cnt + ' 笔「入库-完整包装」· 最近 ' + (b.last || '—') + ' · 这部分不在申办方寄送数量内') +
            '">含返还 ' + b.n + '\u00a0' + esc(unit) + '</span>';
    }
    function lotRemain(st, l) { return Number(l.remain) || 0; }
    function looseRemain(st, lo) { return Number(lo.remain) || 0; }
    function nodeRemain(st, srcType, id) {
        const n = nodeOf(st, srcType, id);
        return n ? (Number(n.remain) || 0) : null;
    }
    function dispPending(m) { return Number(m.ret_pending) || 0; }
    function byDate(a, b) { return String(a.mov_date || '').localeCompare(String(b.mov_date || '')); }
    /* 发药勾选「记录空包装」生成的留痕行（drug_packs.src_mov_id 指回该发药） */
    function packOfMov(mid) { return packs.find((p) => String(p.src_mov_id) === String(mid)) || null; }
    function packTag(p) {
        if (!p) return '';
        return '<a class="dr-tag dr-tag--pack" data-pkgo="' + p.id + '" data-tip="' +
            esc('带回 ' + (p.recv_date || '—') + (p.return_id ? ' · 已回收' : ' · 待回收') + ' · 点击跳转定位') +
            '">空包 ' + (Number(p.qty) || 0) + '</a>';
    }
    /* 「自动」小标：标出由发药勾选生成的留痕行，便于后期核对哪些不是手动登记的 */
    function packAutoTag(p) {
        if (!p.src_mov_id) return '';
        return '<span class="dr-tag dr-tag--auto" data-tip="由发药记录勾选「记录空包装」生成（带回日期=返还日期），可照常编辑 / 删除">自动</span>';
    }

    /* ---------------- 数据加载 ---------------- */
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
    async function loadWinNames() {
        try {
            const data = await api('GET', '/api/projects/' + PROJECT_ID + '/rulesets');
            const seen = {};
            winNames = [];
            (data.rulesets || []).forEach((rs) => {
                (rs.rules || []).forEach((r) => {
                    if (r.name && !seen[r.name]) { seen[r.name] = true; winNames.push(r.name); }
                });
            });
        } catch (e) { winNames = []; }
    }
    async function loadDrugs() {
        const data = await api('GET', '/api/centers/' + CENTER_ID + '/drugs');
        drugs = (data.drugs || []).slice().sort((a, b) => displayName(a).localeCompare(displayName(b), 'zh-Hans-CN'));
    }
    async function loadStock(did) {
        const data = await api('GET', '/api/drugs/' + did + '/stock');
        stockMap[did] = { drug: data.drug, lots: data.lots || [], loose: data.loose || [], movements: data.movements || [] };
        return stockMap[did];
    }
    async function ensureActiveData() {
        /* activeKey 初始为 null：首次进入先落到第一个药品（无药品则回退库存浏览），
           否则 render() 会先渲染出「正在加载……」，且永不触发 loadStock */
        if (activeKey == null) activeKey = drugs.length ? drugs[0].id : 'inventory';
        if (activeKey === 'inventory') {
            await Promise.all(drugs.map((d) => loadStock(d.id)));
            /* 库存浏览的「空包装待回收」要读空包装表 */
            if (!packsLoaded) await loadPacks();
        } else if (activeKey === 'packs') {
            await loadPacks();
        } else {
            if (!stockMap[activeKey]) await loadStock(activeKey);
            /* 发药行上的「空包 n」标记要读空包装表：药品 TAB 也需拉一次 */
            if (!packsLoaded) await loadPacks();
        }
    }
    async function refresh(did) {
        try {
            if (did != null) await loadStock(did);
            else await loadDrugs();
            /* 发药保存会增 / 删勾选生成的空包装留痕行，两边一起刷新才不会显示过期标记 */
            await loadPacks();
        } catch (err) { alert(err.message); }
        render();
    }

    /* ---------------- 渲染 ---------------- */
    function render() {
        if (activeKey !== 'inventory' && activeKey !== 'packs' && !drugs.some((d) => d.id === activeKey)) {
            activeKey = drugs.length ? drugs[0].id : 'inventory';
        }
        tabsEl.innerHTML = tabsBar();
        panelsEl.innerHTML = activeKey === 'inventory' ? inventoryView()
            : (activeKey === 'packs' ? packsView() : drugPanel());
        bind();
        flashPack();
    }
    function tabsBar() {
        let h = '<div class="dr-tabs-inner">';
        drugs.forEach((d) => {
            h += '<div class="cd-tab dr-tab' + (activeKey === d.id ? ' active' : '') +
                '" data-did="' + d.id + '">' +
                '<span class="dr-tab-text">' +
                '<span class="dr-tab-name" title="双击编辑药品">' + esc(displayName(d)) + '</span>' +
                '<span class="dr-tab-unit">' + esc(unitShort(d)) + '</span>' +
                '</span>' +
                '<span class="dr-tab-x" title="删除流水">✕</span>' +
                '</div>';
        });
        h += '<div class="cd-tab dr-tab dr-tab--add" id="dr-tab-add" title="新增药品流水">＋</div>';
        h += '<div class="cd-tab dr-tab dr-tab--inv' + (activeKey === 'inventory' ? ' active' : '') + '" id="dr-tab-inv">' +
            '<span class="dr-tab-text"><span class="dr-tab-name">库存浏览</span>' +
            '<span class="dr-tab-unit">全部 ' + drugs.length + ' 种</span></span></div>';
        h += '<div class="cd-tab dr-tab dr-tab--pack' + (activeKey === 'packs' ? ' active' : '') +
            '" id="dr-tab-pack" title="受试者带回的空盒 / 空板回收留痕">' +
            '<span class="dr-tab-text"><span class="dr-tab-name">空包装</span>' +
            '<span class="dr-tab-unit">待回收 ' + packs.filter((p) => p.return_id == null).length + '</span></span></div>';
        h += '</div>';
        return h;
    }
    function drugPanel() {
        const d = drugs.find((x) => x.id === activeKey);
        const st = d ? stockMap[d.id] : null;
        if (!d) {
            return '<div class="dr-empty">还没有药品流水。点上方「＋」新增第一种药（名称 · 规格 · 计量单位）。</div>';
        }
        if (!st) return '<div class="dr-empty">正在加载……</div>';

        const box = (st.lots || []).slice().sort((a, b) => String(a.recv_date || '').localeCompare(String(b.recv_date || '')));
        const inQty = box.filter((l) => l.status === '已入库').reduce((a, l) => a + lotRemain(st, l), 0);
        const ls = st.loose || [];
        const looseTotal = ls.reduce((a, lo) => a + looseRemain(st, lo), 0);
        const inUse = (st.movements || []).filter((m) => m.kind === 'dispense' && m.status === '使用中').length;
        const pendDisposal = (st.movements || []).filter((m) => m.kind === 'dispense' && m.status === '已返还' && dispPending(m) > 0).length;

        let meta = (d.conv ? '整盒剩余 ' : '剩余 ') + '<b>' + (inQty ? qtyPlain(d, inQty) : ('0 ' + d.pack_unit)) + '</b>';
        meta += backPackTag(sumBackPacks(box.filter((l) => l.status === '已入库')), d.pack_unit);
        if (d.conv) meta += ' · 散片库存 <b>' + looseTotal + ' ' + esc(d.content_unit || '片') + '</b>';
        meta += ' · 使用中 <b>' + inUse + '</b>';
        if (pendDisposal) meta += ' · 待处置 <b>' + pendDisposal + '</b>';

        const cards = box.map((l) => lotCard(d, st, l)).join('') ||
            '<div class="dr-empty">暂无批次入库，点右侧「新增入库」。</div>';

        /* 清空图标只在药品流水下还有记录时出现：批次 / 发药处置 / 散片 / 空包装 */
        const hasRecords = box.length > 0 || (st.movements || []).length > 0 || ls.length > 0 ||
            packs.some((p) => String(p.drug_id) === String(d.id));

        return '' +
            '<div class="cd-toolbar dr-bar">' +
            '  <button type="button" class="clear-ico dr-clear-btn" id="dr-clear"' +
            ' title="清空本药品全部记录（可在回收站恢复）" aria-label="清空库存"' +
            (hasRecords ? '' : ' hidden') + '>' + TRASH_ICON + '</button>' +
            '  <span class="cd-count">' + meta + '</span>' +
            '  <div class="bar-actions">' +
            '    <a class="dr-link" id="dr-drug-edit" title="修改名称 / 单位">药品信息</a>' +
            '    <button class="btn btn-primary btn-sm" id="dr-add-lot">新增入库</button>' +
            '  </div>' +
            '</div>' +
            '<div class="dr-lot-list">' + cards + '</div>' +
            '<div class="dr-lot-fade"></div>';
    }
    function lotCard(d, st, l) {
        const rem = lotRemain(st, l);
        const disp = movsOf(st, 'lot', l.id).filter((m) => m.kind === 'dispense').sort(byDate);
        const pools = (st.loose || []).filter((lo) => String(lo.batch_id) === String(l.id))
            .sort((a, b) => a.id - b.id);
        const secA = disp.map((m) => dispenseBlock(d, st, m, 1)).join('');
        const secPool = pools.map((lo) => poolBlock(d, st, lo, 1)).join('');
        const body = (secA || secPool) ? '<div class="dr-lot-body">' + secA + secPool + '</div>' : '';
        return '' +
            '<div class="dr-lot">' +
            '  <div class="dr-lot-head">' +
            '    <div class="dr-f"><span class="dr-k">入库日期</span><span class="dr-v mono">' + (esc(l.recv_date) || '—') + '</span></div>' +
            '    <div class="dr-f"><span class="dr-k">Kit编号</span><span class="dr-v mono' + (l.kit_no ? '' : ' dr-muted') + '">' + (esc(l.kit_no) || '—') + '</span></div>' +
            '    <div class="dr-f"><span class="dr-k">批号</span><span class="dr-v mono' + (l.lot ? '' : ' dr-muted') + '">' + (esc(l.lot) || '—') + '</span></div>' +
            '    <div class="dr-f"><span class="dr-k">序列号</span><span class="dr-v mono' + (l.serial ? '' : ' dr-muted') + '">' + (esc(l.serial) || '—') + '</span></div>' +
            '    <div class="dr-f"><span class="dr-k">入库</span><span class="dr-v">' + qtyText(d, Number(l.qty) || 0) + '</span></div>' +
            '    <div class="dr-f"><span class="dr-k">剩余</span><span class="dr-v">' +
            qtyText(d, rem) + backPackTag(nodeBackPacks(st, l.id), d.pack_unit) +
            '</span></div>' +
            nodeOutCapsule(d, st, 'lot', l.id, d.pack_unit) +
            (l.note ? '    <div class="dr-f dr-f--note"><span class="dr-k">备注</span><span class="dr-v dr-muted dr-ell" data-tip="' + esc(l.note) + '" data-tip-overflow>' + esc(l.note) + '</span></div>' : '') +
            '    <span class="flex-space"></span>' +
            '    <div class="dr-f"><span class="dr-k">效期</span><span class="dr-v">' + expCell(l.expiry) + '</span></div>' +
            '    <div class="dr-acts">' +
            '      <a class="dr-link dr-link--primary" data-out="' + l.id + '" data-st="lot">＋出库</a>' +
            '      <a class="dr-link" data-lot-edit="' + l.id + '">编辑</a>' +
            '      <a class="dr-link dr-link--danger" data-lot-del="' + l.id + '">删除</a>' +
            '    </div>' +
            '  </div>' + body + '</div>';
    }

    /* 发药块（含其返还处置明细；拆零「入库」生成的散片作为子块挂在处置行之下） */
    function dispenseBlock(d, st, m, lvl) {
        const per = perOf(m.src_type, d);
        const nu = nodeUnit(m.src_type, d);
        const mu = minUnit(d);
        const dispTxt = m.src_type === 'loose'
            ? (m.qty + ' ' + mu)
            : (m.qty + ' ' + d.pack_unit + (per > 1 ? ('（' + (m.qty * per) + mu + '）') : ''));
        const pend = dispPending(m);
        let back = '';
        if (m.status === '使用中') {
            back = '<span class="dr-k">待返还</span>';
        } else {
            back = '<span class="dr-k">服用</span><span class="dr-v">' + (m.taken || 0) + '</span>' +
                '<span class="dr-k">遗失</span><span class="dr-v">' + (m.lost || 0) + '</span>' +
                '<span class="dr-k">返还剩余</span><span class="dr-v">' + (m.ret_remain || 0) + mu + '</span>' +
                '<span class="dr-k">返还日</span><span class="dr-v mono">' + (esc(m.ret_date) || '—') + '</span>';
            if (m.src_type === 'lot') {
                const pk = Number(m.ret_pack) || 0;
                back += '<span class="dr-k">返还包装</span><span class="dr-v">' + pk + '/' + m.qty + ' ' + esc(d.pack_unit) + '</span>';
                if (pk < m.qty) {
                    back += '<span class="dr-muted dr-ell" data-tip="未返' + (m.qty - pk) + d.pack_unit + '：' + esc(m.pack_reason || '未填原因') + '" data-tip-overflow>（未返' + (m.qty - pk) + '：' + esc(m.pack_reason || '未填原因') + '）</span>';
                }
            }
            back += packTag(packOfMov(m.id));
        }
        let acts = '';
        if (m.status === '已返还' && pend > 0) acts += '<a class="dr-link dr-link--ok" data-ret1="' + m.id + '">处置剩余</a>';
        if (m.status === '使用中') acts += '<a class="dr-link" data-ret="' + m.id + '">登记返还</a>';
        acts += '<a class="dr-link" data-mov-edit="' + m.id + '">编辑</a>';
        acts += '<a class="dr-link dr-link--danger" data-mov-del="' + m.id + '">删除</a>';

        const tag = m.src_type === 'loose'
            ? '<span class="dr-tag dr-tag--use">散片发放</span>'
            : '<span class="dr-tag dr-tag--disp">发药</span>';
        let h = drRow('dsp', lvl, tag +
            '<span class="dr-k">日期</span><span class="dr-v mono">' + (esc(m.mov_date) || '—') + '</span>' +
            '<span class="dr-k">受试者</span><span class="dr-v mono">' + esc(subjTextOf(m)) + '</span>' +
            '<span class="dr-k">窗期</span><span class="dr-v">' + (esc(m.win) || '—') + '</span>' +
            '<span class="dr-k">发药</span><span class="dr-v">' + dispTxt + '</span>' +
            back +
            retCapsule(m, mu, d) +
            '<div class="dr-acts dr-acts--end">' + acts + '</div>', ' data-mid="' + m.id + '"');
        return h;
    }
    /* 处置摘要胶囊：发药行内联（返还信息之后），跨日期按去向合并，点击弹明细。
       「入库-完整包装」按盒计，与散片入库的片计分开，避免同一数量出现两种单位 */
    function retCapsule(m, mu, d) {
        const rets = m.ret || [];
        if (!rets.length) return '';
        const sum = { return: 0, destroy: 0, in: 0, in_pack: 0 };
        rets.forEach((r) => {
            if (r.dest === 'in_pack') { sum.in_pack += (Number(r.packs) || 0); return; }
            sum[r.dest] = (sum[r.dest] || 0) + (Number(r.qty) || 0);
        });
        const seg = (dest, word, cls, unit) => sum[dest]
            ? '<span class="dr-dispcap-s ' + cls + '">' + word + sum[dest] + (unit || mu) + '</span>' : '';
        return '<span class="dr-dispcap" data-dispcap="' + m.id + '" title="点击查看处置明细">' +
            '<span class="dr-dispcap-k">处置</span>' +
            seg('return', '退', 'dr-dispcap-s--ret') +
            seg('destroy', '毁', 'dr-dispcap-s--dest') +
            seg('in', '补', 'dr-dispcap-s--in') +
            seg('in_pack', '补', 'dr-dispcap-s--in', d ? d.pack_unit : '') +
            '</span>';
    }
    /* 处置明细弹窗：一笔发药的全部处置按时间序展示，可逐笔撤销 */
    function openRetDetail(d, mid, returnId) {
        const st = stockMap[d.id];
        const m = st && (st.movements || []).find((x) => String(x.id) === String(mid));
        if (!m) return;
        const mu = minUnit(d);
        const rets = (m.ret || []).slice().sort((a, b) => String(a.ret_date || '').localeCompare(String(b.ret_date || '')));
        if (!rets.length) return;
        const done = rets.reduce((a, r) => a + (Number(r.qty) || 0), 0);
        openModal('处置明细 · ' + subjTextOf(m), (body, ctx) => {
            ctx.saveBtn.hidden = true;
            const cancelBtn = body.closest('.ov-modal').querySelector('.ov-cancel');
            if (cancelBtn) cancelBtn.textContent = '关闭';
            body.innerHTML =
                '<div class="dr-ro">受试者 <b>' + esc(subjTextOf(m)) + '</b> ｜ 返还剩余 <b>' + (Number(m.ret_remain) || 0) + mu +
                '</b> ｜ 已处置 <b>' + done + mu + '</b>（撤销某笔后，该数量回到待处置）</div>' +
                '<div class="dr-retlist">' + rets.map((r) => {
                    const lbl = r.dest === 'in_pack'
                        ? '<span class="dr-tag dr-tag--in">入库 - 完整包装</span>'
                        : r.dest === 'in'
                        ? (r.loose_id ? '<span class="dr-tag dr-tag--in">入库 - 拆零散片</span>' : '<span class="dr-tag dr-tag--in">入库补回</span>')
                        : r.dest === 'return' ? '<span class="dr-tag dr-tag--out">退回申办者</span>'
                        : '<span class="dr-tag dr-tag--destroy">已销毁</span>';
                    const qtyTxt = r.dest === 'in_pack'
                        ? ((Number(r.packs) || 0) + esc(d.pack_unit) +
                           '<span class="dr-muted">（=' + (Number(r.qty) || 0) + mu + '）</span>')
                        : (r.qty + mu);
                    let extra = '';
                    if (r.dest === 'return' && r.track_no) extra += '<span class="dr-k">物流</span><span class="dr-v mono">' + esc(r.track_no) + '</span>';
                    if (r.note) extra += '<span class="dr-k">备注</span><span class="dr-v dr-ell" data-tip="' + esc(r.note) + '" data-tip-overflow>' + esc(r.note) + '</span>';
                    return '<div class="dr-retitem" data-retid="' + r.id + '">' + lbl +
                        '<span class="dr-k">日期</span><span class="dr-v mono">' + (esc(r.ret_date) || '—') + '</span>' +
                        '<span class="dr-k">数量</span><span class="dr-v">' + qtyTxt + '</span>' + extra +
                        '<a class="dr-link dr-link--danger" data-retdel="' + m.id + ':' + r.id + '">撤销</a></div>';
                }).join('') + '</div>';
            qa('[data-retdel]', body).forEach((b) => armButton(b, async () => {
                const parts = String(b.dataset.retdel).split(':');
                await undoRet(d, Number(parts[0]), Number(parts[1]));
                const fresh = (stockMap[d.id].movements || []).find((x) => String(x.id) === String(mid));
                if (fresh && (fresh.ret || []).length) openRetDetail(d, mid);
                else closeModal();
            }, '再点撤销'));
            if (returnId != null) {
                const target = q('[data-retid="' + returnId + '"]', body);
                if (target) {
                    target.classList.add('dr-retitem--flash');
                    target.scrollIntoView({ block: 'center' });
                }
            }
        }, { backdropClose: true });
    }
    /* 节点直接出库摘要胶囊（退回 / 销毁）：挂批次卡头「剩余」后或散片池行内 */
    function nodeOutCapsule(d, st, srcType, srcId, nu) {
        const outs = movsOf(st, srcType, srcId).filter((m) => m.kind !== 'dispense');
        if (!outs.length) return '';
        const sum = { return: 0, destroy: 0 };
        outs.forEach((m) => { sum[m.kind] += Number(m.qty) || 0; });
        const seg = (kind, word, cls) => sum[kind]
            ? '<span class="dr-dispcap-s ' + cls + '">' + word + sum[kind] + nu + '</span>' : '';
        return '<span class="dr-dispcap" data-outcap="' + srcType + ':' + srcId + '" title="点击查看出库明细">' +
            '<span class="dr-dispcap-k">出库</span>' +
            seg('return', '退', 'dr-dispcap-s--ret') +
            seg('destroy', '毁', 'dr-dispcap-s--dest') +
            '</span>';
    }
    /* 节点出库明细弹窗：退回 / 销毁流水按时间序，可逐条编辑 / 删除 */
    function openOutDetail(d, srcType, srcId, movementId) {
        const st = stockMap[d.id];
        const node = st && nodeOf(st, srcType, srcId);
        if (!node) return;
        const nu = nodeUnit(srcType, d);
        const listOf = () => movsOf(stockMap[d.id], srcType, srcId)
            .filter((m) => m.kind !== 'dispense')
            .slice().sort((a, b) => String(a.mov_date || '').localeCompare(String(b.mov_date || '')) || a.id - b.id);
        openModal('出库明细 · ' + (srcType === 'loose' ? '散片池 ' : '批次 ') + (node.lot || '—'), (body, ctx) => {
            ctx.saveBtn.hidden = true;
            const cancelBtn = body.closest('.ov-modal').querySelector('.ov-cancel');
            if (cancelBtn) cancelBtn.textContent = '关闭';
            const fill = () => {
                const list = listOf();
                if (!list.length) { closeModal(); return; }
                body.innerHTML =
                    '<div class="dr-ro">本' + (srcType === 'loose' ? '散片池' : '批次') + '直接出库 <b>' + list.length +
                    '</b> 笔（单位 ' + nu + '），与受试者返还处置无关。</div>' +
                    '<div class="dr-retlist">' + list.map((m) => {
                        const isRet = m.kind === 'return';
                        let extra = '';
                        if (isRet && m.track_no) extra += '<span class="dr-k">物流</span><span class="dr-v mono">' + esc(m.track_no) + '</span>';
                        if (m.note) extra += '<span class="dr-k">备注</span><span class="dr-v dr-ell" data-tip="' + esc(m.note) + '" data-tip-overflow>' + esc(m.note) + '</span>';
                        return '<div class="dr-retitem" data-mid="' + m.id + '">' +
                            '<span class="dr-tag ' + (isRet ? 'dr-tag--out' : 'dr-tag--destroy') + '">' + (isRet ? '退回申办者' : '已销毁') + '</span>' +
                            '<span class="dr-k">日期</span><span class="dr-v mono">' + (esc(m.mov_date) || '—') + '</span>' +
                            '<span class="dr-k">数量</span><span class="dr-v">' + m.qty + ' ' + nu + '</span>' + extra +
                            '<a class="dr-link" data-oedit="' + m.id + '">编辑</a>' +
                            '<a class="dr-link dr-link--danger" data-odel="' + m.id + '">删除</a></div>';
                    }).join('') + '</div>';
                qa('[data-oedit]', body).forEach((b) => b.addEventListener('click', () => {
                    const mm = (stockMap[d.id].movements || []).find((x) => String(x.id) === b.dataset.oedit);
                    const nd = mm && nodeOf(stockMap[d.id], mm.src_type, mm.src_id);
                    if (mm && nd) openOutModal(mm.src_type, nd, mm.kind, mm);
                }));
                qa('[data-odel]', body).forEach((b) => armButton(b, async () => {
                    await deleteMov(d, Number(b.dataset.odel));
                    if ((stockMap[d.id].movements || []).some((x) => String(x.id) === b.dataset.odel)) return;
                    fill();
                }));
                if (movementId != null) {
                    const target = q('[data-mid="' + movementId + '"]', body);
                    if (target) {
                        target.classList.add('dr-retitem--flash');
                        target.scrollIntoView({ block: 'center' });
                    }
                }
            };
            fill();
        }, { backdropClose: true });
    }
    /* 散片池行（每批次一池）：入池笔数 / 累计 / 剩余 + 出库胶囊；子行 = 散片发放 */
    function poolBlock(d, st, lo, lvl) {
        const rem = looseRemain(st, lo);
        const nu = nodeUnit('loose', d);
        const canOut = rem > 0;
        const inCount = (st.movements || []).reduce((a, m) =>
            a + (m.ret || []).filter((r) => r.dest === 'in' && String(r.loose_id) === String(lo.id)).length, 0);
        let h = drRow('loose', lvl,
            '<span class="dr-tag dr-tag--loose">散片库存</span>' +
            '<span class="dr-k">批号</span><span class="dr-v mono">' + (esc(lo.lot) || '—') + '</span>' +
            '<span class="dr-k">入池</span><span class="dr-v">' + inCount + ' 笔</span>' +
            '<span class="dr-k">散片数</span><span class="dr-v">' + lo.qty + ' ' + nu + '</span>' +
            '<span class="dr-k">剩余</span><span class="dr-v">' + rem + ' ' + nu + '</span>' +
            '<span class="dr-tag ' + (canOut ? 'dr-tag--ok' : 'dr-tag--done') + '">' + (canOut ? '可出库' : '已发完') + '</span>' +
            nodeOutCapsule(d, st, 'loose', lo.id, nu) +
            '<div class="dr-acts dr-acts--end">' +
            (canOut ? '<a class="dr-link dr-link--primary" data-out="' + lo.id + '" data-st="loose">＋出库</a>' : '') +
            '</div>');
        movsOf(st, 'loose', lo.id).filter((m) => m.kind === 'dispense').slice().sort(byDate).forEach((m) => {
            h += dispenseBlock(d, st, m, lvl + 1);
        });
        return h;
    }
    function drRow(type, lvl, inner, attrs) {
        const lv = Math.min(lvl, 5);
        return '<div class="dr-row dr-row--' + type + '" style="--dr-lvl:' + lv + '"' +
            (attrs || '') + '>' + inner + '</div>';
    }

    /* ---------------- 库存浏览（只读汇总） ---------------- */
    function inventoryView() {
        if (!drugs.length) return '<div class="dr-empty">还没有药品流水，无法汇总库存。</div>';
        let pendDrugs = 0;
        const rows = drugs.map((d) => {
            const st = stockMap[d.id];
            if (!st) return '';
            const box = (st.lots || []).filter((l) => l.status === '已入库');
            const inQty = box.reduce((a, l) => a + lotRemain(st, l), 0);
            const lRem = (st.loose || []).reduce((a, lo) => a + looseRemain(st, lo), 0);
            /* 使用中 / 待处置按实际库存单位合计：整盒发药按盒/板，散片发放与返还剩余按最小单位 */
            const moves = st.movements || [];
            const active = moves.filter((m) => m.kind === 'dispense' && m.status === '使用中');
            const usePacks = active.filter((m) => m.src_type === 'lot').reduce((a, m) => a + (Number(m.qty) || 0), 0);
            const useLoose = active.filter((m) => m.src_type === 'loose').reduce((a, m) => a + (Number(m.qty) || 0), 0);
            const pendMoves = moves.filter((m) => m.kind === 'dispense' && dispPending(m) > 0);
            const dispPend = pendMoves.reduce((a, m) => a + dispPending(m), 0);
            const packQty = packs.filter((p) => String(p.drug_id) === String(d.id) && p.return_id == null)
                .reduce((a, p) => a + (Number(p.qty) || 0), 0);
            const cu = d.content_unit || '片';
            const mu = minUnit(d);
            /* 效期层层包含：60内含30内、30内含超期；整盒按批次效期、散片按散片池效期、待处置按来源批次/池效期 */
            const tier = {};
            ['d60', 'd30', 'over'].forEach((k) => { tier[k] = { pack: 0, loose: 0, pend: 0 }; });
            const putTier = (expiry, key, qty) => {
                if (!(qty > 0)) return;
                const dd = daysUntil(expiry);
                if (dd == null) return;
                if (dd <= 60) tier.d60[key] += qty;
                if (dd <= 30) tier.d30[key] += qty;
                if (dd < 0) tier.over[key] += qty;
            };
            box.forEach((l) => putTier(l.expiry, 'pack', lotRemain(st, l)));
            (st.loose || []).forEach((lo) => putTier(lo.expiry, 'loose', looseRemain(st, lo)));
            pendMoves.forEach((m) => {
                const node = nodeOf(st, m.src_type, m.src_id);
                putTier(node ? node.expiry : '', 'pend', dispPending(m));
            });
            if (dispPend > 0) pendDrugs += 1;
            const useParts = [];
            if (usePacks > 0) useParts.push(usePacks + '\u00a0' + esc(d.pack_unit));
            if (useLoose > 0) useParts.push(useLoose + '\u00a0' + esc(cu));
            const remParts = [];
            if (inQty > 0) remParts.push(qtyText(d, inQty) + backPackTag(sumBackPacks(box), d.pack_unit));
            if (lRem > 0) remParts.push('散片 ' + lRem + '\u00a0' + esc(cu));
            const expSeg = [];
            [['d60', '60内', ''], ['d30', '30内', ' dr-exp--soon'], ['over', '超期', ' dr-exp--over']].forEach(([k, label, cls]) => {
                const t = tier[k];
                const parts = [];
                if (t.pack) parts.push(t.pack + esc(d.pack_unit));
                if (t.loose) parts.push(t.loose + '散');
                if (t.pend) parts.push(t.pend + '待处置');
                if (parts.length) expSeg.push('<span class="dr-exp-grp' + cls + '">' +
                    label + '（' + parts.join(' ') + '）</span>');
            });
            const dash = '<span class="dr-muted">—</span>';
            return '<tr data-did="' + d.id + '">' +
                '<td><b>' + esc(d.name) + '</b>' + (d.spec ? ' <span class="dr-muted">' + esc(d.spec) + '</span>' : '') +
                    ' <span class="dr-tag dr-tag--unit">' + esc(unitDesc(d)) + '</span></td>' +
                '<td>' + (remParts.length ? remParts.join(' · ') : dash) + '</td>' +
                '<td>' + (useParts.length ? useParts.join(' · ') : dash) + '</td>' +
                '<td>' + (dispPend > 0 ? dispPend + '\u00a0' + esc(mu) : dash) + '</td>' +
                '<td>' + (packQty > 0 ? packQty + '\u00a0' + esc(d.pack_unit) : dash) + '</td>' +
                '<td>' + (expSeg.length ? expSeg.join(' · ') : dash) + '</td>' +
                '</tr>';
        }).join('');
        const packPendN = packs.filter((p) => p.return_id == null).length;
        let meta = '全部药品 · 只读汇总';
        if (pendDrugs) meta += ' · 待处置 <b>' + pendDrugs + '</b> 种';
        if (packPendN) meta += ' · 空包装待回收 <b>' + packPendN + '</b> 条';
        return '' +
            '<div class="cd-toolbar dr-bar"><span class="cd-count">' + meta + '</span></div>' +
            '<div class="cd-table-scroll"><table class="cd-table dr-inv-table dr-inv-sum">' +
            '<colgroup><col style="width:20%"><col style="width:20%"><col style="width:9%">' +
            '<col style="width:7%"><col style="width:9%"><col style="width:35%"></colgroup>' +
            '<thead><tr><th>药品</th><th>剩余库存</th><th>使用中</th><th>待处置</th>' +
            '<th><span class="dr-th-seg">空包装</span><span class="dr-th-seg">待回收</span></th><th>效期</th></tr></thead>' +
            '<tbody>' + rows + '</tbody></table></div>';
    }

    /* ---------------- 空包装回收（独立留痕，不参与药品数量守恒） ---------------- */
    async function loadPacks() {
        const data = await api('GET', '/api/centers/' + CENTER_ID + '/packs');
        packs = data.packs || [];
        packRets = data.returns || [];
        packsLoaded = true;
    }
    function packDrugOf(id) { return drugs.find((d) => String(d.id) === String(id)) || null; }
    function packUnitOf(d) { return d ? (d.pack_unit || '') : ''; }
    function packDrugKinds(list) { return new Set(list.map((p) => String(p.drug_id))).size; }
    /* 回收记录可能跨药品：按计量单位分组汇总，如「2 盒 · 3 板」 */
    function packQtyText(list) {
        const g = [];
        list.forEach((p) => {
            const u = packUnitOf(packDrugOf(p.drug_id)) || '项';
            const q = Number(p.qty) || 0;
            const hit = g.find((x) => x.u === u);
            if (hit) hit.q += q; else g.push({u, q});
        });
        return g.map((x) => x.q + ' ' + esc(x.u)).join(' · ') || '0 项';
    }
    function packPass(p) { return !packFilter || String(p.drug_id) === String(packFilter); }
    /* 药品信息 = 名称 + 规格 + 计量单位（含每单位含量，如「盒 · 每盒30片」） */
    function packDrugHtml(d) {
        if (!d) return '<span class="dr-muted">药品已删除</span>';
        return '<b>' + esc(d.name) + '</b>' + (d.spec ? ' <span class="dr-muted">' + esc(d.spec) + '</span>' : '') +
            ' <span class="dr-tag dr-tag--unit">' + esc(unitShort(d)) + '</span>';
    }
    function packCells(p, d) {
        return '<span class="dr-v dr-pk-drug">' + packDrugHtml(d) + packAutoTag(p) + '</span>' +
            '<span class="dr-k">带回</span><span class="dr-v mono">' + esc(p.recv_date) + '</span>' +
            '<span class="dr-v"><b>' + (Number(p.qty) || 0) + ' ' + esc(packUnitOf(d)) + '</b></span>' +
            (p.lot ? '<span class="dr-k">批号</span><span class="dr-v mono">' + esc(p.lot) + '</span>' : '') +
            (p.kit_no ? '<span class="dr-k">Kit</span><span class="dr-v mono">' + esc(p.kit_no) + '</span>' : '') +
            (p.subject_id ? '<span class="dr-k">受试者</span><span class="dr-v">' + esc(subjTextOf(p)) + '</span>' : '') +
            (p.note ? '<span class="dr-muted dr-ell" data-tip="' + esc(p.note) + '" data-tip-overflow>' + esc(p.note) + '</span>' : '');
    }
    function packRowHtml(p) {
        const d = packDrugOf(p.drug_id);
        return '<tr data-pkrow="' + p.id + '">' +
            '<td class="dr-ctr"><input type="checkbox" class="dr-pk-ck" data-pck="' + p.id + '"' +
                (packSel[p.id] ? ' checked' : '') + '></td>' +
            '<td class="mono">' + esc(p.recv_date) + '</td>' +
            '<td>' + packDrugHtml(d) + packAutoTag(p) + '</td>' +
            '<td>' + (Number(p.qty) || 0) + ' <span class="dr-muted">' + esc(packUnitOf(d)) + '</span></td>' +
            '<td class="mono">' + (esc(p.lot) || '<span class="dr-muted">—</span>') + '</td>' +
            '<td class="mono">' + (esc(p.kit_no) || '<span class="dr-muted">—</span>') + '</td>' +
            '<td>' + (p.subject_id ? esc(subjTextOf(p)) : '<span class="dr-muted">—</span>') + '</td>' +
            '<td>' + (p.note ? '<span class="dr-muted dr-ell" data-tip="' + esc(p.note) + '" data-tip-overflow>' + esc(p.note) + '</span>'
                : '<span class="dr-muted">—</span>') + '</td>' +
            '<td class="cd-cell--actions">' +
                '<a class="dr-link dr-link--primary" data-pkret="' + p.id + '">回收</a>' +
                '<a class="dr-link" data-pkedit="' + p.id + '">编辑</a>' +
                '<a class="dr-link dr-link--danger" data-pkdel="' + p.id + '">删除</a></td>' +
            '</tr>';
    }
    function packRetHtml(r) {
        const items = packs.filter((p) => String(p.return_id) === String(r.id));
        const kinds = packDrugKinds(items);
        const op = !!packOpen[r.id];
        const d0 = kinds === 1 ? packDrugOf(items[0].drug_id) : packDrugOf(r.drug_id);
        const names = [...new Set(items.map((p) => { const x = packDrugOf(p.drug_id); return x ? displayName(x) : '药品已删除'; }))];
        return '<div class="dr-pkgrp" data-pack-return="' + r.id + '">' +
            '<div class="dr-pkgrp-head" data-pkgrp="' + r.id + '">' +
            '<span class="dr-pkcaret">' + (op ? '▾' : '▸') + '</span>' +
            '<span class="dr-k">回收</span><span class="dr-v mono">' + esc(r.ret_date) + '</span>' +
            (kinds > 1 ? '<span class="dr-v dr-pk-drug"><b>' + esc(names.join(' · ')) + '</b> <span class="dr-muted">' + kinds + ' 种药品</span></span>'
                : '<span class="dr-v dr-pk-drug">' + packDrugHtml(d0) + '</span>') +
            '<span class="dr-v"><b>' + packQtyText(items) + '</b></span>' +
            '<span class="dr-muted">' + items.length + ' 条</span>' +
            (r.track_no ? '<span class="dr-k">单号</span><span class="dr-v mono">' + esc(r.track_no) + '</span>'
                : '<span class="dr-muted">未填单号</span>') +
            (r.note ? '<span class="dr-muted dr-ell" data-tip="' + esc(r.note) + '" data-tip-overflow>' + esc(r.note) + '</span>' : '') +
            '<span class="flex-space"></span>' +
            '<a class="dr-link dr-link--danger" data-pkrdel="' + r.id + '">撤销回收</a>' +
            '</div>' +
            (op ? '<div class="dr-pkgrp-body"><div class="dr-retlist">' +
                (items.length ? items.map((p) => '<div class="dr-retitem" data-pkrow="' + p.id + '">' +
                    packCells(p, packDrugOf(p.drug_id)) + '</div>').join('')
                    : '<div class="dr-muted">该回收记录下的空包装登记已删除</div>') +
                '</div></div>' : '') +
            '</div>';
    }
    /* 勾选变化只更新按钮态，避免整页重渲染丢滚动位置 */
    function syncPackSel() {
        const cks = qa('.dr-pk-ck', panelsEl);
        const n = cks.filter((c) => c.checked).length;
        const btn = q('#dr-pk-retsel', panelsEl);
        if (btn) {
            btn.disabled = !n;
            btn.textContent = '回收所选' + (n ? '（' + n + '）' : '');
        }
        const all = q('#dr-pk-all', panelsEl);
        if (all) all.checked = !!cks.length && n === cks.length;
    }
    function packsView() {
        if (!drugs.length) return '<div class="dr-empty">还没有药品流水，无法登记空包装。</div>';
        const open = packs.filter((p) => p.return_id == null && packPass(p))
            .sort((a, b) => String(a.recv_date).localeCompare(String(b.recv_date)) || a.id - b.id);
        const done = packs.filter((p) => p.return_id != null);
        /* 回收记录可能跨药品：本记录含筛选药品的条目即显示（内容始终按整条记录展示） */
        const rts = packRets.filter((r) => !packFilter
            || String(r.drug_id) === String(packFilter)
            || done.some((p) => String(p.return_id) === String(r.id)
                && String(p.drug_id) === String(packFilter)));
        const selN = open.filter((p) => packSel[p.id]).length;
        const autoN = packs.filter((p) => p.src_mov_id && packPass(p)).length;
        const opts = ['<option value="">全部药品</option>'].concat(drugs.map((d) =>
            '<option value="' + d.id + '"' + (String(packFilter) === String(d.id) ? ' selected' : '') + '>' +
            esc(displayName(d) + '（' + unitShort(d) + '）') + '</option>')).join('');
        return '' +
            '<div class="cd-toolbar dr-bar">' +
            '  <span class="cd-count">待回收 <b>' + open.length + '</b> 条 · 已回收 <b>' + rts.length +
                '</b> 次<span class="dr-muted">（自动 ' + autoN + '）</span></span>' +
            '  <select class="input input-sm dr-pk-filter" id="dr-pk-filter" style="width:auto">' + opts + '</select>' +
            '  <div class="bar-actions">' +
            '    <button class="btn btn-ghost btn-sm" id="dr-pk-retsel"' + (selN ? '' : ' disabled') + '>' +
                '回收所选' + (selN ? '（' + selN + '）' : '') + '</button>' +
            '    <button class="btn btn-primary btn-sm" id="dr-pk-add">新增空包装</button>' +
            '  </div>' +
            '</div>' +
            '<div class="cd-table-scroll"><table class="cd-table dr-inv-table dr-pk-table">' +
            '<colgroup><col style="width:3%"><col style="width:9%"><col style="width:22%"><col style="width:6%">' +
            '<col style="width:10%"><col style="width:10%"><col style="width:15%"><col style="width:16%"><col style="width:9%"></colgroup>' +
            '<thead><tr><th class="dr-ctr"><input type="checkbox" id="dr-pk-all"></th><th>带回日期</th><th>药品信息</th>' +
            '<th>数量</th><th>批号</th><th>Kit编号</th><th>受试者</th><th>备注</th><th>操作</th></tr></thead>' +
            '<tbody>' + (open.length ? open.map(packRowHtml).join('')
                : '<tr><td colspan="9" class="dr-muted">当前筛选下没有待回收的空包装。受试者带回空盒／空板后点右上「新增空包装」登记。</td></tr>') +
            '</tbody></table></div>' +
            (rts.length ? '<div class="dr-pkrets"><div class="dr-pkrets-title">回收记录（点行展开看本次回收的空包装）</div>' +
                rts.map((r) => packRetHtml(r)).join('') + '</div>' : '');
    }
    /* 从发药行「空包 n」跳转：切到空包装 TAB、按该药筛选、定位并闪一下 */
    function gotoPackRow(pkid) {
        const p = packs.find((x) => String(x.id) === String(pkid));
        if (!p) { alert('该空包装记录已删除'); return; }
        activeKey = 'packs';
        packFilter = String(p.drug_id);
        packFocus = p.id;
        if (p.return_id != null) packOpen[p.return_id] = true;
        render();
    }
    /* 渲染后执行：把 packFocus 指向的行加高亮（跳转与定位在同一个 render 里完成） */
    function flashPack() {
        qa('.dr-pkrow--flash', panelsEl).forEach((x) => x.classList.remove('dr-pkrow--flash'));
        if (packFocus == null) return;
        const el = q('[data-pkrow="' + packFocus + '"]', panelsEl);
        packFocus = null;
        if (!el) return;
        el.classList.add('dr-pkrow--flash');
        el.scrollIntoView({ block: 'center' });
    }

    function focusDeepLink() {
        if (!deepLink) return;
        const link = deepLink;
        deepLink = null;
        if (link.packReturn != null) {
            const el = q('[data-pack-return="' + link.packReturn + '"]', panelsEl);
            if (el) {
                el.classList.add('dr-pkgrp--flash');
                el.scrollIntoView({ block: 'center' });
            }
            return;
        }
        const d = drugs.find((x) => x.id === link.drugId);
        const st = d && stockMap[d.id];
        const m = st && (st.movements || []).find((x) => x.id === link.movementId);
        if (!d || !m) return;
        if (m.kind === 'dispense') {
            const row = q('.dr-row--dsp[data-mid="' + m.id + '"]', panelsEl);
            if (row) {
                row.classList.add('dr-row--flash');
                row.scrollIntoView({ block: 'center' });
            }
            if (link.returnId != null) openRetDetail(d, m.id, link.returnId);
        } else {
            openOutDetail(d, m.src_type, m.src_id, m.id);
        }
    }

    /* 空包装条目：新增 / 编辑 */
    function openPackModal(p) {
        const cur = p ? String(p.drug_id)
            : (packFilter || (typeof activeKey === 'number' ? String(activeKey) : String(drugs[0].id)));
        openModal(p ? '编辑空包装' : '新增空包装', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form ui-form--2">' +
                CraForm.field('药品', CraForm.select('drug', drugs.map((d) => ({
                    value: d.id, label: displayName(d) + '（' + unitShort(d) + '）',
                })), cur, false)) +
                CraForm.field('带回日期', CraForm.date('recv_date', '')) +
                CraForm.field('空包装数量',
                    '<input type="number" min="1" class="input input-sm" data-k="qty">') +
                CraForm.field('批号', CraForm.text('lot', '', '选填')) +
                CraForm.field('Kit编号', CraForm.text('kit_no', '', '选填')) +
                CraForm.field('受试者', '<select class="input input-sm" data-k="subject_id">' +
                    subjSelectOptions(p ? p.subject_id : '', p ? p.subject_label : '') + '</select>') +
                CraForm.field('备注', CraForm.textarea('note', '', '如 访视带回 / 清点时补记 / 已撕毁留档', 1), 'full') +
                '</div>';
            const f = {
                drug: q('[data-k="drug"]', body), date: q('[data-k="recv_date"]', body),
                qty: q('[data-k="qty"]', body), lot: q('[data-k="lot"]', body),
                kit: q('[data-k="kit_no"]', body), subj: q('[data-k="subject_id"]', body),
                note: q('[data-k="note"]', body),
            };
            const uEl = document.createElement('span');
            uEl.id = 'dr-m-unit';
            uEl.className = 'dr-muted';
            f.qty.closest('.ui-field').querySelector('.ui-field-label').appendChild(uEl);
            const syncUnit = () => { const d = packDrugOf(f.drug.value); uEl.textContent = d ? ('（' + unitShort(d) + '）') : ''; };
            f.drug.addEventListener('change', syncUnit); syncUnit();
            if (p) {
                f.date.value = p.recv_date || ''; f.qty.value = p.qty;
                f.lot.value = p.lot || ''; f.kit.value = p.kit_no || ''; f.note.value = p.note || '';
            } else { f.date.value = today(); f.qty.value = 1; }
            CraForm.autoGrow(body);
            return async () => {
                const payload = {
                    drug_id: parseInt(f.drug.value, 10) || 0, recv_date: f.date.value,
                    qty: parseInt(f.qty.value, 10) || 0, lot: f.lot.value.trim(),
                    kit_no: f.kit.value.trim(), subject_id: f.subj.value, note: f.note.value.trim(),
                };
                if (!payload.drug_id) { ctx.setMsg('请选择药品', 'error'); return; }
                if (!payload.recv_date) { ctx.setMsg('请填写带回日期', 'error'); f.date.focus(); return; }
                if (payload.qty <= 0) { ctx.setMsg('数量需大于 0', 'error'); f.qty.focus(); return; }
                ctx.disableSave(true);
                try {
                    if (p) await api('PUT', '/api/drug-packs/' + p.id, payload);
                    else await api('POST', '/api/centers/' + CENTER_ID + '/packs', payload);
                    ctx.close();
                    await loadPacks(); render();
                } catch (err) { ctx.setMsg(err.message, 'error'); ctx.disableSave(false); }
            };
        });
    }

    /* 回收：勾选的若干条目一次回收（可跨药品；退回申办者填单号，中心销毁可留空） */
    function openPackReturnModal(ids) {
        const items = packs.filter((p) => ids.indexOf(p.id) >= 0);
        if (!items.length) return;
        const kinds = packDrugKinds(items);
        const d = kinds > 1 ? null : packDrugOf(items[0].drug_id);
        openModal('回收空包装 · ' + (d ? displayName(d) : kinds + ' 种药品'), (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal', 'ui-record-modal--wide');
            body.innerHTML =
                '<div class="dr-ro">本次回收 <b>' + packQtyText(items) + '</b>（' + items.length +
                ' 条登记' + (kinds > 1 ? ' · ' + kinds + ' 种药品' : '') + '）</div>' +
                '<div class="dr-retlist">' + items.map((p) => '<div class="dr-retitem">' +
                    packCells(p, packDrugOf(p.drug_id)) + '</div>').join('') + '</div>' +
                '<div class="ui-form ui-form--2" style="margin-top:10px">' +
                CraForm.field('回收日期', CraForm.date('ret_date', today())) +
                CraForm.field('单号', CraForm.text('track_no', '', '退回申办者填物流单号；中心销毁可留空')) +
                CraForm.field('备注', CraForm.textarea('note', '',
                    '如 交机构药房按医疗废弃物销毁 / 顺丰退回申办者', 1), 'full') +
                '</div>';
            const f = {
                date: q('[data-k="ret_date"]', body), track: q('[data-k="track_no"]', body),
                note: q('[data-k="note"]', body),
            };
            CraForm.autoGrow(body);
            return async () => {
                if (!f.date.value) { ctx.setMsg('请填写回收日期', 'error'); f.date.focus(); return; }
                ctx.disableSave(true);
                try {
                    await api('POST', '/api/centers/' + CENTER_ID + '/packs/returns', {
                        ids: ids, ret_date: f.date.value,
                        track_no: f.track.value.trim(), note: f.note.value.trim(),
                    });
                    ctx.close();
                    packSel = {};
                    await loadPacks(); render();
                } catch (err) { ctx.setMsg(err.message, 'error'); ctx.disableSave(false); }
            };
        });
    }

    /* ---------------- 表单弹窗 ---------------- */
    function winDatalist() {
        const list = WIN_PRESET.concat(winNames.filter((n) => WIN_PRESET.indexOf(n) < 0));
        return '<datalist id="dr-winlist">' + list.map((w) => '<option value="' + esc(w) + '">').join('') + '</datalist>';
    }
    function subjSelectOptions(selId, labelFallback) {
        let opts = '<option value="">— 选择 —</option>';
        subjects.forEach((s) => {
            opts += '<option value="' + s.id + '"' + (String(s.id) === String(selId) ? ' selected' : '') + '>' + esc(subjLabel(s)) + '</option>';
        });
        if (selId && !subjById(selId)) {
            opts += '<option value="' + esc(selId) + '" selected>' + esc(labelFallback || ('受试者#' + selId)) + '</option>';
        }
        return opts;
    }

    /* 药品档案（新增 / 编辑）：双击 TAB 进入编辑态；有出库流水后计量单位组只读 */
    function openDrugModal(d) {
        const isNew = !d;
        const locked = !isNew && unitLocked(d);
        openModal(isNew ? '新增药品流水' : ('编辑药品 · ' + displayName(d)), (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form ui-form--2">' +
                CraForm.field('药品名称', CraForm.text('name', '')) +
                CraForm.field('规格 / 剂型', CraForm.text('spec', '', '如 50mg 片')) +
                CraForm.field('流水显示名（选填）', CraForm.text('alias', '',
                    '留空则 TAB 显示「名称 规格」')) +
                CraForm.field('到期提醒（天）',
                    '<input type="number" min="0" max="3650" class="input input-sm" data-k="reminder_days">') +
                '<div class="ui-form-section">计量设置</div>' +
                CraForm.field('计量单位',
                    '<input class="input input-sm" data-k="pack_unit" list="dr-unitlist" placeholder="盒 / 支 / 瓶…">') +
                CraForm.field('包装换算',
                    '<button type="button" class="dr-chk" data-k="conv" role="checkbox">' +
                    '<span class="dr-chk-box"></span>可拆零</button>') +
                CraForm.field('每单位含',
                    '<input type="number" min="1" class="input input-sm" data-k="per_pack">') +
                CraForm.field('最小单位',
                    '<input class="input input-sm" data-k="content_unit" list="dr-culist" placeholder="片 / 粒…">') +
                '</div>' +
                '<datalist id="dr-unitlist">' + ['盒', '包', '瓶', '箱', '袋', '板', '支', '粒', '片', '个'].map((u) => '<option value="' + u + '">').join('') + '</datalist>' +
                '<datalist id="dr-culist">' + ['片', '粒', '支', '毫升', '袋'].map((u) => '<option value="' + u + '">').join('') + '</datalist>' +
                (locked ? '<div class="dr-hint dr-hint--warn">已有出库流水，计量单位组已锁定（仍可改名称 / 规格 / 显示名 / 到期提醒）。</div>' : '');

            const f = {
                name: q('[data-k="name"]', body), spec: q('[data-k="spec"]', body),
                alias: q('[data-k="alias"]', body), pu: q('[data-k="pack_unit"]', body),
                per: q('[data-k="per_pack"]', body), cu: q('[data-k="content_unit"]', body),
                rd: q('[data-k="reminder_days"]', body),
            };
            const convBtn = q('[data-k="conv"]', body);
            let conv = !!d && !!d.conv;
            const syncConv = () => {
                convBtn.classList.toggle('dr-chk--on', conv);
                f.per.disabled = !conv || locked;
                f.cu.disabled = !conv || locked;
                if (!conv) { f.per.value = ''; f.cu.value = ''; }
            };
            if (d) {
                f.name.value = d.name || ''; f.spec.value = d.spec || '';
                f.alias.value = d.alias || ''; f.pu.value = d.pack_unit || '';
                f.per.value = d.conv ? (d.per_pack || '') : ''; f.cu.value = d.content_unit || '';
                f.rd.value = (d.reminder_days === 0 || d.reminder_days) ? d.reminder_days : 60;
            } else {
                f.pu.value = '盒';
                f.rd.value = 60;
            }
            if (locked) { f.pu.disabled = true; }
            convBtn.addEventListener('click', () => { if (locked) return; conv = !conv; syncConv(); });
            syncConv();
            if (!locked) {
                f.pu.addEventListener('input', () => { if (!isNew) conv = conv; });
            }
            if (convBtn) convBtn.classList.toggle('dr-chk--locked', locked);

            return async () => {
                const payload = {
                    name: f.name.value.trim(), spec: f.spec.value.trim(),
                    alias: f.alias.value.trim(), pack_unit: f.pu.value.trim(),
                    conv: conv, per_pack: conv ? (parseInt(f.per.value, 10) || 0) : 0,
                    content_unit: conv ? f.cu.value.trim() : '',
                    reminder_days: Math.min(3650, Math.max(0,
                        f.rd.value.trim() === '' ? 60 : (parseInt(f.rd.value, 10) || 0))),
                };
                if (locked) {
                    payload.pack_unit = d.pack_unit;
                    payload.conv = !!d.conv;
                    payload.per_pack = d.conv ? d.per_pack : 0;
                    payload.content_unit = d.conv ? d.content_unit : '';
                }
                if (!payload.name) { ctx.setMsg('请填写药品名称', 'error'); f.name.focus(); return; }
                if (!payload.spec) { ctx.setMsg('请填写规格 / 剂型', 'error'); f.spec.focus(); return; }
                if (!payload.pack_unit) { ctx.setMsg('请填写计量单位', 'error'); f.pu.focus(); return; }
                if (conv && payload.per_pack <= 0) { ctx.setMsg('勾选了可拆零，请填写「每单位含」', 'error'); f.per.focus(); return; }
                ctx.disableSave(true);
                try {
                    if (isNew) {
                        const r = await api('POST', '/api/centers/' + CENTER_ID + '/drugs', payload);
                        await loadDrugs();
                        activeKey = r.drug.id;
                        await loadStock(activeKey);
                    } else {
                        await api('PUT', '/api/drugs/' + d.id, payload);
                        await loadDrugs();
                        await loadStock(d.id);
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

    /* 入库批次（新增 / 编辑） */
    function openLotModal(l) {
        const d = drugs.find((x) => x.id === activeKey);
        if (!d) return;
        const st = stockMap[d.id] || { lots: [], loose: [], movements: [] };
        openModal(l ? ('编辑入库批次 · ' + displayName(d)) : ('新增入库 · ' + displayName(d)), (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML =
                '<div class="dr-ro">药品：<b>' + esc(d.name) + ' ' + esc(d.spec || '') + '</b> ｜ 计量单位 <b>' + esc(unitDesc(d)) + '</b>（单位固定，仅填数量）</div>' +
                '<div class="ui-form ui-form--2">' +
                CraForm.field('入库日期', CraForm.date('recv_date', '')) +
                CraForm.field('Kit编号', '<input class="input input-sm mono" data-k="kit_no" placeholder="选填">') +
                CraForm.field('批号', '<input class="input input-sm mono" data-k="lot" placeholder="选填">') +
                CraForm.field('序列号', '<input class="input input-sm mono" data-k="serial" placeholder="选填">') +
                CraForm.field('有效期', CraForm.date('expiry', '')) +
                CraForm.field('数量（' + d.pack_unit + '）',
                    '<input type="number" min="1" class="input input-sm" data-k="qty">') +
                '<div class="dr-calc ui-field--full" id="dr-m-prev">库存 = —</div>' +
                CraForm.field('备注', CraForm.textarea('note', '',
                    '破损 / 退回申办者 / 超温稳定性说明 / 第几次寄送等', 1), 'full') +
                '</div>';
            const f = {
                lot: q('[data-k="lot"]', body), sn: q('[data-k="serial"]', body),
                exp: q('[data-k="expiry"]', body),
                kit: q('[data-k="kit_no"]', body), qty: q('[data-k="qty"]', body),
                recv: q('[data-k="recv_date"]', body),
                note: q('[data-k="note"]', body),
            };
            const prev = q('#dr-m-prev', body);
            const sync = () => {
                const n = parseInt(f.qty.value, 10) || 0;
                prev.innerHTML = '库存 = ' + (n > 0 ? qtyText(d, n) : '—');
            };
            if (l) {
                f.lot.value = l.lot || ''; f.sn.value = l.serial || '';
                f.exp.value = l.expiry || ''; f.kit.value = l.kit_no || '';
                f.qty.value = l.qty; f.recv.value = l.recv_date || ''; f.note.value = l.note || '';
            } else {
                f.qty.value = 1; f.recv.value = today();
            }
            f.qty.addEventListener('input', sync); f.qty.addEventListener('change', sync); sync();
            CraForm.autoGrow(body);

            return async () => {
                const payload = {
                    lot: f.lot.value.trim(), serial: f.sn.value.trim(),
                    expiry: f.exp.value, kit_no: f.kit.value.trim(),
                    qty: parseInt(f.qty.value, 10) || 0,
                    recv_date: f.recv.value, note: f.note.value.trim(),
                };
                if (!payload.expiry) { ctx.setMsg('请选择有效期', 'error'); f.exp.focus(); return; }
                if (payload.qty <= 0) { ctx.setMsg('入库数量需大于 0', 'error'); f.qty.focus(); return; }
                ctx.disableSave(true);
                try {
                    if (l) await api('PUT', '/api/drug-lots/' + l.id, payload);
                    else await api('POST', '/api/drugs/' + d.id + '/lots', payload);
                    ctx.close();
                    await refresh(d.id);
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ＋出库：选择类型 */
    function openOutPick(srcType, srcId) {
        const d = drugs.find((x) => x.id === activeKey);
        const st = stockMap[activeKey];
        if (!d || !st) return;
        const node = nodeOf(st, srcType, srcId);
        if (!node) return;
        const nu = nodeUnit(srcType, d);
        const avail = nodeRemain(st, srcType, srcId) || 0;
        if (avail <= 0) { alert('本周转剩余为 0，请先新增入库或撤销部分出库后再出库。'); return; }
        openModal('选择出库类型 · ' + displayName(d), (body, ctx) => {
            body.innerHTML =
                '<div class="dr-ro">来源批次 <b>' + esc(displayName(d)) + '</b>' +
                (node.kit_no ? ' ｜ Kit编号 <b class="mono">' + esc(node.kit_no) + '</b>' : '') +
                ' ｜ 批号 <b class="mono">' + (esc(node.lot) || '—') + '</b> ｜ 效期 <b class="mono">' + (esc(node.expiry) || '—') + '</b>' +
                ' ｜ 本行可出 <b>' + avail + ' ' + esc(nu) + '</b><br>三种出库都支持部分数量，不必一次出完。</div>' +
                '<div class="dr-pick">' +
                '  <button type="button" class="dr-pick-btn dr-pick-btn--disp" data-pick="dispense">发药<span>发放给受试者</span></button>' +
                '  <button type="button" class="dr-pick-btn" data-pick="return">退回申办者<span>离库 · 物流单号</span></button>' +
                '  <button type="button" class="dr-pick-btn" data-pick="destroy">销毁<span>离库 · 留痕</span></button>' +
                '</div>';
            ctx.saveBtn.style.display = 'none';
            qa('.dr-pick-btn', body).forEach((b) => {
                b.addEventListener('click', () => {
                    const kind = b.dataset.pick;
                    ctx.close();
                    if (kind === 'dispense') openDispenseModal(null, srcType, node);
                    else openOutModal(srcType, node, kind, null);
                });
            });
            return async () => { };
        }, { backdropClose: true });
    }

    /* 发药（出库一类）；编辑时 srcType 由原记录决定 */
    function openDispenseModal(m, srcType, node) {
        const d = drugs.find((x) => x.id === activeKey);
        const st = stockMap[activeKey];
        if (!d || !st) return;
        const per = perOf(srcType, d);
        const nu = nodeUnit(srcType, d);
        const mu = minUnit(d);
        const avail = (nodeRemain(st, srcType, node.id) || 0) + (m ? (Number(m.qty) || 0) : 0);
        const retSum = m ? (m.ret || []).reduce((a, r) => a + (Number(r.qty) || 0), 0) : 0;
        const ap = m ? packOfMov(m.id) : null;   // 本条发药此前勾选生成的空包装留痕行
        openModal(m ? ('编辑发药 · ' + displayName(d)) : ((srcType === 'loose' ? '发放散片 · ' : '发药 · ') + displayName(d)), (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal', 'ui-record-modal--wide');
            body.innerHTML =
                '<div class="dr-ro">来源批次 <b>' + esc(displayName(d)) + '</b>' +
                (node.kit_no ? ' ｜ Kit编号 <b class="mono">' + esc(node.kit_no) + '</b>' : '') +
                ' ｜ 批号 <b class="mono">' + (esc(node.lot) || '—') + '</b> ｜ 效期 <b class="mono">' + (esc(node.expiry) || '—') + '</b>' +
                ' ｜ 本行可发 <b>' + avail + ' ' + esc(nu) + '</b></div>' +
                '<div class="ui-form ui-form--2">' +
                CraForm.field('发药日期', CraForm.date('mov_date', '')) +
                CraForm.field('窗期',
                    '<input class="input input-sm" data-k="win" list="dr-winlist" placeholder="如 V2 / 筛选期">') +
                CraForm.field('受试者', '<select class="input input-sm" data-k="subject_id"></select>') +
                CraForm.field('发药数量（' + nu + '）',
                    '<input type="number" min="1" class="input input-sm" data-k="qty">' +
                    '<span class="dr-hint-inline">≤ ' + avail + ' ' + esc(nu) + '</span>') +
                CraForm.field('状态', CraForm.select('status', [
                    { value: '使用中', label: '使用中（未还）' }, { value: '已返还', label: '已返还' },
                ], '使用中', false)) +
                '</div>' +
                winDatalist() +
                '<div class="dr-calc" id="dr-p-prev">折算 = —</div>' +
                '<div id="dr-p-back" hidden>' +
                '  <div class="ui-form ui-form--2">' +
                CraForm.field('返还日期', CraForm.date('ret_date', '')) +
                CraForm.field('服用数量',
                    '<input type="number" min="0" class="input input-sm" data-k="taken">') +
                CraForm.field('遗失数量',
                    '<input type="number" min="0" class="input input-sm" data-k="lost">') +
                CraForm.field('返还剩余',
                    '<input type="number" min="0" class="input input-sm" data-k="ret_remain">') +
                (srcType === 'lot'
                    ? CraForm.field('返还包装（' + d.pack_unit + '）',
                        '<input type="number" min="0" class="input input-sm" data-k="ret_pack">' +
                        '<span class="dr-hint-inline dr-p-packhint"></span>')
                    : '') +
                '<div class="ui-form-section">空包装</div>' +
                CraForm.field('空包装留痕',
                    '<button type="button" class="dr-chk" data-k="pack_checked" role="checkbox">' +
                    '<span class="dr-chk-box"></span>记录空包装</button>') +
                CraForm.field('数量（' + d.pack_unit + '）',
                    '<input type="number" min="1" class="input input-sm" data-k="pack_qty">' +
                    '<span class="dr-hint-inline dr-p-packnhint"></span>') +
                (srcType === 'lot'
                    ? CraForm.field('未返还包装原因', CraForm.text('pack_reason', '',
                        '如 受试者家中遗失 / 随医疗废弃物处理 / 未回收 …'), 'full')
                    : '') +
                '  </div>' +
                '  <div class="dr-calc" id="dr-p-chk">对账 = —</div>' +
                '</div>';
            const f = {
                date: q('[data-k="mov_date"]', body), win: q('[data-k="win"]', body),
                subj: q('[data-k="subject_id"]', body), qty: q('[data-k="qty"]', body),
                st: q('[data-k="status"]', body), ret: q('[data-k="ret_date"]', body),
                taken: q('[data-k="taken"]', body), lost: q('[data-k="lost"]', body),
                rem: q('[data-k="ret_remain"]', body), packqty: q('[data-k="ret_pack"]', body),
                rsn: q('[data-k="pack_reason"]', body), pck: q('[data-k="pack_checked"]', body),
                packn: q('[data-k="pack_qty"]', body),
            };
            const backWrap = q('#dr-p-back', body);
            const prev = q('#dr-p-prev', body);
            const chk = q('#dr-p-chk', body);
            const packHint = q('.dr-p-packhint', body);
            const packnHint = q('.dr-p-packnhint', body);
            const rsnWrap = f.rsn ? f.rsn.closest('.ui-field') : null;
            if (rsnWrap) rsnWrap.hidden = true;
            /* 默认不勾选；编辑时按已存在的自动生成行回填 */
            let packChk = !!ap;
            f.subj.innerHTML = subjSelectOptions(m ? m.subject_id : '', m ? m.subject_label : '');
            f.date.value = m ? (m.mov_date || '') : today();
            f.win.value = m ? (m.win || '') : '';
            f.qty.value = m ? m.qty : 1;
            f.st.value = m ? m.status : '使用中';
            f.ret.value = m ? (m.ret_date || today()) : today();
            f.taken.value = m ? (m.taken || 0) : 0;
            f.lost.value = m ? (m.lost || 0) : 0;
            f.rem.value = m ? (m.ret_remain || 0) : 0;
            if (f.packqty) f.packqty.value = m ? (m.ret_pack || 0) : (m ? m.qty : 1);
            if (f.rsn) f.rsn.value = m ? (m.pack_reason || '') : '';

            const sync = () => {
                const n = parseInt(f.qty.value, 10) || 0;
                const isRet = f.st.value === '已返还';
                backWrap.hidden = !isRet;
                prev.innerHTML = '折算 = ' + (n > 0
                    ? (srcType === 'loose' || !d.conv ? (n + ' ' + nu) : (n + ' ' + d.pack_unit + ' = ' + (n * per) + ' ' + mu))
                    : '—');
                if (isRet) {
                    const want = n * per;
                    const t = parseInt(f.taken.value, 10) || 0;
                    const lo = parseInt(f.lost.value, 10) || 0;
                    const rm = parseInt(f.rem.value, 10) || 0;
                    const sum = t + lo + rm;
                    let line = '应还 <b>' + want + ' ' + mu + '</b> ；服用+遗失+返还剩余 = <b>' + sum + '</b> ' +
                        (sum === want ? '<span class="dr-ok">✔ 已对平</span>' : '<span class="dr-bad">✘ 需等于 ' + want + '</span>');
                    if (retSum > 0) line += ' ｜ 已处置 <b>' + retSum + '</b> ' + mu;
                    chk.innerHTML = line;
                }
                if (f.packqty && packHint) {
                    const pk = parseInt(f.packqty.value, 10) || 0;
                    packHint.textContent = '可返 0~' + n;
                    if (rsnWrap) rsnWrap.hidden = !(pk < n);
                }
                if (f.pck) {
                    /* 上限：整盒来源取返还包装数；散片来源无返还包装数，按实际带回登记 */
                    const cap = f.packqty ? (parseInt(f.packqty.value, 10) || 0) : null;
                    const blocked = cap != null && cap <= 0;
                    const locked = !!(ap && ap.return_id != null);
                    if (locked) packChk = true;
                    else if (blocked) packChk = false;
                    f.pck.classList.toggle('dr-chk--on', packChk);
                    f.pck.classList.toggle('dr-chk--locked', locked || blocked);
                    f.packn.disabled = !packChk || locked || blocked;
                    if (packChk) {
                        let v = parseInt(f.packn.value, 10);
                        if (!(v > 0)) v = (cap == null ? 1 : cap);
                        f.packn.value = locked ? (Number(ap.qty) || 0)
                            : (cap == null ? v : Math.min(v, cap));
                    }
                    packnHint.textContent = locked ? ('已回收（带回 ' + ap.recv_date + '），先撤销回收才能改')
                        : (blocked ? '返还包装为 0，无可记的空包装'
                            : (cap == null ? '按实际带回登记，≥ 1 ' + d.pack_unit
                                : '≤ 返还包装 ' + cap + ' ' + d.pack_unit));
                }
            };
            ['qty', 'taken', 'lost', 'rem', 'packqty'].forEach((k) => {
                if (f[k]) { f[k].addEventListener('input', sync); f[k].addEventListener('change', sync); }
            });
            if (f.packn) { f.packn.addEventListener('input', sync); f.packn.addEventListener('change', sync); }
            if (f.pck) f.pck.addEventListener('click', () => {
                const locked = !!(ap && ap.return_id != null);
                if (locked || (f.packqty && (parseInt(f.packqty.value, 10) || 0) <= 0)) return;
                packChk = !packChk;
                sync();
                if (packChk) f.packn.focus();
            });
            if (ap) f.packn.value = Number(ap.qty) || 0;
            f.st.addEventListener('change', sync);
            sync();

            return async () => {
                const payload = {
                    kind: 'dispense', src_type: srcType, src_id: node.id,
                    mov_date: f.date.value, win: f.win.value.trim(),
                    subject_id: f.subj.value ? Number(f.subj.value) : null,
                    qty: parseInt(f.qty.value, 10) || 0, status: f.st.value,
                };
                if (!payload.mov_date) { ctx.setMsg('请选择发药日期', 'error'); f.date.focus(); return; }
                if (!payload.subject_id) { ctx.setMsg('请选择受试者', 'error'); f.subj.focus(); return; }
                if (payload.qty <= 0) { ctx.setMsg('发药数量需大于 0', 'error'); f.qty.focus(); return; }
                if (payload.qty > avail) { ctx.setMsg('超过本行可发（' + avail + ' ' + nu + '）', 'error'); f.qty.focus(); return; }
                if (payload.status === '已返还') {
                    const want = payload.qty * per;
                    const t = parseInt(f.taken.value, 10) || 0;
                    const lo = parseInt(f.lost.value, 10) || 0;
                    const rm = parseInt(f.rem.value, 10) || 0;
                    payload.ret_date = f.ret.value;
                    payload.taken = t; payload.lost = lo; payload.ret_remain = rm;
                    if (!payload.ret_date) { ctx.setMsg('已返还请填写返还日期', 'error'); f.ret.focus(); return; }
                    if (t < 0 || lo < 0 || rm < 0) { ctx.setMsg('服用 / 遗失 / 返还剩余不能为负', 'error'); return; }
                    if (t + lo + rm !== want) { ctx.setMsg('服用+遗失+返还剩余须等于发药折算（' + want + ' ' + mu + '）', 'error'); return; }
                    if (retSum > want) { ctx.setMsg('返还剩余小于已处置数量，请先撤销部分处置记录', 'error'); return; }
                    if (srcType === 'lot') {
                        const pk = parseInt(f.packqty.value, 10) || 0;
                        if (pk < 0 || pk > payload.qty) { ctx.setMsg('返还包装数需在 0~' + payload.qty + ' ' + d.pack_unit, 'error'); f.packqty.focus(); return; }
                        payload.ret_pack = pk;
                        payload.pack_reason = '';
                        if (pk < payload.qty) {
                            const rsn = f.rsn.value.trim();
                            if (!rsn) { ctx.setMsg('有 ' + (payload.qty - pk) + ' ' + d.pack_unit + ' 包装未返还，请填写原因', 'error'); f.rsn.focus(); return; }
                            payload.pack_reason = rsn;
                        }
                        payload.pack_qty = 0;
                        if (packChk && pk > 0) {
                            const pn = parseInt(f.packn.value, 10) || 0;
                            if (pn < 1 || pn > pk) { ctx.setMsg('空包装数需在 1~' + pk + ' ' + d.pack_unit, 'error'); f.packn.focus(); return; }
                            payload.pack_qty = pn;
                        }
                    } else {
                        payload.pack_qty = 0;
                        if (packChk) {
                            const pn = parseInt(f.packn.value, 10) || 0;
                            if (pn < 1) { ctx.setMsg('空包装数需 ≥ 1 ' + d.pack_unit, 'error'); f.packn.focus(); return; }
                            payload.pack_qty = pn;
                        }
                    }
                } else {
                    if (retSum > 0) { ctx.setMsg('该发药已有处置记录，改回使用中请先撤销处置', 'error'); return; }
                    payload.ret_date = ''; payload.taken = 0; payload.lost = 0; payload.ret_remain = 0;
                    payload.ret_pack = 0; payload.pack_reason = ''; payload.pack_qty = 0;
                }
                ctx.disableSave(true);
                try {
                    if (m) await api('PUT', '/api/drug-movements/' + m.id, payload);
                    else await api('POST', '/api/drugs/' + d.id + '/movements', payload);
                    ctx.close();
                    await refresh(d.id);
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* 直接出库（退回申办者 / 销毁），支持部分 */
    function openOutModal(srcType, node, kind, m) {
        const d = drugs.find((x) => x.id === activeKey);
        const st = stockMap[activeKey];
        if (!d || !st) return;
        const nu = nodeUnit(srcType, d);
        const isRet = kind === 'return';
        const avail = (nodeRemain(st, srcType, node.id) || 0) + (m ? (Number(m.qty) || 0) : 0);
        openModal((m ? '编辑' : '出库 · ') + (isRet ? '退回申办者' : '销毁') + ' · ' + displayName(d), (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML =
                '<div class="dr-ro">来源批次 <b>' + esc(displayName(d)) + '</b>' +
                (node.kit_no ? ' ｜ Kit编号 <b class="mono">' + esc(node.kit_no) + '</b>' : '') +
                ' ｜ 批号 <b class="mono">' + (esc(node.lot) || '—') + '</b> ｜ 效期 <b class="mono">' + (esc(node.expiry) || '—') + '</b>' +
                ' ｜ 本行可出 <b>' + avail + ' ' + esc(nu) + '</b> ｜ 出库后离库，不进入本地可用库存。</div>' +
                '<div class="ui-form ui-form--2">' +
                CraForm.field('数量（' + nu + '）',
                    '<input type="number" min="1" class="input input-sm" data-k="qty">' +
                    '<span class="dr-hint-inline">≤ ' + avail + '（支持部分）</span>') +
                CraForm.field(isRet ? '退回日期' : '销毁日期', CraForm.date('mov_date', '')) +
                (isRet
                    ? CraForm.field('物流单号',
                        '<input class="input input-sm mono" data-k="track_no" placeholder="选填">')
                    : '') +
                CraForm.field('备注', CraForm.textarea('note', '',
                    isRet ? '退回原因 / 寄送批次' : '近效 / 破损 / 试验结束 / 质量问题', 1), 'full') +
                '</div>';
            const f = {
                qty: q('[data-k="qty"]', body), date: q('[data-k="mov_date"]', body),
                track: q('[data-k="track_no"]', body), note: q('[data-k="note"]', body),
            };
            f.qty.value = m ? m.qty : 1;
            f.date.value = m ? (m.mov_date || today()) : today();
            if (f.track) f.track.value = m ? (m.track_no || '') : '';
            f.note.value = m ? (m.note || '') : '';
            CraForm.autoGrow(body);
            return async () => {
                const payload = {
                    kind: kind, src_type: srcType, src_id: node.id,
                    qty: parseInt(f.qty.value, 10) || 0, mov_date: f.date.value,
                    note: f.note.value.trim(), track_no: isRet ? (f.track.value || '').trim() : '',
                };
                if (payload.qty <= 0) { ctx.setMsg('数量需大于 0', 'error'); f.qty.focus(); return; }
                if (payload.qty > avail) { ctx.setMsg('超过本行可出（' + avail + ' ' + nu + '）', 'error'); f.qty.focus(); return; }
                if (!payload.mov_date) { ctx.setMsg('请选择' + (isRet ? '退回' : '销毁') + '日期', 'error'); f.date.focus(); return; }
                ctx.disableSave(true);
                try {
                    if (m) await api('PUT', '/api/drug-movements/' + m.id, payload);
                    else await api('POST', '/api/drugs/' + d.id + '/movements', payload);
                    ctx.close();
                    await refresh(d.id);
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* 返还剩余的单笔处置（入库-拆零散片 / 入库-完整包装 / 退回申办者 / 销毁，支持分次） */
    function openRetOne(m) {
        const d = drugs.find((x) => x.id === activeKey);
        const st = stockMap[activeKey];
        if (!d || !st) return;
        const mu = minUnit(d);
        const pu = d.pack_unit;
        const pend = dispPending(m);
        if (pend <= 0) { alert('返还剩余已全部处置。'); return; }
        const isLot = m.src_type === 'lot';
        const conv = isLot && d.conv;
        const per = conv ? (Number(d.per_pack) || 0) : 0;
        const canPack = per > 0;                       /* 只有「批次来源 + 可拆零」才谈得上补回整包装 */
        const maxPacks = canPack ? Math.floor(pend / per) : 0;
        const inLabel = conv ? '入库 - 拆零散片（并入本批次散片池）'
            : ('入库（补回本' + (isLot ? '批次' : '散片池') + '）');
        const packLabel = maxPacks
            ? '入库 - 完整包装（补 1 ' + pu + ' = 消耗 ' + per + ' ' + mu + '）'
            : '入库 - 完整包装（待处置 ' + pend + ' ' + mu + '，不足一整' + pu + '）';
        const inHintTxt = conv
            ? '入库 - 拆零散片 = 评估合格后并入本批次散片池，可再发放。'
            : '入库 = 把剩余补回来源节点的可用量。';
        const packHintTxt = '入库 - 完整包装 = 未拆封的整' + pu + '按 ' + per + mu +
            '折算，补回本批次可用量；零头再点一次「处置剩余」记入库 - 拆零散片。';
        openModal('处置返还剩余 · ' + displayName(d), (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal', 'ui-record-modal--wide');
            body.innerHTML =
                '<div class="dr-ro">受试者 <b>' + esc(subjTextOf(m)) + '</b> 的返还剩余 <b>' + pend + ' ' + mu +
                '</b>（本笔 ≤ 该数）。可分次登记，每笔选一个去向。</div>' +
                '<div class="ui-form ui-form--2">' +
                CraForm.field('去向', '<select class="input input-sm" data-k="dest">' +
                    '<option value="in">' + esc(inLabel) + '</option>' +
                    (canPack
                        ? ('<option value="in_pack"' + (maxPacks ? '' : ' disabled') + '>' +
                           esc(packLabel) + '</option>')
                        : '') +
                    '<option value="return">退回申办者</option>' +
                    '<option value="destroy">销毁</option></select>') +
                CraForm.field('数量',
                    '<input type="number" min="1" class="input input-sm" data-k="qty">' +
                    '<span class="dr-hint-inline dr-t-qtyhint"></span>') +
                CraForm.field('日期', CraForm.date('ret_date', '')) +
                CraForm.field('物流单号', '<input class="input input-sm mono" data-k="track_no">') +
                CraForm.field('备注', CraForm.text('note', '', '选填'), 'full') +
                '</div>' +
                '<div class="dr-hint dr-t-inhint"></div>';
            const f = {
                dest: q('[data-k="dest"]', body), qty: q('[data-k="qty"]', body),
                date: q('[data-k="ret_date"]', body), track: q('[data-k="track_no"]', body),
                note: q('[data-k="note"]', body), qtyU: document.createElement('span'),
            };
            const qtyLabel = f.qty.closest('.ui-field').querySelector('.ui-field-label');
            qtyLabel.textContent = '数量（';
            qtyLabel.appendChild(f.qtyU);
            qtyLabel.appendChild(document.createTextNode('）'));
            const trackWrap = f.track.closest('.ui-field');
            trackWrap.hidden = true;
            const inHint = q('.dr-t-inhint', body);
            const qtyHint = q('.dr-t-qtyhint', body);
            const isPack = () => f.dest.value === 'in_pack';
            const cap = () => (isPack() ? maxPacks : pend);
            const used = () => {                    /* 本笔占用的待处置额度（一律折回最小单位） */
                const v = parseInt(f.qty.value, 10) || 0;
                return isPack() ? v * per : v;
            };
            f.date.value = today();
            const sync = () => {
                const p = isPack();
                f.qtyU.textContent = p ? pu : mu;
                trackWrap.hidden = f.dest.value !== 'return';
                inHint.hidden = !(f.dest.value === 'in' || p);
                inHint.textContent = p ? packHintTxt : inHintTxt;
                let v = parseInt(f.qty.value, 10);
                if (!(v > 0)) v = cap();
                if (v > cap()) v = cap();
                f.qty.value = v;
                qtyHint.textContent = '≤ ' + cap() + ' ' + (p ? pu : mu);
                if (p) {
                    qtyHint.textContent = '补 ' + v + ' ' + pu + ' = ' + (v * per) + ' ' + mu +
                        '，本笔后余 ' + (pend - v * per) + ' ' + mu + '待处置';
                }
            };
            f.qty.value = pend;
            sync();
            f.dest.addEventListener('change', sync);
            f.qty.addEventListener('input', sync);
            return async () => {
                const p = isPack();
                const v = parseInt(f.qty.value, 10) || 0;
                const payload = {
                    dest: f.dest.value, qty: v,
                    ret_date: f.date.value, note: f.note.value.trim(),
                    track_no: f.dest.value === 'return' ? (f.track.value || '').trim() : '',
                };
                if (v <= 0) { ctx.setMsg('数量需大于 0', 'error'); f.qty.focus(); return; }
                if (used() > pend) {
                    ctx.setMsg(p ? ('补 ' + v + ' ' + pu + ' = ' + (v * per) + ' ' + mu + '，超过待处置 ' + pend + ' ' + mu)
                        : ('超过待处置数量（' + pend + ' ' + mu + '）'), 'error');
                    f.qty.focus(); return;
                }
                if (!payload.ret_date) { ctx.setMsg('请选择日期', 'error'); f.date.focus(); return; }
                ctx.disableSave(true);
                try {
                    await api('POST', '/api/drug-movements/' + m.id + '/returns', payload);
                    ctx.close();
                    await refresh(d.id);
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ---------------- 删除（两次点击确认） ---------------- */
    function bindArm(btn, onConfirm) {
        return armButton(btn, onConfirm);
    }
    async function deleteDrug(d) {
        try {
            await api('DELETE', '/api/drugs/' + d.id);
            delete stockMap[d.id];
            activeKey = null;
            await loadDrugs();
            await ensureActiveData();
            render();
        } catch (err) { alert(err.message); }
    }
    async function deleteLot(st, d, lid) {
        try {
            await api('DELETE', '/api/drug-lots/' + lid);
            await refresh(d.id);
        } catch (err) { alert(err.message); }
    }
    async function deleteMov(d, mid) {
        try {
            await api('DELETE', '/api/drug-movements/' + mid);
            await refresh(d.id);
        } catch (err) { alert(err.message); }
    }
    async function undoRet(d, mid, rid) {
        try {
            await api('DELETE', '/api/drug-returns/' + rid);
            await refresh(d.id);
        } catch (err) { alert(err.message); }
    }

    /* ---------------- 交互绑定 ---------------- */
    function bind() {
        const d = drugs.find((x) => x.id === activeKey) || null;
        const st = d ? stockMap[d.id] : null;

        /* 药品 TAB：一键清空本药品全部记录（小垃圾桶图标贴最左，药品本身保留） */
        const clearBtn = q('#dr-clear', panelsEl);
        if (clearBtn && d) clearBtn.addEventListener('click', async () => {
            const ok = await confirmDelete({
                title: '清空药品记录？',
                message: '「' + displayName(d) + '」的批次、发药 / 返还处置、散片与空包装记录将进入回收站，药品本身保留。',
                confirmText: '确认清空',
            });
            if (!ok) return;
            try {
                await api('POST', '/api/drugs/' + d.id + '/records/clear', {});
                delete stockMap[d.id];
                packSel = {};
                await refresh(d.id);
            } catch (err) { alert(err.message); }
        });

        /* 批次卡列表：底部渐隐只在「还有下文没露出来」时显示 */
        (() => {
            const list = q('.dr-lot-list'), fade = q('.dr-lot-fade');
            if (!list || !fade) return;
            const sync = () => fade.classList.toggle('dr-lot-fade--off',
                list.scrollHeight - list.scrollTop - list.clientHeight <= 4);
            list.addEventListener('scroll', sync, { passive: true });
            sync();
        })();

        /* 药品 TAB：切换 / 双击重命名 / ✕ 删除（居中确认） */
        qa('.dr-tab[data-did]', tabsEl).forEach((tab) => {
            const did = Number(tab.dataset.did);
            const drug = drugs.find((x) => x.id === did);
            if (!drug) return;
            tab.addEventListener('click', async () => {
                /* 已是当前 TAB 且数据已就绪：单击不重渲染。
                   否则双击的第一次点击就重建 DOM 销毁 .dr-tab-name，
                   第二次点击落在新节点上，dblclick 无法落在原节点 → 双击重命名失效 */
                if (activeKey === did && stockMap[did]) return;
                activeKey = did;
                await ensureActiveData();
                render();
            });
            const xEl = tab.querySelector('.dr-tab-x');
            if (xEl) xEl.addEventListener('click', async (e) => {
                e.stopPropagation();
                const ok = await confirmDelete({
                    title: '删除药品流水？',
                    message: '「' + displayName(drug) + '」将从药品列表移除；如仍有批次、散片或空包装记录，需先清空记录再删除。',
                    confirmText: '确认删除',
                });
                if (ok) await deleteDrug(drug);
            });
        });
        const addTab = q('#dr-tab-add', tabsEl);
        if (addTab) addTab.addEventListener('click', () => openDrugModal(null));
        const invTab = q('#dr-tab-inv', tabsEl);
        if (invTab) invTab.addEventListener('click', async () => {
            activeKey = 'inventory';
            await ensureActiveData(); render();
        });
        const pkTab = q('#dr-tab-pack', tabsEl);
        if (pkTab) pkTab.addEventListener('click', async () => {
            if (activeKey === 'packs') return;
            packFilter = (typeof activeKey === 'number') ? String(activeKey) : '';
            packSel = {};
            activeKey = 'packs';
            await ensureActiveData(); render();
        });
        /* 库存浏览行 → 跳该药品 TAB */
        qa('tr[data-did]', panelsEl).forEach((tr) => {
            tr.addEventListener('click', async () => {
                activeKey = Number(tr.dataset.did);
                await ensureActiveData(); render();
            });
        });

        /* 空包装 TAB */
        const pkAdd = q('#dr-pk-add', panelsEl);
        if (pkAdd) pkAdd.addEventListener('click', () => openPackModal(null));
        const pkFilter = q('#dr-pk-filter', panelsEl);
        if (pkFilter) pkFilter.addEventListener('change', () => {
            packFilter = pkFilter.value; packSel = {}; render();
        });
        const pkRetSel = q('#dr-pk-retsel', panelsEl);
        if (pkRetSel) pkRetSel.addEventListener('click', () => {
            const ids = qa('.dr-pk-ck', panelsEl).filter((c) => c.checked)
                .map((c) => Number(c.dataset.pck));
            if (ids.length) openPackReturnModal(ids);
        });
        const pkAll = q('#dr-pk-all', panelsEl);
        if (pkAll) pkAll.addEventListener('change', () => {
            qa('.dr-pk-ck', panelsEl).forEach((c) => { c.checked = pkAll.checked; });
            syncPackSel();
        });
        qa('.dr-pk-ck', panelsEl).forEach((c) => c.addEventListener('change', syncPackSel));
        qa('tr[data-pkrow]', panelsEl).forEach((tr) => {
            const p = packs.find((x) => String(x.id) === tr.dataset.pkrow);
            if (!p) return;
            const drug = packDrugOf(p.drug_id);
            CraTable.bindEditRow(tr, () => openPackModal(p),
                '编辑空包装：' + (drug ? displayName(drug) + ' · ' : '') + p.recv_date);
        });
        qa('[data-pkedit]', panelsEl).forEach((b) => b.addEventListener('click', () => {
            const p = packs.find((x) => String(x.id) === b.dataset.pkedit);
            if (p) openPackModal(p);
        }));
        /* 发药行的「空包 n」小标 → 跳空包装 TAB 并定位那条记录 */
        qa('[data-pkgo]', panelsEl).forEach((b) => b.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            gotoPackRow(Number(b.dataset.pkgo));
        }));
        qa('[data-pkdel]', panelsEl).forEach((b) => bindArm(b, async () => {
            try { await api('DELETE', '/api/drug-packs/' + b.dataset.pkdel); }
            catch (err) { alert(err.message); return; }
            await loadPacks(); render();
        }));
        qa('[data-pkret]', panelsEl).forEach((b) => b.addEventListener('click', () => {
            openPackReturnModal([Number(b.dataset.pkret)]);
        }));
        qa('[data-pkgrp]', panelsEl).forEach((h) => h.addEventListener('click', (e) => {
            if (e.target.closest('[data-pkrdel]')) return;
            const id = h.dataset.pkgrp;
            packOpen[id] = !packOpen[id]; render();
        }));
        qa('[data-pkrdel]', panelsEl).forEach((b) => bindArm(b, async () => {
            try { await api('DELETE', '/api/drug-pack-returns/' + b.dataset.pkrdel); }
            catch (err) { alert(err.message); return; }
            packOpen[b.dataset.pkrdel] = false;
            await loadPacks(); render();
        }, '再点撤销'));

        if (!d || !st) return;

        const editBtn = q('#dr-drug-edit', panelsEl);
        if (editBtn) editBtn.addEventListener('click', () => openDrugModal(d));
        const addLot = q('#dr-add-lot', panelsEl);
        if (addLot) addLot.addEventListener('click', () => openLotModal(null));

        /* 批次行 */
        qa('[data-lot-edit]', panelsEl).forEach((b) => b.addEventListener('click', () => {
            const l = nodeOf(st, 'lot', b.dataset.lotEdit);
            if (l) openLotModal(l);
        }));
        qa('[data-lot-del]', panelsEl).forEach((b) => bindArm(b, () => deleteLot(st, d, Number(b.dataset.lotDel))));

        /* ＋出库 */
        qa('[data-out]', panelsEl).forEach((b) => b.addEventListener('click', () => openOutPick(b.dataset.st, Number(b.dataset.out))));

        /* 出库行（发药 / 退回 / 销毁）编辑删除 */
        qa('[data-mov-edit]', panelsEl).forEach((b) => b.addEventListener('click', () => {
            const m = (st.movements || []).find((x) => String(x.id) === b.dataset.movEdit);
            if (!m) return;
            const node = nodeOf(st, m.src_type, m.src_id);
            if (!node) return;
            if (m.kind === 'dispense') openDispenseModal(m, m.src_type, node);
            else openOutModal(m.src_type, node, m.kind, m);
        }));
        qa('[data-mov-del]', panelsEl).forEach((b) => bindArm(b, () => deleteMov(d, Number(b.dataset.movDel))));

        /* 发药：登记返还 / 处置剩余 */
        qa('[data-ret]', panelsEl).forEach((b) => b.addEventListener('click', () => {
            const m = (st.movements || []).find((x) => String(x.id) === b.dataset.ret);
            if (!m) return;
            const node = nodeOf(st, m.src_type, m.src_id);
            if (node) openDispenseModal(m, m.src_type, node);
        }));
        qa('[data-ret1]', panelsEl).forEach((b) => b.addEventListener('click', () => {
            const m = (st.movements || []).find((x) => String(x.id) === b.dataset.ret1);
            if (m) openRetOne(m);
        }));
        /* 处置摘要胶囊 → 明细弹窗 */
        qa('[data-dispcap]', panelsEl).forEach((b) => b.addEventListener('click', () => openRetDetail(d, Number(b.dataset.dispcap))));
        /* 节点出库摘要胶囊 → 出库明细弹窗 */
        qa('[data-outcap]', panelsEl).forEach((b) => b.addEventListener('click', () => {
            const parts = String(b.dataset.outcap).split(':');
            openOutDetail(d, parts[0], Number(parts[1]));
        }));
    }

    /* ---------------- 双击 TAB → 编辑药品档案（事件委托） ----------------
       绑定在稳定的 tabsEl 上，而非每次 render() 重建的 .dr-tab-name：
       双击非当前 TAB 时第一次点击会切换并重渲染，节点被替换，
       委托到公共祖先仍能收到 dblclick → 一次双击即可「切换 + 打开编辑弹窗」 */
    tabsEl.addEventListener('dblclick', (e) => {
        const tab = e.target.closest ? e.target.closest('.dr-tab[data-did]') : null;
        if (!tab) return;
        const drug = drugs.find((x) => String(x.id) === tab.dataset.did);
        if (drug) openDrugModal(drug);
    });

    /* ---------------- 启动 ---------------- */
    (async function init() {
        try {
            const params = new URLSearchParams(location.search);
            const drugId = Number(params.get('drug'));
            const movementId = Number(params.get('movement'));
            const returnId = Number(params.get('return'));
            const packReturnId = Number(params.get('pack_return'));
            if (params.get('tab') === 'packs' && packReturnId) {
                activeKey = 'packs';
                packFilter = '';
                packOpen[packReturnId] = true;
                deepLink = { packReturn: packReturnId };
            } else if (drugId && movementId) {
                activeKey = drugId;
                deepLink = { drugId: drugId, movementId: movementId, returnId: returnId || null };
            }
            await Promise.all([loadSubjects(), loadWinNames(), loadDrugs(), loadPacks()]);
            await ensureActiveData();
            render();
            focusDeepLink();
        } catch (err) { alert(err.message); }
    })();
})();
