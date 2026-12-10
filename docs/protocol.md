# RØDE VideoMic NTG on Linux: USB controls and HID protocol

Consolidated on 2026-12-10. Device `19f7:001a`, firmware 2.1.3 (`bcdDevice` 2.13), USB full
speed. Host: Linux 7.3.7, `snd-usb-audio` + `hid-generic`.

The test-by-test record this document was distilled from is in `protocol-log.md`.

## Status

- Every command the firmware accepts over HID is known: 5 simple opcodes, 8 settings opcodes,
  4 DSP blocks and their meters.
- The settings (pad, high-pass filter, high-frequency boost, safety channel, monitor switch and
  level) can be read and written, and the mic keeps the four button settings across power
  cycles.
- The DSP effects (compressor, noise gate, aural exciter, big bottom) work, but only while a
  host keeps a 3.5-second "session window" open by polling. The mic does not keep them.
- Open: the gain dial is invisible to the host, and three unexplained mic resets seen on the
  afternoon of 2026-12-10 could not be reproduced.

## How to read the evidence marks

| Mark | Meaning |
|---|---|
| **[H]** | confirmed on the mic |
| **[F]** | read directly in the decompiled firmware (`references/vmntg-firmware/ghidra-out/firmware-all.c`), not checked on the mic |
| **[A]** | from static analysis of RØDE's Windows apps, not checked on the mic |
| **[?]** | inference or unverified |

Where a line carries no mark, the section heading's mark applies.

## USB interfaces [H]

| Interface | Class | Purpose |
|---|---|---|
| 0 | Audio Control (UAC 1.0) | mixer controls |
| 1 | Audio Streaming | capture, endpoint `0x82` IN |
| 2 | Audio Streaming | playback (headphone jack), endpoint `0x02` OUT |
| 3 | HID, vendor usage page `0xFF00` | configuration channel, endpoint `0x81` IN interrupt, 29 bytes |

The HID interface has no OUT endpoint, so a `write()` to hidraw goes out as a `SET_REPORT`
control transfer. The descriptor declares the mic bus powered, 400 mA max.

### Standard audio controls (ALSA card `NTG`) [H]

| Control | Range | Notes |
|---|---|---|
| `Mic Capture Volume` | 0 to +24 dB, 1 dB steps | feature unit 2 |
| `Mic Playback Switch` | on/off | mute only, no level |
| `PCM Playback Volume` | -60 to 0 dB, 1 dB steps | headphone output, feature unit 6 |
| `PCM Playback Switch` | on/off | |

- Capture: 48 kHz, 2 channels, S24_3LE (altset 1) or S16_LE (altset 2).
- Playback: 48 kHz, 2 channels, S24_3LE.
- The ALSA controls and the HID settings do not affect each other.

### Access [H]

The hidraw node is `root:root 0600` by default. This udev rule gives the logged-in user access:

```
# /etc/udev/rules.d/70-rode-ntg.rules
KERNEL=="hidraw*", ATTRS{idVendor}=="19f7", ATTRS{idProduct}=="001a", TAG+="uaccess"
```

The node number changes across replugs. Find it by matching `HID_ID=0003:000019F7:0000001A` in
`/sys/class/hidraw/hidraw*/device/uevent`.

## HID protocol overview

Report descriptor (78 bytes, one application collection on usage page `0xFF00`) [H]:

```
06 00 ff 09 01 a1 01 75 08 15 00 25 ff 09 02 85
01 95 09 81 02 09 03 85 02 95 09 91 02 09 04 85
03 95 1c 81 02 09 05 85 04 95 1c 91 02 09 06 85
05 95 0e 81 02 09 07 85 06 95 0e 91 02 09 08 85
07 95 1b 81 02 09 09 85 08 95 1b 91 02 c0
```

| Host → mic | Mic → host | Payload | Use |
|---|---|---|---|
| report 2 | report 1 | 9 bytes | simple commands [H] |
| report 4 | report 3 | 28 bytes | DSP blocks [H] |
| report 6 | report 5 | 14 bytes | DSP meters [H] |
| report 8 | report 7 | 27 bytes | settings [H] |

