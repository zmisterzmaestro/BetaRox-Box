const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const typescript = require("../goldbox/node_modules/typescript");

global.document ??= { title: "" };
require.extensions[".ts"] = (module, filename) => {
    const source = fs.readFileSync(filename, "utf8");
    const output = typescript.transpileModule(source, {
        compilerOptions: {
            module: typescript.ModuleKind.CommonJS,
            target: typescript.ScriptTarget.ES2020,
            esModuleInterop: true,
        },
    }).outputText;
    module._compile(output, filename);
};

const { Song, Note } = require("../goldbox/synth/synth.ts");
const { EditorConfig } = require("../goldbox/editor/EditorConfig.ts");
const { makeMusicXml } = require("../goldbox/editor/MusicXml.ts");

function exportOneNote(pitch, octaveOffset = 0, layered = false) {
    const song = new Song();
    for (const channel of song.channels) channel.bars.fill(0);
    const channel = song.channels[0];
    channel.bars[0] = 1;
    channel.instruments[0].preset = EditorConfig.nameToPresetValue("flute 1");
    channel.instruments[0].octaveOffset = octaveOffset;
    if (layered) {
        song.layeredInstruments = true;
        channel.instruments.push(channel.instruments[0]);
    }
    channel.patterns[0].notes.push(new Note(pitch, 0, 24, 6));
    return makeMusicXml(song, false, false, 1, false);
}

test("MusicXML exports the instrument's sounding octave and warns below range", () => {
    const score = exportOneNote(12, 1);
    assert.match(score.xml, /<step>C<\/step><octave>2<\/octave>/);
    assert.match(score.rangeWarnings.join("\n"), /flute 1:.*below B3/);
});

test("MusicXML warns above a preset range after applying the octave offset", () => {
    const score = exportOneNote(72, 3);
    assert.match(score.xml, /<step>C<\/step><octave>9<\/octave>/);
    assert.match(score.rangeWarnings.join("\n"), /flute 1:.*above D7/);
});

test("MusicXML discloses when layered instruments share one exported part", () => {
    const score = exportOneNote(60, 0, true);
    assert.match(score.layerWarnings.join("\n"), /one part per channel/);
});
