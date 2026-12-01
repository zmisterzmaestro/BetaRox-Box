const assert = require("node:assert/strict");
const { resolve } = require("node:path");
const { before, test } = require("node:test");
const { runInNewContext } = require("node:vm");
const { rollup } = require("../goldbox/node_modules/rollup");

let api;
before(async () => {
    const sources = resolve("goldbox/build");
    const bundle = await rollup({
        input: "mod-routing-test",
        context: "exports",
        plugins: [{
            name: "mod-routing-test",
            resolveId(id) { return id === "mod-routing-test" ? id : null; },
            load(id) {
                if (id !== "mod-routing-test") return null;
                return `
                    export { ChangeAddChannel, ChangeAddChannelInstrument, ChangeChannelCount, ChangeChannelOrder,
                        ChangeInstrumentsFlags, ChangeRemoveChannel, ChangeRemoveChannelInstrument } from "${sources}/editor/changes.js";
                    export { Song, Synth, Instrument, Note, Config } from "${sources}/synth/synth.js";
                `;
            },
        }, require("../goldbox/node_modules/@rollup/plugin-node-resolve").nodeResolve()],
    });
    const { output } = await bundle.generate({ format: "iife", name: "routing" });
    const engine = {
        URL,
        Node: class {},
        Element: class {},
        document: {
            title: "",
            createTextNode: () => ({}),
            createElement: () => ({ setAttribute() {}, appendChild() {} }),
            head: { appendChild: node => node },
        },
        navigator: { platform: "Linux", userAgent: "Node" },
    };
    runInNewContext(output[0].code, engine);
    api = engine.routing;
});

function fixture() {
    const { Song, Synth, ChangeChannelCount } = api;
    const song = new Song();
    song.patternInstruments = true;
    const doc = {
        song, synth: new Synth(song), channel: 0, bar: 0,
        viewedInstrument: Array(10).fill(0),
        notifier: { changed() {} },
        selection: { scrollToSelectedPattern() {} },
        getCurrentInstrument() { return this.viewedInstrument[this.channel]; },
    };
    new ChangeChannelCount(doc, 3, 2, 2);
    return doc;
}

function route(instrument, lane, channel, target = 0) {
    instrument.modChannels[lane] = channel;
    instrument.modInstruments[lane] = target;
    instrument.modulators[lane] = api.Config.modulators.dictionary[channel === -1 ? "tempo" : "pan"].index;
}

function expectRoute(song, modChannel, lane, channel, target) {
    const mod = modChannel.instruments[0];
    assert.equal(song.channels[mod.modChannels[lane]], channel);
    assert.equal(mod.modInstruments[lane], target);
    assert.equal(mod.modulators[lane], api.Config.modulators.dictionary.pan.index);
}

test("instrument edits preserve specific instruments, All and Active on the destination channel", () => {
    const { ChangeAddChannelInstrument, ChangeRemoveChannelInstrument, Note } = api;
    const doc = fixture();
    const { song } = doc;
    const destination = song.channels[0];
    const modChannel = song.channels[5];
    const mod = modChannel.instruments[0];
    new ChangeAddChannelInstrument(doc);
    new ChangeAddChannelInstrument(doc);
    const survivor = destination.instruments[2];
    for (const [lane, target] of [0, 1, 2, 3, 4].entries()) route(mod, lane, 0, target);
    route(mod, 5, 1, 0);
    modChannel.bars[0] = 1;
    modChannel.patterns[0].notes.push(new Note(api.Config.modCount - 3, 0, 10, 25));
    doc.synth.playhead = 0.5;

    new ChangeAddChannelInstrument(doc);
    assert.deepEqual(Array.from(mod.modInstruments), [0, 1, 2, 4, 5, 0]);
    doc.viewedInstrument[0] = 1;
    new ChangeRemoveChannelInstrument(doc);
    assert.equal(mod.modChannels[1], -2);
    assert.equal(mod.modulators[1], 0);
    assert.equal(destination.instruments[1], survivor);
    expectRoute(song, modChannel, 2, destination, 1);
    expectRoute(song, modChannel, 3, destination, 3);
    expectRoute(song, modChannel, 4, destination, 4);
    expectRoute(song, modChannel, 5, song.channels[1], 0);
    assert.equal(doc.synth.isModActive(api.Config.modulators.dictionary.pan.index, 0, 1), true);
    assert.equal(doc.synth.isModActive(api.Config.modulators.dictionary.pan.index, 0, 2), false);
    const reopened = new api.Song(song.toBase64String());
    assert.deepEqual(Array.from(reopened.channels[5].instruments[0].modInstruments), [0, 0, 1, 3, 4, 0]);
});

