// Generate the advisory editor table from the canonical reviewed catalog.
const fs=require("node:fs");const path=require("node:path");
const root=path.resolve(__dirname,"..");
const catalog=JSON.parse(fs.readFileSync(path.join(root,"data/instrument-range-catalog-final.json"),"utf8"));
const mapped=catalog.presets.filter(p=>p.reference_midi!==null);
const output="// GENERATED from instrument-range-catalog-final.json; advisory nominal sounding MIDI bounds.\n// Do not edit numeric ranges here; regenerate from the catalog.\n"+"export const acousticRanges: Readonly<{[name: string]: readonly [number, number]}> = {\n"+mapped.map(p=>"    "+JSON.stringify(p.name)+": ["+p.reference_midi.join(", ")+"],").join("\n")+"\n};\n\nexport function outsideAcousticRange(name: string, pitch: number, pitchesPerOctave: number): boolean {\n    const range = Object.hasOwnProperty.call(acousticRanges, name) ? acousticRanges[name] : undefined;\n    if (!range) return false;\n    const midi = pitchesPerOctave === 14 ? 69 + (pitch - 80) * 12 / 14 : pitch;\n    return midi < range[0] - 0.000001 || midi > range[1] + 0.000001;\n}\n";
const target=path.join(root,"goldbox/editor/AcousticRanges.ts");
if(process.argv.includes("--check")){if(fs.readFileSync(target,"utf8")!==output)throw Error("Range table is stale");}else fs.writeFileSync(target,output);
