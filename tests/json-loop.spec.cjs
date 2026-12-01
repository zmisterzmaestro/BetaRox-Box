const { test, expect } = require("@playwright/test");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");

const engine = { URL, document: { title: "" }, navigator: { platform: "Linux", userAgent: "Node" } };
runInNewContext(readFileSync("goldbox/website/beepbox_synth.js", "utf8"), engine);
const { Config, Song } = engine.beepbox;
const editor = "http://127.0.0.1:4173/editor/";

test.use({ serviceWorkers: "block" });

test("JSON export warns above the bar limit, then downloads and reopens the adjusted loop", async ({ page, context }) => {
    for (const [url, module] of [
        ["https://code.jquery.com/jquery-3.4.1.min.js", "jquery/dist/jquery.min.js"],
        ["https://cdnjs.cloudflare.com/ajax/libs/select2/4.0.7/js/select2.min.js", "select2/dist/js/select2.min.js"],
        ["https://cdnjs.cloudflare.com/ajax/libs/select2/4.0.7/css/select2.min.css", "select2/dist/css/select2.min.css"],
    ]) {
        await context.route(url, route => route.fulfill({ path: require.resolve(module), headers: { "access-control-allow-origin": "*" } }));
    }

    const song = new Song();
    song.barCount = Config.barCountMax / 2 + 2;
    song.loopStart = 1;
    song.loopLength = song.barCount - 2;
    for (const channel of song.channels) channel.bars = Array(song.barCount).fill(0);
    song.channels[0].bars[0] = 1;
    song.channels[0].bars[song.loopStart] = 2;
    song.channels[0].bars[song.barCount - 1] = 3;
    await page.goto(song.toCompatibleUrl(editor));
    const menu = value => page.locator("select").filter({ has: page.locator('option[value="' + value + '"]') });
    await menu("export").selectOption("export");
    await menu("json").selectOption("json");
    const options = page.locator(".prompt").filter({ hasText: "Export Options" });
    await options.locator('input[type="number"]').fill("2");
    const exportButton = options.getByRole("button", { name: "Export", exact: true });

    const warning = page.waitForEvent("dialog").then(async dialog => {
        const message = dialog.message();
        await dialog.accept();
        return message;
    });
    await exportButton.click();
    expect(await warning).toContain("This selection has " + (Config.barCountMax + 2) + " bars");
    await expect(options).toBeVisible();

    const toggles = options.locator('input[type="checkbox"]');
    await toggles.first().uncheck();
    await toggles.last().uncheck();
    const downloaded = page.waitForEvent("download");
    await exportButton.click();
    const bytes = readFileSync(await (await downloaded).path());
    const json = JSON.parse(bytes.toString());
    const sequence = Array(Config.barCountMax).fill(0);
    sequence[0] = sequence[song.loopLength] = 2;
    expect(json.channels[0].sequence).toEqual(sequence);
    expect([json.introBars, json.loopBars]).toEqual([0, Config.barCountMax]);

    await menu("import").selectOption("import");
    await page.locator(".prompt").locator('input[type="file"]').setInputFiles({ name: "loop.json", mimeType: "application/json", buffer: bytes });
    const reopened = () => new Song(Song.songStringFromUrl(page.url()));
    await expect.poll(() => reopened().loopLength).toBe(Config.barCountMax);
    expect(reopened().loopStart).toBe(0);
    expect(Array.from(reopened().channels[0].bars)).toEqual(sequence);
});
