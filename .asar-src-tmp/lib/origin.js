'use strict';

// ===========================================================================
// 上报端口的来源校验
//
// 端口 47823 只该接受浏览器扩展的请求。原来 CORS 头写的是 '*'，等于
// 任何网页都能 POST 进来伪造「我在学习」，也能靠能不能连上来判断这个应用
// 有没有在跑。
//
// 三种情况：
//   1. 没带 Origin —— curl、本机脚本、扩展的部分请求。浏览器发的跨域请求
//      一定带 Origin，所以不带的一定是本机进程，放行；
//   2. chrome-extension://xxx —— 扩展，放行，并把该 Origin 原样回显；
//   3. 其他（http(s)://任意站点）—— 拒绝。
//
// 单独一个文件是为了能脱离 Electron 直接单测，逻辑只有这一处。
// ===========================================================================

const EXT_ORIGIN = /^chrome-extension:\/\/[a-z0-9]+$/i;

/**
 * @param {string} origin 请求头里的 Origin
 * @returns {{ok:boolean, allow:string, reason:string}}
 */
function checkOrigin(origin) {
    const o = String(origin || '').trim();

    if (!o) return { ok: true, allow: '*', reason: 'no-origin' };
    if (EXT_ORIGIN.test(o)) return { ok: true, allow: o, reason: 'extension' };
    return { ok: false, allow: '', reason: 'foreign-origin' };
}

module.exports = { checkOrigin, EXT_ORIGIN };
