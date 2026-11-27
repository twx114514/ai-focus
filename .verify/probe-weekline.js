// 「今日一句」下面那行事实：造四种真实场景，看它写出什么话
const { app, BrowserWindow } = require('electron');
const path = require('path');
app.setPath('userData', path.join(__dirname, '.udata-weekline-' + Date.now()));
const ROOT = path.join(__dirname, '..');

// 今天是 2026-11-26 周四，本周一 = 11-23，daysPassed = 4
function sessions(list) {
    return list.map(([day, minutes, hour], i) => ({
        id: 'w' + i,
        day,
        startedAt: new Date(day + 'T' + String(hour).padStart(2, '0') + ':00:00').toISOString(),
        endedAt: new Date(day + 'T' + String(hour).padStart(2, '0') + ':00:00').toISOString(),
        task: '测试',
        plannedMin: minutes,
        minutes,
        distractions: 0,
        aborted: false,
    }));
}

const CASES = [
    { name: '本周一条都没有', list: [] },
    { name: '本周 3 天共 130 分（缺周三）', list: [['2026-11-23', 40, 20], ['2026-11-24', 60, 21], ['2026-11-26', 30, 9]] },
    { name: '本周 4 天全勤共 200 分', list: [['2026-11-23', 50, 20], ['2026-11-24', 50, 21], ['2026-11-25', 50, 20], ['2026-11-26', 50, 9]] },
    { name: '上周同期 60 分 → 本周 90 分', list: [['2026-11-17', 60, 20], ['2026-11-23', 30, 20], ['2026-11-26', 60, 21]] },
];

app.whenReady().then(async () => {
    const w = new BrowserWindow({ show: false, width: 1100, height: 760 });
    await w.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1500));

    for (const c of CASES) {
        const out = await w.webContents.executeJavaScript(`(function(){
            Store.data.sessions = ${JSON.stringify(sessions(c.list))};
            const r = Store.weekLine();
            return { days: r.days, dur: r.dur, sub: r.sub, tone: r.tone };
        })()`);
        console.log(c.name);
        console.log('   ' + out.days + ' 天 / ' + out.dur + '　｜　' + out.sub);
    }

    // 真渲染一遍，看 DOM 里写成了什么
    const dom = await w.webContents.executeJavaScript(`(function(){
        Store.data.sessions = ${JSON.stringify(sessions(CASES[1].list))};
        renderAll();
        return {
            quote: document.getElementById('quote-box').textContent.trim(),
            main: document.getElementById('quote-week-days').textContent + ' 天 / '
                + document.getElementById('quote-week-dur').textContent,
            sub: document.getElementById('quote-week-sub').textContent,
        };
    })()`);
    console.log('\nDOM 渲染：');
    console.log('   语录：' + dom.quote);
    console.log('   事实：' + dom.main + '　｜　' + dom.sub);

    app.exit(0);
}).catch((e) => { console.error(e && e.stack || e); app.exit(3); });
