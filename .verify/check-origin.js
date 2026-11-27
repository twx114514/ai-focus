// 来源校验单测：不启动 Electron，纯逻辑
// 用法：node .verify/check-origin.js
const { checkOrigin } = require('../lib/origin');

const cases = [
    // [origin, 期望放行, 说明]
    ['', true, '没有 Origin（本机脚本 / curl）'],
    [undefined, true, '请求头里根本没有 Origin'],
    ['chrome-extension://abcdefghijklmnopabcdefghijklmnop', true, 'Chrome 扩展（32 位 id）'],
    ['chrome-extension://abcdefghijklmnopabcdefghijklmnopabcdefghijklmnopabcdefghijk', true, 'Edge 扩展（超长 id）'],
    ['chrome-extension://abcdefghijklmnopabcdefghijklmnop', false, null], // 占位，下面覆盖
];

// 上面那条是占位，真正要测的是「扩展放行 + 外站拒绝」两类
cases[cases.length - 1] = ['https://evil.example.com', false, '任意网站（原 '*' 会放行）'];
cases.push(['http://127.0.0.1:8080', false, '本机其他端口的网页']);
cases.push(['null', false, '沙箱 iframe 的 null origin']);
cases.push(['chrome-extension://', false, '只有协议头，没有 id']);
cases.push(['moz-extension://abc', false, 'Firefox 扩展（没有装，先拒）']);

let fail = 0;
for (const [origin, expect, label] of cases) {
    const r = checkOrigin(origin);
    const pass = r.ok === expect;
    if (!pass) fail += 1;
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${label || origin}  →  ok=${r.ok} reason=${r.reason}`);
}

// 放行时要把 Origin 原样回显，不能一律 '*'
const echo = checkOrigin('chrome-extension://abcabcabcabcabcabcabcabcabcabcab');
const echoPass = echo.allow === 'chrome-extension://abcabcabcabcabcabcabcabcabcabcab';
if (!echoPass) fail += 1;
console.log(`${echoPass ? 'PASS' : 'FAIL'}  扩展请求回显自己的 Origin（不写 '*'）  →  ${echo.allow}`);

console.log(`\n${cases.length + 1 - fail}/${cases.length + 1} 通过`);
process.exit(fail ? 1 : 0);
