// Convert the selected arrangement to a pitched, concert-score MusicXML file.
import { Channel, Note, Song, Synth } from "../synth/synth";
import { Config } from "../synth/SynthConfig";
import { meterGroupBoundaryParts, meterSignature } from "../synth/Meter";
import { EditorConfig } from "./EditorConfig";
import { acousticRanges, outsideAcousticRange } from "./AcousticRanges";

const divisions = 48;
const letters = "CDEFGAB";
const naturalPitches = [0, 2, 4, 5, 7, 9, 11];
const majorKeys = ["Cb", "Gb", "Db", "Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#"];
const minorKeys = ["Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#", "G#", "D#", "A#"];
const relativeMajor: { [scale: string]: number } = {
    major: 0, minor: 3, mixolydian: 5, lydian: 7, dorian: 10, phrygian: 8, locrian: 1,
    "harmonic major": 0, "harmonic minor": 3, "melodic minor": 3,
    "major pentatonic": 0, "minor pentatonic": 3, blues: 3,
};

interface ScoreKey {
    fifths: number;
    mode: string;
    alterations: number[];
}

interface Duration {
    length: number;
    type: string;
    dots: number;
    triplet: boolean;
    beams: number;
}

interface Span {
    start: number;
    end: number;
    pitches: number[];
    source: Note;
    offset: number;
    tieIn: boolean;
    tieOut: boolean;
}

interface Event {
    start: number;
    duration: Duration;
    pitches: number[];
    tieIn: boolean;
    tieOut: boolean;
    beams: string[];
    tuplet?: "start" | "stop";
    measureRest?: boolean;
}

export interface MusicXmlExport {
    xml: string;
    adjustedNotes: number;
    collisions: number;
    rangeWarnings: string[];
    layerWarnings: string[];
}

const durations: Duration[] = [];
["whole", "half", "quarter", "eighth", "16th", "32nd", "64th", "128th"].forEach((type, index) => {
    const length = divisions * 4 / Math.pow(2, index);
    const beams = Math.max(0, index - 2);
    for (const [dots, factor] of [1, 1.5, 1.75].entries()) {
        if (Number.isInteger(length * factor)) durations.push({ length: length * factor, type, dots, triplet: false, beams });
    }
    if (index >= 2) durations.push({ length: length * 2 / 3, type, dots: 0, triplet: true, beams });
});
durations.sort((a, b) => b.length - a.length);

