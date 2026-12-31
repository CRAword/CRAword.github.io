/* 项目页外壳：左栏中心列表（⋯ 编辑 / 删除、新增中心）＋ 左栏底部功能入口
   ＋ 项目配置弹窗 ＋ 各入口计数刷新。任意项目页共用（受试者详情页无左栏）。 */
(function () {
    const leftRail = document.getElementById('nw-left');
    if (!leftRail) return;
    const PROJECT_ID = Number(leftRail.dataset.project);
    const TAB_KEY = 'nwCenterTab:' + PROJECT_ID;

    /* ---------- 中心行「⋯」菜单：编辑 / 归档 / 删除 ---------- */
    const rowMenu = document.getElementById('nw-row-menu');
    let menuRow = null;

    function closeRowMenu() {
        if (!rowMenu) return;
        rowMenu.hidden = true;
        menuRow = null;
    }

    function openRowMenu(btn, row) {
        menuRow = row;
        const archived = row.getAttribute('data-archived') === '1';
        rowMenu.querySelectorAll('[data-act]').forEach(function (item) {
            const act = item.dataset.act;
            item.hidden = archived ? (act !== 'restore' && act !== 'del') : (act === 'restore');
        });
        rowMenu.hidden = false;
        const r = btn.getBoundingClientRect();
        const top = r.bottom + 6 + rowMenu.offsetHeight > window.innerHeight
            ? r.top - rowMenu.offsetHeight - 6
            : r.bottom + 6;
        const left = Math.max(8, Math.min(r.right - rowMenu.offsetWidth, window.innerWidth - rowMenu.offsetWidth - 8));
        rowMenu.style.top = top + 'px';
        rowMenu.style.left = left + 'px';
    }

    document.querySelectorAll('.nw-act-more').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            const row = btn.closest('.nw-center-row');
            if (!row || !rowMenu) return;
            if (!rowMenu.hidden && menuRow === row) {
                closeRowMenu();
                return;
            }
            openRowMenu(btn, row);
        });
    });

    if (rowMenu) {
        rowMenu.addEventListener('click', function (e) {
            const item = e.target.closest('.nw-row-menu-item');
            if (!item || !menuRow) return;
            const row = menuRow;
            closeRowMenu();
            if (item.dataset.act === 'edit') openCenterEdit(row);
            else if (item.dataset.act === 'archive') archiveCenter(row);
            else if (item.dataset.act === 'restore') restoreCenter(row);
            else if (item.dataset.act === 'del') deleteCenter(row);
        });
        document.addEventListener('click', function (e) {
            if (!e.target.closest('#nw-row-menu')) closeRowMenu();
        });
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') closeRowMenu();
        });
        window.addEventListener('scroll', closeRowMenu, true);
        window.addEventListener('resize', closeRowMenu);
    }

    /* ---------- 编辑：打开编辑弹窗（与中心页同一套字段）；保存后由 center 变更事件统一回填本行 ---------- */
    function openCenterEdit(row) {
        openCenterForm(PROJECT_ID, {
            id: Number(row.getAttribute('data-id')),
            center_no: row.getAttribute('data-no') || '',
            center_name: row.getAttribute('data-cname') || '',
            pi_name: row.getAttribute('data-pi') || '',
            planned: row.getAttribute('data-planned') || '',
            start_date: row.getAttribute('data-start') || '',
            end_date: row.getAttribute('data-end') || '',
        });
    }

    /* ---------- 归档：历史数据保留只读，成功后进入已归档列表 ---------- */
    function archiveCenter(row) {
        const name = row.getAttribute('data-cname') || '该中心';
        openModal('归档中心', function (body, ctx) {
            ctx.saveBtn.textContent = '确认归档';
            body.innerHTML =
                '<div class="ui-form">' +
                '<p>确定归档中心「' + esc(name) + '」？</p>' +
                '<div class="form-hint">归档后将不再计入项目默认统计和追踪，历史数据保留为只读；可随时恢复，不会进入回收站。</div>' +
                '</div>';
            return async function () {
                ctx.disableSave(true);
                try {
                    await api('POST', '/api/centers/' + row.getAttribute('data-id') + '/archive');
                    ctx.close();
                    sessionStorage.setItem(TAB_KEY, 'archived');
                    location.reload();
                } catch (err) {
                    ctx.setMsg(err.message || '归档失败', 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ---------- 恢复：已归档中心回到进行中列表 ---------- */
    function restoreCenter(row) {
        api('POST', '/api/centers/' + row.getAttribute('data-id') + '/unarchive')
            .then(function () {
                sessionStorage.setItem(TAB_KEY, 'active');
                location.reload();
            })
            .catch(function (err) { alert(err.message || '恢复失败'); });
    }

    /* ---------- 删除：确认后进回收站（软删除） ---------- */
    async function deleteCenter(row) {
        const name = row.getAttribute('data-cname') || '该中心';
        const ok = await confirmDelete({
            title: '删除中心？',
            message: '中心「' + name + '」及其受试者与记录将进入回收站，可随时恢复。',
            confirmText: '确认删除',
        });
        if (!ok) return;
        fetch('/api/centers/' + row.getAttribute('data-id'), { method: 'DELETE' })
            .then(function (r) { return r.json(); })
            .then(function (d) {
                if (d.ok) location.reload();
                else alert(d.msg || '删除失败');
            })
            .catch(function () { alert('网络错误，删除失败'); });
    }

    /* ---------- 进行中 / 已归档页签 ---------- */
    const tabBar = document.getElementById('nw-center-tabs');
    const tabLists = {
        active: document.getElementById('nw-center-list-active'),
        archived: document.getElementById('nw-center-list-archived'),
    };

    function setCenterTab(tab) {
        tab = tab === 'archived' ? 'archived' : 'active';
        sessionStorage.setItem(TAB_KEY, tab);
        tabBar.querySelectorAll('[data-tab]').forEach(function (btn) {
            btn.classList.toggle('is-on', btn.dataset.tab === tab);
        });
        Object.keys(tabLists).forEach(function (key) {
            if (tabLists[key]) tabLists[key].hidden = key !== tab;
        });
        const add = document.getElementById('nw-add-center');
        if (add) add.hidden = tab === 'archived';
    }

    if (tabBar) {
        tabBar.addEventListener('click', function (e) {
            const btn = e.target.closest('[data-tab]');
            if (btn) setCenterTab(btn.dataset.tab);
        });
        setCenterTab(sessionStorage.getItem(TAB_KEY));
    }

    /* ---------- 新增中心：保存后刷新本页让列表与计数同步 ---------- */
    const addCenter = document.getElementById('nw-add-center');
    if (addCenter) {
        addCenter.addEventListener('click', function () {
            openCenterForm(PROJECT_ID, null, function () { location.reload(); });
        });
    }

    /* ---------- 左栏底部「追踪与预警」：打开管理弹窗 ---------- */
    function openMgmt(key) {
        const mask = document.getElementById('mgmt-' + key + '-mask');
        if (!mask) return;
        mask.hidden = false;
        document.dispatchEvent(new CustomEvent('mgmt:open', { detail: { key: key } }));
    }
    document.querySelectorAll('.nw-left [data-mgmt]').forEach(function (btn) {
        btn.addEventListener('click', function () { openMgmt(btn.dataset.mgmt); });
    });
    /* 首页待办「处理」跳转：/subjects#mgmt=tracking 直接打开追踪弹窗（旧单模块锚点一并收口） */
    const hashRaw = (location.hash.match(/^#mgmt=(ethics|equipment|custom|tracking|screen_fail)$/) || [])[1];
    const hashMgmt = hashRaw && hashRaw !== 'screen_fail' ? 'tracking' : hashRaw;
    if (hashMgmt) window.addEventListener('load', function () { openMgmt(hashMgmt); }, { once: true });

    /* ---------- 项目配置弹窗：左栏底部入口 ---------- */
    const stModal = document.getElementById('st-modal');
    const stOpen = document.getElementById('nw-settings-open');
    function notifySettingsTab(tab) {
        if (tab) document.dispatchEvent(new CustomEvent('settings:tab', { detail: { tab: tab } }));
    }
    if (stModal && stOpen) {
        const stClose = document.getElementById('st-close');
        stOpen.addEventListener('click', function () {
            stModal.hidden = false;
            const active = stModal.querySelector('.st-tabs .cd-tab.active');
            notifySettingsTab(active ? active.dataset.tab : '');
        });
        stClose.addEventListener('click', function () { stModal.hidden = true; });
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && !stModal.hidden && !document.querySelector('.ov-modal-mask')) {
                stModal.hidden = true;
            }
        });
        /* 旧「邮件发送记录」地址 / 首页跳转：?settings=mail-log 打开设置并切到对应页签 */
        const settingsTab = new URLSearchParams(location.search).get('settings');
        if (settingsTab) {
            window.addEventListener('load', function () {
                stModal.hidden = false;
                const btn = stModal.querySelector('.st-tabs .cd-tab[data-tab="' + settingsTab + '"]');
                if (btn) btn.click();
                const params = new URLSearchParams(location.search);
                params.delete('settings');
                history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params : ''));
            }, { once: true });
        }
    }

    /* ---------- 左栏底部入口计数：只显示数字，完整「共 N 条」放在悬停提示 ---------- */
    function getJSON(url) {
        return fetch(url).then(function (r) { return r.json(); });
    }
    function setCnt(id, n, unit) {
        const el = document.getElementById(id);
        if (!el) return;
        el.textContent = n > 0 ? String(n) : '';
        if (n > 0) el.dataset.tip = '共 ' + n + ' ' + unit;
        else delete el.dataset.tip;
    }
    function refreshCounts() {
        getJSON('/api/projects/' + PROJECT_ID + '/tracking')
            .then(function (d) { setCnt('nw-cnt-tracking', (d.items || []).length, '条'); })
            .catch(function () {});
    }
    refreshCounts();

    let refreshTimer = null;
    function scheduleRefresh() {
        if (refreshTimer) clearTimeout(refreshTimer);
        refreshTimer = setTimeout(refreshCounts, 120);
    }
    document.addEventListener('mgmt:close', scheduleRefresh);
    document.addEventListener('quick:saved', scheduleRefresh);
    document.addEventListener('entity:changed', function (e) {
        const ds = (e.detail && e.detail.domains) || [];
        if (ds.indexOf('tracker') >= 0 || ds.indexOf('center') >= 0) scheduleRefresh();
    });
})();