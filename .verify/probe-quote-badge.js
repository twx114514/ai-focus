// 「全部成就」弹窗：浅色主题下的可读性 + 打开后「今日一句」卡有没有被拉高
// 只读：不改任何文件，只看 DOM 状态并截图
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-qb-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1180, height: 820, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true, backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1500));
    const js = (c) => win.webContents.executeJavaScript(c);

    await js(`(function(){
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display = 'none';
        Store.settings.dayNight = 'day'; if (typeof applyTheme === 'function') applyTheme();
        switchTab('tab-module5');
        window.scrollTo(0, 0);
        return 1;
    })()`);
    await new Promise((r) => setTimeout(r, 500));

    const snap = () => js(`(function(){
        const box = document.getElementById('quote-box');
        const card = box.closest('.card');
        const br = box.getBoundingClientRect();
        const modal = document.getElementById('global-modal');
        return {
            quote: box.textContent.trim(),
            boxRect: [Math.round(br.x), Math.round(br.y), Math.round(br.width), Math.round(br.height)],
            cardH: Math.round(card.getBoundingClientRect().height),
            modalOpen: getComputedStyle(modal).display !== 'none',
            rows: document.querySelectorAll('#modal-body .badge-row').length,
            title: document.getElementById('modal-title').textContent.trim(),
        };
    })()`);

    console.log('BEFORE', JSON.stringify(await snap()));
    fs.writeFileSync(path.join(__dirname, 'shots', 'qa-before.png'), (await win.capturePage()).toPNG());

    await js(`document.querySelector('.badge-book-entry').click()`);
    await new Promise((r) => setTimeout(r, 600));
    console.log('AFTER ', JSON.stringify(await snap()));
    fs.writeFileSync(path.join(__dirname, 'shots', 'qa-after.png'), (await win.capturePage()).toPNG());

    app.quit();
});
