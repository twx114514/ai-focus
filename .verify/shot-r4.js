// 第四轮的视觉确认：13 节画满 + 翻周条 + 单双周。
// 产物在 .verify/shots/r4-*.png
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'shots');

app.whenReady().then(async () => {
    const win = new BrowserWindow({
        width: 1280, height: 1500, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true,
            backgroundThrottling: false,
        },
    });

    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1500));
    if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

    // 用户截图里那套课，原样复现（信号与系统是单周）
    await win.webContents.executeJavaScript(`(function(){
        document.getElementById('stayup-modal').style.display = 'none';
        // 上次跑测试可能把深色存进了 userData，先强制回浅色
        Store.settings.dayNight = 'day';
        Store.settings.nightMode = false;
        applyTheme();
        const btn = [...document.querySelectorAll('.nav-btn')].find((b) => /课程表/.test(b.textContent));
        switchTab('tab-timetable', btn);

        // 把这周设成第 3 周：这样正好能看出单周课在有/没有之间翻
        const d = new Date();
        const wd = (d.getDay() + 6) % 7;
        const mon = new Date(d.getFullYear(), d.getMonth(), d.getDate() - wd - 14);
        const p = (n) => String(n).padStart(2, '0');
        Store.setTermStart(mon.getFullYear() + '-' + p(mon.getMonth() + 1) + '-' + p(mon.getDate()));

        Store.replaceCourses([
            { name:'高等数学', weekday:1, from:1, to:2, place:'教三201', weeks:'1-16' },
            { name:'大学物理', weekday:1, from:3, to:4, place:'教三105', weeks:'1-16' },
            { name:'电路分析', weekday:2, from:1, to:2, place:'教一302', weeks:'1-16' },
            { name:'线性代数', weekday:2, from:5, to:6, place:'教三108', weeks:'1-8' },
            { name:'大学英语', weekday:3, from:3, to:4, place:'外语楼201', weeks:'1-16' },
            { name:'信号与系统', weekday:4, from:1, to:2, place:'教二210', weeks:'1-16单' },
            { name:'电路实验', weekday:5, from:5, to:8, place:'实验楼B203', weeks:'3-14' },
        ]);
        ttViewWeek = null;
        renderTimetable();
        return document.querySelectorAll('#tt-grid .tt-course').length;
    })()`);
    await new Promise((r) => setTimeout(r, 600));
    await win.webContents.executeJavaScript("document.querySelector('.main-content').scrollTop = 0; true");
    await new Promise((r) => setTimeout(r, 700));
    let img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'r4-timetable.png'), img.toPNG());

    // 翻到下一周（第 4 周）：单周的「信号与系统」应该消失
    await win.webContents.executeJavaScript('ttShiftWeek(1); true');
    await new Promise((r) => setTimeout(r, 600));
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'r4-week-next.png'), img.toPNG());

    // 深色
    await win.webContents.executeJavaScript(`(function(){
        Store.settings.dayNight = 'night';
        Store.settings.nightMode = true;
        applyTheme();
        return true;
    })()`);
    await new Promise((r) => setTimeout(r, 1200));
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'r4-week-dark.png'), img.toPNG());

    console.log('shots done');
    app.exit(0);
}).catch((e) => {
    console.error(e);
    app.exit(1);
});
