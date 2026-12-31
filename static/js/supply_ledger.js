/* 中心物资流转台账：批次行点击 → 详情弹窗（发药/使用 → 返还/回收 → 散片池 → 空包）。
   行点击由 Univer 视图派发 ft-row-click（detail.link 来自 payload.row_links）。 */
(function () {
    'use strict';

    const root = document.getElementById('followupTable');
    if (!root) return;
    const baseUrl = root.dataset.src || '';

    const TAG_CLASS = {
        '使用中': 'ld-tag--wait',
        '已返还': 'ld-tag--ok',
        '待回收': 'ld-tag--wait',
        '已回收': 'ld-tag--ok',
        '待入库': 'ld-tag--wait',
        '在库': 'ld-tag--ok',
        '已出清': '',
        '整盒': 'ld-tag--out',
        '散片': '',
        '有': 'ld-tag--out',
        '无': '',
    };

    function tag(text) {
        if (!text) return '<span class="ld-muted">—</span>';
        return '<span class="ld-tag ' + (TAG_CLASS[text] || '') + '">' + esc(text) + '</span>';
    }

    function amount(qty, unit) {
        return esc(qty) + (unit ? ' <span class="ld-muted">' + esc(unit) + '</span>' : '');
    }

    function table(headers, rows, opts) {
        const o = opts || {};
        const head = '<thead><tr>' + headers.map((h) => '<th>' + esc(h) + '</th>').join('') + '</tr></thead>';
        let body;
        if (!rows.length) {
            body = '<tr><td colspan="' + headers.length + '" class="ld-muted">' +
                esc(o.empty || '暂无记录') + '</td></tr>';
        } else {
            body = rows.map((cells) => '<tr>' + cells.map((cell) => {
                if (cell && typeof cell === 'object') {
                    const cls = cell.cls ? ' class="' + cell.cls + '"' : '';
                    return '<td' + cls + '>' + (cell.html != null ? cell.html : esc(cell.text)) + '</td>';
                }
                if (cell == null || cell === '') return '<td><span class="ld-muted">—</span></td>';
                return '<td>' + esc(cell) + '</td>';
            }).join('') + '</tr>').join('');
        }
        return '<table class="ld-table">' + head + '<tbody>' + body + '</tbody></table>';
    }

    function section(title, count, content) {
        return '<div class="ld-sec"><div class="ld-sec-title">' + esc(title) +
            (count ? '<span class="ld-count">' + count + '</span>' : '') +
            '</div>' + content + '</div>';
    }

    function field(label, value, html) {
        let inner;
        if (html != null) inner = html;
        else if (value == null || value === '') inner = '<span class="ld-muted">—</span>';
        else inner = esc(value);
        return '<div class="ld-field"><span class="ld-k">' + esc(label) + '</span>' +
            '<span class="ld-v">' + inner + '</span></div>';
    }

    function head(fields, note) {
        return '<div class="ld-head">' + fields.join('') + '</div>' +
            (note ? '<div class="ld-note">备注：' + esc(note) + '</div>' : '');
    }

    function chips(stats) {
        const shown = (stats || []).filter((item) => !/^0(?:\D|$)/.test(String(item.value).trim()));
        return '<div class="ld-chips">' + shown.map((item) =>
            '<span class="ld-chip">' + esc(item.label) + ' <b>' + esc(item.value) + '</b></span>'
        ).join('') + '</div>';
    }

    function renderDrug(data) {
        const h = data.header || {};
        const fields = [
            field('药品', h.drug), field('规格', h.spec), field('批号', h.lot),
            field('序列号', h.serial), field('Kit编号', h.kit_no),
            field('效期', h.expiry), field('入库日期', h.recv_date),
            field('状态', h.status, tag(h.status)),
        ];
        if (h.conv && h.per_pack) {
            fields.push(field('每盒', h.per_pack + ' ' + (h.content_unit || '片')));
        }

        const dispenses = (data.dispenses || []).map((item) => [
            item.date, { html: tag(item.source) }, item.subject, item.win,
            { html: amount(item.qty, item.unit) }, { html: tag(item.status) }, item.ret_date,
            item.track_no, { cls: 'ld-note-cell', text: item.note },
        ]);
        const returns = (data.returns || []).map((item) => [
            item.date, { html: tag(item.dest) }, item.subject,
            { html: amount(item.qty, item.unit) },
            item.track_no, { cls: 'ld-note-cell', text: item.note },
        ]);
        const disposals = (data.disposals || []).map((item) => [
            item.date, { html: tag(item.action) }, { html: amount(item.qty, item.unit) },
            item.track_no, { cls: 'ld-note-cell', text: item.note },
        ]);
        const pools = (data.pools || []).map((pool) => {
            const sources = (pool.sources || []).map((item) => [
                item.date, item.subject, { html: amount(item.qty, pool.unit) },
                item.track_no, { cls: 'ld-note-cell', text: item.note },
            ]);
            const issues = (pool.issues || []).map((item) => [
                item.date, { html: tag(item.kind) }, item.subject || '—',
                { html: amount(item.qty, pool.unit) }, item.track_no,
                { cls: 'ld-note-cell', text: item.note },
            ]);
            return '<div class="ld-pool">' +
                '<div class="ld-pool-head" role="button" tabindex="0" aria-expanded="false">' +
                '<span><span class="ld-k">入池日期</span> <b>' + esc(pool.recv_date || '—') + '</b></span>' +
                '<span><span class="ld-k">累计入池</span> <b>' + esc(pool.qty_in) + ' ' + esc(pool.unit) + '</b></span>' +
                '<span><span class="ld-k">已发出</span> <b>' + esc(pool.qty_out) + ' ' + esc(pool.unit) + '</b></span>' +
                '<span><span class="ld-k">结余</span> <b>' + esc(pool.remain) + ' ' + esc(pool.unit) + '</b></span>' +
                '<span class="ld-pool-caret"><i class="ld-pool-arrow">▶</i>来源 / 发出</span>' +
                '</div>' +
                '<div class="ld-pool-body">' +
                '<div class="ld-pool-sub">来源（受试者返还入池）</div>' +
                table(['日期', '受试者', '数量', '单据号', '备注'], sources, { empty: '暂无入池记录' }) +
                '<div class="ld-pool-sub">发出</div>' +
                table(['日期', '方向', '受试者', '数量', '单据号', '备注'], issues, { empty: '暂无发出记录' }) +
                '</div></div>';
        }).join('') || '<div class="ld-empty">本批暂无散片池（受试者拆零返还后自动生成）</div>';
        const packs = (data.empty_packs || []).map((item) => [
            item.date, { html: amount(item.qty, h.pack_unit) }, item.subject,
            { html: tag(item.returned ? '已回收' : '待回收') }, item.return_date, item.track_no,
            { cls: 'ld-note-cell', text: item.note },
        ]);

        return {
            title: '批次详情 · ' + (h.lot || h.drug || '—'),
            html: head(fields, h.note) + chips(data.stats) +
                section('发药记录', dispenses.length,
                    table(['日期', '来源', '受试者', '窗期', '数量', '状态', '返还日', '单据号', '备注'],
                        dispenses, { empty: '本批暂无发药记录' })) +
                section('受试者返还', returns.length,
                    table(['日期', '去向', '受试者', '数量', '单据号', '备注'],
                        returns, { empty: '本批暂无受试者返还' })) +
                (disposals.length ? section('批次处置', disposals.length,
                    table(['日期', '动作', '数量', '单据号', '备注'], disposals)) : '') +
                section('散片池', (data.pools || []).length, pools) +
                (packs.length ? section('空包装', packs.length,
                    table(['登记日期', '数量', '受试者', '状态', '回收日期', '回收单号', '备注'], packs)) : ''),
        };
    }

    function renderDevice(data) {
        const h = data.header || {};
        const fields = [
            field('流水', h.stream), field('分组', h.group), field('型号', h.model),
            field('批号', h.batch), field('序列号', h.serial), field('效期', h.expiry),
            field('入库日期', h.inbound_date), field('状态', h.status, tag(h.status)),
        ];
        const uses = (data.uses || []).map((item) => [
            item.date, item.subject, { html: amount(item.qty, '件') },
            item.empty_pack ? { html: tag(item.empty_pack) } : '', item.doc_no, item.reason,
            { cls: 'ld-note-cell', text: item.note },
        ]);
        const recovers = (data.recovers || []).map((item) => [
            item.date, { html: amount(item.qty, '件') }, item.doc_no, item.reason,
            { cls: 'ld-note-cell', text: item.note },
        ]);
        const packs = (data.empty_packs || []).map((item) => [
            item.date, { html: amount(item.qty, '件') }, item.subject,
            { html: tag(item.returned ? '已回收' : '待回收') }, item.return_date, item.track_no,
            { cls: 'ld-note-cell', text: item.note },
        ]);

        return {
            title: '器械记录 · ' + (h.model || h.serial || '—'),
            html: head(fields, h.note) + chips(data.stats) +
                section('使用记录', uses.length,
                    table(['日期', '受试者', '数量', '空包装', '单据号', '原因', '备注'],
                        uses, { empty: '本条批次暂无使用记录' })) +
                section('申办者回收', recovers.length,
                    table(['日期', '数量', '单据号', '原因', '备注'],
                        recovers, { empty: '本条批次暂无回收记录' })) +
                (packs.length ? section('空包装', packs.length,
                    table(['使用日期', '数量', '受试者', '状态', '回收日期', '回收单号', '备注'], packs)) : ''),
        };
    }

    function load(link) {
        const path = link.kind === 'drug-lot' ? '/drug-lots/' : '/device-records/';
        return fetch(baseUrl + path + encodeURIComponent(link.id))
            .then((res) => res.json().catch(() => ({})))
            .then((data) => {
                if (!data.ok) throw new Error(data.msg || '详情加载失败');
                return data;
            });
    }

    function bindPools(container) {
        container.querySelectorAll('.ld-pool-head').forEach((headEl) => {
            const toggle = () => {
                const open = headEl.closest('.ld-pool').classList.toggle('is-open');
                headEl.setAttribute('aria-expanded', open ? 'true' : 'false');
            };
            headEl.addEventListener('click', toggle);
            headEl.addEventListener('keydown', (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                toggle();
            });
        });
    }

    function openDetail(link) {
        openModal('流转详情', (body, ctx) => {
            const modal = body.closest('.ov-modal');
            modal.classList.add('ui-ledger-modal');
            if (ctx.foot) ctx.foot.remove();
            body.innerHTML = '<div class="ld-empty">正在加载…</div>';
            load(link).then((data) => {
                if (!body.isConnected) return;
                const view = link.kind === 'drug-lot' ? renderDrug(data) : renderDevice(data);
                const titleEl = modal.querySelector('.ov-modal-title');
                if (titleEl) titleEl.textContent = view.title;
                body.innerHTML = view.html;
                bindPools(body);
            }).catch((err) => {
                if (!body.isConnected) return;
                body.innerHTML = '<div class="ld-empty">加载失败：' +
                    esc(err.message || '未知错误') + '</div>';
            });
            return null;
        });
    }

    window.addEventListener('ft-row-click', (event) => {
        const link = event.detail && event.detail.link;
        if (!link || !baseUrl) return;
        openDetail(link);
    });
})();
