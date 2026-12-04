'use strict';

// ===========================================================================
// 外部链接白名单
//
// 页面要能「一键打开教务系统」，就得让主进程调 shell.openExternal。
// 但 openExternal 是把刀：传什么就开什么，file:// 能开本地文件、
// 钓鱼站能开、带参数的站内链接能触发它的危险动作。
//
// 所以页面手里**没有网址**，只有一个 key。key 到 URL 的映射留在主进程：
//   - 页面拿不到 URL，就不存在「页面传一个恶意 URL 进来」这条路径；
//   - 哪天渲染层被注入，也只能开白名单里这几页。
//
// 单独一个文件，是为了能脱离 Electron 直接单测（和 lib/origin.js 同一种做法）。
// ===========================================================================

const OUT_URLS = Object.freeze({
    // 武大教务（本科教务系统首页）。课表页在它里面，登录后要自己点进去
    edu: 'https://zhlj.whu.edu.cn/pc/index',
});

/**
 * 把页面递来的 key 换成网址。任何一个不认识、类型不对、原型链上的值都返回 null。
 * 用 hasOwnProperty 而不是 `in`：`in` 会把 'constructor'、'toString' 当命中，
 * 页面传个 'constructor' 就能拿到一个函数当网址。
 * @param {string} key
 * @returns {string|null}
 */
function resolve(key) {
    const k = String(key == null ? '' : key);
    return Object.prototype.hasOwnProperty.call(OUT_URLS, k) ? OUT_URLS[k] : null;
}

module.exports = { OUT_URLS, resolve };
