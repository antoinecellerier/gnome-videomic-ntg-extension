#!/usr/bin/env python3
"""Does acoustic feedback through the monitor reset the VideoMic NTG (19f7:001a)?"""
import glob
import os
import select
import time


def find():
    for u in glob.glob("/sys/class/hidraw/hidraw*/device/uevent"):
        try:
            if "HID_ID=0003:000019F7:0000001A" in open(u).read():
                return "/dev/" + u.split("/")[4]
        except OSError:
            pass
    return None


dev = find()
if not dev:
    raise SystemExit("mic not found")
fd = os.open(dev, os.O_RDWR)
T0 = time.time()


def log(*a):
    print(f"[{time.time() - T0:6.1f}]", *a, flush=True)


def xfer(out, rid, timeout=1.0):
    try:
        while select.select([fd], [], [], 0)[0]:
            os.read(fd, 64)
        os.write(fd, out)
        end = time.time() + timeout
        while time.time() < end:
            if select.select([fd], [], [], 0.05)[0]:
                r = os.read(fd, 64)
                if r[0] == rid and r[1] == out[1]:
                    return r
        return None
    except OSError as e:
        return e


def sget(op):
    r = xfer(bytes([8, op, 1]) + bytes(25), 7)
    return r[3] if isinstance(r, bytes) else r


def sset(op, v):
    r = xfer(bytes([8, op, 0, v]) + bytes(24), 7)
    return chr(r[2]) if isinstance(r, bytes) else r


def state():
    return [sget(o) for o in range(7)]


def watch(seconds):
    """Probe with V five times a second; return True if the mic dropped off USB."""
    start = time.time()
    last_ok = start
    silent = False
    while time.time() - start < seconds:
        r = xfer(bytes([2, 0x56]) + bytes(8), 1, timeout=0.3)
        now = time.time()
        if isinstance(r, bytes):
            last_ok = now
        elif not silent and not isinstance(r, OSError):
            silent = True
            log(f"mic stopped answering ({last_ok - start:.1f} s into this step)")
        if isinstance(r, OSError) or not os.path.exists(dev):
            log(f"MIC DROPPED OFF USB {now - start:.1f} s into this step")
            return True
        time.sleep(0.2)
    return False


def after_reset():
    global fd, dev
    os.close(fd)
    for _ in range(100):
        time.sleep(0.2)
        dev = find()
        if dev:
            break
    time.sleep(1.5)
    fd = os.open(dev, os.O_RDWR)
    log("mic is back as", dev, "state", state())
    time.sleep(5)
    log("level 70:", sset(4, 70))


def step_a():
    log("monitor on at level 91, no DSP: hold the in-ears close for 20 s")
    sset(4, 91)
    sset(3, 1)
    if watch(20):
        after_reset()
    else:
        log("no reset; level back to 70:", sset(4, 70))


def step_b():
    c = xfer(bytes([4, 0, 1]) + bytes(26), 3)
    comp = bytes(c[3:29])
    log("monitor off:", sset(3, 0))
    w = xfer(bytes([4, 0, 0, 1]) + comp[1:], 3)
    log("compressor enabled:", w[:3].hex(" ") if isinstance(w, bytes) else w)
    log("monitor returns at level 91 in about 3.5 s: hold the in-ears close for 25 s")
    if watch(25):
        after_reset()
    else:
        log("no reset; state", state())
        xfer(bytes([4, 0, 0, 0]) + bytes(25), 3)
        time.sleep(5)
        log("compressor disabled, level 70:", sset(4, 70), "state", state())


print("Keep the in-ears OUT of your ears. Ctrl-C stops the test (then rerun and choose q).")
log("state", state())
while True:
    c = input("[a] monitor at 91, no DSP   [b] compressor enable, as this afternoon   [q] quit > ").strip().lower()
    if c == "q":
        log("final state", state())
        break
    if c == "a":
        step_a()
    elif c == "b":
        step_b()
