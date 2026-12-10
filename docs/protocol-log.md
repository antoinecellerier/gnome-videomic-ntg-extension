# RØDE VideoMic NTG on Linux: USB controls and HID protocol notes

Findings as of 2026-12-10. Device: `19f7:001a`, firmware 2.13 (`bcdDevice`), USB full speed,
bus powered (400 mA max). Host: Linux 7.3.7, `snd-usb-audio` + `hid-generic`.

Status: the standard audio controls are fully known. The vendor HID channel is identified and
its simple command framing is confirmed with one working command (`V`). The settings commands
(high-pass filter, pad, high-frequency boost, direct monitor) are known from RØDE's Windows apps.
Reads are confirmed on the mic for pad, high-pass filter, high-frequency boost and safety channel,
and writes are confirmed for all four. The direct monitor switch and level (opcodes 3, 4) are
confirmed by ear. The four DSP blocks on report 4 (compressor, noise gate,
aural exciter, big bottom) can be read and written. All eight settings opcodes (0–7)
are identified; the firmware has been decompiled and cross-referenced.

## USB interfaces

| Interface | Class | Purpose |
|---|---|---|
| 0 | Audio Control (UAC 1.0) | mixer controls |
| 1 | Audio Streaming | capture, endpoint `0x82` IN |
| 2 | Audio Streaming | playback (headphone jack), endpoint `0x02` OUT |
| 3 | HID, vendor usage page `0xFF00` | configuration channel, endpoint `0x81` IN interrupt, 29 bytes |

The HID interface has no OUT endpoint, so a `write()` to hidraw is delivered as a `SET_REPORT`
control transfer.

## Standard audio controls (ALSA card `NTG`)

| Control | Range | Notes |
|---|---|---|
| `Mic Capture Volume` | 0 to +24 dB, 1 dB steps | feature unit 2 |
| `Mic Playback Switch` | on/off | direct monitoring of the mic to the headphone jack; mute only, no level |
| `PCM Playback Volume` | -60 to 0 dB, 1 dB steps | headphone output, feature unit 6 |
| `PCM Playback Switch` | on/off | |

Stream formats:

- Capture: 48 kHz only, 2 channels, S24_3LE (altset 1) or S16_LE (altset 2).
- Playback: 48 kHz, 2 channels, S24_3LE.

Nothing for filter, pad, boost or safety channel is exposed through USB audio.

## HID report descriptor

78 bytes, one application collection, all on usage page `0xFF00`:

```
06 00 ff 09 01 a1 01 75 08 15 00 25 ff 09 02 85
01 95 09 81 02 09 03 85 02 95 09 91 02 09 04 85
03 95 1c 81 02 09 05 85 04 95 1c 91 02 09 06 85
05 95 0e 81 02 09 07 85 06 95 0e 91 02 09 08 85
07 95 1b 81 02 09 09 85 08 95 1b 91 02 c0
```

Decoded (payload sizes exclude the report ID byte):

| Host → mic (output) | Mic → host (input) | Payload | Use |
|---|---|---|---|
| ID 2 | ID 1 | 9 bytes | simple command channel (confirmed) |
| ID 4 | ID 3 | 28 bytes | DSP block commands (from vendor app) |
| ID 6 | ID 5 | 14 bytes | DSP meter read (confirmed) |
| ID 8 | ID 7 | 27 bytes | settings (from vendor app) |

## Access

The hidraw node is `root:root 0600` by default. This udev rule grants the logged-in user access:

```
# /etc/udev/rules.d/70-rode-ntg.rules
KERNEL=="hidraw*", ATTRS{idVendor}=="19f7", ATTRS{idProduct}=="001a", TAG+="uaccess"
```

The hidraw node number is not stable across replugs. Resolve it from sysfs by matching
`HID_ID=0003:000019F7:0000001A` in `/sys/class/hidraw/hidraw*/device/uevent`.

## Simple command channel (report 2 → report 1)

Framing, confirmed on this mic:

```
host → mic   02 [opcode] 00 00 00 00 00 00 00 00
mic → host   01 [opcode] [status] [data…]
```

Status is `0x41` (`A`, ACK) or `0x4E` (`N`, NAK). Replies arrive within about 14 ms. Unknown
commands are NAKed, not ignored.

| Opcode | Sent | Reply | Meaning |
|---|---|---|---|
| `V` (0x56) | `02 56 00 00 00 00 00 00 00 00` | `01 56 41 13 02 00 00 00 00 00` | ACK, firmware version: `b4 . (b3>>4) . (b3&15)` = 2.1.3 |
| `I` (0x49) | `02 49 00 00 00 00 00 00 00 00` | `01 49 4e 00 00 00 00 00 00 00` | NAK: not supported in this mode |

These are the only two commands sent to the mic so far.

### Complete opcode list from the firmware (2026-12-10)

Read from the report handler `FUN_08003ec8` in firmware 2.1.3. It handles reports 2, 4, 6 and
8 only. Everything not listed is answered with `N`.

| Report | Accepted | Status |
|---|---|---|
| 2 (simple) | `R`, `T`, `V`, `W`, `X` | `V` used; the rest not sent |
| 4 (DSP blocks) | blocks 0 to 3 | all read; block 1 written |
| 6 (meters) | blocks 0 to 3 (2 and 3 share one meter) | block 1 read |
| 8 (settings) | opcodes 0 to 7 | all used |

`I`, `E` and `P` are not in this firmware (the `I` NAK seen on the mic matches); they belong
to the bootloader.

Simple-channel opcodes not sent so far, by static reading:

