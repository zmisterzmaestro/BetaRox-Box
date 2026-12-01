// Run after npm run setup && npm run build. Write the catalog to stdout.
const { execFileSync } = require("node:child_process");
const { resolve } = require("node:path");
const { runInNewContext } = require("node:vm");
const { rollup } = require("../goldbox/node_modules/rollup");
const { nodeResolve } = require("../goldbox/node_modules/@rollup/plugin-node-resolve");

async function loadEditor() {
    const build = resolve(__dirname, "../goldbox/build");
    const bundle = await rollup({
        input: "preset-audit",
        context: "exports",
        plugins: [{
            name: "preset-audit",
            resolveId(id) { return id === "preset-audit" ? id : null; },
            load(id) {
                if (id !== "preset-audit") return null;
                return `
                    export { EditorConfig } from "${build}/editor/EditorConfig.js";
                    export { ChangePreset } from "${build}/editor/changes.js";
                    export { Config, Song, Synth, Note } from "${build}/synth/synth.js";
                `;
            },
        }, nodeResolve()],
    });
    const { output } = await bundle.generate({ format: "iife", name: "beepbox" });
    const environment = {
        URL,
        Node: class {},
        Element: class {},
        document: {
            title: "",
            createTextNode: () => ({}),
            createElement: () => ({ setAttribute() {}, appendChild() {} }),
            head: { appendChild: node => node },
        },
        navigator: { userAgent: "Node", platform: "Linux" },
    };
    runInNewContext(output[0].code, environment);
    return environment.beepbox;
}

function serialize(instrument) {
    return JSON.parse(JSON.stringify(instrument.toJsonObject(), (_, value) =>
        ArrayBuffer.isView(value) ? Array.from(value) : value));
}

function changedFields(expected, actual) {
    return [...new Set([...Object.keys(expected), ...Object.keys(actual)])].filter(key =>
        JSON.stringify(expected[key]) !== JSON.stringify(actual[key]));
}

async function main() {
    const { EditorConfig, ChangePreset, Config, Song, Synth, Note } = await loadEditor();
    const rows = [];
    for (const category of EditorConfig.presetCategories) {
        for (const preset of category.presets) {
            if (!preset.settings) continue;
            const value = category.index * 64 + preset.index;
            const row = {
                category: category.name,
                name: preset.name,
                value,
                channel: preset.isNoise ? "drum" : "pitched",
                midiProgram: preset.midiProgram ?? null,
                generalMidi: preset.generalMidi === true,
                declared: preset.settings,
            };
            rows.push(row);
            let stage = "preset selection";
            try {
                const song = new Song();
                song.rhythm = 1;
                const channel = preset.isNoise ? song.pitchChannelCount : 0;
                const instrument = song.channels[channel].instruments[0];
                instrument.volume = 0;
                instrument.pan = Config.panCenter;
                instrument.panDelay = 0;
                new ChangePreset({ song, channel, getCurrentInstrument: () => 0, notifier: { changed() {} } }, value);
                row.effective = serialize(instrument);
                row.invalidEnvelopeTargets = Array.from(instrument.envelopes.slice(0, instrument.envelopeCount)).flatMap((envelope, index) =>
                    instrument.supportsEnvelopeTarget(envelope.target, envelope.index) ? [] : [index]);

                const notes = song.channels[channel].patterns[0].notes;
                const pitches = preset.isNoise ? Array.from({ length: Config.drumCount }, (_, i) => i) : [36];
                pitches.forEach((pitch, i) => notes.push(new Note(pitch, i * 6, (i + 1) * 6, Config.noteSizeMax, !!preset.isNoise)));

                stage = "JSON round trip";
                const jsonSong = new Song(JSON.stringify(song.toJsonObject()));
                row.jsonChangedFields = changedFields(row.effective, serialize(jsonSong.channels[channel].instruments[0]));

                stage = "compact round trip";
                const linkSong = new Song(song.toBase64String());
                const compact = serialize(linkSong.channels[channel].instruments[0]);
                row.compactChangedFields = changedFields(row.effective, compact);
                row.compactChangedValues = Object.fromEntries(row.compactChangedFields.map(key => [key, compact[key] ?? null]));

                stage = "offline render";
                const synth = new Synth(linkSong);
                synth.samplesPerSecond = 48000;
                synth.renderingSong = true;
                synth.warmUpSynthesizer(linkSong);
                const frames = Math.ceil(synth.getSamplesPerBar());
                const peak = [new Float32Array(frames), new Float32Array(frames)];
                synth.synthesize(peak[0], peak[1], frames);
                row.render = {
                    finite: peak.every(samples => samples.every(Number.isFinite)),
                    nonzero: peak.some(samples => samples.some(sample => sample !== 0)),
                };
            } catch (error) {
                row.error = { stage, message: error.message };
            }
        }
    }
    return {
        revision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: __dirname, encoding: "utf8" }).trim(),
        context: { rhythmIndex: 1, volume: 0, pan: "center", panDelay: 0, temperament: "12-TET" },
        total: rows.length,
        notes: [
            "Effective settings come from ChangePreset and the native instrument JSON serializer.",
            "Compact changes compare serialized fields after decoding. Null means the field is absent after decoding.",
            "Advanced filters stored under simple filter mode are omitted by compact serialization. Slot-zero subfilters are rebuilt from the base filter in advanced mode.",
            "Each pitch preset was rendered with one test note. Drum presets stepped through all 12 rows. Finite nonzero audio does not establish musical roles or drum identities.",
        ],
        presets: rows,
    };
}

main().then(catalog => process.stdout.write(JSON.stringify(catalog, null, 2) + "\n")).catch(error => {
    console.error(error);
    process.exitCode = 1;
});
