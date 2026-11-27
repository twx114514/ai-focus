// 造 PDF 样本：一份有文字层的中文 PDF（模拟课件）
//   env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/make-pdf-fixture.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const OUT = path.join(__dirname, 'fixtures');
app.setPath('userData', path.join(__dirname, '.udata-mkpdf-' + Date.now()));

app.whenReady().then(async () => {
    const win = new BrowserWindow({ width: 900, height: 1200, show: false,
        webPreferences: { offscreen: true } });

    const html = `<html><head><meta charset="utf-8"><style>
        body{font-family:"Microsoft YaHei";font-size:16px;line-height:1.9;padding:40px}
        h1{font-size:24px}</style></head><body>
        <h1>第三章 正弦稳态电路分析</h1>
        <p>一、相量法：把正弦量用复数表示，电压与电流的相位差决定了功率因数。</p>
        <p>二、阻抗 Z = R + jX，其中 X 为电抗，感性为正，容性为负。</p>
        <p>三、谐振条件：当 XL = XC 时电路呈纯阻性，此时电流达到最大值。</p>
        <p>English mixed: The phasor method converts sinusoidal signals into complex numbers.</p>
        </body></html>`;

    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    await new Promise((r) => setTimeout(r, 700));
    const pdf = await win.webContents.printToPDF({ printBackground: true });
    fs.writeFileSync(path.join(OUT, 'lecture.pdf'), pdf);
    console.log('lecture.pdf ' + Math.round(pdf.length / 1024) + ' KB');

    // 一份没有文字层的（空白页）——用来验「扫描件」分支
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(
        '<html><body style="margin:0"><div style="width:600px;height:400px;background:#ddd"></div></body></html>'));
    await new Promise((r) => setTimeout(r, 400));
    const blank = await win.webContents.printToPDF({ printBackground: true });
    fs.writeFileSync(path.join(OUT, 'scan.pdf'), blank);
    console.log('scan.pdf ' + Math.round(blank.length / 1024) + ' KB');

    win.destroy();
    app.exit(0);
});
