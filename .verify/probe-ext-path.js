// 走真实主进程，验证扩展目录算得对、目录真的存在
//   electron .verify/probe-ext-path.js            源码版（应指向 项目根/extension）
//   electron .verify/probe-ext-path.js --packaged 打包版（应指向 exe 同级的 extension）
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
app.setPath('userData', path.join(__dirname, '.udata-extpath-' + Date.now()));

if (process.argv.includes('--packaged')) {
    // 用 asar 里的 main.js 启动，isPackaged 才会是 true
    const ASAR = path.join(__dirname, '..', 'dist', 'AI-Focus-win32-x64', 'resources', 'app.asar');
    require(path.join(ASAR, 'main.js'));
} else {
    require(path.join(__dirname, '..', 'main.js'));
}

app.whenReady().then(async () => {
    await new Promise((r) => setTimeout(r, 3500));
    const wins = BrowserWindow.getAllWindows();
    if (!wins.length) { console.log('没有窗口，起不来'); app.exit(1); return; }

    const r = await wins[0].webContents.executeJavaScript(`window.host.extPath('check')`);
    console.log('isPackaged = ' + app.isPackaged);
    console.log('目录 = ' + r.dir);
    console.log('存在 = ' + fs.existsSync(r.dir));
    if (fs.existsSync(r.dir)) {
        const files = fs.readdirSync(r.dir);
        console.log('文件 = ' + files.length + ' 个：' + files.join(', '));
        // Chrome 认的是 manifest.json，缺它这个目录加载不了
        console.log('manifest.json = ' + (files.indexOf('manifest.json') >= 0 ? '在' : '【缺】'));
    }
    app.exit(r.ok && fs.existsSync(r.dir) ? 0 : 2);
}).catch((e) => { console.error(e && e.stack || e); app.exit(3); });
