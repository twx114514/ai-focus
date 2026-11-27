// 截图：模块二里「网页哨兵」那一卡，展开装扩展的说明
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
app.setPath('userData', path.join(__dirname, '.udata-shot-ext-' + Date.now()));
const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'shots');

app.whenReady().then(async () => {
    // show:false 的窗口不会重绘，capturePage 拿到的是切换前那一帧。
// 这里必须真显示出来（截完就退），否则截出来永远是模块一
const win = new BrowserWindow({ show: true, width: 1100, height: 900 });
    await win.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1600));

    const info = await win.webContents.executeJavaScript(`(function(){
        switchTab('tab-module2', document.querySelectorAll('.nav-btn')[1]);
        // 只展开网页哨兵里那个说明，别的 details 不动
        const cards = [...document.querySelectorAll('.card')];
        const card = cards.find((c) => c.textContent.indexOf('网页哨兵') >= 0);
        if (!card) return { found: false };
        card.querySelectorAll('details').forEach((d) => { d.open = true; });
        card.scrollIntoView({ block: 'center' });
        return {
            found: true,
            text: card.innerText.slice(0, 120),
            cls1: document.getElementById('tab-module1').className,
            cls2: document.getElementById('tab-module2').className,
            disp2: getComputedStyle(document.getElementById('tab-module2')).display,
            scrollY: window.scrollY,
            pColor: getComputedStyle(card.querySelector('details p')).color,
            codeColor: getComputedStyle(card.querySelector('.ext-steps code')).color,
            codeBg: getComputedStyle(card.querySelector('.ext-steps code')).backgroundColor,
            bodyBg: getComputedStyle(document.body).backgroundColor,
        };
    })()`);
    console.log(JSON.stringify(info, null, 2));

    await new Promise((r) => setTimeout(r, 1200));
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'ext-card2.png'), img.toPNG());

    app.exit(0);
}).catch((e) => { console.error(e && e.stack || e); app.exit(3); });
