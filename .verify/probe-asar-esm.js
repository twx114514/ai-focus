// 实验：asar 里的 ESM 能不能被动态 import
// 决定了打包时 vendor/pdfjs 放 asar 内还是 resources/ 外
const { app } = require('electron');
const path = require('path');
const fs = require('fs');
const asar = require('@electron/asar');
const url = require('url');

const ROOT = path.join(__dirname, '..');
const TMP = path.join(__dirname, '.udata-asar-' + Date.now());
app.setPath('userData', TMP);

const SRC = path.join(__dirname, '.asar-src');
const OUT = path.join(__dirname, 'test-esm.asar');

app.whenReady().then(async () => {
    fs.rmSync(SRC, { recursive: true, force: true });
    fs.mkdirSync(path.join(SRC, 'vendor/pdfjs'), { recursive: true });
    fs.writeFileSync(path.join(SRC, 'hello.mjs'), 'export const hi = () => "from-asar";\n');
    await asar.createPackage(SRC, OUT);

    const target = url.pathToFileURL(path.join(OUT, 'hello.mjs')).href;
    console.log('试 import：' + target);
    try {
        const m = await import(target);
        console.log('结果：OK → ' + m.hi());
    } catch (e) {
        console.log('结果：失败 → ' + e.code + ' ' + e.message.slice(0, 160));
    }

    // 对照：从 asar 里读普通文件（fs 读 asar 是 Electron 打过补丁的，一定行）
    try {
        console.log('fs 读 asar 内文件：' + fs.readFileSync(path.join(OUT, 'hello.mjs'), 'utf8').slice(0, 20).replace(/\n/g, ''));
    } catch (e) {
        console.log('fs 读 asar 失败：' + e.message);
    }

    fs.rmSync(SRC, { recursive: true, force: true });
    fs.rmSync(OUT, { force: true });
    app.exit(0);
});
