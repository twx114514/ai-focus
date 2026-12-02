// ICS 课表导入的验收（2026-11-22 第 4 条：武大课表接入）
//
// 用户原话给了四种方案（whuapi / whu-mcp / 爬虫 / ICS + 油猴脚本），
// 这里选的是最后一种。理由写在 js/ics.js 头部：前三种都要用户的教务系统
// 密码，这是要发给别人用的工具，收密码省下的只是一次粘贴。
//
// 这个脚本把解析当纯函数测，不需要 .ics 文件、不需要窗口：
//   node .verify/check-ics.js
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const out = [];
const log = (s) => { out.push(s); };
let pass = 0;
let fail = 0;
const ok = (name, cond, extra) => {
    if (cond) { pass += 1; log(`PASS  ${name}${extra ? '  ' + extra : ''}`); }
    else { fail += 1; log(`FAIL  ${name}${extra ? '  ' + extra : ''}`); }
};

const { parseICS, slotOf, weeksOf, mondayOf, parseDate, SLOTS } = require(path.join(ROOT, 'js', 'ics.js'));

/** 拼一份 ics。行间用 CRLF，和真实文件一致 */
const ics = (events) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events, 'END:VCALENDAR'].join('\r\n');

const ev = (fields) => ['BEGIN:VEVENT', ...fields, 'END:VEVENT'];

log('---- 一、节次表：武大作息 13 节 ----');

ok('13 节', SLOTS.length === 13, `实际 ${SLOTS.length}`);
ok('早八 08:00 开课', SLOTS[0].start === '08:00' && SLOTS[0].end === '08:45');
ok('第 2 节 08:50（不是 8:55）', SLOTS[1].start === '08:50', SLOTS[1].start);
ok('第 3 节 09:50（大课间 15 分钟）', SLOTS[2].start === '09:50', SLOTS[2].start);
ok('第 6 节 14:05（下午第一节）', SLOTS[5].start === '14:05', SLOTS[5].start);
ok('第 13 节 20:55 结束', SLOTS[12].start === '20:10' && SLOTS[12].end === '20:55');