| Opcode | Arguments | What the code does |
|---|---|---|
| `R` (0x52) | none | writes the settings word to flash, then jumps to the bootloader |
| `T` (0x54) | one byte, clamped to 1 to 4 | sets a test-mode flag (`0x20000745`) and a mode number, reconfigures the audio path, sets gains to 0 dB and volume to 100, replies with one status byte. While the flag is set the LEDs are forced to a fixed pattern. No code clearing the flag was found, so it probably lasts until power-off. Looks like a factory test mode. |
| `W` (0x57) | register, value | writes one register of the audio chip (`FUN_08006584`, the helper the firmware itself uses for registers such as `0x0b`, `0x8e`, `0xd1`) |
| `X` (0x58) | register | reads one register of the same chip and returns the byte (`FUN_080064fc`) |

`W` and `T` can leave the mic in a state the buttons do not undo until a power cycle.

`X` confirmed on the mic (2026-12-10): `02 58 [register]` is answered with
`01 58 41 [value]`. Each register was read twice with the same result, and the settings were
unchanged afterwards (pad on, 75 Hz, monitor on at 70):

| Register | Value | Note |
|---|---|---|
| `0x0b` | `0xbb` | the firmware writes the same 4-bit gain value to both nibbles; 0xb = 11. It does not follow the gain dial: polled ten times a second for 30 s (`dial-test.py`, run by the user, who was turning the dial continuously) it stayed `0xbb`. It also stayed `0xbb` with ALSA `Mic Capture Volume` at 12, 0 and 24. What sets it is not known. |
| `0x44` | `0x01` | |
| `0x8d` | `0x40` | |
| `0x8e`, `0x8f` | `0x00`, `0x00` | |
| `0x91` | `0x52` | |
| `0x95` | `0x19` | |
| `0xd1`, `0xd3` | `0x3b`, `0x3b` | written as a pair by the firmware; meaning not read |

### Opcodes not to send blindly

Documented for the original RODECaster Pro, which uses the same report IDs, sizes and framing
on this channel. Untested here, and assumed dangerous:

| Opcode | Effect on the RODECaster Pro gen 1 |
|---|---|
| `R` (0x52) | reboots into the bootloader |
| `E`, `P` | bootloader erase page / program flash |

## Settings channel (report 8 → report 7), from RØDE's Windows apps

Source: static analysis of RØDE Connect 1.3.49 (`RODE Connect.exe`, class `VmNTG`) and
RODE Central 2.2.0 (`rode_bridge.dll`), both downloaded from `update.rode.com` on 2026-12-10 and
decompiled with Ghidra 12.1.3. **Only `V` and `I` have been sent to the mic; nothing in this
section has been tried on hardware yet.**

RODE Central's desktop build has no settings class for this mic (it only firmware-updates it).
RØDE Connect does, and uses report 8 with a 27-byte payload:

```
read    host → mic   08 [opcode] 01 00 …            (27-byte payload, zero padded)
        mic → host   07 [opcode] 'A' [value] …
write   host → mic   08 [opcode] 00 [value] 00 …
        mic → host   07 [opcode] 'A' …
```

The app waits up to 2000 ms for a reply whose first payload byte equals the opcode.

| Opcode | Type | Meaning | Confidence |
|---|---|---|---|
| 0 | bool (1 = on) | -20 dB input pad | confirmed on the mic, read and write (2026-12-10) |
| 1 | enum byte | high-pass filter: 0 = off, 1 = 75 Hz, 2 = 150 Hz | confirmed on the mic (button presses, 2026-12-10); 1 and 2 checked against the LEDs, 0 read after the next press |
| 2 | bool | high-frequency boost (long press of the top button) | confirmed on the mic, read and write (2026-12-10) |
| 3 | bool | direct monitor enable (mic to the 3.5 mm headphone output, inside the mic) | confirmed on the mic by ear, write (2026-12-10) |
| 4 | byte | direct monitor level (0 to 100; 91 as found; 45 is audibly quieter; whether the steps are linear or in dB is `[UNVERIFIED]`) | confirmed on the mic by ear, write (2026-12-10); the app writes 4 before 3 when enabling |
| 5 | bool | status-LED blink flag, volatile (RAM only, cleared by DSP re-init and power cycle). While it is 1, `FUN_080073d8` toggles bit `0x100` and clears bits 0 and 1 (the three status-LED bits) of the LED shadow word at `0x2000018c` every 21 ticks. On the mic the power LED blinks (about 3.4 times a second) only while a DSP re-init is pending, i.e. for 3.5 s after opcode 7 or a DSP block access; outside that window the flag has no visible effect, because the normal LED update (`FUN_08009b00`) recomputes those bits. See the opcode 7 live test below. The purpose (probably "the app is talking to this mic") is `[UNVERIFIED]`. | firmware `FUN_080073c0` (write), `FUN_080073d8` (tick); stored and volatile confirmed on the mic; held at 1 alone: no blink; with opcode 7: blinks, control without opcode 5 does not (user observation, 2026-12-10) |
| 6 | bool | safety channel | confirmed on the mic, read and write (2026-12-10) |
| 7 | write-only, value must be 0 | opens (or extends) the DSP session window: packs the button settings into the RAM settings word, makes the parked DSP block enables live, and starts a 501-tick (3.46 s) count. At expiry the blocks are parked again, the monitor is set on at level 91, opcode 5 is cleared and the button settings are re-applied from the RAM word. Any other value is NAKed. Any report 4 or report 6 access does the same. See "The DSP blocks only run during a session window". | firmware `FUN_08007428` (handler), `FUN_08007950` (timer) |

On connect the app reads opcodes 3, 0, 1, 6, 2, then 3 and 4.

