from __future__ import annotations

import platform
import sys
import threading
import time
from typing import Any, BinaryIO

from native.companion.protocol import (
    read_native_message,
    validate_native_request,
    write_native_message,
)
from native.input_controller.keyboard import KeyboardController, release_modifier_keys
from native.input_controller.mouse import MouseController, get_cursor_position, release_mouse_buttons
from native.screen_capture.capture import capture_screen_region
from native.screen_capture.window_manager import (
    enable_per_monitor_dpi_awareness,
    find_browser_windows,
    focus_window,
    get_foreground_window_info,
    get_virtual_desktop_bounds,
    resolve_target_browser_window,
)
from native.security.policy import SecurityViolationError, VirtualDesktopBounds

COMPANION_VERSION = "3.0.0"


class NativeComputerUseCompanion:
    """Executes validated OS-level screen capture and Win32 mouse/keyboard operations."""

    def __init__(self) -> None:
        self.stop_event = threading.Event()
        self.mouse = MouseController(stop_event=self.stop_event)
        self.keyboard = KeyboardController(stop_event=self.stop_event)

    def _window_bounds_from_params(self, params: dict[str, Any]) -> VirtualDesktopBounds | None:
        wb = params.get("targetWindowBounds")
        if not isinstance(wb, dict):
            return None
        try:
            return VirtualDesktopBounds(
                left=int(wb["left"]),
                top=int(wb["top"]),
                width=max(1, int(wb["width"])),
                height=max(1, int(wb["height"])),
            )
        except Exception:
            return None

    def dispatch(self, request: dict[str, Any]) -> dict[str, Any]:
        req_id = request.get("requestId") if isinstance(request.get("requestId"), str) else "unknown"
        try:
            req_id, command, params = validate_native_request(request)
            enable_per_monitor_dpi_awareness()

            if command in {
                "click",
                "double_click",
                "right_click",
                "drag",
                "mouse_move",
                "scroll",
                "type_text",
                "press_key",
                "hotkey",
            }:
                # Clear stale emergency stop flag only when not mid-abort; caller starts fresh action
                self.stop_event.clear()

            if command == "ping":
                fg = get_foreground_window_info()
                return {
                    "ok": True,
                    "requestId": req_id,
                    "data": {
                        "alive": True,
                        "version": COMPANION_VERSION,
                        "platform": platform.system(),
                        "timestamp": int(time.time() * 1000),
                        "foregroundWindow": fg.to_dict() if fg else None,
                    },
                }

            if command == "get_capabilities":
                desktop = get_virtual_desktop_bounds()
                fg = get_foreground_window_info()
                cx, cy = get_cursor_position()
                return {
                    "ok": True,
                    "requestId": req_id,
                    "data": {
                        "version": COMPANION_VERSION,
                        "os": platform.platform(),
                        "python": platform.python_version(),
                        "virtualDesktop": {
                            "left": desktop.left,
                            "top": desktop.top,
                            "width": desktop.width,
                            "height": desktop.height,
                        },
                        "cursor": {"x": cx, "y": cy},
                        "foregroundWindow": fg.to_dict() if fg else None,
                        "browserWindows": [w.to_dict() for w in find_browser_windows()],
                        "capabilities": [
                            "capture_screen",
                            "focus_browser_window",
                            "mouse_move",
                            "click",
                            "double_click",
                            "right_click",
                            "drag",
                            "scroll",
                            "type_text",
                            "press_key",
                            "hotkey",
                            "emergency_stop",
                        ],
                    },
                }

            if command == "focus_browser_window":
                title_hint = params.get("titleHint") if isinstance(params.get("titleHint"), str) else None
                target = resolve_target_browser_window(title_hint)
                if target is None:
                    raise SecurityViolationError(
                        "BROWSER_WINDOW_NOT_FOUND",
                        "No open Chrome, Edge, or Brave window could be located.",
                    )
                focused = focus_window(target.hwnd)
                time.sleep(0.08)
                fg = get_foreground_window_info()
                return {
                    "ok": bool(focused or (fg and fg.is_browser)),
                    "requestId": req_id,
                    "data": {
                        "focused": bool(focused or (fg and fg.is_browser)),
                        "window": (fg or target).to_dict(),
                    },
                }

            if command == "capture_screen":
                scope = str(params.get("scope") or "browser_window")
                max_width = int(params.get("maxWidth") or 1280)
                quality = int(params.get("quality") or 82)
                fmt = str(params.get("format") or "jpeg")
                title_hint = params.get("titleHint") if isinstance(params.get("titleHint"), str) else None
                cap = capture_screen_region(
                    scope=scope,
                    max_width=max(480, min(2560, max_width)),
                    image_format=fmt,
                    quality=quality,
                    title_hint=title_hint,
                )
                return {"ok": True, "requestId": req_id, "data": cap}

            req_focus = bool(params.get("requireBrowserFocus", True))
            win_bounds = self._window_bounds_from_params(params)

            if command == "mouse_move":
                res = self.mouse.move_to(
                    params.get("x"),
                    params.get("y"),
                    require_browser_focus=req_focus,
                    target_window_bounds=win_bounds,
                )
                return {"ok": True, "requestId": req_id, "data": res}

            if command == "click":
                button = str(params.get("button") or "left")
                res = self.mouse.click(
                    params.get("x"),
                    params.get("y"),
                    button=button,
                    clicks=1,
                    require_browser_focus=req_focus,
                    target_window_bounds=win_bounds,
                )
                return {"ok": True, "requestId": req_id, "data": res}

            if command == "double_click":
                res = self.mouse.click(
                    params.get("x"),
                    params.get("y"),
                    button="left",
                    clicks=2,
                    require_browser_focus=req_focus,
                    target_window_bounds=win_bounds,
                )
                return {"ok": True, "requestId": req_id, "data": res}

            if command == "right_click":
                res = self.mouse.click(
                    params.get("x"),
                    params.get("y"),
                    button="right",
                    clicks=1,
                    require_browser_focus=req_focus,
                    target_window_bounds=win_bounds,
                )
                return {"ok": True, "requestId": req_id, "data": res}

            if command == "drag":
                res = self.mouse.drag(
                    params.get("startX"),
                    params.get("startY"),
                    params.get("endX"),
                    params.get("endY"),
                    require_browser_focus=req_focus,
                    target_window_bounds=win_bounds,
                )
                return {"ok": True, "requestId": req_id, "data": res}

            if command == "scroll":
                res = self.mouse.scroll(
                    x=params.get("x"),
                    y=params.get("y"),
                    delta_y=int(params.get("deltaY") or 0),
                    delta_x=int(params.get("deltaX") or 0),
                    require_browser_focus=req_focus,
                    target_window_bounds=win_bounds,
                )
                return {"ok": True, "requestId": req_id, "data": res}

            if command == "type_text":
                res = self.keyboard.type_text(
                    params.get("text"),
                    char_delay_ms=int(params.get("charDelayMs") or 4),
                    require_browser_focus=req_focus,
                )
                return {"ok": True, "requestId": req_id, "data": res}

            if command == "press_key":
                key = str(params.get("key") or "")
                mods = params.get("modifiers") if isinstance(params.get("modifiers"), list) else []
                res = self.keyboard.press_key(
                    key,
                    modifiers=mods,
                    require_browser_focus=req_focus,
                )
                return {"ok": True, "requestId": req_id, "data": res}

            if command == "hotkey":
                keys = params.get("keys") if isinstance(params.get("keys"), list) else []
                res = self.keyboard.hotkey(keys, require_browser_focus=req_focus)
                return {"ok": True, "requestId": req_id, "data": res}

            if command in {"release_all", "emergency_stop"}:
                self.stop_event.set()
                release_mouse_buttons()
                release_modifier_keys()
                return {
                    "ok": True,
                    "requestId": req_id,
                    "data": {"stopped": command == "emergency_stop", "released": True},
                }

            raise SecurityViolationError("UNSUPPORTED_COMMAND", f"Unknown command: {command}")

        except SecurityViolationError as exc:
            return {
                "ok": False,
                "requestId": req_id,
                "error": {
                    "category": "VALIDATION",
                    "code": exc.code,
                    "message": exc.message,
                    "recoverable": True,
                },
            }
        except InterruptedError as exc:
            return {
                "ok": False,
                "requestId": req_id,
                "error": {
                    "category": "AGENT",
                    "code": "REQUEST_CANCELLED",
                    "message": str(exc),
                    "recoverable": True,
                },
            }
        except Exception as exc:
            release_mouse_buttons()
            release_modifier_keys()
            return {
                "ok": False,
                "requestId": req_id,
                "error": {
                    "category": "BROWSER",
                    "code": "NATIVE_EXECUTION_FAILED",
                    "message": str(exc),
                    "recoverable": True,
                },
            }


def serve_stdio(
    in_stream: BinaryIO | None = None,
    out_stream: BinaryIO | None = None,
) -> int:
    stdin = in_stream or sys.stdin.buffer
    stdout = out_stream or sys.stdout.buffer
    companion = NativeComputerUseCompanion()

    while True:
        try:
            msg = read_native_message(stdin)
            if msg is None:
                return 0
            response = companion.dispatch(msg)
            write_native_message(stdout, response)
        except EOFError:
            return 0
        except Exception as exc:
            write_native_message(
                stdout,
                {
                    "ok": False,
                    "requestId": "protocol",
                    "error": {
                        "category": "VALIDATION",
                        "code": "NATIVE_PROTOCOL_ERROR",
                        "message": str(exc),
                        "recoverable": False,
                    },
                },
            )
            return 1


if __name__ == "__main__":
    raise SystemExit(serve_stdio())
