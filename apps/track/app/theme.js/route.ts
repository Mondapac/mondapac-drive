import { THEME_SCRIPT } from '@mondapac-drive/ui';

// The panel's theme head script as a same-origin file, loaded with the CSP nonce. The page has
// no theme cookie: the choice is always "system", so it follows the phone's light or dark mode.
export function GET(): Response {
  return new Response(THEME_SCRIPT, {
    headers: {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'public, max-age=3600',
    },
  });
}
