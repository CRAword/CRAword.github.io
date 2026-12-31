/* 中心文件 · 中心层级
   - 每中心绑定一个本机目录，列表来自磁盘扫描；文件不复制进应用
   - 左目录树（懒加载）+ 右文件列表 + 面包屑
   - 行点击：文件夹进入、文件预览（内置 PDF.js / 图片直显 / docx-preview / Univer 表格 / 本机打开）
   - 整理：新建文件夹、重命名、删除到 Windows 回收站、拖入复制、应用内拖动移动
   - 备注按相对路径存库，改名/移动时随后端一同迁移 */
(function () {
    'use strict';
    const page = document.querySelector('.pf-page');
    if (!page) return;
    const CENTER_ID = Number(page.dataset.center);
    const API = '/api/centers/' + CENTER_ID + '/files';
    const TEXT_PREVIEW_LIMIT = 512 * 1024;

    const ICON_FOLDER = '<svg class="pf-ico-folder" viewBox="0 0 24 24"><path d="M2.8 7a2 2 0 0 1 2-2h4.1a2 2 0 0 1 1.56.75l.88 1.1h7.86a2 2 0 0 1 2 2v7.9a2 2 0 0 1-2 2H4.8a2 2 0 0 1-2-2z"/></svg>';
    const FILE_ICON_KINDS = {
        PDF: 'pdf', Word: 'word', Excel: 'excel', PPT: 'ppt',
        图片: 'image', 压缩包: 'archive', 文本: 'text',
    };
    /* 四类办公文档用整页铺色 + 白色水印字；其余类型仍用描边纸页 */
    const RICH_FILE_ICONS = {
        pdf: { top: '#F03B40', base: '#E5252A', label: 'PDF', size: 4.7, y: 19.1 },
        word: { top: '#2E6FD6', base: '#185ABD', label: 'W', size: 7.6, y: 19.4 },
        excel: { top: '#1E9A58', base: '#107C41', label: 'X', size: 7.6, y: 19.4 },
        ppt: { top: '#E05A35', base: '#C43E1C', label: 'P', size: 7.6, y: 19.4 },
    };
    let richIconSeq = 0;

    function fileIconSvg(format) {
        const kind = FILE_ICON_KINDS[format] || 'other';
        const rich = RICH_FILE_ICONS[kind];
        if (rich) {
            const gid = 'pf-ico-grad-' + (++richIconSeq);
            return '<svg class="pf-ico-file pf-ico-file--' + kind + ' pf-ico-rich" viewBox="0 0 24 24">' +
                '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1">' +
                '<stop offset="0" stop-color="' + rich.top + '"/>' +
                '<stop offset="1" stop-color="' + rich.base + '"/></linearGradient></defs>' +
                '<path class="pf-ico-rich-page" style="fill:url(#' + gid + ')" d="M6.3 2.4h8.1l4.6 4.6v14.7H6.3z"/>' +
                '<path class="pf-ico-rich-corner" d="M14.4 2.4l4.6 4.6h-4.6z"/>' +
                '<path class="pf-ico-rich-rule" d="M8.2 14.7h8.2"/>' +
                '<text class="pf-ico-rich-label" x="12" y="' + rich.y + '" text-anchor="middle" font-size="' + rich.size + '">' + rich.label + '</text>' +
                '</svg>';
        }
        return '<svg class="pf-ico-file pf-ico-file--' + kind + '" viewBox="0 0 24 24">' +
            '<path d="M7.2 3.5h6.2l4.6 4.6v12.4H7.2z"/>' +
            '<path d="M13.4 3.5v4.6h4.6"/>' +
            '<path class="pf-ico-fold" d="M13.4 3.5v4.6h4.6z"/>' +
            '</svg>';
    }

    const rootChip = document.getElementById('pf-root-chip');
    const rootBtn = document.getElementById('pf-root-btn');
    const rootChangeBtn = document.getElementById('pf-root-change');
    const rootNameEl = document.getElementById('pf-root-name');
    const searchInp = document.getElementById('pf-search');
    const countEl = document.getElementById('pf-count');
    const msgEl = document.getElementById('pf-msg');
    const actionsEl = document.getElementById('pf-actions');
    const treeEl = document.getElementById('pf-tree');
    const crumbsEl = document.getElementById('pf-crumbs');
    const tableScroll = document.getElementById('pf-table-scroll');
    const listEl = document.getElementById('pf-list');
    const emptyEl = document.getElementById('pf-empty');
    const emptyTitle = document.getElementById('pf-empty-title');
    const emptySub = document.getElementById('pf-empty-sub');
    const guideEl = document.getElementById('pf-bind-guide');
    const guideTitle = document.getElementById('pf-bind-title');
    const guideSub = document.getElementById('pf-bind-sub');
    const bindPickBtn = document.getElementById('pf-bind-pick');
    const bindPathInp = document.getElementById('pf-bind-path');
    const bindSaveBtn = document.getElementById('pf-bind-save');
    const mkdirBtn = document.getElementById('pf-mkdir');
    const mainEl = page.querySelector('.pf-main');
    const thEls = Array.from(page.querySelectorAll('.pf-table thead th[data-col]'));
    const thByCol = {};
    thEls.forEach((th) => { thByCol[th.dataset.col] = th; });
    const sortThs = Array.from(page.querySelectorAll('.pf-table thead th[data-sort]'));
    const colEls = {};
    page.querySelectorAll('.pf-table colgroup col[data-col]').forEach((el) => {
        colEls[el.dataset.col] = el;
    });
    const fillCol = page.querySelector('.pf-table colgroup col.pf-fill-col');

    // 列宽默认值取自模板 rem（根字号 14px）；自定义后冻结为像素，填充列吃剩余宽度
    const COL_DEFAULTS = { name: 0, format: 77, size: 84, mtime: 126, note: 182, actions: 119 };
    const COL_MINS = { name: 140, format: 64, size: 64, mtime: 106, note: 84 };
    const COL_STORE_KEY = 'pf-table-col-widths';
    const RESIZABLE_COLS = ['name', 'format', 'size', 'mtime', 'note'];

    const state = {
        bound: false,
        root: '',
        rootName: '',
        path: '',
        breadcrumb: [],
        folders: [],
        files: [],
        keyword: '',
        sort: { key: '', dir: 1 },
        kids: new Map(),      // rel -> 子文件夹列表（已加载）
        expanded: new Set(),  // 展开中的目录 rel
    };
    let draggingRel = '';

    function setMsg(text, type) {
        msgEl.textContent = text || '';
        msgEl.className = 'form-msg pf-msg' + (type ? ' ' + type : '');
    }

    function streamUrl(rel) {
        return API + '/stream?path=' + encodeURIComponent(rel);
    }

    function decodeText(buf, truncated) {
        const bytes = new Uint8Array(buf);
        const maxCut = truncated ? 3 : 0;
        for (let cut = 0; cut <= maxCut; cut += 1) {
            try {
                return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, bytes.length - cut));
            } catch (err) { /* 截断落在多字节字符中间时，去掉尾部字节再试 */ }
        }
        return new TextDecoder('gb18030').decode(bytes);
    }

    /* ---------- 目录树 ---------- */
    function renderTree() {
        if (!state.bound) {
            treeEl.hidden = true;
            treeEl.innerHTML = '';
            return;
        }
        treeEl.hidden = false;
        treeEl.innerHTML = '';
        (state.kids.get('') || []).forEach((entry) => {
            treeEl.appendChild(buildTreeNode(entry, 0));
        });
        const active = treeEl.querySelector('.pf-node-row.active');
        if (active) active.scrollIntoView({ block: 'nearest' });
    }

    function buildTreeNode(entry, depth) {
        const node = document.createElement('div');
        node.className = 'pf-node';
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'pf-node-row' + (state.path === entry.rel ? ' active' : '');
        row.style.paddingLeft = (5 + depth * 9) + 'px';
        row.dataset.rel = entry.rel;
        if (entry.name.length > 12) row.dataset.pfTip = entry.name;

        const expanded = state.expanded.has(entry.rel);
        const known = state.kids.get(entry.rel);
        const showCaret = known ? known.length > 0 : true;
        const caret = document.createElement('span');
        caret.className = 'pf-caret' + (showCaret ? (expanded ? ' pf-caret--open' : '') : ' pf-caret--none');
        caret.textContent = '▸';
        const ico = document.createElement('span');
        ico.className = 'pf-node-ico';
        ico.innerHTML = ICON_FOLDER;
        const name = document.createElement('span');
        name.className = 'pf-node-name';
        name.textContent = entry.name;
        row.append(caret, ico, name);

        caret.addEventListener('click', async (e) => {
            e.stopPropagation();
            await toggleExpand(entry.rel);
        });
        row.addEventListener('click', async () => {
            await navigate(entry.rel);
            if (!state.expanded.has(entry.rel) && (state.kids.get(entry.rel) === undefined || state.kids.get(entry.rel).length)) {
                await toggleExpand(entry.rel);
            }
        });
        bindDropTarget(row, entry.rel);
        if (entry.rel) {
            row.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                openFolderMenu(e.clientX, e.clientY, entry);
            });
        }

        node.appendChild(row);
        if (expanded) {
            const kids = state.kids.get(entry.rel) || [];
            if (kids.length) {
                const kidsEl = document.createElement('div');
                kidsEl.className = 'pf-node-kids';
                kids.forEach((child) => kidsEl.appendChild(buildTreeNode(child, depth + 1)));
                node.appendChild(kidsEl);
            }
        }
        return node;
    }

    async function loadKids(rel) {
        const data = await api('GET', API + '/tree?path=' + encodeURIComponent(rel));
        state.kids.set(rel, data.folders || []);
    }

    async function toggleExpand(rel) {
        if (state.expanded.has(rel)) {
            state.expanded.delete(rel);
            renderTree();
            return;
        }
        if (!state.kids.has(rel)) {
            try {
                await loadKids(rel);
            } catch (err) {
                setMsg(err.message, 'error');
                return;
            }
        }
        state.expanded.add(rel);
        renderTree();
    }

    function expandAncestors(path) {
        state.expanded.add('');
        const parts = path ? path.split('/') : [];
        let cum = '';
        for (let i = 0; i < parts.length - 1; i++) {
            cum = cum ? cum + '/' + parts[i] : parts[i];
            state.expanded.add(cum);
        }
    }

    async function ensureExpandedKids() {
        for (const rel of Array.from(state.expanded)) {
            if (!state.kids.has(rel)) {
                try {
                    await loadKids(rel);
                } catch (e) {
                    state.expanded.delete(rel);
                }
            }
        }
    }

    function resetTree() {
        state.kids.clear();
        state.expanded.clear();
        state.expanded.add('');
    }

    /* ---------- 面包屑 ---------- */
    function renderCrumbs() {
        crumbsEl.innerHTML = '';
        state.breadcrumb.forEach((item, i) => {
            if (i) {
                const sep = document.createElement('span');
                sep.className = 'pf-crumb-sep';
                sep.textContent = '›';
                crumbsEl.appendChild(sep);
            }
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'pf-crumb' + (i === state.breadcrumb.length - 1 ? ' pf-crumb--cur' : '');
            btn.textContent = item.name;
            if (i !== state.breadcrumb.length - 1) {
                btn.addEventListener('click', () => navigate(item.rel));
            }
            bindDropTarget(btn, item.rel);
            crumbsEl.appendChild(btn);
        });
    }

    /* ---------- 列表 ---------- */
    function textCell(text, cls) {
        const td = document.createElement('td');
        td.className = 'cd-cell' + (cls ? ' ' + cls : '');
        if (text) {
            td.textContent = text;
        } else {
            td.innerHTML = '<span class="cd-empty">—</span>';
        }
        return td;
    }

    function nameCell(entry, isFolder) {
        const td = document.createElement('td');
        td.className = 'cd-cell pf-name-cell';
        const ico = document.createElement('span');
        ico.className = 'pf-row-ico' + (isFolder ? ' pf-row-ico--folder' : '');
        ico.innerHTML = isFolder ? ICON_FOLDER : fileIconSvg(entry.format);
        const span = document.createElement('span');
        span.className = 'pf-row-name';
        span.textContent = entry.name;
        td.append(ico, span);
        if (entry.name.length > 14) td.dataset.pfTip = entry.name;
        return td;
    }

    function noteCell(entry) {
        const td = document.createElement('td');
        td.className = 'cd-cell pf-note-cell';
        if (entry.note) {
            td.textContent = entry.note;
            td.dataset.pfTip = entry.note;
        } else {
            td.innerHTML = '<span class="pf-note-empty">添加备注</span>';
        }
        td.addEventListener('click', (e) => {
            e.stopPropagation();
            openNote(entry);
        });
        return td;
    }

    function fillCell() {
        const td = document.createElement('td');
        td.className = 'pf-fill-cell';
        return td;
    }

    function actionsCell(entry, isFolder) {
        const td = document.createElement('td');
        td.className = 'cd-cell cd-cell--actions';
        const renameBtn = document.createElement('button');
        renameBtn.type = 'button';
        renameBtn.className = 'btn btn-link btn-sm cm-act-btn';
        renameBtn.textContent = '重命名';
        renameBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            openRename(entry);
        });
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-link btn-sm cm-act-btn cm-act-btn--danger';
        delBtn.textContent = '删除';
        if (isFolder) {
            delBtn.addEventListener('click', async (e) => {
                e.stopPropagation();
                await deleteFolderEntry(entry);
            });
        } else {
            armButton(delBtn, () => removeEntry(entry), '确认删除');
        }
        td.append(renameBtn, delBtn);
        return td;
    }

    function buildFolderRow(entry) {
        const tr = document.createElement('tr');
        tr.className = 'cd-row pf-folder-row';
        tr.tabIndex = 0;
        tr.draggable = true;
        tr.append(
            nameCell(entry, true),
            textCell('文件夹', 'pf-format-cell'),
            textCell('—', 'pf-size-cell'),
            textCell('—', 'pf-mtime-cell'),
            textCell('—'),
            actionsCell(entry, true),
            fillCell()
        );
        tr.addEventListener('click', (e) => {
            if (e.target.closest('button')) return;
            navigate(entry.rel);
        });
        tr.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                navigate(entry.rel);
            }
        });
        bindDragSource(tr, entry);
        bindDropTarget(tr, entry.rel);
        tr.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            openFolderMenu(e.clientX, e.clientY, entry);
        });
        return tr;
    }

    function buildFileRow(entry) {
        const tr = document.createElement('tr');
        tr.className = 'cd-row';
        tr.tabIndex = 0;
        tr.draggable = true;
        tr.append(
            nameCell(entry, false),
            textCell(entry.format, 'pf-format-cell'),
            textCell(entry.size_label, 'pf-size-cell'),
            textCell(entry.mtime, 'pf-mtime-cell'),
            noteCell(entry),
            actionsCell(entry, false),
            fillCell()
        );
        tr.addEventListener('click', (e) => {
            if (e.target.closest('button')) return;
            if (e.target.closest('.pf-note-cell')) return;
            openFile(entry);
        });
        tr.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openFile(entry);
            }
        });
        bindDragSource(tr, entry);
        return tr;
    }

    const collator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' });

    function sortValue(entry, key) {
        if (key === 'mtime') return entry.mtime || '';
        if (key === 'size') return entry.kind === 'folder' ? 0 : (entry.size || 0);
        if (key === 'format') return entry.kind === 'folder' ? '' : (entry.format || '');
        if (key === 'note') return entry.note || '';
        return entry.name;
    }

    function sortList(list, isFolder) {
        const { key, dir } = state.sort;
        if (!key) return;
        // 文件夹只在「修改时间」有可比值；格式/大小/备注对文件夹按名称排
        const byNameOnly = isFolder && key !== 'mtime';
        list.sort((a, b) => {
            let cmp = 0;
            if (!byNameOnly) {
                const av = sortValue(a, key);
                const bv = sortValue(b, key);
                if (key === 'name') cmp = collator.compare(a.name, b.name);
                else if (typeof av === 'number' || typeof bv === 'number') cmp = (av || 0) - (bv || 0);
                else cmp = collator.compare(av, bv);
            }
            if (cmp) return cmp * dir;
            return collator.compare(a.name, b.name);
        });
    }

    function renderSortMarks() {
        sortThs.forEach((th) => {
            const active = th.dataset.sort === state.sort.key;
            th.classList.toggle('pf-sort-asc', active && state.sort.dir === 1);
            th.classList.toggle('pf-sort-desc', active && state.sort.dir === -1);
        });
    }

    function renderList() {
        const kw = state.keyword;
        const match = (name) => !kw || String(name).toLowerCase().indexOf(kw) !== -1;
        const folders = state.folders.filter((f) => match(f.name));
        const files = state.files.filter((f) => match(f.name));
        sortList(folders, true);
        sortList(files, false);
        listEl.innerHTML = '';
        folders.forEach((f) => listEl.appendChild(buildFolderRow(f)));
        files.forEach((f) => listEl.appendChild(buildFileRow(f)));
        const total = folders.length + files.length;
        countEl.textContent = (total || kw)
            ? folders.length + ' 个文件夹 · ' + files.length + ' 个文件'
            : '';
        tableScroll.hidden = total === 0;
        emptyEl.hidden = total !== 0;
        if (!total) {
            if (kw) {
                emptyTitle.textContent = '没有匹配的文件';
                emptySub.textContent = '换个关键词试试';
            } else {
                emptyTitle.textContent = '这个文件夹是空的';
                emptySub.textContent = '把文件拖到这里，或点击「新建文件夹」';
            }
        }
        renderSortMarks();
    }

    /* ---------- 列宽拖拽 ---------- */
    function setFillAuto(auto) {
        fillCol.style.width = auto ? '' : '0';
    }

    function applyColWidths(widths) {
        Object.keys(widths).forEach((key) => {
            if (colEls[key]) colEls[key].style.width = widths[key] + 'px';
        });
        setFillAuto(true);
    }

    function measureColWidths() {
        const widths = {};
        Object.keys(COL_DEFAULTS).forEach((key) => {
            widths[key] = Math.round(thByCol[key].getBoundingClientRect().width * 100) / 100;
        });
        return widths;
    }

    function saveColWidths() {
        try {
            localStorage.setItem(COL_STORE_KEY, JSON.stringify(measureColWidths()));
        } catch (e) {
            /* 存储不可用时只保留本次页面内的宽度 */
        }
    }

    function resetColWidth(key) {
        if (key === 'name') {
            try {
                localStorage.removeItem(COL_STORE_KEY);
            } catch (e) {
                /* ignore */
            }
            Object.values(colEls).forEach((col) => { col.style.width = ''; });
            setFillAuto(false);
            return;
        }
        const widths = measureColWidths();
        widths[key] = COL_DEFAULTS[key];
        applyColWidths(widths);
        saveColWidths();
    }

    let colDrag = null;

    function beginColDrag(key, e) {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        applyColWidths(measureColWidths());
        colDrag = { key, startX: e.clientX, startW: parseFloat(colEls[key].style.width) };
        document.body.classList.add('pf-col-resizing');
        window.addEventListener('mousemove', onColDrag);
        window.addEventListener('mouseup', endColDrag, { once: true });
    }

    function onColDrag(e) {
        if (!colDrag) return;
        const min = COL_MINS[colDrag.key] || 64;
        const width = Math.max(min, Math.min(1600, colDrag.startW + e.clientX - colDrag.startX));
        colEls[colDrag.key].style.width = width + 'px';
    }

    function endColDrag() {
        window.removeEventListener('mousemove', onColDrag);
        document.body.classList.remove('pf-col-resizing');
        if (!colDrag) return;
        colDrag = null;
        saveColWidths();
    }

    function initColWidths() {
        let saved = null;
        try {
            saved = JSON.parse(localStorage.getItem(COL_STORE_KEY) || 'null');
        } catch (e) {
            saved = null;
        }
        const widths = {};
        Object.keys(COL_DEFAULTS).forEach((key) => {
            const value = Number(saved && saved[key]);
            if (Number.isFinite(value) && value > 0) {
                widths[key] = Math.max(COL_MINS[key] || 0, value);
            }
        });
        if (Object.keys(widths).length === Object.keys(COL_DEFAULTS).length) applyColWidths(widths);
    }

    /* ---------- 页面状态 ---------- */
    function showGuide(missing) {
        const blocked = !state.bound || missing;
        guideEl.hidden = !blocked;
        treeEl.hidden = blocked;
        crumbsEl.hidden = blocked;
        if (blocked) {
            tableScroll.hidden = true;
            emptyEl.hidden = true;
            actionsEl.hidden = true;
            countEl.textContent = '';
        } else {
            actionsEl.hidden = false;
        }
        if (!state.bound) {
            guideTitle.textContent = '绑定本地文件夹';
            guideSub.textContent = '选择一个本机文件夹作为本中心的文件目录。文件仍保存在原位置，不复制、不上传。';
            bindPathInp.value = '';
        } else if (missing) {
            guideTitle.textContent = '绑定的文件夹不存在';
            guideSub.textContent = '原目录：' + state.root + '。可能已被移动或删除，请重新选择文件夹。';
            bindPathInp.value = state.root;
        }
    }

    async function applyList(data) {
        state.bound = !!data.bound;
        state.root = data.root || '';
        state.rootName = data.root_name || '';
        rootNameEl.textContent = state.bound ? (state.rootName || state.root) : '未绑定目录';
        rootBtn.title = state.bound ? '回到根目录' : '点击选择本中心文件夹';
        rootChip.classList.toggle('pf-root-chip--unbound', !state.bound);
        rootChip.classList.remove('pf-root-chip--current');
        if (!state.bound) {
            state.path = '';
            state.breadcrumb = [];
            state.folders = [];
            state.files = [];
            showGuide(false);
            resetTree();
            renderTree();
            return;
        }
        if (data.root_missing) {
            state.path = '';
            state.breadcrumb = [];
            state.folders = [];
            state.files = [];
            renderList();
            showGuide(true);
            treeEl.hidden = true;
            return;
        }
        showGuide(false);
        state.path = data.path || '';
        state.breadcrumb = data.breadcrumb || [];
        state.folders = data.folders || [];
        state.files = data.files || [];
        rootChip.classList.toggle('pf-root-chip--current', state.path === '');
        renderCrumbs();
        renderList();
        expandAncestors(state.path);
        await ensureExpandedKids();
        renderTree();
    }

    async function navigate(path) {
        if (path !== state.path) {
            state.keyword = '';
            searchInp.value = '';
        }
        try {
            const data = await api('GET', API + '/list?path=' + encodeURIComponent(path));
            await applyList(data);
        } catch (err) {
            setMsg(err.message, 'error');
            if (path) await navigate('');
        }
    }

    async function refreshAfterChange() {
        state.kids.clear();
        await navigate(state.path);
    }

    /* ---------- 绑定 / 更换目录 ---------- */
    async function pickDirectory() {
        const res = await api('POST', '/api/local/pick-directory');
        return res.path || '';
    }

    function openBindDialog() {
        openModal(state.bound ? '更换 / 解绑目录' : '绑定目录', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            const hint = state.bound
                ? '文件保留在原位置，不复制、不上传。更换目录或解除绑定后，原目录下的文件备注会清空；清空路径并保存即可解除绑定，本地文件不受影响。'
                : '文件保留在原位置，不复制、不上传。更换目录后，原目录下的文件备注会清空（文件本身不受影响）。';
            body.innerHTML = '<div class="ui-form">' +
                CraForm.field('文件夹完整路径',
                    '<div class="pf-pick-row">' +
                    '<input class="input input-sm" data-k="root_path" maxlength="500" placeholder="如 E:\\项目\\01中心">' +
                    '<button type="button" class="btn btn-ghost btn-sm pf-pick">选择…</button>' +
                    '</div>', 'full', hint) +
                '</div>';
            const inp = body.querySelector('[data-k="root_path"]');
            const pickBtn = body.querySelector('.pf-pick');
            inp.value = state.root || '';
            pickBtn.addEventListener('click', async () => {
                pickBtn.disabled = true;
                try {
                    const path = await pickDirectory();
                    if (path) inp.value = path;
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                }
                pickBtn.disabled = false;
            });
            inp.focus();
            return async () => {
                const rootPath = inp.value.trim();
                if (!rootPath && !state.bound) { ctx.setMsg('请选择或填写文件夹路径', 'error'); inp.focus(); return; }
                ctx.disableSave(true);
                try {
                    const res = await api('POST', API + '/root', { root_path: rootPath });
                    ctx.close();
                    state.bound = !!res.root;
                    state.root = res.root || '';
                    state.path = '';
                    resetTree();
                    await navigate('');
                    const success = res.unbound
                        ? '已解除目录绑定，本地文件未删除' + (res.notes_cleared ? '，原目录的 ' + res.notes_cleared + ' 条备注已清空' : '')
                        : (res.notes_cleared
                            ? '已绑定目录，原目录的 ' + res.notes_cleared + ' 条备注已清空'
                            : '已绑定目录：' + res.root);
                    setMsg(success, 'success');
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    async function bindFromGuide() {
        const path = bindPathInp.value.trim();
        if (!path) { setMsg('请选择或填写文件夹路径', 'error'); bindPathInp.focus(); return; }
        bindSaveBtn.disabled = true;
        try {
            const res = await api('POST', API + '/root', { root_path: path });
            state.bound = true;
            state.root = res.root;
            state.path = '';
            resetTree();
            await navigate('');
            setMsg('已绑定目录：' + res.root, 'success');
        } catch (err) {
            setMsg(err.message, 'error');
        }
        bindSaveBtn.disabled = false;
    }

    /* ---------- 新建 / 重命名 / 删除 / 备注 ---------- */
    function openMkdir() {
        openModal('新建文件夹', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form">' +
                CraForm.field('文件夹名称', CraForm.text('name', '', '如 03 监查资料'), 'full') + '</div>';
            const inp = body.querySelector('[data-k="name"]');
            inp.focus();
            return async () => {
                const name = inp.value.trim();
                if (!name) { ctx.setMsg('文件夹名称不能为空', 'error'); inp.focus(); return; }
                ctx.disableSave(true);
                try {
                    await api('POST', API + '/mkdir', { parent: state.path, name: name });
                    ctx.close();
                    setMsg('已新建文件夹「' + name + '」', 'success');
                    await refreshAfterChange();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    function openRename(entry, onDone) {
        openModal('重命名', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form">' +
                CraForm.field('新名称', CraForm.text('name', entry.name, ''), 'full') + '</div>';
            const inp = body.querySelector('[data-k="name"]');
            inp.focus();
            const dot = entry.name.lastIndexOf('.');
            const end = entry.kind === 'file' && dot > 0 ? dot : entry.name.length;
            inp.setSelectionRange(0, end);
            return async () => {
                const name = inp.value.trim();
                if (!name) { ctx.setMsg('名称不能为空', 'error'); inp.focus(); return; }
                if (name === entry.name) { ctx.close(); return; }
                ctx.disableSave(true);
                try {
                    await api('POST', API + '/rename', { path: entry.rel, new_name: name });
                    ctx.close();
                    setMsg('已重命名为「' + name + '」', 'success');
                    if (onDone) await onDone(name);
                    else await refreshAfterChange();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    async function removeEntry(entry) {
        try {
            await api('POST', API + '/delete', { path: entry.rel });
            setMsg('已删除「' + entry.name + '」，可在回收站还原', 'success');
            await refreshAfterChange();
        } catch (err) {
            setMsg(err.message, 'error');
        }
    }

    function relParent(rel) {
        return rel.split('/').slice(0, -1).join('/');
    }

    function inCurrentPath(rel) {
        return state.path === rel || state.path.indexOf(rel + '/') === 0;
    }

    async function deleteFolderEntry(entry) {
        const ok = await confirmDelete({
            title: '删除文件夹？',
            message: '「' + entry.name + '」及其中的所有文件都会进入 Windows 回收站，可稍后还原。',
            confirmText: '删除',
        });
        if (!ok) return;
        try {
            await api('POST', API + '/delete', { path: entry.rel });
            setMsg('已删除「' + entry.name + '」，可在回收站还原', 'success');
            if (inCurrentPath(entry.rel)) {
                state.kids.clear();
                await navigate(relParent(entry.rel));
            } else {
                await refreshAfterChange();
            }
        } catch (err) {
            setMsg(err.message, 'error');
        }
    }

    function folderRenameDone(entry) {
        return async (newName) => {
            const newRel = relParent(entry.rel) ? relParent(entry.rel) + '/' + newName : newName;
            if (inCurrentPath(entry.rel)) {
                state.kids.clear();
                await navigate(newRel + state.path.slice(entry.rel.length));
            } else {
                await refreshAfterChange();
            }
        };
    }

    /* ---------- 文件夹右键菜单 ---------- */
    let ctxMenuEl = null;

    function closeCtxMenu() {
        if (ctxMenuEl) {
            ctxMenuEl.remove();
            ctxMenuEl = null;
        }
    }

    function openFolderMenu(x, y, entry) {
        closeCtxMenu();
        const menu = document.createElement('div');
        menu.className = 'pf-ctx-menu';
        const renBtn = document.createElement('button');
        renBtn.type = 'button';
        renBtn.className = 'pf-ctx-item';
        renBtn.textContent = '重命名';
        renBtn.addEventListener('click', () => {
            closeCtxMenu();
            openRename(entry, folderRenameDone(entry));
        });
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'pf-ctx-item pf-ctx-item--danger';
        delBtn.textContent = '删除';
        delBtn.addEventListener('click', () => {
            closeCtxMenu();
            deleteFolderEntry(entry);
        });
        menu.append(renBtn, delBtn);
        document.body.appendChild(menu);
        const rect = menu.getBoundingClientRect();
        menu.style.left = Math.min(x, window.innerWidth - rect.width - 8) + 'px';
        menu.style.top = Math.min(y, window.innerHeight - rect.height - 8) + 'px';
        ctxMenuEl = menu;
    }

    function openNote(entry) {
        openModal('文件备注', (body, ctx) => {
            body.innerHTML = '<div class="ui-form">' +
                '<div class="pf-note-target">' + esc(entry.name) + '</div>' +
                CraForm.field('备注', CraForm.textarea('remark', entry.note || '', '补充说明（可留空）', 3), 'full') +
                '</div>';
            CraForm.autoGrow(body);
            const ta = body.querySelector('[data-k="remark"]');
            ta.focus();
            return async () => {
                ctx.disableSave(true);
                try {
                    const res = await api('PUT', API + '/note', { path: entry.rel, remark: ta.value.trim() });
                    entry.note = res.remark || '';
                    ctx.close();
                    renderList();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ---------- 拖拽：应用内移动 / 操作系统拖入复制 ---------- */
    function hasDrop(e) {
        if (!e.dataTransfer) return false;
        const types = Array.from(e.dataTransfer.types);
        return types.indexOf('Files') !== -1 || types.indexOf('application/x-pf-rel') !== -1;
    }

    function bindDragSource(tr, entry) {
        tr.addEventListener('dragstart', (e) => {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('application/x-pf-rel', entry.rel);
            e.dataTransfer.setData('text/plain', entry.name);
            draggingRel = entry.rel;
            setTimeout(() => tr.classList.add('pf-dragging'), 0);
        });
        tr.addEventListener('dragend', () => {
            draggingRel = '';
            tr.classList.remove('pf-dragging');
        });
    }

    function bindDropTarget(el, destRel) {
        const dest = () => (typeof destRel === 'function' ? destRel() : destRel);
        el.addEventListener('dragover', (e) => {
            if (!hasDrop(e)) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = draggingRel ? 'move' : 'copy';
            el.classList.add('drag-over');
        });
        el.addEventListener('dragleave', (e) => {
            if (!el.contains(e.relatedTarget)) el.classList.remove('drag-over');
        });
        el.addEventListener('drop', async (e) => {
            if (!hasDrop(e)) return;
            e.preventDefault();
            e.stopPropagation();
            el.classList.remove('drag-over');
            const srcRel = e.dataTransfer.getData('application/x-pf-rel');
            const files = e.dataTransfer.files;
            if (srcRel) {
                await moveEntry(srcRel, dest());
            } else if (files && files.length) {
                await uploadFiles(dest(), files);
            }
        });
    }

    async function moveEntry(rel, destRel) {
        if (!rel || rel === destRel) return;
        if (destRel && (destRel + '/').indexOf(rel + '/') === 0) {
            setMsg('不能把文件夹移动到它自己里面', 'error');
            return;
        }
        try {
            const res = await api('POST', API + '/move', { path: rel, dest: destRel });
            const targetName = destRel ? destRel.split('/').pop() : state.rootName;
            setMsg('已移动「' + res.name + '」到「' + targetName + '」', 'success');
            await refreshAfterChange();
        } catch (err) {
            setMsg(err.message, 'error');
        }
    }

    async function uploadFiles(destRel, fileList) {
        const files = Array.from(fileList);
        if (!files.length) return;
        setMsg('正在复制 ' + files.length + ' 个文件……');
        const fd = new FormData();
        files.forEach((f) => fd.append('files', f, f.name));
        try {
            const res = await fetch(API + '/upload?path=' + encodeURIComponent(destRel || ''), {
                method: 'POST',
                body: fd,
            });
            let data = null;
            try { data = await res.json(); } catch (e) { /* 非 JSON */ }
            if (!res.ok || !data || data.ok === false) {
                throw new Error((data && data.msg) || '复制失败（' + res.status + '）');
            }
            const targetName = destRel ? destRel.split('/').pop() : state.rootName;
            setMsg('已复制 ' + data.saved.length + ' 个文件到「' + targetName + '」', 'success');
            await refreshAfterChange();
        } catch (err) {
            setMsg(err.message, 'error');
        }
    }

    /* ---------- 预览弹窗 ---------- */
    let viewer = null;
    let xlsxHost = null;
    let pptxViewer = null;

    function disposeXlsx() {
        if (!xlsxHost) return;
        try {
            xlsxHost.univer.dispose();
        } catch (e) { /* 已释放 */ }
        xlsxHost = null;
    }

    function disposePptx() {
        if (!pptxViewer) return;
        try {
            pptxViewer.destroy();
        } catch (e) { /* 已释放 */ }
        pptxViewer = null;
    }

    let pptxLib = null;
    function ensurePptxLib() {
        if (pptxLib) return pptxLib;
        pptxLib = import('/static/vendor/pptx-renderer/aiden0z-pptx-renderer.browser.es.js')
            .catch((err) => {
                pptxLib = null;
                throw err;
            });
        return pptxLib;
    }

    let univerAssets = null;
    function ensureUniver() {
        if (univerAssets) return univerAssets;
        univerAssets = new Promise((resolve, reject) => {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = '/static/univer/followup-table.css';
            document.head.appendChild(link);
            const script = document.createElement('script');
            script.type = 'module';
            script.src = '/static/univer/followup-table.js';
            script.addEventListener('load', () => {
                if (window.__pfMountXlsx) resolve();
                else reject(new Error('表格组件未加载'));
            });
            script.addEventListener('error', () => reject(new Error('表格组件加载失败')));
            document.head.appendChild(script);
        }).catch((err) => {
            univerAssets = null;
            throw err;
        });
        return univerAssets;
    }

    function ensureViewer() {
        if (viewer) return viewer;
        const mask = document.createElement('div');
        mask.className = 'pf-viewer-mask';
        mask.hidden = true;
        mask.innerHTML =
            '<div class="pf-viewer" role="dialog" aria-modal="true">' +
            '  <div class="pf-viewer-head">' +
            '    <span class="pf-viewer-name"></span>' +
            '    <span class="pf-viewer-meta"></span>' +
            '    <div class="pf-viewer-actions">' +
            '      <button type="button" class="btn btn-ghost btn-sm" data-act="open">本机打开</button>' +
            '      <button type="button" class="btn btn-ghost btn-sm" data-act="reveal">在文件夹中显示</button>' +
            '      <button type="button" class="ov-modal-close pf-viewer-close" title="关闭" aria-label="关闭">✕</button>' +
            '    </div>' +
            '  </div>' +
            '  <div class="pf-viewer-body"></div>' +
            '</div>';
        document.body.appendChild(mask);
        const body = mask.querySelector('.pf-viewer-body');
        const nameEl = mask.querySelector('.pf-viewer-name');
        const metaEl = mask.querySelector('.pf-viewer-meta');
        let current = null;
        let seq = 0;

        function close() {
            seq++;
            disposeXlsx();
            disposePptx();
            mask.hidden = true;
            body.innerHTML = '';
            current = null;
        }
        mask.querySelector('.pf-viewer-close').addEventListener('click', close);
        mask.addEventListener('click', (e) => { if (e.target === mask) close(); });
        mask.querySelector('[data-act="open"]').addEventListener('click', () => {
            if (!current) return;
            api('POST', API + '/open', { path: current.rel, mode: 'open' })
                .catch((err) => setMsg(err.message, 'error'));
        });
        mask.querySelector('[data-act="reveal"]').addEventListener('click', () => {
            if (!current) return;
            api('POST', API + '/open', { path: current.rel, mode: 'reveal' })
                .catch((err) => setMsg(err.message, 'error'));
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && !mask.hidden) close();
        });

        viewer = {
            open(file) {
                current = file;
                disposeXlsx();
                disposePptx();
                nameEl.textContent = file.name;
                metaEl.textContent = [file.format, file.size_label, file.mtime].filter(Boolean).join(' · ');
                body.innerHTML = '';
                const my = ++seq;
                const url = streamUrl(file.rel);
                if (file.preview === 'pdf') {
                    const iframe = document.createElement('iframe');
                    iframe.title = file.name;
                    iframe.src = '/static/pdfjs/web/viewer.html?file=' + encodeURIComponent(url) + '#zoom=page-width';
                    /* PDF.js 自带批注/编辑工具，工作台只做只读预览，加载后隐藏这组按钮 */
                    iframe.addEventListener('load', () => {
                        try {
                            const doc = iframe.contentDocument;
                            if (!doc) return;
                            const style = doc.createElement('style');
                            style.textContent = '#editorModeButtons, #editorModeSeparator { display: none !important; }';
                            doc.head.appendChild(style);
                        } catch (e) { /* 跨源时忽略 */ }
                    });
                    body.appendChild(iframe);
                } else if (file.preview === 'image') {
                    const img = document.createElement('img');
                    img.src = url;
                    img.alt = file.name;
                    body.appendChild(img);
                } else if (file.preview === 'docx') {
                    const holder = document.createElement('div');
                    holder.className = 'pf-viewer-docx';
                    holder.innerHTML = '<div class="pf-viewer-loading">正在加载文档…</div>';
                    body.appendChild(holder);
                    fetch(url)
                        .then((res) => {
                            if (!res.ok) throw new Error('加载失败');
                            return res.arrayBuffer();
                        })
                        .then((buf) => {
                            if (my !== seq) return null;
                            if (!window.docx || !window.docx.renderAsync) throw new Error('预览组件未加载');
                            holder.innerHTML = '';
                            return window.docx.renderAsync(buf, holder, holder, {
                                className: 'docx',
                                inWrapper: true,
                                breakPages: true,
                                renderHeaders: true,
                                renderFooters: true,
                                renderFootnotes: true,
                                renderEndnotes: true,
                            });
                        })
                        .catch(() => {
                            if (my !== seq) return;
                            holder.innerHTML = '';
                            const info = document.createElement('div');
                            info.className = 'pf-viewer-info';
                            const tip = document.createElement('div');
                            tip.className = 'pf-viewer-tip';
                            tip.textContent = '文档解析失败，可点击右上角「本机打开」。';
                            info.appendChild(tip);
                            holder.appendChild(info);
                        });
                } else if (file.preview === 'xlsx') {
                    metaEl.textContent += ' · 只读预览，编辑请用「本机打开」';
                    const holder = document.createElement('div');
                    holder.className = 'pf-viewer-xlsx';
                    holder.innerHTML = '<div class="pf-viewer-loading">正在解析表格…</div>';
                    body.appendChild(holder);
                    fetch(API + '/sheet?path=' + encodeURIComponent(file.rel))
                        .then((res) => res.json().catch(() => ({})).then((data) => {
                            if (!res.ok || !data.ok) throw new Error(data.msg || '加载失败');
                            return data;
                        }))
                        .then(async (data) => {
                            if (my !== seq) return;
                            await ensureUniver();
                            if (my !== seq) return;
                            holder.innerHTML = '';
                            xlsxHost = window.__pfMountXlsx(holder, data.snapshot);
                            if (data.truncated) metaEl.textContent += ' · 仅显示前 2000 行/100 列';
                        })
                        .catch((err) => {
                            if (my !== seq) return;
                            holder.innerHTML = '';
                            const info = document.createElement('div');
                            info.className = 'pf-viewer-info';
                            const extEl = document.createElement('div');
                            extEl.className = 'pf-viewer-ext';
                            extEl.textContent = 'XLSX';
                            const tip = document.createElement('div');
                            tip.className = 'pf-viewer-tip';
                            tip.textContent = (err && err.message ? err.message : '表格解析失败')
                                + '，可点击右上角「本机打开」。';
                            info.append(extEl, tip);
                            holder.appendChild(info);
                        });
                } else if (file.preview === 'pptx') {
                    const holder = document.createElement('div');
                    holder.className = 'pf-viewer-pptx';
                    holder.innerHTML = '<div class="pf-viewer-loading">正在解析幻灯片…</div>';
                    body.appendChild(holder);
                    fetch(url)
                        .then((res) => {
                            if (!res.ok) throw new Error('加载失败');
                            return res.arrayBuffer();
                        })
                        .then(async (buf) => {
                            if (my !== seq) return;
                            const lib = await ensurePptxLib();
                            if (my !== seq) return;
                            const host = await lib.PptxViewer.open(buf, holder, {
                                zipLimits: lib.RECOMMENDED_ZIP_LIMITS,
                                scrollContainer: holder,
                                listOptions: { windowed: true },
                            });
                            if (my !== seq) {
                                try { host.destroy(); } catch (e) { /* 已释放 */ }
                                return;
                            }
                            pptxViewer = host;
                        })
                        .catch(() => {
                            if (my !== seq) return;
                            holder.innerHTML = '';
                            const info = document.createElement('div');
                            info.className = 'pf-viewer-info';
                            const tip = document.createElement('div');
                            tip.className = 'pf-viewer-tip';
                            tip.textContent = '幻灯片解析失败，可点击右上角「本机打开」。';
                            info.appendChild(tip);
                            holder.appendChild(info);
                        });
                } else if (file.preview === 'text') {
                    const holder = document.createElement('pre');
                    holder.className = 'pf-viewer-text';
                    holder.textContent = '正在加载文本…';
                    body.appendChild(holder);
                    fetch(url, { headers: { Range: 'bytes=0-' + (TEXT_PREVIEW_LIMIT - 1) } })
                        .then((res) => {
                            if (!res.ok && res.status !== 206) throw new Error('加载失败');
                            const range = res.headers.get('Content-Range') || '';
                            const total = /\/(\d+)\s*$/.exec(range);
                            return res.arrayBuffer().then((buf) => ({ buf, total: total ? Number(total[1]) : null }));
                        })
                        .then(({ buf, total }) => {
                            if (my !== seq) return;
                            const bytes = buf.byteLength > TEXT_PREVIEW_LIMIT ? buf.slice(0, TEXT_PREVIEW_LIMIT) : buf;
                            const truncated = (total !== null && total > bytes.byteLength) || buf.byteLength > TEXT_PREVIEW_LIMIT;
                            holder.textContent = decodeText(bytes, truncated) || '（空文件）';
                            if (truncated) metaEl.textContent += ' · 仅显示前 512 KB';
                        })
                        .catch(() => {
                            if (my !== seq) return;
                            holder.textContent = '';
                            const info = document.createElement('div');
                            info.className = 'pf-viewer-info';
                            const ext = document.createElement('div');
                            ext.className = 'pf-viewer-ext';
                            ext.textContent = file.ext ? file.ext.toUpperCase() : '文本';
                            const tip = document.createElement('div');
                            tip.className = 'pf-viewer-tip';
                            tip.textContent = '文本读取失败，可点击右上角「本机打开」。';
                            info.append(ext, tip);
                            holder.appendChild(info);
                        });
                } else {
                    const info = document.createElement('div');
                    info.className = 'pf-viewer-info';
                    const ext = document.createElement('div');
                    ext.className = 'pf-viewer-ext';
                    ext.textContent = file.ext ? file.ext.toUpperCase() : '文件';
                    const tip = document.createElement('div');
                    tip.className = 'pf-viewer-tip';
                    tip.textContent = '该格式暂不支持内置预览，可点击右上角「本机打开」。';
                    info.append(ext, tip);
                    body.appendChild(info);
                }
                mask.hidden = false;
                mask.querySelector('.pf-viewer-close').focus();
            },
        };
        return viewer;
    }

    function openFile(file) {
        ensureViewer().open(file);
    }

    /* ---------- 悬浮气泡（名称/备注截断时显示全文） ---------- */
    const tipEl = document.createElement('div');
    tipEl.className = 'pf-tip';
    tipEl.hidden = true;
    document.body.appendChild(tipEl);
    let tipTimer = null;
    let tipAnchor = null;

    function hideTip() {
        if (tipTimer) { clearTimeout(tipTimer); tipTimer = null; }
        tipAnchor = null;
        tipEl.hidden = true;
    }

    function showTip(anchor) {
        tipEl.textContent = anchor.dataset.pfTip;
        tipEl.hidden = false;
        tipEl.style.left = '0px';
        tipEl.style.top = '0px';
        const rect = anchor.getBoundingClientRect();
        const tw = tipEl.offsetWidth;
        const th = tipEl.offsetHeight;
        let left = Math.min(rect.left, window.innerWidth - tw - 8);
        left = Math.max(8, left);
        let top = rect.bottom + 6;
        if (top + th > window.innerHeight - 8) top = rect.top - th - 6;
        top = Math.max(8, top);
        tipEl.style.left = left + 'px';
        tipEl.style.top = top + 'px';
    }

    document.addEventListener('mouseover', (e) => {
        const anchor = e.target.closest('[data-pf-tip]');
        if (!anchor || anchor === tipAnchor) return;
        hideTip();
        tipAnchor = anchor;
        tipTimer = setTimeout(() => {
            tipTimer = null;
            if (tipAnchor === anchor) showTip(anchor);
        }, 350);
    });
    document.addEventListener('mouseout', (e) => {
        const anchor = e.target.closest('[data-pf-tip]');
        if (!anchor) return;
        if (e.relatedTarget && anchor.contains(e.relatedTarget)) return;
        hideTip();
    });
    window.addEventListener('scroll', hideTip, true);

    /* ---------- 右键菜单关闭 ---------- */
    document.addEventListener('click', (e) => {
        if (ctxMenuEl && !ctxMenuEl.contains(e.target)) closeCtxMenu();
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeCtxMenu();
    });
    window.addEventListener('scroll', closeCtxMenu, true);
    window.addEventListener('resize', closeCtxMenu);

    /* ---------- 事件绑定 ---------- */
    rootBtn.addEventListener('click', () => {
        if (!state.bound) { openBindDialog(); return; }
        navigate('');
    });
    rootChangeBtn.addEventListener('click', openBindDialog);
    mkdirBtn.addEventListener('click', openMkdir);
    sortThs.forEach((th) => {
        th.addEventListener('click', (e) => {
            if (e.target.closest('.pf-col-grip')) return;
            const key = th.dataset.sort;
            if (state.sort.key !== key) state.sort = { key, dir: 1 };
            else if (state.sort.dir === 1) state.sort = { key, dir: -1 };
            else state.sort = { key: '', dir: 1 };
            renderList();
        });
    });
    RESIZABLE_COLS.forEach((key) => {
        const grip = document.createElement('span');
        grip.className = 'pf-col-grip';
        grip.title = '拖动调整列宽，双击恢复默认';
        grip.addEventListener('mousedown', (e) => beginColDrag(key, e));
        grip.addEventListener('click', (e) => e.stopPropagation());
        grip.addEventListener('dblclick', (e) => {
            e.preventDefault();
            e.stopPropagation();
            resetColWidth(key);
        });
        thByCol[key].appendChild(grip);
    });
    bindPickBtn.addEventListener('click', async () => {
        bindPickBtn.disabled = true;
        try {
            const path = await pickDirectory();
            if (path) bindPathInp.value = path;
        } catch (err) {
            setMsg(err.message, 'error');
        }
        bindPickBtn.disabled = false;
    });
    bindSaveBtn.addEventListener('click', bindFromGuide);
    bindPathInp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') bindFromGuide();
    });
    searchInp.addEventListener('input', () => {
        state.keyword = searchInp.value.trim().toLowerCase();
        renderList();
    });
    searchInp.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && searchInp.value) {
            searchInp.value = '';
            state.keyword = '';
            renderList();
        }
    });
    bindDropTarget(mainEl, () => state.path);
    window.addEventListener('dragover', (e) => { if (hasDrop(e)) e.preventDefault(); });
    window.addEventListener('drop', (e) => { if (hasDrop(e)) e.preventDefault(); });

    /* ---------- 启动 ---------- */
    initColWidths();
    navigate('').catch((err) => setMsg(err.message, 'error'));
})();
