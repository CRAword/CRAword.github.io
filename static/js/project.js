/* 项目配置弹窗：随访规则 / 项目资料 / AE·SAE / 提醒设置 / 发送记录 页签切换 */
(function () {
    const stTabs = document.querySelector('.st-tabs');
    if (stTabs) {
        const tabBtns = stTabs.querySelectorAll('.cd-tab');
        const panels = document.querySelectorAll('.st-page .cd-tab-panel');
        stTabs.addEventListener('click', (e) => {
            const btn = e.target.closest('.cd-tab');
            if (!btn) return;
            tabBtns.forEach((t) => {
                const on = t === btn;
                t.classList.toggle('active', on);
                t.setAttribute('aria-selected', on ? 'true' : 'false');
            });
            panels.forEach((p) => p.classList.toggle('active', p.dataset.panel === btn.dataset.tab));
            document.dispatchEvent(new CustomEvent('settings:tab', { detail: { tab: btn.dataset.tab } }));
        });
    }
})();

/* 项目配置导出 / 导入：文件只含随访规则、AE·SAE 与提醒设置 */
(function () {
    const stModal = document.getElementById('st-modal');
    if (!stModal) return;
    const pageEl = stModal.querySelector('.st-page[data-project]');
    const pid = pageEl && pageEl.dataset.project;
    const exportBtn = document.getElementById('st-config-export');
    const importBtn = document.getElementById('st-config-import');
    const fileInput = document.getElementById('st-config-file');
    if (!pid || !exportBtn || !importBtn || !fileInput) return;

    exportBtn.addEventListener('click', function () {
        const a = document.createElement('a');
        a.href = '/api/projects/' + pid + '/config-export';
        a.click();
    });
    importBtn.addEventListener('click', function () { fileInput.click(); });

    fileInput.addEventListener('change', async function () {
        const file = fileInput.files && fileInput.files[0];
        fileInput.value = '';
        if (!file) return;
        let data;
        try {
            data = JSON.parse(await file.text());
        } catch (e) {
            alert('配置文件不是有效的 JSON');
            return;
        }
        const ok = await confirmDelete({
            title: '导入项目配置？',
            message: '文件：' + file.name + '\n将替换当前项目的随访规则、AE·SAE 与提醒设置。\n'
                + '已有填写随访或终点记录的项目不能导入。',
            confirmText: '确认导入',
        });
        if (!ok) return;
        try {
            const res = await api('POST', '/api/projects/' + pid + '/config-import', data);
            const s = res.summary || {};
            alert('配置已导入：' + s.rulesets + ' 个规则集、' + s.rules + ' 条规则、'
                + s.endpoints + ' 条终点、' + s.groups + ' 个分组。');
            location.reload();
        } catch (err) {
            alert(err.message);
        }
    });
})();
