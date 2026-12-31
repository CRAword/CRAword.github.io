/* 受试者档案 · AE/SAE 关联选择窗：两端共用，写入 SAE 首条的 ae_group_id。
   传 current 时提供「不关联」选项；无候选且无当前项时显示空态；
   传 extra 时在底部左侧多一个动作（AE 侧用它直接新增 SAE）。 */
(function () {
    const page = document.querySelector('.sd-page');
    if (!page) return;

    function optionHtml(item, currentId) {
        const cur = currentId !== null && Number(item.id) === currentId;
        return '<label class="link-pick-opt' + (cur ? ' is-current' : '') + '">' +
            '<input type="radio" name="link-pick" value="' + Number(item.id) + '"' +
            (cur ? ' checked' : '') + '>' +
            '<span class="link-pick-main">' +
            '<span class="link-pick-name">' + esc(item.name) + '</span>' +
            (cur ? '<span class="link-pick-cur">当前</span>' : '') +
            (item.meta ? '<span class="link-pick-meta">' + esc(item.meta) + '</span>' : '') +
            '</span></label>';
    }

    function open(cfg) {
        openModal(cfg.title, (body, ctx) => {
            body.closest('.ov-modal').classList.add('link-pick-modal');
            const currentId = cfg.current ? Number(cfg.current.id) : null;
            let candidates = [];
            let ready = false;

            body.innerHTML = '<div class="link-pick"><div class="link-pick-empty">加载中…</div></div>';
            ctx.disableSave(true);

            if (cfg.extra) {
                const extraBtn = document.createElement('button');
                extraBtn.type = 'button';
                extraBtn.className = 'btn btn-ghost btn-sm link-pick-extra';
                extraBtn.textContent = cfg.extra.label;
                ctx.foot.insertBefore(extraBtn, ctx.foot.firstChild);
                extraBtn.addEventListener('click', () => {
                    ctx.close();
                    cfg.extra.onClick();
                });
            }

            const render = () => {
                const wrap = body.querySelector('.link-pick');
                if (!candidates.length && currentId === null) {
                    wrap.innerHTML = '<div class="link-pick-empty">' + esc(cfg.emptyText) + '</div>';
                    ctx.disableSave(true);
                    return;
                }
                let html = '<div class="link-pick-list">';
                candidates.forEach((it) => { html += optionHtml(it, currentId); });
                if (currentId !== null) {
                    html += '<label class="link-pick-opt link-pick-none">' +
                        '<input type="radio" name="link-pick" value="">' +
                        '<span class="link-pick-main"><span class="link-pick-name">' +
                        esc(cfg.unlinkLabel) + '</span></span></label>';
                }
                wrap.innerHTML = html + '</div>';
                ctx.disableSave(false);
            };

            Promise.resolve(cfg.load()).then((items) => {
                if (!body.isConnected) return;
                candidates = items || [];
                ready = true;
                render();
            }).catch((err) => {
                const wrap = body.querySelector('.link-pick');
                if (wrap) {
                    wrap.innerHTML = '<div class="link-pick-empty">' + esc(err.message) + '</div>';
                }
            });

            return async () => {
                if (!ready) return;
                const picked = body.querySelector('input[name="link-pick"]:checked');
                if (!picked) {
                    ctx.setMsg('请选择要关联的' + cfg.target, 'error');
                    return;
                }
                const id = picked.value ? Number(picked.value) : null;
                if (id === currentId) { ctx.close(); return; }
                ctx.disableSave(true);
                try {
                    await cfg.onSave(id);
                    document.dispatchEvent(new CustomEvent('link:changed'));
                    ctx.close();
                } catch (err) {
                    ctx.setMsg(err.message, 'error');
                    ctx.disableSave(false);
                }
            };
        });
    }

    window.SubjectLinkPicker = { open: open };
})();