Opcode 7 live test (2026-12-10): with opcode 5 = 1 and the monitor level at 70, `08 07 00 00`
was ACKed (`07 07 41 00`). Polled four times a second, the settings held until 3.46 s after the
write, when opcode 5 read 0 and the level read 91 in the same poll; pad, filter, boost, monitor
switch and safety channel did not change and the mic stayed connected. This confirms on
hardware what the firmware reading says: opcode 7 starts the same re-init timer as a DSP block
access, and the timer's expiry clears opcode 5 and sets the level to 91.

LED result, from repeated runs triggered by the user with `blink-test.py` (countdown, then
send): with opcode 5 = 1 before opcode 7, the power LED blinks quickly until the re-init ends,
about 9 to 10 blinks counted by eye (too fast to count reliably). With opcode 7 alone the LEDs
do not change. Opcode 5 alone, held at 1 with no re-init pending, does not blink either. So
opcode 5 is a power-LED blink that is only visible while a re-init is pending: the app's
"opcode 7, then refresh" sequence with opcode 5 set shows as a short burst of blinking.

The count fits the firmware: 501 ticks in 3.46 s is 6.9 ms per tick, the blink toggles every
21 ticks (145 ms), giving about 12 on/off cycles per re-init, 3.4 per second.

The static reading in the opcode 5 row was wrong on one point: it concluded the blink could
never reach the LED. It does while the re-init is pending; which code pushes the LED word to
the hardware in that state has not been found.

### Read test on the mic (2026-12-10, firmware 2.1.3)

The read framing is confirmed: all six reads were ACKed, with the value in payload byte 2 and
the rest of the 27-byte payload zero.

| Opcode | Reply | Value |
|---|---|---|
| 0 | `07 00 41 01` | 1 |
| 1 | `07 01 41 01` | 1 |
| 2 | `07 02 41 00` | 0 |
| 3 | `07 03 41 01` | 1 |
| 4 | `07 04 41 5b` | 91 |
| 6 | `07 06 41 00` | 0 |

After one press of the mic's top (filter) button, only opcode 1 changed, from 1 to 2. Opcode 1
is therefore the high-pass filter, and the mic reports button changes when polled. The LEDs
showed 75 Hz before the press and 150 Hz after, so 1 = 75 Hz and 2 = 150 Hz.

With opcode 0 = 1 and opcode 2 = 0, the mic showed only the -20 dB LED lit (pad on, boost off).
That is consistent with opcode 0 = pad and opcode 2 = high-frequency boost, but the boost has not
been seen to change yet.

After one press of the mic's second button, opcode 0 went from 1 to 0 and opcode 6 from 0 to 1;
opcode 2 stayed 0. Opcode 0 is therefore the pad. After the press the two-channel (safety channel)
LED was lit and the pad LED was off, so opcode 6 is the safety channel. The waveform LED also
blinked red once at that moment; the cause is not known.

A further press of the top (filter) button took opcode 1 from 2 to 0, so that button cycles
75 Hz, 150 Hz, off. Opcode 2 stayed 0: the high-frequency boost is not on that button's short
press, and opcode 2 has still not been seen to change. All top-row LEDs were off after this press.

The waveform LED blinked red once more on this press. Both blinks came on presses made with the
pad off, so the likely cause is the peak indicator reacting to the click of the button, 20 dB
hotter without the pad `[UNVERIFIED]`.

With the mic put back to its original state (pad on, 75 Hz, safety channel off), a long press
of the top button took opcode 2 from 0 to 1 and changed nothing else. Opcode 2 is therefore the
setting on that button's long press, which the app's slot order names as the high-frequency
boost. The rightmost top-row LED lit after the long press, confirming it.

### Write test on the mic (2026-12-10)

`08 01 00 02` (high-pass filter = 150 Hz) was answered with `07 01 41 00`, and a read straight
after returned 2 where it had returned 1 before. No other opcode changed. The 150 Hz LED lit and
the 75 Hz LED went off, so the write framing is confirmed end to end. The filter was then
written back to 75 Hz (`08 01 00 01`).

The other three writes were then tested the same way: boost off (`08 02 00 00`), pad off
(`08 00 00 00`) and safety channel on (`08 06 00 01`). Each was ACKed and read back with the new
value, and the LEDs matched (boost LED off, -20 dB LED off, safety channel LED lit, 75 Hz still
lit). The pad and safety channel were then written back (pad on, safety channel off).

### Direct monitor test (2026-12-10)

With a headset on the mic's 3.5 mm jack, opcode 3 = 1 and opcode 4 = 91, the mic was audible in
the headset even with every laptop input and output muted and ALSA's `Mic Playback Switch` off.
The monitoring is therefore done inside the mic, independently of the USB-audio mixer. Writing
opcode 3 = 0 (`08 03 00 00`) silenced it. With opcode 3 back at 1, lowering opcode 4 from 91 to 45
(`08 04 00 2d`) made the monitor signal quieter by ear.

Turning the gain dial at the back of the mic from 11 to 12 changed none of opcodes 0 to 7 and
none of the ALSA mixer values: the dial is not visible through either interface as far as tested. A 45-second
passive listen on the HID interface while the dial was turned back and forth received no report,
although the level change was audible in the monitor output. The dial therefore acts on the
audio without being reported over HID; whether it is analogue is `[UNVERIFIED]`.

Opcodes 5 and 7, which the app only writes, also answer a read: both ACK with value 0.

### Monitor level range (2026-12-10)

Tested with the monitor switched off (opcode 3 = 0), then restored.

| Written | Status byte | Read back |
|---|---|---|
| 100 | `A` | 100 |
| 101, 127, 128, 200, 255 | `E` (0x45) | 100 (unchanged) |
| 0 | `A` | 0 |
| 1 | `A` | 1 |

The level is 0 to 100. An out-of-range value is rejected with status `E`, a third status next to
`A` and `N`, and the stored value is left as it was.

