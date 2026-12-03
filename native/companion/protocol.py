from __future__ import annotations

import json
import struct
from typing import Any, BinaryIO

from native.security.policy import SecurityViolationError, validate_command_type

MAX_NATIVE_MESSAGE_BYTES = 4 * 1024 * 1024


def read_native_message(stream: BinaryIO) -> dict[str, Any] | None:
    raw_len = stream.read(4)
    if not raw_len:
        return None
    if len(raw_len) < 4:
        raise EOFError("Truncated Native Messaging length prefix.")
    msg_len = struct.unpack("<I", raw_len)[0]
    if msg_len == 0 or msg_len > MAX_NATIVE_MESSAGE_BYTES:
        raise ValueError(f"Invalid Native Messaging frame length: {msg_len}")
    payload = stream.read(msg_len)
    if len(payload) < msg_len:
        raise EOFError("Truncated Native Messaging payload.")
    decoded = json.loads(payload.decode("utf-8"))
    if not isinstance(decoded, dict):
        raise ValueError("Native Messaging payload must be a JSON object.")
    return decoded


def write_native_message(stream: BinaryIO, payload: dict[str, Any]) -> None:
    encoded = json.dumps(payload, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    header = struct.pack("<I", len(encoded))
    stream.write(header)
    stream.write(encoded)
    stream.flush()


def validate_native_request(msg: dict[str, Any]) -> tuple[str, str, dict[str, Any]]:
    req_id = msg.get("requestId")
    if not isinstance(req_id, str) or not req_id.strip():
        raise SecurityViolationError("INVALID_REQUEST", "requestId must be a non-empty string.")
    command = validate_command_type(msg.get("command"))
    params = msg.get("params")
    if params is None:
        params = {}
    if not isinstance(params, dict):
        raise SecurityViolationError("INVALID_PAYLOAD", "params must be a JSON object.")
    return req_id, command, params
