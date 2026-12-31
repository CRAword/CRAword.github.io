(function () {
    const page = document.querySelector('.sd-page');
    const panel = page && page.querySelector('[data-panel="summary"]');
    const host = document.getElementById('sd-summary');
    if (!page || !panel || !host) return;

    const SUBJECT_ID = Number(page.dataset.subject);
    const countEl = document.getElementById('sa-count');
    const exportBtn = document.getElementById('sa-export');
    const exportMsg = document.getElementById('sa-export-msg');
    let loadSequence = 0;

    function makeNode(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = String(text);
        return node;
    }

    function showEmpty(title, detail) {
        const empty = makeNode('div', 'empty-state');
        empty.appendChild(makeNode('div', 'empty-title', title));
        if (detail) empty.appendChild(makeNode('div', 'empty-sub', detail));
        host.replaceChildren(empty);
    }

    function renderField(field) {
        const span = Number(field.span) || (field.wide ? 12 : 3);
        const item = makeNode('div', 'sd-summary-field' + (field.wide ? ' sd-summary-field--wide' : ''));
        item.style.setProperty('--summary-field-span', String(span));
        item.appendChild(makeNode('span', 'sd-summary-field-label', field.label));
        item.appendChild(makeNode('span', 'sd-summary-field-value', field.value || '—'));
        return item;
    }

    function renderRecord(record, nested) {
        const compact = record.compact;
        const card = makeNode('article', 'sd-summary-card' + (nested ? ' sd-summary-card--nested' : '') + (compact ? ' sd-summary-card--compact' : ''));
        if (record.title || record.badge || record.head_note) {
            const head = makeNode('header', 'sd-summary-card-head');
            head.appendChild(makeNode('h3', 'sd-summary-card-title', record.title || ''));
            if (record.badge) head.appendChild(makeNode('span', 'sd-summary-card-badge', record.badge));
            if (record.head_note) head.appendChild(makeNode('span', 'sd-summary-card-note', record.head_note));
            card.appendChild(head);
        }
        if (compact) {
            card.appendChild(makeNode('div', 'sd-summary-compact-text', compact.summary || ''));
        } else {
            const fields = makeNode('div', 'sd-summary-fields');
            (record.fields || []).forEach((field) => fields.appendChild(renderField(field)));
            card.appendChild(fields);
        }
        const children = record.children || [];
        if (children.length) {
            const childWrap = makeNode('div', 'sd-summary-children');
            children.forEach((child) => childWrap.appendChild(renderRecord(child, true)));
            card.appendChild(childWrap);
        }
        return card;
    }

    function render(data) {
        const header = data.header || {};
        const hero = makeNode('header', 'sd-summary-hero');
        hero.appendChild(makeNode('h1', 'sd-summary-title', header.title || '受试者档案'));
        hero.appendChild(makeNode('p', 'sd-summary-subtitle', header.subtitle || ''));
        hero.appendChild(makeNode('div', 'sd-summary-identity', header.identity || ''));
        hero.appendChild(makeNode('p', 'sd-summary-note', '只读汇总 · 所有记录完整展开'));
        host.replaceChildren(hero);

        const overview = data.overview || [];
        if (overview.length) {
            const grid = makeNode('div', 'sd-summary-overview');
            overview.forEach((item) => {
                const cell = makeNode('div', 'sd-summary-kpi');
                cell.appendChild(makeNode('strong', 'sd-summary-kpi-value', item.value));
                cell.appendChild(makeNode('span', 'sd-summary-kpi-label', item.label));
                grid.appendChild(cell);
            });
            host.appendChild(grid);
        }

        let recordCount = 0;
        (data.sections || []).forEach((section) => {
            const records = section.records || [];
            if (section.key !== 'basic') recordCount += records.length;
            const block = makeNode('section', 'sd-summary-section');
            block.dataset.section = section.key || '';
            const heading = makeNode('h2', 'sd-summary-section-title', section.title || '');
            if (records.length) {
                heading.appendChild(makeNode('span', 'sd-summary-section-count', records.length + ' 条'));
            }
            block.appendChild(heading);
            if (!records.length) {
                block.appendChild(makeNode('p', 'sd-summary-empty', '无记录'));
            } else {
                records.forEach((record) => block.appendChild(renderRecord(record, false)));
            }
            host.appendChild(block);
        });
        countEl.textContent = recordCount ? '共 ' + recordCount + ' 条记录' : '';
    }

    async function load() {
        const sequence = ++loadSequence;
        panel.setAttribute('aria-busy', 'true');
        try {
            const data = await api('GET', '/api/subjects/' + SUBJECT_ID + '/archive');
            if (sequence !== loadSequence) return;
            render(data);
        } catch (err) {
            if (sequence !== loadSequence) return;
            showEmpty('档案汇总加载失败', err.message);
        } finally {
            if (sequence === loadSequence) panel.setAttribute('aria-busy', 'false');
        }
    }

    function downloadName(response) {
        const disposition = response.headers.get('Content-Disposition') || '';
        const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
        if (encoded) {
            try { return decodeURIComponent(encoded[1]); } catch (_) { /* 使用后备文件名 */ }
        }
        const plain = /filename="([^"]+)"/i.exec(disposition);
        return plain ? plain[1] : '受试者档案.pdf';
    }

    async function exportPdf() {
        if (!exportBtn || exportBtn.disabled) return;
        exportBtn.disabled = true;
        exportMsg.className = 'sd-summary-export-msg';
        exportMsg.textContent = '正在生成 PDF…';
        try {
            const response = await fetch('/api/subjects/' + SUBJECT_ID + '/archive.pdf', { cache: 'no-store' });
            if (!response.ok) {
                let message = '导出失败（' + response.status + '）';
                try {
                    const data = await response.json();
                    if (data.msg) message = data.msg;
                } catch (_) { /* 保留状态码提示 */ }
                throw new Error(message);
            }
            if (!(response.headers.get('Content-Type') || '').includes('application/pdf')) {
                throw new Error('导出响应异常，请刷新页面重试');
            }
            const blob = await response.blob();
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = downloadName(response);
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            exportMsg.textContent = '';
        } catch (err) {
            exportMsg.classList.add('sd-summary-export-msg--error');
            exportMsg.textContent = err.message;
        } finally {
            exportBtn.disabled = false;
        }
    }

    document.addEventListener('subject:tab', (event) => {
        if (event.detail && event.detail.key === 'summary') load();
    });
    document.addEventListener('entity:changed', () => {
        if (panel.classList.contains('active')) load();
    });
    exportBtn && exportBtn.addEventListener('click', exportPdf);
    if (panel.classList.contains('active')) load();
})();
