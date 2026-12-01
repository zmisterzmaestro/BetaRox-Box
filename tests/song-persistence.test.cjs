const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const engine = { URL, document: { title: "" }, navigator: { platform: "Linux", userAgent: "Node" } };
runInNewContext(readFileSync("goldbox/website/beepbox_synth.js", "utf8"), engine);
const { Channel, Config, Instrument, Note, Pattern, Song, Synth } = engine.beepbox;
const baseUrl = "https://example.test/editor/";
const plain = value => JSON.parse(JSON.stringify(value));

function makeSong(denominators, temperament) {
    const song = new Song();
    const url = new URL(baseUrl);
    url.searchParams.set("betaroxMeter", JSON.stringify({
        mode: "common",
        columns: denominators.map(denominator => ({ denominator, dots: 0 })),
        groupEnds: [2],
    }));
    Song.applyMeterProfileFromUrl(song, url.href);
    song.temperament = temperament;
    song.referenceA4Hz = 432;
    song.channels[0].name = "Lead 🎵";
    song.channels[0].muted = true;
    song.channels[0].bars[1] = 2;
    song.loopStart = 1;
    song.loopLength = 2;
    const parts = song.beatsPerBar * Config.partsPerBeat;
    const note = new Note(36, parts - 3, parts, 3);
    note.pins.splice(1, 0, { interval: 1, time: 1, size: 2 });
    song.channels[0].patterns[0].notes.push(note);
    const nextNote = new Note(36, 0, 12, 3);
    nextNote.continuesLastPattern = true;
    song.channels[0].patterns[1].notes.push(nextNote);
    const mod = new Channel();
    const instrument = new Instrument(false, true);
    instrument.fromJsonObject({ type: "mod" }, false, true, false, false);
    instrument.modulators[0] = Config.modulators.dictionary.tempo.index;
    instrument.modChannels[0] = -1;
    mod.instruments.push(instrument);
    for (let i = 0; i < song.patternsPerChannel; i++) mod.patterns.push(new Pattern());
    mod.patterns[0].notes.push(new Note(Config.modCount - 1, parts - 2, parts, 10));
    mod.patterns[1].notes.push(new Note(Config.modCount - 1, 0, 12, 20));
    mod.bars.push(...Array(song.barCount).fill(0));
    mod.bars[0] = 1;
    mod.bars[1] = 2;
    song.channels.push(mod);
    song.modChannelCount++;
    return song;
}

function describe(song) {
    return plain({
        beats: song.beatsPerBar,
        profile: song.meterProfile,
        title: song.title,
        tuning: [song.temperament, song.referenceA4Hz],
        loop: [song.loopStart, song.loopLength],
        channels: song.channels.map(channel => ({
            name: channel.name,
            muted: channel.muted,
            bars: channel.bars,
            notes: channel.patterns.map(pattern => pattern.notes),
            mod: channel.instruments[0].modulators[0],
        })),
    });
}

