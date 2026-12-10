// SPDX-License-Identifier: GPL-3.0-or-later

import GLib from 'gi://GLib';

import {HidTransport} from './hidTransport.js';
import * as Protocol from './protocol.js';

const {Setting} = Protocol;
const STARTUP_RECHECK_MS = 1000;
const CONNECT_ATTEMPTS = 3;
const NOTHING_SAVED = -1;

// Reads and writes the settings of one connected microphone.
export class MicController {
    constructor(settings) {
        this._settings = settings;
        this._transport = new HidTransport();
        this._recheckId = null;
    }

    // Returns the firmware version. A microphone that has just been plugged in may not answer the first request.
    async open(path) {
        await this._transport.open(path);
        for (let attempt = 1; ; attempt++) {
            try {
                const reply = await this._transport.request(Protocol.versionRequest());
                return Protocol.parseVersion(Protocol.replyData(reply));
            } catch (error) {
                if (attempt === CONNECT_ATTEMPTS)
                    throw error;
            }
        }
    }

    async _read(setting) {
        const reply = await this._transport.request(Protocol.readRequest(setting));
        return Protocol.replyData(reply)[0];
    }

    async _write(setting, value) {
        const reply = await this._transport.request(Protocol.writeRequest(setting, value));
        Protocol.replyData(reply);
    }

    async readState() {
        const state = new Map();
        for (const setting of Object.values(Setting))
            state.set(setting, await this._read(setting));
        return state;
    }

    async write(setting, value) {
        const isMonitorSetting = setting === Setting.MONITOR || setting === Setting.MONITOR_LEVEL;
        if (isMonitorSetting)
            this._cancelRestoreRecheck();
        await this._write(setting, value);
        if (isMonitorSetting)
            await this._saveMonitor();
    }

    async _saveMonitor() {
        const enabled = await this._read(Setting.MONITOR);
        const level = await this._read(Setting.MONITOR_LEVEL);
        this._settings.set_boolean('monitor-enabled', enabled === 1);
        this._settings.set_int('monitor-level', level);
    }

    // The microphone switches its monitor on at level 91 (0 dB) every time it starts.
    async restoreMonitor() {
        const level = this._settings.get_int('monitor-level');
        if (!this._settings.get_boolean('restore-monitor') || level === NOTHING_SAVED)
            return;

        const enabled = this._settings.get_boolean('monitor-enabled') ? 1 : 0;
        if (await this._read(Setting.MONITOR_LEVEL) !== level)
            await this._write(Setting.MONITOR_LEVEL, level);
        if (await this._read(Setting.MONITOR) !== enabled)
            await this._write(Setting.MONITOR, enabled);
    }

    // Guards against the microphone applying its start-up defaults after our first restore.
    scheduleRestoreRecheck() {
        this._cancelRestoreRecheck();
        this._recheckId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, STARTUP_RECHECK_MS, () => {
            this._recheckId = null;
            this.restoreMonitor().catch(() => {});
            return GLib.SOURCE_REMOVE;
        });
    }

    // A choice made in the menu replaces the saved values the recheck would apply.
    _cancelRestoreRecheck() {
        if (this._recheckId) {
            GLib.Source.remove(this._recheckId);
            this._recheckId = null;
        }
    }

    destroy() {
        this._cancelRestoreRecheck();
        this._transport.close();
        this._settings = null;
    }
}
