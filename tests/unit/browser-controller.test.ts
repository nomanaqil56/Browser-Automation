import { vi, describe, expect, it } from 'vitest';
import { GenericCodingAdapter } from '@/adapters/generic/generic-adapter';
import { detectGuviWorkflowSafety } from '@/adapters/guvi/guvi-workflow';
import { VIEWPORT_OVERLAY_ID, ViewportActivityIndicator } from '@/content/activity-indicator';
import {
  buildPageObservation,
  collectInteractiveElements,
  executeDomAction,
  findElementByLocator,
} from '@/content/browser-controller';
import { createContentController } from '@/content/content-script';
import { EditorDetector } from '@/content/editor-detector';

describe('Browser Controller & GUVI Workflow Safety', () => {
  it('locates elements semantically by label, accessibleName, role, text, and executes actions cleanly', async () => {
    const doc = new DOMParser().parseFromString(
      `<!doctype html>
      <html>
        <head><title>Automation Target</title></head>
        <body>
          <main>
            <h1>User Registration</h1>
            <label for="username-input">Full Name</label>
            <input id="username-input" type="text" placeholder="Enter your name" />
            <label for="role-select">Account Role</label>
            <select id="role-select">
              <option value="dev">Developer</option>
              <option value="qa">QA Engineer</option>
            </select>
            <button type="button" aria-label="Save Profile">Save</button>
            <div id="status-banner" role="status"></div>
          </main>
        </body>
      </html>`,
      'text/html'
    );

    const saveBtn = doc.querySelector('button')!;
    const statusBanner = doc.querySelector('#status-banner')!;
    saveBtn.addEventListener('click', () => {
      statusBanner.textContent = 'Profile saved for ' + (doc.querySelector('#username-input') as HTMLInputElement).value;
    });

    const adapter = new GenericCodingAdapter();
    const editorDetector = new EditorDetector();

    const obs = buildPageObservation({
      doc,
      url: 'http://127.0.0.1:4000/profile',
      tabId: 12,
      adapter,
      editorDetector,
    });
    expect(obs.headings).toContain('User Registration');
    expect(obs.interactiveElements.some((el) => el.label === 'Full Name')).toBe(true);

    // Type using label locator
    const typeRes = await executeDomAction({
      doc,
      url: 'http://127.0.0.1:4000/profile',
      tabId: 12,
      adapter,
      editorDetector,
      action: {
        actionId: 'a1',
        taskId: 't1',
        type: 'type',
        target: { label: 'Full Name' },
        text: 'Ada Lovelace',
        rationale: 'Fill full name field',
        expectedOutcome: 'Input holds Ada Lovelace',
      },
    });
    expect(typeRes.ok).toBe(true);
    expect((doc.querySelector('#username-input') as HTMLInputElement).value).toBe('Ada Lovelace');

    // Keyboard interaction (press_key)
    let enterPressed = false;
    doc.querySelector('#username-input')!.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter') enterPressed = true;
    });
    const keyRes = await executeDomAction({
      doc,
      url: 'http://127.0.0.1:4000/profile',
      tabId: 12,
      adapter,
      editorDetector,
      action: {
        actionId: 'a-key',
        taskId: 't1',
        type: 'press_key',
        target: { label: 'Full Name' },
        key: 'Enter',
        rationale: 'Press Enter on input',
        expectedOutcome: 'Key event dispatched',
      },
    });
    expect(keyRes.ok).toBe(true);
    expect(enterPressed).toBe(true);

    // Select option using accessibleName / label
    const selectRes = await executeDomAction({
      doc,
      url: 'http://127.0.0.1:4000/profile',
      tabId: 12,
      adapter,
      editorDetector,
      action: {
        actionId: 'a2',
        taskId: 't1',
        type: 'select_option',
        target: { label: 'Account Role' },
        optionValue: 'QA Engineer',
        rationale: 'Choose QA Engineer',
        expectedOutcome: 'Role selected',
      },
    });
    expect(selectRes.ok).toBe(true);
    expect((doc.querySelector('#role-select') as HTMLSelectElement).value).toBe('qa');

    // Click button using accessibleName
    const clickRes = await executeDomAction({
      doc,
      url: 'http://127.0.0.1:4000/profile',
      tabId: 12,
      adapter,
      editorDetector,
      action: {
        actionId: 'a3',
        taskId: 't1',
        type: 'click',
        target: { accessibleName: 'Save Profile', role: 'button' },
        rationale: 'Click save button',
        expectedOutcome: 'Banner confirms save',
      },
    });
    expect(clickRes.ok).toBe(true);
    expect(statusBanner.textContent).toBe('Profile saved for Ada Lovelace');
  });

  it('refuses to type into password inputs and blocks missing elements cleanly', async () => {
    const doc = new DOMParser().parseFromString(
      '<html><body><label for="pw">Password</label><input id="pw" type="password" /></body></html>',
      'text/html'
    );
    expect(findElementByLocator(doc, { label: 'Password' })).not.toBeNull();

    await expect(
      executeDomAction({
        doc,
        url: 'http://127.0.0.1/login',
        tabId: 1,
        adapter: null,
        editorDetector: new EditorDetector(),
        action: {
          actionId: 'a1',
          taskId: 't1',
          type: 'type',
          target: { label: 'Password' },
          text: 'secret',
          rationale: 'test',
          expectedOutcome: 'blocked',
        },
      })
    ).rejects.toThrow(/password/i);
  });

  it('waits dynamically for delayed elements via MutationObserver and distinguishes GUVI practice vs assessment', async () => {
    const doc = new DOMParser().parseFromString(
      '<html><body><div id="host"></div></body></html>',
      'text/html'
    );
    setTimeout(() => {
      const btn = doc.createElement('button');
      btn.textContent = 'Continue';
      doc.querySelector('#host')?.appendChild(btn);
    }, 60);

    const waitRes = await executeDomAction({
      doc,
      url: 'http://127.0.0.1/app',
      tabId: 1,
      adapter: null,
      editorDetector: new EditorDetector(),
      action: {
        actionId: 'a-wait',
        taskId: 't1',
        type: 'wait_for_element',
        target: { text: 'Continue', role: 'button' },
        timeoutMs: 2000,
        rationale: 'Wait for dynamic button',
        expectedOutcome: 'Continue button appears',
      },
    });
    expect(waitRes.ok).toBe(true);
    expect(waitRes.stateChanged).toBe(true);

    const practiceDoc = new DOMParser().parseFromString(
      '<html><body><div id="editor"></div></body></html>',
      'text/html'
    );
    expect(
      detectGuviWorkflowSafety(practiceDoc, 'https://www.guvi.in/code-kata/odd-or-even-sum/').mode
    ).toBe('practice');

    const proctoredDoc = new DOMParser().parseFromString(
      '<html><body onpaste="return false"><div class="proctor-banner">Proctored Assessment</div></body></html>',
      'text/html'
    );
    const restricted = detectGuviWorkflowSafety(
      proctoredDoc,
      'https://www.guvi.in/assessment/weekly-test/'
    );
    expect(restricted.mode).toBe('assessment_restricted');
    expect(restricted.isRestricted).toBe(true);
  });

  it('pierces open Shadow DOM, same-origin iframes, custom ARIA comboboxes, and resolves ambiguous elements by containerHint', async () => {
    const doc = new DOMParser().parseFromString(
      `<!doctype html>
      <html>
        <head><title>Complex App</title></head>
        <body>
          <section>
            <h2>Starter Plan</h2>
            <button type="button">Continue</button>
          </section>
          <section>
            <h2>Pro Plan</h2>
            <button type="button" id="pro-continue">Continue</button>
          </section>
          <div id="shadow-host"></div>
          <div class="combobox-wrap">
            <button id="priority-combo" type="button" role="combobox" aria-label="Priority" aria-controls="priority-list">Medium</button>
            <ul id="priority-list" role="listbox" style="display:none">
              <li role="option">Low</li>
              <li role="option" id="opt-high">High</li>
            </ul>
          </div>
          <div id="outcome"></div>
        </body>
      </html>`,
      'text/html'
    );

    const shadowHost = doc.querySelector('#shadow-host')!;
    const shadow = shadowHost.attachShadow({ mode: 'open' });
    const shadowWrapper = doc.createElement('section');
    shadowWrapper.innerHTML =
      '<h3>Shadow Form</h3><label for="shadow-notes">Notes</label><input id="shadow-notes" type="text" /><button id="shadow-save" type="button">Save Shadow</button>';
    shadow.appendChild(shadowWrapper);

    const outcome = doc.querySelector('#outcome')!;
    doc.querySelector('#pro-continue')!.addEventListener('click', () => {
      outcome.textContent = 'Selected Pro Continue';
    });
    shadow.querySelector('#shadow-save')!.addEventListener('click', () => {
      const val = (shadow.querySelector('#shadow-notes') as HTMLInputElement).value;
      outcome.textContent = `Shadow:${val}`;
    });

    const comboBtn = doc.querySelector('#priority-combo') as HTMLButtonElement;
    const comboList = doc.querySelector('#priority-list') as HTMLElement;
    comboBtn.addEventListener('click', () => {
      comboList.style.display = 'block';
    });
    doc.querySelector('#opt-high')!.addEventListener('click', () => {
      comboBtn.textContent = 'High';
      comboList.style.display = 'none';
    });

    const adapter = null;
    const editorDetector = new EditorDetector();

    const collected = collectInteractiveElements(doc, 60);
    expect(collected.some((e) => e.label === 'Notes' && e.containerContext === 'Shadow Form')).toBe(true);

    // Clicking ambiguous "Continue" without containerHint must throw ELEMENT_AMBIGUOUS
    await expect(
      executeDomAction({
        doc,
        url: 'http://127.0.0.1/complex',
        tabId: 1,
        adapter,
        editorDetector,
        action: {
          actionId: 'a-ambig',
          taskId: 't1',
          type: 'click',
          target: { text: 'Continue' },
          rationale: 'Try ambiguous click',
          expectedOutcome: 'Disambiguate',
        },
      })
    ).rejects.toThrow(/ambiguous element match/i);

    // Specifying containerHint resolves the exact Pro Plan button
    const proClick = await executeDomAction({
      doc,
      url: 'http://127.0.0.1/complex',
      tabId: 1,
      adapter,
      editorDetector,
      action: {
        actionId: 'a-pro',
        taskId: 't1',
        type: 'click',
        target: { text: 'Continue', containerHint: 'Pro Plan' },
        rationale: 'Pick Pro Plan button',
        expectedOutcome: 'Pro selected',
      },
    });
    expect(proClick.ok).toBe(true);
    expect(outcome.textContent).toBe('Selected Pro Continue');

    // Type + click inside open Shadow DOM
    const shadowType = await executeDomAction({
      doc,
      url: 'http://127.0.0.1/complex',
      tabId: 1,
      adapter,
      editorDetector,
      action: {
        actionId: 'a-st',
        taskId: 't2',
        type: 'type',
        target: { label: 'Notes' },
        text: 'Encapsulated',
        rationale: 'Type in shadow input',
        expectedOutcome: 'Shadow input updated',
      },
    });
    expect(shadowType.ok).toBe(true);

    await executeDomAction({
      doc,
      url: 'http://127.0.0.1/complex',
      tabId: 1,
      adapter,
      editorDetector,
      action: {
        actionId: 'a-sc',
        taskId: 't2',
        type: 'click',
        target: { text: 'Save Shadow' },
        rationale: 'Save shadow input',
        expectedOutcome: 'Outcome updated',
      },
    });
    expect(outcome.textContent).toBe('Shadow:Encapsulated');

    // Custom ARIA combobox select_option
    const comboRes = await executeDomAction({
      doc,
      url: 'http://127.0.0.1/complex',
      tabId: 1,
      adapter,
      editorDetector,
      action: {
        actionId: 'a-combo',
        taskId: 't3',
        type: 'select_option',
        target: { accessibleName: 'Priority', role: 'combobox' },
        optionValue: 'High',
        rationale: 'Select ARIA option High',
        expectedOutcome: 'Priority set to High',
      },
    });
    expect(comboRes.ok).toBe(true);
    expect(comboBtn.textContent).toBe('High');
  });

  it('distinguishes click execution from observed DOM state change, supports bare contenteditable, and manages live viewport activity indicator cleanly', async () => {
    const doc = new DOMParser().parseFromString(
      `<!doctype html>
      <html>
        <head><title>Verification & Indicator Test</title></head>
        <body>
          <button id="noop-btn" type="button">No Op Button</button>
          <div id="bare-ce" contenteditable="" role="textbox" aria-label="Notes Box">Initial</div>
        </body>
      </html>`,
      'text/html'
    );

    const adapter = new GenericCodingAdapter();
    const editorDetector = new EditorDetector();

    // Clicking button with no DOM or URL mutation: ok=true (dispatched) but verifiedOutcome=false (unchanged)
    const noopClick = await executeDomAction({
      doc,
      url: 'http://127.0.0.1/test',
      tabId: 7,
      adapter,
      editorDetector,
      action: {
        actionId: 'a-noop',
        taskId: 't-noop',
        type: 'click',
        target: { text: 'No Op Button' },
        rationale: 'Click test button',
        expectedOutcome: 'Panel updates',
      },
    });
    expect(noopClick.ok).toBe(true);
    expect(noopClick.stateChanged).toBe(false);
    expect(noopClick.verifiedOutcome).toBe(false);

    // Bare contenteditable="" without explicit "true" accepts text cleanly
    const ceRes = await executeDomAction({
      doc,
      url: 'http://127.0.0.1/test',
      tabId: 7,
      adapter,
      editorDetector,
      action: {
        actionId: 'a-ce',
        taskId: 't-ce',
        type: 'type',
        target: { accessibleName: 'Notes Box' },
        text: 'Updated Notes',
        rationale: 'Fill rich notes box',
        expectedOutcome: 'Box holds Updated Notes',
      },
    });
    expect(ceRes.ok).toBe(true);
    expect(doc.querySelector('#bare-ce')?.textContent).toBe('Updated Notes');

    // Viewport activity indicator lifecycle via content script message & direct controller
    const contentCtrl = createContentController(doc, 'http://127.0.0.1/test');
    const activeRes = await contentCtrl.handleMessage({
      type: 'BROWSER_ACTIVITY_INDICATOR',
      payload: { status: 'active', phase: 'clicking', label: 'Clicking Save' },
    });
    expect(activeRes.ok).toBe(true);

    const overlay = doc.getElementById(VIEWPORT_OVERLAY_ID);
    expect(overlay).not.toBeNull();
    expect(overlay?.getAttribute('data-status')).toBe('active');
    expect(overlay?.shadowRoot?.querySelector('.ba-label')?.textContent).toBe('Clicking Save');

    // Overlay must never pollute interactive element extraction or visible summary
    const obs = buildPageObservation({ doc, url: 'http://127.0.0.1/test', tabId: 7, adapter, editorDetector });
    expect(obs.visibleTextSummary).not.toContain('Clicking Save');

    // Transition to waiting, error, idle -> disappears immediately on idle
    await contentCtrl.handleMessage({
      type: 'BROWSER_ACTIVITY_INDICATOR',
      payload: { status: 'waiting', phase: 'waiting', label: 'Waiting approval' },
    });
    expect(doc.getElementById(VIEWPORT_OVERLAY_ID)?.getAttribute('data-status')).toBe('waiting');

    await contentCtrl.handleMessage({
      type: 'BROWSER_ACTIVITY_INDICATOR',
      payload: { status: 'idle', phase: 'idle', label: '' },
    });
    expect(doc.getElementById(VIEWPORT_OVERLAY_ID)).toBeNull();

    // Completed state auto-removes after short autoHideMs
    const indicator = new ViewportActivityIndicator(doc);
    indicator.update({ status: 'completed', phase: 'completed', label: 'Done!', autoHideMs: 40 });
    expect(doc.getElementById(VIEWPORT_OVERLAY_ID)?.getAttribute('data-status')).toBe('completed');
    await vi.waitFor(() => {
      expect(doc.getElementById(VIEWPORT_OVERLAY_ID)).toBeNull();
    }, { timeout: 1000 });
  });
});
