/* CRA 工作台 · 公共脚本 */

/* 旧本地键清理：完成记录旧账本（今天留给完成账本迁移）与已下线页面的缓存；UI 偏好键保留 */
(function cleanupLegacyStorage() {
    const d = new Date();
    const todayKey = 'craTodoDone.' + d.getFullYear() + '-' +
        String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const deadExact = ['cra_home_cal_view', 'cra_home_rail', 'cra_nw_right',
        'cra_nw_center_right', 'drug_proto_v12'];
    const deadPrefix = ['cra_center_pins_', 'cra_nw_h_split_'];
    const dead = [];
    try {
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (!key) continue;
            if ((key.startsWith('craTodoDone.') && key !== todayKey) ||
                    deadExact.indexOf(key) !== -1 ||
                    deadPrefix.some((p) => key.startsWith(p))) {
                dead.push(key);
            }
        }
        dead.forEach((key) => localStorage.removeItem(key));
    } catch (e) { /* 存储不可用时跳过 */ }
})();

/* 服务连接状态：页面初始加载阶段（尚无成功响应，或打开后 10 秒内）GET 失联时
   进入等待重连覆盖层，服务恢复后自动刷新；进入正常使用后的失败只提示，不刷新。 */
const _apiState = { ready: false, startedAt: Date.now() };
let _reconnectShown = false;

function _apiDelay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function _serviceDownError(message) {
    const err = new Error(message);
    err.serviceDown = true;
    return err;
}

function _noteServiceDown(method) {
    if (method !== 'GET' || _reconnectShown) return;
    if (_apiState.ready && Date.now() - _apiState.startedAt > 10000) return;
    _showReconnectOverlay();
}

function _showReconnectOverlay() {
    _reconnectShown = true;
    const mask = document.createElement('div');
    mask.className = 'ov-modal-mask';
    mask.innerHTML =
        '<div class="ov-modal svc-modal" role="alertdialog" aria-live="assertive">' +
            '<div class="ov-modal-head"><div class="ov-modal-title">无法连接工作台服务</div></div>' +
            '<div class="ov-modal-body">' +
                '<div class="svc-desc">127.0.0.1:5010 当前没有响应，正在等待服务启动；' +
                '连接恢复后页面会自动刷新。若服务已关闭，请先运行 start.bat。</div>' +
                '<div class="svc-bar"><i></i></div>' +
            '</div>' +
        '</div>';
    document.body.appendChild(mask);
    const check = async () => {
        try {
            const res = await fetch('/static/js/common.js', { method: 'HEAD', cache: 'no-store' });
            if (res.ok) { location.reload(); return; }
        } catch (e) { /* 服务未恢复：下一轮继续探测 */ }
        setTimeout(check, 1000);
    };
    setTimeout(check, 800);
}

/** 统一 fetch 封装：GET 网络失败自动重试；响应必须为合法 JSON。
    写操作成功后广播 entity:changed（域来自后端 changed 字段） */
async function api(method, url, body) {
    const opts = { method, headers: {} };
    if (body !== undefined) {
        opts.headers['Content-Type'] = 'application/json';
        opts.body = JSON.stringify(body);
    }
    const tries = method === 'GET' ? 3 : 1;
    for (let attempt = 1; ; attempt++) {
        let res;
        const t0 = Date.now();
        try {
            res = await fetch(url, opts);
        } catch (e) {
            // 只在连接快速失败（被拒绝/重置）时重试；长时间无响应不叠加等待
            if (attempt < tries && Date.now() - t0 < 2000) { await _apiDelay(400); continue; }
            _noteServiceDown(method);
            throw _serviceDownError('无法连接工作台服务，请确认工作台已启动后重试');
        }
        let data = null;
        let parsed = true;
        try { data = await res.json(); } catch (e) { parsed = false; }
        if (!res.ok || (data && data.ok === false)) {
            throw new Error((data && data.msg) || '请求失败（' + res.status + '）');
        }
        if (!parsed || data === null) {
            if (attempt < tries) { await _apiDelay(400); continue; }
            _noteServiceDown(method);
            throw _serviceDownError('服务响应异常，请刷新页面重试');
        }
        _apiState.ready = true;
        if (method !== 'GET' && Array.isArray(data.changed) && data.changed.length) {
            document.dispatchEvent(new CustomEvent('entity:changed', {
                detail: {
                    domains: data.changed,
                    ids: (url.match(/\d+/g) || []).map(Number),
                    url: url,
                    method: method,
                    data: data,
                },
            }));
        }
        return data;
    }
}