At the start of this test the level read 91, although it had been written to 70 and read back as
70 about ten minutes earlier. Between the two, the gain dial was turned, the DSP blocks were read
and the laptop's speakers were unmuted. What reset it is not known. It was written back to 70 afterwards.

The same reset from 70 to 91 happened twice more, each time in a gap between tests. With the
level at 70, none of the following reproduced it: polling for over a minute, reading the DSP
blocks, opening and closing the capture stream, changing each of the four ALSA mixer controls,
talking loudly, unmuting the laptop speakers, turning the gain dial, and leaving the mic
untouched for 200 seconds. The ALSA controls and the HID settings do not affect each other.
Cause found: any access to a DSP block on report 4 resets the monitor level about 3.4 seconds
later. In a timed run the level was written to 70 and polled four times a second; it held for
8 seconds, DSP block 1 was read at 8.4 s, and the level read 91 from 11.8 s. A read straight
after the DSP access still shows the old value, which is why earlier checks missed it. In the
headset the reset is audible: the monitor goes silent, then comes back a second or two later,
louder. All three earlier resets followed a DSP block read or write. Pad, filter, boost, safety
channel, the monitor switch and the DSP blocks themselves were not changed by it.

Why 91: it is the level the mic powers up with (see Power cycle), so the DSP re-initialisation
reloads the stored or default level. The firmware converts level to dB as
`(level × 0x42) / 100 - 0x3c`; at 91 this gives approximately 0 dB, so the default is unity
gain. A host that uses both channels has to write the monitor level again at least 4 seconds
after its last DSP block access.

### Power cycle (2026-12-10)

State before: pad on, 75 Hz, boost off, safety channel off, monitor on at level 70 (written over
HID), noise gate enabled (written over HID). The mic was unplugged, its LEDs went off, and it
was plugged back in.

| Setting | Before | After |
|---|---|---|
| pad, filter, boost, safety channel | 1, 1, 0, 0 | 1, 1, 0, 0 |
| monitor switch | 1 | 1 |
| monitor level | 70 | 91 |
| noise gate enable | 1 | 0 |
| other DSP block bytes | | identical to the first read |

The monitor level and the noise gate enable written over HID were not kept. 91 is therefore the
mic's stored or default monitor level, which also explains the value it returns to after a DSP
block access. The four button settings came back the same, but they were at their original
values, so this run does not show whether a value written over HID to those would persist.
A second power cycle tested that: the high-pass filter was written to 150 Hz over HID
(`08 01 00 02`), the mic was power-cycled, and it came back reading 2 with the 150 Hz state
restored. A button setting written over HID is therefore stored by the mic with no separate save
step from the host, at least for the filter (but see the reboot below: not immediately); pad, boost and safety channel are expected to behave the same
`[UNVERIFIED]`. Only the monitor level and the DSP block enable have been seen to be volatile.

Confirmed from firmware decompilation: `FUN_08006190` (the monitor level setter) is called
with `0x5b` (91) in exactly two places: `FUN_08007f48` (USB/power-on init) and `FUN_08007950`
(the DSP re-init timer, 501 ticks after any DSP block access). The function clamps to 100 and
stores in RAM only, matching the observed 0–100 range and the level not surviving a power cycle.

### Settings persistence (from firmware, 2026-12-10)

Source: Ghidra decompilation of `references/vmntg-firmware/firmware.bin`, cross-referenced with
the live-test observations above.

The firmware packs the button settings into a 32-bit word (`FUN_08007334`):

| Bits | Setting |
|---|---|
| [2:0] | high-pass filter |
| [4:3] | HF boost |
| [7:5] | pad / safety channel combined |
| [10:8] | unknown (read via `FUN_080035c0`) |
| [11] | monitor switch |
| [18:12] | monitor level |

This word is updated in RAM ("dirty word") after every settings-opcode write (opcodes 0–4, 6).
The actual flash write (`FUN_080072fc`) happens only on **USB disconnect** (the orderly
power-off path in the USB state machine) or on **bootloader entry** (the `R` command). The
flash uses a wear-leveling scheme: writes go to the next free slot in a 1 KB page; each entry
is the bitwise inverse of the packed word.

On power-on (`FUN_08007f48`) the last valid flash entry is read back, inverted, and unpacked
into the settings state. This matches the observation that button settings survive a clean
power cycle but are lost on an unexpected reset (the dirty word was never flushed to flash).

**Monitor level during DSP re-init**: the re-init timer (`FUN_08007950`) hard-codes the monitor
level to `0x5b` (91) and the monitor switch to 1, rather than reading them from the flash word.
The flash word does carry the monitor level, but both the re-init path and the power-on path
ignore it and set 91, which matches the power-cycle test (70 written, 91 after).

**DSP block settings cannot be persisted.** All four DSP block data buffers are in SRAM
(`0x2000xxxx`). No flash write path exists for them. RODE Central's `saveToMicrophone`
function does not apply to this mic's DSP blocks on firmware 2.1.3. (An earlier version of this
paragraph said the re-init timer reloads the default parameters; it does not, see the next
section.)

### The DSP blocks only run during a "session" window (firmware, read directly, 2026-12-10)

What the sections above call the DSP re-initialisation is better described as a session
window. Read from `FUN_08007428`, `FUN_08007950`, `FUN_08005198`, `FUN_08008a0c`/`a28`/`a40`/
`a50`, the report handler `FUN_08003ec8` and the audio path `FUN_08005214`:

- Each block has two enable bytes: the live one inside the block data (what report 4 reads and
  writes) and a parked copy elsewhere in RAM.
- Opening the window (`FUN_08007428`: opcode 7, any report 4 access, any report 6 access) swaps
  live and parked enables and sets the flag at `0x20000012`. Each further access restarts the
  501-tick count.
