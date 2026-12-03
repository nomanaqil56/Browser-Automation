from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Any, Iterable

BROWSER_PROCESS_NAMES = frozenset({
    "chrome.exe",
    "msedge.exe",
    "brave.exe",
    "chromium.exe",
})

ALLOWED_ACTIONS = frozenset({
    "ping",
    "get_capabilities",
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
    "release_all",
    "emergency_stop",
})

BLOCKED_KEY_COMBOS = frozenset({
    ("alt", "f4"),
    ("ctrl", "alt", "delete"),
    ("win", "r"),
    ("ctrl", "shift", "delete"),
})


@dataclass(frozen=True)
class VirtualDesktopBounds:
    left: int
    top: int
    width: int
    height: int

    @property
    def right(self) -> int:
        return self.left + self.width

    @property
    def bottom(self) -> int:
        return self.top + self.height


class SecurityViolationError(ValueError):
    """Raised when an input action or payload violates companion safety bounds."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def validate_command_type(command: Any) -> str:
    if not isinstance(command, str) or command not in ALLOWED_ACTIONS:
        raise SecurityViolationError(
            "UNSUPPORTED_COMMAND",
            f"Rejected unknown or unsafe native command: {command!r}",
        )
    return command


def validate_screen_point(
    x: Any,
    y: Any,
    desktop: VirtualDesktopBounds,
    target_window_bounds: VirtualDesktopBounds | None = None,
) -> tuple[int, int]:
    if not isinstance(x, (int, float)) or not isinstance(y, (int, float)):
        raise SecurityViolationError("INVALID_COORDINATES", "Coordinates x and y must be numbers.")
    ix = int(round(x))
    iy = int(round(y))

    if ix < desktop.left or ix >= desktop.right or iy < desktop.top or iy >= desktop.bottom:
        raise SecurityViolationError(
            "COORDINATES_OUT_OF_BOUNDS",
            f"Coordinates ({ix}, {iy}) fall outside virtual desktop ({desktop.left},{desktop.top},{desktop.width}x{desktop.height}).",
        )

    if target_window_bounds is not None:
        if (
            ix < target_window_bounds.left
            or ix >= target_window_bounds.right
            or iy < target_window_bounds.top
            or iy >= target_window_bounds.bottom
        ):
            raise SecurityViolationError(
                "COORDINATES_OUTSIDE_TARGET_WINDOW",
                f"Coordinates ({ix}, {iy}) fall outside active browser window ({target_window_bounds.left},{target_window_bounds.top},{target_window_bounds.width}x{target_window_bounds.height}).",
            )

    return ix, iy


def validate_browser_window_focus(process_name: str, title: str, require_browser: bool = True) -> None:
    if not require_browser:
        return
    proc = (process_name or "").strip().lower()
    if proc not in BROWSER_PROCESS_NAMES:
        raise SecurityViolationError(
            "FOCUS_LOST_UNRELATED_WINDOW",
            f'Foreground window "{title}" ({process_name or "unknown"}) is not a supported browser window.',
        )


def validate_hotkey_combo(keys: Iterable[str]) -> list[str]:
    normalized = [str(k).strip().lower() for k in keys if str(k).strip()]
    if not normalized or len(normalized) > 4:
        raise SecurityViolationError("INVALID_HOTKEY", "Hotkey must contain 1 to 4 keys.")
    combo_tuple = tuple(sorted(normalized))
    for blocked in BLOCKED_KEY_COMBOS:
        if tuple(sorted(blocked)) == combo_tuple:
            raise SecurityViolationError(
                "PROHIBITED_SHORTCUT",
                f"System-level shortcut {'+'.join(normalized)} is blocked by companion safety policy.",
            )
    return normalized


def validate_text_payload(text: Any, max_len: int = 4000) -> str:
    if not isinstance(text, str):
        raise SecurityViolationError("INVALID_PAYLOAD", "Text payload must be a string.")
    if len(text) > max_len:
        raise SecurityViolationError(
            "TEXT_TOO_LONG",
            f"Text length {len(text)} exceeds maximum single-action length ({max_len}).",
        )
    return text


def sanitize_log_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """Never write secret text, image base64 blobs, or passwords to native logs."""
    redacted: dict[str, Any] = {}
    is_secret = bool(payload.get("secret") or payload.get("isSecret"))
    for k, v in payload.items():
        lk = k.lower()
        if lk in {"text"} and is_secret:
            redacted[k] = "[REDACTED_SECRET]"
        elif "password" in lk or "secret" in lk or "token" in lk:
            redacted[k] = "[REDACTED]"
        elif lk in {"dataurl", "imagebase64", "base64"} and isinstance(v, str):
            redacted[k] = f"<image:{len(v)} chars>"
        else:
            redacted[k] = v
    return redacted


def resolve_extension_origin_from_env() -> str:
    return os.environ.get("CHROME_EXTENSION_ORIGIN", "")
