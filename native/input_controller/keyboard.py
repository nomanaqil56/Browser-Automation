from __future__ import annotations

import ctypes
from ctypes import wintypes
import threading
import time
from typing import Iterable, Optional

from native.input_controller.mouse import INPUT, KEYBDINPUT, _INPUTUNION

user32_kbd = ctypes.WinDLL("user32", use_last_error=True)
user32_kbd.SendInput.argtypes = [wintypes.UINT, ctypes.POINTER(INPUT), ctypes.c_int]
user32_kbd.SendInput.restype = wintypes.UINT
user32_kbd.VkKeyScanW.argtypes = [wintypes.WCHAR]
user32_kbd.VkKeyScanW.restype = ctypes.c_short
from native.screen_capture.window_manager import (
    enable_per_monitor_dpi_awareness,
    get_foreground_window_info,
)
from native.security.policy import (
    validate_browser_window_focus,
    validate_hotkey_combo,
    validate_text_payload,
)

user32 = user32_kbd

INPUT_KEYBOARD = 1
KEYEVENTF_EXTENDEDKEY = 0x0001
KEYEVENTF_KEYUP = 0x0002
KEYEVENTF_UNICODE = 0x0004

EXTENDED_VKS = frozenset({
    0x21,  # PageUp
    0x22,  # PageDown
    0x23,  # End
    0x24,  # Home
    0x25,  # Left
    0x26,  # Up
    0x27,  # Right
    0x28,  # Down
    0x2D,  # Insert
    0x2E,  # Delete
    0x5B,  # LWin
    0x5C,  # RWin
})

VK_MAP: dict[str, int] = {
    "backspace": 0x08,
    "tab": 0x09,
    "enter": 0x0D,
    "return": 0x0D,
    "shift": 0x10,
    "ctrl": 0x11,
    "control": 0x11,
    "alt": 0x12,
    "pause": 0x13,
    "capslock": 0x14,
    "escape": 0x1B,
    "esc": 0x1B,
    "space": 0x20,
    "pageup": 0x21,
    "page_up": 0x21,
    "pagedown": 0x22,
    "page_down": 0x22,
    "end": 0x23,
    "home": 0x24,
    "left": 0x25,
    "arrowleft": 0x25,
    "up": 0x26,
    "arrowup": 0x26,
    "right": 0x27,
    "arrowright": 0x27,
    "down": 0x28,
    "arrowdown": 0x28,
    "insert": 0x2D,
    "delete": 0x2E,
    "del": 0x2E,
    "win": 0x5B,
    "meta": 0x5B,
    "cmd": 0x5B,
    "f1": 0x70,
    "f2": 0x71,
    "f3": 0x72,
    "f4": 0x73,
    "f5": 0x74,
    "f6": 0x75,
    "f7": 0x76,
    "f8": 0x77,
    "f9": 0x78,
    "f10": 0x79,
    "f11": 0x7A,
    "f12": 0x7B,
}


def resolve_virtual_key(key_name: str) -> int:
    normalized = key_name.strip().lower()
    if normalized in VK_MAP:
        return VK_MAP[normalized]
    if len(normalized) == 1:
        code = ord(normalized.upper())
        if (ord("0") <= code <= ord("9")) or (ord("A") <= code <= ord("Z")):
            return code
        vk_packed = user32.VkKeyScanW(normalized)
        if vk_packed != -1:
            return int(vk_packed & 0xFF)
    raise ValueError(f"Unsupported key name: {key_name!r}")


def _send_vk(vk: int, key_up: bool = False) -> None:
    flags = KEYEVENTF_KEYUP if key_up else 0
    if vk in EXTENDED_VKS:
        flags |= KEYEVENTF_EXTENDEDKEY
    inp = INPUT(
        type=INPUT_KEYBOARD,
        union=_INPUTUNION(
            ki=KEYBDINPUT(wVk=vk, wScan=0, dwFlags=flags, time=0, dwExtraInfo=0)
        ),
    )
    sent = user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(INPUT))
    if sent != 1:
        err = ctypes.get_last_error()
        raise OSError(err, f"SendInput keyboard call failed with Win32 error {err}")


