const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const engine = { URL, document: { title: "" }, navigator: { platform: "Linux", userAgent: "Node" } };
runInNewContext(readFileSync("goldbox/website/beepbox_synth.js", "utf8"), engine);
const { Instrument, Note, Song, Synth } = engine.beepbox;

function audition(type, settings) {
    const song = new Song();
    const instrument = song.channels[0].instruments[0];
    instrument.fromJsonObject({ type, ...settings }, false, false, false, false);
    song.channels[0].patterns[0].notes.push(new Note(65, 0, 24, 6));
    return song;
}

function render(song) {
    const synth = new Synth(song);
    const left = new Float32Array(4096);
    synth.synthesize(left, new Float32Array(left.length), left.length);
    return left;
}

function roundTrips(song) {
    return [song, new Song(JSON.stringify(song.toJsonObject())), new Song(song.toBase64String())];
}

test("legacy aliasing enables the raw waveform and survives export and reopen", () => {
    for (const type of ["chip", "custom chip", "PWM"]) {
        const song = audition(type, { effects: ["aliasing"] });
        const antialiased = audition(type, { effects: ["aliasing"], aliases: false });
        assert.notDeepEqual(render(song), render(antialiased));
        for (const reopened of roundTrips(song)) {
            const instrument = reopened.channels[0].instruments[0];
            const patch = instrument.toJsonObject();
            assert.equal(patch.aliases, true);
            assert.equal(patch.distortion, 0);
            assert.deepEqual(render(reopened), render(song));
        }
        assert.equal(antialiased.channels[0].instruments[0].aliases, false);
    }

    const noise = new Instrument(true, false);
    noise.fromJsonObject({ type: "noise", effects: ["aliasing"] }, true, false, false, false);
    assert.equal(noise.aliases, false);
    assert.ok(!noise.toJsonObject().effects.includes("distortion"));
});

test("the full PWM pulse width survives JSON and compact normalization", () => {
    const song = audition("PWM", { pulseWidth: 50 });
    for (const reopened of roundTrips(song)) {
        assert.equal(reopened.channels[0].instruments[0].pulseWidth, 50);
        assert.deepEqual(render(reopened), render(song));
    }
});
