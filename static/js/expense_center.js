/* 费用 · 中心费用页（Level 2）：3 个费用分类表格 + 新增/编辑弹窗 + 关联付款节点
   - 合同款 / 伦理审查 / 其他费用 三区，各按付款日期倒序
   - 新增/编辑：居中弹窗（付款日期默认今天 / 费用类别 / 付款内容 / 付款金额 / OA号 / 备注 / 关联付款节点仅合同款）
   - 删除（行内两次点击确认，软删）
   - 支持 URL 参数 ?form=1&node=<id> 自动打开新增弹窗并预选计划节点 */
(function () {
    const page = document.querySelector('.exp-center-page');
    if (!page) return;
    const PROJECT_ID = Number(page.dataset.project);
    const CENTER_ID = Number(page.dataset.center);
    const addBtn = document.getElementById('exp-add');
    const CATS = ['合同款', '伦理审查', '其他费用'];
    const listEls = {
        '合同款': document.getElementById('exp-list-contract'),
        '伦理审查': document.getElementById('exp-list-ethics'),
        '其他费用': document.getElementById('exp-list-other'),
    };
    const emptyEls = {
        '合同款': document.getElementById('exp-empty-contract'),
        '伦理审查': document.getElementById('exp-empty-ethics'),
        '其他费用': document.getElementById('exp-empty-other'),
    };

    let records = [];
    let pendingNodes = [];

    function fmtAmount(v) {
        if (v == null || v === '') return '—';
        const n = Number(v);
        if (isNaN(n)) return esc(v);
        return '¥' + n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function textCell(v, cls) {
        const td = document.createElement('td');
        td.className = 'cd-cell' + (cls ? ' ' + cls : '');
        if (v) {
            td.textContent = v;
            td.dataset.tip = v;
            td.setAttribute('data-tip-overflow', '');
        }
        else { td.innerHTML = '<span class="cd-empty">—</span>'; }
        return td;
    }

    function buildRow(it) {
        const tr = document.createElement('tr');
        tr.className = 'cd-row';
        tr.appendChild(textCell(it.pay_date, 'exp-date-cell'));
        const contentTd = textCell(it.content, 'exp-content-cell');
        if (it.plan_node_content) {
            const badge = document.createElement('span');
            badge.className = 'exp-link-badge';
            badge.textContent = '✓ ' + it.plan_node_content;
            badge.dataset.tip = '已关联付款计划节点';
            contentTd.appendChild(badge);
        }
        tr.appendChild(contentTd);
        const amtTd = document.createElement('td');
        amtTd.className = 'cd-cell exp-amount-cell';
        amtTd.textContent = fmtAmount(it.amount);
        tr.appendChild(amtTd);
        tr.appendChild(textCell(it.oa_no, 'exp-oa-cell'));
        tr.appendChild(textCell(it.remark, 'exp-remark-cell'));
        const actTd = document.createElement('td');
        actTd.className = 'cd-cell cd-cell--actions exp-act-cell';
        const editBtn = document.createElement('button');
        editBtn.className = 'btn btn-link btn-sm cm-act-btn';
        editBtn.textContent = '编辑';
        editBtn.addEventListener('click', () => openForm(it));
        const delBtn = document.createElement('button');
        delBtn.className = 'btn btn-link btn-sm cm-act-btn cm-act-btn--danger';
        delBtn.textContent = '删除';
        armButton(delBtn, async () => {
            try {
                await api('DELETE', '/api/expenses/' + it.id);
                await load();
            } catch (err) { alert(err.message); }
        }, '确认删除');
        actTd.append(editBtn, delBtn);
        tr.appendChild(actTd);
        return tr;
    }

    function render() {
        CATS.forEach((cat) => {
            const rows = records.filter((r) => r.category === cat);
            const el = listEls[cat];
            const table = el.closest('table');
            if (table.tFoot) table.tFoot.remove();
            el.innerHTML = '';
            rows.forEach((r) => el.appendChild(buildRow(r)));
            emptyEls[cat].hidden = rows.length > 0;
            // 有记录时表底固定合计行：合计标签在付款内容列，总额在付款金额列
            if (rows.length) {
                const total = rows.reduce((s, r) => s + (Number(r.amount) || 0), 0);
                const tfoot = document.createElement('tfoot');
                tfoot.innerHTML =
                    '<tr class="exp-total-row">' +
                    '  <td class="cd-cell"></td>' +
                    '  <td class="cd-cell exp-total-label">合计</td>' +
                    '  <td class="cd-cell exp-amount-cell exp-total-amount">' + fmtAmount(total) + '</td>' +
                    '  <td class="cd-cell"></td><td class="cd-cell"></td><td class="cd-cell"></td>' +
                    '</tr>';
                table.appendChild(tfoot);
            }
        });
    }

    async function loadPendingNodes() {
        const data = await api('GET', '/api/projects/' + PROJECT_ID + '/expenses/plan?center_id=' + CENTER_ID);
        pendingNodes = data.pending_nodes || [];
    }

    async function load() {
        const data = await api('GET', '/api/projects/' + PROJECT_ID + '/expenses?center_id=' + CENTER_ID);
        records = data.records || [];
        await loadPendingNodes();
        render();
    }

    function openForm(item, presetNodeId) {
        openExpenseForm({
            projectId: PROJECT_ID,
            centerId: CENTER_ID,
            record: item,
            nodes: pendingNodes,
            presetNodeId: presetNodeId || null,
            onSaved: load,
        });
    }

    addBtn.addEventListener('click', () => openForm(null));

    // 支持 URL 参数自动打开新增弹窗
    const params = new URLSearchParams(location.search);
    if (params.get('form') === '1') {
        const nodeId = params.get('node');
        load().then(() => openForm(null, nodeId ? Number(nodeId) : null));
    } else {
        load().catch((err) => alert(err.message));
    }
})();
