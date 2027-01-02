import { relayChat } from '../../../../src/chat-api.ts';
import { trackConfig } from '../../../../src/config.ts';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ token: string }> };

/** The recipient's side of the delivery chat, relayed to the API. */
export async function GET(request: Request, { params }: Context): Promise<Response> {
  const { token } = await params;
  return relayChat(trackConfig(), request, token, { kind: 'read' });
}

export async function POST(request: Request, { params }: Context): Promise<Response> {
  const { token } = await params;
  return relayChat(trackConfig(), request, token, { kind: 'post' });
}
