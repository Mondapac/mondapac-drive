#!/usr/bin/env python3
"""Temporary diagnostic (package 55): walks the published demo APK on an emulator by visible text,
screenshots each step and records whether the app is still alive. Not merged."""
import re, subprocess, sys, time, xml.etree.ElementTree as ET

PKG = sys.argv[1]
OUT = sys.argv[2]
log = open(f"{OUT}/walk.txt", "w")

def sh(*a, check=False):
    r = subprocess.run(["adb", *a], capture_output=True, text=True)
    return r.stdout

def note(msg):
    print(msg); log.write(msg + "\n"); log.flush()

def alive():
    return bool(sh("shell", "pidof", PKG).strip())

def shot(name):
    with open(f"{OUT}/{name}.png", "wb") as f:
        f.write(subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True).stdout)
    sh("shell", "uiautomator", "dump", "/sdcard/ui.xml")
    xml = sh("shell", "cat", "/sdcard/ui.xml")
    open(f"{OUT}/{name}.xml", "w").write(xml)
    texts = re.findall(r'(?:text|content-desc)="([^"]+)"', xml)
    note(f"[{name}] alive={alive()} texts={texts[:40]}")
    return xml

def nodes():
    sh("shell", "uiautomator", "dump", "/sdcard/ui.xml")
    xml = sh("shell", "cat", "/sdcard/ui.xml")
    try:
        root = ET.fromstring(xml[xml.index("<?xml"):] if "<?xml" in xml else xml)
    except Exception:
        return []
    return list(root.iter("node"))

def centre(n):
    x1, y1, x2, y2 = map(int, re.findall(r"\d+", n.get("bounds")))
    return (x1 + x2) // 2, (y1 + y2) // 2

def tap(pattern, timeout=15):
    end = time.time() + timeout
    while time.time() < end:
        for n in nodes():
            label = n.get("text") or n.get("content-desc") or ""
            if re.fullmatch(pattern, label, re.I):
                x, y = centre(n)
                sh("shell", "input", "tap", str(x), str(y))
                note(f"tapped '{label}'")
                return True
        time.sleep(1)
    note(f"NOT FOUND: {pattern}")
    return False

def fields():
    return [n for n in nodes() if n.get("class") == "android.widget.EditText"]

def hide_keyboard():
    if "mInputShown=true" in sh("shell", "dumpsys", "input_method"):
        sh("shell", "input", "keyevent", "4")
        time.sleep(1)

def type_into(n, text):
    x, y = centre(n)
    sh("shell", "input", "tap", str(x), str(y))
    time.sleep(1.5)
    sh("shell", "input", "text", text)
    time.sleep(0.5)
    hide_keyboard()

def system_dialogs():
    for _ in range(3):
        if not tap(r"(Allow|While using the app|Only this time|Allow all the time)", timeout=3):
            break

sh("logcat", "-c")
sh("shell", "monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER", "1")
time.sleep(25)
shot("01-start")
system_dialogs()
f = fields()
note(f"edit fields: {len(f)}")
if len(f) >= 2:
    type_into(f[0], "courier@demo.test")
    f = fields()
    type_into(f[1], "secret123")
    shot("01b-filled")
    # The title is also "Sign in": tap the last match (the button).
    ns = [n for n in nodes() if re.fullmatch("Sign in", n.get("text") or n.get("content-desc") or "")]
    if ns:
        x, y = centre(ns[-1]); sh("shell", "input", "tap", str(x), str(y)); note("tapped submit")
time.sleep(10)
shot("02-after-sign-in")
system_dialogs()
time.sleep(3)
shot("03-home")
tap(r"Go online", 10)
time.sleep(4)
shot("04-after-go-online")
tap(r"Continue", 5)
time.sleep(2)
tap(r"While using the app|Allow only while using the app", 5)
time.sleep(3)
# Android 11+: "Allow all the time" is a settings page; choose it, then come back.
if tap(r"Allow all the time", 8):
    time.sleep(1)
    sh("shell", "input", "keyevent", "4")
time.sleep(8)
shot("05-online")
system_dialogs()
time.sleep(20)
shot("06-offer")
# Accept is a slide: swipe its knob across.
for n in nodes():
    if re.fullmatch("Accept", n.get("content-desc") or ""):
        x1, y1, x2, y2 = map(int, re.findall(r"\d+", n.get("bounds")))
        y = (y1 + y2) // 2
        sh("shell", "input", "swipe", str(x1 + 40), str(y), str(x2 - 10), str(y), "800")
        note("swiped Accept")
        break
else:
    note("NOT FOUND: Accept")
time.sleep(6)
shot("07-after-accept")
sh("shell", "input", "keyevent", "4")
time.sleep(3)
tap(r"Earnings", 10)
time.sleep(6)
shot("08-earnings")
logcat = sh("logcat", "-d")
open(f"{OUT}/logcat.txt", "w").write(logcat)
for line in logcat.splitlines():
    if re.search(r"ReactNativeJS|FATAL|AndroidRuntime| E (ReactNative|Expo|unknown)", line):
        note("LOG " + line[:300])
crash = sh("logcat", "-d", "-b", "crash")
open(f"{OUT}/crash.txt", "w").write(crash)
note(f"FINAL alive={alive()} crash_buffer_lines={len(crash.splitlines())}")
