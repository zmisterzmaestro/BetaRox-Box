const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const engine = { URL, document: { title: "" }, navigator: { platform: "Linux", userAgent: "Node" } };
runInNewContext(readFileSync("goldbox/website/beepbox_synth.js", "utf8"), engine);
const { Channel, Config, Instrument, Note, Pattern, Song, Synth } = engine.beepbox;

function makeSong({ temperament = 0, detune = 0, envelope, envelopeShape = "none", instrumentMod, songMod } = {}) {
    const song = new Song();
    song.temperament = temperament;
    const instrument = song.channels[0].instruments[0];
    instrument.fromJsonObject({
        type: "chip", wave: "triangle", effects: ["detune"], detuneCents: detune,
        envelopes: envelope == null ? [] : [{
            target: "detune", envelope: envelopeShape, perEnvelopeUpperBound: envelope,
        }],
    }, false, false, false, false);
    song.channels[0].patterns[0].notes.push(new Note((song.pitchesPerOctave === 14 ? 80 : 69) - song.keys[song.key].basePitch, 0, 48, 3));
    if (instrumentMod != null || songMod != null) {
        const mod = new Channel();
        const modInstrument = new Instrument(false, true);
        modInstrument.fromJsonObject({ type: "mod" }, false, true, false, false);
        mod.instruments.push(modInstrument);
        for (let i = 0; i < song.patternsPerChannel; i++) mod.patterns.push(new Pattern());
        for (const [lane, setting, channel, amount] of [
            [0, "detune", 0, instrumentMod],
            [1, "song detune", -1, songMod],
        ]) {
            if (amount == null) continue;
            const modulator = Config.modulators.dictionary[setting];
            modInstrument.modulators[lane] = modulator.index;
            modInstrument.modChannels[lane] = channel;
            mod.patterns[0].notes.push(new Note(Config.modCount - 1 - lane, 0, 48, amount - modulator.convertRealFactor));
        }
        mod.bars.push(1, ...Array(song.barCount - 1).fill(0));
        song.channels.push(mod);
        song.modChannelCount++;
    }
    return song;
}

function render(song) {
    const synth = new Synth(song);
    synth.samplesPerSecond = 48000;
    synth.renderingSong = true;
    synth.warmUpSynthesizer(song);
    synth.computeLatestModValues();
    const left = new Float32Array(12000);
    synth.synthesize(left, new Float32Array(left.length), left.length);
    return left;
}

function frequency(samples) {
    const crossings = [];
    for (let i = 1000; i < samples.length; i++) {
        if (samples[i - 1] < 0 && samples[i] >= 0) {
            crossings.push(i - 1 - samples[i - 1] / (samples[i] - samples[i - 1]));
        }
    }
    return 48000 * (crossings.length - 1) / (crossings.at(-1) - crossings[0]);
}

test("zero envelope leaves a neutral instrument at concert pitch", () => {
    const hz = frequency(render(makeSong({ envelope: 0 })));
    assert.ok(Math.abs(hz - 440) < 0.05, "measured " + hz + " Hz");
});

test("signed detune scales around neutral in every tuning mode", () => {
    for (let temperament = 0; temperament < Config.temperaments.length; temperament++) {
        for (const detune of [-120, 120]) {
            for (const envelope of [0, 0.5, 1]) {
                const actual = render(makeSong({ temperament, detune, envelope }));
                const expected = render(makeSong({ temperament, detune: detune * envelope }));
                assert.deepEqual(actual, expected);
            }
        }
    }
});

test("instrument automation replaces static detune before adding song automation and applying the envelope", () => {
    for (const envelope of [0, 0.5, 1]) {
        const song = makeSong({ detune: 140, instrumentMod: -80, songMod: 10, envelope });
        const expected = render(makeSong({ detune: (-80 + 4 * 10) * envelope }));
        const fromLink = new Song(song.toBase64String());
        const fromJson = new Song(JSON.stringify(song.toJsonObject()));
        assert.deepEqual(render(song), expected);
        assert.deepEqual(render(fromLink), expected);
        assert.deepEqual(render(fromJson), expected);
    }
});

test("a moving detune envelope brings sharp and flat notes toward concert pitch", () => {
    const neutral = render(makeSong({ envelope: 1, envelopeShape: "twang" }));
    assert.deepEqual(neutral, render(makeSong()));
    for (const detune of [-120, 120]) {
        const audio = render(makeSong({ detune, envelope: 1, envelopeShape: "twang" }));
        const early = frequency(audio.subarray(0, 4500));
        const late = frequency(audio.subarray(7500));
        assert.ok(Math.sign(early - 440) === Math.sign(detune));
        assert.ok(Math.sign(late - 440) === Math.sign(detune));
        assert.ok(Math.abs(late - 440) < Math.abs(early - 440));
    }
});
