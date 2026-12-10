// SPDX-License-Identifier: GPL-3.0-or-later

// Wire format of the VideoMic NTG's vendor HID reports, as documented in docs/protocol.md.
// Only settings reads/writes and the firmware version request can be built here.

export const HID_ID = '0003:000019F7:0000001A';
export const TESTED_FIRMWARE = '2.1.3';
export const MAX_REPORT_SIZE = 64;

const SIMPLE_REQUEST = {id: 2, replyId: 1, size: 10};
const SETTINGS_REQUEST = {id: 8, replyId: 7, size: 28};
const OPCODE_VERSION = 0x56;
const STATUS_ACCEPTED = 0x41;
const READ = 1;
const WRITE = 0;

export const Setting = Object.freeze({
    PAD: 0,
    FILTER: 1,
    BOOST: 2,
    MONITOR: 3,
    MONITOR_LEVEL: 4,
    SAFETY: 6,
});

const MAX_VALUE = new Map([
    [Setting.PAD, 1],
    [Setting.FILTER, 2],
    [Setting.BOOST, 1],
    [Setting.MONITOR, 1],
    [Setting.MONITOR_LEVEL, 100],
    [Setting.SAFETY, 1],
]);

export const FILTER_LABELS = Object.freeze(['Off', '75 Hz', '150 Hz']);

function buildRequest(report, opcode, args) {
    const bytes = new Uint8Array(report.size);
    bytes.set([report.id, opcode, ...args]);
    return {bytes, replyId: report.replyId, opcode};
}

function assertSetting(setting) {
    if (!MAX_VALUE.has(setting))
        throw new RangeError(`Unsupported setting opcode: ${setting}`);
}

export function versionRequest() {
    return buildRequest(SIMPLE_REQUEST, OPCODE_VERSION, []);
}

export function readRequest(setting) {
    assertSetting(setting);
    return buildRequest(SETTINGS_REQUEST, setting, [READ]);
}

export function writeRequest(setting, value) {
    assertSetting(setting);
    if (!Number.isInteger(value) || value < 0 || value > MAX_VALUE.get(setting))
        throw new RangeError(`Value ${value} is out of range for setting ${setting}`);
    return buildRequest(SETTINGS_REQUEST, setting, [WRITE, value]);
}

export function isReplyTo(request, reply) {
    return reply.length >= 3 && reply[0] === request.replyId && reply[1] === request.opcode;
}

// Returns the data bytes that follow the status byte.
export function replyData(reply) {
    if (reply[2] !== STATUS_ACCEPTED)
        throw new Error(`The microphone refused the request (status ${String.fromCharCode(reply[2])})`);
    return reply.subarray(3);
}

export function parseVersion(data) {
    return `${data[1]}.${data[0] >> 4}.${data[0] & 15}`;
}

// Same integer arithmetic as the firmware: 0 is -60 dB, 91 is 0 dB, 100 is +6 dB.
export function levelToDecibels(level) {
    return Math.trunc(level * 66 / 100) - 60;
}
