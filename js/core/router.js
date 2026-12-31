/* 页面路由：按地址栏路径渲染与桌面版一致的页面模板，再按原模板顺序加载页面脚本。
   每次导航为整页加载（与桌面版多页结构一致），数据库保存在浏览器 IndexedDB 中。 */
(function () {
    const DB = window.CRA_DB;
    const D = window.CRA_DOMAIN;
    const U = window.CRA_UTIL;

    const PROJECT_SECTIONS = [['centers', '中心列表'], ['subjects', '受试者档案'], ['emails', '邮件发送记录'], ['recycle', '回收站']];
    const SECTION_KEYS = { centers: '中心列表', subjects: '受试者档案', emails: '邮件发送记录', recycle: '回收站' };

    function toast(msg, ms) {
        const el = document.getElementById('web-toast');
        if (!el) return;
        el.textContent = msg;
        el.hidden = false;
        clearTimeout(el._t);
        el._t = setTimeout(() => { el.hidden = true; }, ms || 3200);
    }
    window.CRA_TOAST = toast;

    function buildEnv() {
        const env = nunjucks.configure('/templates', { autoescape: true, throwOnUndefined: false, noCache: true });
        env.addGlobal('icon', function (key, cls) {
            const paths = (window.CRA_ICONS || {})[key] || (window.CRA_ICONS || {})['info'] || '';
            return new nunjucks.runtime.SafeString('<svg' + (cls ? ' class="' + cls + '"' : '') +
                ' viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>');
        });
        env.addGlobal('url_for', function (endpoint, opts) {
            if (endpoint === 'static') return '/static/' + ((opts && opts.filename) || '');
            return '/';
        });
        env.addGlobal('config', { APP_VERSION: '1.0.0-web', APP_DEVELOPER: 'CRA 夏夏' });
        env.addFilter('slice10', (v) => String(v == null ? '' : v).slice(0, 10));
        env.addGlobal('help_sections', window.CRA_HELP_SECTIONS || []);
        return env;
    }

    function renderTemplate(env, name, ctx) {
        return new Promise((resolve, reject) => {
            env.render(name, ctx, (err, out) => err ? reject(err) : resolve(out));
        });
    }

    function loadScripts(urls) {
        let p = Promise.resolve();
        for (const url of urls) {
            p = p.then(() => new Promise((resolve) => {
                const s = document.createElement('script');
                s.src = url;
                s.onload = () => resolve();
                s.onerror = () => { console.warn('脚本加载失败：', url); resolve(); };
                document.body.appendChild(s);
            }));
        }
        return p;
    }

    function projectCtx(pid) {
        const prow = D.getProject(pid);
        const active = DB.q("SELECT * FROM centers WHERE project_id=? AND deleted_at IS NULL AND archived_at='' ORDER BY CAST(center_no AS INTEGER) ASC, id ASC", [pid]).map(D.rowToCenter);
        const archived = DB.q("SELECT * FROM centers WHERE project_id=? AND deleted_at IS NULL AND archived_at<>'' ORDER BY archived_at DESC, CAST(center_no AS INTEGER) ASC, id ASC", [pid]).map(D.rowToCenter);
        active.concat(archived).forEach((c) => { c.enrolled = D.enrolledCount(c.id); });
        return { project: D.rowToProject(prow), centers: { active, archived } };
    }

    function centerCtx(pid, cid) {
        const c = D.rowToCenter(D.getCenter(cid, pid));
        c.actual_enrolled = D.enrolledCount(cid);
        c.sae_count = D.saeEventsCount ? D.saeEventsCount(cid) : (DB.scalar('SELECT SUM(CASE WHEN parent_id IS NULL THEN 1 ELSE 0 END) FROM sae_records WHERE center_id=? AND deleted_at IS NULL', [cid]) || 0);
        const freq = DB.q1('SELECT freq_months, freq_cases FROM monitoring_center_freq WHERE project_id=? AND center_id=?', [pid, cid]);
        c.freq_months = freq ? freq.freq_months : 2;
        c.freq_cases = freq ? freq.freq_cases : 2;
        return c;
    }

    // common.js / expense_form.js 已由 index.html 预加载，页面脚本只追加各页专属脚本
    const BASE_SCRIPTS = [];

    // 页面脚本清单与原模板 scripts 块保持一致；不适用于网页版的模块脚本不加载
    function homeScripts() {
        return [
            '/static/js/monitoring_todo_form.js', '/static/js/overview_cards.js',
            '/static/js/manual_todo_form.js', '/static/js/home.js', '/static/js/home_views.js',
            '/static/js/toolbox.js', '/static/js/help.js',
            '/static/js/todo_notify.js', '/static/js/home_backup.js',
        ];
    }
    function projectScripts(opts) {
        const list = ['/static/js/subject_quickopen.js', '/static/js/project_materials.js', '/static/js/project_shell.js', '/static/js/project.js', '/static/js/mail_rules.js', '/static/js/project_notes_ui.js'];
        if (opts.subjectId) {
            list.push('/static/js/subject_detail.js', '/static/js/subject_link.js',
                '/static/js/subject_history.js', '/static/js/subject_pd.js',
                '/static/js/subject_meds.js', '/static/js/subject_ae.js',
                '/static/js/sae_form.js', '/static/js/subject_sae.js',
                '/static/js/subject_summary.js', '/static/js/subject_archive_pdf.js');
        } else if (opts.active === 'subjects') {
            list.push('/static/js/sae_form.js', '/static/js/quick_forms.js', '/static/js/subject_archive.js', '/static/js/screen_fail.js');
        }
        if (!opts.monitoringLog) {
            if (opts.subjectId) {
                // 受试者详情页：无需中心列表/回收站/规则等页签脚本
            } else if (opts.active === 'subjects') {
                list.push('/static/js/tracking_shared.js', '/static/js/tracking_page.js',
                    '/static/js/visit_rules.js', '/static/js/ae_sae_config.js',
                    '/static/js/recycle_project.js', '/static/js/centers.js', '/static/js/project_sheets.js');
            } else {
                list.push('/static/js/ae_sae_config.js', '/static/js/recycle_project.js', '/static/js/project_sheets.js');
            }
        }
        return list;
    }
    function centerScripts(opts) {
        const list = ['/static/js/subject_quickopen.js', '/static/js/project_materials.js', '/static/js/project_notes_ui.js'];
        if (opts.subjectsPage) {
            list.push('/static/js/subject_archive.js', '/static/js/screen_fail.js');
        } else if (opts.screenFailPage) {
            list.push('/static/js/screen_fail.js');
        } else if (opts.infoPage) {
            list.push('/static/js/center_detail.js');
        } else if (opts.devicesPage) {
            list.push('/static/js/device_detail.js');
        } else if (opts.drugsPage) {
            list.push('/static/js/drug_detail.js');
        } else if (opts.expensesPage) {
            list.push('/static/js/expense_center.js');
        } else if (opts.monitoringPage) {
            list.push('/static/js/monitoring_center.js');
        } else {
            list.push('/static/js/monitoring_todo_form.js', '/static/js/overview_cards.js', '/static/js/manual_todo_form.js',
                '/static/js/sae_form.js', '/static/js/quick_forms.js', '/static/js/center_overview.js',
                '/static/js/expense_plan.js',
                '/static/js/subject_archive.js', '/static/js/screen_fail.js', '/static/js/tracking_shared.js',
                '/static/js/tracking_page.js', '/static/js/recycle_project.js', '/static/js/project_sheets.js');
        }
        return list;
    }

    function routeInfo() {
        const path = location.pathname.replace(/\/+$/, '') || '/';
        let m;
        if (path === '/' || path === '/index.html') return { page: 'home' };
        if ((m = /^\/project\/(\d+)$/.exec(path))) return { page: 'redirect', url: '/project/' + m[1] + '/subjects' };
        if ((m = /^\/project\/(\d+)\/centers\/(\d+)\/subjects\/(\d+)$/.exec(path))) {
            return { page: 'projectSubject', pid: Number(m[1]), cid: Number(m[2]), sid: Number(m[3]) };
        }
        if ((m = /^\/project\/(\d+)\/subjects\/(\d+)$/.exec(path))) {
            return { page: 'projectSubject', pid: Number(m[1]), sid: Number(m[2]) };
        }
        if ((m = /^\/project\/(\d+)\/centers\/(\d+)(?:\/([a-z-]+))?$/.exec(path))) {
            return { page: 'center', pid: Number(m[1]), cid: Number(m[2]), sub: m[3] || '' };
        }
        if ((m = /^\/project\/(\d+)\/expenses\/(\d+)$/.exec(path))) {
            return { page: 'redirect', url: '/project/' + m[1] + '/centers/' + m[2] + '/expenses' };
        }
        if ((m = /^\/project\/(\d+)\/expenses$/.exec(path))) {
            return { page: 'redirect', url: '/project/' + m[1] + '/centers' };
        }
        if ((m = /^\/project\/(\d+)\/data\/followup$/.exec(path))) {
            return { page: 'followupData', pid: Number(m[1]) };
        }
        if ((m = /^\/project\/(\d+)\/data\/sae$/.exec(path))) {
            return { page: 'saeData', pid: Number(m[1]) };
        }
        if ((m = /^\/project\/(\d+)\/([a-z-]+)$/.exec(path))) {
            return { page: 'project', pid: Number(m[1]), section: m[2] };
        }
        if ((m = /^\/project\/(\d+)\/monitoring\/log\/(\d+)$/.exec(path))) {
            return { page: 'monitoringLog', pid: Number(m[1]), lid: Number(m[2]) };
        }
        return { page: 'notFound' };
    }

    async function boot() {
        const mask = document.getElementById('web-boot-mask');
        try {
            await DB.init();
            // 首次打开自动写入示例项目数据，便于直接查看各模块实际效果
            if (window.CRA_DEMO && !window.CRA_DEMO.isSeeded()) {
                if (mask) mask.textContent = '正在准备示例数据…';
                try {
                    const seeded = await window.CRA_DEMO.ensure();
                    if (seeded && seeded.created) console.info('已载入示例项目数据', seeded.projects);
                } catch (e) { console.warn('示例数据载入失败：', e); }
            }
            const env = buildEnv();
            const appEl = document.getElementById('app');
            let info = routeInfo();

            // 旧入口重定向
            if (info.page === 'redirect') {
                history.replaceState(null, '', info.url + location.search + location.hash);
                info = routeInfo();
            }
            if (info.page === 'project' && (info.section === 'emails' || info.section === 'recycle' || info.section === 'centers')) {
                let target = '/project/' + info.pid + '/subjects';
                const params = new URLSearchParams(location.search);
                if (info.section === 'emails') params.set('settings', 'mail-log');
                else params.set('sheet', info.section);
                history.replaceState(null, '', target + '?' + params.toString() + location.hash);
                info = routeInfo();
            }
            if (info.page === 'center' && (info.sub === 'tracking' || info.sub === 'files')) {
                const u = '/project/' + info.pid + '/centers/' + info.cid;
                history.replaceState(null, '', u + location.hash);
                info = routeInfo();
            }

            let html = '';
            let scripts = [];
            const todayIso = U.todayISO();

            if (info.page === 'home') {
                const now = new Date();
                html = await renderTemplate(env, 'home.html', {
                    month_start_iso: U.fmtDate(new Date(now.getFullYear(), now.getMonth(), 1)),
                    today_iso: todayIso,
                    help_sections: window.CRA_HELP_SECTIONS || [],
                });
                scripts = homeScripts();
            } else if (info.page === 'project' || info.page === 'projectSubject') {
                const pid = info.pid;
                const pc = projectCtx(pid);
                const active = info.page === 'projectSubject' ? 'subjects' : info.section;
                if (info.page === 'project' && !SECTION_KEYS[active]) throw new Error('页面不存在');
                const ctx = {
                    project: pc.project, sections: PROJECT_SECTIONS, centers: pc.centers,
                    active, active_title: SECTION_KEYS[active] || '', center: null,
                    page_title: SECTION_KEYS[active] || '',
                    subject_id: info.page === 'projectSubject' ? info.sid : null,
                    subject_center: null,
                    monitoring_log: null,
                };
                if (info.page === 'projectSubject') {
                    const srow = D.getSubject(info.sid, pid);
                    ctx.subject_center = D.rowToCenter(D.getCenter(info.cid != null ? info.cid : srow.center_id, pid));
                }
                html = await renderTemplate(env, 'project.html', ctx);
                scripts = projectScripts({ subjectId: ctx.subject_id, active, monitoringLog: null });
            } else if (info.page === 'center') {
                const pid = info.pid;
                const pc = projectCtx(pid);
                const c = centerCtx(pid, info.cid);
                const flagMap = {
                    subjects: 'subjects_page', 'screen-fail': 'screen_fail_page', info: 'info_page',
                };
                const ctx = { project: pc.project, centers: pc.centers, center: c, page_title: '中心概览', active: 'centers',
                    sections: PROJECT_SECTIONS, subject_id: null, monitoring_log: null };
                if (info.sub === 'info') ctx.info_page = true;
                else if (info.sub === 'subjects') ctx.subjects_page = true;
                else if (info.sub === 'screen-fail') ctx.screen_fail_page = true;
                else if (info.sub === 'devices') ctx.devices_page = true;
                else if (info.sub === 'drugs') ctx.drugs_page = true;
                else if (info.sub === 'expenses') ctx.expenses_page = true;
                else if (info.sub === 'monitoring') {
                    ctx.monitoring_page = true;
                    ctx.page_title = '监查记录';
                }
                html = await renderTemplate(env, 'center.html', ctx);
                scripts = centerScripts({
                    subjectsPage: info.sub === 'subjects', screenFailPage: info.sub === 'screen-fail',
                    infoPage: info.sub === 'info', devicesPage: info.sub === 'devices', drugsPage: info.sub === 'drugs',
                    expensesPage: info.sub === 'expenses', monitoringPage: info.sub === 'monitoring',
                });
            } else if (info.page === 'followupData' || info.page === 'saeData') {
                const pid = info.pid;
                const pc = projectCtx(pid);
                let navCenter = null;
                const cid = Number(new URLSearchParams(location.search).get('center')) || 0;
                if (cid) {
                    const crow = DB.q1('SELECT id, center_no, center_name FROM centers WHERE id=? AND project_id=? AND deleted_at IS NULL', [cid, pid]);
                    if (crow) navCenter = crow;
                }
                const tpl = info.page === 'followupData' ? 'followup_table.html' : 'sae_table.html';
                html = await renderTemplate(env, tpl, { project: pc.project, nav_center: navCenter });
                scripts = ['/static/js/data_table.js'];
            } else if (info.page === 'monitoringLog') {
                const log = DB.q1('SELECT * FROM monitoring_logs WHERE id=? AND project_id=? AND deleted_at IS NULL', [info.lid, info.pid]);
                if (!log) {
                    history.replaceState(null, '', '/project/' + info.pid + '/subjects');
                    return boot();
                }
                const pc = projectCtx(info.pid);
                const center = DB.q1('SELECT * FROM centers WHERE id=? AND project_id=?', [log.center_id, info.pid]);
                if (!center) {
                    history.replaceState(null, '', '/project/' + info.pid + '/subjects');
                    return boot();
                }
                const siblings = DB.q('SELECT id FROM monitoring_logs WHERE project_id=? AND center_id=? AND deleted_at IS NULL ' +
                    'ORDER BY monitor_date ASC, id ASC', [info.pid, log.center_id]);
                const index = Math.max(1, siblings.findIndex((x) => x.id === log.id) + 1);
                html = await renderTemplate(env, 'monitoring_log.html', {
                    project: pc.project, center: center, log: log, index: index,
                });
                scripts = ['/static/js/subject_quickopen.js', '/static/js/project_materials.js',
                    '/static/js/monitoring_prompt.js', '/static/js/monitoring_log.js'];
            } else {
                history.replaceState(null, '', '/');
                return boot();
            }

            appEl.innerHTML = html;
            document.body.classList.remove('web-booting');
            if (mask) mask.hidden = true;
            if (window.CRA_WEB_AFTER_RENDER) window.CRA_WEB_AFTER_RENDER(info);
            await loadScripts(BASE_SCRIPTS.concat(scripts));
            if (window.CRA_WEB_AFTER_SCRIPTS) window.CRA_WEB_AFTER_SCRIPTS(info);
        } catch (e) {
            console.error('页面初始化失败：', e);
            if (mask) {
                mask.hidden = false;
                mask.innerHTML = '<div style="max-width:520px;text-align:center;line-height:1.7">页面加载失败：' +
                    String((e && e.message) || e).replace(/</g, '&lt;') +
                    '<br><button onclick="location.href=\'/\'" style="margin-top:12px;padding:6px 14px;cursor:pointer">返回首页</button></div>';
            }
        }
    }

    window.CRA_ROUTER = { boot, toast };

    if (window.CRA_DB) {
        // 等所有核心脚本解析完成后启动
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
        else setTimeout(boot, 0);
    }
})();
