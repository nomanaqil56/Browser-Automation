import { serializeError, CodePilotError } from '@/shared/errors';
import type {
  ExtensionMessage,
  GeminiConnectionState,
  GeminiTabStatus,
  GeminiUIDiagnostics,
  MessageResponse,
} from '@/shared/types';
import { isValidExtensionMessage } from '@/shared/validators';

declare global {
  interface Window {
    __BROWSER_AUTOMATION_GEMINI_INSTALLED__?: boolean;
  }
}

export interface GeminiPromptCompletion {
  text: string;
  responseIndex: number;
  conversationUrl: string;
  completedAt: number;
  durationMs: number;
}

function isElementVisibleOrLayoutless(el: Element | null): el is HTMLElement {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  // In jsdom tests rects are 0x0; in real Chrome visible elements have positive dimensions
  const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
  if (!isJsdom && rect.width === 0 && rect.height === 0) {
    return false;
  }
  return true;
}

export function findGeminiComposer(doc: Document): HTMLElement | null {
  const selectors = [
    'rich-textarea .ql-editor[role="textbox"][contenteditable="true"]',
    'rich-textarea [contenteditable="true"]:not(.ql-clipboard)',
    'div[role="textbox"][contenteditable="true"]:not(.ql-clipboard)',
    '[contenteditable="true"][aria-label*="prompt" i]:not(.ql-clipboard)',
    '[contenteditable="true"][aria-label*="gemini" i]:not(.ql-clipboard)',
    'textarea[aria-label*="prompt" i]',
    'textarea[placeholder*="prompt" i]',
  ];
  for (const sel of selectors) {
    const candidates = doc.querySelectorAll(sel);
    for (const el of candidates) {
      if (el.classList.contains('ql-clipboard')) continue;
      if (isElementVisibleOrLayoutless(el)) {
        return el;
      }
    }
  }
  return null;
}

export function findGeminiSendButton(doc: Document): HTMLButtonElement | null {
  const selectors = [
    'button[aria-label="Send message"]',
    'button[aria-label*="Send" i]',
    'button.send-button',
    'input-container button[aria-label*="Submit" i]',
  ];
  for (const sel of selectors) {
    for (const el of doc.querySelectorAll(sel)) {
      if (el instanceof HTMLButtonElement && isElementVisibleOrLayoutless(el)) {
        return el;
      }
    }
  }
  const iconButtons = doc.querySelectorAll('input-container button, input-area-v2 button');
  for (const btn of iconButtons) {
    if (!(btn instanceof HTMLButtonElement) || !isElementVisibleOrLayoutless(btn)) continue;
    const icon = btn.querySelector('mat-icon[fonticon="send"], mat-icon[data-mat-icon-name="send"]');
    if (icon) return btn;
  }
  return null;
}

export function findGeminiStopButton(doc: Document): HTMLButtonElement | null {
  const selectors = [
    'button[aria-label*="Stop" i]',
    'button.stop-button',
  ];
  for (const sel of selectors) {
    for (const el of doc.querySelectorAll(sel)) {
      if (el instanceof HTMLButtonElement && isElementVisibleOrLayoutless(el)) {
        return el;
      }
    }
  }
  const iconButtons = doc.querySelectorAll('input-container button, input-area-v2 button');
  for (const btn of iconButtons) {
    if (!(btn instanceof HTMLButtonElement) || !isElementVisibleOrLayoutless(btn)) continue;
    const icon = btn.querySelector('mat-icon[fonticon="stop"], mat-icon[data-mat-icon-name="stop"]');
    if (icon) return btn;
  }
  return null;
}

