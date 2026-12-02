import type { WebsiteAdapter } from './adapter-interface';
import { GenericCodingAdapter } from './generic/generic-adapter';
import { GuviCodeKataAdapter } from './guvi/guvi-adapter';

export class AdapterRegistry {
  private readonly adapters: WebsiteAdapter[];

  constructor(adapters?: WebsiteAdapter[]) {
    this.adapters = adapters ?? [new GuviCodeKataAdapter(), new GenericCodingAdapter()];
  }

  public getAll(): WebsiteAdapter[] {
    return [...this.adapters];
  }

  public resolveAdapter(
    url: string,
    enabledFlags?: { guvi?: boolean; generic?: boolean }
  ): WebsiteAdapter | null {
    for (const adapter of this.adapters) {
      if (adapter.id === 'guvi' && enabledFlags?.guvi === false) continue;
      if (adapter.id === 'generic' && enabledFlags?.generic === false) continue;
      if (adapter.matchesUrl(url)) {
        return adapter;
      }
    }
    return null;
  }
}
