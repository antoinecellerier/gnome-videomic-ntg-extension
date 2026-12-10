#!/usr/bin/env python3
"""Interactive opcode 5 / opcode 7 LED test for the VideoMic NTG (19f7:001a)."""
import glob
import os
import select
import time


def find_hidraw():
    for uevent in glob.glob("/sys/class/hidraw/hidraw*/device/uevent"):
        with open(uevent) as f:
            if "HID_ID=0003:000019F7:0000001A" in f.read():
                return "/dev/" + uevent.split("/")[4]
    raise SystemExit("VideoMic NTG not found")


fd = os.open(find_hidraw(), os.O_RDWR)


def xfer(op, rw, val=0):
    while select.select([fd], [], [], 0)[0]:
        os.read(fd, 64)
    os.write(fd, bytes([8, op, rw, val]) + bytes(24))
    end = time.time() + 2
    while time.time() < end:
        if select.select([fd], [], [], 0.2)[0]:
            r = os.read(fd, 64)
            if r[0] == 7 and r[1] == op:
                return r
    raise SystemExit(f"no reply to opcode {op}")


def read(op):
    return xfer(op, 1)[3]


def run(with_op5):
    level = read(4)
    for n in (3, 2, 1):
        print(f"  {n}...", flush=True)
        time.sleep(1)
    if with_op5:
        xfer(5, 0, 1)
    xfer(7, 0, 0)
    t0 = time.time()
    print("  >>> SENT, watch the LED for 3.5 s <<<", flush=True)
    while read(4) == level and read(5) == int(with_op5) and time.time() - t0 < 6:
        time.sleep(0.1)
    print(f"  re-init finished at +{time.time() - t0:.1f} s "
          f"(level {read(4)}, opcode 5 = {read(5)})")
    xfer(5, 0, 0)
    xfer(4, 0, level)
    print(f"  restored: level {read(4)}, opcode 5 = {read(5)}")


print("The re-init puts the monitor at level 91 for a moment: mind the headset.")
while True:
    choice = input("[b] opcode 5 + opcode 7   [c] opcode 7 alone (control)   [q] quit > ").strip().lower()
    if choice == "q":
        break
    if choice in ("b", "c"):
        run(choice == "b")
