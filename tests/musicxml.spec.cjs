const { test, expect } = require("@playwright/test");
const { readFileSync, writeFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");

const engine = { URL, document: { title: "" }, navigator: { platform: "Linux", userAgent: "Node" } };
runInNewContext(readFileSync("goldbox/website/beepbox_synth.js", "utf8"), engine);
const { Config, Note, Song } = engine.beepbox;
const editor = "http://127.0.0.1:4173/editor/";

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

function fixture(groups, denominator, patterns) {
    const song = new Song();
    const numerator = groups.reduce((sum, n) => sum + n, 0);
    song.tempo = 120;
    song.barCount = song.loopLength = patterns.length;
    song.beatsPerBar = numerator * 4 / denominator;
    song.meterProfile = {
        mode: denominator === 8 ? "compound" : "common",
        columns: Array.from({ length: numerator }, () => ({ denominator, dots: 0 })),
        groupEnds: groups.slice(0, -1).map((_, index) => groups.slice(0, index + 1).reduce((a, b) => a + b, 0)),
    };
    for (const channel of song.channels) channel.bars = Array(song.barCount).fill(0);
    for (const [bar, notes] of patterns.entries()) {
        song.channels[0].bars[bar] = bar + 1;
        song.channels[0].patterns[bar].notes = notes;
    }
    return song;
}

async function exportScore(page, song, format = "musicxml-simple", repeats = 1) {
    await page.goto(song.toCompatibleUrl(editor));
    const menu = value => page.locator("select").filter({ has: page.locator('option[value="' + value + '"]') });
    await menu("export").selectOption("export");
    await menu(format).selectOption(format);
    const dialog = page.waitForEvent("dialog").then(async dialog => {
        const message = dialog.message();
        await dialog.accept();
        return message;
    });
    const options = page.locator(".prompt").filter({ hasText: "Export Options" });
    if (repeats !== 1) await options.locator('input[type="number"]').fill(String(repeats));
    const downloaded = page.waitForEvent("download");
    await options.getByRole("button", { name: "Export", exact: true }).click();
    const xml = readFileSync(await (await downloaded).path(), "utf8");
    const path = test.info().outputPath(format + ".musicxml");
    writeFileSync(path, xml);
    await test.info().attach("export.musicxml", { path, contentType: "application/vnd.recordare.musicxml+xml" });
    return { xml, message: await dialog };
}

async function inspect(page, xml) {
    return await page.evaluate(source => {
        const doc = new DOMParser().parseFromString(source, "application/xml");
        const content = (element, selector) => element.querySelector(selector)?.textContent ?? null;
        if (doc.querySelector("parsererror")) throw new Error(doc.querySelector("parsererror").textContent);
        return {
            beats: content(doc, "beats"),
            denominator: Number(content(doc, "beat-type")),
            fifths: Number(content(doc, "fifths")),
            tempo: Number(doc.querySelector("sound").getAttribute("tempo")),
            dottedPulse: doc.querySelector("beat-unit-dot") != null,
            bpm: Number(content(doc, "per-minute")),
            measures: Array.from(doc.querySelectorAll("part > measure"), measure => Array.from(measure.querySelectorAll("note"), note => ({
                duration: Number(content(note, "duration")),
                type: content(note, "type"),
                dots: note.querySelectorAll("dot").length,
                chord: note.querySelector("chord") != null,
                rest: note.querySelector("rest") != null,
                measureRest: note.querySelector("rest")?.getAttribute("measure") === "yes",
                triplet: content(note, "actual-notes") === "3",
                step: content(note, "step"),
                octave: Number(content(note, "octave")),
                alter: Number(content(note, "alter")),
                beams: Array.from(note.querySelectorAll("beam"), node => node.textContent),
                ties: Array.from(note.querySelectorAll("tie"), node => node.getAttribute("type")),
            }))),
        };
    }, xml);
}

function total(notes) {
    return notes.reduce((sum, note) => sum + (note.chord ? 0 : note.duration), 0);
}

for (const [groups, expected] of [
    [[3, 3], "6"], [[2, 2, 3], "2+2+3"], [[3, 3, 3, 3], "12"],
]) {
    test(expected + "/8 exports and beams the native meter groups", async ({ page }) => {
        const count = groups.reduce((sum, n) => sum + n, 0);
        const notes = Array.from({ length: count }, (_, index) => new Note(48 + index % 3, index * 12, (index + 1) * 12, 6));
        const song = fixture(groups, 8, [notes, []]);
        const { xml } = await exportScore(page, song);
        const score = await inspect(page, xml);
        expect([score.beats, score.denominator]).toEqual([expected, 8]);
        expect(score.dottedPulse).toBe(groups.every(n => n === 3));
        expect([score.bpm, score.tempo]).toEqual([score.dottedPulse ? 80 : 120, 120]);
        expect(score.measures.map(total)).toEqual([count * 24, count * 24]);
        expect(score.measures[0].map(note => note.beams[0])).toEqual(groups.flatMap(n => n === 3 ? ["begin", "continue", "end"] : ["begin", "end"]));
        expect(score.measures[1][0].measureRest).toBe(true);
    });
}

test("4/4 exports long values, chords, written pitch, syncopation and cross-bar ties", async ({ page }) => {
    const whole = new Note(41, 0, 96, 6);
    whole.pitches = [41, 45];
    const held = new Note(41, 0, 24, 6);
    held.pitches = [45, 41];
    held.continuesLastPattern = true;
    const song = fixture([4], 4, [
        [whole],
        [held, new Note(41, 24, 96, 6)],
        [new Note(41, 12, 36, 6), new Note(41, 48, 96, 6)],
        [],
    ]);
    song.key = Config.keys.dictionary.F.index;
    song.scale = Config.scales.dictionary.Major.index;
    song.channels[0].instruments[0].octaveOffset = 1;
    const { xml } = await exportScore(page, song);
    const score = await inspect(page, xml);
    expect(score.fifths).toBe(-1);
    expect(score.measures.map(total)).toEqual([192, 192, 192, 192]);
    expect(score.measures[0][0]).toMatchObject({ type: "whole", step: "B", alter: -1, octave: 4, ties: ["start"] });
    expect(score.measures[0][1]).toMatchObject({ chord: true, ties: ["start"] });
    expect(score.measures[1][0].ties).toEqual(["stop"]);
    expect(score.measures[1][1].ties).toEqual(["stop"]);
    expect(score.measures[1][2]).toMatchObject({ type: "half", dots: 1 });
    const sounding = score.measures[2].filter(note => !note.rest);
    expect(sounding.map(note => [note.type, note.ties])).toEqual([
        ["eighth", ["start"]], ["eighth", ["stop"]], ["half", []],
    ]);
});

test("native meter honors the selected grid and reports quantization collisions", async ({ page }) => {
    const song = fixture([4], 4, [[new Note(48, 1, 2, 6), new Note(51, 2, 3, 6)]]);
    const coarse = await exportScore(page, song);
    expect(coarse.message).toContain("Overlaps after quantization shortened or removed 1 note");
    const fine = await exportScore(page, song, "musicxml-fine");
    const [coarseScore, fineScore] = await Promise.all([inspect(page, coarse.xml), inspect(page, fine.xml)]);
    expect(coarseScore.measures[0].filter(note => !note.rest).map(note => note.duration)).toEqual([12]);
    expect(fineScore.measures[0].filter(note => !note.rest).map(note => note.duration)).toEqual([6, 6]);
    expect(total(fineScore.measures[0])).toBe(192);
});

test("a legacy compound export preserves the editor beat and a native triplet remains a tuplet", async ({ page }) => {
    const song = fixture([4], 4, [[new Note(48, 0, 8, 6), new Note(50, 8, 16, 6), new Note(52, 16, 24, 6)]]);
    song.rhythm = 0;
    const simple = await exportScore(page, song);
    song.meterProfile = null;
    const compound = await exportScore(page, song, "musicxml-compound");
    const [simpleScore, compoundScore] = await Promise.all([inspect(page, simple.xml), inspect(page, compound.xml)]);
    expect(simpleScore.measures[0].slice(0, 3).map(note => [note.duration, note.triplet])).toEqual([[16, true], [16, true], [16, true]]);
    expect(compoundScore.measures[0].slice(0, 3).map(note => [note.duration, note.triplet])).toEqual([[24, false], [24, false], [24, false]]);
    expect([compoundScore.beats, compoundScore.denominator, compoundScore.bpm, compoundScore.tempo]).toEqual(["12", 8, 120, 180]);
    expect(total(compoundScore.measures[0])).toBe(288);
});

test("compound meter retains a full-bar dotted half and spells a silent pulse as a dotted rest", async ({ page }) => {
    const song = fixture([3, 3], 8, [[new Note(48, 0, 72, 6)], [new Note(48, 36, 72, 6)]]);
    const { xml } = await exportScore(page, song);
    const score = await inspect(page, xml);
    expect(score.measures.map(total)).toEqual([144, 144]);
    expect(score.measures[0][0]).toMatchObject({ duration: 144, type: "half", dots: 1, ties: [] });
    expect(score.measures[1][0]).toMatchObject({ rest: true, duration: 72, type: "quarter", dots: 1 });
});

test("cross-bar ties connect the actual neighboring bars when a loop is expanded", async ({ page }) => {
    const opening = new Note(48, 0, 24, 6);
    opening.continuesLastPattern = true;
    const song = fixture([4], 4, [[opening], [new Note(48, 72, 96, 6)]]);
    const { xml } = await exportScore(page, song, "musicxml-simple", 2);
    const score = await inspect(page, xml);
    expect(score.measures.map(total)).toEqual([192, 192, 192, 192]);
    expect(score.measures.map(measure => measure.find(note => !note.rest).ties)).toEqual([[], ["start"], ["stop"], []]);
});
