/* 项目记事：懒加载 Univer 工作簿，项目页与中心概览共用同一本工作簿 */
(function () {
    const openers = document.querySelectorAll('[data-notes-open]');
    const overlay = document.getElementById('notesOverlay');
    if (!openers.length || !overlay) return;

    const closeBtn = document.getElementById('notesClose');
    const crumbClose = document.getElementById('notesCrumbClose');
    const modal = document.getElementById('notesModal');
    const maxBtn = document.getElementById('notesMax');
    let bundleLoaded = false;
    let maximized = false;

    function setMaximized(next) {
        maximized = next;
        overlay.classList.toggle('nts-mask--max', maximized);
        if (modal) modal.classList.toggle('nts-modal--max', maximized);
        if (maxBtn) {
            maxBtn.textContent = maximized ? '还原 ⤡' : '放大 ⤢';
            maxBtn.title = maximized ? '还原为居中弹窗' : '放大到整个窗口';
        }
        setTimeout(function () { window.dispatchEvent(new Event('resize')); }, 80);
    }

    function open() {
        overlay.hidden = false;
        if (window.__notesOpen) {
            window.__notesOpen();
            return;
        }
        if (bundleLoaded) return;
        bundleLoaded = true;
        const css = document.createElement('link');
        css.rel = 'stylesheet';
        css.href = '/static/univer/followup-table.css';
        document.head.appendChild(css);
        const script = document.createElement('script');
        script.type = 'module';
        script.src = '/static/univer/followup-table.js';
        script.addEventListener('error', function () {
            bundleLoaded = false;
            const empty = document.getElementById('notesEmpty');
            if (empty) {
                empty.hidden = false;
                empty.textContent = '表格组件加载失败，请刷新页面重试';
            }
        });
        document.body.appendChild(script);
    }

    function close() {
        if (window.__notesClose) window.__notesClose();
        else overlay.hidden = true;
    }

    openers.forEach(function (btn) { btn.addEventListener('click', open); });
    closeBtn.addEventListener('click', close);
    if (crumbClose) crumbClose.addEventListener('click', close);
    if (maxBtn) {
        maxBtn.addEventListener('click', function () {
            setMaximized(!maximized);
        });
    }
    overlay.addEventListener('click', function (e) {
        if (e.target === overlay) close();
    });
    document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape' || overlay.hidden) return;
        if (e.target && e.target.closest && e.target.closest('#notesTable')) return;
        if (maximized) setMaximized(false);
        else close();
    });
})();