Common framing [H]: the host sends `[report id] [opcode or block] [arguments…]`, zero padded to
the payload size. The mic answers `[reply id] [same opcode or block] [status] [data…]`.

| Status | Meaning |
|---|---|
| `A` (0x41) | accepted |
| `N` (0x4E) | unknown command |
| `E` (0x45) | value out of range; nothing changed |

- Replies arrive in 10 to 16 ms.
- The mic never sends a report on its own: none while idle, none for button presses (short or
  long), none for the gain dial [H]. A host has to poll to notice a change made on the mic.
- The firmware's report handler (`FUN_08003ec8`) handles reports 2, 4, 6 and 8 only [F].

## Simple commands (report 2 → report 1)

`02 [opcode] [args]` → `01 [opcode] [status] [data]`

| Opcode | Arguments | Effect | Evidence |
|---|---|---|---|
| `V` (0x56) | none | firmware version: reply `01 56 41 13 02` = `b4 . (b3>>4) . (b3&15)` = 2.1.3 | [H] |
| `X` (0x58) | register | reads one register of the audio chip, value in the first data byte | [H] |
| `W` (0x57) | register, value | writes one register of the audio chip | [F], not sent |
| `T` (0x54) | mode 1 to 4 | sets a test-mode flag, reconfigures the audio path, forces the LEDs to a fixed pattern; nothing found that clears the flag. Looks like a factory test mode. | [F], not sent |
| `R` (0x52) | none | saves the settings word to flash and jumps to the bootloader | [F], not sent |

`I`, `E` and `P` (known from the RODECaster Pro) are not in this firmware; `I` is NAKed [H].
They belong to the bootloader, which enumerates as product ID `0x001b` [A].

**Do not send `R`, `T` or `W` casually.** `R` leaves the mic in its bootloader; `T` and `W` can
leave it in a state the buttons do not undo until a power cycle.

Registers read with `X` (each read twice, same value, settings unchanged) [H]:

| Register | Value | Note |
|---|---|---|
| `0x0b` | `0xbb` | the firmware writes one 4-bit gain value to both nibbles [F]. Does not follow the gain dial or ALSA `Mic Capture Volume` [H]. |
| `0x44` | `0x01` | |
| `0x8d` | `0x40` | |
| `0x8e`, `0x8f` | `0x00`, `0x00` | |
| `0x91` | `0x52` | |
| `0x95` | `0x19` | |
| `0xd1`, `0xd3` | `0x3b`, `0x3b` | written as a pair by the firmware |

What these registers mean has not been worked out.

## Settings (report 8 → report 7)

```
read    08 [opcode] 01           →  07 [opcode] 'A' [value]
write   08 [opcode] 00 [value]   →  07 [opcode] 'A'
```

| Opcode | Setting | Values | Kept across power cycle | Evidence |
|---|---|---|---|---|
| 0 | -20 dB pad | 0 / 1 | yes [?] | [H] read, write, LED |
| 1 | high-pass filter | 0 = off, 1 = 75 Hz, 2 = 150 Hz | yes [H] | [H] read, write, LEDs |
| 2 | high-frequency boost | 0 / 1 | yes [?] | [H] read, write, LED |
| 3 | direct monitor switch (mic to the 3.5 mm jack, inside the mic) | 0 / 1 | no: on at every start [H] | [H] by ear |
| 4 | direct monitor level | 0 to 100; above 100 answers `E` | no: 91 at every start [H] | [H] by ear |
| 5 | power-LED blink flag | 0 / 1 | no [H] | [H], see below |
| 6 | safety channel | 0 / 1 | yes [?] | [H] read, write, LED |
| 7 | open the DSP session window | write only, value must be 0 | n/a | [H], see "DSP session window" |

Notes:

- **Monitor level.** The firmware converts it as `dB = level × 66 / 100 − 60` (integer
  arithmetic) [F]: 0 is -60 dB, 91 is 0 dB, 100 is +6 dB. By ear, 45 is clearly quieter than
  91 [H]. The monitoring happens inside the mic and is independent of the ALSA mixer [H].
