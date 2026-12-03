from __future__ import annotations

import base64
import ctypes
from ctypes import wintypes
import io
import time
from typing import Any

from PIL import Image, ImageGrab

from native.screen_capture.window_manager import (
    WindowInfo,
    enable_per_monitor_dpi_awareness,
    get_foreground_window_info,
    get_virtual_desktop_bounds,
    resolve_target_browser_window,
)
from native.security.policy import SecurityViolationError

_user32 = ctypes.WinDLL("user32", use_last_error=True)
_gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)

_user32.GetWindowDC.argtypes = [wintypes.HWND]
_user32.GetWindowDC.restype = wintypes.HDC
_user32.ReleaseDC.argtypes = [wintypes.HWND, wintypes.HDC]
_user32.ReleaseDC.restype = ctypes.c_int
_user32.PrintWindow.argtypes = [wintypes.HWND, wintypes.HDC, wintypes.UINT]
_user32.PrintWindow.restype = wintypes.BOOL
_gdi32.CreateCompatibleDC.argtypes = [wintypes.HDC]
_gdi32.CreateCompatibleDC.restype = wintypes.HDC
_gdi32.CreateCompatibleBitmap.argtypes = [wintypes.HDC, ctypes.c_int, ctypes.c_int]
_gdi32.CreateCompatibleBitmap.restype = wintypes.HBITMAP
_gdi32.SelectObject.argtypes = [wintypes.HDC, wintypes.HGDIOBJ]
_gdi32.SelectObject.restype = wintypes.HGDIOBJ
_gdi32.DeleteObject.argtypes = [wintypes.HGDIOBJ]
_gdi32.DeleteObject.restype = wintypes.BOOL
_gdi32.DeleteDC.argtypes = [wintypes.HDC]
_gdi32.DeleteDC.restype = wintypes.BOOL
_gdi32.GetDIBits.argtypes = [
    wintypes.HDC,
    wintypes.HBITMAP,
    wintypes.UINT,
    wintypes.UINT,
    ctypes.c_void_p,
    ctypes.c_void_p,
    wintypes.UINT,
]
_gdi32.GetDIBits.restype = ctypes.c_int

PW_RENDERFULLCONTENT = 0x00000002
BI_RGB = 0
DIB_RGB_COLORS = 0


class _BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [
        ("biSize", wintypes.DWORD),
        ("biWidth", wintypes.LONG),
        ("biHeight", wintypes.LONG),
        ("biPlanes", wintypes.WORD),
        ("biBitCount", wintypes.WORD),
        ("biCompression", wintypes.DWORD),
        ("biSizeImage", wintypes.DWORD),
        ("biXPelsPerMeter", wintypes.LONG),
        ("biYPelsPerMeter", wintypes.LONG),
        ("biClrUsed", wintypes.DWORD),
        ("biClrImportant", wintypes.DWORD),
    ]


class _BITMAPINFO(ctypes.Structure):
    _fields_ = [
        ("bmiHeader", _BITMAPINFOHEADER),
        ("bmiColors", wintypes.DWORD * 3),
    ]


def _capture_hwnd_printwindow(hwnd: int, width: int, height: int) -> Image.Image | None:
    if width <= 0 or height <= 0 or not hwnd:
        return None
    hwnd_dc = _user32.GetWindowDC(wintypes.HWND(hwnd))
    if not hwnd_dc:
        return None
    mem_dc = _gdi32.CreateCompatibleDC(hwnd_dc)
    if not mem_dc:
        _user32.ReleaseDC(wintypes.HWND(hwnd), hwnd_dc)
        return None
    bitmap = _gdi32.CreateCompatibleBitmap(hwnd_dc, width, height)
    if not bitmap:
        _gdi32.DeleteDC(mem_dc)
        _user32.ReleaseDC(wintypes.HWND(hwnd), hwnd_dc)
        return None

    old_obj = _gdi32.SelectObject(mem_dc, bitmap)
    try:
        ok = _user32.PrintWindow(wintypes.HWND(hwnd), mem_dc, PW_RENDERFULLCONTENT)
        if not ok:
            ok = _user32.PrintWindow(wintypes.HWND(hwnd), mem_dc, 0)
        if not ok:
            return None

        bmi = _BITMAPINFO()
        bmi.bmiHeader.biSize = ctypes.sizeof(_BITMAPINFOHEADER)
        bmi.bmiHeader.biWidth = width
        bmi.bmiHeader.biHeight = -height
        bmi.bmiHeader.biPlanes = 1
        bmi.bmiHeader.biBitCount = 32
        bmi.bmiHeader.biCompression = BI_RGB
        buf = ctypes.create_string_buffer(width * height * 4)
        rows = _gdi32.GetDIBits(
            mem_dc,
            bitmap,
            0,
            height,
            buf,
            ctypes.byref(bmi),
            DIB_RGB_COLORS,
        )
        if rows <= 0:
            return None
        return Image.frombuffer("RGBA", (width, height), buf.raw, "raw", "BGRA", 0, 1).convert("RGB")
    finally:
        if old_obj:
            _gdi32.SelectObject(mem_dc, old_obj)
        _gdi32.DeleteObject(bitmap)
        _gdi32.DeleteDC(mem_dc)
        _user32.ReleaseDC(wintypes.HWND(hwnd), hwnd_dc)


