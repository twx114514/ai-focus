// 开关面板。只做两件事：读当前设置、写回设置。
// 判断逻辑全在 background.js，这里不重复实现，避免两处规则不一致。

const $enabled = document.getElementById('enabled');
const $block = document.getElementById('block');
const $state = document.getElementById('state');

chrome.storage.local.get({ enabled: true, block: false }).then((cfg) => {
    $enabled.checked = cfg.enabled;
    $block.checked = cfg.block;
});

$enabled.addEventListener('change', async () => {
    await chrome.storage.local.set({ enabled: $enabled.checked });
    // 关掉时立刻结算一次，否则"关的那一刻"之前那段时间会丢。
    // sendMessage 在面板已经关闭、或后台还没来得及回应时会 reject，
    // 不接住的话控制台会冒一条红色报错，用户以为出错了
    chrome.runtime.sendMessage({ type: 'flush' }).catch(() => { });
});

$block.addEventListener('change', async () => {
    await chrome.storage.local.set({ block: $block.checked });
});

// 显示当前页面，让用户确认扩展到底看到了什么。
// 只显示域名和标题，这就是它能看到的全部。
chrome.tabs.query({ active: true, currentWindow: true }).then((tabs) => {
    const t = tabs && tabs[0];
    if (!t || !t.url) { $state.textContent = '当前不是普通网页'; return; }
    try {
        const u = new URL(t.url);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
            $state.textContent = '当前不是普通网页（浏览器内部页）';
            return;
        }
        const host = u.hostname.replace(/^www\./, '');
        $state.textContent = host + '｜' + (t.title || '无标题');
    } catch (e) {
        $state.textContent = '无法解析当前地址';
    }
});
