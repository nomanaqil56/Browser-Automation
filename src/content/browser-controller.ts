import type { WebsiteAdapter } from '@/adapters/adapter-interface';
import {
  detectGuviWorkflowSafety,
  isAssessmentSubmissionElement,
} from '@/adapters/guvi/guvi-workflow';
import { EditorDetector } from '@/content/editor-detector';
import { checkElementRestrictions } from '@/editor/editor-interface';
import { CodePilotError } from '@/shared/errors';
import type {
  ActionExecutionResult,
  ElementLocator,
  InteractiveElementDescriptor,
  MediaPlaybackSummary,
  PageObservation,
  ProposedAction,
} from '@/shared/types';

function getOwnerDocument(el: Element): Document {
  return el.ownerDocument || document;
}

function getSearchRoot(el: Element): Document | ShadowRoot {
  const root = el.getRootNode?.();
  if (root && typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot) {
    return root;
  }
  return getOwnerDocument(el);
}

/**
 * Traverses Light DOM, open Shadow DOM roots, and accessible same-origin iframes
 * while skipping restricted/cross-origin frames safely.
 */
export function querySelectorAllDeep(
  doc: Document,
  selector: string,
  maxDepth = 4
): Element[] {
  const results: Element[] = [];
  const seen = new Set<Element>();

  const collectFromRoot = (root: Document | ShadowRoot, depth: number) => {
    if (depth > maxDepth) return;
    let matched: NodeListOf<Element>;
    try {
      matched = root.querySelectorAll(selector);
    } catch {
      return;
    }
    for (const el of matched) {
      if (el.hasAttribute('data-browser-automation-overlay')) continue;
      if (!seen.has(el)) {
        seen.add(el);
        results.push(el);
      }
    }

    // Recurse into open Shadow DOM hosts and same-origin iframes within this root
    const allElements = root.querySelectorAll('*');
    for (const host of allElements) {
      if (host.hasAttribute('data-browser-automation-overlay')) continue;
      if (host.shadowRoot) {
        collectFromRoot(host.shadowRoot, depth + 1);
      }
      if (host.tagName.toLowerCase() === 'iframe') {
        try {
          const frameDoc = (host as HTMLIFrameElement).contentDocument;
          if (frameDoc) {
            collectFromRoot(frameDoc, depth + 1);
          }
        } catch {
          // Ignore cross-origin iframes safely
        }
      }
    }
  };

  collectFromRoot(doc, 0);
  return results;
}

function isElementVisible(el: Element | null): el is HTMLElement {
  if (!el) return false;
  const win = el.ownerDocument?.defaultView ?? window;
  const HtmlElCtor = (win as unknown as { HTMLElement?: typeof HTMLElement }).HTMLElement ?? HTMLElement;
  if (!(el instanceof HTMLElement) && !(el instanceof HtmlElCtor)) return false;
  const htmlEl = el as HTMLElement;
  if (htmlEl.hidden || htmlEl.getAttribute('aria-hidden') === 'true') return false;
  const style = win.getComputedStyle(htmlEl);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
  if (!isJsdom) {
    const rect = htmlEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
  }
  return true;
}

