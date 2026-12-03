from __future__ import annotations

import ctypes
from ctypes import wintypes
import threading
import time
from typing import Optional

from native.screen_capture.window_manager import (
    enable_per_monitor_dpi_awareness,
    get_foreground_window_info,
    get_virtual_desktop_bounds,
)
from native.security.policy import (
    VirtualDesktopBounds,
    validate_browser_window_focus,
    validate_screen_point,
)

user32 = ctypes.WinDLL("user32", use_last_error=True)

INPUT_MOUSE = 0
MOUSEEVENTF_MOVE = 0x0001
MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004
MOUSEEVENTF_RIGHTDOWN = 0x0008
MOUSEEVENTF_RIGHTUP = 0x0010
MOUSEEVENTF_MIDDLEDOWN = 0x0020
MOUSEEVENTF_MIDDLEUP = 0x0040
MOUSEEVENTF_WHEEL = 0x0800
MOUSEEVENTF_HWHEEL = 0x1000
MOUSEEVENTF_ABSOLUTE = 0x8000
MOUSEEVENTF_VIRTUALDESK = 0x4000

WHEEL_DELTA = 120
ULONG_PTR = ctypes.c_size_t


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ("dx", wintypes.LONG),
        ("dy", wintypes.LONG),
        ("mouseData", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ULONG_PTR),
    ]


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [
        ("wVk", wintypes.WORD),
        ("wScan", wintypes.WORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ULONG_PTR),
    ]


class HARDWAREINPUT(ctypes.Structure):
    _fields_ = [
        ("uMsg", wintypes.DWORD),
        ("wParamL", wintypes.WORD),
        ("wParamH", wintypes.WORD),
    ]


class _INPUTUNION(ctypes.Union):
    _fields_ = [
        ("mi", MOUSEINPUT),
        ("ki", KEYBDINPUT),
        ("hi", HARDWAREINPUT),
    ]


class INPUT(ctypes.Structure):
    _fields_ = [
        ("type", wintypes.DWORD),
        ("union", _INPUTUNION),
    ]


class POINT(ctypes.Structure):
    _fields_ = [("x", wintypes.LONG), ("y", wintypes.LONG)]


def _send_mouse_event(
    dx: int,
    dy: int,
    flags: int,
    mouse_data: int = 0,
) -> None:
    inp = INPUT(
        type=INPUT_MOUSE,
        union=_INPUTUNION(
            mi=MOUSEINPUT(
                dx=dx,
                dy=dy,
                mouseData=wintypes.DWORD(mouse_data & 0xFFFFFFFF),
                dwFlags=flags,
                time=0,
                dwExtraInfo=0,
            )
        ),
    )
    sent = user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(INPUT))
    if sent != 1:
        err = ctypes.get_last_error()
        raise OSError(err, f"SendInput mouse call failed with Win32 error {err}")


def _to_absolute_virtual(x: int, y: int, desktop: VirtualDesktopBounds) -> tuple[int, int]:
    nx = int(round(((x - desktop.left) * 65535.0) / max(1, desktop.width - 1)))
    ny = int(round(((y - desktop.top) * 65535.0) / max(1, desktop.height - 1)))
    nx = max(0, min(65535, nx))
    ny = max(0, min(65535, ny))
    return nx, ny


def get_cursor_position() -> tuple[int, int]:
    enable_per_monitor_dpi_awareness()
    pt = POINT()
    user32.GetCursorPos(ctypes.byref(pt))
    return int(pt.x), int(pt.y)


def release_mouse_buttons() -> None:
    try:
        _send_mouse_event(0, 0, MOUSEEVENTF_LEFTUP)
        _send_mouse_event(0, 0, MOUSEEVENTF_RIGHTUP)
        _send_mouse_event(0, 0, MOUSEEVENTF_MIDDLEUP)
    except Exception:
        pass


