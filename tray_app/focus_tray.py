"""
Focus Tray — Windows system tray app for blocking distracting desktop apps.
Shows a math puzzle when a blocked app is opened during a focus session.
Does NOT forcefully kill processes — only interrupts and reminds.
"""

import threading
import time
import random
import json
import os
import sys
import subprocess

import psutil
import pystray
from PIL import Image, ImageDraw
from tkinter import Tk, Toplevel, Label, Entry, Button, StringVar, Frame
import tkinter as tk

# ── Config ────────────────────────────────────────────────────────────────────

BLOCKED_APPS = [
    "WhatsApp.exe",
    "Telegram.exe",
    "discord.exe",
    "Slack.exe",
    "spotify.exe",
    "Steam.exe",
    "EpicGamesLauncher.exe",
]

STATE_FILE = os.path.join(os.path.dirname(__file__), "tray_state.json")
CHECK_INTERVAL = 3  # seconds between process scans

ENCOURAGEMENTS = [
    "כל הכבוד! אתה מתמקד! 🔥",
    "מדהים! המוח שלך מתחזק! 🧠",
    "עבודה נהדרת! 💪",
    "פנטסטי! ריכוז מושלם! 🎯",
]

# ── State ─────────────────────────────────────────────────────────────────────

session_active = False
blocked_minimized = {}   # exe_name -> timestamp when we last showed the puzzle
puzzle_open = False      # prevent multiple puzzle windows at once
tray_icon = None


def load_state():
    global session_active
    try:
        if os.path.exists(STATE_FILE):
            with open(STATE_FILE) as f:
                data = json.load(f)
            session_active = data.get("active", False)
    except Exception:
        pass


def save_state():
    try:
        with open(STATE_FILE, "w") as f:
            json.dump({"active": session_active}, f)
    except Exception:
        pass


# ── Icon drawing ──────────────────────────────────────────────────────────────

def make_icon_image(active: bool) -> Image.Image:
    size = 64
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    bg = (26, 188, 156) if active else (80, 80, 80)
    draw.ellipse([4, 4, size - 4, size - 4], fill=bg)
    # Clock hands
    cx, cy = size // 2, size // 2
    draw.line([cx, cy, cx, cy - 18], fill="white", width=4)
    draw.line([cx, cy, cx + 13, cy + 8], fill="white", width=3)
    return img


# ── Math puzzle ───────────────────────────────────────────────────────────────

def generate_question():
    kind = random.randint(0, 2)
    if kind == 0:
        x, y = random.randint(12, 30), random.randint(12, 30)
        return f"{x} × {y}", x * y
    elif kind == 1:
        x, y, z = random.randint(20, 60), random.randint(5, 20), random.randint(2, 9)
        return f"({x} − {y}) × {z}", (x - y) * z
    else:
        base, exp = random.randint(2, 9), random.randint(2, 3)
        return f"{base}^{exp}", base ** exp


def show_puzzle(app_name: str, on_pass, on_fail):
    """Opens a tkinter puzzle window. Calls on_pass() or on_fail() when done."""
    question, answer = generate_question()
    attempts = [0]

    win = Toplevel()
    win.title("מצב למידה פעיל")
    win.geometry("420x320")
    win.resizable(False, False)
    win.configure(bg="#0f0f1e")
    win.attributes("-topmost", True)
    win.grab_set()

    # Center on screen
    win.update_idletasks()
    sw, sh = win.winfo_screenwidth(), win.winfo_screenheight()
    x = (sw - 420) // 2
    y = (sh - 320) // 2
    win.geometry(f"420x320+{x}+{y}")

    Label(win, text="🎯 אתה במצב למידה", font=("Segoe UI", 16, "bold"),
          bg="#0f0f1e", fg="white").pack(pady=(24, 4))
    Label(win, text=f"ניסית לפתוח: {app_name}",
          font=("Segoe UI", 11), bg="#0f0f1e", fg="#aaaacc").pack()
    Label(win, text="פתור כדי להמשיך:", font=("Segoe UI", 10),
          bg="#0f0f1e", fg="#888899").pack(pady=(16, 4))
    Label(win, text=f"{question} = ?", font=("Segoe UI", 22, "bold"),
          bg="#0f0f1e", fg="#ffd700").pack()

    answer_var = StringVar()
    entry = Entry(win, textvariable=answer_var, font=("Segoe UI", 18),
                  width=8, justify="center", bg="#1a1a2e", fg="white",
                  insertbackground="white", relief="flat", bd=6)
    entry.pack(pady=12)
    entry.focus_set()

    feedback = Label(win, text="", font=("Segoe UI", 11),
                     bg="#0f0f1e", fg="#ff6b6b")
    feedback.pack()

    def check(_=None):
        try:
            val = int(answer_var.get())
        except ValueError:
            feedback.config(text="הכנס מספר תקין")
            return
        if val == answer:
            win.destroy()
            on_pass()
        else:
            attempts[0] += 1
            if attempts[0] >= 3:
                win.destroy()
                on_fail()
            else:
                feedback.config(text=f"לא נכון — {3 - attempts[0]} נסיונות נותרו")
                answer_var.set("")

    entry.bind("<Return>", check)
    Button(win, text="בדוק", command=check,
           font=("Segoe UI", 12, "bold"), bg="#4facfe", fg="#0a0a1a",
           relief="flat", padx=20, pady=6, cursor="hand2").pack(pady=4)

    def on_close():
        win.destroy()
        on_fail()
    win.protocol("WM_DELETE_WINDOW", on_close)


