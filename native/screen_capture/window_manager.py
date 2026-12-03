from __future__ import annotations

import ctypes
from ctypes import wintypes
from dataclasses import dataclass
from typing import Optional

from native.security.policy import BROWSER_PROCESS_NAMES, VirtualDesktopBounds

try:
    import psutil  # type: ignore
except ImportError:  # pragma: no cover
    psutil = None

user32 = ctypes.WinDLL("user32", use_last_error=True)
dwmapi = ctypes.WinDLL("dwmapi", use_last_error=True)
shcore = ctypes.WinDLL("shcore", use_last_error=True)

# Explicit 64-bit safe Win32 signatures to prevent handle truncation
user32.GetSystemMetrics.argtypes = [ctypes.c_int]
user32.GetSystemMetrics.restype = ctypes.c_int
user32.GetForegroundWindow.argtypes = []
user32.GetForegroundWindow.restype = wintypes.HWND
user32.IsWindow.argtypes = [wintypes.HWND]
user32.IsWindow.restype = wintypes.BOOL
user32.IsWindowVisible.argtypes = [wintypes.HWND]
user32.IsWindowVisible.restype = wintypes.BOOL
user32.IsIconic.argtypes = [wintypes.HWND]
user32.IsIconic.restype = wintypes.BOOL
user32.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
user32.GetWindowRect.restype = wintypes.BOOL
user32.GetWindowTextLengthW.argtypes = [wintypes.HWND]
user32.GetWindowTextLengthW.restype = ctypes.c_int
user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
user32.GetWindowTextW.restype = ctypes.c_int
user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
user32.GetWindowThreadProcessId.restype = wintypes.DWORD
user32.GetDpiForWindow.argtypes = [wintypes.HWND]
user32.GetDpiForWindow.restype = wintypes.UINT
user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
user32.ShowWindow.restype = wintypes.BOOL
user32.SetForegroundWindow.argtypes = [wintypes.HWND]
user32.SetForegroundWindow.restype = wintypes.BOOL
user32.SetProcessDpiAwarenessContext.argtypes = [ctypes.c_ssize_t]
user32.SetProcessDpiAwarenessContext.restype = wintypes.BOOL
dwmapi.DwmGetWindowAttribute.argtypes = [
    wintypes.HWND,
    wintypes.DWORD,
    ctypes.c_void_p,
    wintypes.DWORD,
]
dwmapi.DwmGetWindowAttribute.restype = ctypes.c_long

SM_XVIRTUALSCREEN = 76
SM_YVIRTUALSCREEN = 77
SM_CXVIRTUALSCREEN = 78
SM_CYVIRTUALSCREEN = 79
DWMWA_EXTENDED_FRAME_BOUNDS = 9
SW_RESTORE = 9

_dpi_initialized = False


def enable_per_monitor_dpi_awareness() -> None:
    global _dpi_initialized
    if _dpi_initialized:
        return
    _dpi_initialized = True
    try:
        # DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
        user32.SetProcessDpiAwarenessContext(ctypes.c_ssize_t(-4))
        return
    except Exception:
        pass
    try:
        # PROCESS_PER_MONITOR_DPI_AWARE = 2
        shcore.SetProcessDpiAwareness(2)
    except Exception:
        pass


@dataclass
class WindowInfo:
    hwnd: int
    title: str
    process_name: str
    pid: int
    left: int
    top: int
    width: int
    height: int
    dpi: int
    scale_factor: float
    is_browser: bool

    def to_bounds(self) -> VirtualDesktopBounds:
        return VirtualDesktopBounds(
            left=self.left,
            top=self.top,
            width=max(1, self.width),
            height=max(1, self.height),
        )

    def to_dict(self) -> dict[str, object]:
        return {
            "hwnd": self.hwnd,
            "title": self.title,
            "processName": self.process_name,
            "pid": self.pid,
            "left": self.left,
            "top": self.top,
            "width": self.width,
            "height": self.height,
            "dpi": self.dpi,
            "scaleFactor": round(self.scale_factor, 3),
            "isBrowser": self.is_browser,
        }


def get_virtual_desktop_bounds() -> VirtualDesktopBounds:
    enable_per_monitor_dpi_awareness()
    left = int(user32.GetSystemMetrics(SM_XVIRTUALSCREEN))
    top = int(user32.GetSystemMetrics(SM_YVIRTUALSCREEN))
    width = int(user32.GetSystemMetrics(SM_CXVIRTUALSCREEN))
    height = int(user32.GetSystemMetrics(SM_CYVIRTUALSCREEN))
    return VirtualDesktopBounds(
        left=left,
        top=top,
        width=max(1, width),
        height=max(1, height),
    )


