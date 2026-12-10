#!/usr/bin/env python3
"""Poll audio-chip register 0x0b through opcode X while the gain dial is turned (19f7:001a)."""
import glob, os, select, time
def find():
    for u in glob.glob("/sys/class/hidraw/hidraw*/device/uevent"):
        if "HID_ID=0003:000019F7:0000001A" in open(u).read():
            return "/dev/" + u.split("/")[4]
    raise SystemExit("mic not found")
fd = os.open(find(), os.O_RDWR)
def reg(n):
    while select.select([fd], [], [], 0)[0]: os.read(fd, 64)
    os.write(fd, bytes([2, 0x58, n]) + bytes(7))
    end = time.time() + 2
    while time.time() < end:
        if select.select([fd], [], [], 0.2)[0]:
            r = os.read(fd, 64)
            if r[0] == 1 and r[1] == 0x58: return r[3]
    raise SystemExit("no reply")
print(f"register 0x0b now: {reg(0x0b):#04x}")
input("Press Enter, then turn the dial slowly, saying which mark it is on > ")
print(">>> POLLING for 30 s, turn the dial now <<<", flush=True)
t0 = time.time(); last = None; n = 0; beat = 0
while time.time() - t0 < 30:
    v = reg(0x0b); n += 1
    if v != last or time.time() - beat >= 5:
        print(f"  +{time.time()-t0:5.1f}s  0x0b = {v:#04x}  (nibbles {v >> 4}, {v & 15})  [{n} reads]", flush=True)
        last = v; beat = time.time()
    time.sleep(0.1)
print(f"done, {n} reads")
