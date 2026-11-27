// 压力：反复 / 并发 / 混读其他类型，看 PDF 解析会不会偶发失败
const { app } = require('electron');
const path = require('path');
app.setPath('userData', path.join(__dirname, '.udata-repro6-' + Date.now()));
const ROOT = path.join(__dirname, '..');
// 默认读夹具，别默认去碰某个用户目录里的具体文件；要复现别的文件就把路径当第一个参数传
const target = process.argv[2] || path.join(__dirname, 'fixtures', 'lecture.pdf');
const FIX = path.join(__dirname, 'fixtures');

app.whenReady().then(async () => {
    const D = require(path.join(ROOT, 'lib', 'docread'));
    const v = { vendorDir: path.join(ROOT, 'vendor', 'pdfjs') };
    const bad = [];
    const run = async (tag) => {
        const r = await D.readFile(target, v);
        if (!r.ok) bad.push(tag + ' → ' + r.message);
        return r.ok;
    };

    // 1. 连读 10 次
    for (let i = 0; i < 10; i++) await run('串行#' + i);

    // 2. 并发 4 个
    await Promise.all([run('并发#1'), run('并发#2'), run('并发#3'), run('并发#4')]);

    // 3. 混读
    await D.readFile(path.join(FIX, 'word-like.docx'), v);
    await run('读了 docx 之后');
    await D.readFile(path.join(__dirname, 'shots', 'plan-card-light.png'), v);
    await run('读了图片之后');
    await D.readFile(path.join(FIX, 'lecture.pdf'), v);
    await run('读了另一份 PDF 之后');

    // 4. 连读另一个 PDF 再回来
    await D.readFile(path.join(FIX, 'scan.pdf'), v);
    await run('读了扫描件之后');

    console.log(bad.length ? '失败 ' + bad.length + ' 次：\n' + bad.join('\n') : '全部成功（共 19 次调用）');
    app.exit(bad.length ? 2 : 0);
}).catch((e) => { console.error(e && e.stack || e); app.exit(3); });
