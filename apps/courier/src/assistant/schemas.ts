import { z } from 'zod';

/** `POST /assistant/courier/help` (package 103), checked like every API answer. */

/** In the order the help screen lists them. */
export const HELP_TOPICS = [
  'pay',
  'offers',
  'deliveries',
  'cold-chain',
  'proof',
  'safety',
  'account',
  'app',
] as const;
export type HelpTopic = (typeof HELP_TOPICS)[number];

const helpArticle = z.object({
  id: z.string().min(1),
  topic: z.enum(HELP_TOPICS),
  title: z.string().min(1),
  /** Plain text; the server has already filled in the placeholders. */
  body: z.string(),
});
export type HelpArticle = z.infer<typeof helpArticle>;

export const courierHelp = z.object({
  /** False: the Market has courier help switched off. */
  enabled: z.boolean(),
  articles: z.array(helpArticle),
});
export type CourierHelp = z.infer<typeof courierHelp>;

/** The longest question the box takes: the Market default (the server enforces its own). */
export const MAX_QUESTION_LENGTH = 200;