/** 表单提示信息 */
function setMsg(el, text, type) {
    el.textContent = text || '';
    el.className = 'form-msg' + (type ? ' ' + type : '');
}

/* ---------- 共用悬停气泡：浅底中性；data-tip-tone=warn|danger 语义；data-tip-overflow 仅在截断时显示 ---------- */
(function () {
    let tipEl = null;
    let tipTarget = null;
    function show(target) {
        const text = target.getAttribute('data-tip');
        if (!text || (target.hasAttribute('data-tip-overflow') &&
                target.scrollWidth <= target.clientWidth + 1 &&
                target.scrollHeight <= target.clientHeight + 1)) {
            hide();
            return;
        }
        if (!tipEl) {
            tipEl = document.createElement('div');
            tipEl.className = 'hover-tip';
            tipEl.hidden = true;
            document.body.appendChild(tipEl);
        }
        const tone = target.getAttribute('data-tip-tone');
        tipEl.className = 'hover-tip' + (tone ? ' hover-tip--' + tone : '');
        tipEl.textContent = text;
        tipEl.hidden = false;
        const rect = target.getBoundingClientRect();
        const left = Math.min(
            Math.max(8, rect.left + rect.width / 2 - tipEl.offsetWidth / 2),
            window.innerWidth - tipEl.offsetWidth - 8);
        let top = rect.top - tipEl.offsetHeight - 8;
        if (top < 8) top = rect.bottom + 8;
        tipEl.style.left = Math.round(left) + 'px';
        tipEl.style.top = Math.round(top) + 'px';
        tipTarget = target;
    }
    function hide() {
        tipTarget = null;
        if (tipEl) tipEl.hidden = true;
    }
    document.addEventListener('mouseover', (e) => {
        const t = e.target.closest ? e.target.closest('[data-tip]') : null;
        if (!t) { hide(); return; }
        if (t !== tipTarget) show(t);
    });
    document.addEventListener('mouseout', (e) => {
        const t = e.target.closest ? e.target.closest('[data-tip]') : null;
        if (t && t === tipTarget && !t.contains(e.relatedTarget)) hide();
    });
    document.addEventListener('scroll', hide, true);
})();

/* ---------- 日期 / 文本域工具 ---------- */
function _pad2(n) { return String(n).padStart(2, '0'); }
function todayStr() {
    const d = new Date();
    return d.getFullYear() + '-' + _pad2(d.getMonth() + 1) + '-' + _pad2(d.getDate());
}
function nowLocal() {
    const d = new Date();
    return todayStr() + 'T' + _pad2(d.getHours()) + ':' + _pad2(d.getMinutes());
}
function toStored(v) { return (v || '').replace('T', ' '); }

/** textarea 随内容自动撑高；计入上下边框，避免末尾出现细小内部滚动。 */
function bindAutoGrow(ta) {
    const resize = () => {
        ta.style.height = 'auto';
        ta.style.height = (ta.scrollHeight + ta.offsetHeight - ta.clientHeight) + 'px';
    };
    ta.addEventListener('input', resize);
    requestAnimationFrame(resize);
    return resize;
}

