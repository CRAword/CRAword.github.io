/* 首页顶栏「备份 / 导入」：导出完整 .sqlite 数据库备份，或选择 .sqlite 整库替换（二次确认） */
(function () {
    const btnBackup = document.getElementById('home-btn-backup');
    const btnImport = document.getElementById('home-btn-import');
    const fileInput = document.getElementById('home-import-file');
    if (!btnBackup || !btnImport || !fileInput) return;
    const labelBackup = btnBackup.querySelector('.home-data-label') || btnBackup;
    const labelImport = btnImport.querySelector('.home-data-label') || btnImport;

    // 设置 → 关于：网页版随站点更新，只提供刷新页面
    const btnRefresh = document.getElementById('about-refresh');
    if (btnRefresh) btnRefresh.addEventListener('click', function () { location.reload(); });

    // 首次打开首页：按当前浏览器记录弹一次数据安全提醒（每个浏览器/设备各自首次显示）
    (function () {
        const layer = document.getElementById('web-data-notice-layer');
        if (!layer) return;
        const KEY = 'cra_web_data_notice_v1';
        let seen = false;
        try { seen = localStorage.getItem(KEY) === '1'; } catch (e) { seen = false; }
        function dismiss() {
            try { localStorage.setItem(KEY, '1'); } catch (e) { /* 忽略存储失败 */ }
            layer.hidden = true;
        }
        const okBtn = document.getElementById('data-notice-ok');
        const closeBtn = document.getElementById('data-notice-close');
        if (okBtn) okBtn.addEventListener('click', dismiss);
        if (closeBtn) closeBtn.addEventListener('click', dismiss);
        layer.addEventListener('click', function (e) { if (e.target === layer) dismiss(); });
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && !layer.hidden) dismiss();
        });
        if (!seen) setTimeout(function () { layer.hidden = false; }, 350);
    })();

    function toast(msg, ms) {
        if (window.CRA_TOAST) window.CRA_TOAST(msg, ms || 2600);
    }
    function pad2(n) { return String(n).padStart(2, '0'); }
    function stamp() {
        const d = new Date();
        return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '_' + pad2(d.getHours()) + pad2(d.getMinutes());
    }

    btnBackup.addEventListener('click', async function () {
        if (btnBackup.disabled) return;
        btnBackup.disabled = true;
        labelBackup.textContent = '备份中…';
        try {
            const res = await fetch('/api/backup/export', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
            });
            if (!res.ok) throw new Error('导出失败（' + res.status + '）');
            const blob = await res.blob();
            const name = 'CRA工作台备份_' + stamp() + '.sqlite';
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url; a.download = name;
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
            toast('备份文件已下载：' + name, 3600);
        } catch (e) {
            toast('备份失败：' + ((e && e.message) || e), 3800);
        } finally {
            btnBackup.disabled = false;
            labelBackup.textContent = '备份';
        }
    });

    btnImport.addEventListener('click', function () {
        if (btnImport.disabled) return;
        fileInput.click();
    });

    fileInput.addEventListener('change', async function () {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;
        if (!window.confirm('导入将用备份文件替换当前浏览器内的全部数据，确定继续吗？')) {
            fileInput.value = '';
            return;
        }
        btnImport.disabled = true;
        labelImport.textContent = '导入中…';
        try {
            const fd = new FormData();
            fd.append('file', file);
            const res = await fetch('/api/backup/import', { method: 'POST', body: fd });
            let data = null;
            try { data = await res.json(); } catch (e) { data = null; }
            if (!res.ok || (data && data.ok === false)) throw new Error((data && data.msg) || '导入失败');
            const cnt = data && Array.isArray(data.imported) ? data.imported.length : 0;
            toast('导入完成，已恢复 ' + cnt + ' 个项目，即将刷新页面…', 2400);
            setTimeout(function () { location.reload(); }, 1000);
        } catch (e) {
            toast('导入失败：' + ((e && e.message) || e), 3800);
            btnImport.disabled = false;
            labelImport.textContent = '导入';
            fileInput.value = '';
        }
    });
})();
