// 探针：pdf.js 能不能在 Electron 主进程里抽出中文 PDF 的文字
// 顺手验证 TextDecoder('gbk') 是否可用（GBK 的 txt 很常见）
//
//   env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/probe-pdf.js
//
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const url = require('url');

const ROOT = path.join(__dirname, '..');
app.setPath('userData', path.join(__dirname, '.udata-pdf-' + Date.now()));

app.whenReady().then(async () => {
    // ---- 1. 造一份中文 PDF（用应用自己的页面打，最接近真实课件）----
    const win = new BrowserWindow({ width: 900, height: 1200, show: false,
        webPreferences: { offscreen: true, sandbox: false } });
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
    await new Promise((r) => setTimeout(r, 600));
    const pdfBuf = await win.webContents.printToPDF({ printBackground: true });
    console.log('生成 PDF：' + Math.round(pdfBuf.length / 1024) + ' KB');
    win.destroy();

    // ---- 2. 用 pdf.min.mjs 抽文字 ----
    const pdfjsPath = path.join(ROOT, 'vendor/pdfjs/pdf.min.mjs');
    const workerPath = path.join(ROOT, 'vendor/pdfjs/pdf.worker.min.mjs');
    let pdfjs;
    try {
        pdfjs = await import(url.pathToFileURL(pdfjsPath).href);
        console.log('import pdf.min.mjs：OK，版本 ' + (pdfjs.version || '?'));
    } catch (e) {
        console.log('import pdf.min.mjs 失败：' + e.message);
        app.exit(1);
        return;
    }

    pdfjs.GlobalWorkerOptions.workerSrc = url.pathToFileURL(workerPath).href;

    const dirUrl = (p) => url.pathToFileURL(p).href.replace(/\/?$/, '/');
    try {
        const doc = await pdfjs.getDocument({
            data: new Uint8Array(pdfBuf),
            cMapUrl: dirUrl(path.join(ROOT, 'vendor/pdfjs/cmaps')),
            cMapPacked: true,
            standardFontDataUrl: dirUrl(path.join(ROOT, 'vendor/pdfjs/standard_fonts')),
            useWorkerFetch: false,
            isEvalSupported: false,
        }).promise;
        console.log('页数：' + doc.numPages);
        let all = '';
        for (let i = 1; i <= doc.numPages; i++) {
            const page = await doc.getPage(i);
            const tc = await page.getTextContent();
            const line = tc.items.map((it) => it.str).join('');
            all += line + '\n';
        }
        console.log('抽出文字（前 220 字）：\n' + all.slice(0, 220));
        const cn = (all.match(/[\u4e00-\u9fa5]/g) || []).length;
        console.log(`\n汉字数：${cn}（中文 PDF 至少应有 40 字以上）`);
    } catch (e) {
        console.log('抽取失败：' + e.message);
    }

    // ---- 3. GBK 解码能力 ----
    try {
        const gbk = Buffer.from([0xC4, 0xE3, 0xBA, 0xC3]);  // “你好”的 GBK 编码
        console.log('\nGBK 解码："' + new TextDecoder('gbk').decode(gbk) + '"');
    } catch (e) {
        console.log('\nGBK 解码不可用：' + e.message);
    }

    app.exit(0);
});
