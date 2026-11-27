// 造一份「结构跟 Word 真的一模一样」的 docx 夹具
//
// 为什么不用 PowerShell 的 Compress-Archive：它写的 zip 条目名用反斜杠
// （word\document.xml），而 Word / WPS / LibreOffice 都用正斜杠。
// 拿它当夹具，等于用一个真实世界不会出现的文件去验收。
//
// 这里是手写 zip（stored，不压缩），分隔符、CRC、中央目录全部按规范。
//
//   node .verify/make-docx-fixture.js
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, 'fixtures', 'word-like.docx');

// --- CRC32（zlib.crc32 在旧版 Node 里没有，自己算，20 行换一个不依赖版本） ---
const TABLE = (() => {
    const t = new Int32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        t[i] = c;
    }
    return t;
})();

function crc32(buf) {
    let c = 0 ^ -1;
    for (let i = 0; i < buf.length; i++) c = (c >>> 8) ^ TABLE[(c ^ buf[i]) & 0xff];
    return (c ^ -1) >>> 0;
}

function dosTime(d) {
    const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() / 2) & 0x1f);
    const date = (((d.getFullYear() - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
    return { time, date };
}

function buildZip(files) {
    const { time, date } = dosTime(new Date());
    const locals = [];
    const centrals = [];
    let offset = 0;

    for (const f of files) {
        const nameBuf = Buffer.from(f.name, 'utf8');
        const data = Buffer.from(f.data, 'utf8');
        const crc = crc32(data);

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0, 6);
        local.writeUInt16LE(0, 8);           // stored
        local.writeUInt16LE(time, 10);
        local.writeUInt16LE(date, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        local.writeUInt16LE(0, 28);
        locals.push(local, nameBuf, data);

        const cen = Buffer.alloc(46);
        cen.writeUInt32LE(0x02014b50, 0);
        cen.writeUInt16LE(20, 4);
        cen.writeUInt16LE(20, 6);
        cen.writeUInt16LE(0, 8);
        cen.writeUInt16LE(0, 10);
        cen.writeUInt16LE(time, 12);
        cen.writeUInt16LE(date, 14);
        cen.writeUInt32LE(crc, 16);
        cen.writeUInt32LE(data.length, 20);
        cen.writeUInt32LE(data.length, 24);
        cen.writeUInt16LE(nameBuf.length, 28);
        cen.writeUInt16LE(0, 30);            // extra
        cen.writeUInt16LE(0, 32);            // comment
        cen.writeUInt16LE(0, 34);            // disk
        cen.writeUInt16LE(0, 36);            // internal attr
        cen.writeUInt32LE(0, 38);            // external attr
        cen.writeUInt32LE(offset, 42);
        centrals.push(cen, nameBuf);

        offset += local.length + nameBuf.length + data.length;
    }

    const cd = Buffer.concat(centrals);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(files.length, 8);
    eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(cd.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...locals, cd, eocd]);
}

const DOC = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>第四章 三相电路</w:t></w:r></w:p>
<w:p><w:r><w:t>对称三相电源：三个幅值相等、频率相同、相位互差 120 度的正弦电压源。</w:t></w:r></w:p>
<w:p><w:r><w:t>线电压是相电压的根号三倍，且超前 30 度。</w:t></w:r><w:r><w:t>这是重点，考试必考。</w:t></w:r></w:p>
<w:tbl>
<w:tr><w:tc><w:p><w:r><w:t>连接方式</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>线电流</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>星形</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>等于相电流</w:t></w:r></w:p></w:tc></w:tr>
</w:tbl>
<w:p><w:r><w:t>结束语 &amp; 谢谢 &lt;测试&gt; &quot;引用&quot;</w:t></w:r></w:p>
</w:body></w:document>`;

const zip = buildZip([
    {
        name: '[Content_Types].xml',
        data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    },
    {
        name: '_rels/.rels',
        data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    },
    { name: 'word/document.xml', data: DOC },
]);

fs.mkdirSync(path.join(__dirname, 'fixtures'), { recursive: true });
fs.writeFileSync(OUT, zip);
console.log('word-like.docx ' + zip.length + ' 字节');
