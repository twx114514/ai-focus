// check-export.js —— 导出通道验收（第 17 轮）
//
// 起因：用户在 Excel 里打开导出的 CSV，看到 A 列全是 ########。
// 那一条是 Excel 列宽，不是数据坏；但顺手查出了几个真的是问题：
//   · 时间列同一份文件里混着 23:15:31 和 0:42:45（小时没补零）
//   · 行尾是裸 LF，Excel / WPS 某些版本会把整份读成一行
//   · 任务名里的换行会把一条记录拆成两行
//   · 课表脚本那边的 CSV 完全没做引号转义，课名带逗号就整列错位
// 这个脚本盯的就是这些字节层面的东西，不测"好不好看"。
const { app, BrowserWindow } = require('electron');
const path = require('path');

app.setPath('userData', path.join(__dirname, '.udata-export-' + Date.now()));
const ROOT = path.join(__dirname, '..');

const results = [];
const ok = (name, pass, detail = '') => {
    results.push({ name, pass, detail });
    console.log((pass ? '  ok   ' : '  FAIL ') + name + (detail ? '   [' + detail + ']' : ''));
};

app.whenReady().then(async () => {
    const w = new BrowserWindow({ show: false, width: 1280, height: 900 });
    await w.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1500));

    const r = await w.webContents.executeJavaScript(`(function(){
        const iso = (y, m, d, h, mi, s) => new Date(y, m - 1, d, h, mi, s).toISOString();
        localStorage.setItem('luojiaStoreV2', JSON.stringify({
            version: 2,
            sessions: [
                { id: 's1', day: '2026-11-26', startedAt: iso(2026,11,26,9,5,3),  endedAt: iso(2026,11,26,9,30,3),  task: '高等数学 第3章, 极限', plannedMin: 25, minutes: 25, distractions: 0, aborted: false },
                { id: 's2', day: '2026-11-26', startedAt: iso(2026,11,26,21,40,0), endedAt: iso(2026,11,26,21,52,0), task: '读《电路》"戴维南定理"', plannedMin: 45, minutes: 12, distractions: 2, aborted: true, reason: '困了' },
                { id: 's3', day: '2026-11-26', startedAt: iso(2026,11,26,0,42,45), endedAt: iso(2026,11,26,1,12,45), task: '写实验报告\\n第二部分', plannedMin: 30, minutes: 30, distractions: 1, aborted: false },
                { id: 's4', day: '2026-11-27', startedAt: iso(2026,11,27,8,0,0),   endedAt: iso(2026,11,27,8,0,0),   task: '崩溃前那场', plannedMin: 25, minutes: 0, distractions: 0, aborted: true, recovered: true },
                { id: 's5', day: '2026-11-27', startedAt: '', endedAt: '', task: '时间字段坏掉的旧记录', plannedMin: 0, minutes: 7, distractions: 0, aborted: false }
            ],
            tasks: [], distractions: [], commitments: [], reviews: [], notes: [],
            todayPlan: { day: '', ids: [] },
            timetable: { slots: [], courses: [] },
            settings: {}
        }));
        Store.load();

        const csv = Store.exportCSV();
        const bytes = Array.from(new TextEncoder().encode(csv.slice(0, 4)));
        const body = csv.replace(/^\\uFEFF/, '');
        const lines = body.split('\\r\\n');

        const backup = Store.exportJSON();
        const before = Store.data.sessions.length;
        let rtCount = null, rtErr = '';
        try { Store.importJSON(backup, { merge: false }); rtCount = Store.data.sessions.length; }
        catch (e) { rtErr = String(e.message || e); }

        let tt = '';
        try { tt = buildTtFetchScript(); } catch (e) { tt = 'ERR:' + e.message; }

        return {
            csv, bytes, lineCount: lines.length, head: lines[0], rows: lines.slice(1),
            stamp: typeof fileStamp === 'function' ? fileStamp() : null,
            bareLF: (body.match(/(?<!\\r)\\n/g) || []).length,
            crlf: (body.match(/\\r\\n/g) || []).length,
            backupLen: backup.length, before, rtCount, rtErr,
            hasKey: /apiKey|sk-|Bearer/i.test(backup),
            tt
        };
    })()`);

    console.log('\n---- 导出的 CSV ----');
    r.rows.forEach((l, i) => console.log('  ' + String(i + 1).padStart(2) + ' |' + l));
    console.log('  行数=' + r.lineCount + ' CRLF=' + r.crlf + ' 裸LF=' + r.bareLF + '\n');

    // ---------------- 1. 文件级 ----------------
    ok('文件头是 UTF-8 BOM（EF BB BF），Excel 打开中文不乱码',
        r.bytes[0] === 0xEF && r.bytes[1] === 0xBB && r.bytes[2] === 0xBF,
        r.bytes.map((b) => b.toString(16)).join(' '));

    ok('行尾全是 CRLF，一个裸 LF 都没有',
        r.bareLF === 0 && r.crlf === r.lineCount - 1,
        'CRLF=' + r.crlf + ' 裸LF=' + r.bareLF);

    ok('5 条记录导成 5 行（任务名里的换行没把一条拆成两条）',
        r.lineCount === 6, '实际 ' + r.lineCount + ' 行');

    ok('表头 8 列，最后一列是「中断原因」',
        r.head.split(',').length === 8 && /日期/.test(r.head) && /中断原因$/.test(r.head), r.head);

    // ---------------- 2. 转义 ----------------
    // 按 CSV 规矩解一行：引号里的逗号不是分隔符，"" 是一个字面双引号。
    // 用 split(',') 数列是错的——那正是这条断言第一版假失败的原因
    const parseLine = (line) => {
        const out = [];
        let cur = '', q = false;
        for (let i = 0; i < line.length; i++) {
            const c = line[i];
            if (q) {
                if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
                else if (c === '"') q = false;
                else cur += c;
            } else if (c === '"') q = true;
            else if (c === ',') { out.push(cur); cur = ''; }
            else cur += c;
        }
        out.push(cur);
        return out;
    };

    const row1 = r.rows[0] || '';
    const c1 = parseLine(row1);
    ok('任务名带逗号时整格加引号，逗号没把列顶开',
        row1.indexOf('"高等数学 第3章, 极限"') >= 0
        && c1.length === 8 && c1[2] === '高等数学 第3章, 极限',
        '解析出 ' + c1.length + ' 列：' + JSON.stringify(c1));

    const row2 = r.rows[1] || '';
    ok('任务名带双引号时转成两个双引号（Excel 的规矩）',
        row2.indexOf('"读《电路》""戴维南定理"""') >= 0, row2);

    ok('每一行都恰好 8 列（没有哪条把后面的列挤歪）',
        r.rows.every((l) => parseLine(l).length === 8),
        r.rows.map((l) => parseLine(l).length).join(' '));

    // ---------------- 3. 时间 ----------------
    ok('9 点 5 分写成 09:05:03（两位，不写成 9:05:03）',
        /\b09:05:03\b/.test(row1), row1);

    // 注意这条不构成"修好了 bug"的证据：改前的 toLocaleTimeString('zh-CN')
    // 本来就补零，Excel 显示成 0:42:45 是它自己的 h:mm:ss 格式。
    // 这条只保证"以后谁改这段，输出不能退化成一位数"
    ok('凌晨 0 点仍然是 00:42:45（两位零），不退化成 0:42:45',
        r.rows[2].indexOf('00:42:45') >= 0, r.rows[2]);

    ok('时间字段是空的记录不报错、该格留空',
        r.rows[4] && r.rows[4].split(',')[1] === '', r.rows[4]);

    // ---------------- 4. 中断三态 + 中断原因 ----------------
    ok('没中断写「否」', /,否,/.test(row1), row1);
    ok('主动中断写「是」', /,是,/.test(row2), row2);
    ok('崩溃回收写「异常退出」，不跟主动中断混成一个「是」',
        /,异常退出,/.test(r.rows[3]), r.rows[3]);
    // 第 20 轮：中断原因单独一列，看板上的「中断归因」现在能在表里核对了
    ok('中断原因写进最后一列', parseLine(row2)[7] === '困了', JSON.stringify(parseLine(row2)));
    ok('没中断的记录，原因列留空而不是写 0 或「无」', parseLine(row1)[7] === '', JSON.stringify(parseLine(row1)[7]));
    ok('中断但没选原因时也留空（不编一个原因出来）',
        parseLine(r.rows[3])[7] === '' && parseLine(r.rows[3])[6] === '异常退出',
        JSON.stringify(parseLine(r.rows[3])));

    // ---------------- 4.5 文件名带时分 ----------------
    // 同一天导两次，原来的文件名一模一样，系统只能加「(1)」；带时分才分得清
    ok('导出文件名带时分（同一天导两次不会同名）',
        typeof r.stamp === 'string' && /^\d{4}-\d{2}-\d{2}_\d{4}$/.test(r.stamp), String(r.stamp));

    // ---------------- 5. JSON 备份 ----------------
    ok('JSON 能原样导回去（导出→导入，条数不变）',
        r.rtCount === r.before, '导入前 ' + r.before + ' 条，导入后 ' + r.rtCount + ' 条 ' + r.rtErr);
    ok('备份里没有 API Key', r.hasKey === false, r.hasKey ? '疑似含密钥' : '干净');

    // ---------------- 6. 课表脚本里的 CSV ----------------
    ok('课表脚本不再裸 join(",")', r.tt.indexOf('lines.push(csvLine(') >= 0, '');
    const def = (r.tt.match(/const csvCell = v => \{[\s\S]*?const csvLine = arr => arr\.map\(csvCell\)\.join\(","\);/) || [''])[0];
    ok('课表脚本里带 csvCell 定义（能单独抽出来验）', def.length > 60, '长度 ' + def.length);
    if (def) {
        const run = (arr) => new Function(def + '\nreturn csvLine(' + JSON.stringify(arr) + ');')();
        ok('课名带逗号 → 加引号', run(['高数, 强化', '1', '教室']).indexOf('"高数, 强化"') === 0, run(['高数, 强化', '1', '教室']));
        ok('课名带双引号 → 转义', run(['a"b']).indexOf('"a""b"') === 0, run(['a"b']));
        ok('课名带换行 → 压成空格（否则一行课表会断成两行）', run(['x\ny']) === 'x y', run(['x\ny']));
        ok('普通行不加多余的引号', run(['高数', '1', '2', '教三201', '张伟', '1-8']) === '高数,1,2,教三201,张伟,1-8', run(['高数', '1', '2', '教三201', '张伟', '1-8']));
    }

    // ---------------- 7. 分享海报（第三条导出通道） ----------------
    // 它走的是 canvas.toBlob，和 CSV/JSON 完全两套代码。只验"画得出来、出的图不是空的"，
    // 版式好不好看是截图该管的事
    const poster = await w.webContents.executeJavaScript(`(function(){
        const s = Store.data.sessions.find((x) => !x.aborted && x.minutes > 0) || Store.data.sessions[0];
        try {
            const c = drawPosterCanvas(s);
            return new Promise((res) => c.toBlob((b) => res({
                ok: true, w: c.width, h: c.height,
                size: b ? b.size : 0, type: b ? b.type : '',
            }), 'image/png'));
        } catch (e) { return { ok: false, err: String(e.message || e) }; }
    })()`);
    ok('分享海报画得出来，不抛异常', poster.ok === true, poster.err || '');
    ok('海报尺寸 750×1334（手机竖屏）', poster.w === 750 && poster.h === 1334, poster.w + '×' + poster.h);
    ok('海报出的是非空 PNG', poster.type === 'image/png' && poster.size > 10000,
        poster.type + ' ' + Math.round((poster.size || 0) / 1024) + ' KB');

    const pass = results.filter((x) => x.pass).length;    console.log('\nTOTAL ' + pass + '/' + results.length);
    app.exit(pass === results.length ? 0 : 1);
}).catch((e) => { console.error(e && e.stack || e); app.exit(3); });
