import { CodePilotError } from '@/shared/errors';
import type { ScreenCaptureResult } from '@/shared/types';

export interface MappedScreenPoint {
  x: number;
  y: number;
  clamped: boolean;
}

/**
 * Converts Vision AI coordinates (image-space pixels, 0..1 / 0..1000 normalized,
 * or raw screen pixels) into validated Win32 physical screen coordinates using the
 * exact ScreenCaptureResult metadata produced when capturing that screenshot.
 */
export function mapVisualPointToScreen(
  point: { x: number; y: number },
  capture: ScreenCaptureResult,
  coordinateSpace: 'image' | 'screen' | 'normalized' = 'image'
): MappedScreenPoint {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new CodePilotError(
      'AGENT',
      'COORDINATE_OUT_OF_BOUNDS',
      'Visual action coordinates must be finite numbers.'
    );
  }

  const minX = capture.screenLeft;
  const minY = capture.screenTop;
  const maxX = capture.screenLeft + Math.max(1, capture.screenWidth) - 1;
  const maxY = capture.screenTop + Math.max(1, capture.screenHeight) - 1;

  let rawScreenX: number;
  let rawScreenY: number;

  if (coordinateSpace === 'screen') {
    rawScreenX = point.x;
    rawScreenY = point.y;
  } else if (coordinateSpace === 'normalized') {
    const isUnitRange = point.x >= -0.05 && point.x <= 1.05 && point.y >= -0.05 && point.y <= 1.05;
    const normX = isUnitRange ? point.x : point.x / 1000;
    const normY = isUnitRange ? point.y : point.y / 1000;
    if (normX < -0.05 || normX > 1.05 || normY < -0.05 || normY > 1.05) {
      throw new CodePilotError(
        'AGENT',
        'COORDINATE_OUT_OF_BOUNDS',
        `Normalized visual coordinate (${point.x}, ${point.y}) is outside valid screen bounds.`
      );
    }
    rawScreenX = capture.screenLeft + normX * capture.screenWidth;
    rawScreenY = capture.screenTop + normY * capture.screenHeight;
  } else {
    const imgW = Math.max(1, capture.imageWidth);
    const imgH = Math.max(1, capture.imageHeight);
    const marginX = Math.max(24, imgW * 0.05);
    const marginY = Math.max(24, imgH * 0.05);
    if (
      point.x < -marginX ||
      point.x > imgW + marginX ||
      point.y < -marginY ||
      point.y > imgH + marginY
    ) {
      throw new CodePilotError(
        'AGENT',
        'COORDINATE_OUT_OF_BOUNDS',
        `Image coordinate (${Math.round(point.x)}, ${Math.round(point.y)}) exceeds captured image bounds (${imgW}x${imgH}).`
      );
    }
    const scaleX = capture.screenWidth / imgW;
    const scaleY = capture.screenHeight / imgH;
    rawScreenX = capture.screenLeft + point.x * scaleX;
    rawScreenY = capture.screenTop + point.y * scaleY;
  }

  const roundedX = Math.round(rawScreenX);
  const roundedY = Math.round(rawScreenY);

  if (
    typeof capture.safeMaxScreenX === 'number' &&
    capture.safeMaxScreenX > minX + 100 &&
    roundedX > capture.safeMaxScreenX
  ) {
    throw new CodePilotError(
      'AGENT',
      'COORDINATE_OUT_OF_BOUNDS',
      `Target X=${roundedX} falls inside the docked Agent Side Panel (viewport boundary X<=${capture.safeMaxScreenX}). Target the browser webpage on the left instead.`
    );
  }

  const effectiveMaxX =
    typeof capture.safeMaxScreenX === 'number' && capture.safeMaxScreenX > minX + 100
      ? Math.min(maxX - 1, capture.safeMaxScreenX)
      : maxX - 1;

  const clampedX = Math.max(minX + 1, Math.min(effectiveMaxX, roundedX));
  const clampedY = Math.max(minY + 1, Math.min(maxY - 1, roundedY));

  return {
    x: clampedX,
    y: clampedY,
    clamped: clampedX !== roundedX || clampedY !== roundedY,
  };
}

export function buildTargetWindowBounds(capture: ScreenCaptureResult): {
  left: number;
  top: number;
  width: number;
  height: number;
} {
  const base = capture.window?.bounds ?? {
    left: capture.screenLeft,
    top: capture.screenTop,
    width: capture.screenWidth,
    height: capture.screenHeight,
  };
  if (
    typeof capture.safeMaxScreenX === 'number' &&
    capture.safeMaxScreenX > base.left + 120
  ) {
    return {
      left: base.left,
      top: base.top,
      width: Math.min(base.width, capture.safeMaxScreenX - base.left),
      height: base.height,
    };
  }
  return base;
}

/**
 * Fast comparison between two base64 screenshot data URLs to detect whether
 * visible pixels changed after an OS mouse/keyboard action.
 */
export function computeScreenChangeScore(
  beforeDataUrl: string | undefined,
  afterDataUrl: string | undefined
): number {
  if (!beforeDataUrl || !afterDataUrl) return 1;
  if (beforeDataUrl === afterDataUrl) return 0;

  const sampleCount = 64;
  const minLen = Math.min(beforeDataUrl.length, afterDataUrl.length);
  const maxLen = Math.max(beforeDataUrl.length, afterDataUrl.length);
  if (maxLen === 0) return 0;

  const lengthDeltaRatio = Math.abs(beforeDataUrl.length - afterDataUrl.length) / maxLen;
  if (lengthDeltaRatio > 0.08) {
    return Math.min(1, 0.4 + lengthDeltaRatio);
  }

  const headerSkip = Math.min(64, Math.floor(minLen * 0.1));
  const span = Math.max(1, minLen - headerSkip);
  let diffs = 0;

  for (let i = 0; i < sampleCount; i += 1) {
    const idx = headerSkip + Math.floor((i / sampleCount) * span);
    if (beforeDataUrl.charCodeAt(idx) !== afterDataUrl.charCodeAt(idx)) {
      diffs += 1;
    }
  }

  return Math.max(lengthDeltaRatio, diffs / sampleCount);
}
