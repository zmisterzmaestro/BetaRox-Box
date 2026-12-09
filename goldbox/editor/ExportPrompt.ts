// Copyright (c) 2012-2022 John Nesky and contributing authors, distributed under the MIT license, see accompanying the LICENSE.md file.

import { InstrumentType, /*EnvelopeType,*/ Config, getArpeggioPitchIndex } from "../synth/SynthConfig";
import { Instrument, Pattern, Note, Song, Synth } from "../synth/synth";
import { ColorConfig } from "./ColorConfig";
import { Preset, EditorConfig } from "./EditorConfig";
import { SongDocument } from "./SongDocument";
import { Prompt } from "./Prompt";
import { makeMusicXml } from "./MusicXml";
import { HTML } from "imperative-html/dist/esm/elements-strict";
import { AudioExportFile, AudioFormat, loadMp3Encoder } from "./AudioExport";
import { ArrayBufferWriter } from "./ArrayBufferWriter";
import { MidiChunkType, MidiFileFormat, MidiControlEventMessage, MidiEventType, MidiMetaEventMessage, MidiRegisteredParameterNumberMSB, MidiRegisteredParameterNumberLSB, volumeMultToMidiVolume, volumeMultToMidiExpression, defaultMidiPitchBend, defaultMidiExpression, getMidiTempoEvents } from "./Midi";
import { meterSignature } from "../synth/Meter";

const { button, div, h2, input, select, option } = HTML;

function lerp(low: number, high: number, t: number): number {
    return low + t * (high - low);
}

function save(blob: Blob, name: string): void {
    if ((<any>navigator).msSaveOrOpenBlob) {
        (<any>navigator).msSaveOrOpenBlob(blob, name);
        return;
    }

    const anchor: HTMLAnchorElement = document.createElement("a");
    if (anchor.download != undefined) {
        const url: string = URL.createObjectURL(blob);
        setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
        anchor.href = url;
        anchor.download = name;
        // Chrome bug regression: We need to delay dispatching the click
        // event. Seems to be related to going back in the browser history.
        // https://bugs.chromium.org/p/chromium/issues/detail?id=825100
        setTimeout(function () { anchor.dispatchEvent(new MouseEvent("click")); }, 0);
    } else {
        const url: string = URL.createObjectURL(blob);
        setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
        if (!window.open(url, "_blank")) window.location.href = url;
    }
}

export class ExportPrompt implements Prompt {
    private audioJob: object | null = null;
    private outputStarted: boolean = false;
    private readonly _fileName: HTMLInputElement = input({ type: "text", style: "width: 10em;", value: "BeepBox-Song", maxlength: 250, "autofocus": "autofocus" });
    private readonly _computedSamplesLabel: HTMLDivElement = div({ style: "width: 10em;" }, new Text("0:00"));
    private readonly _enableIntro: HTMLInputElement = input({ type: "checkbox" });
    private readonly _loopDropDown: HTMLInputElement = input({ style: "width: 2em;", type: "number", min: "1", max: "4", step: "1" });
    private readonly _enableOutro: HTMLInputElement = input({ type: "checkbox" });
    private readonly _formatSelect: HTMLSelectElement = select({ style: "width: 100%;" },
        option({ value: "wav" }, "Export to .wav file."),
        option({ value: "mp3" }, "Export to .mp3 file."),
        option({ value: "midi" }, "Export to .mid file."),
        option({ value: "json" }, "Export to .json file."),
        option({ value: "musicxml-simple" }, "Sheet music (.musicxml) — sixteenths"),
        option({ value: "musicxml-fine" }, "Sheet music (.musicxml) — thirty-seconds"),
        option({ value: "musicxml-compound" }, "Sheet music (.musicxml) — compound"),
        option({ value: "html" }, "Export to .html file."),
    );
    private readonly _previewScoreButton: HTMLButtonElement = button({type:"button"}, "Preview / Engrave Sheet Music");
    private readonly _cancelButton: HTMLButtonElement = button({ class: "cancelButton" });
    private readonly _exportButton: HTMLButtonElement = button({ class: "exportButton", style: "width:45%;" }, "Export");
    private readonly _outputProgressBar: HTMLDivElement = div({ style: `width: 0%; background: ${ColorConfig.loopAccent}; height: 100%; position: absolute; z-index: 2;` });
    private readonly _outputProgressLabel: HTMLDivElement = div({ style: `position: relative; top: -1px; z-index: 3;` }, "0%");
    private readonly _outputProgressContainer: HTMLDivElement = div({ style: `height: 12px; background: ${ColorConfig.uiWidgetBackground}; display: block; position: relative; z-index: 1;` },
        this._outputProgressBar,
        this._outputProgressLabel,
    );
    private static readonly midiChipInstruments: number[] = [
        0x4A, // rounded -> recorder
        0x47, // triangle -> clarinet
        0x50, // square -> square wave
        0x46, // ¹/₄ pulse -> bassoon
        0x44, // ¹/₈ pulse -> oboe
        0x51, // sawtooth -> sawtooth wave
        0x51, // double saw -> sawtooth wave
        0x51, // double pulse -> sawtooth wave
        0x51, // spiky -> sawtooth wave
    ];

    public readonly container: HTMLDivElement = div({ class: "prompt noSelection", style: "width: 200px;" },
        h2("Export Options"),
        div({ style: "display: flex; flex-direction: row; align-items: center; justify-content: space-between;" },
            "File name:",
            this._fileName,
        ),
        div({ style: "display: flex; flex-direction: row; align-items: center; justify-content: space-between;" },
            "Estimated length:",
            this._computedSamplesLabel,
        ),
        div({ style: "display: table; width: 100%;" },
            div({ style: "display: table-row;" },
                div({ style: "display: table-cell;" }, "Intro:"),
                div({ style: "display: table-cell;" }, "Loop Count:"),
                div({ style: "display: table-cell;" }, "Outro:"),
            ),
            div({ style: "display: table-row;" },
                div({ style: "display: table-cell; vertical-align: middle;" }, this._enableIntro),
                div({ style: "display: table-cell; vertical-align: middle;" }, this._loopDropDown),
                div({ style: "display: table-cell; vertical-align: middle;" }, this._enableOutro),
            ),
        ),
        div({ class: "selectContainer", style: "width: 100%;" }, this._formatSelect),
        div({ style: "text-align: left;" }, "Exporting can be slow. Reloading the page or clicking the X will cancel it. Please be patient."),
        this._previewScoreButton,
        this._outputProgressContainer,
        div({ style: "display: flex; flex-direction: row-reverse; justify-content: space-between;" },
            this._exportButton,
        ),
        this._cancelButton,
    );

