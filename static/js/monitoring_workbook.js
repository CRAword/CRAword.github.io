/* 监查记录表：随页面自动加载 Univer 工作簿并铺满工作区；顶栏胶囊显示该次监查的
   未完成待办，点开在下方浮出待办面板。弹窗编辑后回写工作簿，记录表保存后清单同步刷新 */
(function () {
    const tableEl = document.getElementById('mnwbTable');
    const overlay = document.getElementById('mnwbOverlay');
    if (!tableEl || !overlay) return;

    const logId = tableEl.dataset.log;
    const capsule = document.getElementById('mn-todo-capsule');
    const capsuleBtn = document.getElementById('mn-capsule-btn');
    const capsuleCount = document.getElementById('mn-capsule-count');
    const capsuleState = document.getElementById('mn-capsule-state');
    const panel = document.getElementById('mn-todo-panel');
    const factsEl = document.getElementById('mn-todo-facts');
    const listEl = document.getElementById('mn-todo-list');
    const doneSec = document.getElementById('mn-todo-done');
    const doneListEl = document.getElementById('mn-todo-done-list');
    const doneCountEl = document.getElementById('mn-todo-done-count');
    const doneToggle = document.getElementById('mn-todo-done-toggle');
    let todoSheetId = logId ? 'mn-log-' + logId + '-todo' : '';
    let todos = [];
    let columns = {};
    let logMeta = null;
    let snapshotAt = '';
    let groupOpen = false;
    let bundleLoaded = false;

    function ensureLoaded() {
        if (bundleLoaded || window.__mnwbOpen) return;
        bundleLoaded = true;
        const css = document.createElement('link');
        css.rel = 'stylesheet';
        css.href = '/static/univer/followup-table.css';
        document.head.appendChild(css);
        const script = document.createElement('script');
        script.type = 'module';
        script.src = '/static/univer/followup-table.js';
        script.addEventListener('error', function () {
            bundleLoaded = false;
            const empty = document.getElementById('mnwbEmpty');
            if (empty) {
                empty.hidden = false;
                empty.textContent = '表格组件加载失败，请刷新页面重试';
            }
        });
        document.body.appendChild(script);
    }

    /* ---------------- 待办清单 ---------------- */

    const todoApi = '/api/monitoring/logs/' + encodeURIComponent(logId) + '/todos';

    async function loadTodos() {
        if (!panel || !logId) return;
        try {
            const data = await api('GET', todoApi);
            todos = data.items || [];
            columns = data.columns || {};
            logMeta = data.log || null;
            snapshotAt = data.snapshot_at || '';
            if (data.sheet_id) todoSheetId = data.sheet_id;
            renderTodos();
        } catch (err) {
            /* 清单读取失败不占位，记录表照常可用 */
        }
    }

    let reloadTimer = null;
    function scheduleLoadTodos() {
        clearTimeout(reloadTimer);
        reloadTimer = setTimeout(loadTodos, 250);
    }

    function parseYmd(text) {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text || '');
        if (!m) return null;
        return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    }

    function daysSince(date) {
        if (!date) return null;
        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        return Math.round((today - date) / 86400000);
    }

    function spanDays(start, end) {
        if (!start) return null;
        const stop = end || start;
        return Math.max(1, Math.round((stop - start) / 86400000) + 1);
    }

    /* 胶囊显示待跟进天数；面板头部是监查类型、监查日期、监查天数与报告日期 */
    function renderMeta() {
        const meta = logMeta || {};
        const tag = [meta.type, meta.mode].filter(Boolean).join('·');
        const start = parseYmd(meta.date);
        const end = parseYmd(meta.end_date);
        const range = meta.date
            ? (meta.end_date && meta.end_date !== meta.date
                ? esc(meta.date) + ' 至 ' + esc(meta.end_date)
                : esc(meta.date))
            : '';
        const span = spanDays(start, end);
        const baseline = parseYmd(meta.report_date) || end || start;
        const days = daysSince(baseline);

        if (days > 0) {
            capsuleState.className = 'mn-todo-state mn-todo-state--follow';
            capsuleState.textContent = '待跟进' + days + '天';
            capsuleState.hidden = false;
        } else if (days === 0) {
            capsuleState.className = 'mn-todo-state mn-todo-state--open';
            capsuleState.textContent = '今天';
            capsuleState.hidden = false;
        } else {
            capsuleState.hidden = true;
        }

        if (!factsEl) return;
        const facts = [];
        if (tag) {
            facts.push('<span class="mn-todo-fact"><span class="tk-type tk-type--monitor">' +
                esc(tag) + '</span></span>');
        }
        if (range) {
            facts.push('<span class="mn-todo-fact"><span class="mn-todo-facts-k">监查日期</span>' +
                range + '</span>');
        }
        if (span) {
            facts.push('<span class="mn-todo-fact"><span class="mn-todo-facts-k">监查</span>' +
                span + '天</span>');
        }
        facts.push('<span class="mn-todo-fact"><span class="mn-todo-facts-k">报告日期</span>' +
            (meta.report_date ? esc(meta.report_date) : '未填') + '</span>');
        facts.push('<span class="mn-todo-fact mn-todo-note">需跟踪的问题 · 快照 ' +
            (snapshotAt ? esc(snapshotAt.slice(0, 16)) : '未保存') +
            '，之后新增的记录不进入本次待办</span>');
        factsEl.innerHTML = facts.join('');
    }

    function todoRow(item, done) {
        return '<div class="todo-item' + (done ? ' is-done' : '') + '">' +
            '<div class="todo-card is-todo" role="button" tabindex="0" data-row="' + item.row + '">' +
                '<span class="todo-check' + (done ? ' is-done' : '') + '" aria-hidden="true"></span>' +
                (item.content ? '<span class="mn-todo-content" data-tip="' + esc(item.content) + '">' +
                    '<span class="mn-todo-content-text">' + esc(item.content) + '</span></span>' : '') +
                '<span class="todo-main-text">' + esc(item.text) + '</span>' +
                '<span class="mn-todo-state mn-todo-state--' + (done ? 'done' : 'open') + '">' +
                    (done ? '已完成' : '未完成') + '</span>' +
            '</div>' +
        '</div>';
    }

    /* 只有被截断的监查内容胶囊才挂悬停气泡 */
    function markClippedChips(grid) {
        if (!grid) return;
        grid.querySelectorAll('.mn-todo-content').forEach(function (chip) {
            const text = chip.firstElementChild;
            if (text && text.scrollWidth > text.clientWidth) {
                chip.dataset.tip = text.textContent;
            } else {
                delete chip.dataset.tip;
            }
        });
    }

    function renderTodos() {
        if (!capsule) return;
        const hasAny = todos.length > 0;
        capsule.hidden = !hasAny;
        if (!hasAny) {
            setOpen(false);
            return;
        }
        const open = todos.filter(function (item) { return item.status !== '已完成'; });
        const done = todos.filter(function (item) { return item.status === '已完成'; });
        capsuleCount.textContent = open.length + '条';
        renderMeta();
        listEl.innerHTML = open.map(function (item) { return todoRow(item, false); }).join('');
        doneSec.hidden = done.length === 0;
        doneCountEl.textContent = '共 ' + done.length + ' 条';
        doneListEl.innerHTML = done.map(function (item) { return todoRow(item, true); }).join('');
        markClippedChips(listEl);
        markClippedChips(doneListEl);
        if (done.length && !doneSec.classList.contains('is-open') && !doneSec.dataset.seen) {
            doneSec.classList.add('is-open');
            doneSec.dataset.seen = '1';
        }
    }

    /* 弹窗保存后同步已载入的工作簿内存，避免记录表自动保存把改动盖回去 */
    function patchWorkbook(row, fields) {
        if (typeof window.__mnwbPatchCells !== 'function' || !todoSheetId) return;
        const edits = [];
        if (columns.content != null) {
            edits.push({ row: row, col: columns.content, value: fields.content || '' });
        }
        edits.push({ row: row, col: columns.text, value: fields.text || '' });
        edits.push({ row: row, col: columns.status, value: fields.status || '' });
        if (columns.note != null) {
            edits.push({ row: row, col: columns.note, value: fields.note || '' });
        }
        window.__mnwbPatchCells(todoSheetId, edits);
    }

    function openTodoModal(item) {
        window.MnTodoForm.open({
            logId: logId,
            item: item,
            columns: columns,
            onSaved: async function (payload) {
                patchWorkbook(item.row, payload);
                await loadTodos();
            },
            onDelete: async function () {
                patchWorkbook(item.row, { content: '', text: '', status: '', note: '' });
                await loadTodos();
            },
        });
    }

    function bindRowOpen(container) {
        if (!container) return;
        container.addEventListener('click', function (e) {
            const card = e.target.closest('.todo-card[data-row]');
            if (!card) return;
            const item = todos.find(function (x) { return String(x.row) === card.dataset.row; });
            if (item) openTodoModal(item);
        });
        container.addEventListener('keydown', function (e) {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            const card = e.target.closest('.todo-card[data-row]');
            if (!card) return;
            e.preventDefault();
            card.click();
        });
    }

    function setOpen(next) {
        groupOpen = next;
        if (!capsule) return;
        if (next && window.MnPrompt) window.MnPrompt.close();
        capsule.classList.toggle('is-open', next);
        if (panel) panel.hidden = !next;
        if (capsuleBtn) capsuleBtn.setAttribute('aria-expanded', next ? 'true' : 'false');
    }

    window.MnTodoPanel = { close: function () { setOpen(false); } };

    if (panel && capsule && logId) {
        bindRowOpen(listEl);
        bindRowOpen(doneListEl);
        capsuleBtn.addEventListener('click', function () { setOpen(!groupOpen); });
        if (doneToggle) {
            doneToggle.addEventListener('click', function () {
                doneSec.classList.toggle('is-open');
            });
        }
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && groupOpen) setOpen(false);
        }, true);
        window.addEventListener('mnwb:saved', scheduleLoadTodos);
        loadTodos();
    }

    ensureLoaded();
})();
