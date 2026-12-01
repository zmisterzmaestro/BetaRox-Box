const { test, expect } = require("@playwright/test");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");

const engine = { URL, document: { title: "" }, navigator: { platform: "Linux", userAgent: "Node" } };
runInNewContext(readFileSync("goldbox/website/beepbox_synth.js", "utf8"), engine);
const { Song, Note, Channel, Pattern, Instrument, Config } = engine.beepbox;
const editor = "http://127.0.0.1:4173/editor/";

function parseMidi(bytes) {
    let offset = 14;
    const meta = [];
    const notes = [];
    const controls = [];
    function variable() {
        let digit = bytes[offset++];
        let value = digit & 0x7f;
        while (digit & 0x80) {
            digit = bytes[offset++];
            value = (value << 7) | (digit & 0x7f);
        }
        return value;
    }
    while (offset < bytes.length) {
        const end = offset + 8 + bytes.readUInt32BE(offset + 4);
        offset += 8;
        let tick = 0;
        while (offset < end) {
            tick += variable();
            const status = bytes[offset++];
            if (status === 0xff) {
                const type = bytes[offset++];
                const size = variable();
                meta.push({ tick, type, data: Array.from(bytes.subarray(offset, offset + size)) });
                offset += size;
            } else {
                const type = status >> 4;
                if (type === 8 || type === 9) notes.push({ tick, type, pitch: bytes[offset], velocity: bytes[offset + 1], channel: status & 15 });
                if (type === 11 || type === 14) controls.push({ tick, type, data: [bytes[offset], bytes[offset + 1]], channel: status & 15 });
                offset += type === 12 || type === 13 ? 1 : 2;
            }
        }
    }
    return { quarter: bytes.readUInt16BE(12), meta, notes, controls };
}

test.use({ serviceWorkers: "block" });
test.beforeEach(async ({ context }) => {
    for (const [url, module] of [
        ["https://code.jquery.com/jquery-3.4.1.min.js", "jquery/dist/jquery.min.js"],
        ["https://cdnjs.cloudflare.com/ajax/libs/select2/4.0.7/js/select2.min.js", "select2/dist/js/select2.min.js"],
        ["https://cdnjs.cloudflare.com/ajax/libs/select2/4.0.7/css/select2.min.css", "select2/dist/css/select2.min.css"],
    ]) {
        await context.route(url, route => route.fulfill({ path: require.resolve(module), headers: { "access-control-allow-origin": "*" } }));
    }
});

function fixture(numerator, denominator, groups) {
    const song = new Song();
    song.tempo = 120;
    song.beatsPerBar = numerator * 4 / denominator;
    song.meterProfile = {
        mode: denominator === 8 ? "compound" : "common",
        columns: Array.from({ length: numerator }, () => ({ denominator, dots: 0 })),
        groupEnds: groups.slice(0, -1).map((_, i) => groups.slice(0, i + 1).reduce((a, b) => a + b, 0)),
    };
    song.barCount = song.loopLength = 2;
    const parts = song.beatsPerBar * 24;
    song.channels[0].bars[1] = 2;
    song.channels[0].patterns[0].notes.push(new Note(36, 8, 16, 6), new Note(38, parts - 8, parts, 6));
    song.channels[0].patterns[1].notes.push(new Note(40, 0, 8, 6));
    return song;
}

const menu = (page, value) => page.locator("select").filter({ has: page.locator('option[value="' + value + '"]') });

async function downloadMidi(page, song, { omitIntro = false, repeats = 1 } = {}) {
    await page.goto(song.toCompatibleUrl(editor));
    await menu(page, "export").selectOption("export");
    await menu(page, "midi").selectOption("midi");
    const options = page.locator(".prompt").filter({ hasText: "Export Options" });
    if (omitIntro) await options.locator('input[type="checkbox"]').first().uncheck();
    if (repeats !== 1) await options.locator('input[type="number"]').fill(String(repeats));
    const downloaded = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export", exact: true }).click();
    return readFileSync(await (await downloaded).path());
}

