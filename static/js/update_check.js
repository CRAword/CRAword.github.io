/* 静默检查新版本：仅在存在更新时于设置「关于」区显示提示，失败一律不打扰。 */
(function () {
    var hint = document.getElementById('update-hint');
    var link = document.getElementById('update-link');
    if (!hint || !link) return;

    function render(data) {
        if (!data || !data.enabled || !data.has_update || !data.url) return;
        hint.textContent = '发现新版本 V' + data.latest + '，可前往下载页获取';
        hint.hidden = false;
        link.href = data.url;
        link.hidden = false;
    }

    setTimeout(function () {
        fetch('/api/check-update', { headers: { Accept: 'application/json' } })
            .then(function (response) { return response.json(); })
            .then(render)
            .catch(function () {});
    }, 5000);
})();
