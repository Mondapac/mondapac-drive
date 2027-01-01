import { ApiError } from '../api/client';
import type { AssistantApi } from './api';
import sample from './mock-articles.json';
import { HELP_TOPICS, MAX_QUESTION_LENGTH, type HelpTopic } from './schemas';

/** The mock's `assistant.courierHelp.maxResults`. */
export const MOCK_MAX_RESULTS = 3;

interface MockArticle {
  readonly id: string;
  readonly locale: string;
  readonly topic: HelpTopic;
  readonly title: string;
  readonly body: string;
  readonly keywords: readonly string[];
}

interface Options {
  readonly requireSession: () => void;
  readonly supportPhone: string;
  readonly defaultLocale: string;
}

const fold = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const language = (tag: string) => tag.split('-')[0]!.toLowerCase();

/** As the API: words of the question in keywords (x3), title (x2) and body (x1). */
function score(article: MockArticle, words: readonly string[]): number {
  const keywords = fold(article.keywords.join(' '));
  const title = fold(article.title);
  const body = fold(article.body);
  return words.reduce(
    (sum, word) =>
      sum +
      (keywords.includes(word) ? 3 : 0) +
      (title.includes(word) ? 2 : 0) +
      (body.includes(word) ? 1 : 0),
    0,
  );
}

/** The courier help route in memory, for development and the screen tests. */
export function createMockAssistant({ requireSession, supportPhone, defaultLocale }: Options) {
  const flags = { enabled: true, articles: sample as readonly MockArticle[] };

  function answer(locale: string, question: string) {
    requireSession();
    if (question.length > MAX_QUESTION_LENGTH) {
      throw new ApiError(400, 'assistant.question-too-long');
    }
    if (!flags.enabled) return { enabled: false, articles: [] };
    const inLanguage = (tag: string) =>
      flags.articles.filter((article) => language(article.locale) === language(tag));
    const own = inLanguage(locale);
    const pool = own.length > 0 ? own : inLanguage(defaultLocale);
    const words = fold(question)
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length >= 2);
    const found = question
      ? pool
          .map((article) => ({ article, points: score(article, words) }))
          .filter(({ points }) => points > 0)
          .sort((a, b) => b.points - a.points)
          .slice(0, MOCK_MAX_RESULTS)
          .map(({ article }) => article)
      : [...pool].sort(
          (a, b) =>
            HELP_TOPICS.indexOf(a.topic) - HELP_TOPICS.indexOf(b.topic) ||
            a.title.localeCompare(b.title),
        );
    return {
      enabled: true,
      articles: found.map(({ id, topic, title, body }) => ({
        id,
        topic,
        title,
        body: body.replaceAll('{{supportPhone}}', supportPhone),
      })),
    };
  }

  const api: AssistantApi = {
    // A refusal is a rejected promise, never a throw.
    courierHelp: (locale, question) =>
      new Promise((resolve) => resolve(answer(locale, question?.trim() ?? ''))),
  };
  /** What tests (and only tests) set up. */
  const inspect = {
    set: (change: Partial<typeof flags>) => {
      Object.assign(flags, change);
    },
  };
  return { api, inspect };
}
