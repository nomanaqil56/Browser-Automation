export interface GuviWorkflowSafetyCheck {
  mode: 'practice' | 'assessment_restricted';
  isRestricted: boolean;
  indicators: string[];
}

const RESTRICTED_URL_PATTERNS = [
  /\/assessment/i,
  /\/contest/i,
  /\/exam/i,
  /\/quiz/i,
  /\/test\//i,
  /\/hackathon/i,
  /\/proctor/i,
];

const RESTRICTED_TEXT_PATTERNS = [
  /proctored\s+assessment/i,
  /tab\s+switch(?:ing)?\s+(?:is\s+)?monitored/i,
  /copy\s*(?:&|and)?\s*paste\s+(?:is\s+)?disabled/i,
  /assessment\s+in\s+progress/i,
  /exam\s+mode/i,
];

export function detectGuviWorkflowSafety(doc: Document, url: string): GuviWorkflowSafetyCheck {
  const indicators: string[] = [];

  for (const rx of RESTRICTED_URL_PATTERNS) {
    if (rx.test(url)) {
      indicators.push(`URL matches restricted assessment pattern: ${rx.source}`);
    }
  }

  if (
    doc.querySelector(
      '[class*="proctor" i], [id*="proctor" i], [data-assessment="true"], [data-proctored="true"]'
    )
  ) {
    indicators.push('Proctoring or assessment container detected in DOM.');
  }

  const editorRoot = doc.querySelector('#editor, #ide-ace-editor, .ace_editor, textarea');
  const bodyOnPaste = doc.body?.getAttribute('onpaste') ?? '';
  const editorOnPaste = editorRoot?.getAttribute('onpaste') ?? '';
  if (
    /return\s+false|preventDefault/i.test(bodyOnPaste) ||
    /return\s+false|preventDefault/i.test(editorOnPaste) ||
    editorRoot?.hasAttribute('data-disable-paste') ||
    editorRoot?.hasAttribute('data-no-paste')
  ) {
    indicators.push('Page enforces clipboard/paste restrictions.');
  }

  const headerAndBannerText = [
    doc.querySelector('header')?.textContent ?? '',
    doc.querySelector('[class*="timer" i]')?.textContent ?? '',
    doc.querySelector('[class*="banner" i]')?.textContent ?? '',
    doc.querySelector('[role="alert"]')?.textContent ?? '',
  ]
    .join(' ')
    .slice(0, 1500);

  for (const rx of RESTRICTED_TEXT_PATTERNS) {
    if (rx.test(headerAndBannerText)) {
      indicators.push(`Restricted assessment notice detected: ${rx.source}`);
    }
  }

  const isRestricted = indicators.length > 0;
  return {
    mode: isRestricted ? 'assessment_restricted' : 'practice',
    isRestricted,
    indicators,
  };
}

export function isAssessmentSubmissionElement(
  el: Element | null,
  doc: Document,
  url: string
): { blocked: boolean; reason?: string } {
  if (!el) return { blocked: false };

  const label = [
    el.getAttribute('aria-label') ?? '',
    el.textContent ?? '',
    el.getAttribute('title') ?? '',
    el.id ?? '',
    typeof el.className === 'string' ? el.className : '',
  ]
    .join(' ')
    .toLowerCase();

  const isSubmitControl = /\b(submit|finish test|end assessment|final submit|submit code|submit solution|submit quiz)\b/i.test(
    label
  );
  if (!isSubmitControl) {
    return { blocked: false };
  }

  const safety = detectGuviWorkflowSafety(doc, url);
  if (safety.isRestricted) {
    return {
      blocked: true,
      reason: 'Automatic submission on graded or restricted assessments is prohibited.',
    };
  }

  // Even on practice platforms like GUVI, block final submission controls so the user submits intentionally
  if (/guvi\.in/i.test(url) && /\bsubmit\b/i.test(label) && !/\brun\b/i.test(label)) {
    return {
      blocked: true,
      reason: 'Final submission buttons are protected; please review your code and submit manually.',
    };
  }

  return { blocked: false };
}
