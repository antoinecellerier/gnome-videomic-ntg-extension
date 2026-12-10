// SPDX-License-Identifier: GPL-3.0-or-later

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {LevelItem} from './levelItem.js';
import {FILTER_LABELS, Setting, TESTED_FIRMWARE} from './protocol.js';

const REFRESH_SECONDS = 2;
const MICROPHONE_ICON = 'audio-input-microphone-symbolic';
const WARNING_ICON = 'dialog-warning-symbolic';
const MICROPHONE_NAME = 'RØDE VideoMic NTG';
const UDEV_RULE = 'KERNEL=="hidraw*", ATTRS{idVendor}=="19f7", ATTRS{idProduct}=="001a", TAG+="uaccess"';
const UDEV_FIX_COMMAND = `echo '${UDEV_RULE}' | sudo tee /etc/udev/rules.d/70-rode-ntg.rules && ` +
    'sudo udevadm control --reload && sudo udevadm trigger --subsystem-match=hidraw';

function textItem(text, styleClass) {
    const item = new PopupMenu.PopupMenuItem(text, {reactive: false, can_focus: false});
    item.label.add_style_class_name(styleClass);
    return item;
}

export const Indicator = GObject.registerClass(
class Indicator extends PanelMenu.Button {
    constructor() {
        super(0.5, 'VideoMic NTG Controls');
        this._icon = new St.Icon({icon_name: MICROPHONE_ICON, style_class: 'system-status-icon'});
        this.add_child(this._icon);
        this.visible = false;

        this._mic = null;
        this._state = new Map();
        this._pendingWrites = 0;
        this._refreshId = null;
        this.menu.connect('open-state-changed', (_menu, isOpen) => this._onOpenStateChanged(isOpen));
    }

    hide() {
        this._clear();
        this.visible = false;
    }

    showError(error, onRetry) {
        this._clear();
        this._icon.icon_name = WARNING_ICON;

        const permissionDenied = error instanceof GLib.Error && error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.PERMISSION_DENIED);
        this.menu.addMenuItem(textItem(MICROPHONE_NAME, 'ntg-title'));
        if (permissionDenied) {
            this.menu.addMenuItem(textItem('No permission to talk to the microphone.\nA udev rule is needed; see the README.', 'ntg-detail'));
            this.menu.addAction('Copy the command that installs the rule', () => {
                St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, UDEV_FIX_COMMAND);
            });
        } else {
            this.menu.addMenuItem(textItem(error.message, 'ntg-detail'));
        }
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction('Retry', onRetry);
        this.visible = true;
    }

    showControl(mic, firmwareVersion) {
        this._clear();
        this._icon.icon_name = MICROPHONE_ICON;
        this._mic = mic;

        this.menu.addMenuItem(textItem(MICROPHONE_NAME, 'ntg-title'));
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._switchItems = new Map();
        this._addFilterMenu();
        this._addSwitch(Setting.BOOST, 'High-frequency boost');
        this._addSwitch(Setting.PAD, '-20 dB pad');
        this._addSwitch(Setting.SAFETY, 'Safety channel');
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._addSwitch(Setting.MONITOR, 'Direct monitor');
        this._levelItem = new LevelItem(level => this._change(Setting.MONITOR_LEVEL, level));
        this.menu.addMenuItem(this._levelItem);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const untested = firmwareVersion === TESTED_FIRMWARE ? '' : ` (untested; made for ${TESTED_FIRMWARE})`;
        this._statusText = `Firmware ${firmwareVersion}${untested}`;
        this._statusItem = textItem(this._statusText, 'ntg-detail');
        this.menu.addMenuItem(this._statusItem);

        this.visible = true;
        this._refresh();
    }

    _addSwitch(setting, label) {
        const item = new PopupMenu.PopupSwitchMenuItem(label, false);
        item.connect('toggled', (_item, active) => this._change(setting, active ? 1 : 0));
        this._switchItems.set(setting, item);
        this.menu.addMenuItem(item);
    }

    _addFilterMenu() {
        this._filterMenu = new PopupMenu.PopupSubMenuMenuItem('High-pass filter');
        this._filterItems = FILTER_LABELS.map((label, value) => {
            const item = new PopupMenu.PopupMenuItem(label);
            item.connect('activate', () => this._change(Setting.FILTER, value));
            this._filterMenu.menu.addMenuItem(item);
            return item;
        });
        this.menu.addMenuItem(this._filterMenu);
    }

    _clear() {
        this._stopRefreshing();
        this.menu.removeAll();
        this._mic = null;
        this._state = new Map();
        this._pendingWrites = 0;
        this._refreshing = false;
        this._switchItems = null;
        this._filterMenu = null;
        this._filterItems = null;
        this._levelItem = null;
        this._statusItem = null;
    }

    _onOpenStateChanged(isOpen) {
        this._stopRefreshing();
        if (!isOpen || !this._mic)
            return;

        this._refresh();
        this._refreshId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, REFRESH_SECONDS, () => {
            this._refresh();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopRefreshing() {
        if (this._refreshId) {
            GLib.Source.remove(this._refreshId);
            this._refreshId = null;
        }
    }

    // The microphone's own buttons change settings without telling the host, so the menu re-reads them.
    async _refresh() {
        const mic = this._mic;
        if (this._refreshing || this._pendingWrites > 0 || this._levelItem.busy)
            return;

        this._refreshing = true;
        try {
            const state = await mic.readState();
            if (this._mic === mic && this._pendingWrites === 0 && !this._levelItem.busy)
                this._showState(state);
        } catch (error) {
            if (this._mic === mic)
                this._statusItem.label.text = error.message;
        }
        if (this._mic === mic)
            this._refreshing = false;
    }

    _showState(state) {
        this._state = state;
        for (const [setting, item] of this._switchItems)
            item.setToggleState(state.get(setting) === 1);

        const filter = state.get(Setting.FILTER);
        this._filterMenu.label.text = `High-pass filter: ${FILTER_LABELS[filter]}`;
        this._filterItems.forEach((item, value) => {
            item.setOrnament(value === filter ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
        });

        this._levelItem.setLevel(state.get(Setting.MONITOR_LEVEL));
        this._statusItem.label.text = this._statusText;
    }

    // Widgets updated by _showState() report the value already in _state and are ignored here.
    async _change(setting, value) {
        if (this._state.get(setting) === value)
            return;

        const mic = this._mic;
        this._state.set(setting, value);
        this._pendingWrites++;
        let failure = null;
        try {
            await mic.write(setting, value);
        } catch (error) {
            failure = error;
        }
        if (this._mic !== mic)
            return;

        this._pendingWrites--;
        await this._refresh();
        if (failure && this._mic === mic)
            this._statusItem.label.text = failure.message;
    }

    destroy() {
        this._stopRefreshing();
        super.destroy();
    }
});