- The audio path runs the gate, compressor and exciter/big-bottom chain only while that flag is
  set. It processes the left channel and copies the result to both channels, so the safety
  channel is not present in the output during the window `[UNVERIFIED on hardware]`.
- When the count expires (`FUN_08007950`, a timer interrupt), the live enables are parked and
  zeroed, the flag is cleared, opcode 5 is cleared, the monitor is set to on at level 91, and
  the button settings are re-applied from the packed word. The parameters are left as written.

Consequences:

- A block enabled over HID is audible for at most 3.5 s after the last report 4, report 6 or
  opcode 7 access. The effects are a live feature for as long as a host keeps the session open
  (the app's meter polling does that), not a setting the mic keeps. This also means
  "persisting" DSP settings is moot: without a host polling, nothing is processed.
- It explains why an enabled block still read as enabled after 200 s idle: the read itself
  reopens the window and swaps the parked enable back before answering.
- A write whose enable byte is 0 only disables the block; the handler does not copy the
  parameters in that case. Parameters are stored only by a write with a non-zero enable byte.

### Report 6 → report 5 is the DSP meter read (firmware, 2026-12-10)

`FUN_08003ec8` case 6: payload byte 0 selects the block (0 compressor, 1 noise gate, 2 or 3
exciter / big bottom), the reply is report 5 with 12 bytes (three 32-bit peak-hold values) which
are zeroed after being read. It also opens or extends the session window. For the compressor
the three values at `0x200015f0` are the input peak, output peak and gain peak. Not tried on
the mic.

### Session window and meter test on the mic (2026-12-10)

Sequence: safety channel on, noise gate block written with enable = 1 and its parameters as
read, report 6 polled about 6 times a second for 8 s, polling stopped, gate written disabled,
settings restored. USB capture recorded throughout via PipeWire. The mic did not reset (alive
17 s after the last DSP access).

- Report 6 framing confirmed: `06 01` + zero padding is answered by `05 01 41` followed by three
  little-endian 32-bit values.
- Meter values for the gate block: input peak, output peak, gate gain peak. With the room quiet
  the samples read e.g. `0x47a6bc`, `0x1e3044`, `0`: output / input = 0.4213, exactly the range
  parameter (-7.5 dB), gain 0. During speech: `0x0757d26c`, `0x07575b72`, `0xffe4`: output equal
  to input, gain 1.0. So the gate processes audio during the window and the meters show it.
- Polling report 6 keeps the window open: the monitor level stayed at 70 through the 8 s of
  polling and read 91 between 3.0 and 3.3 s after the last poll.
- Safety channel: outside the window, with the safety channel on, right was 10.0 dB below left
  in every half-second with sound. Inside the window left and right had the same level (within
  0.1 dB). The window therefore replaces the safety channel, as read from the firmware. The
  return to a 10 dB difference after expiry was not captured (no sound in that part).
- The gate's effect on the USB capture itself is not shown by this run: quiet passages are
  digital silence in the capture with or without the gate.
- Writing the safety channel on over HID left the pad at 1 this time (state `1 1 0 1 70 0 1`).

### Reset investigation, evening of 2026-12-10: not reproduced

Three attempts to reproduce the afternoon's compressor reset, all with the monitor switched off
first and the compressor block written back as read with enable = 1 (the afternoon's sequence):

| Run | After the write | Result |
|---|---|---|
| 1 | report 6 polled for 20 s (125 polls, all answered in about 10 ms), then `V` probed for 25 s | no reset; window expired with the compressor enabled |
| 2 | nothing sent for 25 s (the afternoon's second case) | no reset |
| 3 | as run 2, with a USB capture and a silent USB playback stream running | no reset |
| 4 | block read, monitor off and enable written back to back inside one open window, then nothing sent for 25 s | no reset |

| 5 | exact replay of the 18:29 command with the afternoon's own tool scripts (monitor off, 2 s, read / write / read-back, device closed, 20 s silence) | no reset |
| 6 | as run 5, after writing the filter to 150 Hz so that the live settings differ from the saved ones (the case at all three afternoon resets) | no reset |

Run 4 tested the idea that a settings write inside an already open window makes the expiry
hang; it does not. Runs 5 and 6 came from reading the afternoon session's transcript: the tools
and byte sequences were the same then as now, so the difference is not in what was sent.

What the transcript shows about the afternoon that tonight's runs do not reproduce: at 18:27
the user reported strong acoustic feedback in the headset around the first reset, and had asked
for the monitor level to be lowered to 70 just before. At every window expiry the monitor comes
back on at level 91 whatever was set, so in the afternoon each DSP write was followed 3.5 s
later by the monitor returning at full level into a headset near the mic. Whether feedback
(a very loud signal, or the current drawn by the headphone output on a bus-powered device)
is what reset the mic was then tested (`feedback-test.py`, in-ear monitors held close to the
mic, reported by the user as very loud): 20 s with the monitor at level 91 and no DSP, then
the compressor-enable sequence with the monitor returning at 91 for 25 s. No reset in either
step. Feedback does not reset the mic either, at least not reliably.

State of the question: 3 resets in the afternoon, none in 8 attempts in the evening covering
every difference identified. The cause is unknown and the resets are not currently
reproducible. The kernel log confirms the afternoon's three events were real USB
disconnects with re-enumeration one second later (18:26:11, 18:29:11, 18:41:57), and shows none
during tonight's runs.

So "enabling the compressor with its stored parameters resets the mic on its own", as concluded
in the afternoon, does not hold in general: 0 resets in 6 tries tonight against 2 in 2 then.
"Do not enable the compressor" is therefore too strong; the trigger is something else that was
present in the afternoon and is not identified.

The compressor works: in run 1 the meters read gain `0x1c739` (1.778, +5.0 dB, the make-up
gain) throughout, with output peak / input peak = 1.778 in a quiet room.

Ruled out or established by reading the firmware:

- A CPU fault is not a hang: all fault handlers jump to a routine that requests a system reset
  at once (`FUN_080083fc`). A reset several seconds after the last activity therefore points to
  the watchdog (main loop stuck or starved), or to a fault that happens late.
- The window-expiry code runs inside a timer interrupt (IRQ 21, priority `0xf0`) and calls a
  blocking 1 ms delay (`FUN_08007528`) when it re-applies the filter and boost. That delay is
  counted down by SysTick (priority `0xa0`), which can preempt the timer interrupt, so this is
  not a deadlock by itself.
- Nothing in the gate or compressor sample loops depends on the parameters in a way that can
  loop forever or divide by zero.
- A USB capture stream was already running during all of tonight's runs (held open by the
  desktop), so streaming alone is not the trigger.

Not tested: loud input or acoustic feedback during the window (the afternoon had feedback in
the monitor at least once), a different pad / safety-channel mode, and the afternoon's exact
gate parameters (threshold -30 dB, range -20 dB).

### The resets after DSP writes: timing fits the watchdog (static, cause not found)

The firmware starts the independent watchdog with prescaler 4 and reload `0xffe`
(`FUN_0800a84c`), about 6.5 s on a 40 kHz LSI `[UNVERIFIED clock]`, and feeds it from the main
loop. The three observed resets came about 10 to 11 s after the last DSP access, i.e. about
3.5 s (window expiry) plus about 6.5 s. In the first one the mic had already stopped answering
HID at 5 s. So the likely sequence is: the main loop stops at or just after the window expiry,
and the watchdog resets the mic. What makes it stop is not found. It is not the expiry alone:
opcode 7 and DSP block reads have gone through the same expiry many times without a reset.
The firmware also resets itself on purpose through the same watchdog (reload 10) right after
writing the settings to flash on the USB state change at `FUN_080097fc`.

### Mic reboot after a compressor enable (2026-12-10, 18:26)

Sequence: the compressor block (block 0) was rewritten with only its enable byte set to 1; the
write was ACKed and the block read back as enabled. Five seconds later the monitor level write
(`08 04 00 46`) got no reply, the next read failed with an I/O error, and the kernel logged a
USB disconnect of the mic followed one second later by a normal re-enumeration (same product ID,
firmware 2.1.3). The mic had reset itself.

- Cause not established. Candidates: enabling the compressor with the stored parameters, or a
  settings write landing during the DSP re-initialisation that follows a DSP block access.
  The same sequence with the noise gate (enable, then level writes later) did not reset the mic.
- After the reset the high-pass filter read 2 (150 Hz), although it had been written back to 1
  (75 Hz) about two minutes earlier and read back as 1. The earlier 150 Hz write survived a
  clean power cycle. So a button setting written over HID is not stored at the moment of the
  write; it appears to be stored later or on an orderly power-off, and an unexpected reset
  loses it `[UNVERIFIED]`.
- The user heard strong acoustic feedback (larsen) in the monitor around that time; whether it
  was linked is not known. The compressor's stored make-up gain and the monitor level returning
  to 91 both raise the monitor loop gain.
- After the reset all four DSP blocks read as disabled again.
- Cause isolated (18:29): with the monitor switched off first, the compressor block was enabled
  again and nothing at all was sent afterwards. The mic disconnected from USB 11 seconds after
  the write and re-enumerated. Enabling the compressor with its stored parameters therefore
  resets the mic on its own; the timing of the level write was not the cause. After the reset
  all DSP blocks read disabled and the monitor switch, written to 0 before the test, read 1.
  Whether the reset comes from the enable itself or from one of the stored parameter values is
  not known.
- Safe procedure, confirmed with the noise gate (18:29:46): monitor off (`08 03 00 00`), write
  the DSP block, wait 15 s, write the monitor level, monitor on. The mic stayed connected and
  the level held at 70 five seconds later.
- Do not enable the compressor block (block 0) with these parameters on firmware 2.1.3.
- Third reset (18:41:57): the noise gate block written enabled with threshold -30 dB (raw 2072),
  range -20 dB (raw 6554) and hysteresis -14 dB (raw 13107), monitor off. ACKed and read back as
  written; the mic disconnected and re-enumerated roughly 10 seconds later. After it, all blocks
  read disabled with the original parameter values, so the DSP block contents are defaults
  reloaded at start-up. The same block had been written three times before without a reset
  (enable only; hysteresis -1 dB; disable). Which of the new values triggers it is not known.
- Resets so far: 3 in 7 DSP block writes. Each one also discards button settings changed since
  the last orderly power-off.

USB capture check (18:38): about 97 % of the samples read from the mic's capture stream were
exactly zero, with short bursts peaking near -47 dBFS, both with the noise gate enabled and
disabled. Follow-up (18:50): the capture path works. With sound present a 5-second capture read 73 %
non-zero samples, RMS -19.4 dBFS, peak -2.6 dBFS; a quiet 5 seconds read 0.8 % non-zero. So
the mic's USB stream carries exact digital silence when the room is quiet (pad on, dial near
12) and this was not a fault. Whether that is a gate in the USB path or coarse quantisation at
low level is not known `[UNVERIFIED]`; the monitor jack does carry the fan noise.

### Opcodes 5 and 7 in RØDE Connect (static, 2026-12-10)

- Opcode 5: a boolean property of the `VmNTG` class (object offset 0x238), declared between the
  boost and safety channel properties. `FUN_1403867d0` (case 0x1a) binds exactly three of the
  mic's properties to per-channel app state: pad (0x168 ↔ state 0x2600), boost (0x1d0 ↔ 0x2668)
  and this one (0x238 ↔ 0x26d0). The refresh never reads it. No label string found for it in
  `connect.strings.txt`. So it is an on/off setting the app drives like pad and boost, not
  evidently a "save" or "reset" action; what it switches is not known.
  Live test (2026-12-10): `08 05 00 01` was ACKed and the value read back as 1 and held, so it is
  a stored boolean. With it at 1 the user saw no change in the LEDs, the monitor sound or the
  buttons; the other settings and the ALSA controls read the same and the mic did not reset. It
  was written back to 0. USB capture level compared in alternating 4-second windows while the user made a steady
  sound: op5=0 -12.6, -12.1 dBFS RMS; op5=1 -12.4, -12.8 dBFS RMS; both channels identical in
  every window. No level, mute or channel difference. Auto-power hypothesis tested: with op5=1 the USB cable was unplugged and the LEDs went
  out at once, as before, so it does not keep the mic on. After the power cycle op5 read 0: it is
  volatile, like the monitor level and unlike the filter. Manuals searched (RØDE user guide,
  RØDE Connect announcement): no undocumented toggle found, 2026-12-10. Not checked: the
  3.5 mm output to a camera, tone.
- Opcode 7: sent with no explicit value at the start of each refresh when the object's int
  field at 0x6b8 is not -1. That field is the constructor's fourth argument, chosen by the
  code that creates the object from the app's channel type (values 3 and 4 treated specially).
  Purpose not known. Not written on the mic.

## DSP blocks (report 4 → report 3), 28-byte payload

Source: RODE Central 2.2.0, class `AphexFx`, which enables these blocks for this mic from
firmware 2.0.4. Reads confirmed on the mic (2026-12-10). One write confirmed: the noise gate block rewritten with
only its enable byte set to 1 was ACKed, read back as written, and still read as enabled after
200 seconds idle.

```
read    host → mic   04 [block] 01 00 …
        mic → host   03 [block] 'A' [data, up to 26 bytes]
write   host → mic   04 [block] 00 [data]
        mic → host   03 [block] 'A'
```

The app waits 500 ms for a reply. For this mic it reads and writes each block whole; newer
sibling mics address one parameter at a time with ops 3 and 2 and a parameter index.

| Block | Effect | Data layout |
|---|---|---|
| 0 | compressor | enable byte, six little-endian 32-bit values in 16.16 fixed point, one trailing byte (soft knee enable) |
| 1 | noise gate | enable byte, six little-endian 32-bit values in 16.16 fixed point |
| 2 | aural exciter | enable byte, amount (0 to 255 = 0 to 100 %), frequency (0 to 255 = 600 to 5000 Hz), one trailing byte (unused padding) |
| 3 | big bottom | enable byte, amount (0 to 255 = 0 to 100 %), frequency (0 to 255 = 60 to 312 Hz), one trailing byte (unused padding) |

Values read from the mic before any write, all four blocks disabled:

```
block 0   00 | 00 00 e7 ff | 00 c0 00 00 | f3 3c 00 00 | 00 80 00 00 | 2f 00 00 00 | 00 00 05 00 | 00
block 1   00 | 63 02 00 00 | 8e 04 00 00 | 09 00 00 00 | 09 00 00 00 | dc 6b 00 00 | 33 33 00 00
block 2   00 | 98 | 98 | 1f
block 3   00 | a0 | 3c | 1f
```

Decoded with the app's formulas. The parameter names are from the app's conversion code, confirmed against the firmware DSP
processing functions where noted:

| Block | Field | Raw | Decoded |
|---|---|---|---|
| compressor | 1 (threshold) | -25.0 | -25 dB |
| compressor | 2 (ratio, stored as 1 - 1/ratio) | 0.75 | 4:1 |
| compressor | 3 (attack, stored as 8 / (seconds × 48000)) | 0.2381 | 0.7 ms |
| compressor | 4 (release smoothing, blends envelope with decaying state: `new = (1-f4)×old + f4×secondary`) | 0.5 | 0.5 (dual-time-constant release; firmware `FUN_080051f0`) |
| compressor | 5 (release, stored as 7 / (seconds × 48000)) | 0.000717 | 0.2 s |
| compressor | 6 (make-up gain) | 5.0 | 5 dB |
| compressor | trailing byte (soft knee enable: 0 = hard knee, 1 = 10 dB soft knee; firmware `FUN_08005208`) | 0x00 | hard knee |
| noise gate | 1 (threshold, linear) | 0.00932 | -40.6 dB |
| noise gate | 2 (attack coefficient; one-pole: `c = cos w - 1 + sqrt(cos² w - 4 cos w + 3)`, `w = 5 / (t × 48000)`, t in seconds) | 0.0178 | about 5.9 ms |
| noise gate | 3 (hold time, per-sample decrement from 1.0; `1 / (t × 48000)`) | 0.000137 (raw 9) | about 0.15 s; unlabelled in the app, may be tied to release (firmware `FUN_08005b70`) |
| noise gate | 4 (release rate, per-sample decrement; `1 / (t × 48000)`) | 0.000137 (raw 9) | about 0.15 s |
| noise gate | 5 (range floor, linear; gate output = `input × (range + (1-range) × gate_gain)`) | 0.4213 | -7.5 dB |
| noise gate | 6 (hysteresis; derived re-open threshold = field 1 × field 6) | 0.2 | -14 dB; `10^((-1 - 7x) / 20)`, x = app parameter (firmware `FUN_0800ae94`: `threshold × hysteresis`) |
| aural exciter | amount, frequency | 152, 152 | 60 %, 3223 Hz |
| big bottom | amount, frequency | 160, 60 | 63 %, 119 Hz |

Labels: RØDE Connect 1.3.49 contains the noise gate label strings `THRESHOLD`, `ATTACK`,
`RELEASE`, `RANGE`, `HYSTERESYS` (sic) and, in a second list, `Attack`, `Range`, `Hysteresis`.
Five labels for six fields: the firmware confirms field 3 is **hold** (unlabelled in the app)
and field 4 is **release**, field 6 is the **hysteresis** (confirmed: the derived re-open
threshold is `field 1 × field 6`). The compressor list is `THRESHOLD`, `RATIO`, `ATTACK`,
`RELEASE` — four labels for the four user-visible parameters; field 4 (release smoothing) and
the trailing byte (soft knee) are internal.

Parameter write confirmed (2026-12-10): noise gate field 6 rewritten from `33 33 00 00` (-14 dB)
to `29 e4 00 00` (-1 dB, the app's minimum, parameter 0) with the monitor off; ACKed, read back
as written, no mic reset.

## Other report pairs, from RODE Central's shared transport code

- Report 2 → 1 (9 bytes): simple commands. RODE Central selects report 2 for this mic from
  firmware 2.0.2 (report 0 before that). Its firmware updater sends `I`, `R`, `E` and `P` here.
- Report 4 → 3 (28 bytes): DSP blocks, see the DSP blocks section.
- Report 6 → 5 (14 bytes): not seen in either app for this mic; in the firmware it is the DSP
  meter read, see "Report 6 → report 5 is the DSP meter read".
- Product ID `0x001b` is the mic's bootloader.

## Sources

| Source | Used for |
|---|---|
| RØDE Connect 1.3.49 for Windows (`references/rode-connect/`) | settings opcodes |
| RODE Central 2.2.0 for Windows (`references/rode-central/`) | transport, report IDs per product |
| `update.rode.com/rode-devices-manifest.json` | download locations, current firmware version |
| Community projects listed under Prior work | read before the vendor analysis; source of `V`, `I`, `R`, `E`, `P` |

| Mic firmware 2.1.3 (`references/vmntg-firmware/firmware.bin`), decompiled with Ghidra 12.1.3 (`references/vmntg-firmware/ghidra-out/`) | settings persistence, opcodes 5 and 7, DSP re-init timer, 0x5b default |

## Other observations

- The mic sends no unsolicited reports while idle (7 seconds of passive listening), none for
  the gain dial, and none for short or long button presses (20-second listen, 2026-12-10).
  The headphone jack has not been tested.
- Reports 3–8 have not been written to or seen in any traffic.

## Prior work

No public documentation of this mic's protocol was found. Related RØDE reverse-engineering:

| Project | Device | Relevance |
|---|---|---|
| [rodecaster-linux](https://github.com/ClosedNetwork/rodecaster-linux) (`PROTOCOL.md`) | RODECaster Pro gen 1 | same report 2 → 1, 9-byte simple command channel; source of `V`, `I`, `R`, `E`, `P` |
| [rode-raconteur](https://github.com/lgnap/rode-raconteur) | Wireless PRO | RODE Central under Wine with `WINEDEBUG=+hid` tracing; same `[opcode]['A'][data]` reply shape with IDs flipped |
| [krode](https://github.com/LinuxRenaissance/krode) | Interview PRO | same command shape (report 1, 17 bytes) |
| [rodecaster-control](https://github.com/Jordan-Milner/rodecaster-control) | RODECaster Pro II | same shape, 63-byte reports |
| [rcp2-cli](https://github.com/x1h0/rcp2-cli) | RODECaster Pro II / Duo | different, larger framing; not applicable |

## Closed questions (2026-12-10, firmware analysis)

3. **Opcodes 5 and 7 identified.** Opcode 5 is an LED blink toggle ("identify" indicator);
   opcode 7 is the DSP re-initialisation trigger that also explains the 3.4 s monitor-level
   reset. See the settings table and the persistence section.
4. **DSP block settings cannot be made to persist** on firmware 2.1.3. There is no flash
   storage for DSP data, and the blocks only process audio during the 3.5 s session window
   after a host access. The only persisted settings are the packed button/monitor word.
5. **DSP fields decoded from firmware.** Compressor field 4 is a release smoothing coefficient
   (dual-time-constant design). The trailing byte is a soft knee enable (0 = hard, 1 = 10 dB).
   Noise gate field 3 is hold time, field 4 is release rate, field 6 is hysteresis (re-open
   threshold = threshold × hysteresis). Aural exciter and big bottom trailing bytes are unused
   padding. Monitor level 91 = 0 dB (unity gain).

## Open questions and next steps

1. Hear or measure a DSP effect in the audio itself (the session window, the meters and the
   safety-channel override are confirmed; the gate's effect on the captured audio is not).
   The exciter or big bottom would be easier to hear than the gate.
2. Closed (2026-12-10): the mic sends no unsolicited reports for button presses. In a 20-second
   passive listen run by the user (`button-test.py`), with short and long presses of the
   buttons and one turn of the gain dial, 0 reports were received. The before and after settings
   were identical because the user cycled the buttons back to the initial state, so the script
   output does not itself show the changes; that they happened during the listen is the user's
   observation. A host has to poll to notice button changes.
3. Find what stops the main loop after some DSP writes (see "The resets after DSP writes").
   Not established: whether keeping the window open avoids it.
4. Confirm the noise gate hold/release identification on hardware (write different values for
   fields 3 and 4 and listen for the difference).
5. Determine what `FUN_080035c0` (packed-word bits [10:8]) represents — a third settings group
   besides pad/safety and filter/boost.