test("exact native recovery and compatible share links preserve metered arrangements", () => {
    for (const denominators of [Array(7).fill(8), [4, 4, 4, 4, 32], Array(6).fill(8)]) {
        for (let temperament = 0; temperament < Config.temperaments.length; temperament++) {
            const song = makeSong(denominators, temperament);
            const exact = describe(song);
            assert.deepEqual(describe(new Song(song.toBase64String())), exact);
            const link = song.toCompatibleUrl(baseUrl);
            const url = new URL(link);
            assert.ok(/^#[gT][46]/.test(url.hash));
            assert.equal(new Song(url.hash).channels[0].patterns[0].notes[0].end, song.beatsPerBar * Config.partsPerBeat);
            assert.deepEqual(describe(new Song(Song.songStringFromUrl(link))), exact);

            const unnamed = song.toCompatibleUrl(baseUrl, false);
            const reopened = new Song(Song.songStringFromUrl(unnamed));
            exact.channels[0].name = "";
            assert.deepEqual(describe(reopened), exact);
        }
    }
});

test("native JSON persists meter, channel mutes and notes, and legacy JSON defaults to unmuted", () => {
    const song = makeSong([4, 4, 4, 4, 32], 0);
    const json = song.toJsonObject();
    const decoded = new Song(JSON.stringify(json));
    assert.deepEqual(describe(decoded), describe(song));
    delete json.channels[0].muted;
    decoded.fromJsonObject(json);
    assert.equal(decoded.channels[0].muted, false);
});

test("bare legacy compact songs still round trip and clear stale metadata", () => {
    const legacy = new Song();
    const original = legacy.toBase64String();
    assert.ok(original.startsWith("g4"));
    const reused = makeSong(Array(7).fill(8), 0);
    reused.fromBase64String(original);
    assert.equal(reused.meterProfile, null);
    assert.equal(reused.beatsPerBar, 8);
    assert.equal(reused.channels[0].muted, false);
    assert.equal(reused.toBase64String(), original);
});

test("older fractional share links decode patterns with the native meter before reading notes", () => {
    // g4 payload from the prior encoder: the header says 4 quarters, but the
    // pattern stream ends each bar at 99 parts, including the final note.
    const oldHash = "g4N07Unnamedn310s0k0l00e03t2ma3g0fj07r1O_U00000000i0o321T0v0pu00f0000qw42c00Oad040w2h0E0T0v0pu00f0000qw42c00Oad040w2h0E0T0v0pu00f0000qw42c00Oad040w2h0E0T2v0pu02f0000qw42c00Oad040w1E0b4x400000000h4g000000014h000000004h400000000p1hDjENe56zooVU00000";
    const song = makeSong([4, 4, 4, 4, 32], 0);
    const url = new URL(baseUrl);
    url.hash = oldHash;
    url.searchParams.set("betaroxMeter", JSON.stringify(song.meterProfile));
    const reopened = new Song(Song.songStringFromUrl(url.href));
    assert.equal(reopened.beatsPerBar, 4.125);
    assert.equal(reopened.channels[0].patterns[0].notes[0].end, 99);
    assert.equal(reopened.channels[0].patterns[1].notes[0].pitches[0], 40);
});

test("JSON and share links preserve all advanced filter modulation targets and their pins", () => {
    const song = makeSong(Array(6).fill(8), 0);
    const modChannel = song.channels.at(-1);
    const instrument = modChannel.instruments[0];
    for (let target = 0; target <= 2 * Config.filterMaxPoints; target++) {
        for (const [lane, setting] of ["eq filter", "note filter"].entries()) {
            instrument.modChannels[lane] = 0;
            instrument.modInstruments[lane] = 0;
            instrument.modulators[lane] = Config.modulators.dictionary[setting].index;
            instrument.modFilterTypes[lane] = target;
        }
        modChannel.patterns[0].notes = [
            new Note(Config.modCount - 1, 0, 12, target % 2 ? 25 : 5),
            new Note(Config.modCount - 2, 0, 12, target % 2 ? 26 : 6),
        ];
        const fromLink = new Song(Song.songStringFromUrl(song.toCompatibleUrl(baseUrl)));
        const fromJson = new Song(JSON.stringify(song.toJsonObject()));
        for (const reopened of [fromLink, fromJson]) {
            const mod = reopened.channels.at(-1);
            assert.deepEqual(plain(mod.instruments[0].modFilterTypes.slice(0, 2)), [target, target]);
            assert.deepEqual(plain(mod.patterns[0].notes), plain(modChannel.patterns[0].notes));
        }
    }
});

test("legacy, partial and invalid JSON filter targets default to morph per lane", () => {
    const song = makeSong(Array(6).fill(8), 0);
    const json = song.toJsonObject();
    const mod = json.channels.at(-1).instruments[0];
    delete mod.modFilterTypes;
    const readTargets = () => plain(new Song(JSON.stringify(json)).channels.at(-1).instruments[0].modFilterTypes);
    assert.deepEqual(readTargets(), Array(Config.modCount).fill(0));
    mod.modFilterTypes = [2, -1, 2 * Config.filterMaxPoints + 1, "3", 1.5];
    assert.deepEqual(readTargets(), [2, ...Array(Config.modCount - 1).fill(0)]);
});

test("JSON restores the same rendered filter automation as a share link", () => {
    const song = makeSong(Array(6).fill(8), 0);
    const lead = song.channels[0];
    lead.muted = false;
    lead.patterns[0].notes = [new Note(36, 0, 48, 3)];
    const leadInstrument = lead.instruments[0];
    leadInstrument.eqFilter.addPoint(Config.filterTypeNames.indexOf("low-pass"), 27, 7);
    leadInstrument.noteFilter.addPoint(Config.filterTypeNames.indexOf("peak"), 21, 7);
    leadInstrument.effects |= 1 << Config.effectNames.indexOf("note filter");

    const mod = song.channels.at(-1);
    const instrument = mod.instruments[0];
    for (const [lane, setting] of ["eq filter", "note filter"].entries()) {
        instrument.modChannels[lane] = 0;
        instrument.modInstruments[lane] = 0;
        instrument.modulators[lane] = Config.modulators.dictionary[setting].index;
        instrument.modFilterTypes[lane] = lane + 1;
    }
    mod.patterns[0].notes = [
        new Note(Config.modCount - 1, 0, 48, 8),
        new Note(Config.modCount - 2, 0, 48, 4),
    ];

    const render = reopened => {
        const synth = new Synth(reopened);
        synth.renderingSong = true;
        synth.warmUpSynthesizer(reopened);
        synth.computeLatestModValues();
        const left = new Float32Array(4096);
        synth.synthesize(left, new Float32Array(left.length), left.length);
        return left;
    };
    const json = song.toJsonObject();
    const fromLink = render(new Song(Song.songStringFromUrl(song.toCompatibleUrl(baseUrl))));
    const fromJson = render(new Song(JSON.stringify(json)));
    assert.ok(fromLink.some(sample => Math.abs(sample) > 0.0001));
    assert.ok(fromLink.every((sample, i) => Math.abs(sample - fromJson[i]) < 0.000001));

    delete json.channels.at(-1).instruments[0].modFilterTypes;
    const fromLegacyJson = render(new Song(JSON.stringify(json)));
    assert.ok(fromLink.some((sample, i) => Math.abs(sample - fromLegacyJson[i]) > 0.0001));
});

test("expanded JSON preserves the selected arrangement, loop region and playback", () => {
    const song = new Song();
    song.barCount = 5;
    song.loopStart = 1;
    song.loopLength = 2;
    song.channels[0].bars = [1, 2, 3, 4, 0];
    for (let i = 0; i < 4; i++) {
        song.channels[0].patterns[i].notes = [new Note(36 + i * 3, 0, 12, 4)];
    }
    for (const channel of song.channels.slice(1)) channel.bars = [0, 0, 0, 0, 0];
    song.channels[1].muted = true;
    song.channels[1].name = "Guide";
    song.tempo = 180;

    function render(source, start, repeats, bars) {
        const synth = new Synth(source);
        synth.samplesPerSecond = 8000;
        synth.goToBar(start);
        synth.loopRepeatCount = repeats - 1;
        synth.renderingSong = true;
        const buffer = new Float32Array(synth.getSamplesPerBar() * bars);
        synth.synthesize(buffer, new Float32Array(buffer.length), buffer.length);
        return Buffer.from(buffer.buffer);
    }

    for (const intro of [true, false]) {
        for (const outro of [true, false]) {
            for (let repeats = 1; repeats <= 4; repeats++) {
                const options = "intro=" + intro + ", outro=" + outro + ", repeats=" + repeats;
                const expected = [...(intro ? [1] : []), ...Array(repeats).fill([2, 3]).flat(), ...(outro ? [4, 0] : [])];
                const json = song.toJsonObject(intro, repeats, outro);
                assert.equal(json.introBars, intro ? 1 : 0, options);
                assert.equal(json.loopBars, 2 * repeats, options);
                assert.deepEqual(plain(json.channels[0].sequence), expected, options);

                const restored = new Song(JSON.stringify(json));
                assert.equal(restored.barCount, expected.length, options);
                assert.equal(restored.loopStart, json.introBars, options);
                assert.equal(restored.loopLength, json.loopBars, options);
                assert.deepEqual(plain(restored.channels[0].bars), expected, options);
                assert.equal(restored.channels[1].name, "Guide");
                assert.equal(restored.channels[1].muted, true);
                if (intro && outro && repeats === 1) assert.deepEqual(describe(restored), describe(song));
                const audio = render(restored, 0, 1, expected.length);
                assert.ok(audio.some(byte => byte !== 0));
                assert.ok(audio.equals(render(song, intro ? 0 : song.loopStart, repeats, expected.length)), options);

                const playback = new Synth(restored);
                playback.goToBar(restored.loopStart);
                for (let bar = 0; bar < restored.loopLength; bar++) playback.skipBar();
                assert.equal(playback.bar, restored.loopStart, options);
            }
        }
    }
});

test("short JSON sequences clamp supplied and default loop markers to valid bars", () => {
    const json = new Song().toJsonObject();
    for (const channel of json.channels) channel.sequence = [1, 0];
    delete json.loopBars;
    assert.equal(new Song(JSON.stringify(json)).loopLength, 2);
    json.introBars = 10;
    json.loopBars = 0;
    const restored = new Song(JSON.stringify(json));
    assert.equal(restored.loopStart, 1);
    assert.equal(restored.loopLength, 1);
});
