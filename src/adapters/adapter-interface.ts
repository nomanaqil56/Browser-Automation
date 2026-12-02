import type {
  EditorDetectionResult,
  ExecutionOutputResult,
  ExtractedProblem,
  InsertCodeResult,
  SupportedLanguage,
} from '@/shared/types';

export interface WebsiteAdapter {
  readonly id: 'guvi' | 'generic';
  readonly name: string;
  matchesUrl(url: string): boolean;
  isProblemPage(doc: Document, url: string): boolean;
  extractProblem(doc: Document, url: string): ExtractedProblem | null;
  detectLanguage(doc: Document): SupportedLanguage | null;
  detectEditor(doc: Document): EditorDetectionResult | null;
  getEditorCode(doc: Document): string | null;
  insertCode(doc: Document, code: string): InsertCodeResult;
  getExecutionOutput(doc: Document): ExecutionOutputResult | null;
  getObservationTargets(doc: Document): Element[];
}
