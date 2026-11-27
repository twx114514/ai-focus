// ===========================================================================
// 文件解析验收：长文速读能不能吃下 PDF / docx / 图片 / 纯文本
//
//   env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .verify/check-docread.js
//
// why electron 而不是 node：pdf.js 要在 Chromium 环境下解压字体，图片缩放
// 用的是 electron.nativeImage。纯 node 跑「文档」一半能力缺失，测了不算数。
// ===========================================================================
const { app } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const FIX = path.join(__dirname, 'fixtures');
const out = [];
let pass = 0;
let fail = 0;
const ok = (name, cond, extra) => {
    if (cond) { pass += 1; out.push(`PASS  ${name}${extra ? '  ' + extra : ''}`); }
    else { fail += 1; out.push(`FAIL  ${name}${extra ? '  ' + extra : ''}`); }
};

// 不污染真实数据目录
app.setPath('userData', path.join(__dirname, '.udata-docread-' + Date.now()));

app.whenReady().then(async () => {
    const D = require(path.join(ROOT, 'lib', 'docread'));
    const read = (f) => D.readFile(path.join(FIX, f), { vendorDir: path.join(ROOT, 'vendor', 'pdfjs') });

    // ---------------- 1. docx ----------------
    // 两份样本：word-like 是照 Word 的 zip 结构手写的（路径用正斜杠）；
    // sample 是 PowerShell Compress-Archive 生成的（路径用反斜杠）。
    // 后者 Word 也能打开，所以解析必须两种都认
    const doc = await read('word-like.docx');
    ok('docx 能读', doc.ok === true && doc.kind === 'docx', doc.message || '');
    ok('docx 抽出中文标题', /第四章 三相电路/.test(doc.text || ''), (doc.text || '').slice(0, 20));
    ok('docx 保留段落分隔', (doc.text || '').split('\n').length >= 4, `${(doc.text || '').split('\n').length} 行`);
    ok('docx 表格单元格用 tab 分开', /连接方式\t线电流/.test(doc.text || ''),
        ((doc.text || '').split('\n').find((l) => l.indexOf('连接') >= 0) || ''));
    ok('docx 实体反转义（& < > 引号）', /结束语 & 谢谢 <测试> "引用"/.test(doc.text || ''),
        ((doc.text || '').split('\n').pop() || '').slice(0, 30));
    ok('docx 不残留 XML 标签', (doc.text || '').length > 100 && !/<w:|<\/?p>/.test(doc.text || ''),
        `长度 ${(doc.text || '').length}`);

    // 反斜杠路径的 zip：只认正斜杠的话，这个文件会报「没有正文」
    const alt = await read('sample.docx');
    ok('反斜杠路径的 docx 也能读', alt.ok === true && /第四章 三相电路/.test(alt.text || ''),
        alt.message || '');

    // ---------------- 2. 纯文本编码 ----------------
    const gbk = await read('gbk.txt');
    ok('GBK 的 txt 不乱码', gbk.ok && gbk.text.indexOf('你好，世界') === 0, gbk.text || gbk.message);
    const u8 = await read('utf8.md');
    ok('UTF-8 的 md 原样读出', u8.ok && u8.text.indexOf('# 测试标题') === 0, (u8.text || '').slice(0, 12));

    // ---------------- 3. PDF ----------------
    const pdf = await read('lecture.pdf');
    ok('PDF 能读', pdf.ok === true && pdf.kind === 'pdf', pdf.message || '');
    const cn = ((pdf.text || '').match(/[\u4e00-\u9fa5]/g) || []).length;
    ok('PDF 抽出中文（≥60 个汉字）', cn >= 60, `${cn} 字`);
    ok('PDF 保留英文原文', /The phasor method/.test(pdf.text || ''), '');
    ok('PDF 报了页数', pdf.pages >= 1, `pages=${pdf.pages}`);

    const scan = await read('scan.pdf');
    ok('扫描件 PDF 明确拒绝', scan.ok === false, scan.message || '');
    ok('扫描件的提示说到"没有文字层"', /没有文字层/.test(scan.message || ''), scan.message || '');
    ok('扫描件的提示给了替代办法', /截图/.test(scan.message || ''), '');

    // ---------------- 3b. pdf.js 需要的浏览器全局 ----------------
    // 2026-11-26 真实报错：某份 PDF 在打包版里报「DOMMatrix is not defined」。
    // pdf.js 是给浏览器写的，主进程里这三个全局都没有；它自己会试着从
    // @napi-rs/canvas 补，没装就只 warn。测这里不是测"画得对"，
    // 是测"缺这个全局时不该把整份文件读失败"
    D.installPdfGlobals();
    ok('补上了 DOMMatrix', typeof DOMMatrix === 'function');
    ok('补上了 Path2D', typeof Path2D === 'function');
    ok('补上了 ImageData', typeof ImageData === 'function');

    const m6 = new DOMMatrix([2, 0, 0, 2, 10, 20]);
    ok('矩阵六个分量读得对（pdf.js 只认 a~f）',
        m6.a === 2 && m6.b === 0 && m6.c === 0 && m6.d === 2 && m6.e === 10 && m6.f === 20,
        JSON.stringify({ a: m6.a, b: m6.b, c: m6.c, d: m6.d, e: m6.e, f: m6.f }));

    // JBIG2 解码里是 (new DOMMatrix).scaleSelf(..).translateSelf(..)，必须能链式。
    // 注意平移量会被前面的缩放放大：S(3,4) 之后再平移 (5,6)，落点是 (15,24) 不是 (5,6)。
    // 这是矩阵右乘的定义，不是我算错了 —— 一开始我把这条断言写成 e===5，验的是错的期望
    const scaled = new DOMMatrix().scaleSelf(3, 4).translateSelf(5, 6);
    ok('scaleSelf / translateSelf 链式返回自己，且平移量被缩放放大',
        scaled.a === 3 && scaled.d === 4 && scaled.e === 15 && scaled.f === 24,
        JSON.stringify({ a: scaled.a, d: scaled.d, e: scaled.e, f: scaled.f }));

    // [2 0 6; 0 4 8] 的逆是 [0.5 0 -3; 0 0.25 -2]
    const inv = new DOMMatrix([2, 0, 0, 4, 6, 8]).invertSelf();
    ok('求逆算得对',
        Math.abs(inv.a - 0.5) < 1e-9 && Math.abs(inv.d - 0.25) < 1e-9
        && Math.abs(inv.e + 3) < 1e-9 && Math.abs(inv.f + 2) < 1e-9,
        JSON.stringify({ a: inv.a, d: inv.d, e: inv.e, f: inv.f }));

    ok('奇异矩阵求逆不抛错（退回单位阵，不让整份文件陪葬）',
        (() => { const z = new DOMMatrix([0, 0, 0, 0, 0, 0]).invertSelf(); return z.a === 1 && z.d === 1; })());

    ok('Path2D 接得住 addPath / rect / closePath',
        (() => { const p2 = new Path2D(); p2.addPath(new Path2D(), new DOMMatrix()); p2.rect(0, 0, 1, 1); p2.closePath(); return true; })());

    ok('重复调用 installPdfGlobals 不覆盖、不报错',
        (() => { const first = globalThis.DOMMatrix; D.installPdfGlobals(); return globalThis.DOMMatrix === first; })());

    // ---------------- 4. 图片 ----------------
    const png = path.join(__dirname, 'shots', 'plan-card-light.png');
    const img = await D.readFile(png, { vendorDir: path.join(ROOT, 'vendor', 'pdfjs') });
    ok('图片能读', img.ok === true && img.kind === 'image', img.message || '');
    ok('图片转成 dataURL', /^data:image\/jpeg;base64,/.test(img.dataUrl || ''), (img.dataUrl || '').slice(0, 24));
    ok('图片被缩到 1100 宽以内', img.width > 0 && img.width <= D.IMAGE_MAX_W, `宽 ${img.width}`);

    // ---------------- 5. 读不了的要说清 ----------------
    const fakeDoc = path.join(FIX, '_tmp-legacy.doc');
    fs.writeFileSync(fakeDoc, 'x');
    const legacy = await D.readFile(fakeDoc, {});
    ok('旧 .doc 拒绝并说清怎么办', legacy.ok === false && /另存为 \.docx/.test(legacy.message || ''), legacy.message || '');
    fs.unlinkSync(fakeDoc);

    const nope = await D.readFile(path.join(FIX, '不存在.pdf'), {});
    ok('文件不存在时说人话', nope.ok === false && /找不到这个文件/.test(nope.message || ''), nope.message || '');

    const dir = await D.readFile(FIX, {});
    ok('选到文件夹不崩', dir.ok === false && /文件夹/.test(dir.message || ''), dir.message || '');

    const weird = path.join(FIX, '_tmp-x.xyz');
    fs.writeFileSync(weird, 'x');
    const unk = await D.readFile(weird, {});
    ok('未知格式说清能读什么', unk.ok === false && /暂不支持/.test(unk.message || ''), unk.message || '');
    fs.unlinkSync(weird);

    // ---------------- 6. 大小上限真的挡 ----------------
    const big = path.join(FIX, '_tmp-big.txt');
    fs.writeFileSync(big, 'a'.repeat(4 * 1024 * 1024 + 10));
    const bigR = await D.readFile(big, {});
    ok('超过 4MB 的文本被挡住', bigR.ok === false && /MB/.test(bigR.message || ''), bigR.message || '');
    fs.unlinkSync(big);

    // 提示里的上限必须和常量一致。上一版图片写着「8 MB」而 LIMIT.image 是 12，
    // 用户照着压到 10 MB 还是会被拒 —— 数字脱节比没有数字更糟
    const bigImg = path.join(FIX, '_tmp-big.png');
    fs.writeFileSync(bigImg, Buffer.alloc(13 * 1024 * 1024, 7));
    const bigImgR = await D.readFile(bigImg, {});
    ok('超过 12MB 的图片被挡住', bigImgR.ok === false && /图片太大/.test(bigImgR.message || ''), bigImgR.message || '');
    ok('图片的提示写的是真实上限（12 MB，不是 8）', /12 MB/.test(bigImgR.message || ''), bigImgR.message || '');
    fs.unlinkSync(bigImg);

    // ---------------- 7. 只读，不改文件 ----------------
    const before = fs.statSync(path.join(FIX, 'sample.docx'));
    await read('sample.docx');
    const after = fs.statSync(path.join(FIX, 'sample.docx'));
    ok('读文件不改动原文件', before.size === after.size && before.mtimeMs === after.mtimeMs);

    out.push('');
    out.push(`TOTAL ${pass + fail}  PASS ${pass}  FAIL ${fail}`);
    fs.writeFileSync(path.join(__dirname, 'check-docread.log'), out.join('\n'), 'utf8');
    console.log(out.join('\n'));
    app.exit(fail === 0 ? 0 : 1);
});
