/* 右栏弹窗工作表：回收站
   入口在项目页右栏；点击居中弹出，遮罩 / ✕ / ESC 关闭；
   带 ?sheet= 地址进入时自动弹出对应工作表，关闭后清掉该参数 */
(function () {
    const SHEETS = {
        recycle: 'sheet-recycle',
        centers: 'sheet-centers',
    };

    function maskOf(name) {
        return document.getElementById(SHEETS[name]);
    }

    function dispatch(name, type) {
        document.dispatchEvent(new CustomEvent(type, { detail: { name: name } }));
    }

    function openSheet(name) {
        const mask = maskOf(name);
        if (!mask) return;
        mask.hidden = false;
        dispatch(name, 'rail-sheet:open');
    }

    function currentOpen() {
        return Object.keys(SHEETS).filter(function (n) {
            const m = maskOf(n);
            return m && !m.hidden;
        })[0] || '';
    }

    function closeSheet(name) {
        const mask = maskOf(name);
        if (!mask) return;
        dispatch(name, 'rail-sheet:close');
        mask.hidden = true;
        const params = new URLSearchParams(location.search);
        if (params.get('sheet') === name) {
            history.replaceState(null, '', location.pathname);
        }
    }

    document.querySelectorAll('[data-rail-sheet]').forEach(function (a) {
        a.addEventListener('click', function (e) {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            openSheet(a.dataset.railSheet);
        });
    });

    Object.keys(SHEETS).forEach(function (name) {
        const mask = maskOf(name);
        if (!mask) return;
        mask.addEventListener('click', function (e) {
            if (e.target !== mask) return;
            closeSheet(name);
        });
        const x = mask.querySelector('.rail-sheet-close');
        if (x) x.addEventListener('click', function () { closeSheet(name); });
    });

    document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape') return;
        const name = currentOpen();
        if (!name) return;
        if (document.querySelector('.cm-modal-mask:not([hidden])')) return;
        if (document.querySelector('.ov-modal-mask')) return;
        closeSheet(name);
    });

    const initial = new URLSearchParams(location.search).get('sheet');
    if (initial && SHEETS[initial]) openSheet(initial);
})();
