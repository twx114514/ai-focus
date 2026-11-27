const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

const EDUTEXT = [
    '高等数学(上)\t[01-16周][星期一][第1-2节][教三楼201]\t张伟',
    '大学物理\t[01-16周][星期三][第3-4节][教二楼105]\t李娜',
    '电路分析\t[01-16周][星期二][第1-2节][教一302]\t王强',
    '线性代数\t[01-08周][星期二][第5-6节][教三楼108]\t赵敏',
    '大学英语\t[01-16周][星期三][第3-4节][外语楼201]\t',
    '信号与系统\t[01-16周][星期四][第1-2节][教二210]\t陈刚',
    '电路实验\t[03-14周][星期五][第5-8节][实验楼B203]\t',
].join('\n');

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-shot5-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);
    const win = new BrowserWindow({
        width: 1280, height: 1000, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            // 隐藏窗口不加 offscreen 抓到的永远是第一帧，改成 offscreen 才会真渲染
            offscreen: true,
            backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1200));
    const js = (c) => win.webContents.executeJavaScript(c);

    const state = await js(`(function(){
        window.confirm = function(){ return true; };
        // 深夜里应用会弹"子时已到"，它会盖住整页，截图前先关掉
        // 30 秒心跳会反复弹「子时已到」，光 hide 没用——把今天标记成已弹过
        Store.settings.stayupDay = Store.todayKey();
        Store.save();
        // 先强制浅色，深色那张单独拍
        Store.settings.dayNight = 'day';
        Store.settings.nightMode = false;
        if (typeof applyTheme === 'function') applyTheme();
        const sm = document.getElementById('stayup-modal');
        if (sm) sm.style.display = 'none';
        const btn = [...document.querySelectorAll('.nav-btn')].find((b) => /课程表/.test(b.textContent));
        switchTab('tab-timetable', btn);
        Store.replaceCourses([]);
        renderTimetable();
        document.getElementById('tt-paste').value = ${JSON.stringify(EDUTEXT)};
        previewTimetableText();
        return {
            pane: (document.querySelector('.tab-pane.active') || {}).id,
            rows: document.querySelectorAll('#tt-preview-list .tt-preview-row').length,
            shown: getComputedStyle(document.getElementById('tt-preview')).display,
        };
    })()`);
    console.log('STATE', JSON.stringify(state));
    await new Promise((r) => setTimeout(r, 400));

    // 滚到预览区
    await js(`document.getElementById('tt-preview').scrollIntoView({ block: 'center' }); 1`);
    await new Promise((r) => setTimeout(r, 400));
    let img = await win.capturePage();
    fs.writeFileSync(path.join(__dirname, '20-tt-paste-preview.png'), img.toPNG());

    // 深色主题再来一张
    await js(`(function(){
        Store.settings.dayNight = 'night';
        Store.settings.nightMode = true;
        if (typeof applyTheme === 'function') applyTheme();
        return 1;
    })()`);
    await new Promise((r) => setTimeout(r, 500));
    await js(`document.getElementById('tt-preview').scrollIntoView({ block: 'center' }); 1`);
    await new Promise((r) => setTimeout(r, 300));
    img = await win.capturePage();
    fs.writeFileSync(path.join(__dirname, '21-tt-paste-preview-night.png'), img.toPNG());

    console.log('shots done');
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
    app.exit(0);
});
