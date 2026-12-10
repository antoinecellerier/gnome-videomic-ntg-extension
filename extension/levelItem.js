// SPDX-License-Identifier: GPL-3.0-or-later

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

import {levelToDecibels} from './protocol.js';

const MAX_LEVEL = 100;
const DEBOUNCE_MS = 100;

function formatDecibels(level) {
    const decibels = levelToDecibels(level);
    return `${decibels > 0 ? '+' : ''}${decibels} dB`;
}

// Monitor level slider. Calls onChanged(level) once the user has stopped moving it.
export const LevelItem = GObject.registerClass(
class LevelItem extends PopupMenu.PopupBaseMenuItem {
    constructor(onChanged) {
        super({activate: false});
        this._onChanged = onChanged;
        this._level = 0;
        this._dragging = false;
        this._debounceId = null;

        this._slider = new Slider(0);
        this._slider.x_expand = true;
        this._slider.y_align = Clutter.ActorAlign.CENTER;
        this._valueLabel = new St.Label({
            text: formatDecibels(0),
            style_class: 'ntg-level-value',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.add_child(new St.Label({text: 'Level', y_align: Clutter.ActorAlign.CENTER}));
        this.add_child(this._slider);
        this.add_child(this._valueLabel);

        this._slider.connect('notify::value', () => this._onSliderMoved());
        this._slider.connect('drag-begin', () => (this._dragging = true));
        this._slider.connect('drag-end', () => (this._dragging = false));
        // A drag cancelled by the menu closing never reports its end.
        this.connect('notify::mapped', () => {
            if (!this.mapped)
                this._dragging = false;
        });
    }

    get busy() {
        return this._dragging || this._debounceId !== null;
    }

    setLevel(level) {
        this._level = level;
        this._slider.value = level / MAX_LEVEL;
    }

    _onSliderMoved() {
        const level = Math.round(this._slider.value * MAX_LEVEL);
        this._valueLabel.text = formatDecibels(level);
        if (level === this._level)
            return;

        this._level = level;
        if (this._debounceId)
            GLib.Source.remove(this._debounceId);
        this._debounceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DEBOUNCE_MS, () => {
            this._debounceId = null;
            this._onChanged(this._level);
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        if (this._debounceId) {
            GLib.Source.remove(this._debounceId);
            this._debounceId = null;
        }
        super.destroy();
    }
});
