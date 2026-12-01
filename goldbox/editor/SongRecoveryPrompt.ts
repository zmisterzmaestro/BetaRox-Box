// Copyright (c) 2012-2022 John Nesky and contributing authors, distributed under the MIT license, see accompanying the LICENSE.md file.

import { Song, Synth } from "../synth/synth";
import { SongDocument } from "./SongDocument";
import { SongRecovery, versionToKey } from "./SongRecovery";
import { Prompt } from "./Prompt";
import { HTML } from "imperative-html/dist/esm/elements-strict";

const {a, button, div, h2, p, select, option} = HTML;

export class SongRecoveryPrompt implements Prompt {
	private readonly _songContainer: HTMLDivElement = div();
	private readonly _cancelButton: HTMLButtonElement = button({class: "cancelButton"});
	private _preview: Synth | null = null;
	private _previewButton: HTMLButtonElement | null = null;

	public readonly container: HTMLDivElement = div({class: "prompt", style: "width: 300px;"},
		h2("Song Recovery"),
		div({style: "max-height: 385px; overflow-y: auto;"},
			p("This is a TEMPORARY list of songs you have recently modified. Please keep your own backups of songs you care about!"),
			this._songContainer,
			p("(If \"Display Song Data in URL\" is enabled in your preferences, then you may also be able to find song versions in your browser history. However, song recovery won't work if you were browsing in private/incognito mode.)"),
		),
		this._cancelButton,
	);

	constructor(private _doc: SongDocument) {
		this._cancelButton.addEventListener("click", this._close);
		const songs = SongRecovery.getAllRecoveredSongs();
		if (songs.length == 0) {
			this._songContainer.appendChild(p("There are no recovered songs available yet. Try making a song!"));
		}

		for (const song of songs) {
			const versionMenu = select({style: "width: 100%;"});
			for (const version of song.versions) {
				versionMenu.appendChild(option({value: version.time}, version.name + ": " + new Date(version.time).toLocaleString()));
			}

			const playButton = button({type: "button"}, "Play preview");
			const openLink = a({target: "_blank", rel: "noopener"}, "Open recovered song");
			const status = p({role: "status"});
			let recovered: Song | null = null;
			const loadVersion = (): void => {
				this._stopPreview();
				const data = window.localStorage.getItem(versionToKey(song.versions[versionMenu.selectedIndex]));
				const editorTitle = document.title;
				recovered = null;
				openLink.removeAttribute("href");
				try {
					if (!data) throw new Error("Recovery data is missing.");
					const version = new Song(data);
					openLink.href = version.toCompatibleUrl(new URL(location.pathname, location.origin).href);
					recovered = version;
					status.textContent = "";
				} catch (_) {
					status.textContent = "This version could not be opened.";
				} finally {
					document.title = editorTitle;
				}
				playButton.disabled = recovered == null;
			};
			playButton.addEventListener("click", () => {
				const wasPlaying = this._previewButton == playButton;
				this._stopPreview();
				if (wasPlaying || !recovered) return;
				const preview = new Synth(recovered);
				preview.volume = this._doc.synth.volume;
				preview.play();
				this._preview = preview;
				this._previewButton = playButton;
				playButton.textContent = "Stop preview";
			});
			versionMenu.addEventListener("change", loadVersion);
			loadVersion();
			this._songContainer.appendChild(div({style: "margin: 4px 0;"},
				div({class: "selectContainer", style: "width: 100%; margin: 2px 0;"}, versionMenu),
				div({style: "display: flex; align-items: center; gap: 8px;"}, playButton, openLink),
				status,
			));
		}
	}

	private _stopPreview(): void {
		if (this._preview) this._preview.pause();
		if (this._previewButton) this._previewButton.textContent = "Play preview";
		this._preview = null;
		this._previewButton = null;
	}

	private _close = (): void => {
		this._doc.undo();
	}

	public cleanUp = (): void => {
		this._stopPreview();
		this._cancelButton.removeEventListener("click", this._close);
	}
}
