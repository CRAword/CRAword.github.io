/* 项目内回收站：查询 / 筛选 / 恢复 / 永久删除 / 清空 */
(function () {
    var root = document.querySelector('.recycle-page');
    if (!root) return;
    var PID = parseInt(root.dataset.project, 10);

    var tbody = document.getElementById('recycle-list');
    var emptyEl = document.getElementById('recycle-empty');
    var countEl = document.getElementById('recycle-count');
    var fType = document.getElementById('recycle-f-type');
    var fQ = document.getElementById('recycle-f-q');
    var checkAll = document.getElementById('recycle-check-all');
    var batchRestore = document.getElementById('recycle-batch-restore');
    var batchPurge = document.getElementById('recycle-batch-purge');

    var allItems = [];      // 原始数据
    var selected = new Set(); // 选中的 "table|id" 字符串

    // ---------- 加载 ----------
    async function load() {
        var data = await api('GET', '/api/projects/' + PID + '/recycle');
        if (!data.ok) return;
        allItems = data.items || [];
        // 类型筛选下拉（从 summary 动态生成）
        populateTypeFilter(data.summary || {});
        render();
    }

    function populateTypeFilter(summary) {
        var prev = fType.value;
        // 保留已有的非"全部"选项但重新填充
        var currentTypes = new Set();
        allItems.forEach(function (it) { currentTypes.add(it.type); });
        var opts = ['<option value="">全部类型</option>'];
        Array.from(currentTypes).sort().forEach(function (t) {
            opts.push('<option value="' + t + '">' + t + '（' + (summary[t] || 0) + '）</option>');
        });
        fType.innerHTML = opts.join('');
        if (prev && currentTypes.has(prev)) fType.value = prev;
    }

    // ---------- 筛选 ----------
    function filtered() {
        var t = fType.value;
        var q = (fQ.value || '').trim().toLowerCase();
        return allItems.filter(function (it) {
            if (t && it.type !== t) return false;
            if (q) {
                var hay = (it.label + ' ' + it.center_no + ' ' + it.center_name).toLowerCase();
                if (hay.indexOf(q) < 0) return false;
            }
            return true;
        });
    }

    // ---------- 渲染 ----------
    function render() {
        var list = filtered();
        countEl.textContent = '共 ' + allItems.length + ' 条';
        emptyEl.hidden = allItems.length > 0;
        tbody.innerHTML = '';
        checkAll.checked = false;
        selected.clear();
        updateBatchButtons();

        list.forEach(function (it) {
            var row = document.createElement('tr');
            row.className = 'recycle-item';
            row.dataset.table = it.table;
            row.dataset.id = it.id;

            var centerText = '';
            if (it.center_no || it.center_name) {
                centerText = (it.center_no ? (it.center_no + '中心') : '') + (it.center_name ? (' · ' + it.center_name) : '');
            }

            var blocked = it.restorable === false;
            var blockTitle = blocked ? ' data-tip="' + esc(it.restore_block_reason || '') + '" data-tip-tone="danger"' : '';

            row.innerHTML =
                '<td><input type="checkbox" class="row-check"' +
                    (blocked ? ' disabled' + blockTitle : '') + '></td>' +
                '<td><span class="recycle-type">' + esc(it.type) + '</span></td>' +
                '<td class="recycle-label" data-tip="' + esc(it.label) + '" data-tip-overflow>' + esc(it.label) + '</td>' +
                '<td class="recycle-center">' + esc(centerText) + '</td>' +
                '<td class="recycle-time">' + esc(it.deleted_at || '') + '</td>' +
                '<td class="recycle-acts">' +
                    '<button type="button" class="cm-act-btn act-restore"' +
                        (blocked ? ' disabled' + blockTitle : '') + '>恢复</button>' +
                    '<button type="button" class="cm-act-btn cm-act-btn--danger act-purge">永久删除</button>' +
                '</td>';

            row.querySelector('.row-check').addEventListener('change', function (e) {
                var key = it.table + '|' + it.id;
                if (e.target.checked) selected.add(key); else selected.delete(key);
                updateBatchButtons();
                syncCheckAll();
            });

            row.querySelector('.act-restore').addEventListener('click', async function () {
                await restoreItems([{ table: it.table, id: it.id }]);
            });

            row.querySelector('.act-purge').addEventListener('click', async function () {
                var ok = await confirmDeleteWithImpact({
                    table: it.table,
                    ids: [it.id],
                    mode: 'purge',
                    title: '永久删除？',
                    lead: '「' + it.label + '」将被永久删除，不可恢复。',
                    confirmText: '永久删除',
                });
                if (ok) await purgeItems([{ table: it.table, id: it.id }]);
            });

            tbody.appendChild(row);
        });
    }

    function syncCheckAll() {
        var boxes = tbody.querySelectorAll('.row-check:not(:disabled)');
        var total = boxes.length;
        var checked = 0;
        boxes.forEach(function (b) { if (b.checked) checked++; });
        checkAll.checked = total > 0 && checked === total;
    }

    function updateBatchButtons() {
        var hasSel = selected.size > 0;
        batchRestore.disabled = !hasSel;
        batchPurge.disabled = !hasSel;
    }

    // ---------- 操作 ----------
    function showFailures(r, verb) {
        if (!r.failed || !r.failed.length) return;
        alert('有 ' + r.failed.length + ' 条未能' + verb + '：\n' +
            r.failed.map(function (f) {
                return '· ' + (f.label || f.type || f.table || '记录') + '：' +
                    (f.reason || '未知原因');
            }).join('\n'));
    }

    async function restoreItems(items) {
        try {
            var r = await api('POST', '/api/projects/' + PID + '/recycle/restore', { items: items });
            showFailures(r, '恢复');
            await load();
        } catch (err) {
            alert(err.message);
        }
    }

    async function purgeItems(items) {
        try {
            var r = await api('DELETE', '/api/projects/' + PID + '/recycle/purge', { items: items });
            showFailures(r, '删除');
            await load();
        } catch (err) {
            alert(err.message);
        }
    }

    /* 批量永久删除的影响：按表分组取逐表条数，合并同名计数 */
    async function purgeImpactText(items) {
        var groups = {};
        items.forEach(function (it) {
            if (!groups[it.table]) groups[it.table] = [];
            groups[it.table].push(it.id);
        });
        var tables = Object.keys(groups);
        var merged = {};
        var order = [];
        for (var i = 0; i < tables.length; i++) {
            try {
                var data = await api('POST', '/api/deletion-impact', {
                    table: tables[i], ids: groups[tables[i]], mode: 'purge',
                });
                (data.lines || []).forEach(function (line) {
                    if (!merged[line.key]) {
                        merged[line.key] = { label: line.label, count: 0 };
                        order.push(line.key);
                    }
                    merged[line.key].count += line.count;
                });
            } catch (err) { /* 影响预览失败不阻断删除 */ }
        }
        return order.map(function (k) {
            return merged[k].label + ' ' + merged[k].count;
        }).join('、');
    }

    // ---------- 事件绑定 ----------
    fType.addEventListener('change', render);
    fQ.addEventListener('input', render);

    checkAll.addEventListener('change', function () {
        var boxes = tbody.querySelectorAll('.row-check:not(:disabled)');
        boxes.forEach(function (b) { b.checked = checkAll.checked; });
        selected.clear();
        if (checkAll.checked) {
            boxes.forEach(function (b) {
                var tr = b.closest('tr');
                selected.add(tr.dataset.table + '|' + tr.dataset.id);
            });
        }
        updateBatchButtons();
    });

    batchRestore.addEventListener('click', function () {
        var items = Array.from(selected).map(function (k) {
            var parts = k.split('|');
            return { table: parts[0], id: parseInt(parts[1], 10) };
        });
        if (items.length) restoreItems(items);
    });

    batchPurge.addEventListener('click', async function () {
        var items = Array.from(selected).map(function (k) {
            var parts = k.split('|');
            return { table: parts[0], id: parseInt(parts[1], 10) };
        });
        if (!items.length) return;
        var detail = await purgeImpactText(items);
        var ok = await confirmDelete({
            title: '永久删除选中项？',
            message: '选中的 ' + items.length + ' 条记录将被永久删除，不可恢复。' +
                (detail ? '\n将一并永久删除：' + detail : ''),
            confirmText: '永久删除',
        });
        if (ok) purgeItems(items);
    });

    // ---------- 启动：每次打开回收站弹窗时重新拉取 ----------
    document.addEventListener('rail-sheet:open', function (e) {
        if (e.detail.name !== 'recycle') return;
        load().catch(function (err) { countEl.textContent = err.message; });
    });
})();
