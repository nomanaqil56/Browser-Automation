import type { WebsiteAdapter } from '@/adapters/adapter-interface';
import { AdapterRegistry } from '@/adapters/adapter-registry';
import type { ExtractedProblem } from '@/shared/types';

export interface DetectedProblemResult {
  adapter: WebsiteAdapter | null;
  isProblemPage: boolean;
  problem: ExtractedProblem | null;
  signature: string;
}

export class ProblemDetector {
  private readonly registry: AdapterRegistry;

  constructor(registry?: AdapterRegistry) {
    this.registry = registry ?? new AdapterRegistry();
  }

  public detect(
    doc: Document,
    url: string,
    enabledFlags?: { guvi?: boolean; generic?: boolean }
  ): DetectedProblemResult {
    const adapter = this.registry.resolveAdapter(url, enabledFlags);
    if (!adapter) {
      return {
        adapter: null,
        isProblemPage: false,
        problem: null,
        signature: '',
      };
    }

    const isProblemPage = adapter.isProblemPage(doc, url);
    if (!isProblemPage) {
      return {
        adapter,
        isProblemPage: false,
        problem: null,
        signature: `non-problem::${adapter.id}::${url}`,
      };
    }

    const problem = adapter.extractProblem(doc, url);
    const signature = problem
      ? `${adapter.id}::${problem.id}::${problem.title}::${problem.statement.slice(0, 140)}::${problem.detectedLanguage ?? ''}`
      : `empty::${adapter.id}::${url}`;

    return {
      adapter,
      isProblemPage: true,
      problem,
      signature,
    };
  }
}
