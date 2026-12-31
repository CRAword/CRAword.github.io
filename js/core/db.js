/* 浏览器内 SQLite（sql.js）+ IndexedDB 持久化
   每次写操作后防抖导出 db.export() 存入 IndexedDB；页面隐藏/关闭前立即落盘。
   导出 .sqlite 文件即完整数据库备份，导入 .sqlite 直接替换当前数据库。 */
(function () {
    const IDB_NAME = 'cra_workbench_web';
    const IDB_STORE = 'kv';
    const DB_KEY = 'sqlite_bytes';

    const U = window.CRA_UTIL;

    function openIDB() {
        return new Promise((resolve, reject) => {
            if (!window.indexedDB) { reject(new Error('当前浏览器不支持 IndexedDB，无法本地保存数据')); return; }
            const req = indexedDB.open(IDB_NAME, 1);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error || new Error('无法打开本地存储'));
        });
    }

    function idbGet(idb, key) {
        return new Promise((resolve, reject) => {
            const tx = idb.transaction(IDB_STORE, 'readonly');
            const req = tx.objectStore(IDB_STORE).get(key);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => reject(req.error);
        });
    }

    function idbPut(idb, key, val) {
        return new Promise((resolve, reject) => {
            const tx = idb.transaction(IDB_STORE, 'readwrite');
            tx.objectStore(IDB_STORE).put(val, key);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error || new Error('本地存储写入失败'));
        });
    }

    function normParams(params) {
        if (!params) return [];
        if (!Array.isArray(params)) return [params];
        return params.map((v) => (v === undefined ? null : v));
    }

    const CRA_DB = {
        SQL: null,
        db: null,
        idb: null,
        _dirty: false,
        _timer: null,
        _txDepth: 0,
        _persisting: null,
        _persistAgain: false,

        async init() {
            if (this.db) return this;
            if (!window.initSqlJs) throw new Error('sql.js 未加载');
            this.SQL = await window.initSqlJs({ locateFile: (file) => '/vendor/' + file });
            this.idb = await openIDB();
            let bytes = null;
            try { bytes = await idbGet(this.idb, DB_KEY); } catch (e) { bytes = null; }
            if (bytes && bytes.byteLength) {
                try {
                    this.db = new this.SQL.Database(new Uint8Array(bytes));
                    if (!this._hasCoreTable()) throw new Error('数据库缺少核心数据表');
                } catch (e) {
                    console.warn('本地数据库读取失败，已重新初始化：', e);
                    this.db = null;
                }
            }
            if (!this.db) {
                this.db = new this.SQL.Database();
                for (const sql of (window.CRA_SCHEMA.ddl || [])) {
                    try { this.db.run(sql); } catch (e) { console.warn('DDL 执行失败：', sql, e); }
                }
                for (const pair of (window.CRA_SCHEMA.seedSettings || [])) {
                    try {
                        this.db.run('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)', [pair[0], pair[1]]);
                    } catch (e) { /* 忽略 */ }
                }
                this._dirty = true;
                await this.persistNow();
            }
            await this._ensureExtraSchema();
            this._bindLifecycle();
            return this;
        },

        /** 网页版新增表：已有数据库自动补建（不依赖重新初始化） */
        async _ensureExtraSchema() {
            const has = this.scalar("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='monitoring_log_items'") || 0;
            if (has) return;
            try {
                this.db.run("CREATE TABLE IF NOT EXISTS monitoring_log_items (" +
                    "id INTEGER PRIMARY KEY AUTOINCREMENT, log_id INTEGER NOT NULL, project_id INTEGER NOT NULL, " +
                    "center_id INTEGER NOT NULL, seq INTEGER NOT NULL DEFAULT 0, content TEXT NOT NULL DEFAULT '', " +
                    "todo_text TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '未完成', " +
                    "note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '')");
                this.db.run("CREATE INDEX IF NOT EXISTS idx_monitoring_log_items_log ON monitoring_log_items(log_id)");
                this._dirty = true;
                await this.persistNow();
            } catch (e) { console.warn('监查明细表创建失败：', e); }
        },

        _hasCoreTable() {
            const stmt = this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('projects','centers','subjects')");
            let n = 0;
            while (stmt.step()) n++;
            stmt.free();
            return n >= 3;
        },

        _bindLifecycle() {
            if (this._lifecycleBound) return;
            this._lifecycleBound = true;
            const flush = () => { if (this._dirty) this.persistNow().catch(() => {}); };
            window.addEventListener('pagehide', flush);
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'hidden') flush();
            });
            window.addEventListener('beforeunload', () => {
                if (this._dirty) { try { this.persistNow(); } catch (e) { /* 忽略 */ } }
            });
        },

        /** 查询多行，返回普通对象数组 */
        q(sql, params) {
            const stmt = this.db.prepare(sql);
            const rows = [];
            try {
                stmt.bind(normParams(params));
                while (stmt.step()) rows.push(stmt.getAsObject());
                return rows;
            } finally { stmt.free(); }
        },

        q1(sql, params) {
            const rows = this.q(sql, params);
            return rows.length ? rows[0] : null;
        },

        scalar(sql, params) {
            const r = this.q1(sql, params);
            if (!r) return null;
            const keys = Object.keys(r);
            return keys.length ? r[keys[0]] : null;
        },

        /** 执行写语句，返回 {changes, lastId} */
        run(sql, params) {
            this.db.run(sql, normParams(params));
            let lastId = 0;
            try {
                const st = this.db.prepare('SELECT last_insert_rowid() AS id');
                if (st.step()) lastId = st.getAsObject().id;
                st.free();
            } catch (e) { /* 忽略 */ }
            const changes = typeof this.db.getRowsModified === 'function' ? this.db.getRowsModified() : 0;
            if (this._txDepth === 0) this.markDirty();
            return { changes, lastId };
        },

        /** 事务包裹；支持嵌套（仅最外层真正开启事务） */
        tx(fn) {
            if (this._txDepth > 0) {
                this._txDepth++;
                try { return fn(); } finally { this._txDepth--; }
            }
            this.db.run('BEGIN');
            this._txDepth = 1;
            try {
                const res = fn();
                this.db.run('COMMIT');
                this._txDepth = 0;
                this.markDirty();
                return res;
            } catch (e) {
                try { this.db.run('ROLLBACK'); } catch (e2) { /* 忽略 */ }
                this._txDepth = 0;
                throw e;
            }
        },

        markDirty() {
            this._dirty = true;
            if (this._timer) return;
            this._timer = setTimeout(() => {
                this._timer = null;
                if (this._dirty) this.persistNow().catch((e) => console.warn('保存到本地存储失败：', e));
            }, 180);
        },

        async persistNow() {
            if (!this.db) return;
            if (this._persisting) { this._persistAgain = true; return this._persisting; }
            const bytes = this.db.export();
            this._dirty = false;
            this._persisting = idbPut(this.idb, DB_KEY, bytes)
                .catch((e) => { this._dirty = true; console.warn('保存失败：', e); })
                .finally(() => {
                    this._persisting = null;
                    if (this._persistAgain) { this._persistAgain = false; return this.persistNow(); }
                });
            return this._persisting;
        },

        exportBytes() {
            return this.db.export();
        },

        /** 用导入的 .sqlite 字节替换当前数据库并持久化 */
        async replaceWithBytes(bytes) {
            const test = new this.SQL.Database(new Uint8Array(bytes));
            let ok = false;
            try {
                const st = test.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('projects','centers','subjects')");
                let n = 0;
                while (st.step()) n++;
                st.free();
                ok = n >= 3;
            } finally { test.close(); }
            if (!ok) throw new Error('文件不是有效的 CRA 工作台数据库（.sqlite）');
            if (this.db) { try { this.db.close(); } catch (e) { /* 忽略 */ } }
            this.db = new this.SQL.Database(new Uint8Array(bytes));
            // 补齐可能缺失的表/列（来自旧版备份时）
            for (const sql of (window.CRA_SCHEMA.ddl || [])) {
                try { this.db.run(sql); } catch (e) { /* 已存在 */ }
            }
            await this.persistNow();
        },
    };

    window.CRA_DB = CRA_DB;
})();
