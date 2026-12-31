/* 项目配置 · AE·SAE 页签：维护本项目的 AE 严重程度 / AE 与试验关系、
   SAE 严重不良事件分类 / SAE 与试验关系四组词表与上报时限。
   词表增删改即时保存（整组提交，服务端校验名称非空、唯一）；
   SAE 分类可设「表单联动」，勾选后决定 SAE 表单显示死亡日期或其他说明。 */
(function () {
    const panel = document.getElementById('ae-sae-panel');
    if (!panel) return;
    const PROJECT_ID = Number(panel.dataset.project);
    const msgEl = document.getElementById('as-msg');
    const deadlineEl = document.getElementById('as-deadline');

    const LIST_KEYS = ['severity', 'ae_relation', 'sae_categories', 'sae_relation'];
    const FLAG_LABELS = { death: '死亡', other: '其他' };

    let cfg = null;
    let editKey = '';
    let editIdx = -1;   /* -1 表示新增行 */
    let savedDeadline = 24;

    function cardEl(key) {
        return panel.querySelector('.as-card[data-list="' + key + '"]');
    }

    function rowHtml(key, item, idx) {
        if (editKey === key && editIdx === idx) return editHtml(key, item, idx);
        const flag = key === 'sae_categories' && item.flag
            ? '<span class="as-flag">' + FLAG_LABELS[item.flag] + '</span>'
            : '';
        const note = item.note
            ? '<span class="as-note">' +
                '<span class="as-note-text" data-tip="' + esc(item.note) + '" data-tip-overflow>' +
                esc(item.note) + '</span></span>'
            : '';
        return '<div class="as-row" data-idx="' + idx + '">' +
            '<div class="as-row-main">' +
            '<span class="as-row-name">' + esc(item.n) + '</span>' + flag + note +
            '</div>' +
            '<span class="as-row-acts">' +
            '<button type="button" class="as-row-btn" data-act="edit">编辑</button>' +
            '<button type="button" class="as-row-btn as-row-btn--del" data-act="del">删除</button>' +
            '</span></div>';
    }

    function editHtml(key, item) {
        const it = item || { n: '', note: '', flag: '' };
        const flagField = key === 'sae_categories'
            ? '<label class="as-edit-flag"><span>表单联动</span>' +
                '<select class="input input-sm" data-f="flag">' +
                '<option value="">无</option>' +
                '<option value="death"' + (it.flag === 'death' ? ' selected' : '') +
                '>勾选后显示死亡日期</option>' +
                '<option value="other"' + (it.flag === 'other' ? ' selected' : '') +
                '>勾选后显示其他分类说明</option>' +
                '</select></label>'
            : '';
        return '<div class="as-row as-row--edit">' +
            '<input class="input input-sm" data-f="n" maxlength="50" placeholder="选项名称" value="' +
            esc(it.n) + '">' +
            '<textarea class="input input-sm" data-f="note" rows="2" maxlength="500" ' +
            'placeholder="判断依据（可空，选中该选项后在表单里以灰字显示）">' +
            esc(it.note) + '</textarea>' +
            flagField +
            '<div class="as-edit-acts">' +
            '<button type="button" class="btn btn-ghost btn-sm" data-act="cancel">取消</button>' +
            '<button type="button" class="btn btn-primary btn-sm" data-act="save">保存</button>' +
            '</div></div>';
    }

    function closeEdit() {
        if (!editKey) return;
        const key = editKey;
        editKey = '';
        editIdx = -1;
        if (cfg) renderList(key);
    }

    function renderList(key) {
        const items = cfg[key] || [];
        let html = items.map((item, i) => rowHtml(key, item, i)).join('');
        if (editKey === key && editIdx < 0) html += editHtml(key, null);
        cardEl(key).querySelector('.as-rows').innerHTML = html;
        bindList(key);
    }

    function bindList(key) {
        const box = cardEl(key).querySelector('.as-rows');
        box.querySelectorAll('.as-row').forEach((row) => {
            if (row.classList.contains('as-row--edit')) {
                bindEditRow(key, row);
                return;
            }
            const idx = Number(row.dataset.idx);
            row.querySelector('[data-act="edit"]').addEventListener('click', () => {
                closeEdit();
                editKey = key;
                editIdx = idx;
                renderList(key);
            });
            armButton(row.querySelector('[data-act="del"]'), () => {
                saveList(key, cfg[key].filter((_, i) => i !== idx));
            }, '确认删除');
        });
    }

    function bindEditRow(key, row) {
        const nameEl = row.querySelector('[data-f="n"]');
        const noteEl = row.querySelector('[data-f="note"]');
        const flagEl = row.querySelector('[data-f="flag"]');
        bindAutoGrow(noteEl);
        row.querySelector('[data-act="cancel"]').addEventListener('click', closeEdit);
        row.querySelector('[data-act="save"]').addEventListener('click', () => {
            const name = nameEl.value.trim();
            if (!name) {
                setMsg(msgEl, '请填写选项名称', 'error');
                nameEl.focus();
                return;
            }
            const items = (cfg[key] || []).slice();
            const item = {
                n: name,
                note: noteEl.value.trim(),
                flag: flagEl ? flagEl.value : '',
            };
            if (editIdx < 0) items.push(item);
            else items[editIdx] = item;
            saveList(key, items);
        });
        nameEl.focus();
    }

    async function saveList(key, items) {
        try {
            const res = await api('PUT', '/api/projects/' + PROJECT_ID + '/ae-sae-config',
                { [key]: items });
            cfg = res.config;
            editKey = '';
            editIdx = -1;
            LIST_KEYS.forEach(renderList);
            setMsg(msgEl, '已保存', 'success');
        } catch (err) {
            setMsg(msgEl, err.message, 'error');
        }
    }

    panel.querySelectorAll('.as-add').forEach((btn) => {
        btn.addEventListener('click', () => {
            const key = btn.closest('.as-card').dataset.list;
            if (editKey === key && editIdx < 0) {
                const editing = cardEl(key).querySelector('.as-row--edit [data-f="n"]');
                if (editing) { editing.focus(); return; }
            }
            closeEdit();
            editKey = key;
            editIdx = -1;
            renderList(key);
        });
    });

    deadlineEl.addEventListener('change', async () => {
        const raw = String(deadlineEl.value || '').trim();
        const hours = Number(raw);
        if (!/^\d+$/.test(raw) || hours < 1 || hours > 999) {
            setMsg(msgEl, '上报时限需为 1–999 的整数（小时）', 'error');
            deadlineEl.value = savedDeadline;
            return;
        }
        if (hours === savedDeadline) return;
        try {
            const res = await api('PUT', '/api/projects/' + PROJECT_ID + '/sae-setting',
                { deadline_hours: hours });
            savedDeadline = res.deadline_hours || hours;
            deadlineEl.value = savedDeadline;
            setMsg(msgEl, '上报时限已保存', 'success');
        } catch (err) {
            setMsg(msgEl, err.message, 'error');
            deadlineEl.value = savedDeadline;
        }
    });

    async function load() {
        try {
            const res = await api('GET', '/api/projects/' + PROJECT_ID + '/ae-sae-config');
            cfg = res.config;
            savedDeadline = cfg.deadline_hours || 24;
            deadlineEl.value = savedDeadline;
            LIST_KEYS.forEach(renderList);
        } catch (err) {
            setMsg(msgEl, err.message, 'error');
        }
    }

    load();
})();
