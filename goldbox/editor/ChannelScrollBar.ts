// Channel navigation uses the arrangement viewport, never the musical selection.
import { SongDocument } from "./SongDocument";
import { HTML, SVG } from "imperative-html/dist/esm/elements-strict";
import { ColorConfig } from "./ColorConfig";

export class ChannelScrollBar {
    private readonly _handle = SVG.rect({x: 2, width: 16, fill: ColorConfig.uiWidgetFocus});
    private readonly _outline = SVG.rect({x: 1, width: 18, fill: "none", stroke: ColorConfig.hoverPreview, "stroke-width": 2, "pointer-events": "none"});
    private readonly _notches = SVG.g({"pointer-events": "none"});
    private readonly _up = SVG.path({fill: ColorConfig.tonic, "pointer-events": "none"});
    private readonly _down = SVG.path({fill: ColorConfig.tonic, "pointer-events": "none"});
    private readonly _svg = SVG.svg({width: "20", height: "100%", style: "display:block; background:" + ColorConfig.editorBackground}, this._notches, this._handle, this._outline, this._up, this._down);
    public readonly container = HTML.div({class: "channelScrollBar", title: "Channel scrollbar — drag or click to scroll channels", style: "display:none; position:absolute; right:0; width:20px; touch-action:none; user-select:none; z-index:2;"}, this._svg);
    private _height = 0;
    private _thumbHeight = 0;
    private _thumbTop = 0;
    private _pointer: number | null = null;
    private _grabOffset = 0;
    private _notchCount = -1;
    private _notchHeight = -1;

    constructor(private readonly _doc: SongDocument, private readonly _viewport: HTMLDivElement) {
        this._viewport.addEventListener("scroll", () => this._drawThumb(), {passive: true});
        this.container.addEventListener("pointerdown", this._pointerDown);
        this.container.addEventListener("pointermove", this._pointerMove);
        this.container.addEventListener("pointerup", this._pointerEnd);
        this.container.addEventListener("pointercancel", this._pointerEnd);
        this.container.addEventListener("lostpointercapture", this._pointerEnd);
        this.container.addEventListener("pointerenter", () => this._outline.style.visibility = "visible");
        this.container.addEventListener("pointerleave", () => this._outline.style.visibility = "hidden");
        this._outline.style.visibility = "hidden";
    }

    private _maxScroll(): number {
        return Math.max(0, this._viewport.scrollHeight - this._viewport.clientHeight);
    }

    private _drawThumb(): void {
        const max = this._maxScroll();
        const travel = Math.max(0, this._height - this._thumbHeight);
        this._thumbTop = max > 0 ? travel * Math.max(0, Math.min(max, this._viewport.scrollTop)) / max : 0;
        for (const shape of [this._handle, this._outline]) {
            shape.setAttribute("y", String(this._thumbTop));
            shape.setAttribute("height", String(this._thumbHeight));
        }
    }

    private _setScroll(top: number): void {
        this._viewport.scrollTop = Math.max(0, Math.min(this._maxScroll(), top));
        this._doc.channelScrollPos = this._viewport.scrollTop / this._doc.getChannelHeight();
        this._drawThumb();
    }

    private _pointerDown = (event: PointerEvent): void => {
        if (event.button !== 0 || this._pointer !== null || this._maxScroll() <= 0) return;
        event.preventDefault();
        event.stopPropagation();
        const y = event.clientY - this.container.getBoundingClientRect().top;
        if (y < this._thumbTop || y > this._thumbTop + this._thumbHeight) {
            this._setScroll(this._viewport.scrollTop + (y < this._thumbTop ? -1 : 1) * this._doc.getChannelHeight());
            return;
        }
        this._pointer = event.pointerId;
        this._grabOffset = y - this._thumbTop;
        this.container.setPointerCapture(event.pointerId);
    }

    private _pointerMove = (event: PointerEvent): void => {
        if (event.pointerId !== this._pointer) return;
        event.preventDefault();
        const travel = this._height - this._thumbHeight;
        if (travel <= 0) return;
        const y = event.clientY - this.container.getBoundingClientRect().top - this._grabOffset;
        this._setScroll(y / travel * this._maxScroll());
    }

    private _pointerEnd = (event: PointerEvent): void => {
        if (event.pointerId !== this._pointer) return;
        this._pointer = null;
        if (this.container.hasPointerCapture(event.pointerId)) this.container.releasePointerCapture(event.pointerId);
    }

    public render(area: HTMLDivElement): void {
        const visible = this._maxScroll() > 0 && this._viewport.clientHeight > 0;
        area.style.paddingRight = visible ? "20px" : "";
        this.container.style.display = visible ? "" : "none";
        if (!visible) return;
        const rect = this._viewport.getBoundingClientRect();
        this._height = this._viewport.clientHeight;
        this.container.style.top = (rect.top - area.getBoundingClientRect().top - area.clientTop) + "px";
        this.container.style.height = this._height + "px";
        this._svg.setAttribute("viewBox", "0 0 20 " + this._height);
        this._thumbHeight = Math.min(this._height, Math.max(20, this._height * this._height / this._viewport.scrollHeight));
        const count = this._doc.song.getChannelCount();
        if (this._notchCount !== count || this._notchHeight !== this._height) {
            this._notchCount = count;
            this._notchHeight = this._height;
            while (this._notches.firstChild) this._notches.removeChild(this._notches.firstChild);
            for (let i = 0; i <= count; i++) {
                this._notches.appendChild(SVG.rect({x: 0, y: i * this._height / Math.max(1, count) - 1, width: 20, height: 2, fill: ColorConfig.uiWidgetBackground}));
            }
        }
        this._up.setAttribute("d", "M10 4 L16 12 L4 12 Z");
        this._down.setAttribute("d", "M10 " + (this._height - 4) + " L16 " + (this._height - 12) + " L4 " + (this._height - 12) + " Z");
        this._drawThumb();
    }
}
