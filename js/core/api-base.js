/* 前端 API 适配层：拦截 /api/* 请求，直接在浏览器内 sql.js 数据库上执行原后端的数据逻辑。
   路由表按模块注册，响应结构保持与桌面版 Flask 接口一致，便于直接复用原页面脚本。 */
(function () {
    const DB = window.CRA_DB;

    const routes = [];

    // 写接口 changed 域（与原 app.py _CHANGED_DOMAIN_RULES 保持一致）
    const CHANGED_RULES = [
        ['/sae-records', ['sae', 'ae']],
        ['/ae-records', ['ae', 'sae']],
        ['/monitoring', ['monitoring']],
        ['/ae-sae-config', ['settings']],
        ['/sae-setting', ['settings']],
        ['/notify-settings', ['settings']],
        ['/notify-scan', ['settings']],
        ['/expenses', ['expense']],
        ['/todo-done', ['todo']],
        ['/task-logs', ['todo']],
        ['/rulesets', ['ruleset']],
        ['/visit-rules', ['ruleset']],
        ['/group-mode', ['ruleset']],
        ['/groups', ['ruleset']],
        ['/endpoints', ['ruleset']],
        ['/followups', ['subject', 'visit']],
        ['/subjects', ['subject']],
        ['/subject-histories', ['subject']],
        ['/pd-records', ['subject']],
        ['/conmed-records', ['subject']],
        ['/visit-records', ['subject', 'visit']],
        ['/endpoint-records', ['subject', 'visit']],
        ['/unscheduled-visits', ['subject', 'visit']],
        ['/drug', ['supply']],
        ['/device', ['supply']],
        ['/packs', ['supply']],
        ['/supply-ledger', ['supply']],
        ['/files', ['file']],
        ['/mounts', ['file']],
        ['/center-files', ['file']],
        ['/ethics-reviews', ['tracker']],
        ['/ethics', ['tracker']],
        ['/equipment', ['tracker']],
        ['/custom', ['tracker']],
        ['/investigators', ['tracker']],
        ['/notes', ['notes']],
        ['/materials', ['material']],
        ['/recycle', ['recycle']],
        ['/centers', ['center']],
        ['/archive', ['project']],
        ['/unarchive', ['project']],
        ['/restore', ['project']],
        ['/settings', ['settings']],
        ['/projects', ['project']],
    ];

    function changedDomains(path) {
        for (const [needle, domains] of CHANGED_RULES) {
            if (path.indexOf(needle) >= 0) return domains.slice();
        }
        return [];
    }

    class ApiError extends Error {
        constructor(status, msg, extra) {
            super(msg || '请求失败');
            this.status = status || 400;
            this.extra = extra || null;
        }
    }

    function compile(pattern) {
        const keys = [];
        const src = pattern.replace(/:[A-Za-z_]+/g, (m) => {
            keys.push(m.slice(1));
            return '([^/]+)';
        });
        return { re: new RegExp('^' + src + '/?$'), keys };
    }

    function route(method, pattern, handler) {
        const c = compile(pattern);
        routes.push({ method: method.toUpperCase(), pattern, re: c.re, keys: c.keys, handler });
    }

    function parseUrl(url) {
        const u = new URL(url, location.origin);
        const query = {};
        for (const [k, v] of u.searchParams.entries()) query[k] = v;
        return { path: u.pathname.replace(/\/+$/, '') || '/', query, searchParams: u.searchParams };
    }

    function match(method, path) {
        for (const r of routes) {
            if (r.method !== method) continue;
            const m = r.re.exec(path);
            if (!m) continue;
            const params = {};
            r.keys.forEach((k, i) => {
                const raw = decodeURIComponent(m[i + 1]);
                params[k] = /^\d+$/.test(raw) ? Number(raw) : raw;
            });
            return { route: r, params };
        }
        return null;
    }

    /** 统一处理：返回 { status, json } 或 { status, blob, headers } */
    async function handleRaw(method, url, body) {
        method = String(method || 'GET').toUpperCase();
        const { path, query, searchParams } = parseUrl(url);
        const hit = match(method, path);
        if (!hit) {
            return { status: 404, json: { ok: false, msg: '网页版暂未提供该接口：' + method + ' ' + path } };
        }
        let payload = body;
        if (typeof payload === 'string') {
            try { payload = JSON.parse(payload); } catch (e) { payload = null; }
        }
        if (payload == null) payload = {};
        const ctx = {
            method, path, query, searchParams,
            params: hit.params,
            body: payload,
            DB,
            U: window.CRA_UTIL,
        };
        try {
            const result = await hit.route.handler(ctx);
            if (result && result.__blob) {
                return {
                    status: result.status || 200,
                    blob: result.__blob,
                    headers: result.headers || {},
                };
            }
            let json = result;
            if (method !== 'GET' && json && typeof json === 'object' && !Array.isArray(json)
                    && json.ok !== false && !('changed' in json)) {
                const ds = changedDomains(path);
                if (ds.length) json = Object.assign({ changed: ds }, json);
            }
            return { status: result && result.__status ? result.__status : 200, json };
        } catch (e) {
            if (e instanceof ApiError) {
                const json = { ok: false, msg: e.message };
                if (e.extra) Object.assign(json, e.extra);
                return { status: e.status, json };
            }
            console.error('接口处理异常：', method, path, e);
            return { status: 500, json: { ok: false, msg: (e && e.message) || '服务处理失败' } };
        }
    }

    /** 以 Response 形式提供给原前端的 fetch 调用（含下载/表单上传） */
    async function handleResponse(method, url, body) {
        const res = await handleRaw(method, url, body);
        if (res.blob !== undefined || res.headers) {
            const headers = Object.assign({}, res.headers || {});
            return new Response(res.blob !== undefined ? res.blob : '', { status: res.status || 200, headers });
        }
        return new Response(JSON.stringify(res.json === undefined ? null : res.json), {
            status: res.status || 200,
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
    }

    const API = {
        route, handleRaw, handleResponse, Error: ApiError, changedDomains,
        get: (p, h) => route('GET', p, h),
        post: (p, h) => route('POST', p, h),
        put: (p, h) => route('PUT', p, h),
        del: (p, h) => route('DELETE', p, h),
    };
    window.CRA_API = API;

    // 拦截原前端的 fetch('/api/...') 调用（backup 导出/导入、项目栏删除等直接 fetch 的场景）
    const origFetch = window.fetch ? window.fetch.bind(window) : null;
    window.fetch = function (input, init) {
        let url = '';
        if (typeof input === 'string') url = input;
        else if (input && typeof input.url === 'string') url = input.url;
        if (url.startsWith('/api/')) {
            init = init || {};
            const method = (init.method || 'GET').toUpperCase();
            return handleResponse(method, url, init.body);
        }
        if (origFetch) return origFetch(input, init);
        return Promise.reject(new Error('fetch 不可用'));
    };
})();