class MouseController:
    def __init__(self, stop_event: Optional[threading.Event] = None) -> None:
        self.stop_event = stop_event or threading.Event()

    def _assert_not_stopped(self) -> None:
        if self.stop_event.is_set():
            release_mouse_buttons()
            raise InterruptedError("Mouse action aborted by emergency stop.")

    def _prepare_target(
        self,
        x: float,
        y: float,
        *,
        require_browser_focus: bool = True,
        target_window_bounds: Optional[VirtualDesktopBounds] = None,
    ) -> tuple[int, int, VirtualDesktopBounds]:
        enable_per_monitor_dpi_awareness()
        self._assert_not_stopped()
        desktop = get_virtual_desktop_bounds()
        fg = get_foreground_window_info()
        if require_browser_focus:
            validate_browser_window_focus(
                fg.process_name if fg else "",
                fg.title if fg else "",
                require_browser=True,
            )
        ix, iy = validate_screen_point(x, y, desktop, target_window_bounds)
        return ix, iy, desktop

    def move_to(
        self,
        x: float,
        y: float,
        *,
        steps: int = 8,
        require_browser_focus: bool = True,
        target_window_bounds: Optional[VirtualDesktopBounds] = None,
    ) -> dict[str, int]:
        tx, ty, desktop = self._prepare_target(
            x,
            y,
            require_browser_focus=require_browser_focus,
            target_window_bounds=target_window_bounds,
        )
        sx, sy = get_cursor_position()
        step_count = max(1, min(20, steps))
        for i in range(1, step_count + 1):
            self._assert_not_stopped()
            t = i / float(step_count)
            cx = int(round(sx + (tx - sx) * t))
            cy = int(round(sy + (ty - sy) * t))
            nx, ny = _to_absolute_virtual(cx, cy, desktop)
            _send_mouse_event(nx, ny, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK)
            if step_count > 1:
                time.sleep(0.004)
        return {"x": tx, "y": ty}

    def click(
        self,
        x: float,
        y: float,
        *,
        button: str = "left",
        clicks: int = 1,
        require_browser_focus: bool = True,
        target_window_bounds: Optional[VirtualDesktopBounds] = None,
    ) -> dict[str, object]:
        pos = self.move_to(
            x,
            y,
            require_browser_focus=require_browser_focus,
            target_window_bounds=target_window_bounds,
        )
        down_flag, up_flag = (
            (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP)
            if button == "right"
            else (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP)
            if button == "middle"
            else (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP)
        )
        count = max(1, min(3, clicks))
        try:
            for idx in range(count):
                self._assert_not_stopped()
                _send_mouse_event(0, 0, down_flag)
                time.sleep(0.025)
                _send_mouse_event(0, 0, up_flag)
                if idx < count - 1:
                    time.sleep(0.05)
        finally:
            release_mouse_buttons()
        return {"x": pos["x"], "y": pos["y"], "button": button, "clicks": count}

    def drag(
        self,
        start_x: float,
        start_y: float,
        end_x: float,
        end_y: float,
        *,
        require_browser_focus: bool = True,
        target_window_bounds: Optional[VirtualDesktopBounds] = None,
    ) -> dict[str, int]:
        start_pos = self.move_to(
            start_x,
            start_y,
            require_browser_focus=require_browser_focus,
            target_window_bounds=target_window_bounds,
        )
        end_tx, end_ty, desktop = self._prepare_target(
            end_x,
            end_y,
            require_browser_focus=require_browser_focus,
            target_window_bounds=target_window_bounds,
        )
        try:
            _send_mouse_event(0, 0, MOUSEEVENTF_LEFTDOWN)
            time.sleep(0.04)
            steps = 12
            for i in range(1, steps + 1):
                self._assert_not_stopped()
                t = i / float(steps)
                cx = int(round(start_pos["x"] + (end_tx - start_pos["x"]) * t))
                cy = int(round(start_pos["y"] + (end_ty - start_pos["y"]) * t))
                nx, ny = _to_absolute_virtual(cx, cy, desktop)
                _send_mouse_event(
                    nx, ny, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK
                )
                time.sleep(0.008)
        finally:
            release_mouse_buttons()
        return {"startX": start_pos["x"], "startY": start_pos["y"], "endX": end_tx, "endY": end_ty}

    def scroll(
        self,
        *,
        x: Optional[float] = None,
        y: Optional[float] = None,
        delta_y: int = 0,
        delta_x: int = 0,
        require_browser_focus: bool = True,
        target_window_bounds: Optional[VirtualDesktopBounds] = None,
    ) -> dict[str, int]:
        enable_per_monitor_dpi_awareness()
        self._assert_not_stopped()
        fg = get_foreground_window_info()
        if require_browser_focus:
            validate_browser_window_focus(
                fg.process_name if fg else "",
                fg.title if fg else "",
                require_browser=True,
            )
        if x is not None and y is not None:
            self.move_to(
                x,
                y,
                steps=4,
                require_browser_focus=require_browser_focus,
                target_window_bounds=target_window_bounds,
            )
        if delta_y != 0:
            # Standard Win32: positive wheel_delta scrolls UP, negative scrolls DOWN.
            # Web delta_y > 0 means scroll DOWN -> negate for Windows WHEEL_DELTA.
            win_delta_y = int(round(-delta_y))
            _send_mouse_event(0, 0, MOUSEEVENTF_WHEEL, mouse_data=win_delta_y)
        if delta_x != 0:
            _send_mouse_event(0, 0, MOUSEEVENTF_HWHEEL, mouse_data=int(round(delta_x)))
        time.sleep(0.05)
        return {"deltaX": int(delta_x), "deltaY": int(delta_y)}