function hasVisibleSignInPrompt(doc: Document): boolean {
  if (doc.querySelector('a[href*="accounts.google.com/ServiceLogin"]')) {
    return true;
  }
  const authButtons = doc.querySelectorAll('button, a');
  for (const el of authButtons) {
    if (!isElementVisibleOrLayoutless(el)) continue;
    const txt = (el.textContent ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (txt === 'sign in' || txt === 'sign in to continue') {
      return true;
    }
  }
  const bodyText = (doc.body?.textContent ?? '').slice(0, 3000);
  if (/sign in to save activity|sign in to continue to gemini/i.test(bodyText)) {
    return true;
  }
  return false;
}

function hasGoogleAccountIndicator(doc: Document): boolean {
  return Boolean(
    doc.querySelector(
      'a[aria-label*="Google Account" i], button[aria-label*="Google Account" i], top-bar-actions img[src*="googleusercontent.com"], sidenav-mavatar-footer img[src*="googleusercontent.com"]'
    )
  );
}

function hasCaptchaOrSorryPage(doc: Document, url: string): boolean {
  if (/accounts\.google\.com\/v3\/signin\/challenge|google\.com\/sorry/i.test(url)) {
    return true;
  }
  if (doc.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], #captcha-form, [id*="captcha" i]')) {
    return true;
  }
  const bodyText = (doc.body?.textContent ?? '').slice(0, 4000);
  return /verify you are human|unusual traffic from your computer network|complete the security check/i.test(
    bodyText
  );
}

function detectRateLimitOrErrorBanner(doc: Document): string | null {
  const errorRegions = doc.querySelectorAll('resque-banner, [role="alert"], .error-message, .snackbar-container');
  for (const region of errorRegions) {
    if (!isElementVisibleOrLayoutless(region)) continue;
    const txt = (region.textContent ?? '').trim();
    if (
      txt &&
      /rate limit|too many requests|usage limit|reached your limit|temporarily unavailable|something went wrong|try again later/i.test(
        txt
      )
    ) {
      return txt.slice(0, 240);
    }
  }
  return null;
}

export function getResponseContainers(doc: Document): Element[] {
  const primary = [...doc.querySelectorAll('model-response')];
  if (primary.length > 0) return primary;

  const roleModel = [...doc.querySelectorAll('[data-message-author-role="model"]')];
  if (roleModel.length > 0) return roleModel;

  const responseContainer = [...doc.querySelectorAll('response-container')];
  if (responseContainer.length > 0) return responseContainer;

  const msgContent = [...doc.querySelectorAll('message-content')].filter(
    (el) => !el.closest('user-query')
  );
  if (msgContent.length > 0) return msgContent;

  return [...doc.querySelectorAll('.model-response-text')];
}

