# VideoMic NTG Controls — GNOME Shell extension

Controls a RØDE VideoMic NTG from the top panel while the microphone is plugged in over USB:

- -20 dB pad, high-frequency boost, safety channel
- high-pass filter (off, 75 Hz, 150 Hz)
- direct monitor switch and level

The microphone turns its direct monitor on at 0 dB every time it starts. The extension remembers the
switch position and level you last chose in the menu and applies them again on plug-in. This can be
turned off in the preferences.

Unofficial: not affiliated with or endorsed by RØDE. The protocol was worked out by observation and
is documented in [docs/protocol.md](docs/protocol.md). Tested with firmware 2.1.3 only; on another version the
menu says so and still works on the assumption that the settings commands are unchanged.

The extension only reads and writes the six settings above and reads the firmware version. It cannot
send the commands that reboot the microphone, write its audio chip's registers or start its DSP effects.

## Requirements

- GNOME Shell 51.
- Permission to open the microphone's HID node, which belongs to root by default. Install the udev rule:

```
sudo cp udev/70-rode-ntg.rules /etc/udev/rules.d/
sudo udevadm control --reload
sudo udevadm trigger --subsystem-match=hidraw
```

Without the rule the indicator shows a warning with a command to copy.

## Install (for local development)

```
glib-compile-schemas extension/schemas
ln -s "$PWD/extension" ~/.local/share/gnome-shell/extensions/videomic-ntg@cellerier.net
# log out and back in so the shell sees the new extension
gnome-extensions enable videomic-ntg@cellerier.net
```

## Behaviour worth knowing

- The microphone does not announce changes made with its own buttons, so the menu re-reads the settings
  when it opens and every two seconds while it is open. Nothing is sent while the menu is closed.
- The saved monitor switch and level are applied on plug-in, at login and at each unlock, and only if
  they differ from what the microphone reports. A level set with another tool is therefore replaced.
- Pad and safety channel share one mode inside the microphone, so changing one can change the other.

## Development

```
npm install      # ESLint only
npm run lint
npm test         # protocol encode/decode tests, run with gjs
```

The scripts in `tools/` and `docs/protocol-log.md` are the record of the protocol research.

## License

GPL-3.0-or-later — see [LICENSE](LICENSE).