    constructor(private _doc: SongDocument) {
        this._loopDropDown.value = "1";

        if (this._doc.song.loopStart == 0) {
            this._enableIntro.checked = false;
            this._enableIntro.disabled = true;
        } else {
            this._enableIntro.checked = true;
            this._enableIntro.disabled = false;
        }
        if (this._doc.song.loopStart + this._doc.song.loopLength == this._doc.song.barCount) {
            this._enableOutro.checked = false;
            this._enableOutro.disabled = true;
        } else {
            this._enableOutro.checked = true;
            this._enableOutro.disabled = false;
        }

        const lastExportFormat: string | null = window.localStorage.getItem("exportFormat");
        if (lastExportFormat != null) {
            this._formatSelect.value = lastExportFormat;
        }

        if (this._doc.song.pitchesPerOctave == 14) {
            // Conventional MIDI note numbers cannot preserve the extra pitches.
            this._formatSelect.querySelector('option[value="midi"]')!.remove();
            this._formatSelect.querySelector('option[value="musicxml-simple"]')!.remove();
            this._formatSelect.querySelector('option[value="musicxml-fine"]')!.remove();
            this._formatSelect.querySelector('option[value="musicxml-compound"]')!.remove();
            if (this._formatSelect.value == "") this._formatSelect.value = "wav";
        }

        this._previewScoreButton.disabled = this._doc.song.pitchesPerOctave !== 12;
        this._previewScoreButton.addEventListener("click", this._previewScore);
        this._fileName.select();
        setTimeout(() => this._fileName.focus());

        this._fileName.addEventListener("input", ExportPrompt._validateFileName);
        this._loopDropDown.addEventListener("blur", ExportPrompt._validateNumber);
        this._exportButton.addEventListener("click", this._export);
        this._cancelButton.addEventListener("click", this._close);
        this._enableOutro.addEventListener("change", this._updateLengthEstimate);
        this._enableIntro.addEventListener("change", this._updateLengthEstimate);
        this._loopDropDown.addEventListener("input", this._updateLengthEstimate);
        this.container.addEventListener("keydown", this._whenKeyPressed);

        // Brand the suggested filename for project, MIDI and notation exports.
        // Keep manually entered names and other export formats unchanged.
        const songTitle = _doc.song.title;
        const brandedTitle = songTitle.trim() ? songTitle.trim() + " BetaRox" : "BetaRox";
        const usesBrandedName = (format: string): boolean => format === "json" || format === "midi" || format.startsWith("musicxml-");
        const updateDefaultFileName = (): void => {
            const nextName = usesBrandedName(this._formatSelect.value) ? brandedTitle : songTitle;
            this._fileName.value = nextName;
            ExportPrompt._validateFileName(null, this._fileName);
        };
        updateDefaultFileName();
        let lastSuggestedName = this._fileName.value;
        this._formatSelect.addEventListener("change", () => {
            if (this._fileName.value !== lastSuggestedName) return;
            updateDefaultFileName();
            lastSuggestedName = this._fileName.value;
        });

        this._updateLengthEstimate();
    }

    private get _loopCount(): number {
        return Math.max(1, Math.min(Number(this._loopDropDown.max), Math.floor(this._loopDropDown.valueAsNumber || 1)));
    }

    private _updateLengthEstimate = (): void => {
        const samples = this._doc.synth.getTotalSamples(this._enableIntro.checked, this._enableOutro.checked, this._loopCount - 1);
        const seconds = Math.round(samples / this._doc.synth.samplesPerSecond);
        this._computedSamplesLabel.textContent = Number.isFinite(seconds) && seconds >= 0
            ? Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0")
            : "Unavailable";
    }

    private _close = (): void => {
        this.audioJob = null;
        this.outputStarted = false;
        this._doc.undo();
    }

    public changeFileName(newValue: string) {
        this._fileName.value = newValue;
    }

    public cleanUp = (): void => {
        this.audioJob = null;
        this._enableOutro.removeEventListener("change", this._updateLengthEstimate);
        this._enableIntro.removeEventListener("change", this._updateLengthEstimate);
        this._loopDropDown.removeEventListener("input", this._updateLengthEstimate);
        this._previewScoreButton.removeEventListener("click", this._previewScore);
        this._fileName.removeEventListener("input", ExportPrompt._validateFileName);
        this._loopDropDown.removeEventListener("blur", ExportPrompt._validateNumber);
        this._exportButton.removeEventListener("click", this._export);
        this._cancelButton.removeEventListener("click", this._close);
        this.container.removeEventListener("keydown", this._whenKeyPressed);
    }

    private _whenKeyPressed = (event: KeyboardEvent): void => {
        if ((<Element>event.target).tagName != "BUTTON" && event.keyCode == 13) { // Enter key
            this._export();
        }
    }

