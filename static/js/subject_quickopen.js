/* 项目内档案速查：任意项目/中心页面从顶部搜索筛选号、随机号或姓名，
   选中结果在白卡最右缘打开只读侧览，不再整页跳转。
   侧览实占白卡右侧、只上下滚；左页（左导航/中栏/原有右栏）在剩余宽度内自动收紧，
   收不下时由左页自己的底边横滚承接，横条止于侧览左缘。
   首次聚焦时加载一次受试者与中心列表；输入即时过滤，↑↓ 选择、回车打开、Esc 关闭。 */
(function () {
    const box = document.querySelector('.crumb-quick');
    if (!box) return;
    const PROJECT_ID = Number(box.dataset.project);
    const input = box.querySelector('.crumb-quick-input');
    const menu = box.querySelector('.crumb-quick-menu');
    const shell = document.querySelector('.project-shell');
    const scrollPane = document.querySelector('.project-scroll');
    let subjects = null;
    let centersById = {};
    let loadPromise = null;
    let results = [];
    let activeIdx = -1;
    let peekEl = null;
    let peekSeq = 0;
    let peekCenterId = null;
    let notePop = null;
    const fadeEl = document.createElement('div');
    fadeEl.className = 'project-fade';
    fadeEl.setAttribute('aria-hidden', 'true');
    if (shell) shell.appendChild(fadeEl);

    function updateFade() {
        if (!shell) return;
        const open = peekEl && !peekEl.hidden;
        const overflow = scrollPane && scrollPane.scrollWidth > scrollPane.clientWidth + 1;
        shell.classList.toggle('sq-fade-on', !!(open && overflow));
    }
    if (shell) window.addEventListener('resize', updateFade);

    function notifyActivate() {
        document.dispatchEvent(new CustomEvent('quickopen:activate', { detail: { kind: 'subject' } }));
    }
    document.addEventListener('quickopen:activate', (event) => {
        if ((event.detail || {}).kind === 'subject') return;
        close();
        closePeek();
        hideNote();
    });

    function ensureLoaded() {
        if (subjects) return Promise.resolve();
        if (!loadPromise) {
            loadPromise = Promise.all([
                api('GET', '/api/projects/' + PROJECT_ID + '/subjects'),
                api('GET', '/api/projects/' + PROJECT_ID + '/centers'),
            ]).then(([sres, cres]) => {
                subjects = sres.subjects || [];
                (cres.centers || []).forEach((c) => { centersById[c.id] = c; });
            }).finally(() => { loadPromise = null; });
        }
        return loadPromise;
    }

    function openMenu() {
        menu.hidden = false;
        input.setAttribute('aria-expanded', 'true');
    }

    function close() {
        menu.hidden = true;
        input.setAttribute('aria-expanded', 'false');
        activeIdx = -1;
    }

    function label(r) {
        return (r.screening_no || '—') +
            (r.random_no ? ' · ' + r.random_no : '') +
            (r.name ? ' · ' + r.name : '');
    }

    function meta(r) {
        const c = centersById[r.center_id];
        const parts = [];
        if (c) parts.push((c.center_no || '') + '中心');
        if (r.status) parts.push(r.status);
        return parts.join(' · ');
    }

    function highlighted(text, query) {
        const source = String(text || '');
        const keyword = String(query || '').trim();
        if (!keyword) return esc(source);
        const lower = source.toLowerCase();
        const needle = keyword.toLowerCase();
        let cursor = 0;
        let index = lower.indexOf(needle, cursor);
        let html = '';
        while (index >= 0) {
            html += esc(source.slice(cursor, index)) + '<mark>' +
                esc(source.slice(index, index + keyword.length)) + '</mark>';
            cursor = index + keyword.length;
            index = lower.indexOf(needle, cursor);
        }
        return html + esc(source.slice(cursor));
    }

    function setActive(i) {
        const items = [...menu.querySelectorAll('.sq-item')];
        if (!items.length) return;
        activeIdx = Math.max(0, Math.min(items.length - 1, i));
        items.forEach((el, j) => el.classList.toggle('is-active', j === activeIdx));
        items[activeIdx].scrollIntoView({ block: 'nearest' });
    }

    function scoreOf(r, q) {
        const sn = (r.screening_no || '').toLowerCase();
        const rn = (r.random_no || '').toLowerCase();
        const nm = (r.name || '').toLowerCase();
        if (sn === q || rn === q || nm === q) return 0;
        if (sn.startsWith(q) || rn.startsWith(q)) return 1;
        if (nm.startsWith(q)) return 2;
        return 3;
    }

    function render() {
        const keyword = input.value.trim();
        const q = keyword.toLowerCase();
        if (!q) { results = []; close(); return; }
        if (!subjects) {
            menu.innerHTML = '<div class="sq-empty">正在加载…</div>';
            openMenu();
            return;
        }
        results = subjects
            .filter((r) =>
                (r.screening_no || '').toLowerCase().includes(q) ||
                (r.random_no || '').toLowerCase().includes(q) ||
                (r.name || '').toLowerCase().includes(q)
            )
            .map((r, i) => ({ r, i, s: scoreOf(r, q) }))
            .sort((a, b) => a.s - b.s || a.i - b.i)
            .map((x) => x.r);
        activeIdx = results.length ? 0 : -1;
        menu.innerHTML = results.length
            ? results.map((r, i) =>
                '<button type="button" class="sq-item' + (i === 0 ? ' is-active' : '') +
                '" data-id="' + r.id + '">' +
                '<span class="sq-main">' + highlighted(label(r), keyword) + '</span>' +
                '<span class="sq-meta">' + esc(meta(r)) + '</span></button>'
            ).join('')
            : '<div class="sq-empty">无匹配受试者</div>';
        openMenu();
    }

    /* ---------- 只读侧览：壳层右栏 ---------- */
    function fullUrl(id) {
        return '/project/' + PROJECT_ID + '/subjects/' + id;
    }

    function centerLabel(centerId) {
        const c = centersById[centerId];
        if (!c) return '';
        return (c.center_no || '') + '中心' + (c.center_name ? ' ' + c.center_name : '');
    }

    /* 固定头部：姓名/状态在上，下面成对项自动换行；空值不占位 */
    function peekPair(labelText, value) {
        return value ? '<span class="sq-peek-pair"><i>' + labelText + '</i>' + esc(value) + '</span>' : '';
    }

    function renderPeekHead(s) {
        if (!peekEl) return;
        peekEl.querySelector('.sq-peek-name').textContent = s.name || '（未命名）';
        peekEl.querySelector('.sq-peek-inline').innerHTML = [
            peekPair('组别', s.group_name),
            peekPair('筛选号', s.screening_no),
            peekPair('随机号', s.random_no),
        ].filter(Boolean).join('');
        peekEl.querySelector('.sq-peek-meta').innerHTML = [
            peekPair('知情', dateOnly(s.consent_date)),
            peekPair('入组', dateOnly(s.enrollment_date)),
            peekPair('基线', dateOnly(s.baseline_date)),
            peekPair('筛败日期', dateOnly(s.screen_failure_date)),
            peekPair('筛败原因', s.screen_failure_reason),
            peekPair('终止日期', dateOnly(s.stopped_at)),
            peekPair('终止原因', s.stop_reason),
        ].filter(Boolean).join('');
        peekCenterId = s.center_id || null;
        peekEl.querySelector('.sq-peek-center-text').textContent = centerLabel(s.center_id);
    }

    /* 中心号/名称修改：更新本地中心缓存，打开中的侧览头部随之换标签 */
    document.addEventListener('entity:changed', (e) => {
        const detail = e.detail || {};
        if ((detail.domains || []).indexOf('center') < 0) return;
        const center = detail.data && detail.data.center;
        if (!center || center.id == null) return;
        centersById[center.id] = center;
        if (peekEl && !peekEl.hidden && peekCenterId === center.id) {
            peekEl.querySelector('.sq-peek-center-text').textContent = centerLabel(center.id);
        }
    });

    /* 弹层定位：优先贴锚点下方，空间不足翻到上方，左右夹在窗口内 */
    function placePop(pop, anchor) {
        pop.style.left = '0px';
        pop.style.top = '0px';
        const a = anchor.getBoundingClientRect();
        const w = pop.offsetWidth;
        const h = pop.offsetHeight;
        pop.style.left = Math.max(8, Math.min(a.left, window.innerWidth - w - 8)) + 'px';
        const below = a.bottom + 6;
        pop.style.top = (below + h > window.innerHeight - 8
            ? Math.max(8, a.top - h - 6) : below) + 'px';
    }

    /* 备注弹层：点「备注」看全文，点别处/滚动/Esc 关闭 */
    function hideNote() {
        if (notePop) notePop.hidden = true;
    }
    function showNote(anchor, text) {
        if (!notePop) {
            notePop = document.createElement('div');
            notePop.className = 'sq-note-pop';
            notePop.hidden = true;
            document.body.appendChild(notePop);
        }
        notePop.textContent = text;
        notePop.hidden = false;
        placePop(notePop, anchor);
    }

    function ensurePeek() {
        if (peekEl) return peekEl;
        const el = document.createElement('aside');
        el.className = 'sq-peek';
        el.hidden = true;
        el.setAttribute('aria-label', '档案速查侧览');
        el.innerHTML =
            '<div class="sq-peek-head">' +
            '<button type="button" class="icon-btn sq-peek-close" title="关闭（Esc）" aria-label="关闭侧览">✕</button>' +
            '<div class="sq-peek-headtop">' +
            '<span class="sq-peek-name"></span>' +
            '<span class="v-state sq-peek-state" hidden></span>' +
            '<span class="sq-peek-inline"></span>' +
            '</div>' +
            '<div class="sq-peek-meta"></div>' +
            '<div class="sq-peek-center">' +
            '<span class="sq-peek-center-text"></span>' +
            '<a class="sq-peek-full" target="_self">打开完整档案 ↗</a>' +
            '</div>' +
            '</div>' +
            '<div class="sq-peek-body"></div>';
        el.querySelector('.sq-peek-close').addEventListener('click', closePeek);
        const body = el.querySelector('.sq-peek-body');
        body.addEventListener('click', (e) => {
            const tag = e.target.closest('.sq-note-tag');
            if (!tag) return;
            e.stopPropagation();
            showNote(tag, tag.dataset.note || '');
        });
        shell.appendChild(el);
        peekEl = el;
        return el;
    }

    function openPeek(id, row) {
        if (!shell) { location.href = fullUrl(id); return; }
        notifyActivate();
        const el = ensurePeek();
        const seq = ++peekSeq;
        hideNote();
        el.hidden = false;
        updateFade();
        el.querySelector('.sq-peek-full').href = fullUrl(id);
        setState(null);
        if (row) renderPeekHead(row);
        const body = el.querySelector('.sq-peek-body');
        body.innerHTML = '<div class="sq-muted">正在加载…</div>';
        body.scrollTop = 0;
        Promise.all([
            api('GET', '/api/subjects/' + id + '/visits'),
            api('GET', '/api/subjects/' + id + '/ae-records'),
            api('GET', '/api/subjects/' + id + '/sae-records'),
            api('GET', '/api/subjects/' + id + '/histories'),
            api('GET', '/api/subjects/' + id + '/pd-records'),
            api('GET', '/api/subjects/' + id + '/conmed-records'),
        ]).then(([visits, ae, sae, hist, pd, med]) => {
            if (seq !== peekSeq || el.hidden) return;
            renderPeek(el, visits, ae.records || [], sae.records || [],
                hist.records || [], pd.records || [], med.records || []);
        }).catch((err) => {
            if (seq !== peekSeq || el.hidden) return;
            body.innerHTML = '<div class="sq-muted">加载失败：' + esc(err.message) + '</div>';
        });
    }

    function closePeek() {
        if (!peekEl || peekEl.hidden) return;
        hideNote();
        peekEl.hidden = true;
        peekSeq++;
        updateFade();
    }

    function setState(state) {
        if (!peekEl) return;
        const chip = peekEl.querySelector('.sq-peek-state');
        chip.hidden = !state;
        if (!state) return;
        chip.className = 'v-state sq-peek-state v-state--' + state.cls;
        chip.textContent = state.txt;
    }

    /* ---------- 侧览文本流 ---------- */
    function dateOnly(v) {
        return v ? String(v).slice(0, 10) : '';
    }

    function section(title, countText, inner) {
        return '<section class="sq-sec"><div class="sq-sec-head">' +
            '<span class="sq-sec-title">' + title + '</span>' +
            (countText ? '<span class="sq-sec-count">' + countText + '</span>' : '') +
            '</div>' + inner + '</section>';
    }
    function itemTop(name, chip) {
        return '<div class="sq-item-top"><span class="sq-item-name">' + esc(name) + '</span>' +
            (chip || '') + '</div>';
    }
    function itemMeta(lines) {
        return lines.filter(Boolean)
            .map((x) => '<div class="sq-item-meta">' + esc(x) + '</div>').join('');
    }
    function itemText(text, note) {
        return text ? '<div class="sq-item-text' + (note ? ' sq-item-note' : '') + '">' +
            (note ? '备注：' : '') + esc(text) + '</div>' : '';
    }

    function renderPeek(el, visits, aeRecords, saeRecords, histories, pds, conmeds) {
        const subject = visits.subject || {};
        hideNote();
        renderPeekHead(subject);

        const rules = visits.rules || [];
        const recByRule = {};
        (visits.visit_records || []).forEach((r) => { recByRule[r.rule_id] = r; });
        const winByRule = {};
        ((visits.windows || {}).rules || []).forEach((w) => { winByRule[w.rule_id] = w; });
        const stopped = subject.lifecycle ? !!subject.lifecycle.stopped : !!subject.stopped_at;
        const done = rules.filter((r) => (recByRule[r.id] || {}).status === '已随访').length;
        setState(subjectState(subject));

        el.querySelector('.sq-peek-body').innerHTML = [
            usageSections(visits.supply || {}),
            visitsSection(subject, rules, recByRule, visits.endpoint_records || [],
                stopped, done, visits.unscheduled || [], winByRule),
            aeSection(aeRecords),
            saeSection(saeRecords),
            historySection(histories),
            pdSection(pds),
            conmedSection(conmeds),
        ].join('');
    }

    function subjectState(subject) {
        const lc = subject.lifecycle || {};
        if (subject.status !== '入组') return { txt: subject.status || '—', cls: 'future' };
        if (lc.stopped) return { txt: '已终止随访', cls: 'dead' };
        if (lc.exit_completed) return { txt: '完成试验', cls: 'done' };
        return { txt: '在组', cls: 'in' };
    }

    /* 只读使用块：器械/药物单行显示；数据由 /visits 的 supply 给出，无记录不出现 */
    function usageRow(name, chip, meta) {
        return '<div class="sq-peek-item sq-peek-item--line">' +
            '<span class="sq-item-name">' + esc(name) + '</span>' + (chip || '') +
            (meta ? '<span class="sq-use-meta" data-tip="' + esc(meta) + '" data-tip-overflow>' + esc(meta) + '</span>' : '') +
            '</div>';
    }
    function usageSections(supply) {
        const devices = supply.device || [];
        const drugs = supply.drug || [];
        const parts = [];
        if (devices.length) {
            parts.push(section('器械使用', devices.length + ' 件',
                devices.map((r) => {
                    const meta = [];
                    if (r.serial) meta.push('序列号 ' + r.serial);
                    meta.push('使用 ' + (r.date || '—'));
                    meta.push('数量 ' + r.qty);
                    return usageRow(r.model || '器械', '', meta.join(' · '));
                }).join('')));
        }
        if (drugs.length) {
            parts.push(section('药物使用', drugs.length + ' 条',
                drugs.map((r) => {
                    const meta = [];
                    if (r.kit) meta.push('kit ' + r.kit);
                    meta.push('发放 ' + (r.date || '—'));
                    meta.push(r.qty + (r.qty_unit ? ' ' + r.qty_unit : ''));
                    if (r.taken > 0) meta.push('服用 ' + r.taken + ' ' + (r.taken_unit || ''));
                    const chip = r.status
                        ? '<span class="v-state v-state--' +
                            (r.status === '使用中' ? 'in' : 'done') + '">' + esc(r.status) + '</span>'
                        : '';
                    return usageRow(r.name + (r.spec ? ' ' + r.spec : ''), chip, meta.join(' · '));
                }).join('')));
        }
        return parts.join('');
    }

    function visitsSection(s, rules, recByRule, epRecords, stopped, done, unscheduled, winByRule) {
        let inner;
        if (rules.length) {
            inner = rules.map((r) => visitRow(r, recByRule[r.id], stopped, winByRule[r.id] || {})).join('') +
                endpointsBlock(rules, epRecords, winByRule) +
                unscheduledBlock(unscheduled || []);
        } else if (s.status === '筛败') {
            inner = '<div class="sq-none">筛败受试者，无随访计划</div>';
        } else {
            inner = '<div class="sq-none">尚无随访规则</div>';
        }
        return section('访视进度',
            rules.length ? done + '/' + rules.length + ' 已完成' : '无随访计划', inner);
    }

    function vChip(txt, cls) {
        return '<span class="v-state v-state--' + cls + '">' + esc(txt) + '</span>';
    }
    function noteTag(text) {
        return '<button type="button" class="sq-note-tag" data-note="' + esc(text) + '">备注</button>';
    }
    /* 已填日期后的窗口小圆点（服务端实际状态）：绿窗内 / 黄提前 / 红超窗，悬停看天数 */
    function winDot(w, actual) {
        if (!w.entry || !actual) return '';
        const a = w.actual || {};
        if (a.state === 'early') {
            return '<span class="gcp-dot gcp-dot--warn" data-tip="' +
                esc(a.label) + '" data-tip-tone="warn"></span>';
        }
        if (a.state === 'late') {
            return '<span class="gcp-dot gcp-dot--exp" data-tip="' +
                esc(a.label) + '" data-tip-tone="danger"></span>';
        }
        return '<span class="gcp-dot gcp-dot--ok" data-tip="' + esc(a.label || '窗内') + '"></span>';
    }

    function winText(w) {
        return w.entry ? w.entry + ' ~ ' + w.exit : '待补基线日期';
    }

    /* 清单勾选数：仅已完成的访视/终点显示 随访内容 x/y；悬停列出全部条目（✓ 已勾选 / ☐ 未勾选） */
    function checklistText(owner, rec, done) {
        const items = owner.checklist || [];
        if (!items.length || !done) return '';
        const checked = new Set((rec && rec.checklist_done) || []);
        const count = items.filter((_, i) => checked.has(i)).length;
        const tip = items.map((t, i) => (checked.has(i) ? '✓ ' : '☐ ') + t).join('\n');
        return '<span class="sq-cl" data-tip="' + esc(tip) + '">随访内容 ' + count + '/' + items.length + '</span>';
    }

    /* 访视卡：名称（窗期）+ 状态胶囊在名称行；明细行随访日期+圆点、清单，备注靠右。
       已填日期 → 状态统一「已完成」，日期后圆点评价这次随访（窗内/提前/超窗）；
       未填日期 → 状态读服务端「今天相对窗口」状态。 */
    function visitRow(rule, rec, stopped, w) {
        const status = (rec && rec.status) || '未随访';
        const actual = rec && rec.actual_date ? String(rec.actual_date).slice(0, 10) : '';
        const win = winText(w);
        const dot = actual ? winDot(w, actual) : '';
        const checklist = checklistText(rule, rec, !!actual);
        let chip;
        if (status !== '未随访' && status !== '已随访') {
            chip = vChip(status, 'dead');
        } else if (actual || status === '已随访') {
            chip = vChip('已完成', 'done');
        } else if (stopped) {
            chip = vChip('已停', 'dead');
        } else if (!w.entry) {
            chip = '<span></span>';
        } else {
            const t = w.today || {};
            if (t.state === 'pending') chip = vChip(t.label, 'future');
            else if (t.state === 'overdue') chip = vChip(t.label, 'over');
            else if (t.state === 'in') chip = vChip(t.label, 'soon');
            else chip = '<span></span>';
        }
        const detail = actual
            ? '随访 ' + actual + dot + (checklist ? ' · ' + checklist : '')
            : '未随访';
        return '<div class="sq-peek-item">' +
            '<div class="sq-item-top">' +
            '<span class="sq-item-name">' + esc(rule.name) +
            '<span class="sq-visit-win">（' +
            esc(win) + '）</span></span>' + chip + '</div>' +
            '<div class="sq-card-meta">' +
            '<span class="sq-card-meta-text' + (actual ? '' : ' sq-card-meta-text--off') + '">' +
            detail + (rec && rec.note ? noteTag(rec.note) : '') + '</span>' +
            '</div></div>';
    }

    /* 终点卡与访视同构：终点名（挂靠窗期）｜完成日期+圆点与清单｜状态｜备注 */
    function endpointsBlock(rules, epRecords, winByRule) {
        const byEp = {};
        epRecords.forEach((r) => { byEp[r.endpoint_id] = r; });
        const items = [];
        rules.forEach((r) => (r.endpoints || []).forEach((ep) => {
            const rec = byEp[ep.id] || {};
            const status = rec.status || (rec.done_date ? '已完成' : '待完成');
            items.push({ ep, r, rec, status, done: status === '已完成' });
        }));
        if (!items.length) return '';
        const doneCount = items.filter((x) => x.done).length;
        return '<div class="sq-subhead">终点随访 ' + doneCount + '/' + items.length + '</div>' +
            items.map((x) => {
                const w = winByRule[x.r.id] || {};
                const win = winText(w);
                const date = x.rec.done_date ? String(x.rec.done_date).slice(0, 10) : '';
                const dot = date ? winDot(w, date) : '';
                const checklist = checklistText(x.ep, x.rec, x.done);
                const detail = date
                    ? '完成 ' + date + dot + (checklist ? ' · ' + checklist : '')
                    : (x.status === '未做终点随访' ? '未做终点随访' : '待完成');
                return '<div class="sq-peek-item">' +
                    '<div class="sq-item-top">' +
                    '<span class="sq-item-name">' + esc(x.ep.name) +
                    '<span class="sq-visit-win">（' +
                    esc(win) + '）</span></span>' +
                    vChip(x.status, x.done ? 'done' : 'future') +
                    '</div>' +
                    '<div class="sq-card-meta">' +
                    '<span class="sq-card-meta-text' + (date ? '' : ' sq-card-meta-text--off') + '">' +
                    detail + (x.rec.note ? noteTag(x.rec.note) : '') + '</span>' +
                    '</div></div>';
            }).join('');
    }

    /* 计划外访视：有记录才出现，原因作名称、日期与内容作明细 */
    function unscheduledBlock(items) {
        if (!items.length) return '';
        return '<div class="sq-subhead">计划外访视 · ' + items.length + ' 次</div>' +
            items.map((x) => '<div class="sq-peek-item">' +
                itemTop(x.reason || '计划外访视') +
                itemMeta([x.date ? '随访 ' + x.date : '']) +
                itemText(x.content) + '</div>').join('');
    }

    /* AE 卡：名称行右侧是SAE/非SAE 与详情气泡；下方发生→结束、严重·转归、措施·关系；
       后遗症与退出仅在「是」时补一行；描述/备注仍收进「详情」 */
    function aeRow(r) {
        const when = r.occur_date
            ? '发生 ' + r.occur_date + (r.occur_time ? ' ' + r.occur_time : '') : '';
        const end = r.end_date
            ? '结束 ' + r.end_date + (r.end_time ? ' ' + r.end_time : '') : '';
        const whenLine = [when, end].filter(Boolean).join(' → ');
        const core = [
            r.severity ? '严重 ' + r.severity : '',
            r.outcome ? '转归 ' + r.outcome : '',
        ].filter(Boolean).join(' · ');
        const extras = [];
        if (r.sequelae === '是') {
            extras.push('后遗症 是' + (r.sequelae_desc ? '（' + r.sequelae_desc + '）' : ''));
        }
        if (r.withdrew === '是') extras.push('退出 是');
        const action = [
            r.action ? '措施 ' + r.action : '',
            r.relation ? '关系 ' + r.relation : '',
            extras.join(' · '),
        ].filter(Boolean).join(' · ');
        const detail = [r.description, r.note ? '备注：' + r.note : ''].filter(Boolean).join('\n');
        const flag = r.is_sae === '是'
            ? '<span class="sq-ae-flag">是SAE</span>'
            : '<span class="sq-ae-flag sq-ae-flag--no">非SAE</span>';
        const unrec = r.is_recorded === '是' ? ''
            : '<span class="sq-ae-unrec">（未记录）</span>';
        return '<div class="sq-peek-item">' +
            '<div class="sq-item-top">' +
            '<span class="sq-item-name">' + esc(r.ae_name) + unrec +
            (detail ? '<button type="button" class="sq-note-tag sq-detail-tag" data-note="' +
                esc(detail) + '">详情</button>' : '') + '</span>' +
            flag +
            '</div>' +
            itemMeta([whenLine, core, action]) +
            '</div>';
    }
    function aeSection(records) {
        const unrec = records.filter((r) => r.is_recorded !== '是').length;
        const inner = records.length
            ? records.map(aeRow).join('')
            : '<div class="sq-none">暂无 AE 记录</div>';
        return section('AE', records.length + ' 条' + (unrec ? ' · 未记录 ' + unrec : ''), inner);
    }

    /* SAE 卡：名称行右侧报告类型（重要带 ★）；下方发生/发现、上报·关系·转归、
       分类·预期·退出；有关联 AE 与备注时补小字行。同一事件首报在上、后续紧随，名称不缩进 */
    function saeOrder(a, b) {
        const ra = a.report_at || '';
        const rb = b.report_at || '';
        if (!ra || !rb) return ra ? -1 : (rb ? 1 : a.id - b.id);
        return ra === rb ? a.id - b.id : (ra < rb ? -1 : 1);
    }
    function saeGroups(records) {
        const byId = {};
        records.forEach((r) => { byId[r.id] = r; });
        const roots = records.filter((r) => !r.parent_id || !byId[r.parent_id]);
        const groups = roots.map((r) => [r].concat(
            records.filter((x) => x.parent_id === r.id).sort(saeOrder)
        ));
        groups.sort((a, b) => saeOrder(a[0], b[0]));
        return groups;
    }
    function saeRow(r) {
        const when = [
            r.occur_at ? '发生 ' + r.occur_at : '',
            r.found_at ? '发现 ' + r.found_at : '',
        ].filter(Boolean).join(' · ');
        const report = [
            r.report_at ? '上报 ' + r.report_at : '',
            r.relation ? '关系 ' + r.relation : '',
            r.outcome ? '转归 ' + r.outcome : '',
        ].filter(Boolean).join(' · ');
        const cats = (r.serious_categories || []).join('、');
        const catExtra = [
            r.death_date ? '死亡日期 ' + r.death_date : '',
            r.serious_other ? '其他：' + r.serious_other : '',
        ].filter(Boolean).join(' · ');
        const catText = [cats, catExtra].filter(Boolean).join(' · ');
        const catLine = [
            catText ? '分类 ' + catText : '',
            r.expected ? '预期 ' + r.expected : '',
            r.withdraw ? '退出 ' + r.withdraw : '',
        ].filter(Boolean).join(' · ');
        const type = (r.report_type || r.important)
            ? '<span class="sq-sae-type">' + esc(r.report_type || '') +
              (r.important ? (r.report_type ? ' ' : '') +
                  '<span class="sq-sae-star">★</span>' : '') + '</span>'
            : '';
        return '<div class="sq-peek-item">' +
            '<div class="sq-item-top">' +
            '<span class="sq-item-name">' + esc(r.sae_name) + '</span>' + type + '</div>' +
            itemMeta([when, report, catLine]) +
            (r.ae_name ? '<div class="sq-sae-ae">AE · ' + esc(r.ae_name) + '</div>' : '') +
            itemText(r.note, true) +
            '</div>';
    }
    function saeSection(records) {
        const inner = records.length
            ? saeGroups(records).map((g) => g.map(saeRow).join('')).join('')
            : '<div class="sq-none">暂无 SAE 记录</div>';
        return section('SAE', records.length + ' 份', inner);
    }

    function historySection(records) {
        const inner = records.length ? records.map((r) => {
            const when = [];
            if (r.start_date) when.push('开始 ' + r.start_date);
            if (r.ongoing === '是') when.push('持续中');
            else if (r.end_date) when.push('结束 ' + r.end_date);
            return '<div class="sq-peek-item">' + itemTop(r.history_name) + itemMeta([when.join(' · ')]) +
                itemText(r.treatment ? '治疗：' + r.treatment : '') + itemText(r.note, true) + '</div>';
        }).join('') : '<div class="sq-none">暂无既往史记录</div>';
        return section('既往史', records.length + ' 条', inner);
    }

    function pdSection(records) {
        const unrep = records.filter((r) => !r.report_date).length;
        const inner = records.length ? records.map((r) => {
            const when = [];
            if (r.occur_date) when.push('发生 ' + r.occur_date);
            if (r.report_date) when.push('报告 ' + r.report_date);
            const dateLine = '<div class="sq-item-meta">' + esc(when.join(' · ')) +
                (r.report_date ? '' : (when.length ? ' · ' : '') +
                    '<span class="sq-pd-unrep">未上报</span>') + '</div>';
            return '<div class="sq-peek-item">' + itemTop(r.event_desc) + dateLine +
                itemText(r.action ? '处理：' + r.action : '') + itemText(r.note, true) + '</div>';
        }).join('') : '<div class="sq-none">暂无 PD 记录</div>';
        return section('PD', records.length + ' 条' + (unrep ? ' · 未上报 ' + unrep : ''), inner);
    }

    function conmedSection(records) {
        const inner = records.length ? records.map((r) => {
            const metaLines = [];
            if (r.indication) metaLines.push('适应症 ' + r.indication);
            if (r.spec) metaLines.push('规格 ' + r.spec);
            if (r.route) metaLines.push(r.route);
            if (r.frequency) metaLines.push(r.frequency);
            const when = [];
            if (r.start_date) when.push('开始 ' + r.start_date);
            if (r.ongoing === '是') when.push('持续中');
            else if (r.end_date) when.push('结束 ' + r.end_date);
            return '<div class="sq-peek-item">' + itemTop(r.drug_name) +
                itemMeta([metaLines.join(' · '), when.join(' · ')]) + itemText(r.note, true) + '</div>';
        }).join('') : '<div class="sq-none">暂无合并用药记录</div>';
        return section('合并用药', records.length + ' 条', inner);
    }

    input.addEventListener('focus', () => {
        ensureLoaded().catch(() => {}).then(() => {
            if (input.value.trim()) render();
        });
    });

    input.addEventListener('input', () => {
        ensureLoaded().catch(() => {}).then(render);
    });

    input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive(activeIdx + 1);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive(activeIdx - 1);
        } else if (e.key === 'Enter') {
            e.preventDefault();
            const pick = results[activeIdx] || results[0];
            if (pick) {
                openPeek(pick.id, pick);
                close();
            }
        } else if (e.key === 'Escape') {
            if (!menu.hidden) {
                input.value = '';
                close();
            } else {
                closePeek();
            }
        }
    });

    menu.addEventListener('click', (e) => {
        const item = e.target.closest('.sq-item');
        if (!item) return;
        const pick = results.find((r) => String(r.id) === item.dataset.id);
        openPeek(Number(item.dataset.id), pick);
        close();
    });

    menu.addEventListener('mousemove', (e) => {
        const item = e.target.closest('.sq-item');
        if (!item) return;
        const items = [...menu.querySelectorAll('.sq-item')];
        setActive(items.indexOf(item));
    });

    document.addEventListener('click', (e) => {
        if (!box.contains(e.target)) close();
        if (notePop && !notePop.hidden && !e.target.closest('.sq-note-pop')) hideNote();
    });

    document.addEventListener('scroll', hideNote, true);

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && e.target !== input) { hideNote(); closePeek(); }
    });
})();
