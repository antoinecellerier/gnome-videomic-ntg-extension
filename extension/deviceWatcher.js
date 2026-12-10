// SPDX-License-Identifier: GPL-3.0-or-later

import GUdev from 'gi://GUdev';

import {HID_ID} from './protocol.js';

function isMicrophone(device) {
    const hidDevice = device.get_parent_with_subsystem('hid', null);
    return hidDevice !== null && hidDevice.get_property('HID_ID') === HID_ID;
}

// Reports the microphone's hidraw node appearing and disappearing.
export class DeviceWatcher {
    constructor(onAdded, onRemoved) {
        this._onAdded = onAdded;
        this._onRemoved = onRemoved;
        this._path = null;
        this._client = GUdev.Client.new(['hidraw']);
        this._ueventId = this._client.connect('uevent', (_client, action, device) => this._onUevent(action, device));
    }

    start() {
        const device = this._client.query_by_subsystem('hidraw').find(isMicrophone);
        if (device)
            this._add(device);
    }

    _onUevent(action, device) {
        if (action === 'add' && isMicrophone(device)) {
            this._add(device);
        } else if (action === 'remove' && device.get_device_file() === this._path) {
            this._path = null;
            this._onRemoved();
        }
    }

    _add(device) {
        this._path = device.get_device_file();
        this._onAdded(this._path);
    }

    destroy() {
        this._client.disconnect(this._ueventId);
        this._client = null;
    }
}