- **Opcode 5.** A stored flag with no effect on its own. While a DSP session window is open it
  makes the power LED blink about 3.4 times a second; the window's expiry clears it [H].
  Probably the app's "talking to this mic" indication [?]. Which code pushes the blink to the
  LED hardware during the window was not found.
- **Opcode 7.** Reads are ignored; a write with any value other than 0 answers `N` [F].
- **Safety channel.** With it on, the right channel of the USB capture is 10.0 dB below the
  left [H].
- **Pad and safety channel share one internal mode value** [F]. Pressing the second button
  moved pad 1 → 0 and safety 0 → 1 together, while writing safety = 1 over HID left the pad
  at 1 [H]. The full mapping of that mode value has not been worked out.
- **Buttons** [H]: the top button cycles the filter 75 Hz → 150 Hz → off on a short press and
  toggles the boost on a long press. The second button changes pad and safety channel.
- **The gain dial** changes the audio level but shows up nowhere: not in opcodes 0 to 7, the
  ALSA controls, unsolicited reports or register `0x0b` [H]. Probably analogue, ahead of the
  converter [?].
- What RØDE Connect does [A]: on connect it reads opcodes 3, 0, 1, 6, 2, then 3 and 4; it
  writes 4 before 3 when enabling the monitor; it waits up to 2000 ms for a reply; it sends
  opcode 7 at the start of each refresh and resets opcode 5 to false afterwards.

## DSP session window

The four DSP blocks only process audio while a session window is open. This is the single most
important fact for anyone wanting the effects.

Mechanism [F], from `FUN_08007428`, `FUN_08007950`, `FUN_08005198` and the audio path
`FUN_08005214`:

- Each block has two enable bytes: the live one inside the block data (what report 4 reads and
  writes) and a parked copy.
- The window opens on opcode 7, on any report 4 access and on any report 6 access. Opening it
  swaps parked and live enables. Every further such access restarts a 501-tick count.
- While it is open, the audio path runs gate → compressor → exciter / big bottom on the left
  channel and copies the result to both channels.
- When the count expires, the live enables are parked and zeroed, opcode 5 is cleared, the
  monitor is forced on at level 91, and filter, boost and pad / safety mode are re-applied from
  the settings word. Block parameters are left as written.

Confirmed on the mic [H]:

- The window lasts about 3.1 to 3.5 s after the last access. Measured: 3.46 s from an opcode 7
  write, 3.0 to 3.3 s after the last meter poll (poll granularity in both).
- Polling report 6 keeps it open: the monitor level held at 70 through 8 s and 20 s of polling
  and jumped to 91 only after the polling stopped.
- During the window the gate and the compressor act on the audio (meter readings below), and
  left and right carry the same level even with the safety channel on.
- A block left enabled still reads as enabled minutes later, because the read itself reopens
  the window and swaps the parked enable back.

Consequences for a host:

- An effect lasts only while the host keeps polling (report 6 a few times a second is enough,
  and returns meter values). There is nothing to "save": without a host, nothing is processed.
- **Every window expiry resets the monitor to on at level 91 (0 dB).** A host that wants
  another level or the monitor off must write it again after the window has closed, and should
  expect it to be loud in between.
- The safety channel is not available while a window is open.
- A setting written while the window is open is not copied into the settings word until a later
  settings write made with the window closed [F]. Tested once: the monitor switch written off
  during a window came back on at expiry, as it always does [H].

## DSP blocks (report 4 → report 3)

```
read    04 [block] 01            →  03 [block] 'A' [data, up to 26 bytes]
write   04 [block] 00 [data]     →  03 [block] 'A'
```

A write whose first data byte (the enable) is 0 only disables the block; the parameters in it
are ignored [F]. Parameters are stored by a write with a non-zero enable byte.

| Block | Effect | Data layout |
|---|---|---|
| 0 | compressor | enable, six little-endian 32-bit values in 16.16 fixed point, one knee byte |
| 1 | noise gate | enable, six little-endian 32-bit values in 16.16 fixed point |
| 2 | aural exciter | enable, amount, frequency, one unused byte |
| 3 | big bottom | enable, amount, frequency, one unused byte |