/* ---------- 公共表单与可编辑表格行 ---------- */
const CraForm = {
    field(label, input, columns, hint) {
        return '<label class="ui-field' + (columns ? ' ui-field--' + columns : '') + '">' +
            '<span class="ui-field-label">' + esc(label) + '</span>' + input +
            (hint ? '<span class="ui-field-hint">' + esc(hint) + '</span>' : '') + '</label>';
    },
    radioField(label, name, options, current, columns) {
        return '<div class="ui-field' + (columns ? ' ui-field--' + columns : '') + '">' +
            '<span class="ui-field-label">' + esc(label) + '</span>' +
            this.radios(name, options, current) + '</div>';
    },
    text(key, value, placeholder) {
        return '<input class="input input-sm" data-k="' + esc(key) + '" maxlength="120" ' +
            'placeholder="' + esc(placeholder || '') + '" value="' + esc(value == null ? '' : value) + '">';
    },
    textarea(key, value, placeholder, rows) {
        return '<textarea class="input" data-k="' + esc(key) + '" rows="' + (rows || 2) + '" ' +
            'placeholder="' + esc(placeholder || '') + '">' + esc(value || '') + '</textarea>';
    },
    date(key, value) {
        return '<input type="date" class="input input-sm" data-k="' + esc(key) + '" value="' +
            esc(value || '') + '">';
    },
    time(key, value) {
        return '<input type="time" class="input input-sm" data-k="' + esc(key) + '" title="可选时间" value="' +
            esc(value || '') + '">';
    },
    select(key, options, current, emptyText) {
        return '<select class="input input-sm" data-k="' + esc(key) + '">' +
            (emptyText === false ? '' : '<option value="">' + esc(emptyText || '') + '</option>') +
            options.map((option) => {
                const value = option && typeof option === 'object' ? option.value : option;
                const label = option && typeof option === 'object' ? option.label : option;
                return '<option value="' + esc(value) + '"' +
                    (String(value) === String(current == null ? '' : current) ? ' selected' : '') + '>' +
                    esc(label) + '</option>';
            }).join('') + '</select>';
    },
    radios(name, options, current) {
        return '<div class="ui-radio-row">' + options.map((option) =>
            '<label><input type="radio" name="' + esc(name) + '" value="' + esc(option) + '"' +
            (option === current ? ' checked' : '') + '>' + esc(option) + '</label>'
        ).join('') + '</div>';
    },
    radioValue(body, name) {
        const input = body.querySelector('input[name="' + name + '"]:checked');
        return input ? input.value : '';
    },
    value(body, key) {
        const input = body.querySelector('[data-k="' + key + '"]');
        return input ? input.value.trim() : '';
    },
    autoGrow(body) {
        body.querySelectorAll('textarea').forEach(bindAutoGrow);
    },
};

const CraTable = {
    bindEditRow(row, onEdit, label) {
        row.tabIndex = 0;
        if (label) row.setAttribute('aria-label', label);
        row.addEventListener('click', (event) => {
            if (event.target.closest('a, button, input, select, textarea, [contenteditable]')) return;
            onEdit();
        });
        row.addEventListener('keydown', (event) => {
            if (event.target !== row || (event.key !== 'Enter' && event.key !== ' ')) return;
            event.preventDefault();
            onEdit();
        });
    },
};

/* ---------- 通用弹窗骨架 ----------
   openModal(title, buildBody, opts)：buildBody(bodyEl, ctx) 填充表单并返回提交函数；
   opts.backdropClose=true 时允许点遮罩关闭（查看/确认类），默认只由 ✕/取消/ESC 关闭；
   弹窗支持焦点循环、输入控件 Enter 提交，并在关闭后恢复触发点焦点。 */
