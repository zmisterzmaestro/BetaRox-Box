const { test, expect } = require("@playwright/test");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");

const engine = { URL, document: { title: "" }, navigator: { platform: "Linux", userAgent: "Node" } };
runInNewContext(readFileSync("goldbox/website/beepbox_synth.js", "utf8"), engine);
const { Song, Note } = engine.beepbox;
const editorUrl = "http://127.0.0.1:4173/editor/";

for (const displayUrl of [true, false]) {
    test("fractional meter and mute survive history, reload and recovery with URL display " + displayUrl, async ({ page, context }) => {
        for (const [url, module] of [
            ["https://code.jquery.com/jquery-3.4.1.min.js", "jquery/dist/jquery.min.js"],
            ["https://cdnjs.cloudflare.com/ajax/libs/select2/4.0.7/js/select2.min.js", "select2/dist/js/select2.min.js"],
            ["https://cdnjs.cloudflare.com/ajax/libs/select2/4.0.7/css/select2.min.css", "select2/dist/css/select2.min.css"],
        ]) {
            await context.route(url, route => route.fulfill({ path: require.resolve(module), headers: { "access-control-allow-origin": "*" } }));
        }
        await context.addInitScript(display => localStorage.setItem("displayBrowserUrl", String(display)), displayUrl);
        const song = new Song();
        song.meterProfile = {
            mode: "common",
            columns: [4, 4, 4, 4, 32].map(denominator => ({ denominator, dots: 0 })),
            groupEnds: [2],
        };
        song.beatsPerBar = 4.125;
        song.channels[0].muted = true;
        song.channels[0].patterns[0].notes.push(new Note(36, 96, 99, 3));
        await page.goto(song.toCompatibleUrl(editorUrl));
        const label = page.locator(".channelLabels input").first();
        const menu = value => page.locator("select").filter({ has: page.locator('option[value="' + value + '"]') });
        await label.fill("Saved lead");
        await label.press("Enter");
        await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some(key => key.startsWith("songVersion: ")))).toBe(true);
        await menu("undo").selectOption("undo");
        await expect(label).toHaveValue("");
        await menu("redo").selectOption("redo");
        await expect(label).toHaveValue("Saved lead");
        await page.reload();
        await expect(label).toHaveValue("Saved lead");

        await menu("songRecovery").selectOption("songRecovery");
        const open = page.getByRole("link", { name: "Open recovered song" });
        await expect(open).toBeVisible();
        const recovered = new Song(Song.songStringFromUrl(await open.getAttribute("href")));
        expect(recovered.beatsPerBar).toBe(4.125);
        expect(Array.from(recovered.meterProfile.groupEnds)).toEqual([2]);
        expect(recovered.channels[0].muted).toBe(true);
        expect(recovered.channels[0].name).toBe("Saved lead");
        expect(recovered.channels[0].patterns[0].notes[0].end).toBe(99);
        await page.getByRole("button", { name: "Play preview" }).click();
        await expect(page.getByRole("button", { name: "Stop preview" })).toBeVisible();
        await page.getByRole("button", { name: "Stop preview" }).click();

        const popupPromise = page.waitForEvent("popup");
        await open.click();
        const reopened = await popupPromise;
        await expect(reopened.locator(".channelLabels input").first()).toHaveValue("Saved lead");
    });
}
