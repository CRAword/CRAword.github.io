/* 监查提示侧栏：本中心当前全部业务记录的实时汇总，每次打开重新取数。
   每行三态：未监查 / 已监查 / 已归档——
   点未监查标为已监查；点已监查弹出「归档 / 取消监查」；点已归档取消归档。
   多选模式下按当前档批量做同样的操作。与监查待办互斥：打开一边收起另一边。 */
(function () {
    const page = document.querySelector('.mon-log-page[data-center]');
    const capsule = document.getElementById('mn-prompt-capsule');
    const shell = document.getElementById('nw-root');
    if (!page || !capsule || !shell) return;

    const CENTER_ID = Number(page.dataset.center);
    const API = '/api/centers/' + CENTER_ID + '/monitoring-prompt';
    const ACTION_TEXT = { check: '标为已监查', uncheck: '取消监查', archive: '归档', unarchive: '取消归档' };
    const ACTION_DONE = { check: '已标为已监查', uncheck: '已取消监查', archive: '已归档', unarchive: '已取消归档' };

    let pane = null;
    let rows = [];
    let categories = [];
    let picked = null;
    let status = 'open';
    let query = '';
    let open = false;
    let loading = false;
    let errorText = '';
    let loadSeq = 0;
    let shown = [];
    let shownMap = {};
    let msgTimer = null;
    let multi = false;
    let selected = new Set();
    let confirmAction = '';
    let pop = null;
    let popRow = null;

    const q = function (sel) { return pane ? pane.querySelector(sel) : null; };
    const rowKey = function (row) { return row.kind + '|' + row.record_id; };
    const catLabel = function (name) { return name === '中心文件夹' ? '文件夹' : name; };
    const HINT_TEXT = { open: ACTION_TEXT.check, done: ACTION_TEXT.archive, archived: ACTION_TEXT.unarchive };

    function statusBtn(key, label) {
        return '<button type="button" data-status="' + key + '">' + label +
            '<span class="mnp-n" data-n="' + key + '">0</span></button>';
    }

    function buildPane() {
        const el = document.createElement('aside');
        el.className = 'mnp-pane';
        el.id = 'mnp-pane';
        el.hidden = true;
        el.setAttribute('aria-label', '监查提示');
        el.innerHTML =
            '<div class="mnp-head">' +
                '<div class="mnp-headtop">' +
                    '<span class="mnp-title">监查提示</span>' +
                    '<span class="mnp-desc">我是否查过 · 与监查待办分开记录</span>' +
                    '<span class="mnp-summary" id="mnp-summary"></span>' +
                    '<button type="button" class="icon-btn mnp-close" title="关闭（Esc）" aria-label="关闭监查提示">✕</button>' +
                '</div>' +
                '<div class="mnp-filters">' +
                    '<div class="mnp-cat">' +
                        '<button type="button" class="input input-sm mnp-cat-btn" id="mnp-cat-btn" ' +
                            'aria-expanded="false" aria-haspopup="true">' +
                            '<span id="mnp-cat-label">全部类别</span>' +
                            '<span class="mnp-caret">▾</span>' +
                        '</button>' +
                        '<div class="mnp-cat-panel" id="mnp-cat-panel" hidden>' +
                            '<div class="mnp-cat-quick">' +
                                '<button type="button" class="mnp-quick-btn" data-act="all">全选</button>' +
                                '<button type="button" class="mnp-quick-btn" data-act="none">清空</button>' +
                            '</div>' +
                            '<div class="mnp-cat-list" id="mnp-cat-list"></div>' +
                        '</div>' +
                    '</div>' +
                    '<div class="segmented mnp-status" id="mnp-status">' +
                        statusBtn('open', '未监查') + statusBtn('done', '已监查') +
                        statusBtn('archived', '已归档') +
                    '</div>' +
                '</div>' +
                '<div class="mnp-filters mnp-filters-sub">' +
                    '<input type="search" class="input input-sm mnp-search" id="mnp-search" ' +
                        'placeholder="搜索内容 / 详情" autocomplete="off">' +
                    '<button type="button" class="input input-sm mnp-multi-btn" id="mnp-multi-btn">多选</button>' +
                '</div>' +
                '<div class="mnp-msg" id="mnp-msg" hidden></div>' +
            '</div>' +
            '<div class="mnp-body" id="mnp-body"></div>' +
            '<div class="mnp-multi-bar" id="mnp-multi-bar" hidden>' +
                '<span class="mnp-multi-count" id="mnp-multi-count">已选 0 条</span>' +
                '<span class="mnp-multi-actions" id="mnp-multi-actions"></span>' +
            '</div>';
        shell.appendChild(el);

        el.querySelector('.mnp-close').addEventListener('click', function () { setOpen(false); });
        el.querySelector('#mnp-status').addEventListener('click', function (e) {
            const btn = e.target.closest('button[data-status]');
            if (!btn) return;
            status = btn.dataset.status;
            clearSelection();
            render();
        });
        const search = el.querySelector('#mnp-search');
        search.addEventListener('input', function () {
            query = search.value;
            clearSelection();
            render();
        });
        el.querySelector('#mnp-multi-btn').addEventListener('click', function () {
            multi = !multi;
            clearSelection();
            render();
        });

        const catBtn = el.querySelector('#mnp-cat-btn');
        const catPanel = el.querySelector('#mnp-cat-panel');
        catBtn.addEventListener('click', function () {
            const next = catPanel.hidden;
            catPanel.hidden = !next;
            catBtn.setAttribute('aria-expanded', next ? 'true' : 'false');
        });
        catPanel.addEventListener('click', function (e) {
            const act = e.target.closest('.mnp-quick-btn');
            if (!act) return;
            if (act.dataset.act === 'all') picked = new Set(categories);
            else picked = new Set();
            clearSelection();
            render();
            syncCatChecks();
        });
        el.querySelector('#mnp-cat-list').addEventListener('change', function (e) {
            const box = e.target.closest('input[type="checkbox"]');
            if (!box) return;
            if (box.checked) picked.add(box.value);
            else picked.delete(box.value);
            clearSelection();
            render();
        });

        const body = el.querySelector('#mnp-body');
        body.addEventListener('click', function (e) {
            const rowEl = e.target.closest('.mnp-row[data-key]');
            if (!rowEl) return;
            if (multi) {
                toggleSelect(rowEl);
                return;
            }
            const row = shownMap[rowEl.dataset.key];
            if (!row) return;
            closePop();
            if (row.archived) applyAction('unarchive', [row]);
            else if (row.checked) openPop(rowEl, row);
            else applyAction('check', [row]);
        });
        body.addEventListener('change', function (e) {
            const all = e.target.closest('#mnp-sel-all');
            if (!all || !multi) return;
            shown.forEach(function (row) {
                if (all.checked) selected.add(rowKey(row));
                else selected.delete(rowKey(row));
            });
            confirmAction = '';
            pane.querySelectorAll('#mnp-body .mnp-row[data-key]').forEach(function (rowEl) {
                const hit = selected.has(rowEl.dataset.key);
                const cb = rowEl.querySelector('.mnp-row-cb');
                if (cb) cb.checked = hit;
                rowEl.classList.toggle('is-selected', hit);
            });
            updateSelAll();
            renderMultiBar();
        });
        body.addEventListener('scroll', function () { closePop(); });

        el.querySelector('#mnp-multi-bar').addEventListener('click', function (e) {
            const btn = e.target.closest('button[data-multi]');
            if (!btn) return;
            const act = btn.dataset.multi;
            if (act === 'cancel') {
                confirmAction = '';
                renderMultiBar();
                return;
            }
            if (act === 'go') {
                const action = confirmAction;
                confirmAction = '';
                if (!action) return;
                const list = rows.filter(function (row) { return selected.has(rowKey(row)); });
                applyAction(action, list);
                return;
            }
            if (!selected.size) return;
            confirmAction = act;
            renderMultiBar();
        });

        document.addEventListener('click', function (e) {
            if (pop && !pop.hidden && !e.target.closest('.mnp-pop') &&
                !e.target.closest('.mnp-row')) {
                closePop();
            }
            if (catPanel.hidden) return;
            if (e.target.closest('.mnp-cat')) return;
            catPanel.hidden = true;
            catBtn.setAttribute('aria-expanded', 'false');
        });
        document.addEventListener('keydown', function (e) {
            if (e.key !== 'Escape') return;
            if (pop && !pop.hidden) {
                closePop();
                return;
            }
            if (!catPanel.hidden) {
                catPanel.hidden = true;
                catBtn.setAttribute('aria-expanded', 'false');
                return;
            }
            if (open) setOpen(false);
        }, true);
        window.addEventListener('resize', function () { closePop(); });

        pane = el;
    }

    function setOpen(next) {
        if (!pane) buildPane();
        open = next;
        pane.hidden = !next;
        capsule.classList.toggle('is-open', next);
        capsule.setAttribute('aria-expanded', next ? 'true' : 'false');
        if (next) {
            if (window.MnTodoPanel) window.MnTodoPanel.close();
            load();
        } else {
            closePop();
            multi = false;
            clearSelection();
            const panel = q('#mnp-cat-panel');
            if (panel) {
                panel.hidden = true;
                q('#mnp-cat-btn').setAttribute('aria-expanded', 'false');
            }
        }
        requestAnimationFrame(function () {
            window.dispatchEvent(new Event('resize'));
        });
    }

    window.MnPrompt = { close: function () { if (open) setOpen(false); } };

    async function load() {
        const seq = ++loadSeq;
        loading = true;
        errorText = '';
        renderBody();
        try {
            const data = await api('GET', API);
            if (seq !== loadSeq || !open) return;
            rows = data.rows || [];
            categories = data.categories || [];
            if (picked === null) {
                picked = new Set(categories);
                const listEl = q('#mnp-cat-list');
                listEl.innerHTML = categories.map(function (name) {
                    return '<label class="mnp-cat-item"><input type="checkbox" value="' +
                        esc(name) + '" checked><span>' + esc(catLabel(name)) + '</span></label>';
                }).join('');
            } else {
                picked = new Set(Array.from(picked).filter(function (name) {
                    return categories.indexOf(name) >= 0;
                }));
            }
            clearSelection();
            loading = false;
            render();
        } catch (err) {
            if (seq !== loadSeq || !open) return;
            loading = false;
            errorText = err.message;
            render();
        }
    }

    function baseRows() {
        const needle = query.trim().toLowerCase();
        return rows.filter(function (row) {
            if (picked && !picked.has(row.category)) return false;
            if (!needle) return true;
            return [row.category, row.content, row.detail, row.date, row.flag]
                .join(' ').toLowerCase().indexOf(needle) >= 0;
        });
    }

    function clearSelection() {
        selected = new Set();
        confirmAction = '';
    }

    function render() {
        if (!pane) return;
        const base = baseRows();
        let checkedCount = 0;
        let archivedCount = 0;
        base.forEach(function (row) {
            if (row.archived) archivedCount += 1;
            else if (row.checked) checkedCount += 1;
        });
        const total = base.length;
        const openCount = total - checkedCount - archivedCount;

        pane.querySelectorAll('#mnp-status button').forEach(function (btn) {
            btn.classList.toggle('active', btn.dataset.status === status);
        });
        const nOpen = q('[data-n="open"]');
        const nDone = q('[data-n="done"]');
        const nArchived = q('[data-n="archived"]');
        if (nOpen) nOpen.textContent = openCount;
        if (nDone) nDone.textContent = checkedCount;
        if (nArchived) nArchived.textContent = archivedCount;

        const summary = q('#mnp-summary');
        if (summary) {
            summary.textContent = total === rows.length ?
                '共 ' + rows.length + ' 条' : '筛出 ' + total + ' 条';
        }
        const multiBtn = q('#mnp-multi-btn');
        if (multiBtn) multiBtn.classList.toggle('is-on', multi);
        const label = q('#mnp-cat-label');
        if (label) {
            if (!categories.length || (picked && picked.size === categories.length)) {
                label.textContent = '全部类别';
            } else if (!picked || picked.size === 0) {
                label.textContent = '未选类别';
            } else if (picked.size === 1) {
                label.textContent = catLabel(Array.from(picked)[0]);
            } else {
                label.textContent = picked.size + ' 个类别';
            }
        }
        updateCapsule();
        renderBody(base);
    }

    function updateCapsule() {
        const count = rows.filter(function (row) { return !row.checked; }).length;
        const badge = document.getElementById('mn-prompt-count');
        if (!badge) return;
        badge.textContent = count ? '未监查 ' + count : '';
        badge.hidden = count === 0;
    }

    function matchStatus(row) {
        if (status === 'archived') return !!row.archived;
        if (status === 'done') return !!row.checked && !row.archived;
        return !row.checked;
    }

    function renderBody(base) {
        const body = q('#mnp-body');
        if (!body) return;
        if (loading) {
            body.innerHTML = '<div class="mnp-empty">正在加载…</div>';
            renderMultiBar();
            return;
        }
        if (errorText) {
            body.innerHTML = '<div class="mnp-empty mnp-empty--error">加载失败：' +
                esc(errorText) + '</div>';
            renderMultiBar();
            return;
        }
        if (!rows.length) {
            shown = [];
            body.innerHTML = '<div class="mnp-empty">本中心暂无记录</div>';
            renderMultiBar();
            return;
        }
        const list = base === undefined ? baseRows() : base;
        shown = list.filter(matchStatus);
        shownMap = {};
        shown.forEach(function (row) { shownMap[rowKey(row)] = row; });
        if (!shown.length) {
            body.innerHTML = '<div class="mnp-empty">没有符合条件的记录</div>';
            renderMultiBar();
            return;
        }
        const top = body.scrollTop;
        body.innerHTML =
            '<div class="mnp-list">' +
                (multi ? '<div class="mnp-selall"><input type="checkbox" id="mnp-sel-all" tabindex="-1">' +
                    '<label for="mnp-sel-all">全选当前 ' + shown.length + ' 条</label></div>' : '') +
                shown.map(rowHtml).join('') +
            '</div>';
        body.scrollTop = top;
        updateSelAll();
        renderMultiBar();
    }

    function detailText(row) {
        const detail = row.detail || '';
        const date = row.category === '中心文件夹' ? '' : (row.date || '');
        if (!date) return detail;
        const stamp = row.date_label ? row.date_label + ' ' + date : date;
        return detail ? stamp + ' · ' + detail : stamp;
    }

    function rowHtml(row) {
        const key = rowKey(row);
        const hit = selected.has(key);
        const detail = detailText(row);
        return '<div class="mnp-row' + (hit ? ' is-selected' : '') + '" data-key="' + esc(key) + '">' +
            (multi ? '<input type="checkbox" class="mnp-row-cb" tabindex="-1"' +
                (hit ? ' checked' : '') + '>' : '') +
            '<div class="mnp-row-main">' +
                '<div class="mnp-row-top">' +
                    '<span class="mnp-cat-tag">' + esc(catLabel(row.category)) + '</span>' +
                    '<span class="mnp-row-content" data-tip="' + esc(row.content) + '" data-tip-overflow>' +
                        esc(row.content) + '</span>' +
                    (row.flag ? '<span class="mnp-flag-tag">' + esc(row.flag) + '</span>' : '') +
                    (multi ? '' : '<span class="mnp-row-hint">' + HINT_TEXT[status] + '</span>') +
                '</div>' +
                (detail ?
                    '<div class="mnp-row-detail" data-tip="' + esc(detail) + '" data-tip-overflow>' + esc(detail) + '</div>' :
                    '<div class="mnp-row-detail"><span class="mnp-muted">—</span></div>') +
            '</div>' +
        '</div>';
    }

    function toggleSelect(rowEl) {
        const key = rowEl.dataset.key;
        if (selected.has(key)) selected.delete(key);
        else selected.add(key);
        const hit = selected.has(key);
        const cb = rowEl.querySelector('.mnp-row-cb');
        if (cb) cb.checked = hit;
        rowEl.classList.toggle('is-selected', hit);
        confirmAction = '';
        updateSelAll();
        renderMultiBar();
    }

    function updateSelAll() {
        const all = q('#mnp-sel-all');
        if (!all) return;
        const n = shown.filter(function (row) { return selected.has(rowKey(row)); }).length;
        all.checked = shown.length > 0 && n === shown.length;
        all.indeterminate = n > 0 && n < shown.length;
    }

    function actionsFor(statusKey) {
        if (statusKey === 'done') {
            return [{ act: 'archive', label: ACTION_TEXT.archive },
                    { act: 'uncheck', label: ACTION_TEXT.uncheck }];
        }
        if (statusKey === 'archived') {
            return [{ act: 'unarchive', label: ACTION_TEXT.unarchive }];
        }
        return [{ act: 'check', label: ACTION_TEXT.check }];
    }

    function renderMultiBar() {
        const bar = q('#mnp-multi-bar');
        if (!bar) return;
        bar.hidden = !multi;
        if (!multi) return;
        const countEl = q('#mnp-multi-count');
        if (countEl) countEl.textContent = '已选 ' + selected.size + ' 条';
        const box = q('#mnp-multi-actions');
        if (!box) return;
        if (confirmAction) {
            box.innerHTML = '<span class="mnp-multi-ask">' + ACTION_TEXT[confirmAction] +
                ' ' + selected.size + ' 条？</span>' +
                '<button type="button" class="mnp-multi-act is-primary" data-multi="go">确认</button>' +
                '<button type="button" class="mnp-multi-act" data-multi="cancel">取消</button>';
            return;
        }
        box.innerHTML = actionsFor(status).map(function (item) {
            return '<button type="button" class="mnp-multi-act" data-multi="' + item.act + '"' +
                (selected.size ? '' : ' disabled') + '>' + item.label + '</button>';
        }).join('');
    }

    function setRowState(row, action) {
        if (action === 'check') {
            row.checked = true;
            row.archived = false;
        } else if (action === 'uncheck') {
            row.checked = false;
            row.archived = false;
        } else if (action === 'archive') {
            row.checked = true;
            row.archived = true;
        } else if (action === 'unarchive') {
            row.checked = true;
            row.archived = false;
        }
    }

    async function applyAction(action, list) {
        if (!list || !list.length) return;
        try {
            await api('POST', API + '/check', {
                action: action,
                items: list.map(function (row) {
                    return { kind: row.kind, record_id: row.record_id, fingerprint: row.fingerprint };
                }),
            });
            list.forEach(function (row) { setRowState(row, action); });
            clearSelection();
            render();
            showMsg(ACTION_DONE[action] + ' ' + list.length + ' 条', true);
        } catch (err) {
            showMsg(err.message);
        }
    }

    function ensurePop() {
        if (pop) return pop;
        pop = document.createElement('div');
        pop.className = 'mnp-pop';
        pop.hidden = true;
        pop.innerHTML =
            '<button type="button" data-pop="archive">' + ACTION_TEXT.archive + '</button>' +
            '<button type="button" data-pop="uncheck">' + ACTION_TEXT.uncheck + '</button>';
        document.body.appendChild(pop);
        pop.addEventListener('click', function (e) {
            const btn = e.target.closest('button[data-pop]');
            if (!btn || !popRow) return;
            const row = popRow;
            closePop();
            applyAction(btn.dataset.pop, [row]);
        });
        return pop;
    }

    function openPop(anchor, row) {
        const el = ensurePop();
        popRow = row;
        el.hidden = false;
        const rect = anchor.getBoundingClientRect();
        const width = el.offsetWidth;
        const height = el.offsetHeight;
        let left = Math.min(rect.right - width, window.innerWidth - width - 12);
        left = Math.max(12, left);
        let top = rect.bottom + 6;
        if (top + height > window.innerHeight - 12) top = rect.top - height - 6;
        el.style.left = left + 'px';
        el.style.top = top + 'px';
    }

    function closePop() {
        if (pop) pop.hidden = true;
        popRow = null;
    }

    function showMsg(text, ok) {
        const el = q('#mnp-msg');
        if (!el) return;
        el.textContent = text;
        el.classList.toggle('is-ok', !!ok);
        el.hidden = false;
        clearTimeout(msgTimer);
        msgTimer = setTimeout(function () { el.hidden = true; }, 4000);
    }

    function syncCatChecks() {
        if (!pane) return;
        pane.querySelectorAll('#mnp-cat-list input[type="checkbox"]').forEach(function (box) {
            box.checked = picked.has(box.value);
        });
    }

    capsule.addEventListener('click', function () { setOpen(!open); });
})();
