const { test, expect } = require("@playwright/test");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");

const engine = { URL, document: { title: "" }, navigator: { platform: "Linux", userAgent: "Node" } };
runInNewContext(readFileSync("goldbox/website/beepbox_synth.js", "utf8"), engine);
const { Channel, Config, Instrument, Note, Pattern, Song } = engine.beepbox;

test("removing an instrument preserves routing through undo, redo, and reload", async ({ page, context }) => {
    for (const [url, module] of [
        ["https://code.jquery.com/jquery-3.4.1.min.js", "jquery/dist/jquery.min.js"],
        ["https://cdnjs.cloudflare.com/ajax/libs/select2/4.0.7/js/select2.min.js", "select2/dist/js/select2.min.js"],
        ["https://cdnjs.cloudflare.com/ajax/libs/select2/4.0.7/css/select2.min.css", "select2/dist/css/select2.min.css"],
    ]) {
        await context.route(url, route => route.fulfill({ path: require.resolve(module), headers: { "access-control-allow-origin": "*" } }));
    }

    const song = new Song();
    song.patternInstruments = true;
    for (let i = 1; i <= 2; i++) {
        const instrument = new Instrument(false, false);
        instrument.fromJsonObject({ type: "chip", octaveOffset: i }, false, false, false, false);
        song.channels[0].instruments.push(instrument);
    }
    const modulation = new Channel();
    const instrument = new Instrument(false, true);
    instrument.fromJsonObject({ type: "mod" }, false, true, false, false);
    for (const [lane, target] of [1, 2, 3, 4].entries()) {
        instrument.modChannels[lane] = 0;
        instrument.modInstruments[lane] = target;
        instrument.modulators[lane] = Config.modulators.dictionary.pan.index;
    }
    modulation.instruments.push(instrument);
    for (let i = 0; i < song.patternsPerChannel; i++) modulation.patterns.push(new Pattern());
    modulation.patterns[0].notes.push(new Note(Config.modCount - 2, 0, 12, 30));
    modulation.bars.push(1, ...Array(song.barCount - 1).fill(0));
    song.channels.push(modulation);
    song.modChannelCount = 1;

    await page.goto(song.toCompatibleUrl("http://127.0.0.1:4173/editor/"));
    const menu = value => page.locator("select").filter({ has: page.locator('option[value="' + value + '"]') });
    const routes = () => {
        const reopened = new Song(Song.songStringFromUrl(page.url()));
        const mod = reopened.channels.at(-1).instruments[0];
        return {
            offsets: Array.from(reopened.channels[0].instruments, instrument => instrument.octaveOffset),
            channels: Array.from(mod.modChannels).slice(0, 4),
            targets: Array.from(mod.modInstruments).slice(0, 4),
        };
    };

    await page.locator(".instrument-bar").filter({ has: page.locator(".remove-instrument") })
        .getByRole("button", { name: "2", exact: true }).click();
    await page.locator(".remove-instrument").click();
    const removed = { offsets: [0, 2], channels: [-2, 0, 0, 0], targets: [0, 1, 2, 3] };
    await expect.poll(routes).toEqual(removed);
    await menu("undo").selectOption("undo");
    await expect.poll(routes).toEqual({ offsets: [0, 1, 2], channels: [0, 0, 0, 0], targets: [1, 2, 3, 4] });
    await menu("redo").selectOption("redo");
    await expect.poll(routes).toEqual(removed);
    await page.reload();
    await expect.poll(routes).toEqual(removed);
});