let _activeModalMask = null;
let _modalReturnFocus = null;
let _modalSequence = 0;
let _modalOnClose = null;
function closeModal() {
    if (!_activeModalMask) return;
    const onClose = _modalOnClose;
    _modalOnClose = null;
    _activeModalMask.remove();
    _activeModalMask = null;
    document.removeEventListener('keydown', _onModalEsc);
    const returnFocus = _modalReturnFocus;
    _modalReturnFocus = null;
    if (returnFocus && returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
    if (onClose) onClose();
}
function _onModalEsc(event) {
    if (event.key === 'Escape' && _activeModalMask) closeModal();
}
function openModal(title, buildBody, opts) {
    const returnFocus = document.activeElement;
    closeModal();
    const mask = document.createElement('div');
    mask.className = 'ov-modal-mask';
    const modal = document.createElement('div');
    const titleId = 'ov-modal-title-' + (++_modalSequence);
    modal.className = 'ov-modal';
    modal.tabIndex = -1;
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', titleId);
    modal.innerHTML =
        '<div class="ov-modal-head">' +
        '  <span class="ov-modal-title" id="' + titleId + '">' + esc(title) + '</span>' +
        '  <button type="button" class="ov-modal-close" title="关闭" aria-label="关闭">✕</button>' +
        '</div>' +
        '<div class="ov-modal-body"></div>' +
        '<div class="ov-modal-foot">' +
        '  <button type="button" class="btn btn-ghost btn-sm ov-cancel">取消</button>' +
        '  <button type="button" class="btn btn-primary btn-sm ov-save">保存</button>' +
        '  <span class="form-msg ov-msg" role="status"></span>' +
        '</div>';
    const body = modal.querySelector('.ov-modal-body');
    const foot = modal.querySelector('.ov-modal-foot');
    const saveBtn = modal.querySelector('.ov-save');
    const cancelBtn = modal.querySelector('.ov-cancel');
    const closeBtn = modal.querySelector('.ov-modal-close');
    const msgEl = modal.querySelector('.ov-msg');
    const ctx = {
        saveBtn, cancelBtn, foot, msgEl,
        setMsg: (text, type) => setMsg(msgEl, text, type),
        disableSave: (disabled) => { saveBtn.disabled = !!disabled; },
        close: closeModal,
    };

    /* 先挂载再构建，业务表单中的 focus() 才能立即生效。 */
    mask.appendChild(modal);
    document.body.appendChild(mask);
    _activeModalMask = mask;
    _modalReturnFocus = returnFocus;
    _modalOnClose = opts && typeof opts.onClose === 'function' ? opts.onClose : null;
    document.addEventListener('keydown', _onModalEsc);

    let onSubmit;
    try {
        onSubmit = buildBody(body, ctx);
    } catch (error) {
        closeModal();
        throw error;
    }
    const submit = () => {
        if (mask.dataset.centerArchived === '1') return;
        if (!saveBtn.disabled && typeof onSubmit === 'function') onSubmit();
    };
    saveBtn.addEventListener('click', submit);
    cancelBtn.addEventListener('click', closeModal);
    closeBtn.addEventListener('click', closeModal);
    modal.addEventListener('keydown', (event) => {
        if (event.key === 'Tab') {
            const focusable = Array.from(modal.querySelectorAll(
                'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), ' +
                'select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
            )).filter((el) => el.getClientRects().length > 0);
            if (!focusable.length) { event.preventDefault(); return; }
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault(); last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault(); first.focus();
            }
            return;
        }
        if (event.key !== 'Enter' || event.isComposing) return;
        if (event.target.closest('textarea, select, button, input[type="radio"], input[type="checkbox"]')) return;
        event.preventDefault();
        submit();
    });
    if (opts && opts.backdropClose) {
        let downOnMask = false;
        mask.addEventListener('pointerdown', (event) => { downOnMask = event.target === mask; });
        mask.addEventListener('pointerup', (event) => {
            if (downOnMask && event.target === mask) closeModal();
            downOnMask = false;
        });
    }
    if (!modal.contains(document.activeElement)) {
        const firstInput = body.querySelector('input:not([disabled]), select:not([disabled]), textarea:not([disabled])');
        (firstInput || closeBtn).focus();
    }
    return ctx;
}

/* ---------- 删除确认：集中式危险确认弹窗 ----------
   confirmDelete({ title, message, confirmText }) → Promise<boolean>
   共用弹窗骨架，继承归档中心的只读保护；默认聚焦「取消」，
   ✕ / 取消 / ESC / 点遮罩都返回 false。 */