for (const [numerator, denominator, groups, clocks] of [
    [4, 4, [4], 24], [6, 8, [3, 3], 36], [7, 8, [2, 2, 3], 24],
    [9, 8, [3, 3, 3], 36], [12, 8, [3, 3, 3, 3], 36],
]) {
    test(numerator + "/" + denominator + " retains its signature and exact notes across MIDI export and import", async ({ page }) => {
        const song = fixture(numerator, denominator, groups);
        const bytes = await downloadMidi(page, song);
        const { quarter, meta, notes } = parseMidi(bytes);
        expect(meta.find(event => event.type === 0x58).data).toEqual([numerator, Math.log2(denominator), clocks, 8]);
        const part = quarter / 24;
        const bar = quarter * song.beatsPerBar;
        expect(notes.filter(note => note.type === 9).map(note => note.tick)).toEqual([8 * part, bar - 8 * part, bar]);
        expect(notes.filter(note => note.type === 8).map(note => note.tick)).toEqual([16 * part, bar, bar + 8 * part]);
        expect(meta.filter(event => event.type === 0x2f).every(event => event.tick === 2 * bar)).toBe(true);

        await menu(page, "import").selectOption("import");
        await page.locator('input[type="file"][accept*=".mid"]').setInputFiles({ name: "round-trip.mid", mimeType: "audio/midi", buffer: bytes });
        const reopen = () => new Song(Song.songStringFromUrl(page.url()));
        await expect.poll(() => reopen().pitchChannelCount).toBe(1);
        const imported = reopen();
        expect(imported.beatsPerBar).toBe(song.beatsPerBar);
        expect(imported.tempo).toBe(120);
        expect(imported.meterProfile.columns.length).toBe(numerator);
        expect(imported.meterProfile.columns[0].denominator).toBe(denominator);
        if (clocks === 36) expect(Array.from(imported.meterProfile.groupEnds)).toEqual(groups.slice(1).map((_, index) => 3 * (index + 1)));
        const notesAt = barIndex => Array.from(imported.getPattern(0, barIndex).notes, note => [note.start, note.end]);
        expect(notesAt(0)).toEqual([[8, 16], [song.beatsPerBar * 24 - 8, song.beatsPerBar * 24]]);
        expect(notesAt(1)).toEqual([[0, 8]]);
    });
}

test("tempo steps and ramps are exported in quarter-note BPM at their musical positions", async ({ page }) => {
    const song = fixture(7, 8, [2, 2, 3]);
    const channel = new Channel();
    const instrument = new Instrument(false, true);
    instrument.fromJsonObject({ type: "mod" }, false, true, false, false);
    const tempo = Config.modulators.dictionary.tempo;
    instrument.modChannels[0] = -1;
    instrument.modulators[0] = tempo.index;
    channel.instruments.push(instrument);
    for (let i = 0; i < song.patternsPerChannel; i++) channel.patterns.push(new Pattern());
    const note = new Note(Config.modCount - 1, 12, 16, 150 - tempo.convertRealFactor);
    note.pins[1].size = 180 - tempo.convertRealFactor;
    channel.patterns[0].notes.push(note);
    channel.bars.push(1, 0);
    song.channels.push(channel);
    song.modChannelCount = 1;

    const file = parseMidi(await downloadMidi(page, song));
    expect(file.meta.filter(event => event.type === 0x51)).toEqual([
        { tick: 0, type: 0x51, data: [0x07, 0xa1, 0x20] }, // 120 BPM.
        ...[150, 157.5, 165, 172.5, 180].map((bpm, index) => {
            const payload = Buffer.alloc(3);
            payload.writeUIntBE(Math.round(60000000 / bpm), 0, 3);
            return { tick: (12 + index) * file.quarter / 24, type: 0x51, data: Array.from(payload) };
        }),
    ]);

    song.loopStart = 1;
    song.loopLength = 1;
    channel.bars[1] = 2;
    channel.patterns[1].notes.push(new Note(Config.modCount - 1, 12, 24, 130 - tempo.convertRealFactor));
    await page.goto("about:blank");
    const repeated = parseMidi(await downloadMidi(page, song, { omitIntro: true, repeats: 2 }));
    const tempos = repeated.meta.filter(event => event.type === 0x51);
    expect(tempos.map(event => event.tick)).toEqual([0, 12 * repeated.quarter / 24]);
    expect(tempos.map(event => Math.round(60000000 / Buffer.from(event.data).readUIntBE(0, 3)))).toEqual([180, 130]);
    expect(repeated.meta.filter(event => event.type === 0x06).map(event => event.tick)).toEqual([0, 3.5 * repeated.quarter, 7 * repeated.quarter]);
});

test("MIDI import warns about later meter and tempo changes and uses the opening values", async ({ page }) => {
    const track = Buffer.from([
        0, 0xff, 0x58, 4, 7, 3, 24, 8,
        0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20,
        0, 0x90, 60, 100,
        96, 0x80, 60, 0,
        0, 0xff, 0x58, 4, 6, 3, 36, 8,
        0, 0xff, 0x51, 3, 0x06, 0x1a, 0x80,
        0, 0xff, 0x2f, 0,
    ]);
    const header = Buffer.from("4d546864000000060000000100604d54726b00000000", "hex");
    header.writeUInt32BE(track.length, 18);
    const bytes = Buffer.concat([header, track]);

    await page.goto(editor);
    await menu(page, "import").selectOption("import");
    const notified = page.waitForEvent("dialog").then(async dialog => {
        const message = dialog.message();
        await dialog.accept();
        return message;
    });
    await page.locator('input[type="file"][accept*=".mid"]').setInputFiles({ name: "changes.mid", mimeType: "audio/midi", buffer: bytes });
    expect(await notified).toContain("Later meter changes and tempo changes will be ignored");
    await expect.poll(() => new Song(Song.songStringFromUrl(page.url())).beatsPerBar).toBe(3.5);
    expect(new Song(Song.songStringFromUrl(page.url())).tempo).toBe(120);
});

