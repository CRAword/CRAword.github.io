/* 使用说明弹窗：打开、关闭、点击遮罩与 Esc 收起。 */
(function () {
    var layer = document.getElementById('help-layer');
    var openBtn = document.getElementById('help-open');
    var closeBtn = document.getElementById('help-close');
    if (!layer || !openBtn) return;

    function show() {
        layer.hidden = false;
    }

    function hide() {
        layer.hidden = true;
    }

    openBtn.addEventListener('click', show);
    if (closeBtn) closeBtn.addEventListener('click', hide);
    layer.addEventListener('click', function (event) {
        if (event.target === layer) hide();
    });
    document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && !layer.hidden) hide();
    });
})();
