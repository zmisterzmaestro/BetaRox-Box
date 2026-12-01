const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const engine = { URL, document: { title: "" }, navigator: { platform: "Linux", userAgent: "Node" } };
runInNewContext(readFileSync("goldbox/website/beepbox_synth.js", "utf8"), engine);
const { Song, Synth } = engine.beepbox;

function render(rise, decay, sampleRate = 48000) {
    const song = new Song();
    song.limitRise = rise;
    song.limitDecay = decay;
    song.limitThreshold = song.compressionThreshold = 0.5;
    const synth = new Synth(song);
    synth.samplesPerSecond = sampleRate;
    synth.volume = 1;
    const highSamples = Math.round(sampleRate / 100);
    const left = new Float32Array(highSamples + sampleRate / 10).fill(0.25);
    left.fill(2, 0, highSamples);
    const right = left.map(value => -value * 0.25);
    synth.synthesize(left, right, left.length);
    return { left, right, highSamples };
}

test("limiter Rise changes the initial response and Decay changes recovery", () => {
    for (const sampleRate of [44100, 48000]) {
        const slowRise = render(2000, 4, sampleRate);
        const fastRise = render(10000, 4, sampleRate);
        assert.ok(fastRise.left[8] < slowRise.left[8]);
        const slowDecay = render(4000, 1, sampleRate);
        const fastDecay = render(4000, 30, sampleRate);
        const recoverySample = slowDecay.highSamples + Math.floor(sampleRate / 20);
        assert.equal(fastDecay.left[8], slowDecay.left[8]);
        assert.ok(fastDecay.left[recoverySample] > slowDecay.left[recoverySample]);
        assert.ok(fastDecay.left.every((sample, i) => fastDecay.right[i] === -sample * 0.25));
    }
});

test("limiter timing settings survive JSON and share links", () => {
    const song = new Song();
    song.limitRise = 8750;
    song.limitDecay = 25;
    const url = song.toCompatibleUrl("https://example.test/editor/");
    for (const reopened of [new Song(Song.songStringFromUrl(url)), new Song(JSON.stringify(song.toJsonObject()))]) {
        assert.equal(reopened.limitRise, 8750);
        assert.equal(reopened.limitDecay, 25);
    }
});

test("default timing follows the existing sample-by-sample gain law", () => {
    const sampleRate = 48000;
    const { left, highSamples } = render(4000, 4, sampleRate);
    let state = 0;
    for (let i = 0; i < left.length; i++) {
        const high = i < highSamples;
        const target = high ? 1.05 * (2 + 1 - 0.5 + (1 - 0.5)) : (0.25 + 1 - 0.5) * 0.8 + 0.25;
        const rate = state < target ? 4000 : 4;
        state += (target - state) * (1 - Math.pow(0.5, rate / sampleRate));
        const divisor = state >= 1 ? state * 1.05 : state * 0.8 + 0.25;
        assert.equal(left[i], Math.fround((high ? 2 : 0.25) / divisor));
    }
});