function appendChannel(song, notes, type = "chip", muted = false) {
    const channel = new Channel();
    channel.muted = muted;
    const isNoise = type === "drumset";
    const instrument = new Instrument(isNoise, false);
    instrument.fromJsonObject({ type }, isNoise, false, false, false);
    channel.instruments.push(instrument);
    for (let i = 0; i < song.patternsPerChannel; i++) channel.patterns.push(new Pattern());
    channel.patterns[0].notes.push(...notes);
    channel.bars.push(1, 0);
    if (isNoise) {
        song.channels.push(channel);
        song.noiseChannelCount++;
    } else {
        song.channels.splice(song.pitchChannelCount++, 0, channel);
    }
    return channel;
}

test("separate kits share MIDI percussion, preserving simultaneous rows, attack levels and retriggers", async ({ page }) => {
    const song = fixture(7, 8, [2, 2, 3]);
    appendChannel(song, [
        new Note(0, 0, 12, 6, true),
        new Note(4, 12, 20, 3, true),
    ], "drumset");
    appendChannel(song, [
        new Note(8, 0, 8, 4, true),
        new Note(0, 8, 16, 2, true),
    ], "drumset");
    appendChannel(song, [new Note(5, 0, 8, 6, true)], "drumset", true);
    const warnings = [];
    page.on("dialog", async dialog => { warnings.push(dialog.message()); await dialog.accept(); });
    const { notes, quarter, controls } = parseMidi(await downloadMidi(page, song));
    const part = quarter / 24;
    const drums = notes.filter(note => note.channel === 9);
    expect(drums.filter(note => note.type === 9).map(note => [note.tick / part, note.pitch, note.velocity])).toEqual([
        [0, 36, 90], [0, 46, 60], [8, 36, 30], [12, 40, 45],
    ]);
    expect(drums.filter(note => note.type === 8 && note.pitch === 36).map(note => note.tick / part)).toEqual([8, 16]);
    expect(controls.filter(event => event.channel === 9 && event.type === 14)).toEqual([]);
    expect(warnings.join(" ")).toContain("1 overlapping percussion hit");
});

test("melodic overflow names the omitted tracks and keeps the reserved percussion channel free", async ({ page }) => {
    const song = fixture(4, 4, [4]);
    for (let i = 1; i < 17; i++) {
        const track = appendChannel(song, [new Note(36, 0, 8, 6)]);
        track.name = "Voice " + (i + 1);
    }
    const warnings = [];
    page.on("dialog", async dialog => { warnings.push(dialog.message()); await dialog.accept(); });
    const { notes } = parseMidi(await downloadMidi(page, song));
    expect(new Set(notes.map(note => note.channel)).size).toBe(15);
    expect(notes.some(note => note.channel === 9)).toBe(false);
    expect(warnings.join(" ")).toContain("Voice 16");
    expect(warnings.join(" ")).toContain("Voice 17");
});

test("tied pitched notes retain bend and volume pins without a MIDI retrigger", async ({ page }) => {
    const song = fixture(7, 8, [2, 2, 3]);
    const [first, second] = song.channels[0].patterns;
    const note = new Note(36, 72, 84, 4);
    note.pins[1].interval = 2;
    first.notes = [note];
    const continuation = new Note(38, 0, 12, 4);
    continuation.continuesLastPattern = true;
    continuation.pins[1].size = 2;
    second.notes = [continuation];
    const { quarter, notes, controls } = parseMidi(await downloadMidi(page, song));
    const part = quarter / 24;
    expect(notes.map(note => [note.type, note.tick / part])).toEqual([[9, 72], [8, 96]]);
    expect(controls.some(event => event.type === 14 && event.tick > 72 * part)).toBe(true);
    expect(controls.some(event => event.type === 11 && event.data[0] === 11 && event.tick > 84 * part)).toBe(true);
});

test("pitched arpeggio follows the instrument speed over the native bar", async ({ page }) => {
    const song = fixture(7, 8, [2, 2, 3]);
    const channel = song.channels[0];
    channel.instruments[0].fromJsonObject({
        type: "chip", effects: ["chord type"], chord: "arpeggio", arpeggioSpeed: 20,
    }, false, false, false, false);
    const chord = new Note(36, 0, 84, 6);
    chord.pitches = [36, 40, 43];
    channel.patterns[0].notes = [chord];
    channel.bars[1] = 0;
    const { notes } = parseMidi(await downloadMidi(page, song));
    const attacks = notes.filter(note => note.type === 9).map(note => note.tick);
    expect(attacks.slice(0, 4)).toEqual([0, 4, 8, 10]);
    expect(attacks.filter(tick => tick >= 90 && tick <= 100)).toEqual([90, 94, 98, 100]);
});
