const { app } = require('electron');
const path = require('path');
const fs = require('fs');
const url = require('url');
app.setPath('userData', path.join(__dirname, '.udata-asar2-' + Date.now()));
app.whenReady().then(async () => {
    const p = path.join(__dirname, 'test-esm.asar', 'hello.mjs');
    console.log('路径存在（fs.statSync）: ' + fs.existsSync(p));
    try {
        const m = await import(url.pathToFileURL(p).href);
        console.log('import 结果：OK → ' + m.hi());
    } catch (e) {
        console.log('import 结果：失败 → ' + (e.code || '') + ' ' + String(e.message).slice(0, 200));
    }
    app.exit(0);
});
