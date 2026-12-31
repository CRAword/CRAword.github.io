/* 项目资料：项目配置统一维护；项目层与中心层分别速查，中心范围由服务端过滤。 */
(function () {
    const manager = document.getElementById('pm-page');

    function dateOnly(value) {
        return value ? String(value).slice(0, 10) : '';
    }

    function compactText(value) {
        return String(value || '').replace(/\s+/g, ' ').trim();
    }

    function highlighted(text, query) {
        const source = String(text || '');
        const keyword = String(query || '').trim();
        if (!keyword) return esc(source);
        const lower = source.toLowerCase();
        const needle = keyword.toLowerCase();
        let cursor = 0;
        let index = lower.indexOf(needle, cursor);
        let html = '';
        while (index >= 0) {
            html += esc(source.slice(cursor, index)) + '<mark>' +
                esc(source.slice(index, index + keyword.length)) + '</mark>';
            cursor = index + keyword.length;
            index = lower.indexOf(needle, cursor);
        }
        return html + esc(source.slice(cursor));
    }

    /* ---------------- 项目配置：卡片列表与新增 / 编辑 / 删除 ---------------- */
    if (manager) {
        const projectId = Number(manager.dataset.project);
        const search = document.getElementById('pm-search');
        const count = document.getElementById('pm-count');
        const list = document.getElementById('pm-list');
        const empty = document.getElementById('pm-empty');
        const msg = document.getElementById('pm-msg');
        const centerSource = document.getElementById('pm-center-source');
        let items = [];
        let loaded = false;
        let loadSeq = 0;

        function summary(content) {
            const text = compactText(content);
            return text.length > 220 ? text.slice(0, 220) + '…' : text;
        }

        function render() {
            const query = search.value.trim().toLowerCase();
            const visible = query
                ? items.filter((item) =>
                    String(item.title || '').toLowerCase().includes(query) ||
                    String(item.content || '').toLowerCase().includes(query))
                : items;
            count.textContent = query ? '匹配 ' + visible.length + ' 条资料' : '共 ' + visible.length + ' 条资料';
            list.innerHTML = visible.map((item) =>
                '<article class="pm-card" data-id="' + item.id + '">' +
                '<div class="pm-card-head"><h3 class="pm-card-title">' + esc(item.title) + '</h3>' +
                '<span class="pm-card-scope">' + esc(item.center_label || '全项目') + '</span></div>' +
                '<p class="pm-card-summary">' + esc(summary(item.content)) + '</p>' +
                '<div class="pm-card-foot"><time>' + esc(dateOnly(item.updated_at || item.created_at)) + '</time>' +
                '<div class="pm-card-actions">' +
                '<button class="btn btn-ghost btn-sm" type="button" data-action="edit">编辑</button>' +
                '<button class="btn btn-ghost btn-sm pm-delete" type="button" data-action="delete">删除</button>' +
                '</div></div></article>'
            ).join('');
            empty.hidden = visible.length > 0;
            empty.querySelector('.empty-title').textContent = query ? '没有匹配的资料' : '暂无项目资料';
            empty.querySelector('.empty-sub').textContent = query
                ? '调整标题或正文关键字后继续搜索'
                : '点击「新增资料」记录全项目或中心工作资料';
        }

        async function load() {
            const seq = ++loadSeq;
            try {
                const data = await api('GET', '/api/projects/' + projectId + '/materials');
                if (seq !== loadSeq) return;
                items = data.items || [];
                loaded = true;
                setMsg(msg, '', '');
                render();
            } catch (err) {
                if (seq === loadSeq) setMsg(msg, err.message || '资料加载失败', 'error');
            }
        }

        function centerOptions(selected) {
            return Array.from(centerSource.options).map((option) => {
                const value = String(option.value);
                const on = value === String(selected == null ? '' : selected);
                return '<option value="' + esc(value) + '"' + (on ? ' selected' : '') + '>' +
                    esc(option.textContent) + '</option>';
            }).join('');
        }

        function openForm(item) {
            const editing = !!item;
            const current = item || { center_id: null, title: '', content: '' };
            openModal(editing ? '编辑资料' : '新增资料', (body, ctx) => {
                body.closest('.ov-modal').classList.add('pm-edit-modal');
                body.innerHTML =
                    '<div class="ui-form ui-form--1 pm-form">' +
                    '<label class="ui-field"><span class="ui-field-label">资料归属</span>' +
                    '<select class="input input-sm" id="pm-form-center">' + centerOptions(current.center_id) + '</select></label>' +
                    '<label class="ui-field"><span class="ui-field-label">标题</span>' +
                    '<input class="input input-sm" id="pm-form-title" type="text" maxlength="200" required ' +
                    'placeholder="填写资料标题" value="' + esc(current.title) + '"></label>' +
                    '<label class="ui-field"><span class="ui-field-label">资料内容</span>' +
                    '<textarea class="input" id="pm-form-content" rows="16" maxlength="50000" required ' +
                    'placeholder="填写完整正文，段落换行会原样保留">' + esc(current.content) + '</textarea></label>' +
                    '</div>';
                return async () => {
                    const centerId = document.getElementById('pm-form-center').value;
                    const title = document.getElementById('pm-form-title').value.trim();
                    const content = document.getElementById('pm-form-content').value.trim();
                    if (!title) { ctx.setMsg('请填写资料标题', 'error'); return; }
                    if (!content) { ctx.setMsg('请填写资料内容', 'error'); return; }
                    ctx.disableSave(true);
                    try {
                        await api(editing ? 'PUT' : 'POST',
                            '/api/projects/' + projectId + '/materials' + (editing ? '/' + item.id : ''),
                            { center_id: centerId || null, title: title, content: content });
                        ctx.close();
                        await load();
                    } catch (err) {
                        ctx.setMsg(err.message || '保存失败', 'error');
                        ctx.disableSave(false);
                    }
                };
            });
        }

        document.getElementById('pm-add').addEventListener('click', () => openForm(null));
        search.addEventListener('input', render);
        list.addEventListener('click', async (event) => {
            const button = event.target.closest('[data-action]');
            if (!button) return;
            const card = button.closest('.pm-card');
            const item = items.find((row) => String(row.id) === card.dataset.id);
            if (!item) return;
            if (button.dataset.action === 'edit') {
                openForm(item);
                return;
            }
            const ok = await confirmDelete({
                title: '删除资料？',
                message: '资料「' + item.title + '」将进入项目回收站，可随时恢复。',
                confirmText: '确认删除',
            });
            if (!ok) return;
            button.disabled = true;
            try {
                await api('DELETE', '/api/projects/' + projectId + '/materials/' + item.id);
                await load();
            } catch (err) {
                button.disabled = false;
                setMsg(msg, err.message || '删除失败', 'error');
            }
        });
        document.addEventListener('settings:tab', (event) => {
            if ((event.detail || {}).tab === 'materials') load();
        });
        if (manager.closest('.cd-tab-panel').classList.contains('active')) load();
    }

    /* ---------------- 资料速查：与档案速查一致的下拉选择和全文侧览 ---------------- */
    const box = document.querySelector('[data-materials-open]');
    if (!box) return;
    const PROJECT_ID = Number(box.dataset.project);
    const CENTER_ID = Number(box.dataset.center) || null;
    const input = box.querySelector('.crumb-quick-input');
    const menu = box.querySelector('.crumb-quick-menu');
    const shell = document.querySelector('.project-shell');
    let items = null;
    let loadPromise = null;
    let results = [];
    let activeIdx = -1;
    let peekEl = null;

    function notifyActivate() {
        document.dispatchEvent(new CustomEvent('quickopen:activate', { detail: { kind: 'material' } }));
    }

    function ensureLoaded() {
        if (items) return Promise.resolve();
        if (!loadPromise) {
            const centerQuery = CENTER_ID ? '?center_id=' + encodeURIComponent(CENTER_ID) : '';
            loadPromise = api('GET', '/api/projects/' + PROJECT_ID + '/materials' + centerQuery)
                .then((data) => { items = data.items || []; })
                .finally(() => { loadPromise = null; });
        }
        return loadPromise;
    }

    function openMenu() {
        menu.hidden = false;
        input.setAttribute('aria-expanded', 'true');
    }

    function closeMenu() {
        menu.hidden = true;
        input.setAttribute('aria-expanded', 'false');
        activeIdx = -1;
    }

    function setActive(index) {
        const buttons = [...menu.querySelectorAll('.pm-result')];
        if (!buttons.length) return;
        activeIdx = Math.max(0, Math.min(buttons.length - 1, index));
        buttons.forEach((button, i) => button.classList.toggle('is-active', i === activeIdx));
        buttons[activeIdx].scrollIntoView({ block: 'nearest' });
    }

    function resultSummary(item, query) {
        const content = String(item.content || '');
        const index = content.toLowerCase().indexOf(query.toLowerCase());
        if (index < 0) {
            const beginning = compactText(content.slice(0, 180));
            return esc(beginning) + (content.length > 180 ? '…' : '');
        }
        const start = Math.max(0, index - 60);
        const end = Math.min(content.length, index + query.length + 120);
        const snippet = (start > 0 ? '…' : '') + content.slice(start, end) + (end < content.length ? '…' : '');
        return highlighted(compactText(snippet), query);
    }

    function scopeShort(item) {
        const label = String(item.center_label || '全项目');
        const match = label.match(/^(\d+)中心/);
        return match ? match[1] + '中心' : label;
    }

    function renderMenu() {
        const query = input.value.trim();
        if (!query) {
            results = [];
            closeMenu();
            return;
        }
        if (!items) {
            menu.innerHTML = '<div class="sq-empty">正在加载…</div>';
            openMenu();
            return;
        }
        const needle = query.toLowerCase();
        results = items.filter((item) =>
            String(item.title || '').toLowerCase().includes(needle) ||
            String(item.content || '').toLowerCase().includes(needle));
        activeIdx = results.length ? 0 : -1;
        menu.innerHTML = results.length
            ? results.map((item, index) =>
                '<button type="button" class="pm-result' + (index === 0 ? ' is-active' : '') +
                '" data-id="' + item.id + '">' +
                '<span class="pm-result-head">' +
                '<span class="pm-result-title">' + highlighted(item.title, query) + '</span>' +
                '<span class="pm-result-meta">' + esc(scopeShort(item)) + '</span>' +
                '</span>' +
                '<span class="pm-result-summary">' + resultSummary(item, query) + '</span></button>').join('')
            : '<div class="sq-empty">没有匹配的资料</div>';
        openMenu();
    }

    function loadAndRender() {
        ensureLoaded().then(renderMenu).catch((err) => {
            results = [];
            activeIdx = -1;
            menu.innerHTML = '<div class="sq-empty">' + esc(err.message || '资料加载失败') + '</div>';
            openMenu();
        });
    }

    function ensurePeek() {
        if (peekEl) return peekEl;
        peekEl = document.createElement('aside');
        peekEl.className = 'pm-peek';
        peekEl.id = 'pm-peek';
        peekEl.hidden = true;
        peekEl.setAttribute('aria-label', '资料全文');
        peekEl.innerHTML =
            '<div class="pm-peek-head"><div class="pm-peek-top">' +
            '<span class="pm-peek-heading"></span>' +
            '<button type="button" class="icon-btn pm-peek-close" title="关闭（Esc）" aria-label="关闭资料全文">✕</button>' +
            '</div></div>' +
            '<div class="pm-peek-count"></div>' +
            '<div class="pm-peek-body pm-peek-body--full"></div>';
        peekEl.querySelector('.pm-peek-close').addEventListener('click', closePeek);
        shell.appendChild(peekEl);
        return peekEl;
    }

    function openPeek(item) {
        if (!shell) return;
        notifyActivate();
        closeMenu();
        const el = ensurePeek();
        el.querySelector('.pm-peek-heading').textContent = item.title;
        el.querySelector('.pm-peek-count').textContent =
            String(item.center_label || '全项目') + ' · 更新于 ' + dateOnly(item.updated_at || item.created_at);
        const body = el.querySelector('.pm-peek-body');
        body.innerHTML = '<article class="pm-full-text">' + esc(item.content) + '</article>';
        body.scrollTop = 0;
        el.hidden = false;
    }

    function closePeek() {
        if (peekEl) peekEl.hidden = true;
    }

    input.addEventListener('focus', () => {
        ensureLoaded().catch(() => {}).then(() => {
            if (input.value.trim()) renderMenu();
        });
    });
    input.addEventListener('input', () => {
        loadAndRender();
    });
    input.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActive(activeIdx + 1);
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActive(activeIdx - 1);
        } else if (event.key === 'Enter') {
            event.preventDefault();
            const pick = results[activeIdx] || results[0];
            if (pick) openPeek(pick);
        } else if (event.key === 'Escape') {
            if (!menu.hidden) {
                input.value = '';
                results = [];
                closeMenu();
            } else {
                closePeek();
            }
        }
    });
    menu.addEventListener('click', (event) => {
        const button = event.target.closest('.pm-result');
        if (!button) return;
        const pick = results.find((item) => String(item.id) === button.dataset.id);
        if (pick) openPeek(pick);
    });
    menu.addEventListener('mousemove', (event) => {
        const button = event.target.closest('.pm-result');
        if (!button) return;
        const buttons = [...menu.querySelectorAll('.pm-result')];
        setActive(buttons.indexOf(button));
    });
    document.addEventListener('click', (event) => {
        if (!box.contains(event.target)) closeMenu();
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && event.target !== input) closePeek();
    });
    document.addEventListener('quickopen:activate', (event) => {
        if ((event.detail || {}).kind === 'material') return;
        closeMenu();
        closePeek();
    });
    document.addEventListener('entity:changed', (event) => {
        const domains = (event.detail || {}).domains || [];
        if (!domains.includes('material')) return;
        items = null;
        results = [];
        closeMenu();
        closePeek();
    });
})();
