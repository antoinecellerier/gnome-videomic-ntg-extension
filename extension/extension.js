// SPDX-License-Identifier: GPL-3.0-or-later

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {DeviceWatcher} from './deviceWatcher.js';
import {Indicator} from './indicator.js';
import {MicController} from './micController.js';

export default class VideoMicNtgExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._mic = null;
        this._indicator = new Indicator();
        Main.panel.addToStatusArea(this.uuid, this._indicator);
        this._watcher = new DeviceWatcher(path => this._connect(path), () => this._onRemoved());
        this._watcher.start();
    }

    disable() {
        this._watcher.destroy();
        this._watcher = null;
        this._destroyMic();
        this._indicator.destroy();
        this._indicator = null;
        this._settings = null;
    }

    _destroyMic() {
        if (this._mic) {
            this._mic.destroy();
            this._mic = null;
        }
    }

    _onRemoved() {
        this._destroyMic();
        this._indicator.hide();
    }

    // A controller that was destroyed while we waited for it is no longer this._mic, and its outcome is dropped.
    async _connect(path) {
        this._destroyMic();
        const mic = new MicController(this._settings);
        this._mic = mic;
        try {
            const firmwareVersion = await mic.open(path);
            await mic.restoreMonitor();
            if (this._mic !== mic)
                return;
            mic.scheduleRestoreRecheck();
            this._indicator.showControl(mic, firmwareVersion);
        } catch (error) {
            if (this._mic === mic)
                this._indicator.showError(error, () => this._connect(path));
        }
    }
}
