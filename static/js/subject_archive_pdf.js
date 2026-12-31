/* 网页版受试者档案导出 PDF：
   不依赖后端生成 PDF，用档案汇总同一份快照数据拼出 A4 打印版页面，
   在新窗口自动唤起浏览器打印（目标选「另存为 PDF」）。
   仅覆盖 / 汇总页的 #sa-export 按钮，桌面版不受影响。 */
(function () {
    function escHtml(v) {
        return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
            return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
        });
    }
    function nl2br(s) {
        return escHtml(s).replace(/\r?\n/g, '<br>');
    }

    function renderField(f) {
        if (!f) return '';
        /* 与汇总页一致：12 栏栅格，默认 span 3、wide 占满 12 栏；标签在左、值在右同一行 */
        const span = f.wide ? 12 : (Number(f.span) || 3);
        return '<div class="fld" style="grid-column:span ' + span + '">' +
            '<span class="fld-l">' + escHtml(f.label || '') + '</span>' +
            '<span class="fld-v">' + nl2br(f.value === '' || f.value == null ? '—' : f.value) + '</span>' +
        '</div>';
    }

    function renderRecord(rec, nested) {
        if (!rec) return '';
        const head = (rec.title || rec.badge || rec.head_note)
            ? '<div class="rec-head">' +
                (rec.title ? '<span class="rec-title">' + escHtml(rec.title) + '</span>' : '') +
                (rec.badge ? '<span class="rec-badge">' + escHtml(rec.badge) + '</span>' : '') +
                (rec.head_note ? '<span class="rec-note">' + escHtml(rec.head_note) + '</span>' : '') +
              '</div>'
            : '';
        let body = '';
        if (rec.compact) {
            body = '<div class="rec-compact">' + nl2br(rec.compact.summary || '') + '</div>';
        } else if ((rec.fields || []).length) {
            body = '<div class="fld-grid">' + rec.fields.map(renderField).join('') + '</div>';
        }
        const kids = (rec.children || []).length
            ? '<div class="rec-children">' + rec.children.map(function (c) { return renderRecord(c, true); }).join('') + '</div>'
            : '';
        return '<article class="rec' + (nested ? ' rec--nested' : '') + '">' + head + body + kids + '</article>';
    }

    function todayISO() {
        const d = new Date();
        const p = function (n) { return String(n).padStart(2, '0'); };
        return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    }

    function buildPrintHtml(data) {
        const header = data.header || {};
        const sections = data.sections || [];
        const overview = data.overview || [];
        const subtitleParts = String(header.subtitle || '').split(' · ');
        const projectShort = subtitleParts[0] || '项目';
        const mark = header.page_label || '受试者';
        const stem = (projectShort + '-' + mark + '-受试者档案-' + todayISO()).replace(/[\\/:*?"<>|]/g, '-');

        const kpis = overview.length
            ? '<div class="kpis">' + overview.map(function (item) {
                return '<div class="kpi"><div class="kpi-v">' + escHtml(item.value) + '</div><div class="kpi-l">' + escHtml(item.label) + '</div></div>';
            }).join('') + '</div>'
            : '';
        const pageNote = '只读汇总 · 所有记录完整展开';

        const secHtml = sections.map(function (sec) {
            const records = sec.records || [];
            const list = records.length
                ? records.map(function (r) { return renderRecord(r, false); }).join('')
                : '<div class="sec-empty">无记录</div>';
            return '<section class="sec">' +
                '<h2 class="sec-title">' + escHtml(sec.title || '') +
                    (records.length ? '<span class="sec-count">' + records.length + ' 条</span>' : '') +
                '</h2>' + list +
            '</section>';
        }).join('');

        const exportedAt = data.exported_at || '';
        const html = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">' +
            '<title>' + escHtml(stem) + '</title>' +
            '<style>' +
            '@page { size: A4; margin: 13mm 11mm 14mm; }' +
            '* { box-sizing: border-box; }' +
            'html, body { margin: 0; padding: 0; background: #fff; color: #303746; }' +
            'body { font-family: "Microsoft YaHei", "PingFang SC", "Segoe UI", system-ui, sans-serif; font-size: 9pt; line-height: 1.55; -webkit-print-color-adjust: exact; print-color-adjust: exact; }' +
            '.screen-tip { display: none; }' +
            '@media screen {' +
            '  body { background: #edf1f7; padding: 18px 0 28px; }' +
            '  .page { width: 210mm; min-height: 297mm; margin: 0 auto; padding: 13mm 11mm 14mm; background: #fff; box-shadow: 0 4px 24px rgba(31,45,70,.14); }' +
            '  .screen-tip { display: flex; align-items: center; justify-content: center; gap: 10px; width: 210mm; margin: 0 auto 12px; padding: 8px 12px; border-radius: 8px; background: #e8eefc; color: #3b5599; font-size: 12px; }' +
            '  .screen-tip button { border: 1px solid #b9c8ee; background: #fff; color: #33477a; border-radius: 6px; padding: 4px 12px; font: inherit; cursor: pointer; }' +
            '}' +
            '@media print { .screen-tip { display: none !important; } .page { width: auto; min-height: 0; margin: 0; padding: 0; box-shadow: none; } }' +
            '.doc-head { padding: 0 0 9px; border-bottom: 1px solid #e3e8f0; margin-bottom: 0; }' +
            '.doc-title { font-size: 16pt; font-weight: 700; color: #303746; margin: 0; line-height: 1.35; }' +
            '.doc-sub { font-size: 8.5pt; color: #475468; margin: 3px 0 0; }' +
            '.doc-id { font-size: 10pt; font-weight: 700; color: #303746; margin: 5px 0 0; }' +
            '.doc-note { font-size: 7.5pt; color: #8a95a6; margin: 3px 0 0; }' +
            '.kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin: 9px 0 0; }' +
            '.kpi { display: flex; flex-direction: column; gap: 2px; min-width: 0; border: 1px solid #e3e8f0; border-radius: 7px; padding: 6px 9px; background: #f7f9fc; }' +
            '.kpi-v { font-size: 12pt; font-weight: 700; color: #526bb5; line-height: 1.2; }' +
            '.kpi-l { font-size: 7.5pt; color: #475468; }' +
            '.sec { margin-top: 12px; }' +
            '.sec-title { display: flex; align-items: baseline; gap: 6px; font-size: 11pt; font-weight: 700; color: #303746; margin: 0 0 5px; line-height: 1.35; break-after: avoid; }' +
            '.sec-count { font-size: 7.5pt; font-weight: 400; color: #8a95a6; }' +
            '.sec-empty { font-size: 8.5pt; color: #8a95a6; padding: 5px 0; }' +
            '.rec { border: 1px solid #e3e8f0; border-radius: 8px; padding: 7px 9px; margin-bottom: 5px; background: #fff; break-inside: avoid; }' +
            '.rec--nested { background: #f7f9fc; border: 1px solid #e3e8f0; margin: 5px 0 0; padding: 6px 8px; }' +
            '.rec-head { display: flex; align-items: baseline; flex-wrap: wrap; gap: 5px 8px; }' +
            '.rec-title { font-size: 9.5pt; font-weight: 700; color: #303746; overflow-wrap: anywhere; }' +
            '.rec-badge { flex: 0 0 auto; font-size: 7pt; color: #4d63a8; background: #eef3ff; border-radius: 999px; padding: 0 6px; white-space: nowrap; }' +
            '.rec-note { font-size: 8pt; color: #475468; overflow-wrap: anywhere; }' +
            '.rec-compact { font-size: 8.5pt; color: #475468; margin-top: 2px; }' +
            '.fld-grid { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 4px 10px; margin-top: 5px; }' +
            '.rec > .fld-grid:first-child { margin-top: 0; }' +
            '.fld { display: flex; align-items: baseline; gap: 5px; min-width: 0; }' +
            '.fld-l { flex: 0 0 auto; color: #8a95a6; font-size: 7pt; line-height: 1.5; white-space: nowrap; }' +
            '.fld-v { flex: 1 1 auto; min-width: 0; color: #303746; font-size: 8.2pt; line-height: 1.5; overflow-wrap: anywhere; white-space: pre-wrap; }' +
            '.rec-children { margin-top: 5px; padding-left: 8px; border-left: 2px solid rgba(82, 107, 181, .35); }' +
            '.doc-foot { margin-top: 12px; padding-top: 6px; border-top: 1px solid #e3e8f0; font-size: 7.2pt; color: #8a95a6; text-align: center; }' +
            '</style></head><body>' +
            '<div class="screen-tip">请在弹出的打印窗口中选择「另存为 PDF」' +
                '<button type="button" onclick="window.print()">打印 / 另存为 PDF</button></div>' +
            '<div class="page">' +
                '<header class="doc-head">' +
                    '<h1 class="doc-title">' + escHtml(header.title || '受试者档案') + '</h1>' +
                    (header.subtitle ? '<p class="doc-sub">' + escHtml(header.subtitle) + '</p>' : '') +
                    '<p class="doc-id">' + escHtml(header.identity || '') + '</p>' +
                    '<p class="doc-note">' + escHtml(pageNote) + '</p>' +
                '</header>' +
                kpis + secHtml +
                '<footer class="doc-foot">导出时间：' + escHtml(exportedAt || new Date().toLocaleString('zh-CN')) + ' · 本档案仅供临床监查工作辅助与存档核对使用</footer>' +
            '</div>' +
            '<script>window.addEventListener("load", function () { setTimeout(function () { try { window.focus(); window.print(); } catch (e) {} }, 260); });<\/script>' +
            '</body></html>';
        return { html: html, stem: stem };
    }

    async function doExport(btn) {
        const page = document.querySelector('.sd-page');
        if (!page) return;
        const sid = Number(page.dataset.subject);
        if (!sid) return;
        const msg = document.getElementById('sa-export-msg');
        function setMsg(text, isErr) {
            if (!msg) return;
            msg.className = 'sd-summary-export-msg' + (isErr ? ' sd-summary-export-msg--error' : '');
            msg.textContent = text || '';
        }
        if (btn.disabled) return;
        btn.disabled = true;
        setMsg('正在生成打印版…', false);
        // 先同步打开打印窗口，避免异步请求后被浏览器拦截
        let win = null;
        try { win = window.open('', '_blank'); } catch (e) { win = null; }
        if (!win) {
            btn.disabled = false;
            setMsg('浏览器拦截了打印窗口，请允许弹出窗口后重试', true);
            return;
        }
        try {
            win.document.write('<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>正在生成受试者档案…</title></head>' +
                '<body style="font-family:Microsoft YaHei,PingFang SC,sans-serif;padding:28px;color:#303746">正在生成打印版…</body></html>');
            win.document.close();
        } catch (e) { /* 忽略占位页写入异常 */ }
        try {
            const data = await api('GET', '/api/subjects/' + sid + '/archive');
            const built = buildPrintHtml(data);
            win.document.open();
            win.document.write(built.html);
            win.document.close();
            try { win.focus(); } catch (e) { /* 部分浏览器忽略 */ }
            setMsg('已打开打印窗口，选择「另存为 PDF」即可', false);
        } catch (err) {
            try { win.close(); } catch (e) { /* 已关闭 */ }
            setMsg((err && err.message) || '导出失败', true);
        } finally {
            btn.disabled = false;
        }
    }

    // 捕获阶段拦截 #sa-export，替换掉原脚本里依赖后端 PDF 接口的导出逻辑
    document.addEventListener('click', function (e) {
        const btn = e.target && e.target.closest && e.target.closest('#sa-export');
        if (!btn) return;
        if (!document.querySelector('.sd-page')) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        doExport(btn);
    }, true);
})();
