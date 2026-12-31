/* 中心内部页：研究者信息 / 机构伦理 / 挂载 三个 TAB 的增删改查
   新增 / 编辑均走居中弹窗；删除两次点击确认 */
(function () {
    const page = document.querySelector('.center-detail-page');
    if (!page) return;
    const CENTER_ID = Number(page.dataset.center);

    /* ---------- TAB 切换 ---------- */
    const tabs = page.querySelectorAll('.cd-tab');
    const panels = page.querySelectorAll('.cd-tab-panel');
    tabs.forEach((tab) => {
        tab.addEventListener('click', () => {
            const key = tab.dataset.tab;
            tabs.forEach((t) => t.classList.toggle('active', t === tab));
            panels.forEach((p) => p.classList.toggle('active', p.dataset.panel === key));
        });
    });

    /* ---------- 三个 TAB 的配置 ---------- */
    const TABS = {
        investigators: {
            apiList: '/api/centers/' + CENTER_ID + '/investigators',
            apiCreate: '/api/centers/' + CENTER_ID + '/investigators',
            apiUpdate: (id) => '/api/investigators/' + id,
            apiDelete: (id) => '/api/investigators/' + id,
            listEl: document.getElementById('investigators-list'),
            countEl: document.getElementById('inv-count'),
            emptyText: '暂无研究者，点击上方「新增研究者」添加',
            title: '研究者',
            fields: [
                { key: 'name', label: '姓名', ph: '姓名', required: true, full: true },
                { key: 'role', label: '职能', ph: '如 主要研究者', full: true },
                { key: 'phone', label: '电话', ph: '联系电话' },
                { key: 'email', label: '邮箱', ph: '电子邮箱' },
                { key: 'auth_date', label: '授权日期', ph: 'YYYY-MM-DD', type: 'date' },
                { key: 'gcp_expiry', label: 'GCP有效期', ph: 'YYYY-MM-DD', type: 'date' },
                { key: 'reminder_days', label: '提醒日', ph: '提前N天', type: 'number' },
                { key: 'remark', label: '备注', ph: '其他补充信息', full: true },
            ],
        },
        ethics: {
            apiList: '/api/centers/' + CENTER_ID + '/ethics',
            apiCreate: '/api/centers/' + CENTER_ID + '/ethics',
            apiUpdate: (id) => '/api/ethics/' + id,
            apiDelete: (id) => '/api/ethics/' + id,
            listEl: document.getElementById('ethics-list'),
            countEl: document.getElementById('eth-count'),
            emptyText: '暂无联系人，点击上方「新增联系人」添加',
            title: '联系人',
            fields: [
                { key: 'name', label: '姓名', ph: '姓名', required: true, full: true },
                { key: 'position', label: '职能/职位', ph: '如 伦理秘书', full: true },
                { key: 'phone', label: '电话', ph: '联系电话' },
                { key: 'email', label: '邮箱', ph: '电子邮箱' },
                { key: 'remark', label: '备注', ph: '负责事项 / 联系说明', full: true },
            ],
        },
        mounts: {
            apiList: '/api/centers/' + CENTER_ID + '/mounts',
            apiCreate: '/api/centers/' + CENTER_ID + '/mounts',
            apiUpdate: (id) => '/api/mounts/' + id,
            apiDelete: (id) => '/api/mounts/' + id,
            listEl: document.getElementById('mounts-list'),
            countEl: document.getElementById('mnt-count'),
            emptyText: '暂无挂载，点击上方「新增挂载」添加',
            title: '挂载',
            fields: [
                { key: 'title', label: '标题', ph: '如 伦理系统', required: true, full: true },
                { key: 'url', label: '网址', ph: '粘贴网址', full: true },
                { key: 'path', label: '文件/文件夹', ph: '粘贴文件夹完整路径', full: true },
            ],
        },
    };

    const state = {
        investigators: { items: [], keyword: '' },
        ethics: { items: [], keyword: '' },
        mounts: { items: [], keyword: '' },
    };

    /* GCP 有效期状态：>提醒日 绿 / ≤提醒日 黄 / 已过期红（阈值按该研究者 reminder_days） */
    function gcpStatus(val, remDays) {
        if (!val) return null;
        const d = new Date(val + 'T00:00:00');
        if (isNaN(d)) return null;
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const diff = Math.round((d - today) / 86400000);
        const rd = (remDays === 0 || remDays) ? remDays : 60;
        if (diff < 0) return { cls: 'gcp-dot--exp', tip: '已超期 ' + (-diff) + ' 天' };
        if (diff <= rd) return { cls: 'gcp-dot--warn', tip: '距离到期 ' + diff + ' 天' };
        return { cls: 'gcp-dot--ok', tip: '有效期剩余 ' + diff + ' 天' };
    }

    /* ---------- 弹窗（新增 / 编辑） ---------- */
    function openTabModal(key, item) {
        const cfg = TABS[key];
        const editing = !!item;
        openModal((editing ? '编辑' : '新增') + cfg.title, (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            let html = '<div class="ui-form ui-form--2">';
            cfg.fields.forEach((f) => {
                const value = editing
                    ? (item[f.key] == null ? '' : String(item[f.key]))
                    : (f.key === 'reminder_days' ? '60' : '');
                const input = f.type === 'date'
                    ? CraForm.date(f.key, value)
                    : '<input type="' + (f.type || 'text') + '" class="input input-sm" data-k="' +
                        esc(f.key) + '" placeholder="' + esc(f.ph || '') + '" value="' + esc(value) + '">';
                html += CraForm.field(f.label + (f.required ? ' *' : ''), input, f.full ? 'full' : '');
            });
            body.innerHTML = html + '</div>';

            const inputs = {};
            body.querySelectorAll('[data-k]').forEach((inp) => { inputs[inp.dataset.k] = inp; });
            const firstInp = body.querySelector('[data-k]');
            if (firstInp) firstInp.focus();

            return async () => {
                const payload = {};
                cfg.fields.forEach((f) => { payload[f.key] = inputs[f.key].value; });
                if (cfg.fields[0].required && !payload[cfg.fields[0].key].trim()) {
                    ctx.setMsg(cfg.fields[0].label + '不能为空', 'error');
                    inputs[cfg.fields[0].key].focus();
                    return;
                }
                ctx.disableSave(true);
                try {
                    if (editing) await api('PUT', cfg.apiUpdate(item.id), payload);
                    else await api('POST', cfg.apiCreate, payload);
                    ctx.close();
                    await load(key);
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ---------- 渲染：展示行 ---------- */
    function buildViewRow(key, item) {
        const cfg = TABS[key];
        const row = document.createElement('tr');
        row.className = 'cd-row';

        if (key === 'mounts') {
            const titleCell = document.createElement('td');
            titleCell.className = 'cd-cell cd-cell--title';
            titleCell.textContent = item.title;
            row.appendChild(titleCell);

            const contentCell = document.createElement('td');
            contentCell.className = 'cd-cell cd-cell--mounts';
            const hasUrl = !!item.url;
            const hasPath = !!item.path;
            if (hasUrl) {
                const a = document.createElement('a');
                a.className = 'mount-link mount-link--url';
                a.href = item.url;
                a.target = '_blank';
                a.rel = 'noopener';
                a.title = '打开网址：' + item.url;
                a.textContent = item.url;
                contentCell.appendChild(a);
            }
            if (hasPath) {
                const a = document.createElement('a');
                a.className = 'mount-link mount-link--path';
                a.href = '#';
                a.title = '在资源管理器中打开：' + item.path;
                a.textContent = item.path;
                a.addEventListener('click', async (e) => {
                    e.preventDefault();
                    try { await api('POST', '/api/mounts/' + item.id + '/open'); }
                    catch (err) { alert(err.message); }
                });
                contentCell.appendChild(a);
            }
            if (!hasUrl && !hasPath) {
                const span = document.createElement('span');
                span.className = 'cd-empty';
                span.textContent = '—';
                contentCell.appendChild(span);
            }
            row.appendChild(contentCell);
        } else {
            cfg.fields.forEach((f) => {
                const cell = document.createElement('td');
                cell.className = 'cd-cell cd-cell--' + f.key;
                const val = item[f.key];
                if (val || val === 0) {
                    cell.textContent = (f.key === 'reminder_days') ? '提前' + val + '天' : val;
                    if (f.key !== 'gcp_expiry') {
                        cell.dataset.tip = cell.textContent;
                        cell.setAttribute('data-tip-overflow', '');
                    }
                    if (f.key === 'gcp_expiry') {
                        const st = gcpStatus(val, item.reminder_days);
                        if (st) {
                            const dot = document.createElement('span');
                            dot.className = 'gcp-dot ' + st.cls;
                            dot.dataset.tip = st.tip;
                            if (st.cls === 'gcp-dot--exp') dot.dataset.tipTone = 'danger';
                            else if (st.cls === 'gcp-dot--warn') dot.dataset.tipTone = 'warn';
                            cell.appendChild(dot);
                        }
                    }
                } else {
                    cell.innerHTML = '<span class="cd-empty">—</span>';
                }
                row.appendChild(cell);
            });
        }

        const actCell = document.createElement('td');
        actCell.className = 'cd-cell cd-cell--actions';
        const editBtn = document.createElement('button');
        editBtn.className = 'btn btn-ghost btn-sm';
        editBtn.textContent = '编辑';
        const delBtn = document.createElement('button');
        delBtn.className = 'btn btn-ghost btn-sm ct-del';
        delBtn.textContent = '删除';
        actCell.appendChild(editBtn);
        actCell.appendChild(delBtn);
        row.appendChild(actCell);

        CraTable.bindEditRow(row, () => openTabModal(key, item),
            '编辑' + cfg.title + '：' + (item[cfg.fields[0].key] || ''));
        editBtn.addEventListener('click', () => openTabModal(key, item));
        armButton(delBtn, async () => {
            await api('DELETE', cfg.apiDelete(item.id));
            await load(key);
        }, '确认删除');

        return row;
    }

    /* ---------- 渲染整个列表 ---------- */
    function render(key) {
        const cfg = TABS[key];
        const st = state[key];
        cfg.listEl.innerHTML = '';

        const searchKey = cfg.fields[0].key;
        const items = st.keyword
            ? st.items.filter((it) => String(it[searchKey] || '').toLowerCase().includes(st.keyword))
            : st.items;
        items.forEach((item) => {
            cfg.listEl.appendChild(buildViewRow(key, item));
        });

        cfg.countEl.textContent = st.items.length ? '共 ' + st.items.length + ' 条' : '';
    }

    /* ---------- 加载数据 ---------- */
    async function load(key) {
        const cfg = TABS[key];
        const data = await api('GET', cfg.apiList);
        state[key].items = data.items || [];
        render(key);
    }

    /* ---------- 新增按钮 ---------- */
    page.querySelectorAll('.cd-add').forEach((btn) => {
        btn.addEventListener('click', () => openTabModal(btn.dataset.tab, null));
    });

    /* ---------- 快捷搜索 ---------- */
    page.querySelectorAll('.cd-search').forEach((inp) => {
        inp.addEventListener('input', () => {
            const key = inp.dataset.tab;
            state[key].keyword = inp.value.trim().toLowerCase();
            render(key);
        });
    });

    /* ---------- 初始化 ---------- */
    load('investigators').catch((err) => setMsg(TABS.investigators.countEl, err.message, 'error'));
    load('ethics').catch((err) => setMsg(TABS.ethics.countEl, err.message, 'error'));
    load('mounts').catch((err) => setMsg(TABS.mounts.countEl, err.message, 'error'));
})();
