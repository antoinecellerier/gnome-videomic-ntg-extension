// SPDX-License-Identifier: GPL-3.0-or-later

import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';

import {MAX_REPORT_SIZE, isReplyTo} from './protocol.js';

Gio._promisify(Gio.File.prototype, 'open_readwrite_async');
Gio._promisify(Gio.InputStream.prototype, 'read_bytes_async');
Gio._promisify(Gio.OutputStream.prototype, 'write_bytes_async');

const REPLY_TIMEOUT_MS = 1000;

// One request/reply exchange at a time with a hidraw node.
export class HidTransport {
    constructor() {
        this._queue = Promise.resolve();
        this._closed = new Gio.Cancellable();
        this._activeCancellable = null;
        this._timeoutId = null;
    }

    async open(path) {
        this._device = await Gio.File.new_for_path(path).open_readwrite_async(GLib.PRIORITY_DEFAULT, this._closed);
        // Reads go through an fd-based stream, which polls and can be cancelled. Writes are blocking USB control
        // transfers, so they use the file stream, which performs them on a worker thread.
        this._input = GioUnix.InputStream.new(this._device.get_input_stream().get_fd(), false);
        this._output = this._device.get_output_stream();
    }

    request(request) {
        const reply = this._queue.then(() => this._exchange(request));
        this._queue = reply.catch(() => {});
        return reply;
    }

    async _exchange(request) {
        this._closed.set_error_if_cancelled();
        const cancellable = new Gio.Cancellable();
        let timedOut = false;
        this._activeCancellable = cancellable;
        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, REPLY_TIMEOUT_MS, () => {
            this._timeoutId = null;
            timedOut = true;
            cancellable.cancel();
            return GLib.SOURCE_REMOVE;
        });

        try {
            while (this._input.is_readable())
                this._input.read_bytes(MAX_REPORT_SIZE, cancellable);
            await this._output.write_bytes_async(new GLib.Bytes(request.bytes), GLib.PRIORITY_DEFAULT, cancellable);
            for (;;) {
                const bytes = await this._input.read_bytes_async(MAX_REPORT_SIZE, GLib.PRIORITY_DEFAULT, cancellable);
                const reply = bytes.toArray();
                if (reply.length === 0)
                    throw new Error('The microphone closed the connection');
                if (isReplyTo(request, reply))
                    return reply;
            }
        } catch (error) {
            if (timedOut)
                throw new Error('The microphone did not answer in time');
            throw error;
        } finally {
            if (this._timeoutId) {
                GLib.Source.remove(this._timeoutId);
                this._timeoutId = null;
            }
            this._activeCancellable = null;
        }
    }

    // Requests still queued fail without touching the device; the node is released once the one in flight has unwound.
    close() {
        this._closed.cancel();
        if (this._activeCancellable)
            this._activeCancellable.cancel();
        const device = this._device;
        this._device = null;
        if (device)
            this._queue.then(() => device.close(null));
    }
}