Power-on contents [H] (all disabled):

```
block 0   00 | 00 00 e7 ff | 00 c0 00 00 | f3 3c 00 00 | 00 80 00 00 | 2f 00 00 00 | 00 00 05 00 | 00
block 1   00 | 63 02 00 00 | 8e 04 00 00 | 09 00 00 00 | 09 00 00 00 | dc 6b 00 00 | 33 33 00 00
block 2   00 | 98 | 98 | 1f
block 3   00 | a0 | 3c | 1f
```

### Compressor (block 0)

| Field | Meaning | Default | Evidence |
|---|---|---|---|
| 1 | threshold, dB. The level is computed as 20·log10 of the sample magnitude and the threshold subtracted from it. | -25 dB | [A], [F] |
| 2 | slope: `gain reduction (dB) = dB over threshold × f2`, so `f2 = 1 − 1/ratio` | 0.75 = 4:1 | [A], [F] |
| 3 | attack: per-sample one-pole coefficient, `envelope = f3 × target + (1 − f3) × envelope` while the target is above the envelope. The app shows it as `8 / (f3 × 48000)` seconds. | 0.2381; app: 0.7 ms | [F] for the role; the seconds scale is the app's convention [A] |
| 4 | release smoothing: `envelope = (1 − f4) × envelope + f4 × held state` | 0.5 | [F]; not exposed by the app |
| 5 | release: the held state falls by f5 dB per sample. The app shows the time to fall 7 dB, `7 / (f5 × 48000)`. | 0.000717 dB/sample = 34 dB/s; app: 0.2 s | [F], [A] |
| 6 | make-up gain, dB: `gain = 10^((f6 − envelope) / 20)` | 5 dB | [A], [F]; [H]: meter gain reads 1.778 = +5.0 dB |
| knee byte | 0 = knee width 1 dB (effectively hard), 1 = 10 dB soft knee | 0 | [F] |

### Noise gate (block 1)

| Field | Meaning | Default | Evidence |
|---|---|---|---|
| 1 | threshold, linear | 0.00932 = -40.6 dB | [A], [F] |
| 2 | attack coefficient (one-pole; app: `c = cos w − 1 + sqrt(cos² w − 4 cos w + 3)`, `w = 5 / (t × 48000)`) | 0.0178 ≈ 5.9 ms | [A], [F] |
| 3 | hold: per-sample decrement of a counter started at 1.0 when the signal exceeds the threshold, `1 / (t × 48000)` | raw 9 ≈ 0.15 s | [F]; no label in the app |
| 4 | release: per-sample decrement of the gate gain once the hold has run out, same formula | raw 9 ≈ 0.15 s | [F] |
| 5 | range: gain floor when closed, linear. Output = input × (range + (1 − range) × gate gain) | 0.4213 = -7.5 dB | [F]; [H]: closed-gate meter ratio is 0.4213 |
| 6 | hysteresis: while the gate is open the threshold is lowered to `threshold × field 6`; app formula `10^((−1 − 7x) / 20)` | 0.2 = -14 dB | [F], [A] |

RØDE Connect's label strings for the gate are `THRESHOLD`, `ATTACK`, `RELEASE`, `RANGE`,
`HYSTERESYS` (sic); for the compressor `THRESHOLD`, `RATIO`, `ATTACK`, `RELEASE` [A].

### Aural exciter and big bottom (blocks 2 and 3)

| Byte | Exciter | Big bottom | Evidence |
|---|---|---|---|
| amount | app scale 0 to 255 = 0 to 100 %, default 152 (60 %) | default 160 (63 %) | [A] scale, [F] byte order |
| frequency | app scale 0 to 255 = 600 to 5000 Hz, default 152 (3223 Hz) | app scale 0 to 255 = 60 to 312 Hz, default 60 (119 Hz) | [A] scale, [F] byte order |
| last byte | `0x1f`, not read by the firmware | `0x1f`, not read by the firmware | [F] |