function confirmDelete(opts) {
    const o = opts || {};
    return new Promise((resolve) => {
        let settled = false;
        const finish = (ok) => {
            if (settled) return;
            settled = true;
            closeModal();
            resolve(ok);
        };
        const ctx = openModal(o.title || '确认删除？', (body) => {
            body.innerHTML = '<div class="ov-confirm-body">' +
                esc(o.message || '').replace(/\n/g, '<br>') + '</div>';
            return () => finish(true);
        }, {
            backdropClose: true,
            onClose: () => { if (!settled) { settled = true; resolve(false); } },
        });
        ctx.foot.closest('.ov-modal').classList.add('ov-confirm-modal');
        ctx.saveBtn.textContent = o.confirmText || '确认删除';
        ctx.saveBtn.classList.remove('btn-primary');
        ctx.saveBtn.classList.add('btn-danger');
        ctx.cancelBtn.focus();
    });
}

/* ---------- 删除影响确认：先取逐表条数，再交给统一危险确认弹窗 ----------
   lead 为主文案；子数据清单由 /api/deletion-impact 给出，预览失败时只显示主文案。 */
async function confirmDeleteWithImpact(opts) {
    const o = opts || {};
    let detail = '';
    try {
        const data = await api('POST', '/api/deletion-impact', {
            table: o.table, ids: o.ids, mode: o.mode || 'soft',
        });
        if (data.blockers && data.blockers.length) {
            const parts = data.blockers.map((it) => it.label + ' ' + it.count + ' 条').join('、');
            alert('仍有' + parts + '，请先处理后再删除。');
            return false;
        }
        detail = (data.lines || []).map((it) => it.label + ' ' + it.count).join('、');
    } catch (err) {
        detail = '';
    }
    const prefix = o.mode === 'purge' ? '将一并永久删除：' : '将同时移入回收站：';
    const message = (o.lead || '') + (detail ? '\n' + prefix + detail : '');
    return confirmDelete({
        title: o.title,
        message: message,
        confirmText: o.confirmText,
    });
}

/* ---------- 新增 / 编辑中心（概览右栏 ＋ 与中心页共用同一套表单）---------- */
function centerPadNo(v) {
    const s = String(v == null ? '' : v).trim();
    if (!/^\d+$/.test(s)) return s;
    return String(parseInt(s, 10)).padStart(2, '0');
}
function openCenterForm(projectId, center, onSaved) {
    const editing = !!center;
    const current = center || {};
    openModal(editing ? '编辑中心' : '新增中心', (body, ctx) => {
        body.closest('.ov-modal').classList.add('ui-record-modal');
        body.innerHTML = '<div class="ui-form ui-form--2">' +
            CraForm.field('中心号 *', CraForm.text('center_no', current.center_no, '如 1')) +
            CraForm.field('中心名称 *', CraForm.text('center_name', current.center_name, '中心 / 机构名称')) +
            CraForm.field('PI名称', CraForm.text('pi_name', current.pi_name, '可留空')) +
            CraForm.field('计划入组', CraForm.text('planned', current.planned, '可留空')) +
            CraForm.field('启动时间', CraForm.date('start_date', current.start_date)) +
            CraForm.field('结束时间', CraForm.date('end_date', current.end_date)) +
            '</div>';
        const noInput = body.querySelector('[data-k="center_no"]');
        const nameInput = body.querySelector('[data-k="center_name"]');
        noInput.inputMode = 'numeric';
        body.querySelector('[data-k="planned"]').inputMode = 'numeric';

        /* 失焦即预览归一化结果（继续输入不受影响，保存时后端再统一校验） */
        noInput.addEventListener('blur', () => {
            if (/^\d+$/.test(noInput.value.trim())) noInput.value = centerPadNo(noInput.value);
        });
        noInput.focus();

        return async () => {
            const payload = {
                center_no: CraForm.value(body, 'center_no'),
                center_name: CraForm.value(body, 'center_name'),
                pi_name: CraForm.value(body, 'pi_name'),
                planned: CraForm.value(body, 'planned'),
                start_date: CraForm.value(body, 'start_date'),
                end_date: CraForm.value(body, 'end_date'),
            };
            if (!payload.center_no) { ctx.setMsg('请填写中心号', 'error'); noInput.focus(); return; }
            if (!payload.center_name) { ctx.setMsg('请填写中心名称', 'error'); nameInput.focus(); return; }
            ctx.disableSave(true);
            try {
                const res = editing
                    ? await api('PUT', '/api/centers/' + center.id, payload)
                    : await api('POST', '/api/projects/' + projectId + '/centers', payload);
                ctx.close();
                if (onSaved) onSaved(res.center);
            } catch (err) {
                ctx.setMsg(err.message, 'error');
                ctx.disableSave(false);
            }
        };
    });
}

