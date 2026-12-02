const {test, expect} = require("@playwright/test");
const {readFileSync} = require("node:fs");
const {runInNewContext} = require("node:vm");
const engine = {URL, document: {title:""}, navigator: {platform:"Linux", userAgent:"Node"}};
runInNewContext(readFileSync("goldbox/website/beepbox_synth.js","utf8"),engine);
const {Song} = engine.beepbox;
const editor = "http://127.0.0.1:4173/editor/";
test.use({serviceWorkers:"block"});
test.beforeEach(async ({context}) => {
    for (const [url,module] of [
        ["https://code.jquery.com/jquery-3.4.1.min.js","jquery/dist/jquery.min.js"],
        ["https://cdnjs.cloudflare.com/ajax/libs/select2/4.0.7/js/select2.min.js","select2/dist/js/select2.min.js"],
        ["https://cdnjs.cloudflare.com/ajax/libs/select2/4.0.7/css/select2.min.css","select2/dist/css/select2.min.css"],
    ]) await context.route(url, route => route.fulfill({path:require.resolve(module),headers:{"access-control-allow-origin":"*"}}));
});
function fixture() {
    const song = new Song();
    song.beatsPerBar = 3;
    song.meterProfile = {mode:"compound",columns:Array.from({length:6},()=>({denominator:8,dots:0})),groupEnds:[2]};
    song.tempo=120; song.barCount=8; song.loopStart=2; song.loopLength=3;
    for (const channel of song.channels) channel.bars = Array(8).fill(0);
    return song;
}
for (const layout of ["small","long","tall","wide","long-br"]) {
    test("duration readout follows song name in "+layout, async ({page,context})=>{
        await page.setViewportSize(layout==="small"?{width:390,height:844}:{width:1440,height:900});
        await context.addInitScript(layout=>localStorage.setItem("layout",layout),layout);
        await page.goto(fixture().toCompatibleUrl(editor));
        const readout=page.locator("#durationReadout"), title=page.locator(".version-area input[type=text]");
        await expect(readout).toBeVisible();
        await expect(page.locator("#songDurationReadout")).toHaveText("Song: 0:12.0");
        await expect(page.locator("#loopDurationReadout")).toHaveText("Loop: 0:04.5");
        expect(await readout.evaluate(el=>el.parentElement.classList.contains("version-area"))).toBe(true);
        const r=await readout.boundingBox(), t=await title.boundingBox();
        expect(r.y+r.height).toBeLessThanOrEqual(t.y+1);
        expect(r.x).toBeGreaterThanOrEqual(t.x-12);
        expect(r.x+r.width).toBeLessThanOrEqual(t.x+t.width+12);
        expect(await readout.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
        if(layout==="long-br"){
            const tempo=page.locator(".song-settings-area .selectRow").filter({hasText:"Tempo:"}).locator("input[type=number]");
            await tempo.fill("60"); await tempo.press("Tab");
            await expect(page.locator("#songDurationReadout")).toHaveText("Song: 0:24.0");
            await expect(page.locator("#loopDurationReadout")).toHaveText("Loop: 0:09.0");
            const toggle=page.getByRole("button",{name:"Loop selection",exact:true});
            await toggle.click();
            await expect(page.locator("#loopDurationReadout")).toHaveText("Temp loop: 0:03.0");
            await page.locator("button[title='Stop temporary loop (B)']").click();
            await expect(page.locator("#loopDurationReadout")).toHaveText("Loop: 0:09.0");
        }
    });
}