test("channel shifts preserve targets and inserting a mod channel keeps it in its group", () => {
    const { ChangeAddChannel, ChangeChannelCount, ChangeChannelOrder, ChangeRemoveChannel } = api;
    const doc = fixture();
    const { song } = doc;
    const [lead, bass, harmony, kit, percussion, modChannel, otherMod] = song.channels;
    const mod = modChannel.instruments[0];
    route(mod, 0, 0);
    route(mod, 1, 2);
    route(mod, 2, 3);
    route(mod, 3, 4);
    route(mod, 4, -1);

    new ChangeChannelOrder(doc, 0, 0, 2);
    assert.equal(song.channels[0], bass);
    expectRoute(song, modChannel, 0, lead, 0);
    expectRoute(song, modChannel, 1, harmony, 0);
    new ChangeAddChannel(doc, 6, false, true);
    assert.equal(song.channels[5], modChannel);
    assert.equal(song.channels[7], otherMod);
    new ChangeAddChannel(doc, 4, true, false);
    expectRoute(song, modChannel, 2, kit, 0);
    expectRoute(song, modChannel, 3, percussion, 0);

    new ChangeChannelCount(doc, 2, 4, 3);
    assert.equal(mod.modChannels[0], -2);
    expectRoute(song, modChannel, 1, harmony, 0);
    expectRoute(song, modChannel, 3, percussion, 0);
    new ChangeRemoveChannel(doc, 2, 3);
    assert.equal(mod.modChannels[2], -2);
    expectRoute(song, modChannel, 3, percussion, 0);
    assert.equal(mod.modChannels[4], -1);
    assert.equal(mod.modulators[4], api.Config.modulators.dictionary.tempo.index);
});

test("first, last and truncated instrument targets are cleared without changing All or Active", () => {
    const { ChangeAddChannelInstrument, ChangeInstrumentsFlags, ChangeRemoveChannelInstrument } = api;
    for (const removedIndex of [0, 2]) {
        const doc = fixture();
        const { song } = doc;
        const destination = song.channels[0];
        const mod = song.channels[6].instruments[0];
        new ChangeAddChannelInstrument(doc);
        new ChangeAddChannelInstrument(doc);
        for (let lane = 0; lane < 5; lane++) route(mod, lane, 0, lane);
        const expected = destination.instruments.slice();
        expected.splice(removedIndex, 1);

        doc.viewedInstrument[0] = removedIndex;
        new ChangeRemoveChannelInstrument(doc);
        assert.equal(mod.modChannels[removedIndex], -2);
        assert.equal(mod.modulators[removedIndex], 0);
        assert.equal(mod.modInstruments[3], 2);
        assert.equal(mod.modInstruments[4], 3);
        for (const [lane, instrument] of expected.entries()) assert.equal(destination.instruments[lane], instrument);

        new ChangeInstrumentsFlags(doc, false, false);
        assert.equal(destination.instruments.length, 1);
        assert.equal(mod.modChannels[removedIndex === 0 ? 2 : 1], -2);
        assert.equal(mod.modInstruments[3], 1);
        assert.equal(mod.modInstruments[4], 2);
    }
});

test("reordering mod channels refreshes precedence and removing them clears cached values", () => {
    const { ChangeChannelCount, ChangeChannelOrder, Note, Config } = api;
    const doc = fixture();
    const { song, synth } = doc;
    for (const [i, channel] of song.channels.slice(5).entries()) {
        route(channel.instruments[0], 0, 0);
        channel.bars[0] = 1;
        channel.patterns[0].notes.push(new Note(Config.modCount - 1, 0, 10, 20 + i * 10));
    }
    const pan = Config.modulators.dictionary.pan.index;
    synth.playhead = 0.5;
    synth.computeLatestModValues();
    const earlier = synth.getModValue(pan, 0, 0);
    new ChangeChannelOrder(doc, 5, 5, 1);
    assert.equal(synth.getModValue(pan, 0, 0), earlier + 10);
    new ChangeChannelCount(doc, 3, 2, 0);
    assert.equal(synth.isModActive(pan, 0, 0), false);
});
