#!/usr/bin/env python3
"""Passive HID listen while the VideoMic NTG buttons are pressed (19f7:001a)."""
import glob, os, select, time
def find():
    for u in glob.glob("/sys/class/hidraw/hidraw*/device/uevent"):
        if "HID_ID=0003:000019F7:0000001A" in open(u).read():
            return "/dev/" + u.split("/")[4]
    raise SystemExit("mic not found")
fd = os.open(find(), os.O_RDWR)
def xfer(op, rw, v=0):
    while select.select([fd], [], [], 0)[0]: os.read(fd, 64)
    os.write(fd, bytes([8, op, rw, v]) + bytes(24))
    end = time.time() + 2
    while time.time() < end:
        if select.select([fd], [], [], 0.2)[0]:
            r = os.read(fd, 64)
            if r[0] == 7 and r[1] == op: return r
def state(): return [xfer(o, 1)[3] for o in range(7)]
before = state(); print("before:", before, flush=True)
input("Press Enter, then press each button once or twice within 20 seconds > ")
print(">>> LISTENING for 20 s, press the buttons now <<<", flush=True)
t0 = time.time(); n = 0
while time.time() - t0 < 20:
    if select.select([fd], [], [], 0.5)[0]:
        r = os.read(fd, 64); n += 1
        print(f"  +{time.time()-t0:5.2f}s unsolicited: {r.hex(' ')}", flush=True)
print("reports received while listening:", n)
after = state(); print("after: ", after)
for op in (1, 2, 6, 0):
    if after[op] != before[op]: print(f"restore op{op}={before[op]}:", chr(xfer(op, 0, before[op])[2]))
print("final: ", state())
