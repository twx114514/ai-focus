// 提示页上的「回去」按钮。
//
// 原来写的是 <a href="javascript:history.back()">，在扩展页面上点不动 ——
// 扩展页面的 CSP 是 script-src 'self'，内联脚本和 javascript: URL 一律被拦。
// 必须放到独立文件里。这个是外部脚本，加载得到，按钮才有效。

document.getElementById('back').addEventListener('click', () => {
  // 用 chrome.tabs.goBack 而不是 history.back()：
  // 这个页面是被 tabs.update 换进来的，历史记录不一定还在同一个标签页里，
  // goBack 走的是浏览器层面的后退，更稳。任何一步拿不到就退回 history.back
  try {
    chrome.tabs.getCurrent((tab) => {
      if (!tab) { history.back(); return; }
      try {
        const p = chrome.tabs.goBack(tab.id);
        if (p && typeof p.catch === 'function') p.catch(() => history.back());
      } catch (e) {
        history.back();
      }
    });
  } catch (e) {
    history.back();
  }
});
