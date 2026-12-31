/* 汇总表 Excel 导出（SheetJS）：把服务端口径的只读汇总 payload 写成工作簿。
   payload 结构同桌面版 _table_payload_snapshot：每张表含 columns / groups / rows。
   两级表头（固定列纵向合并、访视/终点/AE/SAE 组横向合并）与客户端导出一致。 */
(function () {
    const U = window.CRA_UTIL;

    function safeSheetName(name, used) {
        let base = String(name || 'Sheet').replace(/[\[\]:*?/\\]/g, '_').replace(/^'+|'+$/g, '').trim().slice(0, 31) || 'Sheet';
        let out = base, i = 2;
        while (used.has(out.toLowerCase())) {
            const suffix = '（' + i + '）';
            out = base.slice(0, 31 - suffix.length) + suffix;
            i++;
        }
        used.add(out.toLowerCase());
        return out;
    }

    function safeFileName(name) {
        return String(name || '导出').replace(/[\\/:*?"<>|]/g, '-');
    }

    function buildSheet(payload, sheetData) {
        const columns = sheetData.columns || [];
        const rows = sheetData.rows || [];
        const single = sheetData.single_header === true;
        const headerRows = single ? 1 : 2;
        const groupAt = {};
        (sheetData.groups || []).forEach((g) => {
            for (let c = g.start; c < g.start + g.count; c++) groupAt[c] = g;
        });
        const aoa = [];
        const merges = [];
        if (single) {
            aoa.push(columns.map((c) => c.label || ''));
        } else {
            const r0 = new Array(columns.length).fill('');
            const r1 = new Array(columns.length).fill('');
            columns.forEach((col, i) => {
                const group = groupAt[i];
                if (!group) {
                    r0[i] = col.label || '';
                    merges.push({ s: { r: 0, c: i }, e: { r: 1, c: i } });
                } else {
                    if (i === group.start) r0[i] = group.label || '';
                    r1[i] = col.label || '';
                }
            });
            (sheetData.groups || []).forEach((g) => {
                if (g.count > 1) {
                    merges.push({ s: { r: 0, c: g.start }, e: { r: 0, c: g.start + g.count - 1 } });
                }
            });
            aoa.push(r0, r1);
        }
        rows.forEach((row) => {
            const out = [];
            for (let i = 0; i < columns.length; i++) {
                const v = row[i];
                out.push(v == null ? '' : v);
            }
            aoa.push(out);
        });
        const ws = XLSX.utils.aoa_to_sheet(aoa);
        if (merges.length) ws['!merges'] = merges;
        ws['!cols'] = columns.map((c) => ({ wpx: Math.max(40, Number(c.width) || 88) }));
        const rowInfo = [];
        for (let i = 0; i < headerRows; i++) rowInfo.push({ hpt: (single ? 30 : (i === 0 ? 26 : 30)) * 0.75 });
        for (let i = 0; i < rows.length; i++) rowInfo.push({ hpt: 40 * 0.75 });
        ws['!rows'] = rowInfo;
        if (sheetData.auto_filter && columns.length) {
            const lastRow = headerRows + rows.length; // 1-based last row index = headerRows + rows.length
            ws['!autofilter'] = {
                ref: XLSX.utils.encode_range({ s: { r: headerRows - 1, c: 0 }, e: { r: Math.max(headerRows - 1, lastRow - 1), c: columns.length - 1 } }),
            };
        }
        return ws;
    }

    function buildTableWorkbook(payload) {
        const wb = XLSX.utils.book_new();
        wb.Props = { Title: (payload.workbook_name || '汇总') + ' 导出数据', Author: 'CRA夏夏' };
        const used = new Set();
        (payload.sheets || []).forEach((sheetData) => {
            const ws = buildSheet(payload, sheetData);
            XLSX.utils.book_append_sheet(wb, ws, safeSheetName(sheetData.name || 'Sheet', used));
        });
        return wb;
    }

    function buildTableBlob(payload) {
        const wb = buildTableWorkbook(payload);
        const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        return new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    }

    function downloadPayload(payload, filename) {
        const wb = buildTableWorkbook(payload);
        const name = safeFileName(filename || ((payload.workbook_name || '汇总') + '-' + U.todayISO() + '.xlsx'));
        XLSX.writeFile(wb, name);
        return { filename: name, sheetNames: wb.SheetNames };
    }

    function workbookFileName(projectShortName, payload) {
        const label = (payload && payload.workbook_name) || '汇总';
        return (projectShortName || '项目') + '-' + label + '-' + U.todayISO() + '.xlsx';
    }

    window.CRA_EXPORT = {
        buildTableWorkbook, buildTableBlob, downloadPayload, workbookFileName,
    };
})();
