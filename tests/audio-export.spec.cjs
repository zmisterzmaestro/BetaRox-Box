const { test, expect } = require("@playwright/test");
const { readFileSync, writeFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");

const engine = { URL, document: { title: "" }, navigator: { platform: "Linux", userAgent: "Node" } };
runInNewContext(readFileSync("goldbox/website/beepbox_synth.js", "utf8"), engine);
const { Channel, Config, Instrument, Note, Pattern, Song, Synth } = engine.beepbox;
const editor = "http://127.0.0.1:4173/editor/";

test.beforeEach(async ({ context }) => {
    for (const [url, module] of [
        ["https://code.jquery.com/jquery-3.4.1.min.js", "jquery/dist/jquery.min.js"],
        ["https://cdnjs.cloudflare.com/ajax/libs/select2/4.0.7/js/select2.min.js", "select2/dist/js/select2.min.js"],
        ["https://cdnjs.cloudflare.com/ajax/libs/select2/4.0.7/css/select2.min.css", "select2/dist/css/select2.min.css"],
    ]) {
        await context.route(url, route => route.fulfill({ path: require.resolve(module), headers: { "access-control-allow-origin": "*" } }));
    }
});

function fixture(patterns, loopStart = 0, loopLength = patterns.length) {
    const song = new Song();
    song.beatsPerBar = 3.5;
    song.meterProfile = { mode: "compound", columns: Array.from({ length: 7 }, () => ({ denominator: 8, dots: 0 })), groupEnds: [2, 4] };
    song.tempo = 120;
    song.barCount = patterns.length;
    song.loopStart = loopStart;
    song.loopLength = loopLength;
    for (const channel of song.channels) channel.bars = Array(song.barCount).fill(0);
    for (const [bar, notes] of patterns.entries()) {
        song.channels[0].bars[bar] = bar + 1;
        song.channels[0].patterns[bar].notes = notes;
    }
    return song;
}

function addMod(song, name, bar, start, end, value, muted = false) {
    const channel = new Channel();
    const instrument = new Instrument(false, true);
    instrument.fromJsonObject({ type: "mod" }, false, true, false, false);
    const setting = Config.modulators.dictionary[name];
    instrument.modulators[0] = setting.index;
    instrument.modChannels[0] = -1;
    channel.instruments.push(instrument);
    for (let i = 0; i < song.patternsPerChannel; i++) channel.patterns.push(new Pattern());
    const note = new Note(Config.modCount - 1, start, end, value - setting.convertRealFactor);
    channel.patterns[0].notes.push(note);
    channel.bars.push(...Array(song.barCount).fill(0));
    channel.bars[bar] = 1;
    channel.muted = muted;
    song.channels.push(channel);
    song.modChannelCount++;
    return note;
}

async function openExport(page, format, { intro = true, outro = true, repeats = 1 } = {}) {
    const menu = value => page.locator("select").filter({ has: page.locator('option[value="' + value + '"]') });
    await menu("export").selectOption("export");
    await menu(format).selectOption(format);
    const options = page.locator(".prompt").filter({ hasText: "Export Options" });
    if (!intro) await options.locator('input[type="checkbox"]').first().uncheck();
    if (!outro) await options.locator('input[type="checkbox"]').last().uncheck();
    if (repeats !== 1) await options.locator('input[type="number"]').fill(String(repeats));
    return options.getByRole("button", { name: "Export", exact: true });
}

async function downloadAudio(page, button) {
    const downloaded = page.waitForEvent("download");
    await button.click();
    const download = await downloaded;
    return readFileSync(await download.path());
}

function wav(bytes) {
    expect(bytes.toString("ascii", 0, 4)).toBe("RIFF");
    expect(bytes.toString("ascii", 8, 16)).toBe("WAVEfmt ");
    expect(bytes.readUInt32LE(4)).toBe(bytes.length - 8);
    expect(bytes.readUInt32LE(40)).toBe(bytes.length - 44);
    expect([bytes.readUInt16LE(20), bytes.readUInt16LE(22), bytes.readUInt32LE(24), bytes.readUInt16LE(34)]).toEqual([1, 2, 48000, 16]);
    const frames = (bytes.length - 44) / 4;
    function peak(start, end) {
        let peak = 0;
        for (let i = start * 4 + 44; i < end * 4 + 44; i += 2) peak = Math.max(peak, Math.abs(bytes.readInt16LE(i)));
        return peak;
    }
    return { frames, peak };
}

test.describe("audio export without a service worker", () => {
    test.use({ serviceWorkers: "block" });

    test("WAV keeps release and effects across a repeated loop, independent of playback volume", async ({ page }) => {
        const song = fixture([[new Note(40, 0, 84, 6)], [], [new Note(48, 70, 84, 6)], [new Note(55, 0, 84, 6)]], 1, 2);
        song.channels[0].instruments[0].fromJsonObject({
            type: "chip", effects: ["echo", "reverb"], echoSustain: 75, echoDelayBeats: 0.25, reverb: 60,
            fadeInSeconds: 0, fadeOutTicks: 48,
        }, false, false, false, false);
        const url = song.toCompatibleUrl(editor);
        await page.goto(url);
        await page.locator('input[title="main volume"]').fill("0");
        const options = { intro: false, outro: false, repeats: 2 };
        const quiet = await downloadAudio(page, await openExport(page, "wav", options));
        const { frames, peak } = wav(quiet);
        expect(frames).toBe(4 * 84000);
        expect(peak(0, 24000)).toBe(0);
        expect(peak(168000, 180000)).toBeGreaterThan(100);
        expect(peak(frames - 240, frames)).toBeGreaterThan(100);

        await page.goto(url);
        await page.locator('input[title="main volume"]').fill("75");
        const loud = await downloadAudio(page, await openExport(page, "wav", options));
        expect(loud.equals(quiet)).toBe(true);
        expect(new Song(Song.songStringFromUrl(page.url())).barCount).toBe(4);

        song.channels[0].instruments[0].effects = 0;
        await page.goto(song.toCompatibleUrl(editor));
        const dry = wav(await downloadAudio(page, await openExport(page, "wav", options)));
        expect(dry.peak(192100, 208000)).toBe(0);
        expect(peak(192100, 208000)).toBeGreaterThan(0);
    });

    test("WAV follows inherited tempo, next-bar automation and muted modulation", async ({ page }) => {
        const song = fixture([[], [new Note(48, 0, 84, 6)], [new Note(51, 0, 84, 6)]], 1, 1);
        addMod(song, "tempo", 0, 0, 84, 150);
        addMod(song, "next bar", 1, 60, 61, 1);
        addMod(song, "next bar", 1, 12, 13, 1, true);
        await page.goto(song.toCompatibleUrl(editor));
        const loopOnly = await downloadAudio(page, await openExport(page, "wav", { intro: false, outro: false, repeats: 2 }));
        expect(wav(loopOnly).frames).toBe(2 * 60 * 2 * 400);

        await page.goto(song.toCompatibleUrl(editor));
        const full = await downloadAudio(page, await openExport(page, "wav"));
        // The tempo change takes effect after the first tick of the intro.
        expect(wav(full).frames).toBe(500 + (84 * 2 - 1 + 60 * 2 + 84 * 2) * 400);
    });

    test("WAV stops at the actual end of a tempo ramp", async ({ page }) => {
        const song = fixture([[new Note(48, 78, 84, 6)]]);
        const ramp = addMod(song, "tempo", 0, 0, 84, 120);
        ramp.pins[1].size += 70;
        const synth = new Synth(song);
        synth.samplesPerSecond = 48000;
        synth.loopRepeatCount = 0;
        synth.renderingSong = true;
        const expected = synth.synthesize(new Float32Array(84000), new Float32Array(84000), 84000);
        expect(expected).not.toBe(synth.getTotalSamples(true, true, 0));
        await page.goto(song.toCompatibleUrl(editor));
        const audio = wav(await downloadAudio(page, await openExport(page, "wav")));
        expect(audio.frames).toBe(expected);
        expect(audio.peak(audio.frames - 100, audio.frames)).toBeGreaterThan(0);
    });

    test("WAV names muted tracks and reports clipping without wrapping PCM samples", async ({ page }) => {
        const song = fixture([[new Note(48, 0, 24, 6)]]);
        song.channels[0].instruments[0].volume = Config.volumeRange / 2;
        song.masterGain = 5;
        song.limitRatio = 0;
        const muted = song.channels[1];
        muted.name = "Muted harmony";
        muted.muted = true;
        muted.bars[0] = 1;
        muted.patterns[0].notes = [new Note(55, 48, 84, 6)];
        const messages = [];
        page.on("dialog", async dialog => { messages.push(dialog.message()); await dialog.accept(); });
        await page.goto(song.toCompatibleUrl(editor));
        const audio = wav(await downloadAudio(page, await openExport(page, "wav")));
        expect(messages.some(message => message.includes("Muted harmony"))).toBe(true);
        expect(messages.some(message => message.includes("clipped at full scale"))).toBe(true);
        expect(audio.peak(0, 24000)).toBe(32767);
        expect(audio.peak(48000, 84000)).toBe(0);
    });

    test("MP3 loading failure leaves the export prompt usable", async ({ page }) => {
        await page.route("**/lame-1.2.0.min.js", route => route.abort());
        await page.goto(fixture([[new Note(48, 0, 84, 6)]]).toCompatibleUrl(editor));
        const exportButton = await openExport(page, "mp3");
        const failed = page.waitForEvent("dialog").then(async dialog => {
            const message = dialog.message();
            await dialog.accept();
            return message;
        });
        await exportButton.click();
        expect(await failed).toContain("The MP3 encoder could not load");
        await expect(exportButton).toBeVisible();
        const format = page.locator('select:has(option[value="mp3"])');
        await format.selectOption("wav");
        expect(wav(await downloadAudio(page, exportButton)).frames).toBe(84000);
    });
});

test("the first MP3 export works with the network offline after the editor caches its assets", async ({ page, context }) => {
    await page.goto(fixture([[new Note(48, 0, 84, 6)]]).toCompatibleUrl(editor));
    await expect.poll(() => page.evaluate(async () => navigator.serviceWorker.controller != null && !!await caches.match("/editor/lame-1.2.0.min.js"))).toBe(true);
    expect(await page.evaluate(() => window.lamejs === undefined)).toBe(true);
    await context.setOffline(true);
    const bytes = await downloadAudio(page, await openExport(page, "mp3"));
    writeFileSync(test.info().outputPath("offline.mp3"), bytes);
    const decoded = await page.evaluate(async samples => {
        const context = new OfflineAudioContext(2, 1, 44100);
        const audio = await context.decodeAudioData(Uint8Array.from(samples).buffer);
        return { frames: audio.length, channels: audio.numberOfChannels, rate: audio.sampleRate,
            audible: audio.getChannelData(0).some(sample => Math.abs(sample) > 0.01) };
    }, Array.from(bytes));
    expect(decoded).toMatchObject({ channels: 2, rate: 44100, audible: true });
    expect(decoded.frames).toBeGreaterThanOrEqual(77175);
    expect(decoded.frames).toBeLessThanOrEqual(77175 + 2304);
});
