// 一次性工具：把「今天已弹过熬夜提醒」的标记清掉。
//
// 为什么需要：打包后的冒烟测试在 23:04 启动了真实应用，真实数据目录里
// settings.stayupDay 被写成 2026-11-25。不清掉的话，用户今晚再打开应用
// 不会弹熬夜提醒——等于把要验证的那条功能亲手用掉了一次。
//
// 只改这一个字段，写完立刻刷盘退出（要赶在 30 秒心跳之前，否则又会被写回今天）。
const { app, BrowserWindow } = require('electron');
const path = require('path');

// 这次的脚本放在 .verify/ 里，app 名不会自动取到 package.json，
// 必须手动指到打包版同一个数据目录，否则会写到 %APPDATA%/Electron
app.setPath('userData', path.join(app.getPath('appData'), 'ai-focus'));

app.whenReady().then(async () => {
    const win = new BrowserWindow({
        width: 900, height: 700, show: false,
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            preload: path.join(__dirname, '..', 'preload.js'),
            backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(__dirname, '..', 'index.html'));
    await new Promise((r) => setTimeout(r, 1200));

    const res = await win.webContents.executeJavaScript(`(function(){
        const before = Store.settings.stayupDay;
        Store.settings.stayupDay = null;
        Store.save();
        return { before, after: Store.settings.stayupDay, today: Store.todayKey(),
                 modal: document.getElementById('stayup-modal').style.display };
    })()`);
    console.log(JSON.stringify(res));

    // 立刻落盘，不等 LevelDB 的 5 秒提交
    win.webContents.session.flushStorageData();
    await new Promise((r) => setTimeout(r, 1000));
    app.exit(0);
});
