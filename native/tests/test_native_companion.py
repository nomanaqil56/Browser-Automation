from __future__ import annotations

import ctypes
import io
import os
import subprocess
import sys
import unittest
from unittest.mock import patch

from PIL import Image

from native.companion.companion import NativeComputerUseCompanion, serve_stdio
from native.companion.protocol import read_native_message, write_native_message
from native.input_controller.keyboard import VK_MAP, release_modifier_keys, resolve_virtual_key
from native.input_controller.mouse import INPUT, _to_absolute_virtual
from native.screen_capture.window_manager import get_virtual_desktop_bounds
from native.security.policy import (
    SecurityViolationError,
    VirtualDesktopBounds,
    sanitize_log_payload,
    validate_browser_window_focus,
    validate_hotkey_combo,
    validate_screen_point,
    validate_text_payload,
)


class NativeCompanionTests(unittest.TestCase):
    def test_win32_struct_layout_and_coordinate_normalization(self) -> None:
        if ctypes.sizeof(ctypes.c_void_p) == 8:
            self.assertEqual(ctypes.sizeof(INPUT), 40)
        desktop = VirtualDesktopBounds(left=-1920, top=0, width=4480, height=1600)
        nx, ny = _to_absolute_virtual(-1920, 0, desktop)
        self.assertEqual((nx, ny), (0, 0))
        nx2, ny2 = _to_absolute_virtual(2559, 1599, desktop)
        self.assertEqual((nx2, ny2), (65535, 65535))

    def test_security_bounds_focus_guard_and_secret_redaction(self) -> None:
        desktop = VirtualDesktopBounds(left=0, top=0, width=2560, height=1600)
        win = VirtualDesktopBounds(left=100, top=100, width=1000, height=800)

        self.assertEqual(validate_screen_point(500, 400, desktop, win), (500, 400))

        with self.assertRaises(SecurityViolationError):
            validate_screen_point(3000, 400, desktop, win)

        with self.assertRaises(SecurityViolationError):
            validate_screen_point(50, 400, desktop, win)

        with self.assertRaises(SecurityViolationError) as ctx:
            validate_browser_window_focus("code.exe", "Visual Studio Code", require_browser=True)
        self.assertEqual(ctx.exception.code, "FOCUS_LOST_UNRELATED_WINDOW")

        validate_browser_window_focus("chrome.exe", "Wikipedia - Google Chrome", require_browser=True)

        with self.assertRaises(SecurityViolationError):
            validate_hotkey_combo(["alt", "f4"])

        with self.assertRaises(SecurityViolationError):
            validate_hotkey_combo(["win", "r"])

        self.assertEqual(validate_text_payload("hello"), "hello")

        redacted = sanitize_log_payload({
            "text": "MySuperSecretPassword!",
            "secret": True,
            "dataUrl": "data:image/jpeg;base64,abc123",
        })
        self.assertEqual(redacted["text"], "[REDACTED_SECRET]")
        self.assertIn("<image:", str(redacted["dataUrl"]))

    def test_key_resolution_and_stdio_framing_roundtrip(self) -> None:
        self.assertEqual(resolve_virtual_key("Enter"), VK_MAP["enter"])
        self.assertEqual(resolve_virtual_key("Ctrl"), VK_MAP["ctrl"])
        self.assertEqual(resolve_virtual_key("a"), ord("A"))

        buf = io.BytesIO()
        write_native_message(buf, {"requestId": "r1", "command": "ping"})
        buf.seek(0)
        decoded = read_native_message(buf)
        self.assertEqual(decoded, {"requestId": "r1", "command": "ping"})

        # In-memory stdio server loop handles ping + blocks unknown commands safely
        in_stream = io.BytesIO()
        out_stream = io.BytesIO()
        write_native_message(in_stream, {"requestId": "r-ping", "command": "ping"})
        write_native_message(in_stream, {"requestId": "r-bad", "command": "execute_shell"})
        in_stream.seek(0)

        rc = serve_stdio(in_stream, out_stream)
        self.assertEqual(rc, 0)
        out_stream.seek(0)
        r1 = read_native_message(out_stream)
        r2 = read_native_message(out_stream)
        self.assertTrue(r1["ok"])
        self.assertEqual(r1["data"]["version"], "3.0.0")
        self.assertFalse(r2["ok"])
        self.assertEqual(r2["error"]["code"], "UNSUPPORTED_COMMAND")

    def test_real_windows_subprocess_capture_capabilities_and_emergency_stop(self) -> None:
        repo_root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
        proc = subprocess.Popen(
            [sys.executable, "-u", "-m", "native.companion.companion"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            cwd=repo_root,
        )
        assert proc.stdin is not None and proc.stdout is not None
        try:
            write_native_message(proc.stdin, {"requestId": "sub-1", "command": "get_capabilities"})
            cap_res = read_native_message(proc.stdout)
            self.assertTrue(cap_res["ok"])
            self.assertGreater(cap_res["data"]["virtualDesktop"]["width"], 0)

            write_native_message(
                proc.stdin,
                {
                    "requestId": "sub-2",
                    "command": "capture_screen",
                    "params": {"scope": "desktop", "maxWidth": 1024, "format": "jpeg", "quality": 75},
                },
            )
            shot_res = read_native_message(proc.stdout)
            if shot_res["ok"]:
                shot = shot_res["data"]
                self.assertTrue(shot["dataUrl"].startswith("data:image/jpeg;base64,"))
                self.assertLessEqual(shot["imageWidth"], 1024)
                self.assertGreater(shot["imageHeight"], 0)
                self.assertLess(shot["byteLength"], 950_000)
            else:
                # In non-interactive / locked Windows desktops, GDI denies BitBlt honestly
                self.assertEqual(shot_res["error"]["code"], "SCREEN_CAPTURE_UNAVAILABLE")

            # Verify compression, downscaling, and screen-bound metadata using synthetic desktop image
            comp_mock = NativeComputerUseCompanion()
            synthetic = Image.new("RGB", (2560, 1600), color=(24, 24, 27))
            with patch("native.screen_capture.capture.ImageGrab.grab", return_value=synthetic):
                cap = comp_mock.dispatch({
                    "requestId": "mock-cap",
                    "command": "capture_screen",
                    "params": {"scope": "desktop", "maxWidth": 1280, "format": "jpeg", "quality": 80},
                })
            self.assertTrue(cap["ok"])
            self.assertEqual(cap["data"]["imageWidth"], 1280)
            self.assertEqual(cap["data"]["imageHeight"], 800)
            self.assertTrue(cap["data"]["dataUrl"].startswith("data:image/jpeg;base64,"))
            self.assertLess(cap["data"]["byteLength"], 950_000)

            # Out-of-bounds click rejected safely without touching mouse hardware
            bounds = get_virtual_desktop_bounds()
            write_native_message(
                proc.stdin,
                {
                    "requestId": "sub-3",
                    "command": "click",
                    "params": {
                        "x": bounds.left + bounds.width + 500,
                        "y": bounds.top + 100,
                        "requireBrowserFocus": False,
                    },
                },
            )
            oob_res = read_native_message(proc.stdout)
            self.assertFalse(oob_res["ok"])
            self.assertEqual(oob_res["error"]["code"], "COORDINATES_OUT_OF_BOUNDS")

            write_native_message(proc.stdin, {"requestId": "sub-4", "command": "emergency_stop"})
            stop_res = read_native_message(proc.stdout)
            self.assertTrue(stop_res["ok"])
            self.assertTrue(stop_res["data"]["stopped"])
        finally:
            release_modifier_keys()
            proc.stdin.close()
            proc.wait(timeout=5)
            self.assertEqual(proc.returncode, 0)

        # Direct stop-event check
        comp = NativeComputerUseCompanion()
        comp.dispatch({"requestId": "s1", "command": "emergency_stop"})
        self.assertTrue(comp.stop_event.is_set())


if __name__ == "__main__":
    unittest.main()
