export type AudioFormat = "wav" | "mp3";

export interface Mp3Encoder {
    encodeBuffer(left: Int16Array, right: Int16Array): Int8Array;
    flush(): Int8Array;
}

type Mp3EncoderConstructor = new (channels: number, sampleRate: number, kbps: number) => Mp3Encoder;

export function loadMp3Encoder(): Promise<Mp3EncoderConstructor> {
    function getEncoder(): Mp3EncoderConstructor | undefined {
        return (window as Window & { lamejs?: { Mp3Encoder: Mp3EncoderConstructor } }).lamejs?.Mp3Encoder;
    }
    const existing = getEncoder();
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "lame-1.2.0.min.js";
        script.onload = () => {
            script.remove();
            const encoder = getEncoder();
            if (encoder) resolve(encoder);
            else reject(new Error("The MP3 encoder could not start. Reload the editor or export as WAV."));
        };
        script.onerror = () => {
            script.remove();
            reject(new Error("The MP3 encoder could not load. Reopen the editor online to cache it, or export as WAV."));
        };
        document.head.appendChild(script);
    });
}

export class AudioExportFile {
    private readonly chunks: BlobPart[] = [];
    private frames = 0;
    public clippedFrames = 0;

    constructor(private readonly sampleRate: number, private readonly encoder: Mp3Encoder | null) {}

    public append(left: Float32Array, right: Float32Array, count: number): void {
        const wav = this.encoder == null;
        if (wav && (this.frames + count) * 4 + 36 > 0xffffffff) {
            throw new Error("This selection is too long for a WAV file. Export fewer bars or loop repeats.");
        }

        const stereo = wav ? new DataView(new ArrayBuffer(count * 4)) : null;
        const pcmL = stereo == null ? new Int16Array(count) : null;
        const pcmR = stereo == null ? new Int16Array(count) : null;
        for (let i = 0; i < count; i++) {
            const l = left[i], r = right[i];
            if (!Number.isFinite(l) || !Number.isFinite(r)) throw new Error("An instrument or effect produced invalid audio.");
            if (Math.abs(l) > 1 || Math.abs(r) > 1) this.clippedFrames++;
            const l16 = Math.floor(Math.max(-1, Math.min(1, l)) * 32767);
            const r16 = Math.floor(Math.max(-1, Math.min(1, r)) * 32767);
            if (stereo != null) {
                stereo.setInt16(i * 4, l16, true);
                stereo.setInt16(i * 4 + 2, r16, true);
            } else {
                pcmL![i] = l16;
                pcmR![i] = r16;
            }
        }
        if (stereo != null) {
            this.chunks.push(stereo.buffer);
        } else if (this.encoder && pcmL != null && pcmR != null) {
            const blockSize = 1152;
            for (let i = 0; i < count; i += blockSize) {
                const data = this.encoder.encodeBuffer(pcmL.subarray(i, i + blockSize), pcmR.subarray(i, i + blockSize));
                if (data.length > 0) this.chunks.push(data);
            }
        }

        this.frames += count;
    }

    public finish(): Blob {
        if (this.frames === 0) throw new Error("The selected bars have no audio duration.");
        if (this.encoder) {
            const finalBlock = this.encoder.flush();
            if (finalBlock.length > 0) this.chunks.push(finalBlock);
            return new Blob(this.chunks, { type: "audio/mpeg" });
        }

        const header = new DataView(new ArrayBuffer(44));
        header.setUint32(0, 0x52494646); // RIFF
        header.setUint32(4, 36 + this.frames * 4, true);
        header.setUint32(8, 0x57415645); // WAVE
        header.setUint32(12, 0x666d7420); // fmt
        header.setUint32(16, 16, true);
        header.setUint16(20, 1, true); // PCM
        header.setUint16(22, 2, true); // Stereo
        header.setUint32(24, this.sampleRate, true);
        header.setUint32(28, this.sampleRate * 4, true);
        header.setUint16(32, 4, true);
        header.setUint16(34, 16, true);
        header.setUint32(36, 0x64617461); // data
        header.setUint32(40, this.frames * 4, true);
        return new Blob([header.buffer, ...this.chunks], { type: "audio/wav" });
    }
}