const storeSrc = fs.readFileSync(path.join(ROOT, 'js', 'store.js'), 'utf8');
ok('Store 的默认节次表也是 13 节',
    /DEFAULT_SLOTS\s*=\s*\[[\s\S]*?no:\s*13/.test(storeSrc));
ok('Store 里第 2 节也是 08:50', /no:\s*2,\s*start:\s*'08:50'/.test(storeSrc));
ok('没留下旧的 11 节表特征（no: 11, start: 20:50）',
    !/no:\s*11,\s*start:\s*'20:50'/.test(storeSrc));

log('');
log('---- 二、时间 → 节次 ----');

ok('08:00 → 第 1 节', slotOf('08:00') === 1, String(slotOf('08:00')));
ok('08:55 → 第 2 节（落在第 2 节里）', slotOf('08:55') === 2, String(slotOf('08:55')));
ok('10:00 → 第 3 节', slotOf('10:00') === 3, String(slotOf('10:00')));
ok('14:05 → 第 6 节', slotOf('14:05') === 6, String(slotOf('14:05')));
ok('18:30 → 第 11 节', slotOf('18:30') === 11, String(slotOf('18:30')));
ok('结束时间按 end 比：09:35 → 第 2 节', slotOf('09:35', 'end') === 2, String(slotOf('09:35', 'end')));
ok('结束时间按 end 比：11:25 → 第 4 节', slotOf('11:25', 'end') === 4, String(slotOf('11:25', 'end')));
ok('半夜三点对不上任何一节 → null', slotOf('03:00') === null, String(slotOf('03:00')));

log('');
log('---- 三、日期解析与时区 ----');

ok('基本格式', (() => {
    const p = parseDate('20260907T080000');
    return p && p.y === 2026 && p.mo === 9 && p.d === 7 && p.hh === 8;
})());
ok('带 Z 认出是 UTC', parseDate('20260907T080000Z').utc === true);
ok('只有日期 = 全天', parseDate('20260907').allDay === true);
ok('坏格式返回 null', parseDate('not-a-date') === null);
ok('周一归零：周三算回本周一', (() => {
    const d = mondayOf(new Date(2026, 8, 9));   // 2026-09-09 是周三
    return d.getDate() === 7 && d.getMonth() === 8;
})());

log('');
log('---- 四、完整解析：一门正常的课 ----');

const r1 = parseICS(ics(ev([
    'SUMMARY:高等数学A(上)',
    'LOCATION:教三201',
    'DTSTART;TZID=Asia/Shanghai:20260907T080000',
    'DTEND;TZID=Asia/Shanghai:20260907T093500',
    'RRULE:FREQ=WEEKLY;INTERVAL=1;UNTIL=20270110T235959Z',
    'DESCRIPTION:教师：张明',
])), { termStart: '2026-09-07' });

const c1 = r1.courses[0];
ok('解析出 1 门课', r1.courses.length === 1, String(r1.courses.length));
ok('课名', c1 && c1.name === '高等数学A(上)', c1 && c1.name);
ok('周一', c1 && c1.weekday === 1, c1 && String(c1.weekday));
ok('第 1-2 节', c1 && c1.from === 1 && c1.to === 2, c1 && `${c1.from}-${c1.to}`);
ok('地点', c1 && c1.place === '教三201', c1 && c1.place);
ok('教师从 DESCRIPTION 里抠出来', c1 && c1.teacher === '张明', c1 && c1.teacher);
ok('周次覆盖到第 19 周', c1 && /^1-(19|20)$/.test(c1.weeks), c1 && c1.weeks);
ok('正常课没有 warning', r1.warnings.length === 0, JSON.stringify(r1.warnings));

log('');
log('---- 五、单双周 ----');

// 2026-09-15 是第 2 周（termStart 9-07 周一）
const r2 = parseICS(ics(ev([
    'SUMMARY:电路分析基础',
    'DTSTART:20260915T020000Z',       // UTC 02:00 = 北京 10:00
    'DTEND:20260915T032500Z',         // 北京 11:25
    'RRULE:FREQ=WEEKLY;INTERVAL=2',
])), { termStart: '2026-09-07' });

const c2 = r2.courses[0];
ok('UTC 时间换算成北京 10:00 → 第 3 节', c2 && c2.from === 3, c2 && String(c2.from));
ok('结束 11:25 → 第 4 节', c2 && c2.to === 4, c2 && String(c2.to));
ok('第 2 周开始 + 隔周 → 双周', c2 && /双$/.test(c2.weeks), c2 && c2.weeks);

const r3 = parseICS(ics(ev([
    'SUMMARY:体育',
    'DTSTART:20260914T020000Z',       // 2026-09-14 是第 2 周周一？不，是第 2 周周一
    'DTEND:20260914T032500Z',
    'RRULE:FREQ=WEEKLY;INTERVAL=2',
])), { termStart: '2026-09-07' });
ok('单双周算不准时不编数：没有 termStart 就退回每周并给 warning', (() => {
    const r = parseICS(ics(ev([
        'SUMMARY:体育',
        'DTSTART:20260914T020000Z',
        'DTEND:20260914T032500Z',
        'RRULE:FREQ=WEEKLY;INTERVAL=2',
    ])), {});
    return r.courses.length === 1 && !/单|双/.test(r.courses[0].weeks) && r.warnings.length > 0;
})());

log('');
log('---- 六、一个事件挂两天 ----');

const r4 = parseICS(ics(ev([
    'SUMMARY:电路实验',
    'DTSTART:20260915T060500Z',       // 北京 14:05
    'DTEND:20260915T074000Z',         // 北京 15:40
    'RRULE:FREQ=WEEKLY;BYDAY=TU,TH',
])), { termStart: '2026-09-07' });

ok('BYDAY 两个 → 展开成 2 条', r4.courses.length === 2, String(r4.courses.length));
ok('一条周二一条周四',
    r4.courses.map((c) => c.weekday).sort().join(',') === '2,4',
    r4.courses.map((c) => c.weekday).join(','));
ok('两条节次相同（第 6-7 节）',
    r4.courses.every((c) => c.from === 6 && c.to === 7),
    r4.courses.map((c) => `${c.from}-${c.to}`).join(' '));

log('');
log('---- 七、折行（真实文件里长课名一定会折） ----');

const r5 = parseICS([
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'SUMMARY:形势与政策（这门课的名字很长很长，教务系统导出时会',
    ' 在第七十五字节处折行，续行以空格开头',
    'DTSTART;TZID=Asia/Shanghai:20260907T140500',
    'DTEND;TZID=Asia/Shanghai:20260907T154000',
    'END:VEVENT',
    'END:VCALENDAR',
].join('\r\n'), {});

// 课名在 store 里会被截到 40 字，所以这里验「拼上了没有」而不是整句
ok('折行拼回一整句', r5.courses[0] && /第七十五字节处折行，续行以空/.test(r5.courses[0].name),
    r5.courses[0] && r5.courses[0].name);
ok('折行不影响节次', r5.courses[0] && r5.courses[0].from === 6 && r5.courses[0].to === 7);

log('');
log('---- 八、坏输入不该崩 ----');

ok('空字符串', parseICS('', {}).courses.length === 0);
ok('完全不是 ics', parseICS('随便一段文字', {}).courses.length === 0);
ok('全天事件跳过并说明',
    parseICS(ics(ev(['SUMMARY:国庆节', 'DTSTART;VALUE=DATE:20261001'])), {}).warnings.some((w) => /没有具体上课时间/.test(w)));
ok('时间对不上节次的跳过并说明',
    parseICS(ics(ev(['SUMMARY:夜宵', 'DTSTART:20260907T030000', 'DTEND:20260907T040000'])), {})
        .warnings.some((w) => /对不上/.test(w)));
ok('没有 SUMMARY 的事件不产生空课',
    parseICS(ics(ev(['DTSTART:20260907T080000', 'DTEND:20260907T093500'])), {}).courses.length === 0);

log('');
log('---- 九、去重 ----');

const dup = parseICS(ics([
    ...ev(['SUMMARY:大学英语', 'DTSTART:20260908T140500', 'DTEND:20260908T154000']),
    ...ev(['SUMMARY:大学英语', 'DTSTART:20260908T140500', 'DTEND:20260908T154000']),
]), {});
ok('同一门课出现两次 → 只留一条', dup.courses.length === 1, String(dup.courses.length));

log('');
log('---- 十、接线：页面里真的用了这套解析 ----');

const mainSrc = fs.readFileSync(path.join(ROOT, 'js', 'main.js'), 'utf8');
const htmlSrc = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
ok('index.html 引入了 js/ics.js', /<script src="js\/ics\.js"><\/script>/.test(htmlSrc));
ok('有选择文件的入口', /id="tt-ics"/.test(htmlSrc) && /onclick="pickICSFile\(\)"/.test(htmlSrc));
ok('导入走 replaceCourses（覆盖式，和粘贴导入一致）',
    /IcsParse\.parseICS[\s\S]{0,600}Store\.replaceCourses/.test(mainSrc));
// 这句提示现在走 T()，模板里是 {n} 占位符而不是 ${exist} 拼接。
// 断言认的是「有没有这段确认语」，不是它用哪种写法拼出来
ok('已有课程时会先确认再覆盖', /当前已有 \{n\} 门课，导入会整张覆盖/.test(mainSrc));
ok('没填学期起点会明确提示', /没填「学期第一周的周一」，单双周还分不开/.test(mainSrc));
ok('节次上限已改成 13', /id="tt-from" min="1" max="13"/.test(htmlSrc) && /id="tt-to" min="1" max="13"/.test(htmlSrc));

// 网格每个格子必须显式定位。不定位的话，课程块的 grid-row 会让后续节次
// 被自动放置挤到下一行——13 节时第 11 节会掉到第 12 行，最后一行只剩时间标签
ok('空格子写了 grid-row / grid-column',
    /tt-slot" style="grid-row/.test(mainSrc));
ok('时间列也写了 grid-row', /tt-time" style="grid-row/.test(mainSrc));
ok('表头写了 grid-row:1', /tt-th" style="grid-row:1/.test(mainSrc));
ok('网格不再自己滚（否则页面里套滚动区）', !/\.tt-grid \{[^}]*overflow-x: auto/.test(
    fs.readFileSync(path.join(ROOT, 'css', 'theme.css'), 'utf8')));

log('');
log(`TOTAL ${pass + fail}  PASS ${pass}  FAIL ${fail}`);
fs.writeFileSync(path.join(__dirname, 'check-ics.log'), out.join('\n'), 'utf8');
console.log(out.join('\n'));
process.exit(fail === 0 ? 0 : 1);
