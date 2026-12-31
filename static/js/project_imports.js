/* 项目层数据导入：右栏「数据导入」打开的居中弹窗。
   两个页签——导入受试者（只新增，含入组/筛败）/ 导入随访数据（默认空白=保留，可勾选清空，预览后确认）。
   导入成功后派发 data:imported，受试者档案页据此刷新列表与计数。 */
(function () {
    const mask = document.getElementById('data-import-mask');
    if (!mask) return;
    const PROJECT_ID = Number(mask.dataset.project);
    const tabs = Array.prototype.slice.call(mask.querySelectorAll('.di-tab'));
    const panes = {
        subjects: document.getElementById('di-pane-subjects'),
        followups: document.getElementById('di-pane-followups'),
    };

    /* ---------- 导入受试者 ---------- */
    const stepFile = document.getElementById('vg-import-step-file');
    const stepResult = document.getElementById('vg-import-step-result');
    const submitBtn = document.getElementById('vg-import-submit');

    /* ---------- 导入随访数据 ---------- */
    const fuStepFile = document.getElementById('fu-import-step-file');
    const fuStepPreview = document.getElementById('fu-import-step-preview');
    const fuStepResult = document.getElementById('fu-import-step-result');
    const fuSummary = document.getElementById('fu-import-summary');
    const fuPreviewBtn = document.getElementById('fu-import-preview');
    const fuBackBtn = document.getElementById('fu-import-back');
    const fuCommitBtn = document.getElementById('fu-import-commit');
    const fuClearInput = document.getElementById('fu-import-clear');

    /* ---------- 选择区：点击 / 拖拽 / 移除文件 ---------- */
    function fmtSize(n) {
        if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
        if (n >= 1024) return Math.round(n / 1024) + ' KB';
        return n + ' B';
    }

    function setupPicker(pickId, inputId, actionBtn) {
        const pick = document.getElementById(pickId);
        const input = document.getElementById(inputId);
        const nameEl = pick.querySelector('.imp-file-name');
        const sizeEl = pick.querySelector('.imp-file-size');
        const removeBtn = pick.querySelector('.imp-pick-x');

        function sync() {
            const file = input.files[0];
            pick.classList.toggle('is-selected', !!file);
            if (file) {
                nameEl.textContent = file.name;
                sizeEl.textContent = fmtSize(file.size);
            }
            actionBtn.disabled = !file;
        }
        function clear() {
            input.value = '';
            sync();
        }
        function take(file) {
            if (!file) return;
            if (!/\.xlsx$/i.test(file.name)) { alert('请选择 .xlsx 文件'); return; }
            const dt = new DataTransfer();
            dt.items.add(file);
            input.files = dt.files;
            sync();
        }

        pick.addEventListener('click', (e) => {
            if (e.target.closest('.imp-pick-x')) return;
            input.click();
        });
        pick.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                input.click();
            }
        });
        input.addEventListener('change', sync);
        removeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            clear();
        });
        pick.addEventListener('dragover', (e) => {
            e.preventDefault();
            pick.classList.add('is-drag');
        });
        pick.addEventListener('dragleave', (e) => {
            if (!pick.contains(e.relatedTarget)) pick.classList.remove('is-drag');
        });
        pick.addEventListener('drop', (e) => {
            e.preventDefault();
            pick.classList.remove('is-drag');
            take(e.dataTransfer.files[0]);
        });
        return { clear: clear, sync: sync };
    }

    const subjectPicker = setupPicker('vg-import-pick', 'vg-import-file', submitBtn);
    const fuPicker = setupPicker('fu-import-pick', 'fu-import-file', fuPreviewBtn);

    function switchTab(key) {
        tabs.forEach((t) => t.classList.toggle('active', t.dataset.tab === key));
        Object.keys(panes).forEach((k) => { panes[k].hidden = k !== key; });
    }
    tabs.forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab)));

    function resetSubject() {
        stepFile.hidden = false;
        stepResult.hidden = true;
        stepResult.innerHTML = '';
        subjectPicker.clear();
        submitBtn.textContent = '开始导入';
    }
    function resetFu() {
        fuStepFile.hidden = false;
        fuStepPreview.hidden = true;
        fuStepResult.hidden = true;
        fuStepResult.innerHTML = '';
        fuSummary.innerHTML = '';
        fuPicker.clear();
        fuClearInput.checked = false;
        fuPreviewBtn.textContent = '预览变更';
        fuCommitBtn.disabled = false;
        fuCommitBtn.textContent = '确认导入';
    }
    function open() {
        resetSubject();
        resetFu();
        switchTab('subjects');
        mask.hidden = false;
    }
    function closeImport() { mask.hidden = true; }

    const opener = document.getElementById('nw-import-open');
    if (opener) opener.addEventListener('click', open);
    document.getElementById('data-import-close').addEventListener('click', closeImport);
    mask.querySelector('.vg-import-cancel').addEventListener('click', closeImport);
    mask.querySelector('.fu-import-cancel').addEventListener('click', closeImport);
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !mask.hidden) closeImport();
    });

    function stateIcon(id) {
        const tpl = document.getElementById(id);
        return tpl ? tpl.content.cloneNode(true) : null;
    }

    function showErrors(host, errs, onBack) {
        host.innerHTML = '';
        const title = document.createElement('p');
        title.className = 'imp-err-title';
        const glyph = stateIcon('imp-icon-alert');
        if (glyph) title.appendChild(glyph);
        const text = document.createElement('span');
        text.textContent = '本次未导入，共发现 ' + errs.length + ' 处问题（改正后重新导入）：';
        title.appendChild(text);
        const ul = document.createElement('ul');
        ul.className = 'imp-err-list';
        errs.forEach((x) => {
            const li = document.createElement('li');
            li.textContent = x;
            ul.appendChild(li);
        });
        const foot = document.createElement('div');
        foot.className = 'cm-modal-foot';
        const back = document.createElement('button');
        back.className = 'btn btn-ghost btn-sm';
        back.type = 'button';
        back.textContent = '返回修改';
        back.addEventListener('click', onBack);
        foot.appendChild(back);
        host.append(title, ul, foot);
    }

    function doneBox(titleText, subText) {
        const box = document.createElement('div');
        box.className = 'imp-state';
        const icon = document.createElement('div');
        icon.className = 'imp-state-ico';
        const glyph = stateIcon('imp-icon-check');
        if (glyph) icon.appendChild(glyph);
        const p1 = document.createElement('p');
        p1.className = 'imp-state-title';
        p1.textContent = titleText;
        const p2 = document.createElement('p');
        p2.className = 'imp-state-sub';
        p2.textContent = subText;
        const btn = document.createElement('button');
        btn.className = 'btn btn-primary btn-sm';
        btn.type = 'button';
        btn.textContent = '完成';
        btn.addEventListener('click', closeImport);
        box.append(icon, p1, p2, btn);
        return box;
    }

    submitBtn.addEventListener('click', async () => {
        submitBtn.disabled = true;
        const oldText = submitBtn.textContent;
        submitBtn.textContent = '导入中…';
        try {
            const fd = new FormData();
            fd.append('file', document.getElementById('vg-import-file').files[0]);
            const resp = await fetch(
                '/api/projects/' + PROJECT_ID + '/subjects/import',
                { method: 'POST', body: fd });
            const data = await resp.json();

            stepFile.hidden = true;
            stepResult.hidden = false;
            stepResult.innerHTML = '';

            if (data.ok) {
                document.dispatchEvent(new CustomEvent('data:imported'));
                const split = data.screen_failed
                    ? '（入组 ' + data.enrolled + ' · 筛败 ' + data.screen_failed + '）'
                    : '';
                stepResult.appendChild(doneBox(
                    '成功导入 ' + data.imported + ' 名受试者' + split,
                    data.screen_failed
                        ? '入组行已按组别生成空白随访记录；筛败行不生成随访计划'
                        : '已按组别生成空白随访记录，可切换到「导入随访数据」继续'));
            } else {
                showErrors(stepResult, data.errors || ['导入失败'], () => {
                    stepResult.hidden = true;
                    stepFile.hidden = false;
                });
            }
        } catch (err) {
            alert('导入请求失败：' + err.message);
        } finally {
            submitBtn.textContent = oldText;
            subjectPicker.sync();
        }
    });

    fuBackBtn.addEventListener('click', () => {
        fuStepPreview.hidden = true;
        fuStepFile.hidden = false;
    });

    fuPreviewBtn.addEventListener('click', async () => {
        fuPreviewBtn.disabled = true;
        const oldText = fuPreviewBtn.textContent;
        fuPreviewBtn.textContent = '预览中…';
        try {
            const fd = new FormData();
            fd.append('file', document.getElementById('fu-import-file').files[0]);
            fd.append('mode', 'preview');
            fd.append('clear_blank', fuClearInput.checked ? '1' : '0');
            const resp = await fetch('/api/projects/' + PROJECT_ID + '/followups/import',
                { method: 'POST', body: fd });
            const data = await resp.json();
            if (!data.ok) {
                fuStepFile.hidden = true;
                fuStepResult.hidden = false;
                showErrors(fuStepResult, data.errors || ['预览失败'], () => {
                    fuStepResult.hidden = true;
                    fuStepFile.hidden = false;
                });
                return;
            }
            const p = data.preview;
            const total = p.visits + p.endpoints;
            const unschNew = p.unscheduled_new || 0;
            const unschSkipped = p.unscheduled_skipped || 0;
            const newCount = (p.visits_new || 0) + (p.endpoints_new || 0);
            const updCount = (p.visits_updated || 0) + (p.endpoints_updated || 0);
            const clearCount = (p.visits_cleared || 0) + (p.endpoints_cleared || 0);
            const hasChanges = total > 0 || unschNew > 0;
            fuSummary.innerHTML = '';
            const title = document.createElement('p');
            title.className = 'fu-import-summary-title';
            const parts = [];
            if (newCount || unschNew) parts.push('新增 ' + (newCount + unschNew) + ' 条');
            if (updCount) parts.push('更新 ' + updCount + ' 条');
            if (clearCount) parts.push('清空 ' + clearCount + ' 条');
            title.textContent = parts.length
                ? '本次将' + parts.join('、') + '记录'
                : '本次没有需要更新的内容';
            const nums = document.createElement('p');
            nums.className = 'fu-import-summary-nums';
            nums.textContent = '共 ' + p.rows + ' 名受试者 · 随访记录 ' + p.visits
                + ' 条 · 终点记录 ' + p.endpoints + ' 条'
                + (unschNew ? ' · 计划外访视 +' + unschNew + ' 条' : '');
            const mode = document.createElement('p');
            mode.className = 'fu-import-summary-nums';
            mode.textContent = p.clear_blank
                ? '空白处理：已勾选清空未填项，留空即删除原有值'
                : '空白处理：保留原值，只更新填写了内容的字段';
            fuSummary.append(title, nums, mode);
            if (clearCount) {
                const warn = document.createElement('p');
                warn.className = 'fu-import-summary-warn';
                warn.textContent = '以下 ' + clearCount + ' 条记录将清空已有内容：';
                fuSummary.appendChild(warn);
                const list = document.createElement('div');
                list.className = 'fu-import-cleared';
                (p.cleared || []).slice(0, 30).forEach((c) => {
                    const line = document.createElement('p');
                    line.textContent = c.subject + ' · ' + c.kind + ' ' + c.name
                        + '：清空' + c.fields;
                    list.appendChild(line);
                });
                if ((p.cleared || []).length > 30) {
                    const more = document.createElement('p');
                    more.textContent = '……共 ' + p.cleared.length + ' 条';
                    list.appendChild(more);
                }
                fuSummary.appendChild(list);
            }
            if (unschSkipped) {
                const skip = document.createElement('p');
                skip.className = 'fu-import-summary-warn';
                skip.textContent = '另有 ' + unschSkipped
                    + ' 条计划外访视已存在（同一受试者+日期+原因），将跳过。';
                fuSummary.appendChild(skip);
            }
            if (p.sheets.length > 1) {
                p.sheets.forEach((s) => {
                    const line = document.createElement('p');
                    line.className = 'fu-import-sheet';
                    line.textContent = s.name + '：' + s.subjects + ' 人，随访 '
                        + s.visits + ' 条，终点 ' + s.endpoints + ' 条';
                    fuSummary.appendChild(line);
                });
            }
            fuCommitBtn.disabled = !hasChanges;
            fuStepFile.hidden = true;
            fuStepResult.hidden = true;
            fuStepPreview.hidden = false;
        } catch (err) {
            alert('预览请求失败：' + err.message);
        } finally {
            fuPreviewBtn.textContent = oldText;
            fuPicker.sync();
        }
    });

    fuCommitBtn.addEventListener('click', async () => {
        fuCommitBtn.disabled = true;
        const oldText = fuCommitBtn.textContent;
        fuCommitBtn.textContent = '导入中…';
        try {
            const fd = new FormData();
            fd.append('file', document.getElementById('fu-import-file').files[0]);
            fd.append('mode', 'commit');
            fd.append('clear_blank', fuClearInput.checked ? '1' : '0');
            const resp = await fetch('/api/projects/' + PROJECT_ID + '/followups/import',
                { method: 'POST', body: fd });
            const data = await resp.json();
            if (!data.ok) {
                fuStepFile.hidden = true;
                fuStepPreview.hidden = true;
                fuStepResult.hidden = false;
                showErrors(fuStepResult, data.errors || ['导入失败'], () => {
                    fuStepResult.hidden = true;
                    fuStepFile.hidden = false;
                });
                return;
            }
            document.dispatchEvent(new CustomEvent('data:imported'));
            const r = data.imported;
            fuStepFile.hidden = true;
            fuStepPreview.hidden = true;
            fuStepResult.hidden = false;
            fuStepResult.innerHTML = '';
            const doneParts = [];
            if (r.records_new) doneParts.push('新增 ' + r.records_new + ' 条');
            if (r.records_updated) doneParts.push('更新 ' + r.records_updated + ' 条');
            if (r.records_cleared) doneParts.push('清空 ' + r.records_cleared + ' 条');
            if (r.unscheduled) doneParts.push('计划外访视 +' + r.unscheduled + ' 条');
            fuStepResult.appendChild(doneBox(
                '随访数据导入完成',
                doneParts.length ? doneParts.join(' · ') : '没有记录发生变化'));
        } catch (err) {
            alert('导入请求失败：' + err.message);
        } finally {
            fuCommitBtn.disabled = false;
            fuCommitBtn.textContent = oldText;
        }
    });
})();
