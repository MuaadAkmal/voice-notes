import { BadRequest, type CommandsCore, LimitReached } from './core.ts';
import { LlmFailed } from './groq.ts';
import { NeedsPaidPlan, type NutritionCore } from './nutrition.ts';
import type { PolishCore } from './polish.ts';
import type { TitleCore } from './title.ts';

// The `commands` Edge Function's request handling, kept free of Deno so it is unit-tested in Node.
// The account always comes from the verified token. Errors say what kind, never the internals.

export type CommandsHandlerDeps = {
  /** The user for a valid access token, else null. */
  verify(jwt: string): Promise<{ userId: string } | null>;
  /** Null when a secret is missing. */
  core: Pick<CommandsCore, 'resolve' | 'remind'> | null;
  polish?: Pick<PolishCore, 'polish'> | null;
  title?: Pick<TitleCore, 'title'> | null;
  /** The Fitness tab's meal estimates (Standard and Pro). */
  nutrition?: Pick<NutritionCore, 'nutrition'> | null;
  missing: string[];
};

const MAX_BODY = 64 * 1024;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export async function handleCommands(req: Request, d: CommandsHandlerDeps): Promise<Response> {
  if (!d.core) {
    console.error('[commands] missing secrets', d.missing.join(', '));
    return json(500, { error: 'misconfigured', missing: d.missing });
  }
  const route = new URL(req.url).pathname.split('/').pop();
  if (req.method !== 'POST' || (route !== 'resolve' && route !== 'remind' && !(route === 'polish' && d.polish) && !(route === 'title' && d.title) && !(route === 'nutrition' && d.nutrition))) return json(404, { error: 'Not found' });

  const auth = req.headers.get('authorization') ?? '';
  const jwt = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const user = jwt ? await d.verify(jwt).catch(() => null) : null;
  if (!user) return json(401, { error: 'Sign in again' });

  const text = await req.text().catch(() => '');
  if (text.length > MAX_BODY) return json(413, { error: 'too-large' });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return json(400, { error: 'bad-request' });
  }

  try {
    if (route === 'polish') return json(200, await d.polish!.polish(user.userId, body));
    if (route === 'title') return json(200, await d.title!.title(user.userId, body));
    if (route === 'nutrition') return json(200, await d.nutrition!.nutrition(user.userId, body));
    return json(200, route === 'remind' ? await d.core.remind(user.userId, body) : await d.core.resolve(user.userId, body));
  } catch (err) {
    if (err instanceof BadRequest) return json(400, { error: 'bad-request' });
    if (err instanceof LimitReached) return json(429, { error: 'limit' });
    if (err instanceof NeedsPaidPlan) return json(403, { error: 'needs_paid_plan' });
    if (err instanceof LlmFailed) {
      console.error('[commands] llm', err.message);
      return json(502, { error: 'llm' });
    }
    console.error('[commands]', err instanceof Error ? err.message : err);
    return json(500, { error: 'Server error' });
  }
}
