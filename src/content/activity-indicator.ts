import type { ViewportActivityIndicatorPayload } from '@/shared/types';

export const VIEWPORT_OVERLAY_ID = '__browser_automation_viewport_overlay__';

const OVERLAY_STYLES = `
:host {
  all: initial;
  position: fixed;
  inset: 0;
  z-index: 2147483646;
  pointer-events: none;
  display: block;
}

@keyframes ba-glow-pulse {
  0%, 100% {
    opacity: 0.72;
  }
  50% {
    opacity: 1;
  }
}

.ba-frame {
  position: fixed;
  inset: 0;
  pointer-events: none;
  box-sizing: border-box;
  border-radius: 2px;
  transition: box-shadow 220ms ease, opacity 260ms ease;
}

.ba-frame[data-status="active"] {
  box-shadow:
    inset 0 0 0 2px rgba(244, 244, 245, 0.88),
    inset 0 0 22px 2px rgba(255, 255, 255, 0.2);
  animation: ba-glow-pulse 2.2s ease-in-out infinite;
}

.ba-frame[data-status="waiting"] {
  box-shadow:
    inset 0 0 0 2px rgba(245, 158, 11, 0.82),
    inset 0 0 20px 2px rgba(245, 158, 11, 0.16);
  animation: ba-glow-pulse 2.8s ease-in-out infinite;
}

.ba-frame[data-status="error"],
.ba-frame[data-status="failed"] {
  box-shadow:
    inset 0 0 0 2px rgba(239, 68, 68, 0.86),
    inset 0 0 22px 2px rgba(239, 68, 68, 0.2);
}

.ba-frame[data-phase="observing"] {
  box-shadow:
    inset 0 0 0 2px rgba(255, 255, 255, 0.72),
    inset 0 0 18px 2px rgba(255, 255, 255, 0.14);
}

.ba-frame[data-phase="analyzing"] {
  box-shadow:
    inset 0 0 0 2px rgba(212, 212, 216, 0.9),
    inset 0 0 24px 3px rgba(244, 244, 245, 0.22);
}

.ba-frame[data-phase="interacting"],
.ba-frame[data-phase="clicking"],
.ba-frame[data-phase="typing"],
.ba-frame[data-phase="scrolling"] {
  box-shadow:
    inset 0 0 0 2px rgba(255, 255, 255, 0.95),
    inset 0 0 26px 3px rgba(255, 255, 255, 0.26);
}

.ba-frame[data-phase="verifying"] {
  box-shadow:
    inset 0 0 0 2px rgba(228, 228, 231, 0.88),
    inset 0 0 20px 2px rgba(228, 228, 231, 0.18);
}

.ba-frame[data-phase="recovering"] {
  box-shadow:
    inset 0 0 0 2px rgba(245, 158, 11, 0.84),
    inset 0 0 22px 2px rgba(245, 158, 11, 0.18);
}

.ba-frame[data-status="completed"] {
  box-shadow:
    inset 0 0 0 2px rgba(34, 197, 94, 0.82),
    inset 0 0 24px 2px rgba(34, 197, 94, 0.18);
}

.ba-frame.ba-fading {
  opacity: 0;
}

.ba-pill {
  position: fixed;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: min(86vw, 420px);
  padding: 5px 12px;
  border-radius: 9999px;
  background: rgba(10, 10, 12, 0.88);
  border: 1px solid rgba(255, 255, 255, 0.16);
  color: #f4f4f5;
  font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.01em;
  line-height: 1.3;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  backdrop-filter: blur(8px);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ba-dot {
  width: 6px;
  height: 6px;
  border-radius: 9999px;
  flex-shrink: 0;
  background: #fafafa;
}

.ba-frame[data-status="waiting"] .ba-dot {
  background: #f59e0b;
}

.ba-frame[data-status="error"] .ba-dot,
.ba-frame[data-status="failed"] .ba-dot {
  background: #ef4444;
}

.ba-frame[data-status="completed"] .ba-dot {
  background: #22c55e;
}

.ba-label {
  overflow: hidden;
  text-overflow: ellipsis;
}
`;

export class ViewportActivityIndicator {
  private readonly doc: Document;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private staleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(doc: Document = document) {
    this.doc = doc;
  }

  private clearTimers(): void {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    if (this.staleTimer) {
      clearTimeout(this.staleTimer);
      this.staleTimer = null;
    }
  }

  public clear(): void {
    this.clearTimers();
    const existing = this.doc.getElementById(VIEWPORT_OVERLAY_ID);
    existing?.remove();
  }

  public update(payload: ViewportActivityIndicatorPayload): void {
    this.clearTimers();

    if (payload.status === 'idle' || payload.phase === 'idle') {
      this.clear();
      return;
    }

    const root = this.doc.documentElement ?? this.doc.body;
    if (!root) return;

    let host = this.doc.getElementById(VIEWPORT_OVERLAY_ID);
    if (!host) {
      host = this.doc.createElement('div');
      host.id = VIEWPORT_OVERLAY_ID;
      host.setAttribute('aria-hidden', 'true');
      host.setAttribute('data-browser-automation-overlay', 'true');
      const shadow = host.attachShadow({ mode: 'open' });
      const style = this.doc.createElement('style');
      style.textContent = OVERLAY_STYLES;
      const frame = this.doc.createElement('div');
      frame.className = 'ba-frame';
      const pill = this.doc.createElement('div');
      pill.className = 'ba-pill';
      const dot = this.doc.createElement('span');
      dot.className = 'ba-dot';
      const label = this.doc.createElement('span');
      label.className = 'ba-label';
      pill.appendChild(dot);
      pill.appendChild(label);
      frame.appendChild(pill);
      shadow.appendChild(style);
      shadow.appendChild(frame);
      root.appendChild(host);
    }

    host.setAttribute('data-status', payload.status);
    host.setAttribute('data-phase', payload.phase);

    const frame = host.shadowRoot?.querySelector('.ba-frame') as HTMLElement | null;
    const labelEl = host.shadowRoot?.querySelector('.ba-label') as HTMLElement | null;
    if (frame) {
      frame.classList.remove('ba-fading');
      frame.setAttribute('data-status', payload.status);
      frame.setAttribute('data-phase', payload.phase);
    }
    if (labelEl) {
      labelEl.textContent = payload.label || 'Agent active';
    }

    const autoHideMs =
      payload.autoHideMs ??
      (payload.status === 'completed'
        ? 1800
        : payload.status === 'error' || payload.status === 'failed'
          ? 3500
          : undefined);

    if (typeof autoHideMs === 'number' && autoHideMs > 0) {
      this.hideTimer = setTimeout(() => {
        if (frame) frame.classList.add('ba-fading');
        setTimeout(() => this.clear(), 200);
      }, autoHideMs);
    } else {
      // Safety auto-cleanup if background stops unexpectedly without sending idle
      this.staleTimer = setTimeout(() => {
        this.clear();
      }, 45000);
    }
  }
}