def _get_window_rect(hwnd: int) -> tuple[int, int, int, int]:
    rect = wintypes.RECT()
    hr = dwmapi.DwmGetWindowAttribute(
        wintypes.HWND(hwnd),
        ctypes.c_uint(DWMWA_EXTENDED_FRAME_BOUNDS),
        ctypes.byref(rect),
        ctypes.sizeof(rect),
    )
    if hr != 0:
        user32.GetWindowRect(wintypes.HWND(hwnd), ctypes.byref(rect))
    return rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top


def _get_window_title(hwnd: int) -> str:
    length = user32.GetWindowTextLengthW(wintypes.HWND(hwnd))
    if length <= 0:
        return ""
    buf = ctypes.create_unicode_buffer(length + 1)
    user32.GetWindowTextW(wintypes.HWND(hwnd), buf, length + 1)
    return buf.value


def _get_window_process_info(hwnd: int) -> tuple[int, str]:
    pid = wintypes.DWORD(0)
    user32.GetWindowThreadProcessId(wintypes.HWND(hwnd), ctypes.byref(pid))
    proc_name = ""
    if pid.value and psutil is not None:
        try:
            proc_name = psutil.Process(pid.value).name()
        except Exception:
            proc_name = ""
    return int(pid.value), proc_name


def _get_window_dpi(hwnd: int) -> int:
    try:
        dpi = int(user32.GetDpiForWindow(wintypes.HWND(hwnd)))
        return dpi if dpi > 0 else 96
    except Exception:
        return 96


def inspect_window(hwnd: int) -> Optional[WindowInfo]:
    if not hwnd or not user32.IsWindow(wintypes.HWND(hwnd)):
        return None
    left, top, width, height = _get_window_rect(hwnd)
    if width <= 10 or height <= 10:
        return None
    title = _get_window_title(hwnd)
    pid, proc_name = _get_window_process_info(hwnd)
    dpi = _get_window_dpi(hwnd)
    is_browser = proc_name.strip().lower() in BROWSER_PROCESS_NAMES
    return WindowInfo(
        hwnd=int(hwnd),
        title=title,
        process_name=proc_name,
        pid=pid,
        left=left,
        top=top,
        width=width,
        height=height,
        dpi=dpi,
        scale_factor=dpi / 96.0,
        is_browser=is_browser,
    )


def get_foreground_window_info() -> Optional[WindowInfo]:
    enable_per_monitor_dpi_awareness()
    hwnd = user32.GetForegroundWindow()
    return inspect_window(int(hwnd)) if hwnd else None


def find_browser_windows() -> list[WindowInfo]:
    enable_per_monitor_dpi_awareness()
    results: list[WindowInfo] = []

    enum_proc_type = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)

    def _callback(hwnd: int, _lparam: int) -> bool:
        if not user32.IsWindowVisible(wintypes.HWND(hwnd)):
            return True
        if user32.IsIconic(wintypes.HWND(hwnd)):
            return True
        info = inspect_window(int(hwnd))
        if info and info.is_browser and info.title.strip():
            results.append(info)
        return True

    user32.EnumWindows(enum_proc_type(_callback), 0)
    return results


def focus_window(hwnd: int) -> bool:
    enable_per_monitor_dpi_awareness()
    if not hwnd or not user32.IsWindow(wintypes.HWND(hwnd)):
        return False
    if user32.IsIconic(wintypes.HWND(hwnd)):
        user32.ShowWindow(wintypes.HWND(hwnd), SW_RESTORE)
    return bool(user32.SetForegroundWindow(wintypes.HWND(hwnd)))


def resolve_target_browser_window(preferred_title_hint: str | None = None) -> Optional[WindowInfo]:
    fg = get_foreground_window_info()
    if fg and fg.is_browser:
        if not preferred_title_hint or preferred_title_hint.lower() in fg.title.lower():
            return fg
    windows = find_browser_windows()
    if preferred_title_hint:
        needle = preferred_title_hint.lower()
        for win in windows:
            if needle in win.title.lower():
                return win
    return fg if (fg and fg.is_browser) else (windows[0] if windows else None)
