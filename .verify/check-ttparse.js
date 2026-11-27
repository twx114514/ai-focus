// 粘贴解析验证：教务系统复制出来的真实形态能不能吃进去。
// 这个脚本不需要开窗口——解析器是纯函数，直接 require 就能跑：
//   node .verify/check-ttparse.js
const path = require('path');
const P = require(path.join(__dirname, '..', 'js', 'ttparse.js'));

const results = [];
const ok = (name, pass, extra) => results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });
const parse = (t) => P.parse(t, {});

// ---- 1. 武大老教务的方括号标签式（升级后仍然是最可能复制出来的形态）----
const a = parse([
    '高等数学(上)\t\t[01-16周][星期一][第1-2节][文理学部教三楼201]\t张伟',
    '大学物理\t\t[01-16周][星期三][第3-4节][文理学部教二楼105]\t李娜',
    '电路实验\t\t[03-14周][星期五][第5-8节][工学部实验楼B203]\t',
].join('\n'));
ok('方括号式：三门课全认出来', a.courses.length === 3, a.courses.map((c) => c.name).join('/'));
ok('方括号式：课名没有被方括号污染', a.courses[0] && a.courses[0].name === '高等数学(上)',
    a.courses[0] && a.courses[0].name);
ok('方括号式：星期、节次对',
    a.courses[0] && a.courses[0].weekday === 1 && a.courses[0].from === 1 && a.courses[0].to === 2,
    a.courses[0] && `${a.courses[0].weekday} ${a.courses[0].from}-${a.courses[0].to}`);
ok('方括号式：周次认成 1-16', a.courses[0] && a.courses[0].weeks === '1-16',
    a.courses[0] && a.courses[0].weeks);
ok('方括号式：地点认出来', a.courses[0] && /教三楼201/.test(a.courses[0].place),
    a.courses[0] && a.courses[0].place);
ok('方括号式：教师认出来', a.courses[0] && a.courses[0].teacher === '张伟',
    a.courses[0] && a.courses[0].teacher);
ok('方括号式：连上四节（5-8）', a.courses[2] && a.courses[2].from === 5 && a.courses[2].to === 8,
    a.courses[2] && `${a.courses[2].from}-${a.courses[2].to}`);

// ---- 2. tab 列式：课程名 星期 节次 地点 教师 周次 ----
const b = parse([
    '高等数学\t周一\t1-2\t教三201\t张伟\t1-16周',
    '大学英语\t周三\t3-4\t外语楼201\t\t1-16周(单)',
].join('\n'));
ok('tab 列式：两门都认出来', b.courses.length === 2, b.courses.map((c) => c.name).join('/'));
ok('tab 列式：单周标记没丢', b.courses[1] && b.courses[1].weeks === '1-16单',
    b.courses[1] && b.courses[1].weeks);

// ---- 3. 竖排块：一门课摊成四行（手机 App 复制就是这样）----
const c = parse([
    '线性代数',
    '星期二 第5-6节',
    '教三楼108',
    '赵敏',
    '概率论与数理统计',
    '星期四 第1-2节',
    '教二楼210',
].join('\n'));
ok('竖排块：两门课都认出来', c.courses.length === 2, c.courses.map((x) => x.name).join('/'));
ok('竖排块：课名没串到地点', c.courses[0] && /线性代数/.test(c.courses[0].name),
    c.courses[0] && c.courses[0].name);
ok('竖排块：地点归位', c.courses[0] && /108/.test(c.courses[0].place),
    c.courses[0] && c.courses[0].place);
ok('竖排块：节次对', c.courses[1] && c.courses[1].weekday === 4 && c.courses[1].from === 1,
    c.courses[1] && `${c.courses[1].weekday} ${c.courses[1].from}`);

// ---- 4. 自然语言一行 ----
const d = parse('周一 第3-4节 信号与系统 教二210 陈刚');
ok('自然语言：一门课认出来', d.courses.length === 1, d.courses.length);
ok('自然语言：课名、星期、节次都对',
    d.courses[0] && /信号与系统/.test(d.courses[0].name) && d.courses[0].weekday === 1 && d.courses[0].from === 3,
    d.courses[0] && `${d.courses[0].name}|${d.courses[0].weekday}|${d.courses[0].from}`);

