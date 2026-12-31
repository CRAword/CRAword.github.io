/* 项目记事（网页版）：全项目共享，左列表 + 右编辑，标题 + 自由正文，支持搜索/导出 Excel */
(function () {
    const modal = document.getElementById('notesModal');
    const overlay = document.getElementById('notesOverlay');
    if (!modal || !overlay) return;

    const pid = Number(modal.dataset.project);
    const projectName = modal.dataset.projectName || '项目';
    const $ = (id) => document.getElementById(id);
    const listEl = $('pn-list');
    const emptyEl = $('pn-empty');
    const countEl = $('pn-count');
    const searchEl = $('pn-search');
    const formEl = $('pn-editor-form');
    const editorEmptyEl = $('pn-editor-empty');
    const titleEl = $('pn-title');
    const contentEl = $('pn-content');
    const updatedEl = $('pn-updated');
    const saveBtn = $('pn-save');
    const deleteBtn = $('pn-delete');
    const addBtn = $('pn-add');
    const exportBtn = $('notesExport');
    const metaEl = $('notesMeta');
    const msgEl = $('notesMsg');

    let items = [];
    let activeId = null;
    let isNew = false;
    let dirty = false;
    let keyword = '';
    let msgTimer = null;

    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        })[c]);
    }

    function setMsg(text, isErr) {
        if (!msgEl) return;
        msgEl.textContent = text || '';
        msgEl.style.color = isErr ? 'var(--danger, #dc2626)' : '';
        clearTimeout(msgTimer);
        if (text) msgTimer = setTimeout(() => { msgEl.textContent = ''; }, 3500);
    }

    function fmtTime(ts) {
        const s = String(ts || '');
        return s ? s.slice(0, 16) : '';
    }

    function updateEntryCount(count) {
        document.querySelectorAll('#nw-cnt-notes, #co-cnt-notes').forEach((el) => {
            el.textContent = count > 0 ? String(count) : '';
        });
    }

    async function refreshEntryCount() {
        try {
            const data = await window.api('GET', '/api/projects/' + pid + '/note-items');
            updateEntryCount((data.items || []).length);
        } catch (e) { /* 计数失败不打扰页面 */ }
    }

    function filteredItems() {
        if (!keyword) return items;
        const kw = keyword.toLowerCase();
        return items.filter((it) => (it.title || '').toLowerCase().indexOf(kw) >= 0 ||
            (it.body || '').toLowerCase().indexOf(kw) >= 0);
    }

    function renderList() {
        const list = filteredItems();
        updateEntryCount(items.length);
        if (metaEl) metaEl.textContent = '共 ' + items.length + ' 条记事';
        if (countEl) {
            countEl.textContent = keyword
                ? '匹配 ' + list.length + ' / 共 ' + items.length + ' 条'
                : '共 ' + items.length + ' 条';
        }
        listEl.innerHTML = list.map((it) => {
            const active = !isNew && Number(it.id) === Number(activeId);
            const summary = (it.body || '').slice(0, 140);
            const dirtyMark = active && dirty ? '<span class="pn-item-dirty" title="有未保存修改">●</span>' : '';
            return '<button type="button" class="pn-item' + (active ? ' active' : '') + '" data-id="' + it.id + '">' +
                '<div class="pn-item-head"><span class="pn-item-title">' + esc(it.title || '未命名记事') + '</span>' + dirtyMark + '</div>' +
                (summary ? '<div class="pn-item-summary">' + esc(summary) + '</div>' : '') +
                '<div class="pn-item-time">' + esc(fmtTime(it.updated_at || it.created_at)) + '</div>' +
                '</button>';
        }).join('');
        if (list.length) {
            emptyEl.hidden = true;
        } else {
            emptyEl.hidden = false;
            emptyEl.innerHTML = items.length
                ? '没有匹配的记事<br><span>换个关键词试试</span>'
                : '暂无项目记事<br><span>点击「新增记事」记录第一条内容</span>';
        }
    }

    function updateButtons() {
        saveBtn.disabled = !dirty;
    }

    function setDirty(v) {
        dirty = !!v;
        updateButtons();
        if (dirty) {
            updatedEl.textContent = '有未保存修改';
            const activeBtn = listEl.querySelector('.pn-item.active .pn-item-title');
            if (activeBtn) activeBtn.textContent = titleEl.value.trim() || '未命名记事';
        }
    }

    function showEmptyEditor() {
        activeId = null;
        isNew = false;
        dirty = false;
        formEl.hidden = true;
        editorEmptyEl.hidden = false;
        updateButtons();
    }

    function fillEditor(it) {
        activeId = it.id;
        isNew = false;
        dirty = false;
        titleEl.value = it.title || '';
        contentEl.value = it.body || '';
        updatedEl.textContent = it.updated_at || it.created_at
            ? '最近更新：' + fmtTime(it.updated_at || it.created_at) : '';
        editorEmptyEl.hidden = true;
        formEl.hidden = false;
        deleteBtn.textContent = '删除';
        updateButtons();
    }

    function confirmDiscard() {
        if (!dirty) return true;
        return window.confirm('当前记事尚未保存，确定放弃修改吗？');
    }

    function selectItem(id) {
        if (!isNew && Number(id) === Number(activeId)) return;
        if (!confirmDiscard()) return;
        const it = items.find((x) => Number(x.id) === Number(id));
        if (!it) return;
        fillEditor(it);
        renderList();
        setMsg('');
    }

    function startNew() {
        if (!confirmDiscard()) return;
        activeId = null;
        isNew = true;
        dirty = false;
        titleEl.value = '';
        contentEl.value = '';
        updatedEl.textContent = '新建记事';
        editorEmptyEl.hidden = true;
        formEl.hidden = false;
        deleteBtn.textContent = '取消';
        updateButtons();
        renderList();
        setMsg('');
        titleEl.focus();
    }

    async function loadItems(selectId) {
        const data = await window.api('GET', '/api/projects/' + pid + '/note-items');
        items = data.items || [];
        renderList();
        if (selectId != null) {
            const hit = items.find((x) => Number(x.id) === Number(selectId));
            if (hit) { fillEditor(hit); return; }
        }
        if (items.length) fillEditor(items[0]);
        else showEmptyEditor();
    }

    async function saveCurrent() {
        const title = titleEl.value.trim();
        const body = contentEl.value;
        if (!title) {
            setMsg('请填写记事标题', true);
            titleEl.focus();
            return;
        }
        setMsg('');
        saveBtn.disabled = true;
        saveBtn.textContent = '保存中…';
        try {
            let saved;
            if (isNew) {
                const res = await window.api('POST', '/api/projects/' + pid + '/note-items', { title: title, body: body });
                saved = res.item;
            } else {
                const res = await window.api('PUT', '/api/projects/' + pid + '/note-items/' + activeId, { title: title, body: body });
                saved = res.item;
            }
            dirty = false;
            await loadItems(saved.id);
            setMsg('已保存');
        } catch (e) {
            setMsg('保存失败：' + ((e && e.message) || e), true);
            updateButtons();
        } finally {
            saveBtn.textContent = '保存';
        }
    }

    async function removeOrCancel() {
        if (isNew) {
            if (!confirmDiscard()) return;
            isNew = false;
            dirty = false;
            if (items.length) fillEditor(items[0]);
            else showEmptyEditor();
            renderList();
            setMsg('');
            return;
        }
        if (!activeId) return;
        if (!window.confirm('确定删除这条记事吗？删除后可在回收站恢复。')) return;
        try {
            await window.api('DELETE', '/api/projects/' + pid + '/note-items/' + activeId);
            dirty = false;
            activeId = null;
            await loadItems();
            setMsg('已删除，可在回收站恢复');
        } catch (e) {
            setMsg('删除失败：' + ((e && e.message) || e), true);
        }
    }

    async function exportNotes() {
        if (dirty && !window.confirm('当前记事有未保存修改，仍按已保存内容导出吗？')) return;
        if (exportBtn.dataset.busy === '1') return;
        exportBtn.dataset.busy = '1';
        exportBtn.disabled = true;
        try {
            const data = await window.api('GET', '/api/projects/' + pid + '/note-items');
            const list = data.items || [];
            if (!list.length) {
                setMsg('暂无可导出的记事', true);
                return;
            }
            const rows = list.map((it) => [it.title || '', it.body || '', fmtTime(it.updated_at || it.created_at)]);
            const payload = {
                workbook_name: '项目记事',
                sheets: [{
                    sheet_id: 'notes', name: '项目记事', single_header: true, auto_filter: true,
                    columns: [
                        { key: 'title', label: '标题', width: 220, kind: 'note' },
                        { key: 'body', label: '正文', width: 520, kind: 'note' },
                        { key: 'updated', label: '更新时间', width: 160, kind: 'date' },
                    ],
                    groups: [], rows: rows,
                }],
            };
            const fname = projectName + '-项目记事-' + window.CRA_UTIL.todayISO() + '.xlsx';
            const r = window.CRA_EXPORT.downloadPayload(payload, fname);
            setMsg('已导出：' + r.filename);
        } catch (e) {
            setMsg('导出失败：' + ((e && e.message) || e), true);
        } finally {
            delete exportBtn.dataset.busy;
            exportBtn.disabled = false;
        }
    }

    async function openNotes() {
        overlay.hidden = false;
        setMsg('');
        try {
            await loadItems();
        } catch (e) {
            items = [];
            renderList();
            showEmptyEditor();
            setMsg('载入失败：' + ((e && e.message) || e), true);
        }
    }

    function closeNotes() {
        if (!confirmDiscard()) return;
        overlay.hidden = true;
        setMsg('');
    }

    // 列表与编辑器事件
    listEl.addEventListener('click', (e) => {
        const btn = e.target.closest && e.target.closest('.pn-item');
        if (!btn) return;
        selectItem(btn.dataset.id);
    });
    searchEl.addEventListener('input', () => {
        keyword = searchEl.value.trim();
        renderList();
    });
    addBtn.addEventListener('click', startNew);
    saveBtn.addEventListener('click', saveCurrent);
    deleteBtn.addEventListener('click', removeOrCancel);
    exportBtn.addEventListener('click', exportNotes);
    titleEl.addEventListener('input', () => setDirty(true));
    contentEl.addEventListener('input', () => setDirty(true));
    $('notesClose').addEventListener('click', closeNotes);
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closeNotes();
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !overlay.hidden) closeNotes();
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && !overlay.hidden) {
            e.preventDefault();
            if (!saveBtn.disabled) saveCurrent();
        }
    });

    // 入口按钮：项目页左栏「项目记事」、中心页左下角「项目记事（全项目共享）」
    document.querySelectorAll('[data-notes-open]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            openNotes();
        });
    });

    window.__notesOpen = openNotes;
    refreshEntryCount();
})();