export function extractCleanResponseText(container: Element): string {
  const clone = container.cloneNode(true) as Element;

  const noiseSelectors = [
    'button',
    'mat-icon',
    'tts-control-v2',
    'model-thoughts',
    '.thoughts-header',
    '.response-footer',
    '.code-block-decoration',
    '[aria-label*="Copy" i]',
    '[aria-label*="Listen" i]',
    '[aria-label*="Good response" i]',
    '[aria-label*="Bad response" i]',
    '.sr-only',
    '.cdk-visually-hidden',
  ];
  for (const sel of noiseSelectors) {
    for (const node of clone.querySelectorAll(sel)) {
      node.remove();
    }
  }

  // Reconstruct <pre> blocks as fenced code blocks so JSON or code blocks keep structure
  for (const pre of clone.querySelectorAll('pre')) {
    const codeText = (pre.textContent ?? '').trim();
    if (codeText && !codeText.startsWith('```')) {
      const replacement = clone.ownerDocument.createTextNode(`\n\`\`\`\n${codeText}\n\`\`\`\n`);
      pre.replaceWith(replacement);
    }
  }

  return (clone.textContent ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function inspectGeminiDomState(doc: Document, url: string, tabId: number | null = null): GeminiTabStatus {
  const now = Date.now();
  const isAccountsRedirect = /^https:\/\/accounts\.google\.com/i.test(url);
  const hasCaptcha = hasCaptchaOrSorryPage(doc, url);
  const hasSignInPrompt = isAccountsRedirect || hasVisibleSignInPrompt(doc);
  const hasAccountIndicator = hasGoogleAccountIndicator(doc);
  const composer = findGeminiComposer(doc);
  const sendButton = findGeminiSendButton(doc);
  const stopButton = findGeminiStopButton(doc);
  const hasSubmitOrInputArea = Boolean(
    sendButton ||
      stopButton ||
      doc.querySelector('input-area-v2, button[aria-label*="Dictate" i]')
  );
  const rateLimitBanner = detectRateLimitOrErrorBanner(doc);
  const responses = getResponseContainers(doc);

  const diagnostics: GeminiUIDiagnostics = {
    hasComposer: Boolean(composer),
    hasSendButton: Boolean(sendButton),
    hasStopButton: Boolean(stopButton),
    hasSignInPrompt,
    hasAccountIndicator,
    hasCaptcha,
    hasRateLimitBanner: Boolean(rateLimitBanner),
  };

  let state: GeminiConnectionState;
  let authenticated = false;
  let interfaceReady = false;
  let errorCode: string | undefined;
  let errorMessage: string | undefined;

  if (hasCaptcha) {
    state = 'blocked_captcha';
    errorCode = 'GEMINI_CAPTCHA_BLOCKED';
    errorMessage = 'Gemini requires human CAPTCHA or security verification in the browser tab.';
  } else if (isAccountsRedirect || (hasSignInPrompt && !hasAccountIndicator)) {
    state = 'unauthenticated';
    errorCode = 'GEMINI_AUTH_REQUIRED';
    errorMessage = 'Gemini tab is not signed in. Please sign in to your Google account in the Gemini tab.';
  } else if (rateLimitBanner) {
    state = 'rate_limited';
    authenticated = true;
    interfaceReady = Boolean(composer);
    errorCode = 'GEMINI_RATE_LIMITED';
    errorMessage = rateLimitBanner;
  } else if (!composer || !hasSubmitOrInputArea) {
    if (doc.readyState !== 'complete') {
      state = 'connecting';
      authenticated = false;
      errorCode = 'GEMINI_LOADING';
      errorMessage = 'Gemini tab is still loading. Click Verify again once the page finishes loading.';
    } else {
      state = 'ui_changed';
      authenticated = hasAccountIndicator || !hasSignInPrompt;
      errorCode = 'GEMINI_UI_CHANGED';
      errorMessage =
        'Gemini prompt composer or input controls were not detected. The Gemini web interface may not have finished loading or its UI selectors changed.';
    }
  } else {
    authenticated = true;
    interfaceReady = true;
    state = stopButton ? 'generating' : 'connected';
  }

  return {
    state,
    tabId,
    url,
    title: doc.title || 'Google Gemini',
    authenticated,
    interfaceReady,
    isGenerating: Boolean(stopButton),
    conversationUrl: url,
    messageCount: responses.length,
    lastCheckedAt: now,
    errorCode,
    errorMessage,
    diagnostics,
  };
}

function populateComposer(composer: HTMLElement, prompt: string): void {
  composer.focus();

  if (composer instanceof HTMLTextAreaElement || composer instanceof HTMLInputElement) {
    const proto =
      composer instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) {
      setter.call(composer, prompt);
    } else {
      composer.value = prompt;
    }
    composer.dispatchEvent(new Event('input', { bubbles: true }));
    composer.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }

  // Quill / contenteditable rich-textarea
  const doc = composer.ownerDocument;
  composer.innerHTML = '';
  const lines = prompt.split('\n');
  for (const line of lines) {
    const p = doc.createElement('p');
    if (line.length > 0) {
      p.textContent = line;
    } else {
      p.appendChild(doc.createElement('br'));
    }
    composer.appendChild(p);
  }
  composer.classList.remove('ql-blank');

  try {
    const sel = composer.ownerDocument.getSelection?.();
    if (sel) {
      const range = composer.ownerDocument.createRange();
      range.selectNodeContents(composer);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  } catch {
    // Ignore selection errors in headless/synthetic DOMs
  }

  try {
    composer.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertText',
        data: prompt,
      })
    );
  } catch {
    composer.dispatchEvent(new Event('input', { bubbles: true }));
  }
  composer.dispatchEvent(new Event('change', { bubbles: true }));
  composer.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: ' ' }));
}

