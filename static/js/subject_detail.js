/* 受试者档案详情（中心入口与项目入口共用）：
   基本信息 + 计划随访 + 计划外访视；实际日期 / 状态 / 备注 / 随访内容行内录入，
   直接写 visit_records / endpoint_records / unscheduled_visits。
   终止随访 = 手动动作 + 原因（死亡/失访/退出/脱落/其他，其他需备注），
   只切换人身上的 stopped_at 开关，随访记录保持原样；恢复随访清空原因，窗期照常显示。 */
(function () {
    const page = document.querySelector('.sd-page');
    if (!page) return;
    const PROJECT_ID = Number(page.dataset.project);
    const SUBJECT_ID = Number(page.dataset.subject);
    /* 中心入口详情：面包屑带回本中心，删除后回本中心档案 */
    const CENTER_ID = page.dataset.center ? Number(page.dataset.center) : null;
    const idEl = document.getElementById('sd-id');
    const pillEl = document.getElementById('sd-pill');
    const metaEl = document.getElementById('sd-meta');
    const usageEl = document.getElementById('sd-usage');
    const listEl = document.getElementById('sd-list');
    const countEl = document.getElementById('sd-count');
    const statusEl = document.getElementById('sd-status');
    const editBtn = document.getElementById('sd-edit');
    const unschEl = document.getElementById('sd-unsch');
    const unschCountEl = document.getElementById('sd-unsch-count');
    const unschAddBtn = document.getElementById('sd-unsch-add');
    const delBtn = document.getElementById('sd-del');
    const stopBtn = document.getElementById('sd-stop');

    let subject = null;
    let rules = [];
    let groups = [];
    let vRecs = {};   // rule_id -> record
    let eRecs = {};   // endpoint_id -> record
    let winRules = {};   // rule_id -> 服务端窗期投影（含今天/实访状态）
    let unscheduled = [];
    let supply = { device: [], drug: [] };

    const STATUS = ['未随访', '已随访', '失访', '死亡', '退出', '脱落'];
    const STOP_REASONS = ['死亡', '失访', '退出', '脱落', '其他'];

    /* ---------- 页签：随访详情 / 既往史 / AE / SAE / PD / 合并用药 / 档案汇总 ----------
       当前页签记在 URL hash，刷新不丢 */
    const TAB_KEYS = ['visits', 'history', 'ae', 'sae', 'pd', 'meds', 'summary'];
    const tabEls = page.querySelectorAll('.sd-tabs .cd-tab');
    const panelEls = page.querySelectorAll('.sd-panel');
    function activateTab(key) {
        if (!TAB_KEYS.includes(key)) key = 'visits';
        tabEls.forEach((t) => {
            const on = t.dataset.tab === key;
            t.classList.toggle('active', on);
            t.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        panelEls.forEach((p) => p.classList.toggle('active', p.dataset.panel === key));
        document.dispatchEvent(new CustomEvent('subject:tab', { detail: { key: key } }));
    }
    tabEls.forEach((t) => {
        t.addEventListener('click', () => {
            activateTab(t.dataset.tab);
            history.replaceState(null, '', '#' + t.dataset.tab);
        });
    });
    activateTab((location.hash || '').slice(1));

    function lifecycle() { return subject.lifecycle || {}; }
    function isStopped() {
        return lifecycle().stopped !== undefined ? !!lifecycle().stopped : !!subject.stopped_at;
    }

    /* ---------- 日期工具 ---------- */
    function pad(n) { return String(n).padStart(2, '0'); }
    function todayStr() {
        const d = new Date();
        return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    }
    /* 窗期投影由服务端给出：每规则的入窗/出窗/目标日与两种状态 */
    function todayState(r) {
        const w = winRules[r.id];
        if (!w || !w.today) return { txt: '', cls: 'future' };
        const t = w.today;
        const cls = t.state === 'overdue' ? 'over' :
            t.state === 'in' ? (t.near_exit ? 'soon' : 'in') : 'future';
        return { txt: t.label, cls: cls };
    }
    function stateBadge(txt, cls) {
        return '<span class="v-state v-state--' + cls + '">' + esc(txt) + '</span>';
    }
    function epStatusOf(rec) {
        if (!rec) return '待完成';
        return rec.status || (rec.done_date ? '已完成' : '待完成');
    }
    function epDisplay(rec) {
        const status = epStatusOf(rec);
        return status === '已完成'
            ? stateBadge('已完成', 'done')
            : stateBadge(status, 'future');
    }

    function epStatusCell(rec, g) {
        const status = epStatusOf(rec);
        if (!rec.id || g) {
            return '<td class="' + (g ? 'v-stopped-cell' : '') + '">' + epDisplay(rec) + '</td>';
        }
        return '<td><select class="input input-sm sd-epstatus" data-eid="' + rec.id + '">' +
            ['待完成', '已完成', '未做终点随访'].map((x) =>
                '<option' + (status === x ? ' selected' : '') + '>' + x + '</option>').join('') +
            '</select></td>';
    }

    /* 日期旁窗口状态小圆点（文案与判定由服务端窗期投影给出）：
       已填日期 → 🟢窗内 / 🟡提前 X 天 / 🔴超窗 X 天（评价"这次实际随访"相对窗口位置）；
       未填日期 → ⚪未入窗 / 🟢窗期中 / 🟡临近超窗剩 X 天 / 🔴超窗 X 天（评价"今天"相对窗口位置）；
       悬停看提示 */
    function winStateDot(actualDate, r) {
        const w = winRules[r.id];
        if (!w || !w.entry) return '';
        if (actualDate) {
            const a = w.actual || {};
            if (a.state === 'early') return '<span class="gcp-dot gcp-dot--warn" data-tip="' + esc(a.label) + '" data-tip-tone="warn"></span>';
            if (a.state === 'late') return '<span class="gcp-dot gcp-dot--exp" data-tip="' + esc(a.label) + '" data-tip-tone="danger"></span>';
            return '<span class="gcp-dot gcp-dot--ok" data-tip="' + esc(a.label || '窗内') + '"></span>';
        }
        /* 已终止的人不该再被催：未登记格的「今天相对窗口」状态一律转灰 */
        if (isStopped()) return '<span class="gcp-dot gcp-dot--future" data-tip="已终止随访"></span>';
        const t = w.today || {};
        if (t.state === 'pending') return '<span class="gcp-dot gcp-dot--future" data-tip="' + esc(t.label) + '"></span>';
        if (t.state === 'overdue') return '<span class="gcp-dot gcp-dot--exp" data-tip="' + esc(t.label) + '" data-tip-tone="danger"></span>';
        if (t.near_exit) return '<span class="gcp-dot gcp-dot--warn" data-tip="' + esc(t.label) + '" data-tip-tone="warn"></span>';
        return '<span class="gcp-dot gcp-dot--ok" data-tip="窗期中"></span>';
    }

    /* ---------- 档案状态（与项目层列表同口径） ---------- */
    function statusInfo() {
        const statusOf = (r) => (vRecs[r.id] || {}).status || '未随访';
        if (isStopped()) return { kind: 'stopped' };
        if (lifecycle().exit_completed) return { kind: 'done' };
        if (!rules.length) return { kind: 'none' };
        if (rules.every((r) => statusOf(r) !== '未随访')) return { kind: 'eof' };
        const pending = rules.filter((r) => statusOf(r) === '未随访');
        const first = todayState(pending[0]);
        if (first.cls === 'future') return { kind: 'run', items: [{ r: pending[0], st: first }], more: 0 };
        const opened = pending
            .map((r) => ({ r: r, st: todayState(r) }))
            .filter((x) => x.st.cls !== 'future');
        return { kind: 'run', items: opened.slice(0, 2), more: Math.max(0, opened.length - 2) };
    }

    function renderStatus() {
        const st = statusInfo();
        let html = '';
        if (st.kind === 'done') {
            html = stateBadge('完成试验', 'done') + '<span class="sd-status-note">出组随访已完成</span>';
        } else if (st.kind === 'stopped') {
            html = stateBadge('已终止随访', 'dead') +
                (subject.stop_reason ? '<span class="sd-status-note">' + esc(subject.stop_reason) + '</span>' : '') +
                (subject.stopped_at ? '<span class="sd-status-note">终止于 ' + esc(String(subject.stopped_at).slice(0, 10)) + '</span>' : '');
        } else if (st.kind === 'eof') {
            html = stateBadge('随访已结束 · 未完成', 'soon') +
                '<span class="sd-status-note">存在失访 / 死亡 / 退出 / 脱落等记录，可在本页终止随访归档</span>';
        } else if (st.kind === 'run') {
            html = st.items.map((x) =>
                '<span class="sd-status-line"><span class="ar-status-rule">' + esc(x.r.name) + '</span>' +
                stateBadge(x.st.txt, x.st.cls) + '</span>'
            ).join('') +
                (st.more ? '<span class="sd-status-note">+' + st.more + ' 次未补</span>' : '');
        } else {
            html = '<span class="cd-empty">尚无随访规则，无法生成随访计划</span>';
        }
        statusEl.innerHTML = html;
    }

    /* ---------- 页头：阅读态基本信息（编辑走弹窗） ---------- */
    function subjectState() {
        if (subject.status !== '入组') return { txt: subject.status, cls: 'muted' };
        if (isStopped()) return { txt: '已终止随访', cls: 'stop' };
        if (lifecycle().exit_completed) return { txt: '完成试验', cls: 'done' };
        return { txt: '在组', cls: 'active' };
    }

    function renderHead() {
        const s = subject;
        idEl.textContent = [s.screening_no, s.random_no].filter(Boolean).join(' / ') +
            (s.name ? '  ' + s.name : '');
        const st = subjectState();
        pillEl.className = 'sd-pill sd-pill--' + st.cls;
        pillEl.textContent = st.txt;
        metaEl.innerHTML = (s.status === '筛败'
            ? [['知情日期', s.consent_date], ['筛败日期', s.screen_failure_date]]
            : [
                ['组别', s.group_name],
                ['知情日期', s.consent_date],
                ['随机日期', s.enrollment_date],
                ['基线日期', s.baseline_date],
            ]).map((pair) =>
            '<span class="sd-meta-item"><i>' + pair[0] + '</i>' + esc(pair[1] || '—') + '</span>'
        ).join('');
        renderUsage();
    }

    /* 页头右侧：器械 / 药物使用（只读，服务端已按展示字段合并并累计数量） */
    function renderUsage() {
        if (!usageEl) return;
        const blocks = [];
        if (supply.device.length) {
            blocks.push(
                '<div class="sd-usage-block">' +
                '<table class="sd-usage-table"><thead><tr>' +
                '<th>型号</th><th>序列号</th><th>使用日期</th>' +
                '<th class="sd-usage-num">数量</th>' +
                '</tr></thead><tbody>' +
                supply.device.map((r) =>
                    '<tr>' +
                    '<td>' + esc(r.model || '') + '</td>' +
                    '<td>' + esc(r.serial || '') + '</td>' +
                    '<td>' + esc(r.date || '') + '</td>' +
                    '<td class="sd-usage-num">' + r.qty + '</td>' +
                    '</tr>').join('') +
                '</tbody></table></div>'
            );
        }
        if (supply.drug.length) {
            blocks.push(
                '<div class="sd-usage-block">' +
                '<table class="sd-usage-table"><thead><tr>' +
                '<th>名称规格</th><th>kit编号</th><th>发放日期</th>' +
                '<th class="sd-usage-num">发放数量</th>' +
                '<th class="sd-usage-num">服用数量</th>' +
                '<th>状态</th>' +
                '</tr></thead><tbody>' +
                supply.drug.map((r) =>
                    '<tr>' +
                    '<td>' + esc(r.name + (r.spec ? ' ' + r.spec : '')) + '</td>' +
                    '<td>' + esc(r.kit || '') + '</td>' +
                    '<td>' + esc(r.date || '') + '</td>' +
                    '<td class="sd-usage-num">' + r.qty +
                        (r.qty_unit ? ' ' + esc(r.qty_unit) : '') + '</td>' +
                    '<td class="sd-usage-num">' +
                        (r.taken > 0 ? r.taken + ' ' + esc(r.taken_unit || '') : '') +
                    '</td>' +
                    '<td>' + esc(r.status || '') + '</td>' +
                    '</tr>').join('') +
                '</tbody></table></div>'
            );
        }
        usageEl.innerHTML = blocks.join('');
        usageEl.hidden = blocks.length === 0;
    }

    function openEditSubject() {
        const s = subject;
        const enrolled = s.status === '入组';
        const knownGroup = groups.some((g) => g.name === s.group_name);
        const groupOpts =
            (s.group_name && !knownGroup
                ? '<option value="' + esc(s.group_name) + '" selected>' + esc(s.group_name) + '</option>' : '') +
            groups.map((g) => '<option value="' + esc(g.name) + '"' +
                (g.name === s.group_name ? ' selected' : '') + '>' + esc(g.name) + '</option>').join('');
        openModal('编辑受试者信息', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            let html = '<div class="ui-form ui-form--2">';
            html += CraForm.field('筛选号', CraForm.text('screening_no', s.screening_no));
            if (enrolled) {
                html += CraForm.field('随机号', CraForm.text('random_no', s.random_no));
            }
            html += CraForm.field('姓名', CraForm.text('name', s.name));
            html += CraForm.field('性别', CraForm.text('sex', s.sex));
            if (enrolled) {
                html += CraForm.field('组别', '<select class="input input-sm" data-k="group_name">' +
                    groupOpts + '</select>');
                html += CraForm.field('知情日期', CraForm.date('consent_date', s.consent_date));
                html += CraForm.field('随机（入组）日期', CraForm.date('enrollment_date', s.enrollment_date));
                html += CraForm.field('基线日期', CraForm.date('baseline_date', s.baseline_date));
            } else {
                html += CraForm.field('知情日期', CraForm.date('consent_date', s.consent_date));
                html += CraForm.field('筛败日期', CraForm.date('screen_failure_date', s.screen_failure_date));
                html += CraForm.field('筛败原因',
                    CraForm.textarea('screen_failure_reason', s.screen_failure_reason, '', 3), 'full');
            }
            body.innerHTML = html + '</div>';
            CraForm.autoGrow(body);
            const value = (k) => {
                const el = body.querySelector('[data-k="' + k + '"]');
                return el ? el.value : undefined;
            };
            return async () => {
                ctx.setMsg('');
                const payload = {
                    screening_no: value('screening_no'),
                    name: value('name'),
                    sex: value('sex'),
                    consent_date: value('consent_date'),
                };
                if (enrolled) {
                    payload.random_no = value('random_no');
                    payload.group_name = value('group_name');
                    payload.enrollment_date = value('enrollment_date');
                    payload.baseline_date = value('baseline_date');
                } else {
                    payload.screen_failure_date = value('screen_failure_date');
                    payload.screen_failure_reason = value('screen_failure_reason');
                }
                ctx.disableSave(true);
                try {
                    await api('PUT', '/api/subjects/' + SUBJECT_ID, payload);
                    ctx.close();
                    await loadVisits();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ---------- 随访情况：实际日期 / 状态 / 随访内容 / 备注行内录入 ---------- */
    function visitBadge(status) {
        if (isStopped() && status === '未随访') return stateBadge('已停', 'dead');
        if (status === '已随访') return stateBadge(status, 'done');
        if (status === '未随访') return stateBadge(status, 'future');
        return stateBadge(status, 'dead');
    }

    function findVisit(vid) {
        for (const rid in vRecs) {
            if (vRecs[rid].id === vid) return vRecs[rid];
        }
        return null;
    }

    function findEndpointRecord(eid) {
        for (const key in eRecs) {
            if (eRecs[key].id === eid) return eRecs[key];
        }
        return null;
    }

    function dateCell(value, r, g, cls, attr, id) {
        if (!id || g) {
            return '<td class="sd-dated' + g + '">' +
                (value ? esc(value) : '<span class="cd-empty">—</span>') + winStateDot(value, r) + '</td>';
        }
        return '<td class="sd-dated' + g + '">' +
            '<span class="sd-date-row">' +
            '<input type="date" class="input input-sm ' + cls + '" ' + attr + '="' + id + '" value="' + esc(value || '') + '">' +
            winStateDot(value, r) +
            '</span></td>';
    }

    function noteCell(note, g, cls, attr, id) {
        if (!id || g) {
            return '<td class="sd-ro-note' + g + '">' +
                (note ? esc(note) : '<span class="cd-empty">—</span>') + '</td>';
        }
        return '<td class="sd-note-cell' + g + '">' +
            '<textarea class="input input-sm ' + cls + '" rows="1" ' + attr + '="' + id + '">' +
            esc(note || '') + '</textarea></td>';
    }

    function statusCell(rec, status, g) {
        if (!rec.id || g) return '<td class="' + (g ? 'v-stopped-cell' : '') + '">' + visitBadge(status) + '</td>';
        return '<td><select class="input input-sm sd-vstatus" data-vid="' + rec.id + '">' +
            STATUS.map((x) => '<option' + ((status || '未随访') === x ? ' selected' : '') + '>' + x + '</option>').join('') +
            '</select></td>';
    }

    function checklistCell(rec, r, g) {
        const items = r.checklist || [];
        if (!items.length) return '<td class="cd-empty">—</td>';
        const done = (rec.checklist_done || []).filter((i) => i >= 0 && i < items.length).length;
        if (!rec.id || g) {
            return '<td class="' + (g ? 'v-stopped-cell' : '') + '">' +
                '<span class="sd-cl sd-cl--off">' + done + '/' + items.length + '</span></td>';
        }
        return '<td>' +
            '<button type="button" class="sd-cl' + (done === items.length ? ' sd-cl--done' : '') + '">' +
            '<b>' + done + '</b>/' + items.length + '</button></td>';
    }

    function epChecklistCell(rec, ep, g) {
        const items = ep.checklist || [];
        if (!items.length) return '<td class="cd-empty">—</td>';
        const done = (rec.checklist_done || []).filter((i) => i >= 0 && i < items.length).length;
        if (!rec.id || g) {
            return '<td class="' + (g ? 'v-stopped-cell' : '') + '">' +
                '<span class="sd-cl sd-cl--off">' + done + '/' + items.length + '</span></td>';
        }
        return '<td>' +
            '<button type="button" class="sd-cl sd-epcl' + (done === items.length ? ' sd-cl--done' : '') + '">' +
            '<b>' + done + '</b>/' + items.length + '</button></td>';
    }

    function bindVisitRow(tr) {
        tr.querySelectorAll('.sd-actual').forEach((input) => {
            input.addEventListener('change', async () => {
                const vid = Number(input.dataset.vid);
                try {
                    await api('PUT', '/api/visit-records/' + vid, { actual_date: input.value });
                    await loadVisits();
                } catch (err) {
                    alert(err.message);
                    await loadVisits();
                }
            });
        });
        tr.querySelectorAll('.sd-vstatus').forEach((sel) => {
            sel.addEventListener('change', async () => {
                const vid = Number(sel.dataset.vid);
                const rec = findVisit(vid);
                if (sel.value === '已随访' && rec && !rec.actual_date) {
                    alert('请先填写实际随访日期，再标记为已随访');
                    await loadVisits();
                    return;
                }
                try {
                    await api('PUT', '/api/visit-records/' + vid, { status: sel.value });
                    await loadVisits();
                } catch (err) {
                    alert(err.message);
                    await loadVisits();
                }
            });
        });
        tr.querySelectorAll('.sd-note').forEach((ta) => {
            bindAutoGrow(ta);
            ta.addEventListener('change', async () => {
                try {
                    await api('PUT', '/api/visit-records/' + Number(ta.dataset.vid), { note: ta.value });
                    await loadVisits();
                } catch (err) { alert(err.message); }
            });
        });
    }

    function bindEndpointRow(tr) {
        tr.querySelectorAll('.sd-epdate').forEach((input) => {
            input.addEventListener('change', async () => {
                try {
                    await api('PUT', '/api/endpoint-records/' + Number(input.dataset.eid), {
                        done_date: input.value,
                        status: input.value ? '已完成' : '待完成',
                    });
                    await loadVisits();
                } catch (err) {
                    alert(err.message);
                    await loadVisits();
                }
            });
        });
        tr.querySelectorAll('.sd-epstatus').forEach((sel) => {
            sel.addEventListener('change', async () => {
                const rid = Number(sel.dataset.eid);
                const rec = findEndpointRecord(rid);
                const doneDate = sel.value === '已完成'
                    ? ((rec && rec.done_date) || todayStr())
                    : '';
                try {
                    await api('PUT', '/api/endpoint-records/' + rid, {
                        status: sel.value,
                        done_date: doneDate,
                    });
                    await loadVisits();
                } catch (err) {
                    alert(err.message);
                    await loadVisits();
                }
            });
        });
        tr.querySelectorAll('.sd-epnote').forEach((ta) => {
            bindAutoGrow(ta);
            ta.addEventListener('change', async () => {
                try {
                    await api('PUT', '/api/endpoint-records/' + Number(ta.dataset.eid), { note: ta.value });
                    await loadVisits();
                } catch (err) { alert(err.message); }
            });
        });
    }

    function renderVisits() {
        listEl.innerHTML = '';
        let visitCount = 0;
        rules.forEach((r) => {
            const isLast = !!r.is_exit;
            const rec = vRecs[r.id] || { actual_date: '', status: '未随访', note: '' };
            const status = rec.status || '未随访';
            visitCount += status === '已随访' ? 1 : 0;
            const w = winRules[r.id] || {};
            const a = w.entry || '';
            const b = w.exit || '';
            const g = isStopped() && status === '未随访' ? ' v-stopped-cell' : '';
            const tr = document.createElement('tr');
            tr.className = 'cd-row';
            tr.innerHTML =
                '<td><b>' + esc(r.name) + '</b>' +
                (isLast ? ' <span class="v-tag v-tag--exit">出组随访</span>' : '') + '</td>' +
                '<td>' + a + ' / ' + b + '</td>' +
                dateCell(rec.actual_date, r, g, 'sd-actual', 'data-vid', rec.id) +
                statusCell(rec, status, g) +
                checklistCell(rec, r, g) +
                noteCell(rec.note, g, 'sd-note', 'data-vid', rec.id);
            listEl.appendChild(tr);
            bindVisitRow(tr);
            const clBtn = tr.querySelector('.sd-cl');
            if (clBtn) clBtn.addEventListener('click', () => openChecklistModal(rec, r));

            /* 终点行：借用挂靠规则窗口，状态独立维护 */
            r.endpoints.forEach((ep) => {
                const er = eRecs[ep.id] || { done_date: '', status: '待完成', note: '' };
                const eg = isStopped() && epStatusOf(er) !== '已完成' ? ' v-stopped-cell' : '';
                const tr2 = document.createElement('tr');
                tr2.className = 'cd-row cd-row--ep';
                tr2.innerHTML =
                    '<td><span class="v-ep-name">└ 终点：' + esc(ep.name) + '</span></td>' +
                    '<td class="v-ep-hint">' + a + ' / ' + b + '</td>' +
                    dateCell(er.done_date, r, eg, 'sd-epdate', 'data-eid', er.id) +
                    epStatusCell(er, eg) +
                    epChecklistCell(er, ep, eg) +
                    noteCell(er.note, eg, 'sd-epnote', 'data-eid', er.id);
                listEl.appendChild(tr2);
                bindEndpointRow(tr2);
                const epClBtn = tr2.querySelector('.sd-epcl');
                if (epClBtn) epClBtn.addEventListener('click', () => openEndpointChecklistModal(er, ep));
            });
        });
        countEl.textContent = rules.length ? '已随访 ' + visitCount + ' / ' + rules.length : '';
        if (rules.length) {
            countEl.dataset.tip = '共 ' + rules.length + ' 次计划随访' +
                (rules.some((r) => r.endpoints.length) ? '，含终点行' : '');
        } else {
            delete countEl.dataset.tip;
        }
        renderStatus();
        syncStopBtn();
        if (!rules.length) {
            const tr = document.createElement('tr');
            tr.innerHTML = '<td colspan="6" class="cd-empty">该项目还没有随访规则，无法生成随访计划</td>';
            listEl.appendChild(tr);
        }
    }

    /* ---------- 随访内容勾选弹窗（x/y） ---------- */
    function openChecklistModal(rec, r) {
        if (!rec.id) return;
        openModal(r.name + ' · 随访内容', (body, ctx) => {
            const checked = new Set(rec.checklist_done || []);
            body.innerHTML =
                '<div class="sd-cl-list">' +
                r.checklist.map((item, idx) =>
                    '<label class="sd-cl-item"><input type="checkbox" data-idx="' + idx + '"' +
                    (checked.has(idx) ? ' checked' : '') + '><span>' + esc(item) + '</span></label>'
                ).join('') +
                '</div>' +
                '<div class="cd-hint sd-cl-tip">勾选本窗期实际完成的随访内容</div>';
            const boxes = Array.from(body.querySelectorAll('input[type="checkbox"]'));
            return async () => {
                ctx.setMsg('');
                ctx.disableSave(true);
                try {
                    await api('PUT', '/api/visit-records/' + rec.id, {
                        checklist_done: boxes.filter((box) => box.checked)
                            .map((box) => Number(box.dataset.idx)),
                    });
                    ctx.close();
                    await loadVisits();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ---------- 终点随访内容勾选弹窗（x/y） ---------- */
    function openEndpointChecklistModal(rec, ep) {
        if (!rec.id) return;
        openModal(ep.name + ' · 随访内容', (body, ctx) => {
            const checked = new Set(rec.checklist_done || []);
            body.innerHTML =
                '<div class="sd-cl-list">' +
                (ep.checklist || []).map((item, idx) =>
                    '<label class="sd-cl-item"><input type="checkbox" data-idx="' + idx + '"' +
                    (checked.has(idx) ? ' checked' : '') + '><span>' + esc(item) + '</span></label>'
                ).join('') +
                '</div>' +
                '<div class="cd-hint sd-cl-tip">勾选本终点实际完成的内容，补充说明写备注</div>';
            const boxes = Array.from(body.querySelectorAll('input[type="checkbox"]'));
            return async () => {
                ctx.setMsg('');
                ctx.disableSave(true);
                try {
                    await api('PUT', '/api/endpoint-records/' + rec.id, {
                        checklist_done: boxes.filter((box) => box.checked)
                            .map((box) => Number(box.dataset.idx)),
                    });
                    ctx.close();
                    await loadVisits();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    /* ---------- 计划外访视：不受规则与窗期限制，单独留存 ---------- */
    function renderUnscheduled() {
        unschEl.innerHTML = '';
        unschCountEl.textContent = unscheduled.length ? unscheduled.length + ' 次' : '';
        if (!unscheduled.length) {
            const tr = document.createElement('tr');
            tr.innerHTML = '<td colspan="4" class="cd-empty">' +
                '暂无计划外访视；方案外的复诊、补查等访视记录可在这里单独留存</td>';
            unschEl.appendChild(tr);
            return;
        }
        unscheduled.forEach((item) => {
            const tr = document.createElement('tr');
            tr.className = 'cd-row';
            tr.innerHTML =
                '<td>' + esc(item.date) + '</td>' +
                '<td>' + esc(item.reason) + '</td>' +
                '<td' + (item.content ? '' : ' class="cd-empty"') + '>' +
                (item.content ? esc(item.content) : '—') + '</td>' +
                '<td class="sd-uactions">' +
                '<button type="button" class="sd-link" data-act="edit">编辑</button>' +
                '<button type="button" class="sd-link sd-link--danger" data-act="del">删除</button>' +
                '</td>';
            unschEl.appendChild(tr);
            CraTable.bindEditRow(tr, () => openUnscheduledModal(item),
                '编辑计划外访视：' + item.date + ' ' + item.reason);
            tr.querySelector('[data-act="edit"]').addEventListener('click', (event) => {
                event.stopPropagation();
                openUnscheduledModal(item);
            });
            armButton(tr.querySelector('[data-act="del"]'), async () => {
                try {
                    await api('DELETE', '/api/unscheduled-visits/' + item.id);
                    await loadVisits();
                } catch (err) {
                    alert(err.message);
                }
            }, '确认删除');
        });
    }

    function openUnscheduledModal(item) {
        const editing = !!item;
        openModal(editing ? '编辑计划外访视' : '新增计划外访视', (body, ctx) => {
            body.closest('.ov-modal').classList.add('ui-record-modal');
            body.innerHTML = '<div class="ui-form ui-form--1">' +
                CraForm.field('随访日期 *', CraForm.date('date', editing ? item.date : '')) +
                CraForm.field('访视原因 *',
                    '<input type="text" class="input input-sm" data-k="reason" maxlength="60" ' +
                    'placeholder="如：方案外复查、AE 随访" value="' +
                    (editing ? esc(item.reason) : '') + '">') +
                CraForm.field('随访内容',
                    '<textarea class="input" data-k="content" rows="4" maxlength="2000" ' +
                    'placeholder="本访视做了哪些检查 / 评估">' +
                    (editing ? esc(item.content) : '') + '</textarea>') + '</div>';
            CraForm.autoGrow(body);
            const dateInput = body.querySelector('[data-k="date"]');
            const reasonInput = body.querySelector('[data-k="reason"]');
            const contentInput = body.querySelector('[data-k="content"]');
            return async () => {
                ctx.setMsg('');
                if (!dateInput.value) {
                    ctx.setMsg('请选择随访日期', 'error');
                    dateInput.focus();
                    return;
                }
                if (!reasonInput.value.trim()) {
                    ctx.setMsg('请填写访视原因', 'error');
                    reasonInput.focus();
                    return;
                }
                ctx.disableSave(true);
                try {
                    await api(
                        editing ? 'PUT' : 'POST',
                        editing ? '/api/unscheduled-visits/' + item.id
                            : '/api/subjects/' + SUBJECT_ID + '/unscheduled',
                        {
                            date: dateInput.value,
                            reason: reasonInput.value,
                            content: contentInput.value,
                        },
                    );
                    ctx.close();
                    await loadVisits();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    unschAddBtn && unschAddBtn.addEventListener('click', () => openUnscheduledModal(null));

    /* ---------- 终止随访 / 恢复随访 ---------- */
    function syncStopBtn() {
        if (!stopBtn) return;
        const show = subject.status === '入组';
        stopBtn.hidden = !show;
        if (!show) return;
        stopBtn.textContent = isStopped() ? '恢复随访' : '终止随访';
        stopBtn.title = isStopped() ? '终止于 ' + (subject.stopped_at || '') : '';
    }

    /* 影响面只数 visit_records 的未登记行（与待办同口径）：终点挂靠随访行、本来就不单独进待办 */
    function stopImpact() {
        let pend = 0, filled = 0, over = 0;
        rules.forEach((r) => {
            const rec = vRecs[r.id];
            if (rec && rec.actual_date) filled += 1;
            if (!rec || (rec.status || '未随访') === '未随访') {
                pend += 1;
                const w = winRules[r.id];
                if (w && w.exit && w.exit < todayStr()) over += 1;
            }
        });
        return { pend: pend, filled: filled, over: over };
    }

    function openStopModal() {
        const willStop = !isStopped();
        const imp = stopImpact();
        const lines = willStop
            ? [
                imp.pend ? '该受试者还有 ' + imp.pend + ' 个未登记窗期。' : '该受试者的窗期都已登记或已处置。',
                '终止后，未登记的窗期不再进入今日待办，也不再发邮件提醒。',
                imp.filled ? '已填写的 ' + imp.filled + ' 次记录保持不变。' : '',
                '全部窗期仍在本页列出，只是不可编辑；要再跟踪，回本页点「恢复随访」。',
            ]
            : [
                imp.pend ? '恢复后，' + imp.pend + ' 个未登记窗期重新进入今日待办与邮件提醒。' : '恢复后本页重新可编辑。',
                imp.over ? '其中 ' + imp.over + ' 个已过出窗日，恢复后会立刻标成超窗。' : '',
                '已填写的记录不受影响。',
            ];
        openModal(willStop ? '终止随访' : '恢复随访', (body, ctx) => {
            ctx.saveBtn.textContent = willStop ? '确认终止' : '确认恢复';
            let html = '<div class="sd-stop-text">' + lines.filter((t) => t)
                .map((t) => '<p class="cd-hint">' + esc(t) + '</p>').join('') + '</div>';
            if (willStop) {
                html +=
                    '<div class="ui-form ui-form--1 sd-stop-form">' +
                    CraForm.field('终止原因', CraForm.select('reason', STOP_REASONS, '', '请选择')) +
                    CraForm.field('备注', CraForm.textarea('note', '', '选择「其他」时必填', 2)) +
                    '</div>';
            }
            body.innerHTML = html;
            const reasonSel = body.querySelector('[data-k="reason"]');
            const noteTa = body.querySelector('[data-k="note"]');
            CraForm.autoGrow(body);
            return async () => {
                ctx.setMsg('');
                if (willStop) {
                    if (!reasonSel.value) { ctx.setMsg('请选择终止原因', 'error'); reasonSel.focus(); return; }
                    if (reasonSel.value === '其他' && !noteTa.value.trim()) {
                        ctx.setMsg('终止原因选择「其他」时请填写备注', 'error'); noteTa.focus(); return;
                    }
                }
                ctx.disableSave(true);
                try {
                    if (willStop) {
                        await api('POST', '/api/subjects/' + SUBJECT_ID + '/stop-followup',
                            { reason: reasonSel.value, note: noteTa.value });
                    } else {
                        await api('POST', '/api/subjects/' + SUBJECT_ID + '/resume-followup');
                    }
                    ctx.close();
                    await loadVisits();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    function applyData(data) {
        subject = data.subject;
        rules = data.rules || [];
        groups = data.groups || [];
        vRecs = {};
        (data.visit_records || []).forEach((r) => { vRecs[r.rule_id] = r; });
        eRecs = {};
        (data.endpoint_records || []).forEach((r) => { eRecs[r.endpoint_id] = r; });
        winRules = {};
        ((data.windows || {}).rules || []).forEach((w) => { winRules[w.rule_id] = w; });
        unscheduled = data.unscheduled || [];
        supply = data.supply || { device: [], drug: [] };
    }

    async function loadSubject() {
        applyData(await api('GET', '/api/subjects/' + SUBJECT_ID + '/visits'));
        renderHead();
        renderVisits();
        renderUnscheduled();
    }
    async function loadVisits() {
        applyData(await api('GET', '/api/subjects/' + SUBJECT_ID + '/visits'));
        renderHead();
        renderVisits();
        renderUnscheduled();
    }

    delBtn && delBtn.addEventListener('click', async () => {
        const who = [subject.screening_no, subject.name].filter(Boolean).join(' ');
        const ok = await confirmDeleteWithImpact({
            table: 'subjects',
            ids: [SUBJECT_ID],
            title: '删除受试者？',
            lead: '受试者「' + who + '」及其随访、AE/SAE 等记录将进入回收站，可随时恢复。',
            confirmText: '确认删除',
        });
        if (!ok) return;
        try {
            await api('DELETE', '/api/subjects/' + SUBJECT_ID);
            location.href = CENTER_ID
                ? '/project/' + PROJECT_ID + '/centers/' + CENTER_ID + '/subjects'
                : '/project/' + PROJECT_ID + '/subjects';
        } catch (err) {
            setMsg(statusEl, err.message, 'error');
        }
    });

    editBtn && editBtn.addEventListener('click', openEditSubject);
    stopBtn && stopBtn.addEventListener('click', openStopModal);

    loadSubject().catch((err) => setMsg(statusEl, err.message, 'error'));
})();
