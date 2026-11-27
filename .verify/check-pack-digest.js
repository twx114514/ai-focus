// ===========================================================================
// 打包版能不能读文件 —— 直接 require asar 里的 lib/docread 跑一遍
//
//   env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/check-pack-digest.js
//
// 为什么不启动 exe 点界面：界面点不了（没有自动化钩子），而这轮真正会
// 在打包后失效的是 pdf.js —— 它是动态 import 的 .mjs，还要读 cmaps 目录。
// 源码目录里能跑，压进 asar 后未必能跑，这才是要验的点。
// ===========================================================================
const { app } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const ASAR = path.join(ROOT, 'dist', 'AI-Focus-win32-x64', 'resources', 'app.asar');
const FIX = path.join(__dirname, 'fixtures');

app.setPath('userData', path.join(__dirname, '.udata-pack-' + Date.now()));

const out = [];
let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
    if (cond) { pass += 1; out.push(`PASS  ${name}${extra ? '  ' + extra : ''}`); }
    else { fail += 1; out.push(`FAIL  ${name}${extra ? '  ' + extra : ''}`); }
};

app.whenReady().then(async () => {
    if (!fs.existsSync(ASAR)) {
        console.log('找不到 ' + ASAR + '，先跑 node pack-offline.js');
        app.exit(1); return;
    }

    const D = require(path.join(ASAR, 'lib', 'docread.js'));
    const vendorDir = path.join(ASAR, 'vendor', 'pdfjs');
    const read = (f) => D.readFile(path.join(FIX, f), { vendorDir });
    const readShot = (f) => D.readFile(path.join(__dirname, 'shots', f), { vendorDir });

    ok('源码是从 asar 里 require 出来的', typeof D.readFile === 'function', ASAR.split(path.sep).slice(-2).join('/'));

    // 1. 静态资源在包里
    for (const f of ['pdf.min.mjs', 'pdf.worker.min.mjs', 'cmaps/UniGB-UCS2-H.bcmap', 'standard_fonts/FoxitSerif.pfb']) {
        let size = 0;
        try { size = fs.statSync(path.join(vendorDir, f)).size; } catch (e) { size = 0; }
        ok(`包里带上了 ${f}`, size > 0, size + ' 字节');
    }

    // 2. docx：纯 JS 解压，跟 asar 无关，但顺手确认包里的代码是最新的
    const doc = await read('word-like.docx');
    ok('打包版 docx 能读', doc.ok === true && /第四章 三相电路/.test(doc.text || ''),
        (doc.message || '') + ' ' + (doc.text || '').slice(0, 12));

    // 3. PDF：真正的风险点。动态 import 的 .mjs + worker + cmaps
    const pdf = await read('lecture.pdf');
    ok('打包版 PDF 能读', pdf.ok === true, pdf.message || '');
    const han = (String(pdf.text || '').match(/[\u4e00-\u9fa5]/g) || []).length;
    ok('打包版 PDF 抽出了中文', han >= 60, han + ' 字');
    ok('打包版 PDF 报了页数', pdf.pages === 1, 'pages=' + pdf.pages);

    // 4. 扫描件仍应被拦住（说明走的还是同一条路径，不是瞎返回）
    const scan = await read('scan.pdf');
    ok('打包版扫描件仍明确拒绝', scan.ok === false && /没有文字层/.test(scan.message || ''), scan.message || '');

    // 5. 图片：nativeImage 在 asar 环境里同样可用
    const img = await readShot('plan-card-light.png');
    ok('打包版图片能转 dataURL', img.ok === true && /^data:image\//.test(img.dataUrl || ''), (img.width || 0) + '×' + (img.height || 0) + ' ' + (img.message || ''));

    console.log('\n' + out.join('\n'));
    console.log(`\nTOTAL ${pass + fail}  PASS ${pass}  FAIL ${fail}`);
    app.exit(fail ? 2 : 0);
}).catch((e) => {
    console.error(unhandled(e));
    app.exit(3);
});

function unhandled(e) {
    return '未捕获异常：' + (e && e.stack || e);
}
process.on('unhandledRejection', (e) => { console.error(unhandled(e)); app.exit(3); });
