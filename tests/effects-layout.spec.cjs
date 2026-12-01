const { test, expect } = require("@playwright/test");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");

const engine = { URL, document: { title: "" }, navigator: { platform: "Linux", userAgent: "Node" } };
runInNewContext(readFileSync("goldbox/website/beepbox_synth.js", "utf8"), engine);
const { Song, Config, Note } = engine.beepbox;
const editor = "http://127.0.0.1:4173/editor/";

test.use({ serviceWorkers: "block", isMobile: true, hasTouch: true });
test.beforeEach(async ({ context }) => {
    for (const [url, module] of [
        ["https://code.jquery.com/jquery-3.4.1.min.js", "jquery/dist/jquery.min.js"],
        ["https://cdnjs.cloudflare.com/ajax/libs/select2/4.0.7/js/select2.min.js", "select2/dist/js/select2.min.js"],
        ["https://cdnjs.cloudflare.com/ajax/libs/select2/4.0.7/css/select2.min.css", "select2/dist/css/select2.min.css"],
    ]) await context.route(url, route => route.fulfill({ path: require.resolve(module), headers: { "access-control-allow-origin": "*" } }));
});

test("grouped effect toggles preserve instrument flags and fit a narrow editor", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const song = new Song();
    song.channels[0].instruments[0].effects = 0;
    await page.goto(song.toCompatibleUrl(editor));
    const effects = page.getByRole("combobox", { name: "Instrument effects" });
    await expect(effects).toBeVisible();
    const editorWidth = await page.locator("#beepboxEditorContainer").evaluate(container => [container.scrollWidth, container.clientWidth]);
    expect(editorWidth[0]).toBeLessThanOrEqual(editorWidth[1]);
    expect(editorWidth[1]).toBeLessThanOrEqual(390);
    expect(await effects.locator("optgroup").evaluateAll(groups => groups.map(group => [
        group.label, Array.from(group.children, option => option.textContent),
    ]))).toEqual([
        ["Note behavior", ["transition type", "chord type", "pitch shift", "detune", "vibrato"]],
        ["Synthesis", ["note filter"]],
        ["Post effects", ["distortion", "bitcrusher", "panning", "chorus", "echo", "reverb"]],
    ]);
    for (const label of ["distortion", "bitcrusher", "panning", "echo", "note filter"]) {
        await effects.selectOption({ label });
        await expect(effects.locator("option").filter({ hasText: "✓ " + label })).toHaveCount(1);
    }
    const effectsMask = names => names.reduce((mask, name) => mask | (1 << Config.effectNames.indexOf(name)), 0);
    const readEffects = () => new Song(Song.songStringFromUrl(page.url())).channels[0].instruments[0].effects;
    await expect.poll(readEffects).toBe(effectsMask(["distortion", "bitcrusher", "panning", "echo", "note filter"]));
    expect(await page.locator(".instrument-section-label").allTextContents()).toEqual(["Note behavior", "Synthesis", "Post effects"]);

    await effects.scrollIntoViewIfNeeded();
    const rect = await effects.boundingBox();
    expect(rect.x).toBeGreaterThanOrEqual(0);
    expect(rect.x + rect.width).toBeLessThanOrEqual(390);
    await effects.selectOption({ label: "✓ distortion" });
    await expect.poll(readEffects).toBe(effectsMask(["bitcrusher", "panning", "echo", "note filter"]));
    await page.reload();
    await expect(effects.locator("option").filter({ hasText: "✓ echo" })).toHaveCount(1);
    await expect(effects.locator("option").filter({ hasText: "✓ distortion" })).toHaveCount(0);
});

for (const useControl of [false, true]) {
    test("channel actions and shortcut hints agree with keyboard mode " + useControl, async ({ page, context }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await context.addInitScript(useControl => {
            localStorage.setItem("enableChannelMuting", "false");
            localStorage.setItem("pressControlForShortcuts", String(useControl));
        }, useControl);
        const song = new Song();
        song.channels[0].name = "Lead";
        song.channels[0].patterns[0].notes.push(new Note(36, 0, 6, 6));
        song.channels[1].name = "Bass";
        await page.goto(song.toCompatibleUrl(editor));
        const actions = page.getByRole("combobox", { name: "Channel actions for Lead" });
        await expect(actions).toBeVisible();
        await expect(actions.locator('option[value="chnUp"]')).toBeDisabled();
        await expect(actions.locator('option[value="chnMute"]')).toBeDisabled();
        await expect(actions.locator('option[value="chnDown"]')).toBeEnabled();
        await actions.selectOption("chnDown");
        const names = () => new Song(Song.songStringFromUrl(page.url())).channels.slice(0, 2).map(channel => channel.name);
        await expect.poll(names).toEqual(["Bass", "Lead"]);

        const edit = page.locator('select:has(option[value="channelsUp"])');
        await expect(edit.locator('option[value="copy"]')).toContainText(useControl ? "Ctrl+C" : "(C)");
        await expect(edit.locator('option[value="channelsUp"]')).toContainText("Ctrl+↑");
        const preferences = page.locator('select:has(option[value="enableChannelMuting"])');
        await expect(preferences.locator('option[value="beatsPerBar"]')).toContainText(useControl ? "(Ctrl+G)" : "(G)");

        await page.keyboard.press("Control+ArrowUp");
        await expect.poll(names).toEqual(["Lead", "Bass"]);
        await edit.selectOption("channelsDown");
        await expect.poll(names).toEqual(["Bass", "Lead"]);

        await preferences.selectOption("enableChannelMuting");
        const mute = page.getByRole("button", { name: "Mute Lead", exact: true });
        await mute.press("Enter");
        await expect(mute).toHaveAttribute("aria-pressed", "true");
        await expect(actions.locator('option[value="chnMute"]')).toHaveText("Unmute Channel");
        expect(new Song(Song.songStringFromUrl(page.url())).barCount).toBe(song.barCount);
    });
}