# ── App monitor ───────────────────────────────────────────────────────────────

def get_running_exe_names():
    names = set()
    try:
        for proc in psutil.process_iter(["name"]):
            names.add(proc.info["name"])
    except Exception:
        pass
    return names


def monitor_loop(root: Tk):
    global puzzle_open

    while True:
        time.sleep(CHECK_INTERVAL)
        if not session_active or puzzle_open:
            continue

        running = get_running_exe_names()
        for exe in BLOCKED_APPS:
            if exe in running:
                last = blocked_minimized.get(exe, 0)
                if time.time() - last < 120:  # cooldown 2 min
                    continue
                blocked_minimized[exe] = time.time()
                puzzle_open = True

                def open_puzzle(name=exe):
                    global puzzle_open

                    def on_pass():
                        global puzzle_open
                        puzzle_open = False
                        # Allow for 60 seconds, then reset cooldown
                        blocked_minimized[name] = time.time() - 60

                    def on_fail():
                        global puzzle_open
                        puzzle_open = False
                        blocked_minimized[name] = time.time()  # full cooldown

                    show_puzzle(name.replace(".exe", ""), on_pass, on_fail)

                root.after(0, open_puzzle)
                break


# ── Tray menu ─────────────────────────────────────────────────────────────────

def toggle_session(icon, item):
    global session_active
    session_active = not session_active
    save_state()
    icon.icon = make_icon_image(session_active)
    status = "פעיל ✓" if session_active else "כבוי"
    icon.title = f"מצב למידה — {status}"
    icon.update_menu()


def open_blocked_apps_editor(icon, item):
    """Simple editor to add/remove blocked apps."""
    root_ref = icon._tray_root
    win = Toplevel(root_ref)
    win.title("אפליקציות חסומות")
    win.geometry("360x400")
    win.configure(bg="#0f0f1e")
    win.attributes("-topmost", True)

    Label(win, text="אפליקציות חסומות (שם קובץ .exe)",
          font=("Segoe UI", 12, "bold"), bg="#0f0f1e", fg="white").pack(pady=(16, 8))

    listbox = tk.Listbox(win, bg="#1a1a2e", fg="white", font=("Segoe UI", 11),
                         selectbackground="#4facfe", relief="flat", bd=0)
    listbox.pack(fill="both", expand=True, padx=16, pady=4)
    for app in BLOCKED_APPS:
        listbox.insert("end", app)

    entry_var = StringVar()
    entry = Entry(win, textvariable=entry_var, font=("Segoe UI", 11),
                  bg="#1a1a2e", fg="white", insertbackground="white",
                  relief="flat", bd=6)
    entry.pack(fill="x", padx=16, pady=4)

    def add_app():
        name = entry_var.get().strip()
        if name and name not in BLOCKED_APPS:
            if not name.endswith(".exe"):
                name += ".exe"
            BLOCKED_APPS.append(name)
            listbox.insert("end", name)
            entry_var.set("")

    def remove_app():
        sel = listbox.curselection()
        if sel:
            name = listbox.get(sel[0])
            BLOCKED_APPS.remove(name)
            listbox.delete(sel[0])

    btn_frame = Frame(win, bg="#0f0f1e")
    btn_frame.pack(pady=8)
    Button(btn_frame, text="הוסף", command=add_app,
           bg="#4facfe", fg="#0a0a1a", font=("Segoe UI", 10, "bold"),
           relief="flat", padx=14, pady=4).pack(side="left", padx=4)
    Button(btn_frame, text="הסר נבחר", command=remove_app,
           bg="#ff6b6b", fg="white", font=("Segoe UI", 10, "bold"),
           relief="flat", padx=14, pady=4).pack(side="left", padx=4)


def quit_app(icon, item):
    icon.stop()
    icon._tray_root.quit()


def build_menu(icon=None):
    status_label = "⏸ עצור סשן" if session_active else "▶ התחל סשן"
    return pystray.Menu(
        pystray.MenuItem(status_label, toggle_session),
        pystray.MenuItem("✏ ערוך אפליקציות חסומות", open_blocked_apps_editor),
        pystray.Menu.SEPARATOR,
        pystray.MenuItem("✕ יציאה", quit_app),
    )


# ── Main ──────────────────────────────────────────────────────────────────────

def main():
    load_state()

    # Hidden tkinter root (needed for Toplevel windows from non-main thread)
    root = Tk()
    root.withdraw()
    root.title("Focus Tray")

    # Start monitor thread
    t = threading.Thread(target=monitor_loop, args=(root,), daemon=True)
    t.start()

    # Tray icon
    def session_label(item):
        return "⏸ עצור סשן" if session_active else "▶ התחל סשן"

    icon = pystray.Icon(
        "focus_tray",
        make_icon_image(session_active),
        f"מצב למידה — {'פעיל ✓' if session_active else 'כבוי'}",
        menu=pystray.Menu(
            pystray.MenuItem(session_label, toggle_session),
            pystray.MenuItem("✏ ערוך אפליקציות חסומות", open_blocked_apps_editor),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("✕ יציאה", quit_app),
        )
    )
    icon._tray_root = root

    # Run tray in separate thread, mainloop in main thread
    tray_thread = threading.Thread(target=icon.run, daemon=True)
    tray_thread.start()

    root.mainloop()


if __name__ == "__main__":
    main()