    private static _validateFileName(event: Event | null, use?: HTMLInputElement): void {

        let input: HTMLInputElement;
        if (event != null) {
            input = <HTMLInputElement>event.target;
        } else if (use != undefined) {
            input = use;
        }
        else {
            return;
        }
        const deleteChars = /[\+\*\$\?\|\{\}\\\/<>#%!`&'"=:@]/gi;
        if (deleteChars.test(input.value)) {
            let cursorPos: number = <number>input.selectionStart;
            input.value = input.value.replace(deleteChars, "");
            cursorPos--;
            input.setSelectionRange(cursorPos, cursorPos);
        }
    }

    private static _validateNumber(event: Event): void {
        const input: HTMLInputElement = <HTMLInputElement>event.target;
        input.value = Math.floor(Math.max(Number(input.min), Math.min(Number(input.max), Number(input.value)))) + "";
    }

    private _export = (): void => {
        if (this.outputStarted == true)
            return;
        const format = this._formatSelect.value;
        if (format === "wav" || format === "mp3") {
            const audibleChannelCount = this._doc.song.pitchChannelCount + this._doc.song.noiseChannelCount;
            const mutedTracks = this._doc.song.channels
                .slice(0, audibleChannelCount)
                .map((channel, index) => channel.muted ? (channel.name.trim() || "Track " + (index + 1)) : "")
                .filter(name => name !== "");
            if (mutedTracks.length > 0) {
                const summary = mutedTracks.length <= 6
                    ? "\n\nMuted tracks: " + mutedTracks.join(", ")
                    : "\n\n" + mutedTracks.length + " tracks are muted.";
                if (!window.confirm("Some tracks are muted. This " + format.toUpperCase() + " export will omit them." + summary + "\n\nContinue exporting?")) return;
            }
        }
        window.localStorage.setItem("exportFormat", format);
        switch (format) {
            case "wav":
            case "mp3":
                this.outputStarted = true;
                void this._exportAudio(format);
                break;
            case "midi":
                this.outputStarted = true;
                this._exportToMidi();
                break;
            case "json":
                this._exportToJson();
                break;
            case "musicxml-fine":
            case "musicxml-simple":
            case "musicxml-compound":
                this._exportToMusicXml(this._formatSelect.value === "musicxml-compound", this._formatSelect.value === "musicxml-fine");
                break;
            case "html":
                this._exportToHtml();
                break;
            default:
                throw new Error("Unhandled file export type.");
        }
    }

    private async _exportAudio(format: AudioFormat): Promise<void> {
        let job: object | null = null;
        try {
            const song = new Song();
            song.fromJsonObject(this._doc.song.toJsonObject());
            const synth = new Synth(song);
            synth.samplesPerSecond = format === "wav" ? 48000 : 44100;
            synth.volume = 1; // Monitoring volume belongs to the live editor.
            synth.loopRepeatCount = this._loopCount - 1;
            synth.renderingSong = true;
            const intro = this._enableIntro.checked;
            const outro = this._enableOutro.checked;
            synth.goToBar(intro ? 0 : song.loopStart);
            synth.warmUpSynthesizer(song);
            synth.computeLatestModValues();

            const activeJob = {
                endBar: outro ? song.barCount : song.loopStart + song.loopLength,
                estimatedFrames: synth.getTotalSamples(intro, outro, synth.loopRepeatCount),
                renderedFrames: 0,
            };
            this.audioJob = job = activeJob;
            const fileName = this._fileName.value.trim() + "." + format;
            this._outputProgressBar.style.width = "0%";
            this._outputProgressLabel.innerText = format === "mp3" ? "Loading MP3 encoder…" : "0%";
            const Encoder = format === "mp3" ? await loadMp3Encoder() : null;
            if (this.audioJob !== activeJob) return;
            const file = new AudioExportFile(synth.samplesPerSecond,
                Encoder ? new Encoder(2, synth.samplesPerSecond, 192) : null);
            const blockFrames = 5 * synth.samplesPerSecond;

            const render = (): void => {
                if (this.audioJob !== activeJob) return;
                try {
                    const left = new Float32Array(blockFrames);
                    const right = new Float32Array(blockFrames);
                    const frames = synth.synthesize(left, right, blockFrames, true, activeJob.endBar);
                    if (frames > 0) file.append(left, right, frames);
                    activeJob.renderedFrames += frames;
                    if (synth.getCurrentBar() === activeJob.endBar) {
                        const blob = file.finish();
                        if (file.clippedFrames > 0) {
                            window.alert("The audio clipped at full scale in " + file.clippedFrames
                                + " sample frames. Lower the song’s master gain for a cleaner export.");
                        }
                        save(blob, fileName);
                        this._close();
                        return;
                    }
                    if (frames !== blockFrames) throw new Error("Playback stopped before the end of the selected bars.");
                    const percent = Math.min(99, Math.floor(100 * activeJob.renderedFrames / activeJob.estimatedFrames));
                    if (Number.isFinite(percent) && percent >= 0) {
                        this._outputProgressBar.style.width = percent + "%";
                        this._outputProgressLabel.innerText = percent + "%";
                    }
                    setTimeout(render, 0);
                } catch (error) {
                    this._audioExportFailed(error);
                }
            };
            setTimeout(render, 0);
        } catch (error) {
            if (this.audioJob === job) this._audioExportFailed(error);
        }
    }

    private _audioExportFailed(error: unknown): void {
        this.audioJob = null;
        this.outputStarted = false;
        this._outputProgressBar.style.width = "0%";
        this._outputProgressLabel.innerText = "0%";
        window.alert(error instanceof Error ? error.message : "Audio export failed.");
    }

    private _exportToMidi(): void {
        const song: Song = this._doc.song;
        const midiTicksPerBeepBoxTick: number = 2;
        const midiTicksPerBeat: number = midiTicksPerBeepBoxTick * Config.ticksPerPart * Config.partsPerBeat;
        const midiTicksPerPart: number = midiTicksPerBeepBoxTick * Config.ticksPerPart;
        const partsPerBar: number = Math.round(Config.partsPerBeat * song.beatsPerBar);
        const midiTicksPerBar: number = midiTicksPerPart * partsPerBar;
        const signature = song.meterProfile ? meterSignature(song.meterProfile) : { numerator: song.beatsPerBar, denominator: 4, groups: [] };
        const evenlyGrouped: boolean = signature.groups.length > 1 && signature.groups.every(group => group == signature.groups[0]);
        const clocksPerClick: number = evenlyGrouped ? 96 * signature.groups[0] / signature.denominator : 24;
        const pitchBendRange: number = 24;
        const defaultNoteVelocity: number = 90;

        const unrolledBars: number[] = [];
        if (this._enableIntro.checked) {
            for (let bar: number = 0; bar < song.loopStart; bar++) {
                unrolledBars.push(bar);
            }
        }
        for (let loopIndex: number = 0; loopIndex < Number(this._loopDropDown.value); loopIndex++) {
            for (let bar: number = song.loopStart; bar < song.loopStart + song.loopLength; bar++) {
                unrolledBars.push(bar);
            }
        }
        if (this._enableOutro.checked) {
            for (let bar: number = song.loopStart + song.loopLength; bar < song.barCount; bar++) {
                unrolledBars.push(bar);
            }
        }

        function patternInstruments(channel: number, pattern: Pattern): readonly number[] {
            if (song.patternInstruments) return pattern.instruments;
            return song.layeredInstruments ? song.channels[channel].instruments.map((_, index) => index) : [0];
        }

        function melodicInstruments(channel: number, pattern: Pattern): number[] {
            return patternInstruments(channel, pattern).filter(index => song.channels[channel].instruments[index].type != InstrumentType.drumset);
        }

        // Keep the existing drum-row mapping for General MIDI percussion.
        const drumsetMap: readonly number[] = [36, 41, 45, 48, 40, 39, 59, 49, 46, 55, 69, 54];
        const drumHits: { start: number, end: number, pitch: number, velocity: number }[] = [];
        const tracks = [{ isMeta: true, channel: -1, midiChannel: -1, isNoise: false, isDrumset: false }];
        const omittedTracks: string[] = [];
        const layeredTracks: string[] = [];
        let midiChannelCounter: number = 0;
        for (let channel: number = 0; channel < song.pitchChannelCount + song.noiseChannelCount; channel++) {
            const source = song.channels[channel];
            if (source.muted) continue;
            let hasMelodicNotes: boolean = false;
            let hasMelodicLayers: boolean = false;
            for (const [barIndex, bar] of unrolledBars.entries()) {
                const pattern: Pattern | null = song.getPattern(channel, bar);
                if (pattern == null || pattern.notes.length == 0) continue;
                const barStart: number = barIndex * midiTicksPerBar;
                const instruments: readonly number[] = patternInstruments(channel, pattern);
                let melodicCount: number = 0;
                for (const index of instruments) {
                    const instrument = source.instruments[index];
                    if (instrument.type != InstrumentType.drumset) {
                        melodicCount++;
                        continue;
                    }
                    const volume: number = volumeMultToMidiVolume(Synth.instrumentVolumeToVolumeMult(instrument.volume)) / 100;
                    if (volume <= 0) continue;
                    for (const note of pattern.notes) {
                        const interval: number = note.pickMainInterval();
                        const velocity: number = Math.max(1, Math.min(127, Math.round(defaultNoteVelocity * volume * note.pins[0].size / Config.noteSizeMax)));
                        for (const row of note.pitches) {
                            const pitch: number = drumsetMap[Math.max(0, Math.min(drumsetMap.length - 1, row + interval))];
                            drumHits.push({ start: barStart + note.start * midiTicksPerPart, end: barStart + note.end * midiTicksPerPart, pitch, velocity });
                        }
                    }
                }
                hasMelodicNotes ||= melodicCount > 0;
                hasMelodicLayers ||= melodicCount > 1;
            }
            if (!hasMelodicNotes) continue;
            const name: string = source.name.trim() || "Track " + (channel + 1);
            if (midiChannelCounter >= 16) {
                omittedTracks.push(name);
                continue;
            }
            if (hasMelodicLayers) layeredTracks.push(name);
            tracks.push({ isMeta: false, channel, midiChannel: midiChannelCounter++, isNoise: song.getChannelIsNoise(channel), isDrumset: false });
            if (midiChannelCounter == 9) midiChannelCounter++;
        }

        // MIDI channel 10 has a single note state per drum key. Merge simultaneous
        // duplicates and end a held hit before a later attack on that same key.
        drumHits.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
        const mergedDrums: typeof drumHits = [];
        const lastDrumByPitch = new Map<number, typeof drumHits[0]>();
        let drumConflicts: number = 0;
        for (const hit of drumHits) {
            const previous = lastDrumByPitch.get(hit.pitch);
            if (previous != null && previous.end > hit.start) {
                drumConflicts++;
                if (previous.start == hit.start) {
                    previous.end = Math.max(previous.end, hit.end);
                    previous.velocity = Math.max(previous.velocity, hit.velocity);
                    continue;
                }
                previous.end = hit.start;
            }
            lastDrumByPitch.set(hit.pitch, hit);
            mergedDrums.push(hit);
        }
        if (mergedDrums.length > 0) tracks.push({ isMeta: false, channel: -1, midiChannel: 9, isNoise: true, isDrumset: true });

        const warnings: string[] = [];
        if (omittedTracks.length > 0) warnings.push("MIDI has 15 melodic channels. Omitted tracks: " + omittedTracks.join(", ") + ".");
        if (layeredTracks.length > 0) warnings.push("Only the first melodic layer was exported for: " + layeredTracks.join(", ") + ".");
        if (drumConflicts > 0) warnings.push(drumConflicts + " overlapping percussion hit(s) on the same MIDI key were merged or retriggered.");

        const writer: ArrayBufferWriter = new ArrayBufferWriter(1024);
        writer.writeUint32(MidiChunkType.header);
        writer.writeUint32(6); // length of headers is 6 bytes
        writer.writeUint16(MidiFileFormat.simultaneousTracks);
        writer.writeUint16(tracks.length);
        writer.writeUint16(midiTicksPerBeat); // number of "ticks" per beat, independent of tempo

        for (const track of tracks) {
            writer.writeUint32(MidiChunkType.track);

            const { isMeta, channel, midiChannel, isNoise, isDrumset } = track;

            // We're gonna come back here and overwrite this placeholder once we know how many bytes this track is.
            const trackStartIndex: number = writer.getWriteIndex();
            writer.writeUint32(0); // placeholder for track size

            let prevTime: number = 0;
            let barStartTime: number = 0;
            const writeEventTime = function (time: number): void {
                if (time < prevTime) throw new Error("Midi event time cannot go backwards.");
                writer.writeMidiVariableLength(time - prevTime);
                prevTime = time;
            }

            const writeControlEvent = function (message: MidiControlEventMessage, value: number): void {
                if (!(value >= 0 && value <= 0x7F)) throw new Error("Midi control event value out of range: " + value);
                writer.writeUint8(MidiEventType.controlChange | midiChannel);
                writer.writeMidi7Bits(message);
                writer.writeMidi7Bits(value | 0);
            }

            if (isMeta) {
                // for first midi track, include tempo, time signature, and key signature information.

                writeEventTime(0);
                writer.writeUint8(MidiEventType.meta);
                writer.writeMidi7Bits(MidiMetaEventMessage.text);
                writer.writeMidiAscii("Composed with jummbus.bitbucket.io");

                writeEventTime(0);
                writer.writeUint8(MidiEventType.meta);
                writer.writeMidi7Bits(MidiMetaEventMessage.timeSignature);
                writer.writeMidiVariableLength(4); // Time signature message length is 4 bytes.
                writer.writeUint8(signature.numerator);
                writer.writeUint8(Math.log2(signature.denominator));
                writer.writeUint8(clocksPerClick); // 24 MIDI clocks per quarter note.
                writer.writeUint8(8); // number of 1/32 notes per 24 MIDI Clocks, standard is 8, meaning 24 clocks per "quarter" note.
				let tempScale = song.scale == Config.scales.dictionary["Custom"].index ? song.scaleCustom : Config.scales[song.scale].flags;
                const isMinor: boolean = tempScale[3] && !tempScale[4];
                const key: number = song.key; // C=0, C#=1, counting up to B=11
                let numSharps: number = key; // For even key values in major scale, number of sharps/flats is same...
                if ((key & 1) == 1) numSharps += 6; // For odd key values (consider circle of fifths) rotate around the circle... kinda... Look conventional key signatures are just weird, okay?
                if (isMinor) numSharps += 9; // A minor A scale has zero sharps, shift it appropriately
                while (numSharps > 6) numSharps -= 12; // Range is (modulo 12) - 5. Midi supports -7 to +7, but I only have 12 options.

                writeEventTime(0);
                writer.writeUint8(MidiEventType.meta);
                writer.writeMidi7Bits(MidiMetaEventMessage.keySignature);
                writer.writeMidiVariableLength(2); // Key signature message length is 2 bytes.
                writer.writeInt8(numSharps); // See above calculation. Assumes scale is diatonic. :/
                writer.writeUint8(isMinor ? 1 : 0); // 0: major, 1: minor

                const introBars: number = this._enableIntro.checked ? song.loopStart : 0;
                const loopCount: number = Number(this._loopDropDown.value);
                const events: { tick: number, bpm?: number, marker?: string }[] =
                    getMidiTempoEvents(song, unrolledBars, partsPerBar).map(({part, bpm}) => ({ tick: part * midiTicksPerPart, bpm }));
                events.push({ tick: introBars * midiTicksPerBar, marker: "Loop Start" });
                for (let repeat: number = 1; repeat <= loopCount; repeat++) {
                    events.push({
                        tick: (introBars + repeat * song.loopLength) * midiTicksPerBar,
                        marker: repeat < loopCount ? "Loop Repeat" : "Loop End",
                    });
                }
                events.sort((a, b) => a.tick - b.tick);
                for (const event of events) {
                    writeEventTime(event.tick);
                    writer.writeUint8(MidiEventType.meta);
                    if (event.bpm != null) {
                        writer.writeMidi7Bits(MidiMetaEventMessage.tempo);
                        writer.writeMidiVariableLength(3);
                        writer.writeUint24(Math.round(60000000 / event.bpm));
                    } else {
                        writer.writeMidi7Bits(MidiMetaEventMessage.marker);
                        writer.writeMidiAscii(event.marker!);
                    }
                }
                barStartTime = midiTicksPerBar * unrolledBars.length;

            } else if (isDrumset) {
                writeEventTime(0);
                writer.writeUint8(MidiEventType.meta);
                writer.writeMidi7Bits(MidiMetaEventMessage.trackName);
                writer.writeMidiAscii("Percussion");
                const events: { time: number, on: boolean, pitch: number, velocity: number }[] = [];
                for (const hit of mergedDrums) {
                    events.push({ time: hit.start, on: true, pitch: hit.pitch, velocity: hit.velocity });
                    events.push({ time: hit.end, on: false, pitch: hit.pitch, velocity: 0 });
                }
                events.sort((a, b) => a.time - b.time || Number(a.on) - Number(b.on) || a.pitch - b.pitch);
                for (const event of events) {
                    writeEventTime(event.time);
                    writer.writeUint8((event.on ? MidiEventType.noteOn : MidiEventType.noteOff) | midiChannel);
                    writer.writeMidi7Bits(event.pitch);
                    writer.writeMidi7Bits(event.velocity);
                }
                barStartTime = midiTicksPerBar * unrolledBars.length;
            } else {
                // Melodic tracks retain independent program, expression and pitch bend.

                const channelName: string = (isNoise ? "noise channel " : "pitch channel ") + channel;
                writeEventTime(0);
                writer.writeUint8(MidiEventType.meta);
                writer.writeMidi7Bits(MidiMetaEventMessage.trackName);
                writer.writeMidiAscii(channelName);

                // This sets up pitch bend range. First we choose the pitch bend RPN (which has MSB and LSB components), then we set the value for that RPN (which also has MSB and LSB components) and finally reset the current RPN to null, which is considered best practice.
                writeEventTime(0); writeControlEvent(MidiControlEventMessage.registeredParameterNumberMSB, MidiRegisteredParameterNumberMSB.pitchBendRange);
                writeEventTime(0); writeControlEvent(MidiControlEventMessage.registeredParameterNumberLSB, MidiRegisteredParameterNumberLSB.pitchBendRange);
                writeEventTime(0); writeControlEvent(MidiControlEventMessage.setParameterMSB, pitchBendRange); // pitch bend semitone range
                writeEventTime(0); writeControlEvent(MidiControlEventMessage.setParameterLSB, 0); // pitch bend cent range
                writeEventTime(0); writeControlEvent(MidiControlEventMessage.registeredParameterNumberMSB, MidiRegisteredParameterNumberMSB.reset);
                writeEventTime(0); writeControlEvent(MidiControlEventMessage.registeredParameterNumberLSB, MidiRegisteredParameterNumberLSB.reset);

                let prevInstrumentIndex: number = -1;
                function writeInstrumentSettings(instrumentIndex: number): void {
                    const instrument: Instrument = song.channels[channel].instruments[instrumentIndex];
                    const preset: Preset | null = EditorConfig.valueToPreset(instrument.preset);

                    if (prevInstrumentIndex != instrumentIndex) {
                        prevInstrumentIndex = instrumentIndex;
                        writeEventTime(barStartTime);
                        writer.writeUint8(MidiEventType.meta);
                        writer.writeMidi7Bits(MidiMetaEventMessage.instrumentName);
                        writer.writeMidiAscii("Instrument " + (instrumentIndex + 1));

                        let instrumentProgram: number = 81; // Sawtooth is the fallback.
                        if (preset?.midiProgram != null) {
                            instrumentProgram = preset.midiProgram;
                        } else if (instrument.type == InstrumentType.noise || instrument.type == InstrumentType.spectrum) {
                            instrumentProgram = isNoise ? 116 : 75;
                        } else if (instrument.type == InstrumentType.chip) {
                            instrumentProgram = ExportPrompt.midiChipInstruments[instrument.chipWave] ?? instrumentProgram;
                        } else if (instrument.type == InstrumentType.pickedString) {
                            instrumentProgram = 0x19;
                        }

                        writeEventTime(barStartTime);
                        writer.writeUint8(MidiEventType.programChange | midiChannel);
                        writer.writeMidi7Bits(instrumentProgram);

                        // Instrument volume:
                        writeEventTime(barStartTime);
                        let instrumentVolume: number = volumeMultToMidiVolume(Synth.instrumentVolumeToVolumeMult(instrument.volume));
                        writeControlEvent(MidiControlEventMessage.volumeMSB, Math.min(0x7f, Math.round(instrumentVolume)));

                        // Instrument pan:
                        writeEventTime(barStartTime);
                        let instrumentPan: number = (instrument.pan / Config.panCenter - 1) * 0x3f + 0x40;
                        writeControlEvent(MidiControlEventMessage.panMSB, Math.min(0x7f, Math.round(instrumentPan)));
                    }
                }
                let prevPitchBend: number = defaultMidiPitchBend;
                let prevExpression: number = defaultMidiExpression;
                let shouldResetExpressionAndPitchBend: boolean = false;
                //let prevTremolo: number = -1;
                const channelRoot: number = isNoise ? Config.spectrumBasePitch : Config.keys[song.key].basePitch;
                const intervalScale: number = isNoise ? Config.noiseInterval : 1;

                let continuation: { pitches: number[], offset: number } | null = null;
                for (const [barIndex, bar] of unrolledBars.entries()) {
                    const pattern: Pattern | null = song.getPattern(channel, bar);
                    const instrumentIndex: number | undefined = pattern == null ? undefined : melodicInstruments(channel, pattern)[0];
                    if (pattern != null && pattern.notes.length > 0 && instrumentIndex != null) {
                        const nextPattern: Pattern | null = barIndex + 1 < unrolledBars.length ? song.getPattern(channel, unrolledBars[barIndex + 1]) : null;
                        const instrument: Instrument = song.channels[channel].instruments[instrumentIndex];
                        const preset: Preset | null = EditorConfig.valueToPreset(instrument.preset);
                        writeInstrumentSettings(instrumentIndex);

                        let usesArpeggio: boolean = instrument.getChord().arpeggiates;
                        let polyphony: number = usesArpeggio ? 1 : Config.maxChordSize;
                        if (instrument.getChord().customInterval) {
                            if (instrument.type == InstrumentType.chip || instrument.type == InstrumentType.harmonics) {
                                polyphony = 2;
                                usesArpeggio = true;
                            } else if (instrument.type == InstrumentType.fm) {
                                polyphony = Config.operatorCount;
                            } else {
                                console.error("Unrecognized instrument type for harmonizing arpeggio: " + instrument.type);
                            }
                        }

                        for (let noteIndex: number = 0; noteIndex < pattern.notes.length; noteIndex++) {
                            const note: Note = pattern.notes[noteIndex];

                            const noteStartTime: number = barStartTime + note.start * midiTicksPerPart;
                            let pinTime: number = noteStartTime;
                            let pinSize: number = note.pins[0].size;
                            let pinInterval: number = note.pins[0].interval;
                            const tiedFromPrevious: boolean = continuation != null;
                            const prevPitches: number[] = continuation?.pitches ?? [-1, -1, -1, -1];
                            const nextPitches: number[] = [-1, -1, -1, -1];
                            const toneCount: number = Math.min(polyphony, note.pitches.length);
                            const velocity: number = defaultNoteVelocity;

                            // The maximum midi pitch bend range is +/- 24 semitones from the base pitch. 
                            // To make the most of this, choose a base pitch that is within 24 semitones from as much of the note as possible.
                            // This may involve offsetting this base pitch from BeepBox's note pitch.
                            let pitchOffset: number = continuation?.offset ?? note.pickMainInterval() * intervalScale;
                            if (!tiedFromPrevious) {
                                let maxPitchOffset: number = pitchBendRange;
                                let minPitchOffset: number = -pitchBendRange;
                                for (let pinIndex: number = 1; pinIndex < note.pins.length; pinIndex++) {
                                    const interval: number = note.pins[pinIndex].interval * intervalScale;
                                    maxPitchOffset = Math.min(maxPitchOffset, interval + pitchBendRange);
                                    minPitchOffset = Math.max(minPitchOffset, interval - pitchBendRange);
                                }
                                pitchOffset = Math.min(maxPitchOffset, Math.max(minPitchOffset, pitchOffset));
                            }
                            continuation = null;

                            for (let pinIndex: number = 1; pinIndex < note.pins.length; pinIndex++) {
                                const nextPinTime: number = noteStartTime + note.pins[pinIndex].time * midiTicksPerPart;
                                const nextPinSize: number = note.pins[pinIndex].size;
                                const nextPinInterval: number = note.pins[pinIndex].interval;

                                const length: number = nextPinTime - pinTime;
                                for (let midiTick: number = 0; midiTick < length; midiTick++) {
                                    const midiTickTime: number = pinTime + midiTick;
                                    const linearSize: number = lerp(pinSize, nextPinSize, midiTick / length);
                                    const linearInterval: number = lerp(pinInterval, nextPinInterval, midiTick / length);

                                    const interval: number = linearInterval * intervalScale - pitchOffset;

                                    const pitchBend: number = Math.max(0, Math.min(0x3fff, Math.round(0x2000 * (1.0 + interval / pitchBendRange))));

                                    const expression: number = Math.min(0x7f, Math.round(volumeMultToMidiExpression(Synth.noteSizeToVolumeMult(linearSize))));

                                    if (pitchBend != prevPitchBend) {
                                        writeEventTime(midiTickTime);
                                        writer.writeUint8(MidiEventType.pitchBend | midiChannel);
                                        writer.writeMidi7Bits(pitchBend & 0x7f); // least significant bits
                                        writer.writeMidi7Bits((pitchBend >> 7) & 0x7f); // most significant bits
                                        prevPitchBend = pitchBend;
                                    }

                                    if (expression != prevExpression) {
                                        writeEventTime(midiTickTime);
                                        writeControlEvent(MidiControlEventMessage.expressionMSB, expression);
                                        prevExpression = expression;
                                    }

                                    const noteStarting: boolean = midiTickTime == noteStartTime && !tiedFromPrevious;
                                    for (let toneIndex: number = 0; toneIndex < toneCount; toneIndex++) {
                                        let nextPitch: number = note.pitches[toneIndex];
                                        if (usesArpeggio && note.pitches.length > toneIndex + 1 && toneIndex == toneCount - 1) {
                                            const synthTick: number = Math.floor(midiTickTime / midiTicksPerBeepBoxTick);
                                            const speed: number = Config.arpSpeedScale[instrument.arpeggioSpeed] ?? 1;
                                            const arpeggio: number = Math.floor(synthTick * speed / Config.ticksPerArpeggio);
                                            nextPitch = note.pitches[toneIndex + getArpeggioPitchIndex(note.pitches.length - toneIndex, instrument.fastTwoNoteArp, arpeggio)];
                                        }
                                        nextPitch = channelRoot + nextPitch * intervalScale + pitchOffset + (isNoise ? 0 : instrument.octaveOffset * 12);
                                        if (preset?.midiSubharmonicOctaves != null) {
                                            nextPitch += 12 * preset.midiSubharmonicOctaves;
                                        } else if (isNoise) {
                                            nextPitch += 12 * (+EditorConfig.presetCategories.dictionary["Drum Presets"].presets.dictionary["taiko drum"].midiSubharmonicOctaves!);
                                        }
                                        if (isNoise) nextPitch *= 2;
                                        nextPitch = Math.max(0, Math.min(127, nextPitch));
                                        nextPitches[toneIndex] = nextPitch;

                                        if (!noteStarting && prevPitches[toneIndex] != nextPitches[toneIndex]) {
                                            writeEventTime(midiTickTime);
                                            writer.writeUint8(MidiEventType.noteOff | midiChannel);
                                            writer.writeMidi7Bits(prevPitches[toneIndex]); // old pitch
                                            writer.writeMidi7Bits(velocity); // velocity
                                        }
                                    }

                                    for (let toneIndex: number = 0; toneIndex < toneCount; toneIndex++) {
                                        if (noteStarting || prevPitches[toneIndex] != nextPitches[toneIndex]) {
                                            writeEventTime(midiTickTime);
                                            writer.writeUint8(MidiEventType.noteOn | midiChannel);
                                            writer.writeMidi7Bits(nextPitches[toneIndex]); // new pitch
                                            writer.writeMidi7Bits(velocity); // velocity
                                            prevPitches[toneIndex] = nextPitches[toneIndex];
                                        }
                                    }
                                }

                                pinTime = nextPinTime;
                                pinSize = nextPinSize;
                                pinInterval = nextPinInterval;
                            }

                            const nextNote: Note | undefined = nextPattern?.notes[0];
                            if (noteIndex == pattern.notes.length - 1 && note.end == partsPerBar
                                && nextPattern != null && nextNote != null && nextNote.start == 0
                                && nextNote.continuesLastPattern && melodicInstruments(channel, nextPattern)[0] == instrumentIndex
                                && Synth.adjacentNotesHaveMatchingPitches(note, nextNote)) {
                                const nextPitchIndices = nextNote.pitches.slice(0, toneCount).map(pitch => note.pitches.indexOf(pitch - pinInterval));
                                const activeArpeggio = usesArpeggio && note.pitches.length > toneCount;
                                if (activeArpeggio ? note.pitches.every((pitch, index) => pitch + pinInterval == nextNote.pitches[index])
                                    : nextPitchIndices.every(index => index >= 0 && index < toneCount)) {
                                    continuation = {
                                        pitches: nextPitchIndices.map(index => prevPitches[index]),
                                        offset: pitchOffset - pinInterval * intervalScale,
                                    };
                                }
                            }
                            if (continuation == null) {
                                for (let toneIndex: number = 0; toneIndex < toneCount; toneIndex++) {
                                    writeEventTime(barStartTime + note.end * midiTicksPerPart);
                                    writer.writeUint8(MidiEventType.noteOff | midiChannel);
                                    writer.writeMidi7Bits(prevPitches[toneIndex]);
                                    writer.writeMidi7Bits(velocity);
                                }
                            }

							shouldResetExpressionAndPitchBend = true;
						}
					} else {
						if (shouldResetExpressionAndPitchBend) {
							shouldResetExpressionAndPitchBend = false;
							
							if (prevExpression != defaultMidiExpression) {
								prevExpression = defaultMidiExpression;
								// Reset expression
								writeEventTime(barStartTime);
								writeControlEvent(MidiControlEventMessage.expressionMSB, prevExpression);
							}
						
							if (prevPitchBend != defaultMidiPitchBend) {
								// Reset pitch bend
								prevPitchBend = defaultMidiPitchBend;
								writeEventTime(barStartTime);
								writer.writeUint8(MidiEventType.pitchBend | midiChannel);
								writer.writeMidi7Bits(prevPitchBend & 0x7f); // least significant bits
								writer.writeMidi7Bits((prevPitchBend >> 7) & 0x7f); // most significant bits
							}
						}
					}
					
					barStartTime += midiTicksPerBar;
				}
			}
			
			writeEventTime(barStartTime);
			writer.writeUint8(MidiEventType.meta);
			writer.writeMidi7Bits(MidiMetaEventMessage.endOfTrack);
			writer.writeMidiVariableLength(0x00);
			
			// Finally, write the length of the track in bytes at the front of the track.
			writer.rewriteUint32(trackStartIndex, writer.getWriteIndex() - trackStartIndex - 4);
		}
		
		const blob: Blob = new Blob([writer.toCompactArrayBuffer()], {type: "audio/midi"});
        if (warnings.length > 0) window.alert(warnings.join("\n\n"));
		save(blob, this._fileName.value.trim() + ".mid");
		
		this._close();
	}
	
    private _exportToJson(): void {
        const intro: boolean = this._enableIntro.checked;
        const outro: boolean = this._enableOutro.checked;
        const repeats: number = this._loopCount;
        const bars: number = this._doc.synth.getTotalBars(intro, outro, repeats - 1);
        if (bars > Config.barCountMax) {
            window.alert("This selection has " + bars + " bars. BetaRox JSON supports up to " + Config.barCountMax + " bars. Reduce the loop count or omit the intro or outro.");
            return;
        }
        const jsonObject: Object = this._doc.song.toJsonObject(intro, repeats, outro);
        const jsonString: string = JSON.stringify(jsonObject, null, '\t');
        const blob: Blob = new Blob([jsonString], {type: "application/json"});
        save(blob, this._fileName.value.trim() + ".json");
        this._close();
    }

    private _previewScore = (): void => {
        try {
            const source = this._doc.song.toJsonObject(this._enableIntro.checked, Math.max(1,Number(this._loopDropDown.value)||1),this._enableOutro.checked);
            sessionStorage.setItem("betarox-score-source", JSON.stringify({song:source,basePitch:this._doc.song.keys[this._doc.song.key].basePitch,compound:this._formatSelect.value==="musicxml-compound",fine:this._formatSelect.value==="musicxml-fine"}));
            const preview = window.open(new URL("../score/",location.href).href,"_blank");
            if (!preview) window.alert("Allow popups to open the score preview, or export MusicXML.");
        } catch(error) { window.alert(error instanceof Error?error.message:"Could not prepare score preview."); }
    }

    private _exportToMusicXml(compound: boolean, fine: boolean): void {
        try {
            const score = makeMusicXml(this._doc.song, compound, this._enableIntro.checked, Math.max(1, Number(this._loopDropDown.value) || 1), this._enableOutro.checked, fine);
            const summary = ["Export pitched sheet music? Pitch bends, instrument effects, and tuning are omitted."];
            if (score.adjustedNotes > 0) summary.push("The selected grid changed the timing of " + score.adjustedNotes + " note(s).");
            if (score.collisions > 0) summary.push("Overlaps after quantization shortened or removed " + score.collisions + " note(s).");
            if (score.rangeWarnings.length > 0) {
                summary.push("Natural-range check (nominal preset ranges):\n" + score.rangeWarnings.map(warning => "• " + warning).join("\n"));
            }
            if (score.layerWarnings.length > 0) {
                summary.push("Layer representation:\n" + score.layerWarnings.map(warning => "• " + warning).join("\n"));
            }
            if (!window.confirm(summary.join("\n\n"))) return;
            save(new Blob([score.xml], {type: "application/vnd.recordare.musicxml+xml"}), this._fileName.value.trim() + ".musicxml");
            this._close();
        } catch (error) { window.alert(error instanceof Error ? error.message : "Could not export sheet music."); }
    }

    private _exportToHtml(): void {
        const fileContents = `\
<!DOCTYPE html><meta charset="utf-8">

You should be redirected to the song at:<br /><br />

<a id="destination" href="${this._doc.song.toCompatibleUrl(location.href)}"></a>

<style>
	:root {
		color: white;
		background: black;
		font-family:
		sans-serif;
	}
	a {
		color: #98f;
	}
	a[href]::before {
		content: attr(href);
	}
</style>

<script>
	location.assign(document.querySelector("a#destination").href);
</script>
`;
        const blob: Blob = new Blob([fileContents], { type: "text/html" });
        save(blob, this._fileName.value.trim() + ".html");
        this._close();
    }
}
