/* 项目记事（网页版）：全项目共享的标题 + 自由正文记事，存储于 project_notes 表 */
(function () {
    const API = window.CRA_API;
    const DB = window.CRA_DB;
    const D = window.CRA_DOMAIN;
    const U = window.CRA_UTIL;

    function rowToNote(r) {
        return {
            id: r.id, project_id: r.project_id,
            title: r.title || '', body: r.body || '',
            seq: r.seq || 0,
            created_at: r.created_at || '',
            updated_at: r.updated_at || r.created_at || '',
        };
    }

    function payloadFrom(ctx) {
        const data = ctx.body || {};
        const title = String(data.title == null ? '' : data.title).trim();
        const body = String(data.body == null ? '' : data.body).replace(/\r\n/g, '\n').trim();
        if (!title) throw new API.Error(400, '请填写记事标题');
        if (title.length > 200) throw new API.Error(400, '记事标题不能超过 200 个字符');
        if (body.length > 100000) throw new API.Error(400, '记事内容不能超过 100000 个字符');
        return { title: title, body: body };
    }

    API.get('/api/projects/:pid/note-items', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const rows = DB.q(
            'SELECT * FROM project_notes WHERE project_id=? AND deleted_at IS NULL ' +
            'ORDER BY COALESCE(updated_at, created_at) DESC, id DESC', [pid]);
        return { ok: true, items: rows.map(rowToNote) };
    });

    API.post('/api/projects/:pid/note-items', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const p = payloadFrom(ctx);
        const now = U.nowTs();
        const seq = (DB.scalar('SELECT COALESCE(MAX(seq), 0) + 1 AS s FROM project_notes WHERE project_id=?', [pid]) || 1);
        const r = DB.run(
            'INSERT INTO project_notes (project_id, inst_id, title, body, seq, created_at, updated_at) VALUES (?, 0, ?, ?, ?, ?, ?)',
            [pid, p.title, p.body, seq, now, now]);
        const row = DB.q1('SELECT * FROM project_notes WHERE id=?', [r.lastId]);
        return { ok: true, item: rowToNote(row) };
    });

    API.put('/api/projects/:pid/note-items/:nid', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const row = DB.q1('SELECT * FROM project_notes WHERE id=? AND project_id=? AND deleted_at IS NULL', [ctx.params.nid, pid]);
        if (!row) throw new API.Error(404, '记事不存在');
        const p = payloadFrom(ctx);
        const now = U.nowTs();
        DB.run('UPDATE project_notes SET title=?, body=?, updated_at=? WHERE id=?', [p.title, p.body, now, row.id]);
        const updated = DB.q1('SELECT * FROM project_notes WHERE id=?', [row.id]);
        return { ok: true, item: rowToNote(updated) };
    });

    API.del('/api/projects/:pid/note-items/:nid', (ctx) => {
        const pid = ctx.params.pid;
        D.getProject(pid);
        const row = DB.q1('SELECT * FROM project_notes WHERE id=? AND project_id=? AND deleted_at IS NULL', [ctx.params.nid, pid]);
        if (!row) throw new API.Error(404, '记事不存在');
        D.softDeleteOne('project_notes', row.id);
        return { ok: true, deleted: true, changed: ['notes'] };
    });
})();
