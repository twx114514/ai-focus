// ===========================================================================
// 网页记录的落盘验收
//
// 原来这套测试靠"真启动应用、往端口 POST、再读文件"来跑：
// 慢、要占 47823 端口、还会往用户自己的记录文件里写测试数据。
// 2026-11-25 起落盘逻辑抽到 lib/webstore.js，改成在临时目录里跑真实读写。
//
// 覆盖的是同一批事实：一天一个文件、重启不清零、追加不覆盖、
// 单日上限、14 天清理、坏文件不拦启动。
//
// 用法：node .verify/check-webstore.js
// ===========================================================================
const fs = require('fs');
const os = require('os');
const path = require('path');
const webstore = require(path.join(__dirname, '..', 'lib', 'webstore'));

const results = [];
const ok = (name, pass, extra) => {
    results.push({ name, pass: !!pass, extra: extra === undefined ? '' : String(extra) });
};

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'webstore-test-'));
const DIR = webstore.dir(ROOT);

const mk = (host, seconds) => ({
    kind: 'visit', host, title: host, category: 'work', seconds: seconds || 10,
    at: new Date().toISOString(),
});

// ---- 一、日期 ----
const d1 = webstore.dayKey(new Date(2026, 10, 5, 0, 30));   // 本地 11 月 5 日 0:30
ok('日期用本地时区（凌晨也算当天，不会被 UTC 推到前一天）', d1 === '2026-11-05', d1);
ok('个位数的月日补零', webstore.dayKey(new Date(2026, 0, 9)) === '2026-01-09');

// ---- 二、空目录 ----
let got = webstore.load(ROOT, '2026-11-05');
ok('还没有文件时读出来是空数组，不抛', Array.isArray(got.items) && got.items.length === 0);

// ---- 三、写读往返 ----
let items = [];
webstore.append(items, mk('a.local', 10));
webstore.append(items, mk('b.local', 20));
webstore.append(items, mk('c.local', 30));
ok('三条都写进去了', items.length === 3);
ok('最新一条在最前面（列表是倒序的）', items[0].host === 'c.local', items.map((x) => x.host).join(','));

const savedOk = webstore.save(ROOT, '2026-11-05', items);
ok('写盘成功', savedOk === true);
ok('文件落在 web-reports/ 下、按日期命名',
    fs.existsSync(path.join(DIR, '2026-11-05.json')),
    path.join(DIR, '2026-11-05.json'));

// ---- 四、重启后还在（新实例读同一个目录） ----
const afterRestart = webstore.load(ROOT, '2026-11-05');
ok('重启后旧记录仍在', afterRestart.items.length === 3, afterRestart.items.length + ' 条');
ok('顺序没有被打乱', afterRestart.items[0].host === 'c.local');

// ---- 五、追加而不是覆盖 ----
const again = webstore.load(ROOT, '2026-11-05').items;
webstore.append(again, mk('d.local', 5));
webstore.save(ROOT, '2026-11-05', again);
const merged = webstore.load(ROOT, '2026-11-05').items;
ok('新记录追加而非覆盖', merged.length === 4, merged.length + ' 条');

// ---- 六、一天一个文件 ----
webstore.save(ROOT, '2026-11-06', [mk('next-day.local')]);
ok('换一天换一个文件', fs.existsSync(path.join(DIR, '2026-11-06.json')));
ok('昨天的文件不被今天的写坏',
    webstore.load(ROOT, '2026-11-05').items.length === 4
    && webstore.load(ROOT, '2026-11-06').items.length === 1);

// ---- 七、单日上限 ----
const many = [];
for (let i = 0; i < 30; i++) webstore.append(many, mk('host' + i + '.local'), 10);
ok('超过上限时保留最新的 10 条', many.length === 10, many.length + ' 条');
ok('保留的是最新的那批', many[0].host === 'host29.local' && many[9].host === 'host20.local',
    many[0].host + ' … ' + many[9].host);

// ---- 八、坏文件不拦启动 ----
fs.writeFileSync(path.join(DIR, '2026-11-07.json'), '{这不是 JSON');
const broken = webstore.load(ROOT, '2026-11-07');
ok('文件内容坏了 → 当作空，不抛', broken.items.length === 0);

// ---- 九、清理旧文件 ----
const oldFile = path.join(DIR, '2020-01-01.json');
fs.writeFileSync(oldFile, '[]');
const t = new Date('2020-01-01T00:00:00Z');
fs.utimesSync(oldFile, t, t);

const keepFile = path.join(DIR, 'not-a-date.txt');
fs.writeFileSync(keepFile, 'x');
fs.utimesSync(keepFile, t, t);

const removed = webstore.purge(ROOT, 14);
ok('超过 14 天的日期文件被删掉', !fs.existsSync(oldFile), removed.join(','));
ok('不是日期命名的文件不碰', fs.existsSync(keepFile));
ok('今天的文件不受影响', fs.existsSync(path.join(DIR, '2026-11-06.json')));

// ---- 十、目录不存在时清理不炸 ----
const emptyRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webstore-empty-'));
let threw = '';
try { webstore.purge(emptyRoot, 14); } catch (e) { threw = e.message; }
ok('目录不存在时清理不抛', threw === '', threw);

// ---- 十一、同一条重发只收一次 ----
//
// 扩展的三个事件可能在同一毫秒决定结算，读到同一份状态，于是同一段观看
// 被 POST 三遍。实测 42 秒的视频在文件里躺了三条，合并后显示 126 秒
const dupList = [];
const same = {
    kind: 'visit', host: 'bilibili.com', title: '某视频',
    category: 'play', seconds: 42, at: '2026-12-05T07:00:46.808Z',
};
webstore.append(dupList, same);
webstore.append(dupList, Object.assign({}, same));
webstore.append(dupList, Object.assign({}, same));
ok('同一条重发（host+at+秒数全同）只留一条', dupList.length === 1, String(dupList.length));

// 只是秒数不同 = 另一段，不能当成重复
webstore.append(dupList, Object.assign({}, same, { seconds: 50 }));
ok('秒数不同算另一段，照收', dupList.length === 2, String(dupList.length));

// 同站不同时刻 = 另一段
webstore.append(dupList, Object.assign({}, same, { at: '2026-12-05T07:02:00.000Z' }));
ok('同一站不同时刻照收', dupList.length === 3, String(dupList.length));

// 旧文件里的重复条目：读的时候清掉
const dupDay = '2026-12-07';
webstore.save(ROOT, dupDay, [
    { kind: 'visit', host: 'bilibili.com', title: 'x', category: 'play', seconds: 42, at: '2026-12-05T07:00:46.808Z' },
    { kind: 'visit', host: 'bilibili.com', title: 'x', category: 'play', seconds: 42, at: '2026-12-05T07:00:46.808Z' },
    { kind: 'visit', host: 'bilibili.com', title: 'x', category: 'play', seconds: 42, at: '2026-12-05T07:00:46.807Z' },
]);
const healed = webstore.load(ROOT, dupDay);
ok('旧文件里的完全重复条目读出来只剩一条（时长不再翻三倍）',
    healed.items.length === 1, String(healed.items.length));

// ---- 收尾 ----
try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (e) { }
try { fs.rmSync(emptyRoot, { recursive: true, force: true }); } catch (e) { }

console.log('\n===== 结果 =====');
let fail = 0;
for (const r of results) {
    console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`);
    if (!r.pass) fail++;
}
console.log(`\n${results.length - fail}/${results.length} 通过`);
process.exit(fail === 0 ? 0 : 1);