function isElementInteractable(el: HTMLElement): { ok: boolean; reason?: string } {
  if (!isElementVisible(el)) {
    return { ok: false, reason: 'Target element is not visible.' };
  }
  if (
    el.hasAttribute('disabled') ||
    (el as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled
  ) {
    return { ok: false, reason: 'Target element is disabled.' };
  }
  if (el.getAttribute('aria-disabled') === 'true') {
    return { ok: false, reason: 'Target element has aria-disabled="true".' };
  }
  const win = el.ownerDocument?.defaultView ?? window;
  const style = win.getComputedStyle(el);
  if (style.pointerEvents === 'none') {
    return { ok: false, reason: 'Target element has pointer-events: none.' };
  }
  return { ok: true };
}

function getLabelText(doc: Document, el: HTMLElement): string {
  const id = el.id;
  if (id) {
    try {
      const localRoot = getSearchRoot(el);
      const localLabel = localRoot.querySelector(`label[for="${CSS.escape(id)}"]`);
      if (localLabel?.textContent?.trim()) {
        return localLabel.textContent.trim();
      }
      const explicitLabel = doc.querySelector(`label[for="${CSS.escape(id)}"]`);
      if (explicitLabel?.textContent?.trim()) {
        return explicitLabel.textContent.trim();
      }
    } catch {
      // Ignore CSS.escape edge cases
    }
  }
  const parentLabel = el.closest('label');
  if (parentLabel?.textContent?.trim()) {
    return parentLabel.textContent.trim();
  }
  return '';
}

function getContainerContext(el: HTMLElement): string {
  const containerSelector =
    'section, article, form, dialog, [role="dialog"], [role="region"], [role="listitem"], li, .card, fieldset, tr';
  let current: Element | null = el;
  while (current) {
    const container = current.closest(containerSelector);
    if (container) {
      const aria = container.getAttribute('aria-label')?.trim();
      if (aria) return aria.slice(0, 80);
      const heading = container.querySelector(
        'h1, h2, h3, h4, h5, legend, [role="heading"], summary, th, .card-title, .title'
      );
      const headingText = (heading?.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (headingText) return headingText.slice(0, 80);
      const directText = (container.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (directText && directText.length <= 120) return directText.slice(0, 80);
    }
    const root = current.getRootNode?.();
    if (root && typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot) {
      current = root.host;
    } else {
      break;
    }
  }
  return '';
}

function getAccessibleName(doc: Document, el: HTMLElement): string {
  const ownerDoc = getOwnerDocument(el);
  const localRoot = getSearchRoot(el);
  const ariaLabel = el.getAttribute('aria-label')?.trim();
  if (ariaLabel) return ariaLabel;

  const labelledBy = el.getAttribute('aria-labelledby')?.trim();
  if (labelledBy) {
    const labelText = labelledBy
      .split(/\s+/)
      .map((id) => {
        try {
          return (
            localRoot.querySelector(`#${CSS.escape(id)}`)?.textContent?.trim() ??
            ownerDoc.getElementById(id)?.textContent?.trim() ??
            doc.getElementById(id)?.textContent?.trim() ??
            ''
          );
        } catch {
          return ownerDoc.getElementById(id)?.textContent?.trim() ?? '';
        }
      })
      .filter(Boolean)
      .join(' ');
    if (labelText) return labelText;
  }

  const label = getLabelText(ownerDoc, el);
  if (label) return label;

  if (el instanceof HTMLInputElement && (el.type === 'submit' || el.type === 'button')) {
    if (el.value.trim()) return el.value.trim();
  }

  const title = el.getAttribute('title')?.trim();
  if (title) return title;

  const alt = el.getAttribute('alt')?.trim();
  if (alt) return alt;

  const txt = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (txt) return txt.slice(0, 120);

  return el.getAttribute('placeholder')?.trim() ?? '';
}

function getImplicitRole(el: HTMLElement): string {
  const explicit = el.getAttribute('role')?.trim();
  if (explicit) return explicit;
  const tag = el.tagName.toLowerCase();
  if (tag === 'a' && el.hasAttribute('href')) return 'link';
  if (tag === 'button') return 'button';
  if (tag === 'select') return 'combobox';
  if (tag === 'textarea') return 'textbox';
  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    if (type === 'submit' || type === 'button' || type === 'reset') return 'button';
    if (type === 'checkbox') return 'checkbox';
    if (type === 'radio') return 'radio';
    return 'textbox';
  }
  if (el.hasAttribute('contenteditable')) {
    const val = el.getAttribute('contenteditable');
    if (val === '' || val === 'true' || val === 'plaintext-only') return 'textbox';
  }
  return tag;
}

function buildStableSelectorHint(el: HTMLElement): string {
  if (el.id) return `#${el.id}`;
  const testId = el.getAttribute('data-testid') ?? el.getAttribute('data-cy');
  if (testId) return `[data-testid="${testId}"]`;
  const name = el.getAttribute('name');
  if (name) return `${el.tagName.toLowerCase()}[name="${name}"]`;
  const aria = el.getAttribute('aria-label');
  if (aria) return `${el.tagName.toLowerCase()}[aria-label="${aria.slice(0, 60)}"]`;
  return el.tagName.toLowerCase();
}

export function collectInteractiveElements(
  doc: Document,
  maxItems = 60
): InteractiveElementDescriptor[] {
  const selector = [
    'a[href]',
    'button',
    'input',
    'select',
    'textarea',
    'summary',
    '[role="button"]',
    '[role="link"]',
    '[role="textbox"]',
    '[role="searchbox"]',
    '[role="combobox"]',
    '[role="spinbutton"]',
    '[role="switch"]',
    '[role="checkbox"]',
    '[role="radio"]',
    '[role="tab"]',
    '[role="menuitem"]',
    '[contenteditable="true"]',
    '[contenteditable=""]',
    '[contenteditable="plaintext-only"]',
  ].join(', ');

  const results: InteractiveElementDescriptor[] = [];
  const seen = new Set<Element>();

  for (const rawEl of querySelectorAllDeep(doc, selector)) {
    if (seen.has(rawEl)) continue;
    seen.add(rawEl);
    if (!isElementVisible(rawEl)) continue;

    const ownerDoc = getOwnerDocument(rawEl);
    const tag = rawEl.tagName.toLowerCase();
    const inputType =
      rawEl instanceof HTMLInputElement || rawEl.tagName.toLowerCase() === 'input'
        ? (rawEl.getAttribute('type') || 'text').toLowerCase()
        : undefined;
    // Skip hidden/file/password inputs in element descriptors for privacy & safety
    if (inputType === 'hidden' || inputType === 'password') continue;

    const disabled =
      (rawEl instanceof HTMLButtonElement ||
        rawEl instanceof HTMLInputElement ||
        rawEl instanceof HTMLSelectElement ||
        rawEl instanceof HTMLTextAreaElement) &&
      rawEl.disabled
        ? true
        : rawEl.hasAttribute('disabled') || rawEl.getAttribute('aria-disabled') === 'true';

    const readOnly =
      (rawEl instanceof HTMLInputElement || rawEl instanceof HTMLTextAreaElement) &&
      rawEl.readOnly
        ? true
        : rawEl.hasAttribute('readonly') || rawEl.getAttribute('aria-readonly') === 'true';

    const containerContext = getContainerContext(rawEl);
    const expandedAttr = rawEl.getAttribute('aria-expanded');
    const baseText = (rawEl.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 90);
    const annotatedText =
      expandedAttr === 'true'
        ? `${baseText} [expanded]`.trim()
        : expandedAttr === 'false'
          ? `${baseText} [collapsed]`.trim()
          : baseText;
    let currentVal: string | undefined;
    if (
      (tag === 'input' && inputType !== 'file') ||
      tag === 'textarea' ||
      tag === 'select'
    ) {
      const rawValue = (rawEl as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value;
      if (typeof rawValue === 'string' && rawValue.length > 0) {
        currentVal = rawValue.slice(0, 80);
      }
    }

    results.push({
      refId: `el-${results.length + 1}`,
      tag,
      role: getImplicitRole(rawEl),
      accessibleName: getAccessibleName(ownerDoc, rawEl),
      label: getLabelText(ownerDoc, rawEl),
      text: annotatedText,
      placeholder: rawEl.getAttribute('placeholder')?.trim() ?? '',
      inputType,
      disabled,
      readOnly,
      visible: true,
      selectorHint: buildStableSelectorHint(rawEl),
      ...(containerContext ? { containerContext } : {}),
      ...(currentVal ? { value: currentVal } : {}),
    });

    if (results.length >= maxItems) break;
  }

  return results;
}

function norm(v: string | undefined): string {
  return (v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function scoreElementMatch(doc: Document, el: HTMLElement, target: ElementLocator): number {
  let score = 0;
  const ownerDoc = getOwnerDocument(el);
  const accName = norm(getAccessibleName(ownerDoc, el));
  const label = norm(getLabelText(ownerDoc, el));
  const role = norm(getImplicitRole(el));
  const text = norm(el.textContent ?? '');
  const placeholder = norm(el.getAttribute('placeholder') ?? '');
  const testId = norm(el.getAttribute('data-testid') ?? el.getAttribute('data-cy') ?? '');
  const context = norm(getContainerContext(el) || doc.title || '');

  if (target.accessibleName) {
    const q = norm(target.accessibleName);
    if (accName === q) score += 120;
    else if (accName.includes(q)) score += 75;
    else return 0;
  }

  if (target.label) {
    const q = norm(target.label);
    if (label === q || accName === q) score += 110;
    else if (label.includes(q) || accName.includes(q)) score += 70;
    else return 0;
  }

  if (target.role) {
    const q = norm(target.role);
    if (role === q) score += 50;
    else return 0;
  }

  if (target.text) {
    const q = norm(target.text);
    if (text === q) score += 100;
    else if (text.includes(q)) score += 65;
    else if (accName.includes(q)) score += 45;
    else return 0;
  }

  if (target.placeholder) {
    const q = norm(target.placeholder);
    if (placeholder === q) score += 95;
    else if (placeholder.includes(q)) score += 60;
    else return 0;
  }

  if (target.testId) {
    const q = norm(target.testId);
    if (testId === q) score += 130;
    else return 0;
  }

  if (target.containerHint) {
    const q = norm(target.containerHint);
    if (context === q) score += 120;
    else if (context.includes(q)) score += 80;
    else return 0;
  }

  return score;
}

export interface ElementMatchCandidate {
  el: HTMLElement;
  score: number;
  context: string;
}

export function findElementMatches(doc: Document, target: ElementLocator): ElementMatchCandidate[] {
  const candidates = new Set<HTMLElement>();

  // 1. Direct selector / testId / id hints if provided (piercing Shadow DOM + same-origin iframes)
  if (target.testId) {
    try {
      const sel = `[data-testid="${CSS.escape(target.testId)}"], [data-cy="${CSS.escape(target.testId)}"]`;
      for (const el of querySelectorAllDeep(doc, sel)) {
        if (isElementVisible(el)) candidates.add(el);
      }
    } catch {
      // Ignore
    }
  }

  if (target.selector) {
    try {
      for (const el of querySelectorAllDeep(doc, target.selector)) {
        if (isElementVisible(el)) candidates.add(el);
      }
    } catch {
      // Invalid CSS selector proposed; ignore and rely on semantic locators
    }
  }

  if (target.domHint) {
    try {
      for (const el of querySelectorAllDeep(doc, target.domHint)) {
        if (isElementVisible(el)) candidates.add(el);
      }
    } catch {
      // Ignore
    }
  }

  // 2. Semantic scan across interactive & clickable elements (exclude <label> unless explicitly targeting role="label")
  const poolSelector =
    target.role === 'label'
      ? 'label'
      : 'a, button, input, select, textarea, [role], [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], summary, [tabindex]';
  const semanticPool = querySelectorAllDeep(doc, poolSelector);
  const scored: ElementMatchCandidate[] = [];

  for (const node of semanticPool) {
    if (!isElementVisible(node)) continue;
    let score = scoreElementMatch(getOwnerDocument(node), node, target);
    if (score > 0 && candidates.has(node)) {
      score += 40;
    }
    if (score > 0) {
      scored.push({
        el: node,
        score,
        context: getContainerContext(node),
      });
    }
  }

  if (scored.length > 0) {
    scored.sort((a, b) => b.score - a.score);
    return scored;
  }

  if (candidates.size > 0) {
    return [...candidates].map((el) => ({
      el,
      score: 60,
      context: getContainerContext(el),
    }));
  }

  return [];
}

export function findElementByLocator(doc: Document, target: ElementLocator): HTMLElement | null {
  const matches = findElementMatches(doc, target);
  if (matches.length === 0) return null;
  const idx = target.index ?? 0;
  return matches[idx]?.el ?? matches[0]!.el;
}

function resolveUniqueElement(doc: Document, target: ElementLocator): HTMLElement | null {
  const matches = findElementMatches(doc, target);
  if (matches.length === 0) return null;

  const hasExplicitDisambiguator =
    typeof target.index === 'number' ||
    Boolean(target.selector) ||
    Boolean(target.testId) ||
    Boolean(target.containerHint);

  if (!hasExplicitDisambiguator && matches.length > 1) {
    const topScore = matches[0]!.score;
    const tied = matches.filter((m) => m.score === topScore);
    if (tied.length > 1) {
      const contexts = [...new Set(tied.map((m) => m.context).filter(Boolean))];
      if (contexts.length > 1) {
        throw new CodePilotError(
          'BROWSER',
          'ELEMENT_AMBIGUOUS',
          `Ambiguous element match: ${tied.length} equal candidates found across sections [${contexts
            .slice(0, 4)
            .join(' | ')}]. Specify target.containerHint or target.index.`
        );
      }
    }
  }

  const idx = target.index ?? 0;
  return matches[idx]?.el ?? matches[0]!.el;
}

function extractVisibleTextSummary(doc: Document, maxLen = 2500): string {
  const root = doc.querySelector('main, article, [role="main"]') ?? doc.body;
  if (!root) return '';
  const parts: string[] = [];

  const collectText = (node: Node, depth = 0) => {
    if (depth > 8 || parts.join(' ').length >= maxLen) return;
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (txt) parts.push(txt);
      return;
    }
    if (!(node instanceof Element) && node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if (['script', 'style', 'noscript', 'svg'].includes(tag)) return;
    if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('data-browser-automation-overlay')) return;

    if (el.shadowRoot) {
      for (const child of el.shadowRoot.childNodes) {
        collectText(child, depth + 1);
      }
    }
    if (tag === 'iframe') {
      try {
        const frameBody = (el as HTMLIFrameElement).contentDocument?.body;
        if (frameBody) collectText(frameBody, depth + 1);
      } catch {
        // Ignore cross-origin iframe
      }
    }
    for (const child of el.childNodes) {
      collectText(child, depth + 1);
    }
  };

  collectText(root, 0);
  return parts
    .join(' ')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function computeDomSignature(
  url: string,
  title: string,
  headings: string[],
  elements: InteractiveElementDescriptor[],
  alerts: string[],
  summarySnippet: string
): string {
  const raw = `${url}|${title}|${headings.join(',')}|${elements.length}|${alerts.join(',')}|${summarySnippet.slice(0, 400)}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function inspectMediaPlayback(doc: Document): MediaPlaybackSummary | null {
  const videos = querySelectorAllDeep(doc, 'video') as HTMLVideoElement[];
  const audios = querySelectorAllDeep(doc, 'audio') as HTMLAudioElement[];
  const primary = videos[0] ?? audios[0];
  const pauseBtn = doc.querySelector(
    'button[aria-label*="Pause" i], .ytp-play-button[aria-label*="Pause" i], .ytp-play-button[data-title-no-tooltip="Pause"]'
  );
  const playBtn = doc.querySelector(
    'button[aria-label*="Play" i], .ytp-play-button[aria-label*="Play" i], .ytp-play-button[data-title-no-tooltip="Play"]'
  );

  if (!primary && !pauseBtn && !playBtn) {
    return null;
  }

  const titleEl = doc.querySelector(
    'h1.ytd-watch-metadata, ytd-watch-metadata h1 yt-formatted-string, #title h1, article h1, h1'
  );
  const mediaTitle = (titleEl?.textContent ?? doc.title ?? '').replace(/\s+/g, ' ').trim();
  const paused = primary ? Boolean(primary.paused) : Boolean(playBtn && !pauseBtn);
  const ended = primary ? Boolean(primary.ended) : false;
  const currentTime = primary && Number.isFinite(primary.currentTime) ? Number(primary.currentTime.toFixed(2)) : 0;
  const duration = primary && Number.isFinite(primary.duration) ? Number(primary.duration.toFixed(2)) : 0;
  const readyState = primary && Number.isFinite(primary.readyState) ? primary.readyState : 0;
  const playing = primary
    ? !primary.paused && !primary.ended && (primary.readyState >= 2 || primary.currentTime > 0)
    : Boolean(pauseBtn);

  return {
    hasMedia: true,
    playing,
    paused,
    ended,
    currentTime,
    duration,
    readyState,
    ...(mediaTitle ? { title: mediaTitle.slice(0, 140) } : {}),
    controlState: pauseBtn ? 'playing' : playBtn ? 'paused' : playing ? 'playing' : 'unknown',
  };
}

export function buildPageObservation(params: {
  doc: Document;
  url: string;
  tabId: number;
  adapter: WebsiteAdapter | null;
  editorDetector: EditorDetector;
  maxSummaryChars?: number;
}): PageObservation {
  const { doc, url, tabId, adapter, editorDetector, maxSummaryChars = 2500 } = params;
  const origin = (() => {
    try {
      return new URL(url).origin;
    } catch {
      return '';
    }
  })();

  const headings = [...doc.querySelectorAll('h1, h2, h3')]
    .filter((h) => isElementVisible(h))
    .map((h) => (h.textContent ?? '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 12);

  const alertsOrErrors = [
    ...doc.querySelectorAll('[role="alert"], .error, .alert-danger, .toast, [class*="error-message" i]'),
  ]
    .filter((el) => isElementVisible(el))
    .map((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 8);

  const interactiveElements = collectInteractiveElements(doc, 60);
  const visibleTextSummary = extractVisibleTextSummary(doc, maxSummaryChars);
  const safety = detectGuviWorkflowSafety(doc, url);

  const problem = adapter?.isProblemPage(doc, url) ? adapter.extractProblem(doc, url) : null;
  const editor = editorDetector.detect(adapter, doc);
  const executionOutput = adapter ? adapter.getExecutionOutput(doc) : null;
  const media = inspectMediaPlayback(doc);

  return {
    tabId,
    url,
    title: doc.title || origin,
    origin,
    timestamp: Date.now(),
    visibleTextSummary,
    headings,
    interactiveElements,
    alertsOrErrors,
    platform: adapter?.id ?? 'unsupported',
    isAssessmentRestricted: safety.isRestricted,
    assessmentIndicators: safety.indicators,
    problem,
    editor,
    executionOutput,
    media,
    domSignature: computeDomSignature(
      url,
      doc.title,
      headings,
      interactiveElements,
      alertsOrErrors,
      visibleTextSummary
    ),
  };
}

function waitForShortDomReaction(doc: Document, timeoutMs = 450): Promise<boolean> {
  return new Promise((resolve) => {
    let mutated = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const observer = new MutationObserver(() => {
      mutated = true;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        observer.disconnect();
        resolve(true);
      }, 120);
    });

    if (doc.body) {
      observer.observe(doc.body, {
        childList: true,
        subtree: true,
        attributes: true,
      });
    }

    timer = setTimeout(() => {
      observer.disconnect();
      resolve(mutated);
    }, timeoutMs);
  });
}

function setNativeInputValue(
  el: HTMLInputElement | HTMLTextAreaElement,
  text: string
): void {
  const win = el.ownerDocument?.defaultView ?? window;
  const isTextarea = el.tagName.toLowerCase() === 'textarea';
  const proto = isTextarea
    ? (win.HTMLTextAreaElement?.prototype ?? HTMLTextAreaElement.prototype)
    : (win.HTMLInputElement?.prototype ?? HTMLInputElement.prototype);
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) {
    setter.call(el, text);
  } else {
    el.value = text;
  }
  const Ev = win.Event ?? Event;
  el.dispatchEvent(new Ev('input', { bubbles: true }));
  el.dispatchEvent(new Ev('change', { bubbles: true }));
}

export async function executeDomAction(params: {
  doc: Document;
  url: string;
  tabId: number;
  action: ProposedAction;
  adapter: WebsiteAdapter | null;
  editorDetector: EditorDetector;
}): Promise<ActionExecutionResult> {
  const { doc, url, tabId, action, adapter, editorDetector } = params;
  const beforeObs = buildPageObservation({ doc, url, tabId, adapter, editorDetector });
  const beforeUrl = url;

  switch (action.type) {
    case 'read_page':
    case 'inspect_elements': {
      return {
        ok: true,
        actionType: action.type,
        summary: `Observed "${beforeObs.title}" with ${beforeObs.interactiveElements.length} interactive elements.`,
        verifiedOutcome: true,
        stateChanged: false,
        data: beforeObs,
        beforeUrl,
        afterUrl: doc.location?.href ?? url,
        timestamp: Date.now(),
      };
    }

    case 'read_editor': {
      const code = editorDetector.getCode(adapter, doc);
      return {
        ok: code !== null,
        actionType: 'read_editor',
        summary: code !== null ? `Read ${code.length} characters from page editor.` : 'No readable page editor found.',
        verifiedOutcome: code !== null,
        stateChanged: false,
        data: { code },
        beforeUrl,
        afterUrl: doc.location?.href ?? url,
        timestamp: Date.now(),
      };
    }

    case 'read_output': {
      const output = adapter ? adapter.getExecutionOutput(doc) : null;
      return {
        ok: true,
        actionType: 'read_output',
        summary: output ? `Observed execution output (${output.status}).` : 'No visible execution output found.',
        verifiedOutcome: true,
        stateChanged: false,
        data: output,
        beforeUrl,
        afterUrl: doc.location?.href ?? url,
        timestamp: Date.now(),
      };
    }

    case 'scroll': {
      const dir = action.scrollDirection ?? 'down';
      const beforeY = window.scrollY;
      let containerEl: HTMLElement | null = null;
      if (action.target) {
        containerEl = findElementByLocator(doc, action.target);
        if (!containerEl && dir === 'to_element') {
          throw new CodePilotError('BROWSER', 'ELEMENT_NOT_FOUND', 'Target element for scroll was not found.');
        }
      }

      if (dir === 'to_element' && containerEl) {
        containerEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else if (containerEl && containerEl.scrollHeight > containerEl.clientHeight) {
        const beforeTop = containerEl.scrollTop;
        const delta = Math.max(240, Math.floor(containerEl.clientHeight * 0.75));
        if (dir === 'top') containerEl.scrollTop = 0;
        else if (dir === 'bottom') containerEl.scrollTop = containerEl.scrollHeight;
        else if (dir === 'up') containerEl.scrollTop = Math.max(0, beforeTop - delta);
        else containerEl.scrollTop = beforeTop + delta;
      } else if (dir === 'top') {
        window.scrollTo({ top: 0, behavior: 'auto' });
      } else if (dir === 'bottom') {
        window.scrollTo({ top: doc.documentElement.scrollHeight, behavior: 'auto' });
      } else if (dir === 'up') {
        window.scrollBy({ top: -Math.max(300, Math.floor(window.innerHeight * 0.7)), behavior: 'auto' });
      } else {
        window.scrollBy({ top: Math.max(300, Math.floor(window.innerHeight * 0.7)), behavior: 'auto' });
      }

      const domMutated = await waitForShortDomReaction(doc, 350);
      const afterY = window.scrollY;
      const afterObs = buildPageObservation({ doc, url: doc.location?.href ?? url, tabId, adapter, editorDetector });
      return {
        ok: true,
        actionType: 'scroll',
        summary: `Scrolled ${dir} (y: ${Math.round(beforeY)} -> ${Math.round(afterY)}).`,
        verifiedOutcome: true,
        stateChanged: afterY !== beforeY || dir === 'to_element' || domMutated || Boolean(containerEl),
        data: afterObs,
        beforeUrl,
        afterUrl: afterObs.url,
        timestamp: Date.now(),
      };
    }

    case 'wait_for_element': {
      if (!action.target) {
        throw new CodePilotError('VALIDATION', 'INVALID_PAYLOAD', 'wait_for_element requires a target.');
      }
      const existing = findElementByLocator(doc, action.target);
      if (existing) {
        return {
          ok: true,
          actionType: 'wait_for_element',
          summary: 'Target element is already visible on the page.',
          verifiedOutcome: true,
          stateChanged: false,
          beforeUrl,
          afterUrl: doc.location?.href ?? url,
          timestamp: Date.now(),
        };
      }

      const timeoutMs = action.timeoutMs ?? 8000;
      const found = await new Promise<HTMLElement | null>((resolve) => {
        let settled = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const observer = new MutationObserver(() => {
          const el = findElementByLocator(doc, action.target!);
          if (el && !settled) {
            settled = true;
            observer.disconnect();
            if (timer) clearTimeout(timer);
            resolve(el);
          }
        });
        if (doc.body) {
          observer.observe(doc.body, { childList: true, subtree: true, attributes: true });
        }
        timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          observer.disconnect();
          resolve(findElementByLocator(doc, action.target!));
        }, timeoutMs);
      });

      if (!found) {
        throw new CodePilotError(
          'BROWSER',
          'ELEMENT_NOT_FOUND',
          `Timed out waiting ${timeoutMs}ms for element.`
        );
      }

      return {
        ok: true,
        actionType: 'wait_for_element',
        summary: 'Target element appeared and is visible.',
        verifiedOutcome: true,
        stateChanged: true,
        beforeUrl,
        afterUrl: doc.location?.href ?? url,
        timestamp: Date.now(),
      };
    }

    case 'click': {
      if (!action.target) {
        throw new CodePilotError('VALIDATION', 'INVALID_PAYLOAD', 'click action requires a target.');
      }
      const el = resolveUniqueElement(doc, action.target);
      if (!el) {
        throw new CodePilotError(
          'BROWSER',
          'ELEMENT_NOT_FOUND',
          `Could not locate clickable element (${JSON.stringify(action.target)}).`
        );
      }
      const interactable = isElementInteractable(el);
      if (!interactable.ok) {
        throw new CodePilotError('BROWSER', 'ELEMENT_NOT_INTERACTABLE', interactable.reason ?? 'Element is not interactable.');
      }

      const submissionCheck = isAssessmentSubmissionElement(el, doc, url);
      if (submissionCheck.blocked) {
        throw new CodePilotError(
          'AGENT',
          'ASSESSMENT_RESTRICTED',
          submissionCheck.reason ?? 'Clicking assessment submit controls is blocked.'
        );
      }

      el.scrollIntoView?.({ block: 'center' });
      const win = getOwnerDocument(el).defaultView ?? window;
      const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
      const searchRoot = getSearchRoot(el);
      const rootWithPoint = searchRoot as unknown as {
        elementFromPoint?: (x: number, y: number) => Element | null;
      };
      if (!isJsdom && typeof rootWithPoint.elementFromPoint === 'function') {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0 && rect.bottom >= 0 && rect.top <= win.innerHeight) {
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          const hit = rootWithPoint.elementFromPoint(cx, cy);
          if (hit && hit !== el && !el.contains(hit) && !hit.contains(el)) {
            throw new CodePilotError(
              'BROWSER',
              'ELEMENT_NOT_INTERACTABLE',
              `Target "${getAccessibleName(getOwnerDocument(el), el) || el.tagName.toLowerCase()}" is obscured by another element (<${hit.tagName.toLowerCase()}>).`
            );
          }
        }
      }
      el.focus();
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      el.click();

      const domMutated = await waitForShortDomReaction(doc, 550);
      const afterObs = buildPageObservation({ doc, url: doc.location?.href ?? url, tabId, adapter, editorDetector });
      const afterUrl = afterObs.url;
      const domChanged = afterObs.domSignature !== beforeObs.domSignature;
      const urlChanged = afterUrl !== beforeUrl;
      const stateChanged = domMutated || urlChanged || domChanged;

      const evidence: string[] = [];
      if (urlChanged) evidence.push(`URL changed: ${beforeUrl} -> ${afterUrl}`);
      if (domChanged || domMutated) evidence.push('Page DOM updated after click');
      if (afterObs.alertsOrErrors.length > 0) {
        evidence.push(`Alerts visible: ${afterObs.alertsOrErrors.slice(0, 2).join(' | ')}`);
      }
      if (evidence.length === 0) {
        evidence.push('Click dispatched; no immediate DOM or URL change detected');
      }

      const elTag = el.tagName.toLowerCase();
      return {
        ok: true,
        actionType: 'click',
        summary: stateChanged
          ? `Clicked "${getAccessibleName(getOwnerDocument(el), el) || elTag}" and observed page update.`
          : `Clicked "${getAccessibleName(getOwnerDocument(el), el) || elTag}" (no immediate DOM/URL change observed).`,
        verifiedOutcome: stateChanged,
        stateChanged,
        partialSuccess: !stateChanged,
        evidence,
        data: afterObs,
        beforeUrl,
        afterUrl,
        timestamp: Date.now(),
      };
    }

    case 'type': {
      if (!action.target || typeof action.text !== 'string') {
        throw new CodePilotError('VALIDATION', 'INVALID_PAYLOAD', 'type action requires target and text.');
      }
      const el = resolveUniqueElement(doc, action.target);
      if (!el) {
        throw new CodePilotError(
          'BROWSER',
          'ELEMENT_NOT_FOUND',
          `Could not locate input element (${JSON.stringify(action.target)}).`
        );
      }
      const interactable = isElementInteractable(el);
      if (!interactable.ok) {
        throw new CodePilotError('BROWSER', 'ELEMENT_NOT_INTERACTABLE', interactable.reason ?? 'Input is not interactable.');
      }

      const tagLower = el.tagName.toLowerCase();
      const inputTypeLower = (el.getAttribute('type') ?? 'text').toLowerCase();
      if (tagLower === 'input' && inputTypeLower === 'password') {
        throw new CodePilotError(
          'AGENT',
          'ACTION_REJECTED',
          'Agent never enters values into password fields.'
        );
      }

      const restriction = checkElementRestrictions(el);
      if (restriction.restricted) {
        throw new CodePilotError(
          'EDITOR',
          'EDITOR_RESTRICTED',
          restriction.reason ?? 'Target input is read-only or restricted.'
        );
      }

      el.scrollIntoView?.({ block: 'center' });
      el.focus();

      let verified: boolean;
      if (tagLower === 'input' || tagLower === 'textarea') {
        const inputEl = el as HTMLInputElement | HTMLTextAreaElement;
        setNativeInputValue(inputEl, action.text);
        verified = inputEl.value === action.text;
      } else if (
        el.hasAttribute('contenteditable') &&
        el.getAttribute('contenteditable') !== 'false'
      ) {
        el.textContent = action.text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        verified = (el.textContent ?? '').includes(action.text);
      } else {
        throw new CodePilotError(
          'BROWSER',
          'ELEMENT_NOT_EDITABLE',
          `Element <${tagLower}> does not accept text input.`
        );
      }

      await waitForShortDomReaction(doc, 250);
      const afterObs = buildPageObservation({ doc, url: doc.location?.href ?? url, tabId, adapter, editorDetector });

      return {
        ok: verified,
        actionType: 'type',
        summary: verified
          ? `Entered text (${action.text.length} chars) into "${getAccessibleName(doc, el) || el.tagName.toLowerCase()}".`
          : 'Attempted to type text, but input value did not match expected text.',
        verifiedOutcome: verified,
        stateChanged: verified,
        partialSuccess: !verified,
        evidence: [
          verified
            ? `Field value confirmed (${action.text.length} chars)`
            : 'Field value did not reflect typed text after dispatch',
        ],
        data: afterObs,
        beforeUrl,
        afterUrl: afterObs.url,
        timestamp: Date.now(),
      };
    }

    case 'press_key': {
      if (!action.key) {
        throw new CodePilotError('VALIDATION', 'INVALID_PAYLOAD', 'press_key action requires a key name.');
      }
      const targetEl = action.target
        ? findElementByLocator(doc, action.target)
        : (doc.activeElement instanceof HTMLElement ? doc.activeElement : doc.body);

      if (!targetEl) {
        throw new CodePilotError('BROWSER', 'ELEMENT_NOT_FOUND', 'No target element available for keyboard event.');
      }

      const safety = detectGuviWorkflowSafety(doc, url);
      if (action.key.toLowerCase() === 'enter' && safety.isRestricted) {
        throw new CodePilotError(
          'AGENT',
          'ASSESSMENT_RESTRICTED',
          'Pressing Enter inside a restricted assessment form is blocked.'
        );
      }

      const mods = new Set(action.modifiers ?? []);
      const eventInit: KeyboardEventInit = {
        key: action.key,
        code: action.key.length === 1 ? `Key${action.key.toUpperCase()}` : action.key,
        ctrlKey: mods.has('ctrl'),
        altKey: mods.has('alt'),
        shiftKey: mods.has('shift'),
        metaKey: mods.has('meta'),
        bubbles: true,
        cancelable: true,
      };

      targetEl.focus?.();
      targetEl.dispatchEvent(new KeyboardEvent('keydown', eventInit));
      targetEl.dispatchEvent(new KeyboardEvent('keypress', eventInit));
      targetEl.dispatchEvent(new KeyboardEvent('keyup', eventInit));

      const domMutated = await waitForShortDomReaction(doc, 400);
      const afterObs = buildPageObservation({ doc, url: doc.location?.href ?? url, tabId, adapter, editorDetector });
      return {
        ok: true,
        actionType: 'press_key',
        summary: `Dispatched key "${action.key}" on ${targetEl.tagName.toLowerCase()}.`,
        verifiedOutcome: true,
        stateChanged: domMutated || afterObs.url !== beforeUrl || afterObs.domSignature !== beforeObs.domSignature,
        data: afterObs,
        beforeUrl,
        afterUrl: afterObs.url,
        timestamp: Date.now(),
      };
    }

    case 'select_option': {
      if (!action.target || !action.optionValue) {
        throw new CodePilotError('VALIDATION', 'INVALID_PAYLOAD', 'select_option requires target and optionValue.');
      }
      const el = resolveUniqueElement(doc, action.target);
      if (!el) {
        throw new CodePilotError('BROWSER', 'ELEMENT_NOT_FOUND', 'Dropdown element not found.');
      }
      const interactable = isElementInteractable(el);
      if (!interactable.ok) {
        throw new CodePilotError('BROWSER', 'ELEMENT_NOT_INTERACTABLE', interactable.reason ?? 'Dropdown is not interactable.');
      }

      const desired = action.optionValue.trim().toLowerCase();
      if (el instanceof HTMLSelectElement || el.tagName.toLowerCase() === 'select') {
        const selectEl = el as HTMLSelectElement;
        const option = [...selectEl.options].find(
          (o) =>
            o.value.toLowerCase() === desired ||
            (o.textContent ?? '').trim().toLowerCase() === desired ||
            (o.textContent ?? '').trim().toLowerCase().includes(desired)
        );
        if (!option) {
          throw new CodePilotError(
            'BROWSER',
            'ELEMENT_NOT_FOUND',
            `Option "${action.optionValue}" was not found inside select.`
          );
        }
        selectEl.value = option.value;
        selectEl.dispatchEvent(new Event('input', { bubbles: true }));
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        await waitForShortDomReaction(doc, 300);
        return {
          ok: selectEl.value === option.value,
          actionType: 'select_option',
          summary: `Selected option "${option.textContent?.trim() || option.value}".`,
          verifiedOutcome: selectEl.value === option.value,
          stateChanged: true,
          beforeUrl,
          afterUrl: doc.location?.href ?? url,
          timestamp: Date.now(),
        };
      }

      // Custom combobox / ARIA listbox / SlimSelect support across Light & Shadow DOM
      el.click();
      await waitForShortDomReaction(doc, 350);
      const controlsId = el.getAttribute('aria-controls');
      const controlledRoot = controlsId ? getSearchRoot(el).querySelector(`#${CSS.escape(controlsId)}`) : null;
      const customOptions = controlledRoot
        ? [...controlledRoot.querySelectorAll('[role="option"], [role="menuitem"], li')]
        : querySelectorAllDeep(
            doc,
            '.ss-option, [role="option"], [role="menuitem"], [role="menuitemradio"], [data-option-value]'
          );
      const match = customOptions.find(
        (opt) =>
          isElementVisible(opt) &&
          (opt.textContent ?? '').trim().toLowerCase().includes(desired)
      ) as HTMLElement | undefined;

      if (!match) {
        throw new CodePilotError(
          'BROWSER',
          'ELEMENT_NOT_FOUND',
          `Custom dropdown option "${action.optionValue}" was not found.`
        );
      }
      match.click();
      await waitForShortDomReaction(doc, 300);
      return {
        ok: true,
        actionType: 'select_option',
        summary: `Selected dropdown option "${match.textContent?.trim() || action.optionValue}".`,
        verifiedOutcome: true,
        stateChanged: true,
        beforeUrl,
        afterUrl: doc.location?.href ?? url,
        timestamp: Date.now(),
      };
    }

    default:
      throw new CodePilotError(
        'BROWSER',
        'UNHANDLED_ACTION',
        `Content script controller cannot execute action "${action.type}".`
      );
  }
}
