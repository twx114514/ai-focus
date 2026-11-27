// 每日一句：新加的长句在卡片里放不放得下
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

const CASES = [
    ['60-quote-33', '少年侠气，交结五都雄。肝胆洞，毛发耸。立谈中，死生同。一诺千金重。'],
    ['61-quote-32', '乔松挺挺百年期，霜雪无端顿系之。一点阳和消不断，春风又长岁寒枝。'],
    ['62-quote-28', '咬定青山不放松，立根原在破岩中。千磨万击还坚劲，任尔东西南北风。'],
    ['63-quote-16', '雪压竹头低，低下欲沾泥。一朝红日起，依旧与天齐。'],
];

app.whenReady().then(async () => {
    const tmp = path.join(__dirname, '.udata-quote-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    app.setPath('userData', tmp);

    const win = new BrowserWindow({
        width: 1180, height: 820, show: false,
        webPreferences: {
            contextIsolation: true, nodeIntegration: false,
            preload: path.join(ROOT, 'preload.js'),
            offscreen: true, backgroundThrottling: false,
        },
    });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1200));
    const js = (c) => win.webContents.executeJavaScript(c);

    await js(`(function(){
        Store.settings.stayupDay = Store.todayKey(); Store.save();
        const sm = document.getElementById('stayup-modal'); if (sm) sm.style.display = 'none';
        Store.settings.dayNight = 'day'; if (typeof applyTheme === 'function') applyTheme();
        // 句子在某个 tab-pane 里，display:none 时量到的全是 0，先切过去
        const box = document.getElementById('quote-box');
        const pane = box.closest('.tab-pane');
        const btn = [...document.querySelectorAll('.nav-btn')]
            .find(b => (b.getAttribute('onclick') || '').includes(pane.id));
        if (btn) btn.click(); else switchTab(pane.id);
        return 1;
    })()`);
    await new Promise((r) => setTimeout(r, 400));

    for (const [name, text] of CASES) {
        const info = await js(`(function(){
            const box = document.getElementById('quote-box');
            box.innerText = ${JSON.stringify(text)};
            box.scrollIntoView({ block: 'center' });
            const card = box.closest('.card') || box.parentElement;
            const br = box.getBoundingClientRect();
            const cr = card.getBoundingClientRect();
            return {
                h: Math.round(br.height),
                over: Math.round(Math.max(0, br.right - cr.right, br.bottom - cr.bottom)),
                lines: Math.round(br.height / parseFloat(getComputedStyle(box).lineHeight || 28)),
            };
        })()`);
        console.log(name, JSON.stringify(info));
        await new Promise((r) => setTimeout(r, 400));
        const img = await win.capturePage();
        fs.writeFileSync(path.join(__dirname, name + '.png'), img.toPNG());
    }

    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { }
    app.exit(0);
});