/* ---------- 中心号/名称统一重渲染 ----------
   中心保存成功后 api() 广播 entity:changed(center)，本处按标记更新：
   data-center-id + data-center-fmt 的标签（面包屑、返回链接），
   .nw-center-row 的左栏中心行（文本与 data-* 一并刷新）。 */
const CENTER_LABEL_FMT = {
    no: (c) => c.center_no || '',
    'no-center': (c) => (c.center_no || '') + '中心',
    'no-center-name': (c) => (c.center_no || '') + '中心' + (c.center_name ? ' · ' + c.center_name : ''),
    name: (c) => c.center_name || '',
};
function applyCenterLabels(center) {
    if (!center || center.id == null) return;
    document.querySelectorAll('[data-center-id="' + center.id + '"]').forEach((el) => {
        const fmt = CENTER_LABEL_FMT[el.getAttribute('data-center-fmt')];
        if (fmt) el.textContent = fmt(center);
        if (!el.classList.contains('nw-center-row')) return;
        el.setAttribute('data-no', center.center_no || '');
        el.setAttribute('data-cname', center.center_name || '');
        el.setAttribute('data-pi', center.pi_name || '');
        el.setAttribute('data-planned', center.planned == null ? '' : center.planned);
        el.setAttribute('data-start', center.start_date || '');
        el.setAttribute('data-end', center.end_date || '');
        const noEl = el.querySelector('.nw-center-no');
        if (noEl) noEl.textContent = center.center_no || '';
        const nameEl = el.querySelector('.nw-center-name');
        if (nameEl) nameEl.textContent = center.center_name || '（未命名）';
        const metaEl = el.querySelector('.nw-center-meta');
        if (metaEl && el.getAttribute('data-archived') !== '1') {
            metaEl.textContent = '计划 ' + (center.planned || 0) + ' 例 · 已入组 ' +
                (el.getAttribute('data-enrolled') || 0) + ' 例 · 启动 ' + (center.start_date || '—');
        }
    });
}
document.addEventListener('entity:changed', (e) => {
    const detail = e.detail || {};
    if ((detail.domains || []).indexOf('center') < 0) return;
    const center = detail.data && detail.data.center;
    if (center) applyCenterLabels(center);
});

/**
 * 型号自然排序（与 Excel 排序体验一致）：
 * 字符串拆成数字段/非数字段交替比较——数字段按数值大小（A2 < A10），
 * 非数字段按中文拼音/字母序且不区分大小写（orc 与 ORC 同族）；
 * emptyText 指定的占位文本（如「（未填写型号）」）永远排最后。
 */
function naturalCompare(a, b, emptyText) {
    const EMPTY = emptyText || '';
    if (EMPTY) {
        if (a === EMPTY && b === EMPTY) return 0;
        if (a === EMPTY) return 1;
        if (b === EMPTY) return -1;
    }
    const pa = String(a).toLowerCase().match(/\d+|\D+/g) || [];
    const pb = String(b).toLowerCase().match(/\d+|\D+/g) || [];
    const n = Math.min(pa.length, pb.length);
    for (let i = 0; i < n; i++) {
        const x = pa[i], y = pb[i];
        const xn = /^\d/.test(x), yn = /^\d/.test(y);
        if (xn && yn) {
            const d = Number(x) - Number(y);
            if (d !== 0) return d < 0 ? -1 : 1;
        } else if (!xn && !yn) {
            const d = x.localeCompare(y, 'zh');
            if (d !== 0) return d;
        } else {
            return xn ? -1 : 1;   // 数字段排在文字段前
        }
    }
    return pa.length - pb.length;
}

