import { describe, expect, it } from 'vitest';
import { GenericCodingAdapter } from '@/adapters/generic/generic-adapter';
import { detectGuviWorkflowSafety } from '@/adapters/guvi/guvi-workflow';
import {
  buildPageObservation,
  executeDomAction,
  findElementByLocator,
} from '@/content/browser-controller';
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
});