// ---- 5. 网格：整页课表复制 ----
const gridText = [
    '节次\t星期一\t星期二\t星期三\t星期四\t星期五',
    '第1-2节\t高等数学\t\t大学物理\t\t',
    '\t教三201\t\t教二105\t\t',
    '第3-4节\t\t电路分析\t\t\t大学英语',
    '\t\t教一302\t\t\t外语楼201',
].join('\n');
const e = parse(gridText);
ok('网格：认出 4 门课', e.courses.length === 4, e.courses.map((x) => x.name).join('/'));
ok('网格：模式判定是 grid', e.mode === 'grid', e.mode);
ok('网格：星期按列对齐（高等数学在周一）',
    e.courses.some((x) => /高等数学/.test(x.name) && x.weekday === 1),
    e.courses.map((x) => `${x.name}@${x.weekday}`).join(','));
ok('网格：大学物理在周三', e.courses.some((x) => /大学物理/.test(x.name) && x.weekday === 3),
    e.courses.map((x) => `${x.name}@${x.weekday}`).join(','));
ok('网格：续行的地点并回同一门课',
    e.courses.some((x) => /高等数学/.test(x.name) && /201/.test(x.place)),
    e.courses.filter((x) => /高等数学/.test(x.name)).map((x) => x.place).join('|'));

// ---- 6. 全角数字与全角括号 ----
const f = parse('高等数学\t星期一\t第１－２节\t教三２０１\t１-１６周');
ok('全角数字能认', f.courses.length === 1 && f.courses[0].from === 1 && f.courses[0].to === 2,
    f.courses[0] && `${f.courses[0].from}-${f.courses[0].to}`);
ok('全角周次能认成 1-16', f.courses[0] && f.courses[0].weeks === '1-16',
    f.courses[0] && f.courses[0].weeks);

// ---- 7. 裸区间不误伤教室号 ----
const g = parse('体育\t星期一\t7-8\t体育馆');
ok('裸区间 7-8 认成节次', g.courses[0] && g.courses[0].from === 7 && g.courses[0].to === 8,
    g.courses[0] && `${g.courses[0].from}-${g.courses[0].to}`);
const g2 = parse('高等数学\t星期一\t1-2节\t教三201');
ok('教室号 201 没被当成节次', g2.courses[0] && g2.courses[0].to === 2,
    g2.courses[0] && `${g2.courses[0].from}-${g2.courses[0].to}`);

// ---- 8. 垃圾行不吞课 ----
const h = parse([
    '说明：本课表仅作参考，以教务系统为准',
    '高等数学\t周一\t1-2\t教三201',
    '<<返回上一页>>',
].join('\n'));
ok('垃圾行不影响后面的课表', h.courses.length === 1 && /高等数学/.test(h.courses[0].name),
    h.courses.map((x) => x.name).join('/'));

// ---- 9. 同一门课一周上两次，不能被去重掉 ----
const i2 = parse([
    '高等数学\t周一\t1-2\t教三201',
    '高等数学\t周三\t1-2\t教三201',
].join('\n'));
ok('同一门课两个时段都保留（去重不能按课名）', i2.courses.length === 2,
    i2.courses.map((x) => `${x.weekday}`).join('/'));

// ---- 10. 重复的完全一样的行要去掉 ----
const j = parse([
    '高等数学\t周一\t1-2\t教三201',
    '高等数学\t周一\t1-2\t教三201',
].join('\n'));
ok('完全重复的行只留一条', j.courses.length === 1, j.courses.length);

// ---- 11. 时间写法 ----
const k = parse('高等数学\t星期一\t08:00-09:35\t教三201');
ok('时间写法 08:00-09:35 换算成第 1-2 节',
    k.courses[0] && k.courses[0].from === 1 && k.courses[0].to === 2,
    k.courses[0] && `${k.courses[0].from}-${k.courses[0].to}`);

// ---- 12. 认不出的行要如实上报，不能静默吞掉 ----
const m = parse([
    '高等数学\t周一\t1-2',
    '随机乱码行一',
    '随机乱码行二',
    '随机乱码行三',
].join('\n'));
ok('认不出的行进 failed 列表', m.failed.length >= 2, m.failed.join(' | '));
ok('认不出的行不影响已认出的课', m.courses.length === 1 && /高等数学/.test(m.courses[0].name),
    m.courses.map((c) => c.name).join('/'));

const pass = results.filter((r) => r.pass).length;
console.log('');
results.forEach((r) => {
    console.log((r.pass ? 'PASS  ' : 'FAIL  ') + r.name);
    if (r.extra) console.log('      ' + r.extra);
});
console.log(`\n${pass}/${results.length} 通过`);
process.exit(pass === results.length ? 0 : 1);