/** HTML 转义，防止项目名等输入破坏渲染 */
function esc(str) {
    return String(str == null ? '' : str)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * 两次点击确认机制：第一次点击进入“待确认”状态（换文案 + 红色高亮），
 * 3 秒内再次点击才真正执行；超时、点外部、按 ESC 自动复位。
 * 同一时刻全局只保留一个待确认按钮。
 */
let _armedBtn = null;
let _armedReset = null;
function resetArmedButton() {
    const reset = _armedReset;
    _armedReset = null;
    _armedBtn = null;
    if (reset) reset();
}
document.addEventListener('click', (e) => {
    if (_armedBtn && !_armedBtn.contains(e.target)) resetArmedButton();
}, true);
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && _armedBtn) resetArmedButton();
});
function armButton(btn, onConfirm, armedText) {
    const originalText = btn.textContent;
    let timer = null;

    const reset = () => {
        if (timer) { clearTimeout(timer); timer = null; }
        btn.classList.remove('armed');
        btn.textContent = originalText;
        btn.dataset.armed = '';
        if (_armedBtn === btn) { _armedBtn = null; _armedReset = null; }
    };

    btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (btn.dataset.armed === '1') {
            reset();
            onConfirm();
            return;
        }
        if (_armedBtn) resetArmedButton();
        btn.dataset.armed = '1';
        btn.classList.add('armed');
        btn.textContent = armedText || '确认删除';
        _armedBtn = btn;
        _armedReset = reset;
        timer = setTimeout(reset, 3000);
    });
    return reset;
}

/* 弹窗左下角的「取消完成」：两次点击确认，成功后关闭弹窗，失败在弹窗内提示 */
function addModalUndo(ctx, opts) {
    const o = opts || {};
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-ghost btn-sm ov-undo';
    btn.textContent = o.label || '取消完成';
    if (o.title) btn.title = o.title;
    ctx.foot.insertBefore(btn, ctx.foot.firstChild);
    armButton(btn, async () => {
        try {
            await o.onUndo();
            ctx.close();
        } catch (err) { ctx.setMsg(err.message, 'error'); }
    }, '确认撤销');
}

/* ---------- 归档中心历史页：统一只读 ----------
   模板只负责标记 data-center-archived；动态行与弹窗由这里持续处理。
   查询、筛选、详情、导出、文件打开不在写入口清单中，保持原有交互。 */
