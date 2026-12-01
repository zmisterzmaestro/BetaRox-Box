const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const engine = { URL, document: { title: "" }, navigator: { platform: "Linux", userAgent: "Node" } };
runInNewContext(readFileSync("goldbox/website/beepbox_synth.js", "utf8"), engine);
const { Config, Song, Synth, Note } = engine.beepbox;
const plain = value => JSON.parse(JSON.stringify(value));

function makeSong(patch) {
    const song = new Song();
    song.channels[0].instruments[0].fromJsonObject(patch, false, false, false, false);
    song.channels[0].patterns[0].notes.push(new Note(36, 0, 24, 6));
    return song;
}

function roundTrips(song) {
    return [new Song(JSON.stringify(song.toJsonObject())), new Song(song.toBase64String())];
}

function render(song) {
    const synth = new Synth(song);
    const audio = new Float32Array(4096);
    synth.synthesize(audio, new Float32Array(audio.length), audio.length);
    assert.ok(audio.every(Number.isFinite));
    assert.ok(audio.some(sample => sample !== 0));
    return Buffer.from(audio.buffer);
}

test("FM6op self-feedback labels preserve operators 4, 5 and 6 in JSON and compact saves", () => {
    for (const operator of [4, 5, 6]) {
        const song = makeSong({ type: "FM6op" });
        const instrument = song.channels[0].instruments[0];
        // These positional IDs are already encoded by existing compact links.
        instrument.feedbackType6Op = operator;
        instrument.customFeedbackType.fromPreset(operator);
        for (const reopened of [song, ...roundTrips(song)]) {
            const patch = reopened.channels[0].instruments[0];
            assert.equal(patch.toJsonObject().feedbackType, operator + "⟲");
            assert.deepEqual(plain(patch.customFeedbackType.indices[operator - 1]), [operator]);
        }
    }
});

test("Custom Chip unison envelope reaches the synth and survives both serializers", () => {
    const patch = { type: "custom chip", unison: "octave" };
    const unison = Config.instrumentAutomationTargets.dictionary.unison.index;
    const song = makeSong({ ...patch, envelopes: [{ target: "unison", envelope: "none", perEnvelopeUpperBound: 0 }] });
    const instrument = song.channels[0].instruments[0];
    assert.ok(instrument.supportsEnvelopeTarget(unison, 0));
    assert.equal(instrument.toJsonObject().envelopes[0].target, "unison");
    const centered = render(song);
    assert.ok(!centered.equals(render(makeSong(patch))));
    for (const reopened of roundTrips(song)) assert.ok(render(reopened).equals(centered));
});

test("operator envelopes are selectable only for operators provided by the engine", () => {
    for (const [type, count] of [["FM", 4], ["FM6op", 6], ["chip", 0]]) {
        const instrument = makeSong({ type }).channels[0].instruments[0];
        for (const target of ["operatorFrequency", "operatorAmplitude"]) {
            const index = Config.instrumentAutomationTargets.dictionary[target].index;
            for (let slot = 0; slot <= 6; slot++) {
                assert.equal(instrument.supportsEnvelopeTarget(index, slot), slot < count, type + " " + target + " " + slot);
            }
        }
    }
});

const customPatch = {
    type: "FM6op",
    algorithm: "Custom",
    feedbackType: "Custom",
    feedbackAmplitude: 9,
    customAlgorithm: { carrierCount: 2, mods: [[4, 6], [3, 5], [], [], [], []] },
    customFeedback: { mods: [[6], [], [], [], [], [6]] },
    operators: Array.from({ length: 6 }, () => ({ frequency: "1×", amplitude: 10, waveform: "sine" })),
};

test("custom FM6op algorithm and feedback preserve graph and rendered audio", () => {
    const song = makeSong(customPatch);
    const expected = render(song);
    for (const reopened of roundTrips(song)) {
        const patch = plain(reopened.channels[0].instruments[0].toJsonObject());
        assert.deepEqual(patch.customAlgorithm, customPatch.customAlgorithm);
        assert.deepEqual(patch.customFeedback, customPatch.customFeedback);
        assert.ok(render(reopened).equals(expected));
    }
});

test("custom FM graph validation checks carriers, operator range and algorithm ordering", () => {
    for (const algorithm of [
        { carrierCount: 7, mods: customPatch.customAlgorithm.mods },
        { carrierCount: 1, mods: [[], [1], [], [], [], []] },
        { carrierCount: 1, mods: [[2]] },
    ]) {
        assert.throws(() => makeSong({ ...customPatch, customAlgorithm: algorithm }), /Invalid FM6op custom algorithm/);
    }
    assert.throws(() => makeSong({ ...customPatch, customFeedback: { mods: [[7], [], [], [], [], []] } }), /Invalid FM6op custom feedback/);
});
