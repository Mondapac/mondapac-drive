import type { RouteRow } from './route-catalogue';

/**
 * Google's Gemini models through the Gemini API (`generativelanguage.googleapis.com`, package 85).
 * The Gemini API processes requests globally, never pinned to Australia (Vertex AI in Sydney would
 * be; it needs a service account and is not built), so its rows run in AU only when an admin
 * allows the `gemini-api` route outside the Market's regions. Prices in US dollars per million
 * tokens, paid tier, checked 2026-12-17; Gemini 3.8 Flash is counted at the price that starts
 * 2027-01-01, so a cap is never passed when the introductory price ends. The free tier may use
 * data for training and the paid tier keeps prompts for abuse monitoring unless zero data
 * retention is approved: `dataTerms` stays null until that approval is recorded.
 */
export const GEMINI_ROUTES: readonly RouteRow[] = [
  {
    id: 'gemini-api/gemini-3.5-flash-lite',
    provider: 'google',
    route: 'gemini-api',
    family: 'gemini-3.5-flash-lite',
    model: 'gemini-3.5-flash-lite',
    region: null,
    location: 'Global (Google)',
    dataTerms: null,
    inputUsdPerMTok: 0.3,
    outputUsdPerMTok: 2.5,
    retiresOn: null,
  },
  {
    id: 'gemini-api/gemini-3.8-flash',
    provider: 'google',
    route: 'gemini-api',
    family: 'gemini-3.8-flash',
    model: 'gemini-3.8-flash',
    region: null,
    location: 'Global (Google)',
    dataTerms: null,
    inputUsdPerMTok: 1.5,
    outputUsdPerMTok: 7.5,
    retiresOn: null,
  },
];