(function () {
    const WRITE_SELECTOR = [
        '#co-settings', '#ar-add', '#ar-quick-add', '#ar-clear',
        '#sf-add',
        '#mn-log-add', '#exp-add', '.trk-add-card', '.cd-add',
        '#sd-edit', '#sd-del', '#sd-stop', '#sd-unsch-add',
        '#sh-add', '#ae-add', '#ssae-add', '#pd-add', '#med-add',
        '.cd-cell--actions button', '.cd-cell--actions span.btn',
        '.sae-star-btn',
        '.ssae-follow-add', '.ssae-ae-link-btn', '.ae-sae-link',
        '[data-act="edit"]', '[data-act="del"]', '[data-act="update"]',
        '[data-act="sae-link"]', '[data-act="ae-link"]', '[data-act="undo"]',
        '.trk-op-col span.cm-act-btn',
        '.dv-tab-x', '.dv-tab-add', '.dv-clear-btn',
        '.dv-detail-page .bar-actions .btn-primary', '.cd-row--form .btn-primary',
        '#dv-pk-retsel', '#dv-pk-all', '.dv-pk-ck', '[data-dvpkret]', '[data-dvpkrevoke]',
        '.dr-tab-x', '#dr-tab-add', '#dr-drug-edit', '#dr-add-lot',
        '#dr-pk-add', '#dr-pk-retsel', '#dr-pk-all', '.dr-pk-ck', '.dr-clear-btn',
        '[data-confirm]', '[data-lot-edit]', '[data-lot-del]', '[data-out]',
        '[data-mov-edit]', '[data-mov-del]', '[data-ret]', '[data-ret1]',
        '[data-retdel]', '[data-oedit]', '[data-pkedit]', '[data-pkdel]',
        '[data-pkret]', '[data-pkrdel]', '[data-pick]', '.link-pick-extra',
        '.tc-act', '.se-save', '.se-cancel', '.ov-save',
    ].join(',');
    const INPUT_SELECTOR = 'input, select, textarea, [contenteditable]';
    const ARCHIVED_FORM_INPUT_SELECTOR = ['.sd-page', '.sae-edit-page', '.cd-row--form', '.ov-modal-mask']
        .map((parent) => INPUT_SELECTOR.split(',')
            .map((selector) => parent + ' ' + selector.trim()).join(', '))
        .join(', ');

    function hideWrite(el) {
        el.classList.add('center-archive-write');
        if ('disabled' in el) el.disabled = true;
        el.setAttribute('aria-hidden', 'true');
    }

    function disableInput(el) {
        if (el.matches('[contenteditable]')) el.setAttribute('contenteditable', 'false');
        else el.disabled = true;
    }

    function prepareModal(mask) {
        if (!document.querySelector('[data-center-archived="1"]')) return;
        mask.dataset.centerArchived = '1';
        const head = mask.querySelector('.ov-modal-head');
        if (head && !head.querySelector('.center-archived-badge')) {
            const badge = document.createElement('span');
            badge.className = 'center-archived-badge center-archive-modal-badge';
            badge.textContent = '已归档 · 只读';
            const close = head.querySelector('.ov-modal-close');
            head.insertBefore(badge, close || null);
        }
    }

    function apply(scope) {
        if (scope.matches && scope.matches(WRITE_SELECTOR)) hideWrite(scope);
        scope.querySelectorAll(WRITE_SELECTOR).forEach(hideWrite);
        scope.querySelectorAll(ARCHIVED_FORM_INPUT_SELECTOR).forEach(disableInput);
        scope.querySelectorAll('.se-save').forEach((btn) => {
            const row = btn.closest('tr');
            if (row) row.querySelectorAll(INPUT_SELECTOR).forEach(disableInput);
        });
        scope.querySelectorAll('.trk-rem-val, .todo-check').forEach((el) => {
            el.classList.add('center-archive-block');
        });
        scope.querySelectorAll('.empty-sub').forEach((el) => {
            if (/新增|添加|录入/.test(el.textContent)) el.textContent = '归档中心仅保留历史记录';
        });
    }

    function scan(node) {
        if (node.nodeType !== 1 && node !== document) return;
        if (node.matches && node.matches('.ov-modal-mask')) prepareModal(node);
        if (node.querySelectorAll) node.querySelectorAll('.ov-modal-mask').forEach(prepareModal);
        const scopes = [];
        if (node === document) {
            node.querySelectorAll('[data-center-archived="1"]').forEach((el) => scopes.push(el));
        } else {
            const own = node.closest('[data-center-archived="1"]');
            if (own) scopes.push(own);
            if (node.querySelectorAll) {
                node.querySelectorAll('[data-center-archived="1"]').forEach((el) => scopes.push(el));
            }
        }
        Array.from(new Set(scopes)).forEach(apply);
    }

    document.addEventListener('click', (event) => {
        const scope = event.target.closest && event.target.closest('[data-center-archived="1"]');
        if (!scope) return;
        if (event.target.closest('.center-archive-write, .center-archive-block')) {
            event.preventDefault();
            event.stopImmediatePropagation();
        }
    }, true);
    document.addEventListener('dblclick', (event) => {
        const scope = event.target.closest && event.target.closest('[data-center-archived="1"]');
        if (scope && event.target.closest('.dr-tab[data-did], .dv-tab[data-sid]')) {
            event.preventDefault();
            event.stopImmediatePropagation();
        }
    }, true);

    scan(document);
    new MutationObserver((records) => records.forEach((record) => {
        record.addedNodes.forEach(scan);
    })).observe(document.body, { childList: true, subtree: true });
})();
