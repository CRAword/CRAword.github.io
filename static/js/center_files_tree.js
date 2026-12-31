/* 中心文件汇总 · 目录树视图
   - 每次只显示一个中心；底部中心页签与表格视图的当前工作表同步
   - 文件夹右侧为本层文件数与含子级总数；Markdown 只导出当前中心 */
(function () {
    'use strict';
    const pane = document.getElementById('ftTree');
    if (!pane) return;

    const rootEl = document.getElementById('ftTreeRoot');
    const scrollEl = document.querySelector('.ft-tree-scroll');
    const tabBar = document.getElementById('ftCenters');
    const metaEl = document.getElementById('ftMeta');
    const msgEl = document.getElementById('ftMsg');
    const exportBtn = document.getElementById('ftExport');
    const hintEl = document.querySelector('.ft-hint');
    const viewBtns = Array.from(document.querySelectorAll('.ft-view'));
    const tabs = Array.from(document.querySelectorAll('.ft-center-tab'));
    const projectName = pane.dataset.name || '';

    const FILE_ICON_KINDS = {
        PDF: 'pdf', Word: 'word', Excel: 'excel', PPT: 'ppt',
        图片: 'image', 压缩包: 'archive', 文本: 'text',
    };
    const RICH_FILE_ICONS = {
        pdf: { top: '#F03B40', base: '#E5252A', label: 'PDF', size: 4.7, y: 19.1 },
        word: { top: '#2E6FD6', base: '#185ABD', label: 'W', size: 7.6, y: 19.4 },
        excel: { top: '#1E9A58', base: '#107C41', label: 'X', size: 7.6, y: 19.4 },
        ppt: { top: '#E05A35', base: '#C43E1C', label: 'P', size: 7.6, y: 19.4 },
    };
    let richSeq = 0;

    const ICON_FOLDER = '<svg class="ftl-folder" viewBox="0 0 24 24">' +
        '<path d="M2.8 7a2 2 0 0 1 2-2h4.1a2 2 0 0 1 1.56.75l.88 1.1h7.86a2 2 0 0 1 2 2v7.9a2 2 0 0 1-2 2H4.8a2 2 0 0 1-2-2z"/>' +
        '</svg>';
    const ICON_NOTE = '<svg viewBox="0 0 24 24">' +
        '<path d="M4.5 5.5h15v10.2H9.6l-3.6 3.4z"/><path d="M8 9h8M8 12h5"/>' +
        '</svg>';

    const state = {
        centers: [],
        activeId: null,
        pendingSheet: null,
        view: 'tree',
    };
    let msgTimer = null;

    function esc(value) {
        return String(value).replace(/[&<>"']/g, (ch) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        }[ch]));
    }

    function fileIcon(format) {
        const kind = FILE_ICON_KINDS[format] || 'other';
        const rich = RICH_FILE_ICONS[kind];
        if (rich) {
            const gid = 'ftl-ico-grad-' + (++richSeq);
            return '<svg class="ftl-file ftl-rich" viewBox="0 0 24 24">' +
                '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1">' +
                '<stop offset="0" stop-color="' + rich.top + '"/>' +
                '<stop offset="1" stop-color="' + rich.base + '"/></linearGradient></defs>' +
                '<path class="ftl-rich-page" style="fill:url(#' + gid + ')" d="M6.3 2.4h8.1l4.6 4.6v14.7H6.3z"/>' +
                '<path class="ftl-rich-corner" d="M14.4 2.4l4.6 4.6h-4.6z"/>' +
                '<path class="ftl-rich-rule" d="M8.2 14.7h8.2"/>' +
                '<text class="ftl-rich-label" x="12" y="' + rich.y + '" text-anchor="middle" font-size="' + rich.size + '">' + rich.label + '</text>' +
                '</svg>';
        }
        return '<svg class="ftl-file ftl-file--' + kind + '" viewBox="0 0 24 24">' +
            '<path d="M7.2 3.5h6.2l4.6 4.6v12.4H7.2z"/>' +
            '<path d="M13.4 3.5v4.6h4.6"/>' +
            '<path class="ftl-fold" d="M13.4 3.5v4.6h4.6z"/>' +
            '</svg>';
    }

    function countText(node) {
        if (!node.count) return '0 个文件';
        return '本层 ' + node.files + ' · 含子级 ' + node.count;
    }

    function centerMeta(center) {
        if (center.state === 'unbound') return '未绑定目录';
        if (center.state === 'missing') return '目录不可用';
        return countText(center);
    }

    function appendNodes(html, nodes, depth) {
        const pad = depth * 16 + 4;
        nodes.forEach((node) => {
            if (node.type === 'folder') {
                const open = depth === 1;
                const hasKids = node.children.length > 0;
                html.push('<div class="ftl-row ftl-row--dir" style="padding-left:' + pad + 'px"' +
                    (hasKids ? ' data-open="' + (open ? 1 : 0) + '"' : '') + '>');
                html.push('<span class="ftl-caret' +
                    (hasKids ? (open ? ' ftl-caret--open' : '') : ' ftl-caret--none') + '">▸</span>');
                html.push('<span class="ftl-ico">' + ICON_FOLDER + '</span>');
                html.push('<span class="ftl-name">' + esc(node.name) + '</span>');
                html.push('<span class="ftl-meta">' + esc(countText(node)) + '</span>');
                html.push('</div>');
                if (hasKids) {
                    html.push('<div class="ftl-children"' + (open ? '' : ' hidden') + '>');
                    appendNodes(html, node.children, depth + 1);
                    html.push('</div>');
                }
                return;
            }
            html.push('<div class="ftl-row ftl-row--file" style="padding-left:' + pad + 'px">');
            html.push('<span class="ftl-caret ftl-caret--none">▸</span>');
            html.push('<span class="ftl-ico">' + fileIcon(node.format) + '</span>');
            html.push('<span class="ftl-name">' + esc(node.name) + '</span>');
            html.push('<span class="ftl-meta">');
            html.push('<span class="ftl-fmt">' + esc(node.format) + '</span>');
            html.push('<span class="ftl-size">' + esc(node.size) + '</span>');
            html.push('<span class="ftl-time">' + esc(node.mtime) + '</span>');
            if (node.note) {
                html.push('<button type="button" class="ftl-note" data-ft-note="' + esc(node.note) +
                    '" aria-label="查看备注">' + ICON_NOTE + '</button>');
            }
            html.push('</span></div>');
        });
    }

    function activeCenter() {
        return state.centers.find((item) => item.id === state.activeId) || null;
    }

    function render() {
        const center = activeCenter();
        const html = [];
        if (!center) {
            html.push('<div class="ftl-empty">还没有中心</div>');
        } else {
            html.push('<div class="ftl-row ftl-row--root">');
            html.push('<span class="ftl-caret ftl-caret--none">▸</span>');
            html.push('<span class="ftl-ico">' + ICON_FOLDER + '</span>');
            html.push('<span class="ftl-name">' + esc(center.label) + '</span>');
            html.push('<span class="ftl-meta">' + esc(centerMeta(center)) + '</span>');
            html.push('</div>');
            if (center.children.length) {
                html.push('<div class="ftl-children">');
                appendNodes(html, center.children, 1);
                html.push('</div>');
            }
        }
        rootEl.innerHTML = html.join('');
        requestAnimationFrame(() => {
            markTips(rootEl);
            markTabTips();
        });
    }

    function setAll(open) {
        rootEl.querySelectorAll('.ftl-row[data-open]').forEach((row) => {
            row.dataset.open = open ? '1' : '0';
            const kids = row.nextElementSibling;
            if (kids && kids.classList.contains('ftl-children')) kids.hidden = !open;
            const caret = row.querySelector('.ftl-caret');
            if (caret) caret.classList.toggle('ftl-caret--open', open);
        });
        if (open) requestAnimationFrame(() => markTips(rootEl));
    }

    /* ---------- 中心页签与表格同步 ---------- */
    function paintTabs() {
        tabs.forEach((tab) => {
            const active = Number(tab.dataset.centerId) === state.activeId;
            tab.classList.toggle('is-active', active);
            tab.setAttribute('aria-selected', active ? 'true' : 'false');
        });
    }

    function syncSheet() {
        if (state.activeId == null) return;
        const sheetId = 'center-' + state.activeId;
        const setter = window.__ftSetActiveSheet;
        if (typeof setter === 'function' && setter(sheetId)) {
            state.pendingSheet = null;
            return;
        }
        state.pendingSheet = sheetId;
    }

    function selectCenter(id) {
        if (id === state.activeId) return;
        state.activeId = id;
        state.pendingSheet = null;
        hideTip();
        paintTabs();
        render();
        if (scrollEl) scrollEl.scrollTop = 0;
        syncSheet();
    }

    if (tabBar) {
        tabBar.addEventListener('click', (e) => {
            const tab = e.target.closest('.ft-center-tab');
            if (!tab) return;
            const id = Number(tab.dataset.centerId);
            if (!Number.isNaN(id)) selectCenter(id);
        });
    }
    window.addEventListener('ft-ready', () => {
        if (state.pendingSheet) {
            const setter = window.__ftSetActiveSheet;
            if (typeof setter === 'function') setter(state.pendingSheet);
            state.pendingSheet = null;
        }
    });

    function markTabTips() {
        tabs.forEach((tab) => {
            if (tab.scrollWidth > tab.clientWidth + 1) tab.dataset.ftTip = tab.textContent.trim();
            else if (tab.dataset.ftTip) delete tab.dataset.ftTip;
        });
    }

    /* ---------- 名称/备注气泡 ---------- */
    const tipEl = document.createElement('div');
    tipEl.className = 'pf-tip';
    tipEl.hidden = true;
    document.body.appendChild(tipEl);
    let tipTimer = null;
    let tipAnchor = null;
    let tipPinned = false;

    function hideTip() {
        if (tipTimer) { clearTimeout(tipTimer); tipTimer = null; }
        tipAnchor = null;
        tipPinned = false;
        tipEl.hidden = true;
    }

    function placeTip(anchor, text) {
        tipEl.textContent = text;
        tipEl.hidden = false;
        tipEl.style.left = '0px';
        tipEl.style.top = '0px';
        const rect = anchor.getBoundingClientRect();
        const width = tipEl.offsetWidth;
        const height = tipEl.offsetHeight;
        let left = Math.min(rect.left, window.innerWidth - width - 8);
        left = Math.max(8, left);
        let top = rect.bottom + 6;
        if (top + height > window.innerHeight - 8) top = rect.top - height - 6;
        top = Math.max(8, top);
        tipEl.style.left = left + 'px';
        tipEl.style.top = top + 'px';
    }

    function markTips(scope) {
        (scope || rootEl).querySelectorAll('.ftl-name').forEach((el) => {
            if (el.dataset.ftTip) return;
            if (el.scrollWidth > el.clientWidth + 1) el.dataset.ftTip = el.textContent;
        });
    }

    function showNote(button) {
        const text = button.dataset.ftNote || '';
        if (!text) return;
        if (tipPinned && tipAnchor === button) {
            hideTip();
            return;
        }
        hideTip();
        tipAnchor = button;
        tipPinned = true;
        placeTip(button, text);
    }

    document.addEventListener('mouseover', (e) => {
        if (tipPinned) return;
        const anchor = e.target.closest('[data-ft-tip]');
        if (!anchor || anchor === tipAnchor) return;
        hideTip();
        tipAnchor = anchor;
        tipTimer = setTimeout(() => {
            tipTimer = null;
            if (tipAnchor === anchor) placeTip(anchor, anchor.dataset.ftTip);
        }, 320);
    });
    document.addEventListener('mouseout', (e) => {
        if (tipPinned) return;
        const anchor = e.target.closest('[data-ft-tip]');
        if (!anchor) return;
        if (e.relatedTarget && anchor.contains(e.relatedTarget)) return;
        hideTip();
    });
    document.addEventListener('click', (e) => {
        if (!tipPinned || tipEl.contains(e.target)) return;
        hideTip();
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') hideTip();
    });
    window.addEventListener('scroll', hideTip, true);
    let tipResizeTimer = null;
    window.addEventListener('resize', () => {
        hideTip();
        clearTimeout(tipResizeTimer);
        tipResizeTimer = setTimeout(() => {
            markTips(rootEl);
            markTabTips();
        }, 160);
    });

    /* ---------- 行展开/收起与备注 ---------- */
    rootEl.addEventListener('click', (e) => {
        const noteBtn = e.target.closest('.ftl-note');
        if (noteBtn) {
            e.stopPropagation();
            showNote(noteBtn);
            return;
        }
        const row = e.target.closest('.ftl-row[data-open]');
        if (!row) return;
        const kids = row.nextElementSibling;
        if (!kids || !kids.classList.contains('ftl-children')) return;
        const open = row.dataset.open === '1';
        row.dataset.open = open ? '0' : '1';
        kids.hidden = open;
        const caret = row.querySelector('.ftl-caret');
        if (caret) caret.classList.toggle('ftl-caret--open', !open);
        if (!open) requestAnimationFrame(() => markTips(kids));
    });

    /* ---------- Markdown ---------- */
    function treeLines(nodes, prefix, lines) {
        nodes.forEach((node, index) => {
            const last = index === nodes.length - 1;
            const branch = last ? '└─ ' : '├─ ';
            if (node.type === 'folder') {
                lines.push(prefix + branch + node.name + '/（' + countText(node) + '）');
                treeLines(node.children, prefix + (last ? '   ' : '│  '), lines);
            } else {
                lines.push(prefix + branch + node.name);
            }
        });
    }

    function markdownText() {
        const lines = ['# 中心文件目录 · ' + (projectName || '项目'), ''];
        const center = activeCenter();
        if (center) {
            lines.push(center.label + '（' + centerMeta(center) + '）');
            if (center.children.length) treeLines(center.children, '', lines);
            lines.push('');
        }
        return lines.join('\n').replace(/\n+$/, '\n');
    }

    function showMsg(text, isError) {
        if (!msgEl) return;
        msgEl.textContent = text;
        msgEl.className = 'ps-msg ' + (isError ? 'error' : 'success');
        clearTimeout(msgTimer);
        msgTimer = setTimeout(() => {
            msgEl.textContent = '';
            msgEl.className = 'ps-msg';
        }, isError ? 4000 : 1800);
    }

    async function copyMarkdown() {
        const text = markdownText();
        try {
            await navigator.clipboard.writeText(text);
            showMsg('已复制 Markdown 目录树');
            return;
        } catch (err) { /* 剪贴板不可用时走 execCommand */ }
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.left = '-9999px';
        document.body.appendChild(area);
        area.select();
        let copied = false;
        try {
            copied = document.execCommand('copy');
        } catch (err) {
            copied = false;
        }
        area.remove();
        showMsg(copied ? '已复制 Markdown 目录树' : '复制失败，请改用下载 .md', !copied);
    }

    function downloadMarkdown() {
        const now = new Date();
        const stamp = now.getFullYear() + String(now.getMonth() + 1).padStart(2, '0') +
            String(now.getDate()).padStart(2, '0');
        const center = activeCenter();
        const centerPart = center
            ? '-' + center.label.replace(/[\\/:*?"<>|]/g, '-').trim()
            : '';
        const blob = new Blob([markdownText()], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = '中心文件目录' + (projectName ? '-' + projectName : '') +
            centerPart + '-' + stamp + '.md';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        showMsg('已下载 Markdown 目录树');
    }

    /* ---------- 视图切换 ---------- */
    function setView(next) {
        state.view = next === 'table' ? 'table' : 'tree';
        viewBtns.forEach((btn) => {
            const active = btn.dataset.view === state.view;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        const tree = state.view === 'tree';
        pane.hidden = !tree;
        const body = pane.parentElement;
        if (body) body.classList.toggle('ft-tree-view', tree);
        if (hintEl) hintEl.hidden = tree;
        if (exportBtn) exportBtn.hidden = tree;
        hideTip();
        if (!tree) {
            syncSheet();
            setTimeout(() => window.dispatchEvent(new Event('resize')), 60);
        }
    }

    viewBtns.forEach((btn) => {
        btn.addEventListener('click', () => setView(btn.dataset.view));
    });
    document.querySelectorAll('[data-tree-act]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const act = btn.dataset.treeAct;
            if (act === 'expand' || act === 'collapse') {
                setAll(act === 'expand');
            } else if (act === 'copy') {
                copyMarkdown();
            } else if (act === 'download') {
                downloadMarkdown();
            }
        });
    });

    async function load() {
        const center = pane.dataset.center;
        const url = pane.dataset.src + (center ? '?center=' + encodeURIComponent(center) : '');
        try {
            const res = await fetch(url, { headers: { Accept: 'application/json' } });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.ok) throw new Error(data.msg || '目录加载失败');
            state.centers = Array.isArray(data.centers) ? data.centers : [];
            let activeId = data.active_center_id;
            if (!state.centers.some((item) => item.id === activeId)) {
                const first = state.centers.find((item) => item.count > 0) || state.centers[0];
                activeId = first ? first.id : null;
            }
            state.activeId = activeId;
            if (metaEl && data.meta) metaEl.textContent = data.meta;
            paintTabs();
            render();
            syncSheet();
        } catch (err) {
            rootEl.textContent = '目录加载失败：' + (err.message || err);
        }
    }

    setView('tree');
    load();
})();
