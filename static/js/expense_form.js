/* 新增/编辑费用弹窗：费用页、付款待办卡与快捷新增共用同一套表单与校验。
   opts: projectId / centerId（为空时表单内选择中心，项目层快捷新增）
         / record（编辑）/ nodes（可选付款节点）
         / presetNodeId、presetContent（新增时的预填）/ onSaved
         / onUndo、undoTitle（编辑时左下角「取消完成」） */
function openExpenseForm(opts) {
    const o = opts || {};
    const editing = !!o.record;
    const needsCenter = !editing && o.centerId == null;
    const CATS = ['合同款', '伦理审查', '其他费用'];
    let nodes = o.nodes || [];

    function today() {
        const d = new Date();
        return d.getFullYear() + '-' +
            String(d.getMonth() + 1).padStart(2, '0') + '-' +
            String(d.getDate()).padStart(2, '0');
    }

    openModal(editing ? '编辑费用记录' : '新增费用', (body, ctx) => {
        const record = o.record || {};
        body.closest('.ov-modal').classList.add('ui-record-modal');
        body.innerHTML = '<div class="ui-form ui-form--2">' +
            (needsCenter
                ? CraForm.field('中心号', CraForm.select('center_id', [], '', '选择中心')) +
                  CraForm.field('中心名称', CraForm.text('center_name', '', '选择中心号后自动带出'))
                : '') +
            CraForm.field('付款日期', CraForm.date('pay_date', editing ? record.pay_date : today())) +
            CraForm.field('费用类别', CraForm.select('category', CATS,
                editing ? record.category : CATS[0], false)) +
            CraForm.field('付款内容', CraForm.text('content',
                editing ? record.content : o.presetContent,
                '如 入组25%款 / 初始伦理审查费 / 打印机采购'), 'full') +
            CraForm.field('付款金额',
                '<input type="number" class="input input-sm" data-k="amount" min="0" step="0.01" ' +
                'placeholder="0.00" value="' + esc(editing ? record.amount : '') + '">') +
            CraForm.field('OA号', CraForm.text('oa_no', editing ? record.oa_no : '', 'OA编号')) +
            CraForm.field('关联付款节点', CraForm.select('plan_node_id', [], '', '不关联')) +
            CraForm.field('备注', CraForm.textarea('remark', editing ? record.remark : '',
                '补充说明', 3), 'full') +
            '</div>';

        const fCenter = body.querySelector('[data-k="center_id"]');
        const fCenterName = body.querySelector('[data-k="center_name"]');
        const fDate = body.querySelector('[data-k="pay_date"]');
        const fCat = body.querySelector('[data-k="category"]');
        const fContent = body.querySelector('[data-k="content"]');
        const fAmount = body.querySelector('[data-k="amount"]');
        const fOa = body.querySelector('[data-k="oa_no"]');
        const fNode = body.querySelector('[data-k="plan_node_id"]');
        const fNodeWrap = fNode.closest('.ui-field');
        const fRemark = body.querySelector('[data-k="remark"]');
        fContent.maxLength = 100;
        fOa.maxLength = 50;

        function fillNodes(selected) {
            fNode.innerHTML = '<option value="">不关联</option>' +
                nodes.map((n) =>
                    '<option value="' + n.id + '">' + esc(n.content) +
                    (n.node_type === 'enrollment' ? '（入组比例）' : '（自定义时间）') + '</option>').join('');
            if (selected != null && selected !== '') fNode.value = String(selected);
        }
        function loadNodes(cid) {
            nodes = [];
            fillNodes();
            if (!cid) return;
            api('GET', '/api/projects/' + o.projectId + '/expenses/plan?center_id=' + cid)
                .then((d) => {
                    nodes = d.pending_nodes || [];
                    fillNodes();
                })
                .catch((err) => ctx.setMsg(err.message, 'error'));
        }
        fillNodes(editing ? record.plan_node_id : o.presetNodeId);

        if (needsCenter) {
            fCenterName.readOnly = true;
            api('GET', '/api/projects/' + o.projectId + '/centers').then((d) => {
                const list = (d.centers || []).slice().sort((a, b) =>
                    String(a.center_no).localeCompare(String(b.center_no), 'zh-Hans-CN', { numeric: true }));
                fCenter.innerHTML = '<option value="">选择中心</option>' +
                    list.map((c) => '<option value="' + c.id + '">' + esc(c.center_no) + '</option>').join('');
                fCenter.addEventListener('change', () => {
                    const c = list.find((x) => String(x.id) === fCenter.value);
                    fCenterName.value = c ? c.center_name : '';
                    loadNodes(fCenter.value);
                });
            }).catch((err) => ctx.setMsg(err.message, 'error'));
        }

        function updateNodeVisibility() {
            fNodeWrap.hidden = fCat.value !== '合同款';
            if (fNodeWrap.hidden) fNode.value = '';
        }
        fCat.addEventListener('change', updateNodeVisibility);
        updateNodeVisibility();
        CraForm.autoGrow(body);
        fContent.focus();
        if (typeof o.onUndo === 'function') {
            addModalUndo(ctx, { onUndo: o.onUndo, title: o.undoTitle });
        }

        return async () => {
            if (needsCenter && !fCenter.value) {
                ctx.setMsg('请选择中心', 'error');
                fCenter.focus();
                return;
            }
            if (!fDate.value) { ctx.setMsg('请选择付款日期', 'error'); fDate.focus(); return; }
            if (!fContent.value.trim()) { ctx.setMsg('请填写付款内容', 'error'); fContent.focus(); return; }
            const payload = {
                center_id: needsCenter ? Number(fCenter.value) : o.centerId,
                category: fCat.value,
                pay_date: fDate.value,
                content: fContent.value.trim(),
                amount: fAmount.value || 0,
                oa_no: fOa.value.trim(),
                remark: fRemark.value.trim(),
                plan_node_id: fCat.value === '合同款' && fNode.value ? Number(fNode.value) : null,
            };
            ctx.disableSave(true);
            try {
                let resp;
                if (editing) {
                    resp = await api('PUT', '/api/expenses/' + o.record.id, payload);
                } else {
                    resp = await api('POST', '/api/projects/' + o.projectId + '/expenses', payload);
                }
                ctx.close();
                if (typeof o.onSaved === 'function') await o.onSaved(resp && resp.record);
            } catch (err) {
                ctx.setMsg(err.message, 'error');
                ctx.disableSave(false);
            }
        };
    });
}
