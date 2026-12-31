/* 网页版增强：隐藏不适用的本地功能入口（中心文件 / 数据汇总 / 本地路径挂载打开 / 项目记事工作簿等），
   增加 Excel 导出入口，补丁备份弹窗文案与交互 */
(function () {
    const U = window.CRA_UTIL;

    function ready(fn) {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
        else fn();
    }

    function toast(msg, ms) { if (window.CRA_TOAST) window.CRA_TOAST(msg, ms); }

    // 网页版「数据导出」：点击侧栏「随访汇总 / AE与SAE / 流转台账」直接下载 Excel，不再进入只读汇总页
    (function patchDataExportLinks() {
        document.addEventListener('click', async (e) => {
            const a = e.target.closest && e.target.closest('a[href*="/data/followup"], a[href*="/data/sae"], a[href*="/data/supply"], a[href*="/monitoring/export"]');
            if (!a) return;
            e.preventDefault();
            e.stopPropagation();
            if (a.dataset.exporting === '1') return;
            const href = a.getAttribute('href') || '';
            const supplyMatch = /\/project\/(\d+)\/centers\/(\d+)\/data\/supply/.exec(href);
            const monMatch = /\/projects\/(\d+)\/monitoring\/export/.exec(href);
            const m = /\/project\/(\d+)\/data\/(followup|sae)/.exec(href);
            if (!m && !supplyMatch && !monMatch) return;
            a.dataset.exporting = '1';
            try {
                if (supplyMatch) {
                    const r = window.CRA_LEDGER.exportCenter(Number(supplyMatch[1]), Number(supplyMatch[2]));
                    toast('已导出：' + r.filename);
                    return;
                }
                if (monMatch) {
                    const ok = await exportFromHref(href);
                    if (ok) toast('已导出：监查记录');
                    return;
                }
                const pid = Number(m[1]);
                const kind = m[2];
                const payload = await window.api('GET', '/api/projects/' + pid + (kind === 'followup' ? '/followup-table' : '/sae-table'));
                const prow = window.CRA_DB.q1('SELECT short_name FROM projects WHERE id=?', [pid]);
                const projectName = (prow && prow.short_name) || '项目';
                const label = kind === 'followup' ? '随访汇总' : 'AE·SAE汇总';
                const fname = projectName + '-' + label + '-' + window.CRA_UTIL.todayISO() + '.xlsx';
                const r = window.CRA_EXPORT.downloadPayload(payload, fname);
                toast('已导出：' + r.filename);
            } catch (err) {
                toast('导出失败：' + ((err && err.message) || err));
            } finally {
                delete a.dataset.exporting;
            }
        }, true);
    })();

    // 接管脚本中通过临时 <a href="/api/..."> 触发的文件下载（fetch 拦截无法覆盖整页导航）
    (function patchAnchorClick() {
        const orig = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function () {
            const href = this.getAttribute('href') || '';
            if (href.startsWith('/api/') && /(export|config-export|\.xlsx)/.test(href)) {
                exportFromHref(href);
                return;
            }
            return orig.apply(this, arguments);
        };
    })();

    // 暴露给 router 的钩子
    window.CRA_WEB_AFTER_RENDER = function (info) {
        document.title = document.title || 'CRA 工作台';
    };

    window.CRA_WEB_AFTER_SCRIPTS = function (info) {
        // 1. 隐藏不适用的入口（网页版不提供：受试者汇总 / 中心文件汇总 / 数据导入 / 项目记事工作簿 / 中心文件）
        const hideSel = [
            'a.nw-left-link[href*="/data/subject-summary"]', 'a.nw-left-link[href*="/data/center-files"]',
            '#nw-import-open',
            '.nw-mod[href*="/files"]',
            '.cs-monitor-export',
            '#btn-toolbox', '#toolbox-tab-ctcae', '#toolbox-pane-ctcae', '[data-toolbox-tab="ctcae"]',
            '[data-open-files]', '[data-rail-action="files"]', 'a[href*="/files"]',
            '[data-rail-action="notes"]', '#btn-project-notes', '#rail-notes', '.rail-item--notes',
            '#co-mon-pane', '#hmc-summary', '#ov-summary-layer',
            '.tn-pane, #toolbox-pane-device', '#toolbox-tab-device', '#toolbox-tab-window',
            '#nr-scan-btn', '#em-rescan', '#btn-save-mail', '#help-download',
        ];
        hideSel.forEach((sel) => {
            document.querySelectorAll(sel).forEach((el) => { el.style.display = 'none'; });
        });
        // 项目配置弹窗中未实现的页签（邮件发送记录）隐藏；AE·SAE 词表配置可用
        document.querySelectorAll('.st-tabs [data-st-tab], .st-tabs .cd-tab, .st-tabs button').forEach((el) => {
            const tx = (el.textContent || '').replace(/\s+/g, '');
            if (/发送记录|邮件/.test(tx)) el.style.display = 'none';
        });
        // 首页设置中的邮箱配置（网页版不发送邮件，不保存 SMTP 密码等本地配置）
        document.querySelectorAll('.drawer-section').forEach((sec) => {
            const title = (sec.querySelector('.drawer-section-title') || {}).textContent || '';
            if (/邮箱配置|收件箱配置|邮件/.test(title)) sec.style.display = 'none';
        });
        const saveMailBtn = document.getElementById('btn-save-mail');
        if (saveMailBtn) {
            const foot = saveMailBtn.closest('.drawer-actions, .form-foot, .drawer-foot, .drawer-section') || saveMailBtn.parentElement;
            if (foot && !foot.querySelector('.drawer-section-title')) foot.style.display = 'none';
            else saveMailBtn.style.display = 'none';
        }
        const mailMsgEl = document.getElementById('mail-msg');
        if (mailMsgEl) mailMsgEl.style.display = 'none';
        // 备份说明文字改为网页版真实行为（.sqlite 整库导出/导入）
        document.querySelectorAll('.drawer-section').forEach((sec) => {
            const title = (sec.querySelector('.drawer-section-title') || {}).textContent || '';
            if (/数据备份/.test(title)) {
                sec.querySelectorAll('.settings-desc').forEach((d) => {
                    d.textContent = '导出得到完整 .sqlite 数据库备份；导入 .sqlite 会替换当前浏览器内全部数据，不上传网络';
                });
            }
            if (/帮助/.test(title)) {
                sec.querySelectorAll('.settings-desc').forEach((d) => {
                    d.textContent = '查看各模块用法与网页版说明';
                });
            }
        });
        // 文本型入口兜底（数据与记录中「随访汇总」「AE与SAE」可用，其余未实现入口隐藏）
        const HIDE_TEXTS = ['中心文件', '文件汇总', '数据导入', '筛选入选'];
        document.querySelectorAll('a, button, .nw-left-link, .nw-foot-link, .nw-mod, .co-foot-link').forEach((el) => {
            if (el.tagName === 'INPUT') return;
            const tx = (el.textContent || '').replace(/\s+/g, '');
            if (!tx) return;
            if (HIDE_TEXTS.some((w) => tx === w || tx.indexOf(w) >= 0)) el.style.display = 'none';
        });
        // 移除监查待办胶囊（网页版暂不提供监查详情）
        const cap = document.getElementById('mn-todo-capsule');
        if (cap) cap.style.display = 'none';

        // 2. 备份弹窗文案适配 .sqlite
        document.querySelectorAll('.backup-format-hint, .backup-pw-hint').forEach((el) => {
            el.textContent = (el.textContent || '').replace(/\.crabak/g, '.sqlite');
        });
        const modal = document.getElementById('backup-modal');
        if (modal) {
            modal.querySelectorAll('input, textarea, label, span, p, div').forEach((el) => {
                if (el.children.length === 0 && /\.crabak|备份密码|导出密码|加密密码/.test(el.textContent || '')) {
                    el.textContent = el.textContent.replace(/\.crabak/g, '.sqlite');
                }
            });
        }
        patchBackupModal();
        patchDemoButton();

        // 3. 不支持的接口调用提示（静默容错：原脚本会弹错误提示，这里避免干扰）
        document.addEventListener('click', (e) => {
            const a = e.target.closest && e.target.closest('a[href^="/api/"]');
            if (!a) return;
            const href = a.getAttribute('href') || '';
            if (/\.xlsx(\?|$)/.test(href) || /export/.test(href)) {
                e.preventDefault();
                exportFromHref(href);
            } else if (/\/files\//.test(href) || /\/archive\.pdf/.test(href)) {
                e.preventDefault();
                toast('网页版暂不支持该本地文件功能');
            }
        }, true);
    };

    let backupPatched = false;
    function patchBackupModal() {
        if (backupPatched) return;
        const exp = document.getElementById('sheet-backup-export');
        const imp = document.getElementById('sheet-backup-import');
        if (!exp && !imp) return;
        backupPatched = true;
        function adapt(sheet) {
            if (!sheet) return;
            // 文案 .crabak -> .sqlite
            sheet.querySelectorAll('*').forEach((el) => {
                if (el.children.length === 0 && /\.crabak|备份密码/.test(el.textContent || '')) {
                    el.textContent = el.textContent.replace(/\.crabak/g, '.sqlite').replace(/备份密码（至少 6 位[^）]*）/g, '');
                }
            });
            // 隐藏密码输入框所在行
            sheet.querySelectorAll('input[type="password"]').forEach((inp) => {
                inp.required = false;
                const row = inp.closest('.ui-field, .backup-field, .bf-row, label, .form-row') || inp.parentElement;
                if (row) row.style.display = 'none';
            });
            sheet.querySelectorAll('label').forEach((lb) => {
                if (/密码|加密/.test(lb.textContent || '')) lb.style.display = 'none';
            });
        }
        adapt(exp); adapt(imp);
        const hint = document.querySelector('#sheet-backup-export .page-hint, #sheet-backup-export .backup-hint');
        if (hint) hint.textContent = '网页版备份：导出得到完整 .sqlite 数据库文件（请妥善保存）；导入 .sqlite 会替换当前浏览器内的全部数据。数据只保存在本机浏览器中，不上传网络。';

        // 接管导出按钮（忽略密码与勾选，直接导出整库 .sqlite）
        document.addEventListener('click', async (e) => {
            const btn = e.target.closest && e.target.closest('#btn-do-export');
            if (!btn) return;
            e.preventDefault(); e.stopPropagation();
            const msg = document.getElementById('backup-export-msg');
            if (msg) { msg.className = 'form-msg'; msg.textContent = '正在导出…'; }
            try {
                const res = await fetch('/api/backup/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
                if (!res.ok) throw new Error('导出失败（' + res.status + '）');
                const blob = await res.blob();
                const d = new Date();
                const stamp = d.getFullYear() + U.pad2(d.getMonth() + 1) + U.pad2(d.getDate()) + '_' + U.pad2(d.getHours()) + U.pad2(d.getMinutes());
                const name = 'CRA工作台备份_' + stamp + '.sqlite';
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url; a.download = name;
                document.body.appendChild(a); a.click(); a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 5000);
                if (msg) { msg.className = 'form-msg success'; msg.textContent = '备份文件已下载（' + name + '），请妥善保管'; }
            } catch (err) {
                if (msg) { msg.className = 'form-msg error'; msg.textContent = (err && err.message) || '导出失败'; }
            }
        }, true);

        // 接管导入按钮：选择 .sqlite 后整库替换
        document.addEventListener('click', async (e) => {
            const btn = e.target.closest && e.target.closest('#btn-do-import');
            if (!btn) return;
            e.preventDefault(); e.stopPropagation();
            const msg = document.getElementById('backup-import-msg');
            const input = document.getElementById('backup-import-file');
            const file = input && input.files && input.files[0];
            if (!file) { if (msg) { msg.className = 'form-msg error'; msg.textContent = '请选择备份文件（.sqlite）'; } return; }
            if (!window.confirm('导入将用备份文件替换当前浏览器内的全部数据，确定继续吗？')) return;
            if (msg) { msg.className = 'form-msg'; msg.textContent = '正在导入…'; }
            try {
                const fd = new FormData();
                fd.append('file', file);
                const res = await fetch('/api/backup/import', { method: 'POST', body: fd });
                const data = await res.json();
                if (!res.ok || (data && data.ok === false)) throw new Error((data && data.msg) || '导入失败');
                const box = document.getElementById('backup-import-result');
                if (box) {
                    box.hidden = false;
                    const rows = (data.imported || []).map((p) => '<li>' + String(p.letter || '') + ' · ' + String(p.name || '') + (p.archived ? '（已归档）' : '') + '</li>').join('');
                    box.innerHTML = '<div class="backup-result-title">已恢复的项目</div><ul>' + (rows || '<li>（暂无项目）</li>') + '</ul>' +
                        (data.warnings && data.warnings.length ? '<div class="backup-result-warn">' + data.warnings.join('；') + '</div>' : '');
                }
                if (msg) { msg.className = 'form-msg success'; msg.textContent = '导入完成，即将刷新页面…'; }
                setTimeout(() => location.reload(), 1200);
            } catch (err) {
                if (msg) { msg.className = 'form-msg error'; msg.textContent = (err && err.message) || '导入失败'; }
            }
        }, true);
    }

    function patchDemoButton() {
        const host = document.querySelector('.backup-drawer-btns');
        if (!host || document.getElementById('btn-demo-seed')) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn';
        btn.id = 'btn-demo-seed';
        btn.textContent = '载入测试数据';
        btn.title = '载入 3 个示例项目（药物 / 器械 / 其他），便于查看各模块实际效果';
        btn.addEventListener('click', async () => {
            if (!window.CRA_DEMO) return;
            let exists = false;
            try { exists = await window.CRA_DEMO.hasDemo(); } catch (e) { exists = false; }
            const msg = exists
                ? '检测到已有示例项目，是否删除并重新生成测试数据？（不影响你创建的真实项目）'
                : '将向当前浏览器追加 3 个示例项目（不影响已有真实项目），确定载入吗？';
            if (!window.confirm(msg)) return;
            btn.disabled = true;
            btn.textContent = '正在载入…';
            try {
                await window.CRA_DEMO.ensure({ force: true });
                toast('测试数据已载入，即将刷新页面…', 2200);
                setTimeout(() => location.reload(), 900);
            } catch (e) {
                toast('载入失败：' + ((e && e.message) || e));
                btn.disabled = false;
                btn.textContent = '载入测试数据';
            }
        });
        host.appendChild(btn);
    }

    async function exportFromHref(href) {
        try {
            const res = await fetch(href);
            if (!res.ok) throw new Error('导出失败');
            const blob = await res.blob();
            const cd = res.headers.get('Content-Disposition') || '';
            let name = '导出.xlsx';
            const m = /filename\*=UTF-8''([^;]+)/.exec(cd) || /filename="?([^";]+)/.exec(cd);
            if (m) { try { name = decodeURIComponent(m[1]); } catch (e) { name = m[1]; } }
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url; a.download = name;
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 4000);
            return true;
        } catch (e) { toast((e && e.message) || '导出失败'); return false; }
    }
})();