function dataUrlToImageFile(dataUrl: string, fileName = 'browser-screen.jpg'): File | null {
  try {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx <= 0) return null;
    const header = dataUrl.slice(0, commaIdx);
    const mimeMatch = /^data:([^;]+);base64$/i.exec(header);
    const mimeType = mimeMatch?.[1] ?? 'image/jpeg';
    const binary = atob(dataUrl.slice(commaIdx + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new File([bytes], fileName, { type: mimeType });
  } catch {
    return null;
  }
}

function countAttachedImagePreviews(doc: Document): number {
  return doc.querySelectorAll(
    'img[src^="blob:"], [aria-label*="Remove image" i], [aria-label*="Remove file" i], [data-test-id*="image-preview" i], upload-image-preview, .image-preview'
  ).length;
}

async function attachScreenshotToGeminiComposer(
  doc: Document,
  composer: HTMLElement,
  imageDataUrl: string
): Promise<boolean> {
  const file = dataUrlToImageFile(imageDataUrl);
  if (!file || typeof DataTransfer === 'undefined') {
    return false;
  }

  const beforePreviewCount = countAttachedImagePreviews(doc);
  const transfer = new DataTransfer();
  transfer.items.add(file);

  composer.focus();
  if (typeof ClipboardEvent !== 'undefined') {
    const pasteEvent = new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: transfer,
    });
    composer.dispatchEvent(pasteEvent);
  }

  const fileInput = doc.querySelector('input[type="file"][accept*="image" i], input[type="file"]') as
    | HTMLInputElement
    | null;

  await new Promise((resolve) => setTimeout(resolve, 450));
  if (countAttachedImagePreviews(doc) > beforePreviewCount) {
    return true;
  }

  if (fileInput) {
    try {
      Object.defineProperty(fileInput, 'files', {
        configurable: true,
        get: () => transfer.files,
      });
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 450));
      if (countAttachedImagePreviews(doc) > beforePreviewCount) {
        return true;
      }
    } catch {
      // Ignore strict DataTransfer/Input restrictions and fail honestly below.
    }
  }

  return false;
}

function isSendButtonEnabled(btn: HTMLButtonElement | null): btn is HTMLButtonElement {
  if (!btn) return false;
  return !btn.disabled && btn.getAttribute('aria-disabled') !== 'true';
}

