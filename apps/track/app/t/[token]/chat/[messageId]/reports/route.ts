import { relayChat } from '../../../../../../src/chat-api.ts';
import { trackConfig } from '../../../../../../src/config.ts';

export const dynamic = 'force-dynamic';

/** The recipient reports a chat message. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string; messageId: string }> },
): Promise<Response> {
  const { token, messageId } = await params;
  return relayChat(trackConfig(), request, token, { kind: 'report', messageId });
}
