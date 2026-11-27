// 应用分类规则的单元测试：纯 Node，不起窗口
const A = require('../js/apprules');

const results = [];
const ok = (name, pass, extra) => {
    results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });
};

const cat = (app, title) => A.categorize(app, title || '');

// --- 进程名直判 ---
ok('bilibili → 娱乐', cat('bilibili') === 'fun', cat('bilibili'));
ok('Bilibili.exe 大小写无关', cat('Bilibili.exe') === 'fun', cat('Bilibili.exe'));
ok('matlab → 学习', cat('matlab') === 'study', cat('matlab'));
ok('pycharm64 → 学习', cat('pycharm64') === 'study', cat('pycharm64'));
ok('wechat → 社交', cat('wechat') === 'social', cat('wechat'));
ok('qq → 社交', cat('qq') === 'social', cat('qq'));
ok('explorer → 其他', cat('explorer') === 'other', cat('explorer'));
ok('AI-Focus 自己 → 其他', cat('AI-Focus') === 'other', cat('AI-Focus'));
ok('空进程名 → 未知', cat('') === 'unknown', cat(''));

// --- 浏览器必须看标题 ---
ok('msedge + B站标题 → 娱乐', cat('msedge', '哔哩哔哩 (゜-゜)つロ 干杯~') === 'fun');
ok('chrome + 知网 → 学习', cat('chrome', '知网 - 论文检索') === 'study');
ok('msedge + 无特征标题 → 浏览器', cat('msedge', '新标签页') === 'browser');
ok('firefox 空标题 → 浏览器', cat('firefox', '') === 'browser');

// --- 短词不能乱配 ---
ok('qqbrowser 不被当成 QQ', cat('qqbrowser', '') === 'browser', cat('qqbrowser'));
ok('Tim 是社交但不是 QQ', cat('tim', '') === 'social', cat('tim'));

// --- 显示名 ---
ok('bilibili 显示为 B站', A.label('bilibili') === 'B站', A.label('bilibili'));
ok('msedge 显示为 Edge', A.label('msedge') === 'Edge', A.label('msedge'));
ok('未知进程名原样返回', A.label('someapp') === 'someapp', A.label('someapp'));
ok('空进程名给可读兜底', A.label('') === '未知程序', A.label(''));

// --- 分类中文名齐全 ---
const cats = ['fun', 'social', 'study', 'browser', 'other', 'unknown'];
ok('六种分类都有中文名', cats.every((c) => !!A.CATEGORY_NAMES[c]), JSON.stringify(A.CATEGORY_NAMES));

// --- 误判防护：宁可 other 不能乱扣帽子 ---
ok('notion（笔记）不被判娱乐', cat('notion') !== 'fun', cat('notion'));
ok('eudic（词典）算学习', cat('eudic') === 'study', cat('eudic'));

// --- 第三层：版本信息兜底（2026-11-25 加） ---
//
// 场景全部取自本机真实数据：WPS 的 product='WPS Office'，
// 新版 Outlook 的进程名是 olk（不在规则表里），系统窗口全挂在
// 'Microsoft® Windows® Operating System' 上。
const meta = (p, d, c) => ({ product: p || '', desc: d || '', company: c || '' });
const catM = (app, title, m) => A.categorize(app, title || '', m);
const WPS = meta('WPS Office', 'WPS Office', 'Zhuhai Kingsoft Office Software Co.,Ltd');

ok('裸 wps 进程名判不出（说明规则表确实漏了它）', cat('wps', '') === 'other', cat('wps'));
ok('wps + 版本信息 → 学习', catM('wps', '作业.docx - WPS Office', WPS) === 'study',
    catM('wps', '作业.docx - WPS Office', WPS));

const OLK = meta('Outlook', 'Microsoft Outlook', 'Microsoft Corporation');
ok('olk + 版本信息不判社交（邮件不等于闲聊，不进程分心计数）',
    catM('olk', '收件箱 - Outlook', OLK) === 'other', catM('olk', '收件箱 - Outlook', OLK));

ok('Foxit 阅读器 → 学习',
    catM('foxitreader2', '', meta('Foxit PDF Reader', 'Foxit Reader', 'Foxit Software Inc.')) === 'study');
ok('Steam 平台 → 娱乐',
    catM('valveclient', '', meta('Steam', 'Steam', 'Valve Corporation')) === 'fun');

// 系统进程必须吞掉：它们全挂在 Windows OS 的产品名下，一旦误判就是满屏噪音
ok('系统窗口（ApplicationFrameHost）→ 其他',
    catM('ApplicationFrameHost', '', meta('Microsoft® Windows® Operating System', 'Application Frame Host', 'Microsoft Corporation')) === 'other');
ok('资源管理器 → 其他',
    catM('explorer', '下载', meta('Microsoft® Windows® Operating System', 'Windows 资源管理器', 'Microsoft Corporation')) === 'other');

// Origin 的坑：EA 的游戏平台叫 Origin，科学绘图叫 OriginLab，都含 origin
ok('EA Origin 不被当成 OriginLab（不判学习）',
    catM('eadesktop', '', meta('Origin', 'Origin', 'Electronic Arts')) === 'other');
ok('OriginLab 判学习',
    catM('origin64', '', meta('OriginLab Origin', 'Origin', 'OriginLab Corporation')) === 'study');

// 信息冲突时不猜
ok('产品名同时命中娱乐和学习 → 退回其他',
    catM('someapp', '', meta('Steam', 'WPS Office', '')) === 'other');

// 三层优先级不能乱：规则表 > 版本信息
ok('规则表命中时版本信息不能翻案',
    catM('bilibili', '', WPS) === 'fun');
ok('浏览器仍按标题判，不看版本信息',
    catM('msedge', '新标签页', meta('Microsoft Edge', 'Microsoft Edge', 'Microsoft Corporation')) === 'browser');

// 没有 meta 时行为与旧版一致（老脚本 / 受保护进程）
ok('meta 为空对象时退回其他', catM('wps', '', meta('', '', '')) === 'other');
ok('meta 为 null 时不抛错', catM('wps', '', null) === 'other');

// --- 显示名：长尾软件用产品名，别写成进程名 ---
ok('wps 显示成产品名', A.label('wps', meta('WPS Office', 'WPS Office', '')) === 'WPS Office',
    A.label('wps', meta('WPS Office', 'WPS Office', '')));
ok('有中文名时产品名不能盖掉它',
    A.label('msedge', meta('Microsoft Edge', 'Microsoft Edge', '')) === 'Edge');
ok('不传 meta 时仍是进程名（旧调用不变）', A.label('wps') === 'wps', A.label('wps'));
ok('空产品名不会变成空白显示',
    A.label('weirdapp', meta('', '', '')) === 'weirdapp', A.label('weirdapp', meta('', '', '')));
ok('产品名过长会截断', A.label('x', meta('A'.repeat(80), '', '')).length <= 32);

console.log('\n===== 结果 =====');
let fail = 0;
for (const r of results) {
    console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`);
    if (!r.pass) fail++;
}
console.log(`\n${results.length - fail}/${results.length} 通过`);
require('fs').writeFileSync(__dirname + '/check-apprules.log',
    results.map((r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`).join('\n')
    + `\n\n${results.length - fail}/${results.length} 通过\n`);
process.exit(fail === 0 ? 0 : 1);
