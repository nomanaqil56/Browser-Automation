import type { WebsiteAdapter } from '@/adapters/adapter-interface';
import type { EditorDetectionResult, InsertCodeResult } from '@/shared/types';

export class EditorDetector {
  public detect(adapter: WebsiteAdapter | null, doc: Document): EditorDetectionResult | null {
    if (!adapter) return null;
    return adapter.detectEditor(doc);
  }

  public getCode(adapter: WebsiteAdapter | null, doc: Document): string | null {
    if (!adapter) return null;
    return adapter.getEditorCode(doc);
  }

  public insertCode(adapter: WebsiteAdapter | null, doc: Document, code: string): InsertCodeResult {
    if (!adapter) {
      return {
        inserted: false,
        editorKind: 'unknown',
        message: 'No active website adapter for this page.',
      };
    }
    return adapter.insertCode(doc, code);
  }
}
