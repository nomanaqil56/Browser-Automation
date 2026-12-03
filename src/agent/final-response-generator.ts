import type {
  ActionHistoryRecord,
  ExecutionPlan,
  PageObservation,
  TabObservationSummary,
} from '@/shared/types';
import { formatFriendlyHost } from './event-stream';

export interface FinalVerdictInput {
  objective: string;
  completed: boolean;
  partial?: boolean;
  aiSummary?: string;
  plan?: ExecutionPlan | null;
  observation?: PageObservation | null;
  actionHistory?: ActionHistoryRecord[];
  remainingGaps?: string[];
  blockerReason?: string;
  tabObservations?: Record<number, TabObservationSummary>;
}

export interface FinalVerdictOutput {
  summary: string;
  verdictStyle: 'concise' | 'summary' | 'structured' | 'failure';
}

const GENERIC_BOILERPLATE_PATTERN =
  /^(?:task completed successfully\.?|all planned tasks executed\.?|actions performed\.?|result\.?|verification completed\.?|objective verified complete\.?|completed\.?|done\.?)$/i;

function cleanMediaTitle(rawTitle: string | undefined, url?: string): string {
  if (!rawTitle) return '';
  const cleaned = rawTitle
    .replace(/\s*[-|–]\s*YouTube\s*$/i, '')
    .replace(/\s*[-|–]\s*Google Chrome\s*$/i, '')
    .replace(/^\(\d+\)\s*/, '')
    .trim();
  if (!cleaned || cleaned.toLowerCase() === 'youtube') return '';
  if (url && cleaned === url) return '';
  return cleaned;
}

function isSimpleNavigationObjective(objective: string): boolean {
  const normalized = objective.trim().toLowerCase();
  if (normalized.length > 72) return false;
  if (
    /\b(search|play|watch|find|compare|research|summarize|fill|submit|click|extract|check|debug|solve|create)\b/i.test(
      normalized
    )
  ) {
    return false;
  }
  return /^(?:please\s+)?(?:open|go to|visit|navigate to)\s+.+/i.test(normalized);
}

function isMediaPlaybackObjective(objective: string): boolean {
  return /\b(youtube|video|play|playback|watch|tutorial)\b/i.test(objective);
}

function isResearchOrComparisonObjective(
  objective: string,
  tabObservations?: Record<number, TabObservationSummary>
): boolean {
  if (tabObservations && Object.keys(tabObservations).length >= 2) return true;
  return /\b(research|compare|comparison|articles?|summarize|findings|sources|explain|review)\b/i.test(
    objective
  );
}

function isSubstantiveAiSummary(aiSummary?: string): boolean {
  if (!aiSummary) return false;
  const trimmed = aiSummary.trim();
  if (trimmed.length < 12) return false;
  if (GENERIC_BOILERPLATE_PATTERN.test(trimmed)) return false;
  if (/^task completed successfully[.:!]?\s*$/i.test(trimmed)) return false;
  return true;
}

export function buildTaskSpecificVerdict(input: FinalVerdictInput): FinalVerdictOutput {
  const aiSummary = (input.aiSummary ?? '').trim();
  const gaps = (input.remainingGaps ?? []).filter((g) => g.trim().length > 0);
  const media = input.observation?.media;
  const obsUrl = input.observation?.url ?? '';
  const obsHost = formatFriendlyHost(obsUrl);
  const titleClean = cleanMediaTitle(media?.title ?? input.observation?.title, obsUrl);

  // 1. Failed / Blocked verdict
  if (!input.completed && !input.partial) {
    if (isMediaPlaybackObjective(input.objective) && media?.hasMedia && !media.playing) {
      return {
        verdictStyle: 'failure',
        summary: `I opened ${
          titleClean ? `"${titleClean}"` : 'the video page'
        }, but playback did not start (${
          input.blockerReason || gaps[0] || 'the video player remained paused'
        }).`,
      };
    }

    const reason = isSubstantiveAiSummary(aiSummary)
      ? aiSummary
      : input.blockerReason ||
        gaps[0] ||
        `Could not complete "${input.objective}" because verification did not confirm the expected state.`;

    return {
      verdictStyle: 'failure',
      summary: reason,
    };
  }

  // 2. Partial completion
  if (input.partial || (input.completed && gaps.length > 0)) {
    const partialBase = isSubstantiveAiSummary(aiSummary)
      ? aiSummary
      : `Partially completed "${input.objective}"${titleClean ? ` (${titleClean})` : ''}.`;
    const gapText = gaps.length > 0 && !partialBase.includes(gaps[0]!) ? ` Remaining gap: ${gaps.join('; ')}.` : '';
    return {
      verdictStyle: 'summary',
      summary: `${partialBase}${gapText}`,
    };
  }

  // 3. Simple single navigation ("Open GitHub.")
  if (isSimpleNavigationObjective(input.objective)) {
    if (isSubstantiveAiSummary(aiSummary) && aiSummary.length <= 120) {
      return {
        verdictStyle: 'concise',
        summary: aiSummary,
      };
    }
    const label = obsHost !== 'page' ? obsHost : titleClean || 'The requested site';
    return {
      verdictStyle: 'concise',
      summary: `${label} is now open in the browser.`,
    };
  }

  // 4. Media / Video playback task
  if (isMediaPlaybackObjective(input.objective)) {
    if (isSubstantiveAiSummary(aiSummary)) {
      if (titleClean && !aiSummary.toLowerCase().includes(titleClean.slice(0, 18).toLowerCase())) {
        return {
          verdictStyle: 'summary',
          summary: `${aiSummary.replace(/\.$/, '')} ("${titleClean}").`,
        };
      }
      return {
        verdictStyle: 'summary',
        summary: aiSummary,
      };
    }

    const playbackNote = media?.playing
      ? 'and confirmed that playback started'
      : 'and opened the player page';
    const videoDesc = titleClean ? `"${titleClean}"` : 'a relevant video';
    const hasSearch = (input.actionHistory ?? []).some((a) => a.actionType === 'type');
    return {
      verdictStyle: 'summary',
      summary: `${obsHost !== 'page' ? `Opened ${obsHost}` : 'Opened the requested page'}${
        hasSearch ? ', ran your search' : ''
      }, selected ${videoDesc}, ${playbackNote}.`,
    };
  }

  // 5. Research / Comparison / Multi-tab workflow
  if (isResearchOrComparisonObjective(input.objective, input.tabObservations)) {
    if (isSubstantiveAiSummary(aiSummary)) {
      return {
        verdictStyle: 'structured',
        summary: aiSummary,
      };
    }
    const sources = Object.values(input.tabObservations ?? {})
      .map((t) => cleanMediaTitle(t.title, t.url) || formatFriendlyHost(t.url))
      .filter(Boolean);
    return {
      verdictStyle: 'structured',
      summary:
        sources.length > 0
          ? `Reviewed ${sources.slice(0, 4).join(', ')} and verified the requested findings.`
          : `Completed "${input.objective}" and verified the extracted information.`,
    };
  }

  // 6. General tailored summary fallback
  if (isSubstantiveAiSummary(aiSummary)) {
    return {
      verdictStyle: 'summary',
      summary: aiSummary,
    };
  }

  return {
    verdictStyle: 'summary',
    summary: `Completed "${input.objective}"${titleClean ? ` on "${titleClean}"` : ''}.`,
  };
}
