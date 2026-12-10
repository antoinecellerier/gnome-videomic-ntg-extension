// SPDX-License-Identifier: GPL-3.0-or-later
// Run with: gjs -m tests/protocol.test.js

import System from 'system';

import * as Protocol from '../extension/protocol.js';

let failures = 0;

function check(name, actual, expected) {
    const same = JSON.stringify(actual) === JSON.stringify(expected);
    if (!same) {
        failures++;
        print(`FAIL ${name}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
    }
}

function throws(name, fn) {
    try {
        fn();
    } catch {
        return;
    }
    failures++;
    print(`FAIL ${name}: did not throw`);
}

function padded(bytes, size) {
    return [...bytes, ...new Array(size - bytes.length).fill(0)];
}

const {Setting} = Protocol;

const version = Protocol.versionRequest();
check('version request bytes', [...version.bytes], padded([0x02, 0x56], 10));
check('version reply id', version.replyId, 1);

const readFilter = Protocol.readRequest(Setting.FILTER);
check('read request bytes', [...readFilter.bytes], padded([0x08, 0x01, 0x01], 28));
check('read reply id', readFilter.replyId, 7);

const writeLevel = Protocol.writeRequest(Setting.MONITOR_LEVEL, 70);
check('write request bytes', [...writeLevel.bytes], padded([0x08, 0x04, 0x00, 70], 28));

throws('opcode 5 cannot be built', () => Protocol.writeRequest(5, 1));
throws('opcode 7 cannot be built', () => Protocol.writeRequest(7, 0));
throws('opcode 7 cannot be read', () => Protocol.readRequest(7));
throws('level above 100', () => Protocol.writeRequest(Setting.MONITOR_LEVEL, 101));
throws('filter above 2', () => Protocol.writeRequest(Setting.FILTER, 3));
throws('negative value', () => Protocol.writeRequest(Setting.PAD, -1));
throws('fractional value', () => Protocol.writeRequest(Setting.MONITOR_LEVEL, 70.5));

const versionReply = Uint8Array.from([0x01, 0x56, 0x41, 0x13, 0x02, 0, 0, 0, 0, 0]);
check('version reply matches', Protocol.isReplyTo(version, versionReply), true);
check('version reply does not match a settings read', Protocol.isReplyTo(readFilter, versionReply), false);
check('version parsed', Protocol.parseVersion(Protocol.replyData(versionReply)), '2.1.3');

const levelReply = Uint8Array.from(padded([0x07, 0x04, 0x41, 91], 28));
check('other opcode does not match', Protocol.isReplyTo(readFilter, levelReply), false);
check('value read', Protocol.replyData(levelReply)[0], 91);

throws('status E is an error', () => Protocol.replyData(Uint8Array.from([0x07, 0x04, 0x45, 0])));
throws('status N is an error', () => Protocol.replyData(Uint8Array.from([0x07, 0x07, 0x4e, 0])));

check('0 is -60 dB', Protocol.levelToDecibels(0), -60);
check('70 is -14 dB', Protocol.levelToDecibels(70), -14);
check('91 is 0 dB', Protocol.levelToDecibels(91), 0);
check('100 is +6 dB', Protocol.levelToDecibels(100), 6);

print(failures === 0 ? 'protocol tests passed' : `${failures} protocol test(s) failed`);
System.exit(failures === 0 ? 0 : 1);
