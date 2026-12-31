/* 受试者档案 · SAE 页签：该受试者全部 SAE 报告的管理与平铺展示。
   新增 SAE 可关联该受试者已标记为 SAE 的 AE，也可独立记录；首条行可新增后续报告；
   行点击编辑，编辑弹窗左下删除（删首条连带同组后续）；首条名称下方显示关联的 AE 或「关联 AE」入口，
   可在此选择、更改或解除关联；计数行列出未关联 AE 的 SAE 名称。表单实现见 sae_form.js。 */
(function () {
    const page = document.querySelector('.sd-page');
    if (!page) return;
    const SUBJECT_ID = Number(page.dataset.subject);
    const PROJECT_ID = Number(page.dataset.project);
    const listEl = document.getElementById('ssae-list');
    const countEl = document.getElementById('ssae-count');
    const emptyEl = document.getElementById('ssae-empty');
    const scrollEl = document.getElementById('ssae-scroll');
    const addBtn = document.getElementById('ssae-add');
    if (!listEl) return;

    let records = [];

    function dash() { return '<span class="cd-empty">—</span>'; }
    function cellText(v) { return v ? esc(v) : dash(); }

    function dateCell(v, suffix) {
        const suf = suffix ? '<span class="sae-warn" data-tip="' + esc(suffix) + '" data-tip-tone="danger">⚠</span>' : '';
        if (!v) return '<span class="cd-empty">-</span>' + (suf ? ' ' + suf : '');
        const parts = String(v).split(' ');
        return '<div class="ui-date-line">' + esc(parts[0]) + '</div>' +
            '<div class="ui-date-line">' + (parts[1] ? esc(parts[1]) : '&nbsp;') + suf + '</div>';
    }

    function catCell(r) {
        const cats = r.serious_categories || [];
        if (!cats.length && !r.death_date && !r.serious_other) return dash();
        let html = '<div class="ssae-cat-list">';
        cats.forEach((c) => { html += '<span class="ssae-cat-chip">' + esc(c) + '</span>'; });
        if (r.death_date) html += '<span class="ssae-cat-extra">死亡日期 ' + esc(r.death_date) + '</span>';
        if (r.serious_other) html += '<span class="ssae-cat-extra">其他：' + esc(r.serious_other) + '</span>';
        return html + '</div>';
    }

    function reportOrder(a, b) {
        const ra = a.report_at || '';
        const rb = b.report_at || '';
        if (!ra || !rb) return ra ? -1 : (rb ? 1 : a.id - b.id);
        return ra === rb ? a.id - b.id : (ra < rb ? -1 : 1);
    }

    function groupRecords(records) {
        const roots = records.filter((r) => !r.parent_id);
        const rootIds = new Set(roots.map((r) => r.id));
        const childMap = new Map();
        records.forEach((r) => {
            if (r.parent_id && rootIds.has(r.parent_id)) {
                if (!childMap.has(r.parent_id)) childMap.set(r.parent_id, []);
                childMap.get(r.parent_id).push(r);
            }
        });
        const groups = roots.map((r) => [r].concat((childMap.get(r.id) || []).sort(reportOrder)));
        records.forEach((r) => {
            if (r.parent_id && !rootIds.has(r.parent_id)) groups.push([r]);
        });
        groups.sort((a, b) => reportOrder(a[0], b[0]));
        return groups;
    }

    function treeRoles(groups) {
        const roles = {};
        groups.forEach((g) => {
            if (g.length < 2) return;
            g.forEach((r, i) => {
                roles[r.id] = i === 0 ? 'root' : (i === g.length - 1 ? 'last' : 'mid');
            });
        });
        return roles;
    }

    function aeLinkLine(r) {
        if (r.parent_id) {
            return r.ae_name
                ? '<div class="ssae-ae-link">AE · ' + esc(r.ae_name) + '</div>'
                : '';
        }
        return '<button type="button" class="ssae-ae-link ssae-ae-link-btn" ' +
            'data-act="ae-link" title="' +
            (r.ae_name ? '更改或解除关联 AE' : '关联该受试者的 AE') + '">' +
            (r.ae_name ? 'AE · ' + esc(r.ae_name) + ' ›' : '关联 AE ›') +
            '</button>';
    }

    function buildRow(r, role) {
        const tr = document.createElement('tr');
        tr.className = 'cd-row';
        tr.dataset.id = r.id;
        const treeCls = role ? ' sae-tree sae-tree--' + role : '';
        const treeArm = role ? '<span class="sae-tree-arm"></span>' : '';
        tr.innerHTML =
            '<td class="sae-name-cell' + treeCls + '">' + treeArm +
            '<span class="ssae-name">' + esc(r.sae_name) + '</span>' +
            (r.parent_id ? '' :
                ' <button type="button" class="ssae-follow-add" title="为该 SAE 新增后续报告">＋后续</button>') +
            aeLinkLine(r) +
            '</td>' +
            '<td>' + dateCell(r.occur_at) + '</td>' +
            '<td>' + dateCell(r.found_at) + '</td>' +
            '<td>' + dateCell(r.report_at, r.overdue ? (r.overdue_text || 'SAE上报超时') : '') + '</td>' +
            '<td>' + cellText(r.relation) + '</td>' +
            '<td>' + catCell(r) + '</td>' +
            '<td>' + cellText(r.outcome) + '</td>' +
            '<td>' + (r.withdraw === '是' ? '是' : '否') + '</td>' +
            '<td>' + (r.important ? '<span class="ssae-star" data-tip="重要 SAE">★</span>' : dash()) + '</td>' +
            '<td>' + cellText(r.expected) + '</td>' +
            '<td class="ssae-rtype">' + cellText(r.report_type) + '</td>' +
            '<td class="ssae-note">' + cellText(r.note) + '</td>';
        CraTable.bindEditRow(tr, () => openSaeForm({ rec: r }), '编辑 SAE 报告：' + r.sae_name);
        const followBtn = tr.querySelector('.ssae-follow-add');
        if (followBtn) {
            followBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                openSaeForm({ parent: r });
            });
        }
        const aeLinkBtn = tr.querySelector('[data-act="ae-link"]');
        if (aeLinkBtn) {
            aeLinkBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                openAeLinkPicker(r);
            });
        }
        return tr;
    }

    function openAeLinkPicker(rec) {
        window.SubjectLinkPicker.open({
            title: '关联 AE',
            target: 'AE',
            current: rec.ae_id ? { id: rec.ae_id } : null,
            unlinkLabel: '不关联 AE',
            emptyText: '该受试者暂无未关联的 AE',
            load: async () => {
                const res = await api('GET', '/api/subjects/' + SUBJECT_ID + '/ae-records');
                const currentId = rec.ae_id ? Number(rec.ae_id) : null;
                return (res.records || [])
                    .filter((a) => Number(a.id) === currentId ||
                        (a.is_sae === '是' && !a.sae_id))
                    .map((a) => ({
                        id: a.id,
                        name: a.ae_name,
                        meta: a.occur_date || '',
                    }));
            },
            onSave: async (id) => {
                await api('PUT', '/api/sae-records/' + rec.id + '/ae-link', { ae_id: id });
            },
        });
    }

    async function load() {
        const res = await api('GET', '/api/subjects/' + SUBJECT_ID + '/sae-records');
        records = res.records || [];
        const names = records.filter((r) => !r.parent_id && !r.ae_id)
            .map((r) => r.sae_name);
        const note = names.length
            ? ' · ' + names.length + ' 组未关联 AE：' + names.join('、')
            : '';
        const overdueN = records.filter((r) => r.overdue).length;
        countEl.textContent = records.length
            ? '共 ' + records.length + ' 条' +
                (overdueN ? ' · 超时 ' + overdueN + ' 条' : '') + note
            : '';
        if (names.length) {
            countEl.dataset.tip = '未关联 AE：' + names.join('、');
            countEl.dataset.tipTone = 'warn';
        } else {
            delete countEl.dataset.tip;
            delete countEl.dataset.tipTone;
        }
        emptyEl.hidden = records.length > 0;
        scrollEl.hidden = records.length === 0;
        listEl.innerHTML = '';
        const groups = groupRecords(records);
        const roles = treeRoles(groups);
        groups.forEach((g) => {
            g.forEach((r) => listEl.appendChild(buildRow(r, roles[r.id])));
        });
    }

    function openSaeForm(opts) {
        const rec = opts.rec || null;
        const parent = opts.parent || null;
        const root = parent || (rec && rec.parent_id
            ? records.find((x) => x.id === rec.parent_id) : null);
        const children = rec && !rec.parent_id
            ? records.filter((x) => x.parent_id === rec.id).length
            : 0;
        window.SaeForm.open({
            projectId: PROJECT_ID,
            subjectId: SUBJECT_ID,
            rec: rec,
            parent: parent,
            root: root,
            children: children,
            ae: opts.ae || null,
            onSaved: async function () {
                await load();
                document.dispatchEvent(new CustomEvent('sae:changed'));
            },
        });
    }

    window.SubjectSaeForm = {
        openForAe: function (ae) { openSaeForm({ ae: ae }); },
        /* AE 表「已建 N 报」跳过来时，滚到该组首条并短暂高亮 */
        focus: function (id) {
            const tr = listEl.querySelector('tr[data-id="' + Number(id) + '"]');
            if (!tr) return;
            tr.scrollIntoView({ block: 'center' });
            tr.classList.add('ssae-flash');
            setTimeout(() => tr.classList.remove('ssae-flash'), 1600);
        },
    };

    addBtn && addBtn.addEventListener('click', () => openSaeForm({}));
    document.addEventListener('link:changed', () => {
        load().catch((err) => { countEl.textContent = err.message; });
    });
    /* AE 新增/版本/删除/关联后刷新 SAE 候选；同一轮合并一次 */
    let aeReloadTimer = 0;
    document.addEventListener('entity:changed', (e) => {
        const d = e.detail || {};
        const ds = d.domains || [];
        if (ds.indexOf('ae') < 0 || String(d.url || '').indexOf('/ae-records') < 0) return;
        if (aeReloadTimer) return;
        aeReloadTimer = setTimeout(() => {
            aeReloadTimer = 0;
            load().catch((err) => { countEl.textContent = err.message; });
        }, 120);
    });
    const focusId = Number(new URLSearchParams(location.search).get('sae')) || 0;
    load().then(() => {
        if (focusId) window.SubjectSaeForm.focus(focusId);
    }).catch((err) => { countEl.textContent = err.message; });
})();
