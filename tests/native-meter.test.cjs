const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const engine = { URL, document: { title: "" }, navigator: { platform: "Linux", userAgent: "Node" } };
runInNewContext(readFileSync("goldbox/website/beepbox_synth.js", "utf8"), engine);
const { Channel, Config, Instrument, Note, Pattern, Song, Synth } = engine.beepbox;

function loadSong(denominators) {
    const url = new URL("https://example.test/editor/");
    url.searchParams.set("betaroxMeter", JSON.stringify({
        mode: "common",
        columns: denominators.map(denominator => ({ denominator, dots: 0 })),
        groupEnds: [],
    }));
    const song = new Song();
    Song.applyMeterProfileFromUrl(song, url.href);
    assert.ok(song.meterProfile);
    song.tempo = 120;
    return song;
}

function render(synth, samples) {
    const left = new Float32Array(samples);
    synth.synthesize(left, new Float32Array(samples), samples);
    return left;
}

for (const [label, denominators, expectedParts] of [
    ["4/4", Array(4).fill(4), 96],
    ["6/8", Array(6).fill(8), 72],
    ["7/8", Array(7).fill(8), 84],
    ["9/8", Array(9).fill(8), 108],
    ["11/8", Array(11).fill(8), 132],
    ["12/8", Array(12).fill(8), 144],
    ["custom with a 32nd-note column", [4, 4, 4, 4, 32], 99],
]) {
    test(label + " advances and wraps at the exact bar boundary", () => {
        const song = loadSong(denominators);
        song.loopStart = 0;
        song.loopLength = 2;
        song.channels[0].patterns[0].notes.push(new Note(36, expectedParts - 1, expectedParts, 3));
        song.channels[0].patterns[1].notes.push(new Note(40, 0, 1, 3));
        song.channels[0].bars[1] = 2;
        const synth = new Synth(song);
        synth.samplesPerSecond = 48000;
        const samplesPerPart = 1000;
        const barSamples = expectedParts * samplesPerPart;
        assert.equal(synth.getSamplesPerBar(), barSamples);
        assert.equal(synth.getTotalSamples(false, false, 0), 2 * barSamples);

        render(synth, barSamples - samplesPerPart);
        assert.equal(synth.getCurrentPart(), expectedParts - 1);
        assert.equal(synth.bar, 0);
        assert.ok(render(synth, samplesPerPart).some(sample => sample !== 0));
        assert.equal(synth.bar, 1);
        assert.equal(synth.getTicksIntoBar(), 0);
        assert.equal(synth.playhead, 1);
        assert.ok(render(synth, samplesPerPart).some(sample => sample !== 0));
        render(synth, barSamples - samplesPerPart);
        assert.equal(synth.bar, 0);
        assert.equal(synth.getTicksIntoBar(), 0);

        synth.playhead = 1.5;
        assert.equal(synth.getTicksIntoBar(), expectedParts * Config.ticksPerPart / 2);
        render(synth, barSamples / 2);
        assert.equal(synth.bar, 0);
    });
}

test("7/8 count-in ends after one bar and starts the song metronome", () => {
    const synth = new Synth(loadSong(Array(7).fill(8)));
    synth.samplesPerSecond = 48000;
    synth.countInMetronome = true;
    synth.enableMetronome = true;
    const barSamples = synth.getSamplesPerBar();
    render(synth, barSamples - 1);
    assert.equal(synth.countInMetronome, true);
    render(synth, 1);
    assert.equal(synth.countInMetronome, false);
    assert.equal(synth.bar, 0);
    assert.equal(synth.getTicksIntoBar(), 0);
    assert.ok(render(synth, 240).some(sample => sample !== 0));
});

test("7/8 offline rendering reaches the final boundary at the predicted sample", () => {
    const song = loadSong(Array(7).fill(8));
    song.barCount = song.loopLength = 2;
    song.loopStart = 0;
    const synth = new Synth(song);
    synth.samplesPerSecond = 48000;
    synth.renderingSong = true;
    synth.loopRepeatCount = 0;
    const samples = synth.getTotalSamples(true, true, 0);
    render(synth, samples - 1);
    assert.equal(synth.bar, 1);
    render(synth, 1);
    assert.equal(synth.bar, 0);
    assert.equal(synth.getTicksIntoBar(), 0);
});

function addSongMod(song, setting, start, end, value) {
    const channel = new Channel();
    const instrument = new Instrument(false, true);
    instrument.modulators[0] = Config.modulators.dictionary[setting].index;
    instrument.modChannels[0] = -1;
    const pattern = new Pattern();
    pattern.notes.push(new Note(Config.modCount - 1, start, end, value));
    channel.instruments.push(instrument);
    channel.patterns.push(pattern);
    channel.bars = Array(song.barCount).fill(0);
    channel.bars[0] = 1;
    song.channels.push(channel);
    song.modChannelCount++;
}

test("7/8 advances at the modulated tempo", () => {
    const song = loadSong(Array(7).fill(8));
    const tempo = Config.modulators.dictionary.tempo;
    addSongMod(song, "tempo", 0, 84, 150 - tempo.convertRealFactor);
    const synth = new Synth(song);
    synth.samplesPerSecond = 48000;
    synth.renderingSong = true;
    synth.computeLatestModValues();
    // The first tick uses the song tempo; the modulation applies from the next tick.
    const barSamples = 500 + (84 * Config.ticksPerPart - 1) * 400;
    render(synth, barSamples - 1);
    assert.equal(synth.bar, 0);
    render(synth, 1);
    assert.equal(synth.bar, 1);
    assert.equal(synth.getTicksIntoBar(), 0);
});

test("next-bar modulation still skips early in 7/8", () => {
    const song = loadSong(Array(7).fill(8));
    addSongMod(song, "next bar", 60, 61, 1);
    const synth = new Synth(song);
    synth.samplesPerSecond = 48000;
    synth.renderingSong = true;
    render(synth, 60000);
    assert.equal(synth.bar, 0);
    render(synth, 1);
    assert.equal(synth.bar, 1);
    assert.equal(synth.getTicksIntoBar(), 0);
});


test("duration estimates distinguish full song, saved loop, and temporary bar range without mutation", () => {
    for (const [denominators, secondsPerBar] of [
        [Array(4).fill(4), 2],
        [Array(6).fill(8), 1.5],
        [Array(12).fill(8), 3],
        [[4,4,4,4,32], 2.0625],
    ]) {
        const song = loadSong(denominators);
        song.barCount = 8;
        song.loopStart = 2;
        song.loopLength = 3;
        const synth = new Synth(song);
        synth.samplesPerSecond = 48000;
        const original = song.toBase64String();
        assert.equal(synth.getTotalSamples(true, true, 0), secondsPerBar * 8 * 48000);
        assert.equal(synth.getTotalSamples(false, false, 0), secondsPerBar * 3 * 48000);
        assert.equal(synth.getTotalSamples(false, false, 0, {start: 1, end: 3}), secondsPerBar * 2 * 48000);
        assert.equal(synth.getTotalSamples(false, false, 0, {start: 3, end: 3}), -1);
        assert.equal(song.toBase64String(), original);
        song.tempo = 60;
        assert.equal(synth.getTotalSamples(true, true, 0), secondsPerBar * 16 * 48000);
    }
});
