export class DomChangeObserver {
  private observer: MutationObserver | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastUrl = '';
  private readonly onChange: () => void;
  private readonly debounceMs: number;
  private boundPopState: (() => void) | null = null;
  private boundHashChange: (() => void) | null = null;

  constructor(onChange: () => void, debounceMs = 400) {
    this.onChange = onChange;
    this.debounceMs = debounceMs;
  }

  private scheduleNotify(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.onChange();
    }, this.debounceMs);
  }

  public start(doc: Document, targets?: Element[]): void {
    this.stop();
    this.lastUrl = doc.location?.href ?? '';

    const observeTargets = targets && targets.length > 0 ? targets : [doc.body].filter(Boolean);
    if (observeTargets.length === 0) return;

    this.observer = new MutationObserver(() => {
      const currentUrl = doc.location?.href ?? '';
      if (currentUrl !== this.lastUrl) {
        this.lastUrl = currentUrl;
      }
      this.scheduleNotify();
    });

    for (const target of observeTargets) {
      this.observer.observe(target, {
        childList: true,
        subtree: true,
        characterData: false,
      });
    }

    this.boundPopState = () => this.scheduleNotify();
    this.boundHashChange = () => this.scheduleNotify();
    window.addEventListener('popstate', this.boundPopState);
    window.addEventListener('hashchange', this.boundHashChange);
  }

  public stop(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    if (this.boundPopState) {
      window.removeEventListener('popstate', this.boundPopState);
      this.boundPopState = null;
    }
    if (this.boundHashChange) {
      window.removeEventListener('hashchange', this.boundHashChange);
      this.boundHashChange = null;
    }
  }
}
