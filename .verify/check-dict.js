// 静态文案的词典缺口：index.html 里出现的每一段中文，英文词典里都得有对应词条。
//
// 为什么单独做一个：i18n 是按「整个文本节点」精确匹配的，改写一句话就等于换了一个 key。
// 平时改文案没人会想到去补词典，英文界面就悄悄露出中文——上一轮 check-i18n 只扫了
// ai-panel.js，捕获不了静态 HTML 这一侧。
//
// 判定：把 HTML 去注释、按标签切成片段（<b> 打断的地方也各算一段），
// 每段去空白后查词典；查不到就算漏。
//
// 白名单只有两条：语言自称（不翻译是刻意的）、课表 placeholder 里的课程样例（用户数据）。
//
// 用法：node .verify/check-dict.js
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

const ALLOW = [
    '简体中文',
];

const src = fs.readFileSync(path.join(ROOT, 'js/lang/en-US.js'), 'utf8');
const sandbox = {};
new Function('window', src)(sandbox);
const dict = sandbox.I18N_EN || {};

const norm = (s) => s.replace(/\s+/g, ' ').trim();
const keys = new Set(Object.keys(dict).map(norm));

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const body = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<script[\s\S]*?<\/script>/g, '');

const seen = new Set();
const miss = [];
const push = (t) => {
    if (!t || !/[\u4e00-\u9fa5]/.test(t)) return;
    if (keys.has(t) || seen.has(t)) return;
    if (ALLOW.includes(t)) return;
    seen.add(t);
    miss.push(t);
};

body.replace(/<[^>]+>/g, '\u0001').split('\u0001').forEach((seg) => push(norm(seg)));

for (const m of body.matchAll(/(?:placeholder|title|aria-label)="([^"]*)"/g)) {
    const t = norm(m[1]);
    // 带 &#9; / &#10; 的是示例数据，不是界面文案
    if (/&#\d+;/.test(m[1])) continue;
    push(t);
}

if (!dict || Object.keys(dict).length < 300) {
    console.log('FAIL  英文词典读不出来或过小');
    process.exit(1);
}

if (miss.length) {
    console.log('FAIL  有 ' + miss.length + ' 段中文没进英文词典：');
    miss.forEach((m) => console.log('        ' + m));
    process.exit(1);
}

console.log('PASS  index.html 的中文文案都有英文词条');
console.log('TOTAL 1  PASS 1  FAIL 0');
