import type { WebsiteAdapter } from '@/adapters/adapter-interface';
import type { SupportedLanguage } from '@/shared/types';

export class LanguageDetector {
  public detect(adapter: WebsiteAdapter | null, doc: Document): SupportedLanguage | null {
    if (!adapter) return null;
    return adapter.detectLanguage(doc);
  }
}