def capture_screen_region(
    *,
    scope: str = "browser_window",
    max_width: int = 1280,
    image_format: str = "jpeg",
    quality: int = 82,
    title_hint: str | None = None,
) -> dict[str, Any]:
    """Capture the active browser window or virtual desktop with exact coordinate mapping metadata."""
    enable_per_monitor_dpi_awareness()
    desktop = get_virtual_desktop_bounds()
    fg = get_foreground_window_info()
    target_win: WindowInfo | None = None

    if scope == "browser_window":
        target_win = resolve_target_browser_window(title_hint)

    raw_img: Image.Image | None = None
    used_scope = "desktop"

    if target_win is not None:
        cap_left = max(desktop.left, target_win.left)
        cap_top = max(desktop.top, target_win.top)
        cap_right = min(desktop.right, target_win.left + target_win.width)
        cap_bottom = min(desktop.bottom, target_win.top + target_win.height)
        if cap_right - cap_left > 50 and cap_bottom - cap_top > 50:
            bbox = (cap_left, cap_top, cap_right, cap_bottom)
            used_scope = "browser_window"
            try:
                raw_img = ImageGrab.grab(bbox=bbox, all_screens=True)
            except OSError:
                raw_img = _capture_hwnd_printwindow(
                    target_win.hwnd, cap_right - cap_left, cap_bottom - cap_top
                )
        else:
            bbox = (desktop.left, desktop.top, desktop.right, desktop.bottom)
            used_scope = "desktop"
    else:
        bbox = (desktop.left, desktop.top, desktop.right, desktop.bottom)
        used_scope = "desktop"

    if raw_img is None:
        try:
            raw_img = ImageGrab.grab(bbox=bbox, all_screens=True)
        except OSError as exc:
            if target_win is not None:
                raw_img = _capture_hwnd_printwindow(target_win.hwnd, target_win.width, target_win.height)
            if raw_img is None:
                raise SecurityViolationError(
                    "SCREEN_CAPTURE_UNAVAILABLE",
                    f"Screen capture unavailable in current desktop session ({exc}). Ensure screen is unlocked and running interactively.",
                ) from exc

    orig_w, orig_h = raw_img.size
    capture_left, capture_top, capture_right, capture_bottom = bbox
    capture_w = max(1, capture_right - capture_left)
    capture_h = max(1, capture_bottom - capture_top)

    out_img = raw_img
    if max_width > 0 and orig_w > max_width:
        ratio = max_width / float(orig_w)
        new_h = max(1, int(round(orig_h * ratio)))
        out_img = raw_img.resize((max_width, new_h), Image.Resampling.LANCZOS)

    img_w, img_h = out_img.size
    fmt = "PNG" if image_format.lower() == "png" else "JPEG"
    buf = io.BytesIO()
    if fmt == "JPEG":
        if out_img.mode != "RGB":
            out_img = out_img.convert("RGB")
        out_img.save(buf, format="JPEG", quality=max(40, min(95, quality)), optimize=True)
        mime = "image/jpeg"
    else:
        out_img.save(buf, format="PNG", optimize=True)
        mime = "image/png"

    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    data_url = f"data:{mime};base64,{encoded}"

    return {
        "ok": True,
        "scope": used_scope,
        "mimeType": mime,
        "dataUrl": data_url,
        "byteLength": len(buf.getvalue()),
        "imageWidth": img_w,
        "imageHeight": img_h,
        "screenLeft": capture_left,
        "screenTop": capture_top,
        "screenWidth": capture_w,
        "screenHeight": capture_h,
        "dpiScale": target_win.scale_factor if target_win else (fg.scale_factor if fg else 1.0),
        "virtualDesktop": {
            "left": desktop.left,
            "top": desktop.top,
            "width": desktop.width,
            "height": desktop.height,
        },
        "window": (target_win.to_dict() if target_win else (fg.to_dict() if fg else None)),
        "capturedAt": int(time.time() * 1000),
    }