export function createGeminiContentController(targetDoc: Document = document, overrideUrl?: string) {
  const getUrl = () => overrideUrl ?? targetDoc.location?.href ?? window.location.href;
  let activePromptAbort: (() => void) | null = null;

  function waitForSendEnabled(timeoutMs = 3000): Promise<HTMLButtonElement> {
    const existing = findGeminiSendButton(targetDoc);
    if (isSendButtonEnabled(existing)) {
      return Promise.resolve(existing);
    }

    return new Promise((resolve, reject) => {
      const root =
        targetDoc.querySelector('input-container, input-area-v2') ?? targetDoc.body;
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const observer = new MutationObserver(() => {
        const btn = findGeminiSendButton(targetDoc);
        if (isSendButtonEnabled(btn) && !settled) {
          settled = true;
          observer.disconnect();
          if (timer) clearTimeout(timer);
          resolve(btn);
        }
      });

      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        observer.disconnect();
        const btn = findGeminiSendButton(targetDoc);
        if (isSendButtonEnabled(btn)) {
          resolve(btn);
        } else {
          reject(
            new CodePilotError(
              'GEMINI',
              'GEMINI_UI_CHANGED',
              btn
                ? 'Gemini Send button remained disabled after entering the prompt.'
                : 'Gemini Send button could not be found after entering the prompt.'
            )
          );
        }
      }, timeoutMs);

      if (root) {
        observer.observe(root, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['disabled', 'aria-disabled', 'class'],
        });
      }
    });
  }

  async function sendPromptAndWait(params: {
    prompt: string;
    imageDataUrl?: string;
    startNewChat?: boolean;
    timeoutMs?: number;
  }): Promise<GeminiPromptCompletion> {
    if (activePromptAbort) {
      activePromptAbort();
      activePromptAbort = null;
    }

    const startTime = Date.now();
    const timeoutMs = Math.max(5000, Math.min(300000, params.timeoutMs ?? 90000));

    if (params.startNewChat) {
      const newChatEl = targetDoc.querySelector(
        'a[aria-label="New chat"], button[aria-label*="New chat" i]'
      ) as HTMLElement | null;
      if (newChatEl) {
        const prevContainerCount = getResponseContainers(targetDoc).length;
        newChatEl.click();
        await new Promise<void>((resolve) => {
          let done = false;
          const finishWait = () => {
            if (done) return;
            done = true;
            obs?.disconnect();
            clearTimeout(waitTimer);
            resolve();
          };
          const obs =
            targetDoc.body && prevContainerCount > 0
              ? new MutationObserver(() => {
                  if (getResponseContainers(targetDoc).length === 0 && findGeminiComposer(targetDoc)) {
                    finishWait();
                  }
                })
              : null;
          if (obs && targetDoc.body) {
            obs.observe(targetDoc.body, { childList: true, subtree: true });
          }
          const waitTimer = setTimeout(finishWait, prevContainerCount > 0 ? 1500 : 200);
        });
      }
    }

    const initialStatus = inspectGeminiDomState(targetDoc, getUrl());
    if (!initialStatus.authenticated) {
      throw new CodePilotError(
        'GEMINI',
        initialStatus.errorCode ?? 'GEMINI_AUTH_REQUIRED',
        initialStatus.errorMessage ?? 'Gemini session is not authenticated.'
      );
    }
    if (!initialStatus.interfaceReady) {
      throw new CodePilotError(
        'GEMINI',
        initialStatus.errorCode ?? 'GEMINI_UI_CHANGED',
        initialStatus.errorMessage ?? 'Gemini chat interface is unavailable.'
      );
    }
    if (initialStatus.isGenerating) {
      throw new CodePilotError(
        'GEMINI',
        'GEMINI_BUSY',
        'Gemini is currently generating another response. Wait for it to finish or cancel it first.'
      );
    }

    const composer = findGeminiComposer(targetDoc);
    if (!composer) {
      throw new CodePilotError(
        'GEMINI',
        'GEMINI_UI_CHANGED',
        'Gemini prompt composer disappeared before sending.'
      );
    }

    const beforeContainers = getResponseContainers(targetDoc);
    const beforeCount = beforeContainers.length;
    const beforeLastText =
      beforeCount > 0 ? extractCleanResponseText(beforeContainers[beforeCount - 1]!) : '';

    if (params.imageDataUrl) {
      const attached = await attachScreenshotToGeminiComposer(
        targetDoc,
        composer,
        params.imageDataUrl
      );
      if (!attached) {
        throw new CodePilotError(
          'GEMINI',
          'VISION_ATTACHMENT_UNSUPPORTED',
          'Gemini Web composer did not accept programmatic screenshot attachment in this browser session. Use Google Gemini API, OpenAI Vision, or Local LM Studio VLM for visual computer-use automation.',
          { recoverable: true }
        );
      }
    }

    populateComposer(composer, params.prompt);
    const sendButton = await waitForSendEnabled(3000);
    sendButton.click();

    return new Promise<GeminiPromptCompletion>((resolve, reject) => {
      let settled = false;
      let generationStarted = false;
      let sawStopButton = false;
      let lastObservedText = '';
      let settleTimer: ReturnType<typeof setTimeout> | null = null;
      let emptySettleTimer: ReturnType<typeof setTimeout> | null = null;
      let hardTimeout: ReturnType<typeof setTimeout> | null = null;
      let watchdogInterval: ReturnType<typeof setInterval> | null = null;
      let observer: MutationObserver | null = null;

      const cleanup = () => {
        if (settleTimer) clearTimeout(settleTimer);
        if (emptySettleTimer) clearTimeout(emptySettleTimer);
        if (hardTimeout) clearTimeout(hardTimeout);
        if (watchdogInterval) clearInterval(watchdogInterval);
        observer?.disconnect();
        if (activePromptAbort === abortCurrent) {
          activePromptAbort = null;
        }
      };

      const fail = (err: CodePilotError) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const finish = (text: string, responseIndex: number) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({
          text,
          responseIndex,
          conversationUrl: getUrl(),
          completedAt: Date.now(),
          durationMs: Date.now() - startTime,
        });
      };

      const abortCurrent = () => {
        const stopBtn = findGeminiStopButton(targetDoc);
        stopBtn?.click();
        fail(
          new CodePilotError(
            'GEMINI',
            'REQUEST_CANCELLED',
            'Gemini prompt generation was cancelled.'
          )
        );
      };

      activePromptAbort = abortCurrent;

      const evaluateDom = () => {
        if (settled) return;
        const status = inspectGeminiDomState(targetDoc, getUrl());

        if (status.state === 'blocked_captcha') {
          fail(
            new CodePilotError(
              'GEMINI',
              'GEMINI_CAPTCHA_BLOCKED',
              status.errorMessage ?? 'CAPTCHA required in Gemini tab.'
            )
          );
          return;
        }

        if (status.state === 'unauthenticated') {
          fail(
            new CodePilotError(
              'GEMINI',
              'GEMINI_AUTH_EXPIRED',
              'Gemini authentication expired or sign-in dialog appeared during generation.'
            )
          );
          return;
        }

        if (status.state === 'rate_limited') {
          fail(
            new CodePilotError(
              'GEMINI',
              'GEMINI_RATE_LIMITED',
              status.errorMessage ?? 'Gemini rate limit reached.'
            )
          );
          return;
        }

        const containers = getResponseContainers(targetDoc);
        const latestContainer =
          containers.length > beforeCount
            ? containers[containers.length - 1]
            : containers.length > 0
              ? containers[containers.length - 1]
              : undefined;

        const currentText = latestContainer ? extractCleanResponseText(latestContainer) : '';
        const hasNewContainer = containers.length > beforeCount;
        const textChangedFromBefore =
          currentText.length > 0 && (hasNewContainer || currentText !== beforeLastText);

        if (status.isGenerating || hasNewContainer || textChangedFromBefore) {
          generationStarted = true;
        }
        if (status.isGenerating) {
          sawStopButton = true;
          if (emptySettleTimer) {
            clearTimeout(emptySettleTimer);
            emptySettleTimer = null;
          }
        }

        if (!generationStarted) return;

        if (status.isGenerating) {
          if (settleTimer) {
            clearTimeout(settleTimer);
            settleTimer = null;
          }
          lastObservedText = currentText;
          return;
        }

        if (textChangedFromBefore) {
          if (emptySettleTimer) {
            clearTimeout(emptySettleTimer);
            emptySettleTimer = null;
          }
          if (currentText !== lastObservedText || !settleTimer) {
            lastObservedText = currentText;
            if (settleTimer) clearTimeout(settleTimer);
            settleTimer = setTimeout(() => {
              const latestStatus = inspectGeminiDomState(targetDoc, getUrl());
              if (latestStatus.isGenerating) return;
              const finalContainers = getResponseContainers(targetDoc);
              const finalNode = finalContainers[finalContainers.length - 1];
              const finalText = finalNode ? extractCleanResponseText(finalNode) : lastObservedText;
              if (finalText.trim().length > 0) {
                finish(finalText, finalContainers.length - 1);
              }
            }, 600);
          }
        } else if (sawStopButton && !emptySettleTimer) {
          emptySettleTimer = setTimeout(() => {
            const latestStatus = inspectGeminiDomState(targetDoc, getUrl());
            if (latestStatus.isGenerating) return;
            const finalContainers = getResponseContainers(targetDoc);
            const checkNode =
              finalContainers.length > beforeCount
                ? finalContainers[finalContainers.length - 1]
                : undefined;
            const checkText = checkNode ? extractCleanResponseText(checkNode) : '';
            if (!checkText.trim()) {
              fail(
                new CodePilotError(
                  'GEMINI',
                  'GEMINI_INCOMPLETE_RESPONSE',
                  'Gemini finished or stopped generating without producing a response.'
                )
              );
            }
          }, 1500);
        }
      };

      const observeTarget =
        targetDoc.querySelector('chat-window, main') ?? targetDoc.body ?? targetDoc.documentElement;
      if (observeTarget) {
        observer = new MutationObserver(() => {
          evaluateDom();
        });
        observer.observe(observeTarget, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
        });
      }

      // Lightweight periodic verification in case URL redirects or shadow state mutates outside chat-window
      watchdogInterval = setInterval(evaluateDom, 500);

      hardTimeout = setTimeout(() => {
        const containers = getResponseContainers(targetDoc);
        const partial =
          containers.length > beforeCount
            ? extractCleanResponseText(containers[containers.length - 1]!)
            : '';
        fail(
          new CodePilotError(
            'GEMINI',
            'GEMINI_TIMEOUT',
            partial
              ? 'Gemini response timed out before generation finished.'
              : 'Timed out waiting for Gemini to respond.',
            { details: partial ? partial.slice(0, 300) : undefined }
          )
        );
      }, timeoutMs);

      // Run an immediate check in case synchronous DOM update already occurred
      queueMicrotask(evaluateDom);
    });
  }

  async function handleMessage(message: unknown): Promise<MessageResponse> {
    if (!isValidExtensionMessage(message)) {
      return {
        ok: false,
        error: {
          category: 'VALIDATION',
          code: 'INVALID_MESSAGE',
          message: 'Malformed message received by Gemini bridge content script.',
          recoverable: true,
        },
      };
    }

    try {
      const msg = message as ExtensionMessage;
      switch (msg.type) {
        case 'PING':
          return { ok: true, data: { ready: true, geminiContent: true, url: getUrl() } };

        case 'GEMINI_CHECK_STATUS':
          return { ok: true, data: inspectGeminiDomState(targetDoc, getUrl()) };

        case 'GEMINI_SEND_PROMPT': {
          const payload = (msg.payload ?? {}) as {
            prompt?: string;
            imageDataUrl?: string;
            startNewChat?: boolean;
            timeoutMs?: number;
          };
          if (typeof payload.prompt !== 'string' || !payload.prompt.trim()) {
            throw new CodePilotError('VALIDATION', 'INVALID_PAYLOAD', 'Gemini prompt text cannot be empty.');
          }
          const result = await sendPromptAndWait({
            prompt: payload.prompt,
            imageDataUrl: typeof payload.imageDataUrl === 'string' ? payload.imageDataUrl : undefined,
            startNewChat: payload.startNewChat,
            timeoutMs: payload.timeoutMs,
          });
          return { ok: true, data: result };
        }

        case 'GEMINI_CANCEL_PROMPT': {
          if (activePromptAbort) {
            activePromptAbort();
            return { ok: true, data: { cancelled: true } };
          }
          const stopBtn = findGeminiStopButton(targetDoc);
          if (stopBtn) {
            stopBtn.click();
            return { ok: true, data: { cancelled: true } };
          }
          return { ok: true, data: { cancelled: false } };
        }

        case 'GEMINI_NEW_CHAT': {
          const newChatEl = targetDoc.querySelector(
            'a[aria-label="New chat"], button[aria-label*="New chat" i]'
          ) as HTMLElement | null;
          if (!newChatEl) {
            throw new CodePilotError(
              'GEMINI',
              'GEMINI_UI_CHANGED',
              'Could not locate the New Chat button in Gemini.'
            );
          }
          newChatEl.click();
          return { ok: true, data: { started: true } };
        }

        default:
          throw new CodePilotError(
            'VALIDATION',
            'UNHANDLED_MESSAGE',
            `Gemini content script does not handle ${msg.type}.`
          );
      }
    } catch (err) {
      return {
        ok: false,
        error: serializeError(err, 'GEMINI'),
      };
    }
  }

  return {
    handleMessage,
    inspectStatus: () => inspectGeminiDomState(targetDoc, getUrl()),
    sendPromptAndWait,
  };
}

if (typeof window !== 'undefined' && typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  if (!window.__BROWSER_AUTOMATION_GEMINI_INSTALLED__) {
    window.__BROWSER_AUTOMATION_GEMINI_INSTALLED__ = true;
    const controller = createGeminiContentController();
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      void controller.handleMessage(message).then(sendResponse);
      return true;
    });
  }
}
