// Copyright (c) 2012-2022 John Nesky and contributing authors, distributed under the MIT license, see accompanying the LICENSE.md file.

import { HTML } from "imperative-html/dist/esm/elements-strict";
import { Config } from "../synth/SynthConfig";
import { ChangeRemoveChannel } from "./changes";
import { ChannelNameEditor } from "./ChannelNameEditor";
import { ColorConfig } from "./ColorConfig";
import { EditorConfig } from "./EditorConfig";
import { SongDocument } from "./SongDocument";
import { SongEditor } from "./SongEditor";

interface ChannelControls {
    row: HTMLDivElement;
    mute: HTMLButtonElement;
    menu: HTMLSelectElement;
}

export class MuteEditor {
    public readonly labels = new ChannelNameEditor(this._doc, () => this._editor.refocusStage());
    public readonly container = HTML.div({ class: "muteEditor", style: "padding-top: " + Config.barEditorHeight + "px;" });
    private readonly _rows: ChannelControls[] = [];
    private _usesControl = false;

    constructor(private readonly _doc: SongDocument, private readonly _editor: SongEditor) {}

    private _addRow(index: number): void {
        const mute = HTML.button({ type: "button", class: "mute-button" });
        const menu = HTML.select({ class: "channel-actions" },
            HTML.option({ value: "", disabled: true, selected: true }, "⋯"),
            HTML.option({ value: "rename" }, "Rename Channel…"),
            HTML.option({ value: "chnUp" }, "Move Channel Up"),
            HTML.option({ value: "chnDown" }, "Move Channel Down"),
            HTML.option({ value: "chnMute" }, "Mute Channel"),
            HTML.option({ value: "chnSolo" }, "Toggle Solo"),
            HTML.option({ value: "chnInsert" }, "Insert Channel Below"),
            HTML.option({ value: "chnDelete" }, "Delete This Channel"),
        );
        const row = HTML.div({ class: "channel-actions-row" }, mute, menu);
        mute.addEventListener("keydown", event => event.stopPropagation());
        mute.addEventListener("click", () => {
            this._toggleMute(index);
            this._editor.refocusStage();
        });
        menu.addEventListener("keydown", event => event.stopPropagation());
        menu.addEventListener("change", () => this._runAction(index, menu));
        this._rows.push({ row, mute, menu });
        this.container.appendChild(row);
    }

    private _toggleMute(index: number): void {
        const channel = this._doc.song.channels[index];
        channel.muted = !channel.muted;
        this._doc.syncMuteStateToUrl();
        this._doc.notifier.changed();
    }

    private _selectChannel(index: number): void {
        this._doc.selection.setChannelBar(index, this._doc.bar);
        this._doc.selection.resetBoxSelection();
    }

    private _runAction(index: number, menu: HTMLSelectElement): void {
        if (menu.selectedOptions[0]?.disabled) return;
        const action = menu.value;
        menu.value = "";
        switch (action) {
            case "rename":
                this.labels.focus(index);
                return;
            case "chnUp":
            case "chnDown":
                this._selectChannel(index);
                this._doc.selection.swapChannels(action === "chnUp" ? -1 : 1);
                break;
            case "chnMute":
                this._toggleMute(index);
                break;
            case "chnSolo":
                this._selectChannel(index);
                this._doc.selection.soloChannels(false);
                this._doc.syncMuteStateToUrl();
                break;
            case "chnInsert":
                this._selectChannel(index);
                this._doc.selection.insertChannel();
                break;
            case "chnDelete":
                this._doc.record(new ChangeRemoveChannel(this._doc, index, index));
                break;
        }
        this._editor.refocusStage();
    }

    public updateShortcutLabels(useControl: boolean): void {
        this._usesControl = useControl;
        const modifier = useControl ? EditorConfig.ctrlSymbol : "";
        for (const { mute } of this._rows) {
            mute.title = "Toggle mute. With the editor focused, " + modifier + "M mutes the selection and " + modifier + "⇧M toggles mute for all channels.";
        }
    }

    public render(): void {
        this.labels.render();
        const song = this._doc.song;
        const channels = song.getChannelCount();
        const muteVisible = this._doc.prefs.enableChannelMuting;
        this.container.classList.toggle("show-mute-buttons", muteVisible);
        this.container.style.setProperty("--channel-row-height", this._doc.getChannelHeight() + "px");
        while (this._rows.length < channels) this._addRow(this._rows.length);
        while (this._rows.length > channels) this._rows.pop()!.row.remove();

        const noiseStart = song.pitchChannelCount;
        const modStart = noiseStart + song.noiseChannelCount;
        for (const [index, { mute, menu }] of this._rows.entries()) {
            const start = index < noiseStart ? 0 : index < modStart ? noiseStart : modStart;
            const end = index < noiseStart ? noiseStart : index < modStart ? modStart : channels;
            const maximum = index < noiseStart ? Config.pitchChannelCountMax : index < modStart ? Config.noiseChannelCountMax : Config.modChannelCountMax;
            const name = song.channels[index].name || (index < noiseStart ? "Pitch " : index < modStart ? "Noise " : "Mod ") + (index - start + 1);
            const muted = song.channels[index].muted;
            mute.classList.toggle("muted", muted);
            mute.classList.toggle("modMute", index >= modStart);
            mute.setAttribute("aria-label", "Mute " + name);
            mute.setAttribute("aria-pressed", String(muted));
            menu.setAttribute("aria-label", "Channel actions for " + name);
            menu.options[0].textContent = (index - start + 1) + " ▾";
            menu.options[2].disabled = index === start;
            menu.options[3].disabled = index === end - 1;
            menu.options[4].disabled = !muteVisible;
            menu.options[4].textContent = muted ? "Unmute Channel" : "Mute Channel";
            menu.options[5].disabled = !muteVisible;
            menu.options[6].disabled = end - start >= maximum;
            menu.options[7].disabled = index === 0 && noiseStart === 1;
            const colors = ColorConfig.getChannelColor(song, index);
            menu.style.color = muted ? colors.secondaryNote : colors.primaryNote;
        }
        this.updateShortcutLabels(this._usesControl);
    }
}
