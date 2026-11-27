// 用打包后的 asar 里的 store.js 导一次 CSV，确认打进去的是修好的版本
const { app, BrowserWindow } = require('electron');
const path = require('path');
app.setPath('userData', path.join(__dirname, '.udata-packcsv-' + Date.now()));
const ASAR = path.join(__dirname, '..', 'dist', 'AI-Focus-win32-x64', 'resources', 'app.asar');

app.whenReady().then(async () => {
    const w = new BrowserWindow({ show: false });
    await w.loadFile(path.join(ASAR, 'index.html'));
    await new Promise((r) => setTimeout(r, 2000));
    console.log('title=' + (await w.webContents.executeJavaScript('document.title')));
    console.log('hasStore=' + (await w.webContents.executeJavaScript('typeof Store')));
    const out = await w.webContents.executeJavaScript(`(function(){
        localStorage.setItem('luojiaStoreV2', JSON.stringify({
            version: 2,
            sessions: [{ id: 'p1', day: '2026-11-26', startedAt: new Date(2026,10,26,0,42,45).toISOString(),
                endedAt: new Date(2026,10,26,1,12,45).toISOString(), task: '带,逗号的任务',
                plannedMin: 30, minutes: 30, distractions: 1, aborted: false }],
            tasks: [], distractions: [], commitments: [], reviews: [], notes: [],
            todayPlan: { day: '', ids: [] }, timetable: { slots: [], courses: [] }, settings: {}
        }));
        try {
            Store.load();
            const csv = Store.exportCSV();
            return {
            bytes: Array.from(new TextEncoder().encode(csv.slice(0, 3))),
            crlf: (csv.match(/\\r\\n/g) || []).length,
            bareLF: (csv.match(/(?<!\\r)\\n/g) || []).length,
            row: csv.split('\\r\\n')[1] || '',
            };
        } catch (e) { return { err: String(e && e.stack || e) }; }
    })()`);
    console.log(JSON.stringify(out, null, 2));
    app.exit(0);
}).catch((e) => { console.error(e && e.stack || e); app.exit(3); });
