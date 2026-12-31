/* 项目内中心管理弹窗：中心卡片列表 + 进行中 / 已归档页签；
   编辑保存按 center 变更事件就地重绘本弹窗与左栏中心行，新增/归档/删除后整页刷新并回到本弹窗 */
(function () {
    const page = document.querySelector('.centers-page');
    if (!page) return;
    const PROJECT_ID = Number(page.dataset.project);
    const listEl = document.getElementById('centers-list');
    const countEl = document.getElementById('centers-count');
    const emptyEl = document.getElementById('centers-empty');
    const addBtn = document.getElementById('center-add');
    const TAB_KEY = 'ctCenterTab';

    let activeCenters = [];
    let archivedCenters = [];
    let tab = sessionStorage.getItem(TAB_KEY) === 'archived' ? 'archived' : 'active';

    /* 数据变更后整页刷新：左栏与弹窗同时拿到最新数据，刷新后按 ?sheet=centers 重新打开本弹窗 */
    function refreshSheet() {
        sessionStorage.setItem(TAB_KEY, tab);
        const url = new URL(location.href);
        url.searchParams.set('sheet', 'centers');
        location.href = url.toString();
    }

    function confirmArchive(c) {
        openModal('归档中心', (body, ctx) => {
            ctx.saveBtn.textContent = '确认归档';
            body.innerHTML =
                '<div class="ui-form">' +
                '<p>确定归档中心「' + esc(c.center_name || c.center_no) + '」？</p>' +
                '<div class="form-hint">归档后将不再计入项目默认统计和追踪，历史数据保留为只读；可随时恢复，不会进入回收站。</div>' +
                '</div>';
            return async () => {
                ctx.disableSave(true);
                try {
                    await api('POST', '/api/centers/' + c.id + '/archive');
                    ctx.close();
                    tab = 'archived';
                    refreshSheet();
                } catch (err) {
                    ctx.setMsg(err.message || '归档失败', 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ---------- 展示卡片 ---------- */
    function buildViewCard(c) {
        const issue = c.gcp_issue_count || 0;
        const archived = !!c.archived_at;
        const card = document.createElement('div');
        card.className = 'card center-card' + (archived ? ' center-card--archived' : '');
        card.innerHTML =
            '<span class="center-no">' + esc(c.center_no) + '</span>' +
            '<a class="center-name" href="/project/' + PROJECT_ID + '/centers/' + c.id + '">' + esc(c.center_name) + '</a>' +
            (archived ? '<span class="center-archived-badge" data-tip="归档时间：' + esc(c.archived_at) + '；历史数据只读，可恢复" data-tip-tone="warn">已归档 · 只读</span>' : '') +
            '<div class="center-col center-col--pi"><span class="col-label">PI名称</span>' +
            '  <span class="col-value" data-tip="' + esc(c.pi_name || '') + '" data-tip-overflow>' +
            (c.pi_name ? esc(c.pi_name) : '<span class="col-empty">—</span>') + '</span></div>' +
            '<div class="center-col center-col--num"><span class="col-label">计划入组</span>' +
            '  <span class="col-value">' + (c.planned == null ? '<span class="col-empty">—</span>' : esc(c.planned)) + '</span></div>' +
            '<div class="center-col center-col--num"><span class="col-label">已入组</span><span class="col-value">' + (c.enrolled == null ? 0 : esc(c.enrolled)) + '</span></div>' +
            '<div class="center-col center-col--num"><span class="col-label">问题</span>' +
            '  <span class="col-value' + (issue > 0 ? ' center-issue--warn' : '') + '">' + issue + '</span></div>' +
            '<div class="center-col center-col--date"><span class="col-label">启动时间</span>' +
            '  <span class="col-value">' + (c.start_date ? esc(c.start_date) : '<span class="col-empty">—</span>') + '</span></div>' +
            '<div class="center-col center-col--date"><span class="col-label">结束时间</span>' +
            '  <span class="col-value">' + (c.end_date ? esc(c.end_date) : '<span class="col-empty">—</span>') + '</span></div>' +
            '<div class="center-actions">' +
            (archived
                ? '<button class="btn btn-ghost btn-sm ct-restore">恢复为进行中</button>'
                : '<button class="btn btn-ghost btn-sm ct-edit">编辑</button>' +
                  '<button class="btn btn-ghost btn-sm ct-archive">归档</button>') +
            '  <button class="btn btn-ghost btn-sm ct-del">删除</button>' +
            '</div>';

        if (archived) {
            card.querySelector('.ct-restore').addEventListener('click', async (e) => {
                const btn = e.currentTarget;
                btn.disabled = true;
                try {
                    await api('POST', '/api/centers/' + c.id + '/unarchive');
                    tab = 'active';
                    refreshSheet();
                } catch (err) {
                    btn.disabled = false;
                    setMsg(countEl, err.message, 'error');
                }
            });
        } else {
            card.querySelector('.ct-edit').addEventListener('click', () => openCenterForm(PROJECT_ID, c));
            card.querySelector('.ct-archive').addEventListener('click', () => confirmArchive(c));
        }

        /* 删除：居中确认，删后进回收站 */
        card.querySelector('.ct-del').addEventListener('click', async () => {
            const ok = await confirmDeleteWithImpact({
                table: 'centers',
                ids: [c.id],
                title: '删除中心？',
                lead: '中心「' + (c.center_name || c.center_no) + '」及其受试者与记录将进入回收站，可随时恢复。',
                confirmText: '确认删除',
            });
            if (!ok) return;
            try {
                await api('DELETE', '/api/centers/' + c.id);
                refreshSheet();
            } catch (err) {
                setMsg(countEl, err.message, 'error');
            }
        });

        return card;
    }

    function render() {
        const centers = tab === 'archived' ? archivedCenters : activeCenters;
        document.querySelectorAll('#centers-tabs [data-tab]').forEach((btn) => {
            btn.classList.toggle('is-on', btn.dataset.tab === tab);
        });
        addBtn.hidden = tab === 'archived';
        listEl.innerHTML = '';
        emptyEl.hidden = centers.length > 0;
        emptyEl.querySelector('.empty-title').textContent = tab === 'archived' ? '暂无归档中心' : '暂无中心';
        emptyEl.querySelector('.empty-sub').textContent = tab === 'archived'
            ? '归档中心可恢复为进行中，或单独删除'
            : '点击右上角「新增中心」添加第一家中心';
        centers.forEach((c) => listEl.appendChild(buildViewCard(c)));
        countEl.textContent = centers.length
            ? (tab === 'archived' ? '当前 ' + centers.length + ' 家归档中心' : '共 ' + centers.length + ' 家中心')
            : '';
    }

    async function load() {
        const results = await Promise.all([
            api('GET', '/api/projects/' + PROJECT_ID + '/centers'),
            api('GET', '/api/projects/' + PROJECT_ID + '/centers?archived=1'),
        ]);
        activeCenters = results[0].centers || [];
        archivedCenters = results[1].centers || [];
        document.getElementById('centers-active-count').textContent = activeCenters.length;
        document.getElementById('centers-archived-count').textContent = archivedCenters.length;
        render();
    }

    /* 中心号/名称修改：按 center 变更事件重取本弹窗列表；新增/归档/删除仍整页刷新左栏 */
    document.addEventListener('entity:changed', (e) => {
        const detail = e.detail || {};
        if ((detail.domains || []).indexOf('center') < 0) return;
        if (detail.method !== 'PUT' || !/\/api\/centers\/\d+$/.test(String(detail.url || ''))) return;
        load().catch((err) => setMsg(countEl, err.message, 'error'));
    });

    document.getElementById('centers-tabs').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-tab]');
        if (!btn) return;
        tab = btn.dataset.tab === 'archived' ? 'archived' : 'active';
        sessionStorage.setItem(TAB_KEY, tab);
        render();
    });
    addBtn.addEventListener('click', () => openCenterForm(PROJECT_ID, null, refreshSheet));

    load().catch((err) => setMsg(countEl, err.message, 'error'));
})();
