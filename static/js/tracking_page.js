/* 追踪与预警：项目层弹窗与中心层页面共用
   - 数据来源：项目层 /api/projects/<pid>/tracking；中心层 .../centers/<cid>/tracking
   - 列：类型 | 名称 | 中心（仅项目层） | 到期日 | 提醒日 | 操作
   - 可编辑：伦理年审 / 仪器设备 / 自定义追踪 / GCP；项目层新增三类
   - 只读预警：器械/药物有效期（进入提醒窗口才出现），点击行跳来源库存页
   状态圆点、提醒日编辑、表单见 tracking_shared.js */
(function () {
    const page = document.querySelector('.trk-page');
    if (!page) return;
    const PROJECT_ID = Number(page.dataset.project);
    const CENTER_ID = page.dataset.center ? Number(page.dataset.center) : null;
    const IS_CENTER = CENTER_ID !== null;
    const listEl = document.getElementById('trk-list');
    const countEl = document.getElementById('trk-count');
    const emptyEl = document.getElementById('trk-empty');

    let items = [];
    let centers = [];
    let selKind = '';

    const TYPE_META = {
        ethics:    { label: '伦理年审',   cls: 'ethics' },
        equipment: { label: '仪器设备',   cls: 'equipment' },
        custom:    { label: '自定义追踪', cls: 'custom' },
        gcp:       { label: 'GCP有效期',  cls: 'gcp' },
        inventory: { label: '器械/药物', cls: 'equipment' },
    };
    const KIND_ORDER = ['ethics', 'equipment', 'custom', 'gcp', 'inventory'];

    function buildRow(item) {
        const tr = document.createElement('tr');
        tr.className = 'cd-row' + (item.readonly ? ' trk-row--readonly' : '');
        const meta = TYPE_META[item.kind] || TYPE_META.custom;

        const typeTd = document.createElement('td');
        typeTd.className = 'cd-cell trk-type-cell';
        typeTd.innerHTML = '<span class="tk-type tk-type--' + meta.cls + '">' + meta.label + '</span>';

        const nameTd = document.createElement('td');
        nameTd.className = 'cd-cell trk-name-cell';
        nameTd.dataset.tip = item.title || '';
        nameTd.setAttribute('data-tip-overflow', '');
        let nameHtml = kit.cellText(item.title);
        if (item.kind === 'custom' && item.is_public) {
            nameHtml += '<span class="trk-public-badge" data-tip="全项目公共追踪">公共</span>';
        }
        nameTd.innerHTML = nameHtml;

        const dueTd = document.createElement('td');
        dueTd.className = 'cd-cell trk-due-cell';
        dueTd.innerHTML = kit.dueCell(item.due_date, item.reminder_days);

        const remTd = document.createElement('td');
        remTd.className = 'cd-cell trk-rem-cell';
        remTd.innerHTML = '<span class="trk-rem-val">提前 ' + (item.reminder_days || 0) + ' 天</span>';
        if (!item.readonly) kit.bindReminderEdit(remTd, item);

        const opTd = document.createElement('td');
        opTd.className = 'cd-cell trk-op-col';
        if (item.readonly) {
            const link = document.createElement('a');
            link.className = 'btn btn-link btn-sm cm-act-btn';
            link.textContent = '查看';
            link.href = item.url;
            opTd.appendChild(link);
        } else {
            const editBtn = document.createElement('span');
            editBtn.className = 'btn btn-link btn-sm cm-act-btn';
            editBtn.textContent = '编辑';
            editBtn.addEventListener('click', (e) => { e.stopPropagation(); openEditForm(item); });
            const delBtn = document.createElement('span');
            delBtn.className = 'btn btn-link btn-sm cm-act-btn cm-act-btn--danger';
            delBtn.textContent = '删除';
            armButton(delBtn, async () => {
                try {
                    if (item.kind === 'gcp') await api('DELETE', '/api/investigators/' + item.investigator_id);
                    else if (item.kind === 'ethics') await api('DELETE', '/api/ethics-reviews/' + item.id);
                    else if (item.kind === 'equipment') await api('DELETE', '/api/equipment/' + item.id);
                    else await api('DELETE', '/api/custom/' + item.id);
                    await load();
                } catch (err) { alert(err.message); render(); }
            }, '确认删除');
            opTd.append(editBtn, delBtn);
        }
        opTd.addEventListener('click', (e) => e.stopPropagation());

        tr.append(typeTd, nameTd);
        if (!IS_CENTER) {
            const centerTd = document.createElement('td');
            centerTd.className = 'cd-cell trk-center-cell';
            centerTd.textContent = item.center_no
                ? item.center_no + '中心' + (item.center_name ? ' · ' + item.center_name : '')
                : '全项目';
            centerTd.dataset.tip = centerTd.textContent;
            centerTd.setAttribute('data-tip-overflow', '');
            tr.appendChild(centerTd);
        }
        tr.append(dueTd, remTd, opTd);
        if (item.readonly) {
            tr.addEventListener('click', () => { location.href = item.url; });
        } else {
            tr.addEventListener('click', () => openEditForm(item));
        }
        return tr;
    }

    function render() {
        const list = items.filter((it) => !selKind || it.kind === selKind);
        listEl.innerHTML = '';
        list.forEach((it) => listEl.appendChild(buildRow(it)));
        emptyEl.hidden = list.length > 0;
        countEl.textContent = list.length ? '共 ' + list.length + ' 条记录' : '';
    }

    async function load() {
        const url = IS_CENTER
            ? '/api/projects/' + PROJECT_ID + '/centers/' + CENTER_ID + '/tracking'
            : '/api/projects/' + PROJECT_ID + '/tracking';
        const data = await api('GET', url);
        items = data.items || [];
        const cdata = await api('GET', '/api/projects/' + PROJECT_ID + '/centers');
        centers = (cdata.centers || []).map((c) => ({ id: c.id, center_no: c.center_no, center_name: c.center_name }));
        render();
    }

    const kit = createTrackingKit({
        projectId: PROJECT_ID,
        getCenters: () => centers,
        defaultCenterId: CENTER_ID,
        reload: load,
        render,
    });

    function openEditForm(item) {
        if (item.kind === 'gcp') { kit.openGcpForm(item); return; }
        if (item.kind === 'ethics') kit.openEthicsForm(item);
        else if (item.kind === 'equipment') kit.openEquipmentForm(item);
        else kit.openCustomForm(item);
    }

    /* ---------------- 事件绑定 ---------------- */
    document.querySelectorAll('.trk-add-card').forEach((btn) => {
        btn.addEventListener('click', () => {
            const kind = btn.dataset.kind;
            if (kind === 'ethics') kit.openEthicsForm(null);
            else if (kind === 'equipment') kit.openEquipmentForm(null);
            else kit.openCustomForm(null);
        });
    });

    /* 项目层弹窗打开 / 快捷新增保存后刷新 */
    document.addEventListener('mgmt:open', (e) => {
        if (!e.detail) return;
        const key = e.detail.key;
        if (key === 'tracking' || key === 'ethics' || key === 'equipment' || key === 'custom') {
            load().catch((err) => setMsg(countEl, err.message, 'error'));
        }
    });
    document.addEventListener('quick:saved', (e) => {
        if (!e.detail) return;
        const m = e.detail.module;
        if (m === 'ethics' || m === 'equipment' || m === 'custom') {
            load().catch((err) => setMsg(countEl, err.message, 'error'));
        }
    });

    /* ---------- 类型筛选（单选） ---------- */
    const kindSel = document.getElementById('trk-kind-filter');
    KIND_ORDER.forEach((kind) => {
        const opt = document.createElement('option');
        opt.value = kind;
        opt.textContent = TYPE_META[kind].label;
        kindSel.appendChild(opt);
    });
    kindSel.addEventListener('change', () => { selKind = kindSel.value; render(); });

    load().catch((err) => setMsg(countEl, err.message, 'error'));
})();
