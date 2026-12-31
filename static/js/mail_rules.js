/* 项目配置 · 提醒设置页签（所有项目页加载）：
   - 读取/保存本项目提醒阈值与各规则开关（各项目独立配置）
   - 「手动发送」与每日自动扫描走同一套引擎（触发条件 / 发送记录 / 库存附页）
   - 上次扫描结果（仅汇总行）持久化于 notify_scan_log，刷新页面后仍展示 */
(function () {
    const drawer = document.getElementById('mail-drawer');
    if (!drawer) return;
    const PROJECT_ID = Number(drawer.dataset.project);
    const msgEl = document.getElementById('nr-msg');
    const scanBox = document.getElementById('nr-scan-result');
    const saveBtn = document.getElementById('nr-save-btn');
    const scanBtn = document.getElementById('nr-scan-btn');

    /* 每条规则是否追踪扫描：checkbox id 映射（rule_key → 页面元素） */
    const ENABLED = {
        visit: 'nr-on-visit',
        ethics: 'nr-on-ethics',
        ae: 'nr-on-ae',
        custom: 'nr-on-custom',
        gcp: 'nr-on-gcp',
        equipment: 'nr-on-equipment',
        device: 'nr-on-device',
        manual: 'nr-on-manual',
        monitoring: 'nr-on-monitoring',
        monitor_todo: 'nr-on-monitor_todo',
        payment: 'nr-on-payment',
        inventory: 'nr-on-inventory',
    };

    const FIELDS = {
        ethics_lead: 'nr-ethics-lead',
        gcp_lead: 'nr-gcp-lead',
        equipment_lead: 'nr-equipment-lead',
        custom_lead: 'nr-custom-lead',
    };
    const SCAN_TIME_ID = 'nr-scan-time';
    const DEFAULTS = {
        ethics_lead: 60, gcp_lead: 60, equipment_lead: 60, custom_lead: 60,
    };

    function el(key) { return document.getElementById(FIELDS[key]); }

    /* ---------- 上次扫描结果渲染（仅汇总行，不展开明细） ---------- */
    function renderScan(proj, scanAt, source) {
        if (!proj) { scanBox.hidden = true; return; }
        const failed = proj.hits > 0 && !proj.mail_sent && !proj.no_recipients;
        const parts = ['发现 ' + proj.hits + ' 条'];
        parts.push(proj.mail_sent ? '发送 1 封' : '发送 0 封');
        if (failed) parts.push('发送失败');
        let html =
            '<div class="nr-scan-head">' +
            '  <span class="nr-scan-time">' + esc(scanAt || '') + ' 扫描</span>' +
            '  <span class="nr-scan-tag">' + (source === 'auto' ? '自动' : '手动') + '</span>' +
            '</div>' +
            '<div class="nr-scan-stats">' + parts.join(' · ') + '</div>';
        if (proj.mail_msg) {
            html += '<div class="nr-scan-msg">' + esc(proj.mail_msg) + '</div>';
        }
        scanBox.innerHTML = html;
        scanBox.hidden = false;
    }

    /* ---------- 加载配置 ---------- */
    async function load() {
        try {
            const data = await api('GET', '/api/projects/' + PROJECT_ID + '/notify-settings');
            const s = data.settings || {};
            Object.keys(FIELDS).forEach((k) => {
                const input = el(k);
                input.value = (s[k] === undefined || s[k] === null) ? DEFAULTS[k] : s[k];
            });
            Object.keys(ENABLED).forEach((k) => {
                document.getElementById(ENABLED[k]).checked = s[k + '_on'] !== 0;
            });
            document.getElementById(SCAN_TIME_ID).value = s.scan_time || '10:00';
            if (data.last_scan) {
                renderScan(data.last_scan.project, data.last_scan.scan_at, data.last_scan.source);
            }
        } catch (err) {
            setMsg(msgEl, err.message, 'error');
        }
    }

    /* ---------- 保存规则 ---------- */
    async function save() {
        saveBtn.disabled = true;
        try {
            const payload = {};
            Object.keys(FIELDS).forEach((k) => {
                const v = parseInt(el(k).value, 10);
                if (isNaN(v) || v < 0 || v > 365) throw new Error('提醒天数需为 0–365 的整数');
                payload[k] = v;
            });
            Object.keys(ENABLED).forEach((k) => {
                payload[k + '_on'] = document.getElementById(ENABLED[k]).checked ? 1 : 0;
            });
            const t = document.getElementById(SCAN_TIME_ID).value.trim();
            if (t && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw new Error('扫描时间格式需为 HH:MM');
            payload.scan_time = t || '10:00';
            await api('PUT', '/api/projects/' + PROJECT_ID + '/notify-settings', payload);
            setMsg(msgEl, '规则已保存', 'success');
        } catch (err) {
            setMsg(msgEl, err.message, 'error');
        } finally {
            saveBtn.disabled = false;
        }
    }

    /* ---------- 手动发送（与每日自动扫描同一引擎） ---------- */
    async function scan() {
        scanBtn.disabled = true;
        scanBtn.textContent = '发送中…';
        setMsg(msgEl, '', '');
        try {
            const data = await api('POST', '/api/projects/' + PROJECT_ID + '/notify-scan');
            const proj = data.project;
            renderScan(proj, data.result.scan_at, data.result.source);
            if (proj.mail_sent) setMsg(msgEl, '已发送提醒邮件', 'success');
            else if (proj.no_recipients) setMsg(msgEl, proj.mail_msg || '命中但首页「设置」中未配置收件邮箱', 'error');
            else if (proj.hits) setMsg(msgEl, proj.mail_msg || '邮件发送失败', 'error');
        } catch (err) {
            setMsg(msgEl, err.message, 'error');
        } finally {
            scanBtn.disabled = false;
            scanBtn.textContent = '手动发送';
        }
    }

    saveBtn.addEventListener('click', save);
    scanBtn.addEventListener('click', scan);
    load();
})();
