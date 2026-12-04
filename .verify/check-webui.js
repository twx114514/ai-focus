// 验证网页哨兵在页面上不被截断：用真实 preload + 真实 IPC 通道，
// 推 200 条之后再加一条，看汇总数字会不会缩水。
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const results = [];
const ok = (name, pass, extra) => {
    results.push({ name, pass, extra: extra === undefined ? '' : String(extra) });
};

const tmp = path.join(__dirname, '.udata-webui-' + Date.now());
fs.mkdirSync(tmp, { recursive: true });
app.setPath('userData', tmp);

function seedItems(n) {
    const out = [];
    for (let i = 0; i < n; i++) {
        out.push({
            // 每条一个不同的站：2026-12-04 加了「同站两分钟内的相邻记录合并」，
            // 全用 example.com 会被压成一条，这个测试就测不到「200 条不截断」了
            host: 'study' + i + '.example.com', title: '学习页 ' + i,
            category: 'work', reason: '白名单', seconds: 60,
            at: new Date().toISOString(),
        });
    }
    return out;
}

const TODAY = seedItems(200);

ipcMain.handle('web:recent', () => TODAY);
ipcMain.handle('web:status', () => ({ ok: true, port: 47823, message: '已监听' }));
ipcMain.handle('ai:status', () => ({ mode: 'byok', providerId: 'zhipu', model: 'glm-4-flash', hasKey: false, source: 'none' }));
ipcMain.handle('ai:providers', () => []);
ipcMain.handle('system:idle', () => 0);

app.whenReady().then(async () => {
    const win = new BrowserWindow({
        width: 1280, height: 900, show: false,
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true,
            backgroundThrottling: false,
        },
    });

    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1600));

    const js = (code) => win.webContents.executeJavaScript(code);

    const initial = await js(`(function(){
        const more = document.querySelector('.web-more');
        const rows = document.querySelectorAll('.web-row').length;
        const sum = [...document.querySelectorAll('.web-sum-item')]
            .map(e => e.textContent.trim()).join(' | ');
        return { more: more ? more.textContent.trim() : '', rows, sum };
    })()`);

    ok('全天记录总数正确显示', /200/.test(initial.more), initial.more || '【没有提示行】');
    ok('列表只铺 20 行，不把卡片撑爆', initial.rows === 20, '实际 ' + initial.rows + ' 行');
    ok('汇总按 200 条算（学习 3 小时 20 分）', /3 小时 20 分/.test(initial.sum), initial.sum);

    // 模拟扩展又推一条进来
    win.webContents.send('web:report', {
        host: 'example.com', title: '新来的这一条',
        category: 'work', reason: '白名单', seconds: 60,
        at: new Date().toISOString(),
    });
    await new Promise((r) => setTimeout(r, 500));

    const after = await js(`(function(){
        const more = document.querySelector('.web-more');
        const sum = [...document.querySelectorAll('.web-sum-item')]
            .map(e => e.textContent.trim()).join(' | ');
        const host = document.querySelector('.web-row .web-title');
        return { more: more ? more.textContent.trim() : '', sum,
                 first: host ? host.textContent.trim() : '' };
    })()`);

    ok('新增一条后总数变 201，不缩水', /201/.test(after.more), after.more || '【没有提示行】');
    ok('新记录排在最前', /新来的这一条/.test(after.first), after.first);
    ok('汇总同步 +1 分钟（3 小时 21 分）', /3 小时 21 分/.test(after.sum), after.sum);

    // 截图前切到「防沉迷」页，并关掉可能弹出的熬夜提醒（晚上跑测试时它会盖住卡片）
    await js(`(function(){
        const m = document.getElementById('stayup-modal');
        if (m) m.style.display = 'none';
        const btns = document.querySelectorAll('.nav-btn');
        if (btns[1]) btns[1].click();
        const cards = [...document.querySelectorAll('.card')];
        const card = cards.find(c => c.textContent.indexOf('网页哨兵') >= 0);
        if (card) card.scrollIntoView({ block: 'center' });
        return 'ok';
    })()`);
    await new Promise((r) => setTimeout(r, 700));

    const img = await win.capturePage();
    fs.writeFileSync(path.join(__dirname, 'web-sentinel.png'), img.toPNG());

    console.log('\n===== 结果 =====');
    let fail = 0;
    for (const r of results) {
        console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  →  ' + r.extra : ''}`);
        if (!r.pass) fail++;
    }
    console.log(`\n${results.length - fail}/${results.length} 通过`);
    app.exit(fail === 0 ? 0 : 1);
});
