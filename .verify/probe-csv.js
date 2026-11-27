// 把真实导出的 CSV 落盘，检查字节层面：BOM、行尾、引号、时间格式
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

app.setPath('userData', path.join(__dirname, '.udata-csv-' + Date.now()));

app.whenReady().then(async () => {
    const w = new BrowserWindow({ show: false, width: 1280, height: 900 });
    await w.loadFile(path.join(__dirname, '..', 'index.html'));
    await new Promise((r) => setTimeout(r, 2000));

    const out = await w.webContents.executeJavaScript(`(function(){
        // 造几条典型记录：带逗号的、带引号的、带换行的、深夜跨天的
        localStorage.setItem('luojiaStoreV2', JSON.stringify({
            version: 2,
            sessions: [
                { id: 'a1', day: '2026-11-26', startedAt: new Date(2026, 10, 26, 9, 5, 3).toISOString(), endedAt: new Date(2026, 10, 26, 9, 30, 3).toISOString(), task: '高等数学 第3章, 极限', plannedMin: 25, minutes: 25, distractions: 0, aborted: false },
                { id: 'a2', day: '2026-11-26', startedAt: new Date(2026, 10, 26, 21, 40, 0).toISOString(), endedAt: new Date(2026, 10, 26, 21, 52, 0).toISOString(), task: '读《电路》"戴维南定理"', plannedMin: 45, minutes: 12, distractions: 2, aborted: true },
                { id: 'a3', day: '2026-11-26', startedAt: new Date(2026, 10, 26, 23, 59, 0).toISOString(), endedAt: new Date(2026, 10, 27, 0, 29, 0).toISOString(), task: '写实验报告\\n第二部分', plannedMin: 30, minutes: 30, distractions: 1, aborted: false }
            ],
            tasks: [], distractions: [], commitments: [], reviews: [], notes: [],
            todayPlan: { day: '', ids: [] },
            timetable: { slots: [], courses: [] },
            settings: {}
        }));
        Store.load();
        return Store.exportCSV();
    })()`);

    fs.writeFileSync(path.join(__dirname, 'csv-out.csv'), out, 'utf8');
    console.log('---- 原文（| 标行尾）----');
    console.log(out.split('\n').map((l, i) => String(i).padStart(2) + ' |' + l).join('\n'));
    console.log('---- 字节头 ----');
    const buf = fs.readFileSync(path.join(__dirname, 'csv-out.csv'));
    console.log('前 8 字节：' + [...buf.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join(' '));
    console.log('CRLF 数：' + (buf.toString('binary').match(/\r\n/g) || []).length
        + '　裸 LF 数：' + (buf.toString('binary').match(/(?<!\r)\n/g) || []).length);
    app.exit(0);
}).catch((e) => { console.error(e && e.stack || e); app.exit(3); });
