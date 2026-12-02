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
  PageObservation,
  ProposedAction,
} from '@/shared/types';

function isElementVisible(el: Element | null): el is HTMLElement {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
  if (!isJsdom) {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
  }
  return true;
}

function isElementInteractable(el: HTMLElement): { ok: boolean; reason?: string } {
  if (!isElementVisible(el)) {
    return { ok: false, reason: 'Target element is not visible.' };
  }
  if (
    (el instanceof HTMLButtonElement ||
      el instanceof HTMLInputElement ||
      el instanceof HTMLSelectElement ||
      el instanceof HTMLTextAreaElement) &&
    el.disabled
  ) {
    return { ok: false, reason: 'Target element is disabled.' };
  }
  if (el.getAttribute('aria-disabled') === 'true') {
    return { ok: false, reason: 'Target element has aria-disabled="true".' };
  }
  const style = window.getComputedStyle(el);
  if (style.pointerEvents === 'none') {
    return { ok: false, reason: 'Target element has pointer-events: none.' };
  }
  return { ok: true };
}

function getLabelText(doc: Document, el: HTMLElement): string {
  const id = el.id;
  if (id) {
    try {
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

function getAccessibleName(doc: Document, el: HTMLElement): string {
  const ariaLabel = el.getAttribute('aria-label')?.trim();
  if (ariaLabel) return ariaLabel;

  const labelledBy = el.getAttribute('aria-labelledby')?.trim();
  if (labelledBy) {
    const labelText = labelledBy
      .split(/\s+/)
      .map((id) => doc.getElementById(id)?.textContent?.trim() ?? '')
      .filter(Boolean)
      .join(' ');
    if (labelText) return labelText;
  }

  const label = getLabelText(doc, el);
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
  if (el.getAttribute('contenteditable') === 'true') return 'textbox';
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
    '[role="button"]',
    '[role="link"]',
    '[role="textbox"]',
    '[role="combobox"]',
    '[role="tab"]',
    '[role="menuitem"]',
    '[contenteditable="true"]',
  ].join(', ');

  const results: InteractiveElementDescriptor[] = [];
  const seen = new Set<Element>();

  for (const rawEl of doc.querySelectorAll(selector)) {
    if (seen.has(rawEl)) continue;
    seen.add(rawEl);
    if (!isElementVisible(rawEl)) continue;

    const tag = rawEl.tagName.toLowerCase();
    const inputType =
      rawEl instanceof HTMLInputElement ? (rawEl.type || 'text').toLowerCase() : undefined;
    // Skip hidden/file/password inputs in element descriptors for privacy & safety
    if (inputType === 'hidden' || inputType === 'password') continue;

    const disabled =
      (rawEl instanceof HTMLButtonElement ||
        rawEl instanceof HTMLInputElement ||
        rawEl instanceof HTMLSelectElement ||
        rawEl instanceof HTMLTextAreaElement) &&
      rawEl.disabled
        ? true
        : rawEl.getAttribute('aria-disabled') === 'true';

    const readOnly =
      (rawEl instanceof HTMLInputElement || rawEl instanceof HTMLTextAreaElement) &&
      rawEl.readOnly
        ? true
        : rawEl.getAttribute('aria-readonly') === 'true';

    results.push({
      refId: `el-${results.length + 1}`,
      tag,
      role: getImplicitRole(rawEl),
      accessibleName: getAccessibleName(doc, rawEl),
      label: getLabelText(doc, rawEl),
      text: (rawEl.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 100),
      placeholder: rawEl.getAttribute('placeholder')?.trim() ?? '',
      inputType,
      disabled,
      readOnly,
      visible: true,
      selectorHint: buildStableSelectorHint(rawEl),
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
  const accName = norm(getAccessibleName(doc, el));
  const label = norm(getLabelText(doc, el));
  const role = norm(getImplicitRole(el));
  const text = norm(el.textContent ?? '');
  const placeholder = norm(el.getAttribute('placeholder') ?? '');
  const testId = norm(el.getAttribute('data-testid') ?? el.getAttribute('data-cy') ?? '');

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

  return score;
}

export function findElementByLocator(doc: Document, target: ElementLocator): HTMLElement | null {
  const candidates = new Set<HTMLElement>();

  // 1. Direct selector / testId / id hints if provided
  if (target.testId) {
    try {
      const sel = `[data-testid="${CSS.escape(target.testId)}"], [data-cy="${CSS.escape(target.testId)}"]`;
      for (const el of doc.querySelectorAll(sel)) {
        if (isElementVisible(el)) candidates.add(el);
      }
    } catch {
      // Ignore
    }
  }

  if (target.selector) {
    try {
      for (const el of doc.querySelectorAll(target.selector)) {
        if (isElementVisible(el)) candidates.add(el);
      }
    } catch {
      // Invalid CSS selector proposed; ignore and rely on semantic locators
    }
  }

  if (target.domHint) {
    try {
      for (const el of doc.querySelectorAll(target.domHint)) {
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
      : 'a, button, input, select, textarea, [role], [contenteditable="true"], summary, [tabindex]';
  const semanticPool = doc.querySelectorAll(poolSelector);
  const scored: Array<{ el: HTMLElement; score: number }> = [];

  for (const node of semanticPool) {
    if (!isElementVisible(node)) continue;
    let score = scoreElementMatch(doc, node, target);
    if (score > 0 && candidates.has(node)) {
      score += 40;
    }
    if (score > 0) {
      scored.push({ el: node, score });
    }
  }

  if (scored.length > 0) {
    scored.sort((a, b) => b.score - a.score);
    const idx = target.index ?? 0;
    return scored[idx]?.el ?? scored[0]!.el;
  }

  if (candidates.size > 0) {
    const list = [...candidates];
    const idx = target.index ?? 0;
    return list[idx] ?? list[0] ?? null;
  }

  return null;
}

function extractVisibleTextSummary(doc: Document, maxLen = 2500): string {
  const root = doc.querySelector('main, article, [role="main"]') ?? doc.body;
  if (!root) return '';
  const clone = root.cloneNode(true) as Element;
  for (const hidden of clone.querySelectorAll('script, style, noscript, svg, [hidden], [aria-hidden="true"]')) {
    hidden.remove();
  }
  return (clone.textContent ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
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
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) {
    setter.call(el, text);
  } else {
    el.value = text;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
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
      if (dir === 'to_element' && action.target) {
        const el = findElementByLocator(doc, action.target);
        if (!el) {
          throw new CodePilotError('BROWSER', 'ELEMENT_NOT_FOUND', 'Target element for scroll was not found.');
        }
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else if (dir === 'top') {
        window.scrollTo({ top: 0, behavior: 'auto' });
      } else if (dir === 'bottom') {
        window.scrollTo({ top: doc.documentElement.scrollHeight, behavior: 'auto' });
      } else if (dir === 'up') {
        window.scrollBy({ top: -Math.max(300, Math.floor(window.innerHeight * 0.7)), behavior: 'auto' });
      } else {
        window.scrollBy({ top: Math.max(300, Math.floor(window.innerHeight * 0.7)), behavior: 'auto' });
      }
      const afterY = window.scrollY;
      return {
        ok: true,
        actionType: 'scroll',
        summary: `Scrolled ${dir} (y: ${Math.round(beforeY)} -> ${Math.round(afterY)}).`,
        verifiedOutcome: true,
        stateChanged: afterY !== beforeY || dir === 'to_element',
        beforeUrl,
        afterUrl: doc.location?.href ?? url,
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
      const el = findElementByLocator(doc, action.target);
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
      el.focus();
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      el.click();

      const domMutated = await waitForShortDomReaction(doc, 450);
      const afterObs = buildPageObservation({ doc, url: doc.location?.href ?? url, tabId, adapter, editorDetector });
      const afterUrl = afterObs.url;
      const stateChanged =
        domMutated || afterUrl !== beforeUrl || afterObs.domSignature !== beforeObs.domSignature;

      return {
        ok: true,
        actionType: 'click',
        summary: `Clicked "${getAccessibleName(doc, el) || el.tagName.toLowerCase()}".`,
        verifiedOutcome: stateChanged || el instanceof HTMLButtonElement || el instanceof HTMLAnchorElement,
        stateChanged,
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
      const el = findElementByLocator(doc, action.target);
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

      if (el instanceof HTMLInputElement && el.type.toLowerCase() === 'password') {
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
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        setNativeInputValue(el, action.text);
        verified = el.value === action.text;
      } else if (el.getAttribute('contenteditable') === 'true') {
        el.textContent = action.text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        verified = (el.textContent ?? '').includes(action.text);
      } else {
        throw new CodePilotError(
          'BROWSER',
          'ELEMENT_NOT_EDITABLE',
          `Element <${el.tagName.toLowerCase()}> does not accept text input.`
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
      const el = findElementByLocator(doc, action.target);
      if (!el) {
        throw new CodePilotError('BROWSER', 'ELEMENT_NOT_FOUND', 'Dropdown element not found.');
      }
      const interactable = isElementInteractable(el);
      if (!interactable.ok) {
        throw new CodePilotError('BROWSER', 'ELEMENT_NOT_INTERACTABLE', interactable.reason ?? 'Dropdown is not interactable.');
      }

      const desired = action.optionValue.trim().toLowerCase();
      if (el instanceof HTMLSelectElement) {
        const option = [...el.options].find(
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
        el.value = option.value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        await waitForShortDomReaction(doc, 300);
        return {
          ok: el.value === option.value,
          actionType: 'select_option',
          summary: `Selected option "${option.textContent?.trim() || option.value}".`,
          verifiedOutcome: el.value === option.value,
          stateChanged: true,
          beforeUrl,
          afterUrl: doc.location?.href ?? url,
          timestamp: Date.now(),
        };
      }

      // Custom combobox / SlimSelect support
      el.click();
      await waitForShortDomReaction(doc, 350);
      const customOptions = [...doc.querySelectorAll('.ss-option, [role="option"]')];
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
