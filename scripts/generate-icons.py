import os
import struct
import zlib
import math

OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "icons")
os.makedirs(OUT_DIR, exist_ok=True)


def write_png(filepath: str, width: int, height: int, rgba_bytes: bytes) -> None:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)
        raw.extend(rgba_bytes[y * stride:(y + 1) * stride])
    idat = zlib.compress(bytes(raw), level=9)

    with open(filepath, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n")
        f.write(chunk(b"IHDR", ihdr))
        f.write(chunk(b"IDAT", idat))
        f.write(chunk(b"IEND", b""))


def dist_to_segment(px: float, py: float, ax: float, ay: float, bx: float, by: float) -> float:
    dx = bx - ax
    dy = by - ay
    len_sq = dx * dx + dy * dy
    if len_sq == 0:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / len_sq))
    proj_x = ax + t * dx
    proj_y = ay + t * dy
    return math.hypot(px - proj_x, py - proj_y)


def blend(dst: tuple[float, float, float, float], src: tuple[float, float, float, float], alpha: float) -> tuple[float, float, float, float]:
    a = max(0.0, min(1.0, alpha)) * (src[3] / 255.0)
    da = dst[3] / 255.0
    out_a = a + da * (1.0 - a)
    if out_a <= 1e-6:
        return (0.0, 0.0, 0.0, 0.0)
    r = (src[0] * a + dst[0] * da * (1.0 - a)) / out_a
    g = (src[1] * a + dst[1] * da * (1.0 - a)) / out_a
    b = (src[2] * a + dst[2] * da * (1.0 - a)) / out_a
    return (r, g, b, out_a * 255.0)


def render_icon(size: int) -> bytes:
    buf = bytearray(size * size * 4)
    # Normalized coordinates [0, 1]
    corner_r = 0.22
    pad = 0.04
    stroke_w = 0.075 if size >= 32 else 0.095

    for y in range(size):
        ny = (y + 0.5) / size
        for x in range(size):
            nx = (x + 0.5) / size
            px = (0.0, 0.0, 0.0, 0.0)

            # Rounded rect SDF
            qx = abs(nx - 0.5) - (0.5 - pad - corner_r)
            qy = abs(ny - 0.5) - (0.5 - pad - corner_r)
            sdf_bg = math.hypot(max(qx, 0.0), max(qy, 0.0)) + min(max(qx, qy), 0.0) - corner_r
            aa = 1.2 / size
            bg_alpha = max(0.0, min(1.0, 0.5 - sdf_bg / aa))

            if bg_alpha > 0:
                # Subtle dark slate gradient (#0F172A -> #111827)
                t = (nx + ny) * 0.5
                bg_r = 14 + t * 8
                bg_g = 20 + t * 12
                bg_b = 34 + t * 18
                px = blend(px, (bg_r, bg_g, bg_b, 255.0), bg_alpha)

                # Inner subtle border ring
                border_dist = abs(sdf_bg + 0.02)
                border_alpha = max(0.0, min(1.0, (0.015 - border_dist) / aa + 0.5)) * bg_alpha
                if border_alpha > 0:
                    px = blend(px, (56.0, 189.0, 248.0, 95.0), border_alpha)

                # Left chevron '<' in cyan (#38BDF8)
                d_left = min(
                    dist_to_segment(nx, ny, 0.36, 0.34, 0.22, 0.50),
                    dist_to_segment(nx, ny, 0.22, 0.50, 0.36, 0.66),
                )
                left_alpha = max(0.0, min(1.0, (stroke_w * 0.5 - d_left) / aa + 0.5))
                if left_alpha > 0:
                    px = blend(px, (56.0, 189.0, 248.0, 255.0), left_alpha)

                # Right chevron '>' in cyan (#38BDF8)
                d_right = min(
                    dist_to_segment(nx, ny, 0.64, 0.34, 0.78, 0.50),
                    dist_to_segment(nx, ny, 0.78, 0.50, 0.64, 0.66),
                )
                right_alpha = max(0.0, min(1.0, (stroke_w * 0.5 - d_right) / aa + 0.5))
                if right_alpha > 0:
                    px = blend(px, (56.0, 189.0, 248.0, 255.0), right_alpha)

                # Center slash '/' in emerald (#34D399)
                d_slash = dist_to_segment(nx, ny, 0.55, 0.28, 0.45, 0.72)
                slash_alpha = max(0.0, min(1.0, (stroke_w * 0.48 - d_slash) / aa + 0.5))
                if slash_alpha > 0:
                    px = blend(px, (52.0, 211.0, 153.0, 255.0), slash_alpha)

                # AI spark dot top-right
                d_dot = math.hypot(nx - 0.76, ny - 0.24)
                dot_alpha = max(0.0, min(1.0, (0.045 - d_dot) / aa + 0.5))
                if dot_alpha > 0:
                    px = blend(px, (52.0, 211.0, 153.0, 255.0), dot_alpha)

            idx = (y * size + x) * 4
            buf[idx] = int(max(0, min(255, round(px[0]))))
            buf[idx + 1] = int(max(0, min(255, round(px[1]))))
            buf[idx + 2] = int(max(0, min(255, round(px[2]))))
            buf[idx + 3] = int(max(0, min(255, round(px[3]))))
    return bytes(buf)


if __name__ == "__main__":
    for s in (16, 32, 48, 128):
        out = os.path.join(OUT_DIR, f"icon{s}.png")
        write_png(out, s, s, render_icon(s))
        print(f"Generated {out}")
