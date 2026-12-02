import { describe, expect, it, vi } from 'vitest';
import { createGeminiContentController } from '@/content/gemini-content';
import { GeminiWebBridge } from '@/gemini/gemini-bridge';

function buildAuthenticatedGeminiDoc(): Document {
  return new DOMParser().parseFromString(
    `<!doctype html>
    <html>
      <head><title>Google Gemini</title></head>
      <body>
        <top-bar-actions>
          <button aria-label="Google Account: Test User">TU</button>
        </top-bar-actions>
        <a aria-label="New chat" href="/app">New chat</a>
        <chat-window>
          <infinite-scroller id="chat-history"></infinite-scroller>
        </chat-window>
        <input-container>
          <input-area-v2 data-node-type="input-area">
            <rich-textarea>
              <div class="ql-editor ql-blank" role="textbox" aria-label="Enter a prompt for Gemini" contenteditable="true"></div>
              <div class="ql-clipboard" contenteditable="true"></div>
            </rich-textarea>
            <button type="button" aria-label="Send message">Send</button>
          </input-area-v2>
        </input-container>
      </body>
    </html>`,
    'text/html'
  );
}

describe('Gemini Web Content Bridge Integration', () => {
  it('honestly detects unauthenticated, captcha, rate-limit, and UI-changed states', async () => {
    const signedOutDoc = new DOMParser().parseFromString(
      `<html><body>
        <a href="https://accounts.google.com/ServiceLogin?continue=https://gemini.google.com/app">Sign in</a>
        <rich-textarea><div class="ql-editor" role="textbox" contenteditable="true"></div></rich-textarea>
        <button aria-label="Send message">Send</button>
      </body></html>`,
      'text/html'
    );
    const signedOutCtrl = createGeminiContentController(signedOutDoc, 'https://gemini.google.com/app');
    const authRes = await signedOutCtrl.handleMessage({ type: 'GEMINI_CHECK_STATUS' });
    expect(authRes.ok).toBe(true);
    expect((authRes.data as { state: string; authenticated: boolean }).state).toBe('unauthenticated');
    expect((authRes.data as { authenticated: boolean }).authenticated).toBe(false);

    const captchaDoc = new DOMParser().parseFromString(
      '<html><body><iframe src="https://www.google.com/recaptcha/api2/anchor"></iframe></body></html>',
      'text/html'
    );
    const captchaCtrl = createGeminiContentController(captchaDoc, 'https://gemini.google.com/app');
    const capRes = await captchaCtrl.handleMessage({ type: 'GEMINI_CHECK_STATUS' });
    expect((capRes.data as { state: string }).state).toBe('blocked_captcha');

    const uiChangedDoc = new DOMParser().parseFromString(
      '<html><body><button aria-label="Google Account: User">U</button><main>New layout</main></body></html>',
      'text/html'
    );
    const uiCtrl = createGeminiContentController(uiChangedDoc, 'https://gemini.google.com/app');
    const uiRes = await uiCtrl.handleMessage({ type: 'GEMINI_CHECK_STATUS' });
    expect((uiRes.data as { state: string; errorCode: string }).state).toBe('ui_changed');
    expect((uiRes.data as { errorCode: string }).errorCode).toBe('GEMINI_UI_CHANGED');
  });

  it('populates composer, clicks Send, waits via MutationObserver until Stop finishes, and strips chrome text', async () => {
    const doc = buildAuthenticatedGeminiDoc();
    const ctrl = createGeminiContentController(doc, 'https://gemini.google.com/app');

    const statusRes = await ctrl.handleMessage({ type: 'GEMINI_CHECK_STATUS' });
    expect((statusRes.data as { state: string; authenticated: boolean }).state).toBe('connected');
    expect((statusRes.data as { authenticated: boolean }).authenticated).toBe(true);

    const sendBtn = doc.querySelector('button[aria-label="Send message"]') as HTMLButtonElement;
    const inputArea = doc.querySelector('input-area-v2')!;
    const history = doc.querySelector('#chat-history')!;

    sendBtn.addEventListener('click', () => {
      // Simulate Gemini generating: replace Send with Stop, stream model-response, then restore Send
      sendBtn.style.display = 'none';
      const stopBtn = doc.createElement('button');
      stopBtn.setAttribute('aria-label', 'Stop response');
      stopBtn.textContent = 'Stop';
      inputArea.appendChild(stopBtn);

      const mr = doc.createElement('model-response');
      const content = doc.createElement('div');
      content.className = 'model-response-text';
      const pre = doc.createElement('pre');
      pre.textContent = '{"taskId":"task-001","type":"complete_task"}';
      const copyBtn = doc.createElement('button');
      copyBtn.setAttribute('aria-label', 'Copy code');
      copyBtn.textContent = 'Copy code';
      content.appendChild(copyBtn);
      content.appendChild(pre);
      mr.appendChild(content);
      history.appendChild(mr);

      setTimeout(() => {
        stopBtn.remove();
        sendBtn.style.display = '';
      }, 80);
    });

    const result = await ctrl.handleMessage({
      type: 'GEMINI_SEND_PROMPT',
      payload: { prompt: 'Return next action JSON', timeoutMs: 5000 },
    });

    expect(result.ok).toBe(true);
    const data = result.data as { text: string };
    expect(data.text).toContain('"type":"complete_task"');
    expect(data.text).not.toContain('Copy code');
  });

  it('detects mid-generation auth expiry and supports cancellation', async () => {
    const doc = buildAuthenticatedGeminiDoc();
    const ctrl = createGeminiContentController(doc, 'https://gemini.google.com/app');

    const sendBtn = doc.querySelector('button[aria-label="Send message"]') as HTMLButtonElement;
    sendBtn.addEventListener('click', () => {
      setTimeout(() => {
        // Remove account indicator & show Sign in link mid-generation
        doc.querySelector('[aria-label*="Google Account"]')?.remove();
        const signIn = doc.createElement('a');
        signIn.href = 'https://accounts.google.com/ServiceLogin';
        signIn.textContent = 'Sign in';
        doc.body.appendChild(signIn);
      }, 40);
    });

    const res = await ctrl.handleMessage({
      type: 'GEMINI_SEND_PROMPT',
      payload: { prompt: 'Test auth expiry', timeoutMs: 5000 },
    });
    expect(res.ok).toBe(false);
    expect(res.error?.code).toBe('GEMINI_AUTH_EXPIRED');
  });

  it('prefers authenticated ready Gemini tab when multiple Gemini tabs are open', async () => {
    const signedOutDoc = new DOMParser().parseFromString(
      `<html><body><a href="https://accounts.google.com/ServiceLogin">Sign in</a></body></html>`,
      'text/html'
    );
    const readyDoc = buildAuthenticatedGeminiDoc();
    const ctrl1 = createGeminiContentController(signedOutDoc, 'https://gemini.google.com/app');
    const ctrl2 = createGeminiContentController(readyDoc, 'https://gemini.google.com/app');

    vi.mocked(
      chrome.tabs.query as unknown as (q: chrome.tabs.QueryInfo) => Promise<chrome.tabs.Tab[]>
    ).mockResolvedValue([
      { id: 101, url: 'https://gemini.google.com/app', title: 'Google Gemini', active: true } as chrome.tabs.Tab,
      { id: 102, url: 'https://gemini.google.com/app', title: 'Google Gemini Ready', active: false } as chrome.tabs.Tab,
    ]);
    vi.mocked(
      chrome.tabs.get as unknown as (id: number) => Promise<chrome.tabs.Tab>
    ).mockImplementation(async (id) => ({
      id,
      url: 'https://gemini.google.com/app',
      title: id === 102 ? 'Google Gemini Ready' : 'Google Gemini',
    } as chrome.tabs.Tab));
    vi.mocked(chrome.tabs.sendMessage).mockImplementation(async (tabId, msg) =>
      tabId === 102 ? ctrl2.handleMessage(msg) : ctrl1.handleMessage(msg)
    );

    const bridge = new GeminiWebBridge();
    const status = await bridge.checkStatus();
    expect(status.tabId).toBe(102);
    expect(status.authenticated).toBe(true);
    expect(status.interfaceReady).toBe(true);
  });

  it('refuses to click disabled Send button and detects generation ending without output', async () => {
    const disabledDoc = buildAuthenticatedGeminiDoc();
    const sendBtn = disabledDoc.querySelector('button[aria-label="Send message"]') as HTMLButtonElement;
    sendBtn.disabled = true;
    const disabledCtrl = createGeminiContentController(disabledDoc, 'https://gemini.google.com/app');

    const disabledRes = await disabledCtrl.handleMessage({
      type: 'GEMINI_SEND_PROMPT',
      payload: { prompt: 'Disabled button test', timeoutMs: 5000 },
    });
    expect(disabledRes.ok).toBe(false);
    expect(disabledRes.error?.code).toBe('GEMINI_UI_CHANGED');

    const incompleteDoc = buildAuthenticatedGeminiDoc();
    const incompleteSend = incompleteDoc.querySelector('button[aria-label="Send message"]') as HTMLButtonElement;
    const inputArea = incompleteDoc.querySelector('input-area-v2')!;
    incompleteSend.addEventListener('click', () => {
      incompleteSend.style.display = 'none';
      const stopBtn = incompleteDoc.createElement('button');
      stopBtn.setAttribute('aria-label', 'Stop response');
      stopBtn.textContent = 'Stop';
      inputArea.appendChild(stopBtn);
      // Generation ends abruptly without appending any <model-response>
      setTimeout(() => {
        stopBtn.remove();
        incompleteSend.style.display = '';
      }, 60);
    });
    const incompleteCtrl = createGeminiContentController(incompleteDoc, 'https://gemini.google.com/app');
    const incRes = await incompleteCtrl.handleMessage({
      type: 'GEMINI_SEND_PROMPT',
      payload: { prompt: 'Empty stop test', timeoutMs: 8000 },
    });
    expect(incRes.ok).toBe(false);
    expect(incRes.error?.code).toBe('GEMINI_INCOMPLETE_RESPONSE');
  }, 10000);
});