function esc(value: string): string {
    const entities: { [character: string]: string } = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
    return value.replace(/[&<>"']/g, char => entities[char]);
}

function mod12(value: number): number {
    return (value % 12 + 12) % 12;
}

function getScoreKey(song: Song): ScoreKey {
    const scale = Config.scales[song.scale].name.toLowerCase();
    const tonic = song.keys[song.key].name.replace("♯", "#").replace("♭", "b");
    const mode = scale === "major" ? "major" : ["minor", "harmonic minor", "melodic minor"].includes(scale) ? "minor" : "";
    const explicitKey = (mode === "minor" ? minorKeys : mode === "major" ? majorKeys : []).indexOf(tonic);
    let fifths = 0;
    if (explicitKey >= 0) {
        fifths = explicitKey - 7;
    } else if (relativeMajor[scale] != null) {
        const relative = mod12(song.keys[song.key].basePitch + relativeMajor[scale]);
        for (let distance = 0; distance <= 6; distance++) {
            if (mod12(distance * 7) === relative) { fifths = distance; break; }
            if (mod12(-distance * 7) === relative) { fifths = -distance; break; }
        }
    }

    const affected = (fifths < 0 ? "BEADGCF" : "FCGDAEB").slice(0, Math.abs(fifths));
    const alterations = Array.from(letters, letter => affected.includes(letter) ? Math.sign(fifths) : 0);
    return { fifths, mode, alterations };
}

function spellPitch(pitch: number, key: ScoreKey): { step: string, alter: number, octave: number } {
    let best = { step: "C", alter: 0, octave: 0 };
    let bestCost = Infinity;
    for (const [index, natural] of naturalPitches.entries()) {
        for (const alter of [-1, 0, 1]) {
            const octave = (pitch - natural - alter) / 12 - 1;
            if (!Number.isInteger(octave)) continue;
            const cost = (key.alterations[index] === alter ? 0 : 10) + 2 * Math.abs(alter)
                + (alter * (key.fifths < 0 ? -1 : 1) < 0 ? 1 : 0);
            if (cost >= bestCost) continue;
            best = { step: letters[index], alter, octave };
            bestCost = cost;
        }
    }
    if (best.octave < 0 || best.octave > 9) {
        throw new Error("An instrument octave offset puts a note outside MusicXML’s octave range (0–9).");
    }
    return best;
}

function measureEvents(spans: readonly Span[], capacity: number, groups: readonly number[], compound: boolean): Event[] {
    if (spans.length === 0) {
        return [{ start: 0, duration: { length: capacity, type: "", dots: 0, triplet: false, beams: 0 },
            pitches: [], tieIn: false, tieOut: false, beams: [], measureRest: true }];
    }

    const events: Event[] = [];
    function write(start: number, end: number, span?: Span): void {
        const fullBar = span && start === 0 && end === capacity
            ? durations.find(value => value.length === capacity && !value.triplet) : undefined;
        if (fullBar != null && span != null) {
            events.push({ start, duration: fullBar, pitches: span.pitches,
                tieIn: span.tieIn, tieOut: span.tieOut, beams: [] });
            return;
        }
        for (let position = start; position < end;) {
            const groupIndex = groups.findIndex(boundary => boundary > position);
            const groupStart = groupIndex === 0 ? 0 : groups[groupIndex - 1];
            const groupEnd = groups[groupIndex];
            const pulse = compound ? groupEnd - groupStart : divisions;
            const offset = position - groupStart;
            const limit = Math.min(end, groupEnd, offset % pulse === 0 ? capacity : position + pulse - offset % pulse);
            const duration = durations.find(value => value.length <= limit - position && (
                span != null || value.triplet || (
                    (pulse !== divisions || value.dots === 0) && offset % (value.dots > 0 ? pulse : value.length) === 0
                )
            ))!;
            const stop = position + duration.length;
            events.push({ start: position, duration, pitches: span?.pitches ?? [],
                tieIn: span != null && (position !== start || span.tieIn),
                tieOut: span != null && (stop !== end || span.tieOut), beams: [] });
            position = stop;
        }
    }

    let cursor = 0;
    for (const span of spans) {
        if (span.start > cursor) write(cursor, span.start);
        write(span.start, span.end, span);
        cursor = span.end;
    }
    if (cursor < capacity) write(cursor, capacity);

    // Mark complete groups of three so the reader can print the tuplet number.
    for (let index = 0; index + 2 < events.length; index++) {
        const [first, middle, last] = [events[index], events[index + 1], events[index + 2]];
        if (first.duration.triplet && middle.duration === first.duration && last.duration === first.duration
            && first.start % (3 * first.duration.length) === 0) {
            first.tuplet = "start";
            last.tuplet = "stop";
            index += 2;
        }
    }
    return events;
}

function beamMeasure(events: Event[], boundaries: readonly number[]): void {
    let run: Event[] = [];
    function flush(): void {
        if (run.length > 1) {
            for (const [index, event] of run.entries()) {
                const left = run[index - 1]?.duration.beams ?? 0;
                const right = run[index + 1]?.duration.beams ?? 0;
                for (let level = 1; level <= event.duration.beams; level++) {
                    event.beams.push(left >= level
                        ? (right >= level ? "continue" : "end")
                        : (right >= level ? "begin" : index === 0 ? "forward hook" : "backward hook"));
                }
            }
        }
        run = [];
    }
    let group = 0;
    for (const event of events) {
        while (event.start >= boundaries[group]) { flush(); group++; }
        if (event.pitches.length === 0 || event.duration.beams === 0 || event.start + event.duration.length > boundaries[group]) {
            flush();
        } else {
            run.push(event);
        }
    }
    flush();
}

function writeMeasure(events: Event[], key: ScoreKey): string {
    const accidentals = new Map<string, number>();
    let xml = "";
    for (const event of events) {
        const { duration, pitches } = event;
        if (event.measureRest) {
            xml += '<note><rest measure="yes"/><duration>' + duration.length + '</duration><voice>1</voice></note>';
            continue;
        }
        const ties = (event.tieIn ? '<tie type="stop"/>' : "") + (event.tieOut ? '<tie type="start"/>' : "");
        const dots = "<dot/>".repeat(duration.dots);
        const tuplet = duration.triplet ? "<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>" : "";
        const beams = event.beams.map((beam, index) => '<beam number="' + (index + 1) + '">' + beam + "</beam>").join("");

        for (const [index, pitch] of (pitches.length > 0 ? pitches : [null]).entries()) {
            const tupletMark = event.tuplet && index === 0 ? '<tuplet type="' + event.tuplet + '"/>' : "";
            const notation = ties === "" && tupletMark === "" ? ""
                : "<notations>" + ties.replace(/<tie /g, "<tied ") + tupletMark + "</notations>";
            let written = "<rest/>";
            let accidental = "";
            if (pitch != null) {
                const { step, alter, octave } = spellPitch(pitch, key);
                const name = step + octave;
                const previous = accidentals.get(name) ?? key.alterations[letters.indexOf(step)];
                if (!event.tieIn && alter !== previous) {
                    accidental = "<accidental>" + (alter === 0 ? "natural" : alter < 0 ? "flat" : "sharp") + "</accidental>";
                    accidentals.set(name, alter);
                }
                written = "<pitch><step>" + step + "</step>" + (alter ? "<alter>" + alter + "</alter>" : "")
                    + "<octave>" + octave + "</octave></pitch>";
            }
            xml += "<note>" + (index > 0 ? "<chord/>" : "") + written + "<duration>" + duration.length + "</duration>"
                + ties + "<voice>1</voice><type>" + duration.type + "</type>" + dots + accidental + tuplet + beams + notation + "</note>";
        }
    }
    return xml;
}

function patternOctaveOffset(song: Song, channel: Channel, instruments: readonly number[]): number {
    const index = song.patternInstruments ? instruments[0] : 0;
    return 12 * (channel.instruments[index]?.octaveOffset ?? 0);
}

function patternPresetName(song: Song, channel: Channel, instruments: readonly number[]): string | null {
    const index = song.patternInstruments ? instruments[0] : 0;
    const instrument = channel.instruments[index];
    return instrument ? EditorConfig.valueToPreset(instrument.preset)?.name ?? null : null;
}

export function makeMusicXml(song: Song, compound: boolean, intro: boolean, loops: number, outro: boolean, fine: boolean = false): MusicXmlExport {
    if (song.pitchesPerOctave !== 12) throw new Error("MusicXML export currently supports twelve-note notation only.");
    const profile = song.meterProfile;
    const signature = profile ? meterSignature(profile) : null;
    const legacyCompound = !profile && compound;
    const nativeCompound = profile?.mode === "compound";
    const dottedPulse = legacyCompound || (nativeCompound && signature?.denominator === 8
        && signature.numerator % 3 === 0 && (signature.groups.length === 1 || signature.groups.every(group => group === 3)));
    const pulse = dottedPulse ? divisions * 1.5 : divisions;
    const editorBeat = legacyCompound ? divisions * 1.5 : divisions;
    const numerator = signature?.numerator ?? (legacyCompound ? song.beatsPerBar * 3 : song.beatsPerBar);
    const denominator = signature?.denominator ?? (legacyCompound ? 8 : 4);
    const capacity = Math.round(song.beatsPerBar * editorBeat);
    const partsPerBar = Math.round(song.beatsPerBar * Config.partsPerBeat);
    const boundaryParts = profile ? meterGroupBoundaryParts(profile) : [];
    const explicitGroups = boundaryParts.map(part => part * divisions / Config.partsPerBeat);
    const beamEnds = explicitGroups.length > 0 ? [...explicitGroups, capacity]
        : Array.from({ length: Math.ceil(capacity / pulse) }, (_, index) => Math.min((index + 1) * pulse, capacity));
    const durationEnds = explicitGroups.length > 0 || dottedPulse ? beamEnds : [capacity];
    const stepsPerBeat = Config.rhythms[song.rhythm].stepsPerBeat;
    // Keep triplet-grid rhythms in simple and native meters. In legacy compound mode
    // three eighths replace each editor beat.
    const grid = legacyCompound ? divisions / 2 : stepsPerBeat === 3 || stepsPerBeat === 6 ? (fine ? 4 : 8) : (fine ? 6 : 12);
    const lastGroupStart = durationEnds[durationEnds.length - 2] ?? 0;
    const lastGridStart = lastGroupStart + Math.floor((capacity - 1 - lastGroupStart) / grid) * grid;
    const key = getScoreKey(song);
    const base = song.keys[song.key].basePitch;
    const data = song.toJsonObject(intro, loops, outro) as { channels: { sequence: number[] }[] };
    const parts = song.channels.slice(0, song.pitchChannelCount).map((channel, index) => ({
        channel, index, sequence: data.channels[index].sequence,
    })).filter(({ channel, sequence }) => sequence.some(number => channel.patterns[number - 1]?.notes.length > 0));
    if (parts.length === 0) throw new Error("There are no pitched notes to notate.");
    let adjustedNotes = 0;
    let collisions = 0;
    const outOfRange = new Map<string, { below: number, above: number, lowest: number, highest: number }>();
    const unmappedRangePresets = new Set<string>();
    const layerWarnings = new Set<string>();
    const keyXml = "<key><fifths>" + key.fifths + "</fifths>" + (key.mode ? "<mode>" + key.mode + "</mode>" : "") + "</key>";
    const beats = signature && signature.groups.length > 1 && new Set(signature.groups).size > 1
        ? signature.groups.join("+") : String(numerator);
    const metronomeBpm = dottedPulse && !legacyCompound ? song.tempo * 2 / 3 : song.tempo;
    const tempo = '<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit>'
        + (dottedPulse ? "<beat-unit-dot/>" : "") + "<per-minute>" + Number(metronomeBpm.toFixed(3))
        + '</per-minute></metronome></direction-type><sound tempo="' + song.tempo * (legacyCompound ? 1.5 : 1) + '"/></direction>';
    let xml = '<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0"><work><work-title>' + esc(song.title) + "</work-title></work><part-list>";
    for (const { channel, index } of parts) {
        xml += '<score-part id="P' + (index + 1) + '"><part-name>' + esc(channel.name || "Track " + (index + 1)) + "</part-name></score-part>";
    }
    xml += "</part-list>";

    for (const { channel, sequence, index } of parts) {
        const channelHasLayers = song.layeredInstruments && channel.instruments.length > 1;
        if (channelHasLayers || (song.patternInstruments && sequence.some(number => {
            const pattern = channel.patterns[number - 1];
            return pattern != null && pattern.instruments.length > 1;
        }))) {
            layerWarnings.add((channel.name || "Track " + (index + 1))
                + ": MusicXML writes one part per channel, using the first assigned instrument's octave offset and natural-range reference. Additional layers are not notated as separate parts or checked against their own ranges.");
        }
        const bars: Span[][] = sequence.map(number => {
            const pattern = channel.patterns[number - 1];
            if (!pattern) return [];
            const offset = base + patternOctaveOffset(song, channel, pattern.instruments);
            const presetName = patternPresetName(song, channel, pattern.instruments);
            if (presetName && acousticRanges[presetName] == null) unmappedRangePresets.add(presetName);
            const quantize = (part: number) => {
                const tick = part * editorBeat / Config.partsPerBeat;
                if (tick >= capacity) return capacity;
                const groupIndex = durationEnds.findIndex(end => end > tick);
                const groupStart = groupIndex === 0 ? 0 : durationEnds[groupIndex - 1];
                const snapped = groupStart + Math.round((tick - groupStart) / grid) * grid;
                const groupEnd = durationEnds[groupIndex];
                return groupEnd - tick <= Math.abs(snapped - tick) ? groupEnd : snapped;
            };
            const candidates: Span[] = pattern.notes.map(note => {
                const snappedStart = quantize(note.start);
                const start = snappedStart === capacity ? lastGridStart : snappedStart;
                const nearestEnd = quantize(note.end);
                const end = Math.min(capacity, nearestEnd > start ? nearestEnd : start + grid);
                if (start !== note.start * editorBeat / Config.partsPerBeat || end !== note.end * editorBeat / Config.partsPerBeat) adjustedNotes++;
                const pitches = Array.from(new Set(note.pitches.map(pitch => pitch + offset))).sort((a, b) => a - b);
                if (presetName && acousticRanges[presetName]) {
                    for (const pitch of pitches) {
                        if (!outsideAcousticRange(presetName, pitch, song.pitchesPerOctave)) continue;
                        const [low, high] = acousticRanges[presetName];
                        const rangeWarning = outOfRange.get(presetName) ?? { below: 0, above: 0, lowest: Infinity, highest: -Infinity };
                        if (pitch < low) { rangeWarning.below++; rangeWarning.lowest = Math.min(rangeWarning.lowest, pitch); }
                        if (pitch > high) { rangeWarning.above++; rangeWarning.highest = Math.max(rangeWarning.highest, pitch); }
                        outOfRange.set(presetName, rangeWarning);
                    }
                }
                return { start, end, source: note, offset, pitches,
                    tieIn: false, tieOut: false };
            });
            candidates.sort((a, b) => a.start - b.start || a.source.start - b.source.start);
            return candidates.filter((span, noteIndex) => {
                const end = Math.min(span.end, candidates[noteIndex + 1]?.start ?? capacity);
                if (end !== span.end || end <= span.start) collisions++;
                span.end = end;
                return end > span.start;
            });
        });
        for (let bar = 1; bar < bars.length; bar++) {
            const priorBar = bars[bar - 1];
            const previous = priorBar[priorBar.length - 1];
            const next = bars[bar][0];
            if (previous?.end === capacity && previous.source.end === partsPerBar && next?.start === 0
                && next.source.start === 0 && next.source.continuesLastPattern && previous.offset === next.offset
                && previous.pitches.length === next.pitches.length && previous.pitches.every((pitch, pitchIndex) => pitch === next.pitches[pitchIndex])
                && Synth.adjacentNotesHaveMatchingPitches(previous.source, next.source)) {
                previous.tieOut = true;
                next.tieIn = true;
            }
        }

        const allPitches = bars.reduce<number[]>((pitches, bar) => {
            for (const span of bar) pitches.push(...span.pitches);
            return pitches;
        }, []);
        const average = allPitches.reduce((sum, pitch) => sum + pitch, 0) / Math.max(1, allPitches.length);
        const clef = average < 60 ? "<sign>F</sign><line>4</line>" : "<sign>G</sign><line>2</line>";
        xml += '<part id="P' + (index + 1) + '">';
        for (const [bar, spans] of bars.entries()) {
            xml += '<measure number="' + (bar + 1) + '">';
            if (bar === 0) {
                xml += "<attributes><divisions>" + divisions + "</divisions>" + keyXml + "<time><beats>" + beats
                    + "</beats><beat-type>" + denominator + "</beat-type></time><clef>" + clef + "</clef></attributes>" + tempo;
            }
            const events = measureEvents(spans, capacity, durationEnds, nativeCompound || legacyCompound);
            beamMeasure(events, beamEnds);
            xml += writeMeasure(events, key) + "</measure>";
        }
        xml += "</part>";
    }
    const rangeWarnings = Array.from(outOfRange, ([name, warning]) => {
        const [low, high] = acousticRanges[name];
        const noteName = (pitch: number): string => {
            const spelled = spellPitch(pitch, key);
            return spelled.step + spelled.octave;
        };
        const details = [
            warning.below ? warning.below + " below " + noteName(low) + " (lowest " + noteName(warning.lowest) + ")" : "",
            warning.above ? warning.above + " above " + noteName(high) + " (highest " + noteName(warning.highest) + ")" : "",
        ].filter(Boolean).join(", ");
        return name + ": " + (warning.below + warning.above) + " note pitch(es) outside " + noteName(low) + "–" + noteName(high) + " (" + details + ").";
    });
    if (unmappedRangePresets.size > 0) {
        rangeWarnings.push("No natural-range reference is defined for: " + Array.from(unmappedRangePresets).sort().join(", ") + ".");
    }
    return { xml: xml + "</score-partwise>", adjustedNotes, collisions, rangeWarnings, layerWarnings: Array.from(layerWarnings) };
}