def _send_unicode_unit(code_unit: int) -> None:
    events = (INPUT * 2)(
        INPUT(
            type=INPUT_KEYBOARD,
            union=_INPUTUNION(
                ki=KEYBDINPUT(wVk=0, wScan=code_unit, dwFlags=KEYEVENTF_UNICODE, time=0, dwExtraInfo=0)
            ),
        ),
        INPUT(
            type=INPUT_KEYBOARD,
            union=_INPUTUNION(
                ki=KEYBDINPUT(
                    wVk=0,
                    wScan=code_unit,
                    dwFlags=KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
                    time=0,
                    dwExtraInfo=0,
                )
            ),
        ),
    )
    sent = user32.SendInput(2, events, ctypes.sizeof(INPUT))
    if sent != 2:
        err = ctypes.get_last_error()
        raise OSError(err, f"SendInput unicode call failed with Win32 error {err}")


def release_modifier_keys() -> None:
    for vk in (0x11, 0x12, 0x10, 0x5B, 0x5C):
        try:
            _send_vk(vk, key_up=True)
        except Exception:
            pass


class KeyboardController:
    def __init__(self, stop_event: Optional[threading.Event] = None) -> None:
        self.stop_event = stop_event or threading.Event()

    def _assert_ready(self, require_browser_focus: bool = True) -> None:
        enable_per_monitor_dpi_awareness()
        if self.stop_event.is_set():
            release_modifier_keys()
            raise InterruptedError("Keyboard action aborted by emergency stop.")
        if require_browser_focus:
            fg = get_foreground_window_info()
            validate_browser_window_focus(
                fg.process_name if fg else "",
                fg.title if fg else "",
                require_browser=True,
            )

    def type_text(
        self,
        text: str,
        *,
        char_delay_ms: int = 4,
        require_browser_focus: bool = True,
    ) -> dict[str, int]:
        validated = validate_text_payload(text)
        self._assert_ready(require_browser_focus=require_browser_focus)

        # Ensure stuck modifiers don't distort Unicode typing
        release_modifier_keys()
        delay_s = max(0.0, min(0.05, char_delay_ms / 1000.0))

        for ch in validated:
            if self.stop_event.is_set():
                release_modifier_keys()
                raise InterruptedError("Typing aborted by emergency stop.")
            if ch == "\n":
                self.press_key("enter", require_browser_focus=False)
                continue
            if ch == "\t":
                self.press_key("tab", require_browser_focus=False)
                continue
            utf16_bytes = ch.encode("utf-16-le")
            for idx in range(0, len(utf16_bytes), 2):
                unit = int.from_bytes(utf16_bytes[idx : idx + 2], "little")
                _send_unicode_unit(unit)
            if delay_s > 0:
                time.sleep(delay_s)

        return {"typedLength": len(validated)}

    def press_key(
        self,
        key: str,
        *,
        modifiers: Optional[Iterable[str]] = None,
        require_browser_focus: bool = True,
    ) -> dict[str, object]:
        self._assert_ready(require_browser_focus=require_browser_focus)
        combo = list(modifiers or []) + [key]
        validated = validate_hotkey_combo(combo)
        return self.hotkey(validated, require_browser_focus=False)

    def hotkey(
        self,
        keys: Iterable[str],
        *,
        require_browser_focus: bool = True,
    ) -> dict[str, object]:
        self._assert_ready(require_browser_focus=require_browser_focus)
        combo = validate_hotkey_combo(keys)
        vks = [resolve_virtual_key(k) for k in combo]
        pressed: list[int] = []
        try:
            for vk in vks:
                if self.stop_event.is_set():
                    raise InterruptedError("Key sequence aborted by emergency stop.")
                _send_vk(vk, key_up=False)
                pressed.append(vk)
                time.sleep(0.015)
        finally:
            for vk in reversed(pressed):
                try:
                    _send_vk(vk, key_up=True)
                except Exception:
                    pass
            release_modifier_keys()
        return {"keys": combo}
