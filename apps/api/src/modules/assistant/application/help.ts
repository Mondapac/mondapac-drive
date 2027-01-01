import { err, ok, type MarketId, type Result } from '@mondapac-drive/shared-kernel';
import { helpArticles, type ShownArticle } from '../domain/articles';
import { QUESTION_TOO_LONG, type AssistantFailure } from './failure';
import type { AssistantSettingsProvider } from './ports';

export interface HelpQuery {
  readonly locale?: string;
  readonly question?: string;
}

export interface HelpAnswer {
  readonly enabled: boolean;
  readonly articles: readonly ShownArticle[];
}

/**
 * The help of one Market for a query. The question is compared with the articles and dropped:
 * never stored, logged or sent anywhere. `preview` answers while the help is off.
 */
export function answerHelp(
  settings: AssistantSettingsProvider,
  marketId: MarketId,
  query: HelpQuery,
  preview: boolean,
): Result<HelpAnswer, AssistantFailure> {
  const { courierHelp, articles, facts } = settings.get(marketId);
  if (!courierHelp.enabled && !preview) return ok({ enabled: false, articles: [] });
  const question = (query.question ?? '').trim();
  if ([...question].length > courierHelp.maxQuestionLength) return err(QUESTION_TOO_LONG);
  return ok({
    enabled: courierHelp.enabled,
    articles: helpArticles({
      articles,
      locale: query.locale,
      question,
      maxResults: courierHelp.maxResults,
      facts,
    }),
  });
}
