import { trackConfig } from '../src/config.ts';
import { messagesFor } from '../src/i18n/messages.ts';
import { Unavailable } from '../src/unavailable.tsx';

export default function NotFound() {
  return <Unavailable messages={messagesFor(trackConfig().locale)} kind="link" />;
}