What the firmware does with these bytes [F]:

- **Amount (both effects)** indexes one 256-entry gain table (`0x0800d898`). The table is far
  from linear: bytes 0 and 1 give zero, 128 gives 12 % of the maximum gain, the exciter default
  152 gives 16 %, the big bottom default 160 gives 17 %, 255 gives the maximum. So the app's
  "percent" is a control position, not a proportion of the effect.
- **Exciter frequency** indexes two 256-entry filter-coefficient tables (`0x0800cf58`,
  `0x0800d358`). The first rises from 0.086 at byte 0 to 0.73 at byte 254 (byte 255 is lower,
  0.66). Read as a one-pole coefficient this is roughly 690 Hz at 0 and 3.3 kHz at the default
  152, close to the app's figures at those points, but the curve is not the app's straight
  line and the top end comes out well above 5 kHz. The exact Hz mapping depends on the filter
  structure, which I have not worked through [?].
- **Big bottom frequency** is computed, not looked up: the coefficient is proportional to
  `60 + byte`, with the lowest bit of the byte ignored. That agrees with the app's 60 Hz at 0
  and about 1 Hz per step. It saturates: every byte from 194 up gives the same coefficient
  (about 254 Hz on the app's scale), so the top of the app's range (to 312 Hz) does nothing
  more.

Neither has been enabled on the mic.

## DSP meters (report 6 → report 5)

```
06 [block]   →   05 [block] 'A' [three little-endian 32-bit values]
```

The values are peak holds, cleared by the read. Reading also opens or extends the session
window. Blocks 2 and 3 share one meter [F].

| Block | Value 1 | Value 2 | Value 3 | Evidence |
|---|---|---|---|---|
| 0 compressor | input peak | output peak | gain (16.16; `0x1c739` = +5.0 dB) | [H] |
| 1 noise gate | input peak | output peak | gate gain (16.16; 0 = closed, about `0x10000` = open) | [H] |
| 2 / 3 | not read on the mic | | | [F] |

Samples [H]: gate, quiet room `0x47a6bc`, `0x1e3044`, `0`; gate, speech `0x0757d26c`,
`0x07575b72`, `0xffe4`; compressor, quiet room `0x64c8ec`, `0xb3378c`, `0x1c739`.

## What the mic keeps

The firmware packs the settings into one 32-bit word (`FUN_08007334`) [F]:

| Bits | Content | Restored at power-on |
|---|---|---|
| 0–2 | high-pass filter | yes |
| 3–4 | high-frequency boost | yes |
| 5–7 | pad / safety-channel mode | yes |
| 8–10 | an unidentified setting (`FUN_080035c0` / `FUN_08003530`) | yes |
| 11 | monitor switch | no: forced on |
| 12–18 | monitor level | no: forced to 91 |

- The word is updated in RAM after each settings write (except while a session window is
  open) [F].
- It is written to flash in two places only: the `R` command, and a power-state routine
  (`FUN_080097fc`) that saves and then deliberately restarts the mic through the watchdog [F].
  What triggers that routine has not been identified [?]. Each save goes to the next free slot
  of two 1 KB flash pages, stored inverted [F].
- At power-on the last stored word is validated and applied; the monitor is then set on at
  level 91 regardless [F].

On the mic [H]:

- The filter written to 150 Hz over HID survived an unplug and replug. Pad, boost and safety
  channel are expected to behave the same [?].
- A setting changed since the last save is lost when the mic resets unexpectedly: after each of
  the afternoon's resets the filter came back at the previously saved value.
- Monitor level, monitor switch, opcode 5 and the DSP enables do not survive a power cycle.
  DSP parameters come back at their defaults.
- There is no flash storage for DSP blocks [F]. RODE Central's exported `saveToMicrophone` does
  not apply to them.

## Audio observations [H]

- In a quiet room (pad on, dial near 12) about 97 % of the USB capture samples are exactly
  zero, with short bursts near -47 dBFS; with sound present the stream is normal (RMS
  -19 dBFS, peak -3 dBFS in one 5-second test). The monitor jack does carry the room noise.
  Whether the zeros come from a gate in the USB path or from quantisation is not known [?].
- With the safety channel off, left and right are identical.
- The gate's and compressor's effect has been seen in the meters, not yet isolated in recorded
  audio or by ear.

## Unexplained resets

On the afternoon of 2026-12-10 the mic dropped off USB and re-enumerated one second later three
times (kernel log: 18:26:11, 18:29:11, 18:41:57), each about 10 to 11 s after a DSP block
write: twice after enabling the compressor with its stored parameters, once after writing the
gate enabled with threshold -30 dB and range -20 dB. Four other DSP writes that afternoon did
not reset it.

That evening, eight attempts did not reproduce it:

| Attempt | Result |
|---|---|
| compressor enabled, window held open 20 s by meter polls | no reset |
| compressor enabled, nothing sent afterwards | no reset |
| the same with USB capture and playback streaming | no reset |
| block read, monitor off and enable written inside one open window | no reset |
| exact replay of the 18:29 command with the afternoon's own scripts | no reset |
| the same with an unsaved filter change, as at all three afternoon resets | no reset |
| monitor at level 91 with in-ear monitors held close to the mic (very loud feedback), no DSP | no reset |
| the compressor sequence with the same feedback | no reset |

What the firmware says [F]:

- Every CPU fault handler requests an immediate system reset, so a fault does not look like a
  hang.
- An independent watchdog (prescaler /64, reload `0xffe`: about 6.5 s on a 40 kHz clock [?]) is
  fed by a task in the main loop. A reset 10 to 11 s after the write fits "the main loop stops
  at about the window expiry, the watchdog fires 6.5 s later", but that is a fit, not a finding.
- The firmware can also restart itself on purpose (see "What the mic keeps").

The cause is unknown and the resets are not currently reproducible. The earlier conclusion that
enabling the compressor resets the mic is withdrawn. A reset costs a one-second
re-enumeration and any settings not yet saved.

## Firmware notes [F]

- Image: `references/vmntg-firmware/firmware.bin`, 51200 bytes, loaded at `0x08003000`
  (a bootloader sits below it). ARM Cortex-M, Thumb-2.
- Decompilation: `references/vmntg-firmware/ghidra-out/firmware-all.c` (Ghidra 12.1.3, 390
  functions). The interrupt handlers are not all decompiled; `arm-none-eabi-objdump` on the
  binary fills the gaps.

| Function | Role |
|---|---|
| `FUN_08003ec8` | HID report handler (all four report pairs) |
| `FUN_08007428` | opens / extends the session window |
| `FUN_08007950` | timer interrupt: opcode 5 blink, window count and expiry |
| `FUN_08005198` | swaps or parks the DSP enables |
| `FUN_08005214` | audio path; DSP chain when the window flag (`0x20000012`) is set |
| `FUN_08005b70`, `FUN_080051f0` | noise gate and compressor sample loops |
| `FUN_0800adf4`, `FUN_0800ae44` | exciter and big bottom parameter update |
| `FUN_08007334` | packs the settings word |
| `FUN_080072fc`, `FUN_08007218` | saves the word to flash; loads it at power-on |
| `FUN_08007f48` | power-on: applies the saved word, sets monitor on at 91 |
| `FUN_08006190` | monitor level setter (clamp to 100, dB conversion) |
| `FUN_08006584`, `FUN_080064fc` | audio-chip register write and read (`W`, `X`) |
| `FUN_08009b00` | recomputes the status-LED bits and pushes the LED word to the hardware |
| `FUN_08009abc` | peak LED: sets bit `0x20` of the LED word while the clip flag (`0x20000000`) is set, clears both once 500 ticks have passed since the last clipped sample |
| `FUN_080097fc` | power-state machine, including the save-and-restart path |
| `FUN_080083fc` | system reset, reached from every fault handler |

Interrupt priorities: SysTick `0xa0` (1 ms tick, also counts down the blocking delay
`FUN_08007528`); the window timer, IRQ 21, `0xf0`. The window expiry calls that delay from
inside its interrupt, which works because SysTick can preempt it.

## Practical rules for a host tool

1. Poll the settings; the mic announces nothing.
2. Settings writes are safe and immediate. Write the monitor level and switch on every start:
   the mic always powers up with the monitor on at 91.
3. Touching report 4, report 6 or opcode 7 opens a session window, and its expiry puts the
   monitor back on at 91 about 3.5 s after the last access. Rewrite the monitor settings after
   that, not before.
4. For DSP effects: write the block with enable = 1, then poll report 6 several times a second
   for as long as the effect is wanted. Disable with a write whose enable byte is 0.
5. Never send `R`, `T` or `W` as part of normal operation.

## Sources

| Source | Used for |
|---|---|
| The mic itself, firmware 2.1.3 | everything marked [H] |
| Mic firmware image, decompiled (`references/vmntg-firmware/`) | everything marked [F] |
| RØDE Connect 1.3.49 for Windows, class `VmNTG` (`references/rode-connect/`) | settings opcodes, labels |
| RODE Central 2.2.0 for Windows, `rode_bridge.dll`, class `AphexFx` (`references/rode-central/`) | transport, report IDs, DSP block formulas. It uses report 2 for this mic from firmware 2.0.2 and the DSP blocks from 2.0.4. |
| `update.rode.com/rode-devices-manifest.json` | download locations, current firmware version |

Test scripts in `tools/`: `blink-test.py` (opcode 5 with opcode 7), `button-test.py`
(passive listen), `dial-test.py` (register `0x0b` poll), `feedback-test.py` (feedback and
compressor reset test).

### Prior work

No public documentation of this mic's protocol was found. Related RØDE reverse-engineering:

| Project | Device | Relevance |
|---|---|---|
| [rodecaster-linux](https://github.com/ClosedNetwork/rodecaster-linux) (`PROTOCOL.md`) | RODECaster Pro gen 1 | same report 2 → 1 simple command channel; source of `V`, `I`, `R`, `E`, `P` |
| [rode-raconteur](https://github.com/lgnap/rode-raconteur) | Wireless PRO | RODE Central under Wine with HID tracing; same reply shape with IDs flipped |
| [krode](https://github.com/LinuxRenaissance/krode) | Interview PRO | same command shape (report 1, 17 bytes) |
| [rodecaster-control](https://github.com/Jordan-Milner/rodecaster-control) | RODECaster Pro II | same shape, 63-byte reports |
| [rcp2-cli](https://github.com/x1h0/rcp2-cli) | RODECaster Pro II / Duo | different, larger framing; not applicable |

### Peak (clipping) indicator [F]

The audio path (`FUN_08005214`) checks every 16-bit sample of each 64-sample block and, when one
is at full scale (`0x7fff` or `0x8000`), sets a flag at `0x20000000` and stores the tick count.
`FUN_08009abc` turns that into bit `0x20` of the LED word and holds it for 500 ticks after the
last clipped sample (tick length not measured [?]).

The host cannot read this. The flag and the LED word live in the microcontroller's memory; the
flag's getter has one caller (`FUN_08009abc`), no function reached from the HID report handler
reads the LED word's bit `0x20`, and `X` reads the audio chip's registers, which the firmware
never polls for an overload status (it reads only `0x44`, `0x8d` and `0x95`). Whether the samples
checked are the same ones sent over USB has not been established [?].

## Open questions

1. What caused the three resets (see "Unexplained resets").
2. Whether the gain dial can be read at all; the other audio-chip registers are unexplored.
3. Hearing or measuring a DSP effect in the audio itself, and trying the exciter and big
   bottom, which have never been enabled.
4. The pad / safety-channel mode mapping, and whether pad, boost and safety channel written
   over HID survive a power cycle like the filter does.
5. What triggers the firmware's save-and-restart routine, i.e. exactly when settings reach
   flash.
6. The unidentified setting in bits 8 to 10 of the settings word.
7. Which code pushes the opcode 5 blink to the LED during a session window.
8. A disconnect at 18:06:29 with the mic back 2 s later is in the kernel log but not accounted
   for (a replug or a fourth reset).
