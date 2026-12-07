// @ts-check
// The Flit GitHub Action: posts an alert to a Flit send URL, by default a run's result: "CI failed
// on main (3f2a1c9)", titled with the repository, linking to the run, at high priority on failure.
// No dependencies: it runs on GitHub's own Node.

/** The send URL's limits (server/src/sendurl.ts): longer is cut rather than refused. */
const MAX_TEXT = 4000;
const MAX_TITLE = 300;
const PRIORITIES = ['low', 'normal', 'high'];
const TIMEOUT_MS = 15_000;

/**
 * @typedef {Record<string, string | undefined>} Env
 * @typedef {{ title?: string; text: string; url?: string; priority?: string; device?: string }} Alert
 */

/** An input as GitHub passes it to an action (INPUT_SEND-URL for send-url); unset is "". */
export function input(env, name) {
  const value = env[`INPUT_${name.replace(/ /g, '_').toUpperCase()}`];
  return value?.trim() || undefined;
}

/** What a run's status reads as, and the priority it gets unless one is given. */
const STATUS = {
  success: { verb: 'passed', priority: 'normal' },
  failure: { verb: 'failed', priority: 'high' },
  cancelled: { verb: 'was cancelled', priority: 'low' },
};

/**
 * The alert to send: the inputs given, and for the rest, the run's own facts from GitHub's
 * environment. Throws with a message for the log when an input is wrong.
 * @param {Env} env
 * @returns {Alert}
 */
export function alertFrom(env) {
  const status = input(env, 'status')?.toLowerCase();
  const known = status ? STATUS[/** @type {keyof typeof STATUS} */ (status)] : undefined;
  const workflow = env.GITHUB_WORKFLOW || 'The workflow';
  // A pull request's run is on refs/pull/12/merge: its branch is the head ref.
  const branch = env.GITHUB_HEAD_REF || env.GITHUB_REF_NAME;
  const sha = env.GITHUB_SHA?.slice(0, 7);
  const where = [branch && `on ${branch}`, sha && `(${sha})`].filter(Boolean).join(' ');
  const verb = known?.verb ?? (status ? `ended: ${status}` : 'finished');
  const text = input(env, 'text') ?? [workflow, verb, where].filter(Boolean).join(' ');

  const priority = input(env, 'priority')?.toLowerCase() ?? known?.priority ?? 'normal';
  if (!PRIORITIES.includes(priority)) throw new Error(`priority must be low, normal or high, not "${priority}".`);

  const url = input(env, 'url') ?? runUrl(env);
  if (url && !/^https?:\/\//i.test(url)) throw new Error('url must be a web address (http or https).');

  return {
    title: clip(input(env, 'title') ?? env.GITHUB_REPOSITORY ?? '', MAX_TITLE) || undefined,
    text: clip(text, MAX_TEXT),
    url,
    priority: priority === 'normal' ? undefined : priority,
    device: input(env, 'device'),
  };
}

/** The run's page on GitHub, at its attempt when it was re-run. */
function runUrl(env) {
  const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt } = env;
  if (!server || !repo || !run) return undefined;
  return `${server}/${repo}/actions/runs/${run}${attempt && attempt !== '1' ? `/attempts/${attempt}` : ''}`;
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * Runs the action. Returns the exit code: 0 unless the alert failed and fail-on-error is true (a
 * notification shouldn't fail the build by default). The send URL never appears in the log: it's
 * masked first, and no message quotes it.
 * @param {{ env: Env; fetch?: typeof fetch; log?: (line: string) => void; wait?: (ms: number) => Promise<void>; output?: (name: string, value: string) => void }} io
 */
export async function run({ env, fetch: doFetch = fetch, log = console.log, wait = (ms) => new Promise((r) => setTimeout(r, ms)), output = () => {} }) {
  const failHard = input(env, 'fail-on-error')?.toLowerCase() === 'true';
  const problem = (message) => {
    log(`::${failHard ? 'error' : 'warning'} title=Flit::${message}`);
    return failHard ? 1 : 0;
  };

  const sendUrl = input(env, 'send-url');
  if (!sendUrl) return problem('send-url is empty. Add your send URL as a secret (FLIT_URL) and pass it: send-url: ${{ secrets.FLIT_URL }}');
  // Secrets are masked already; this covers a URL kept somewhere else, such as a variable.
  log(`::add-mask::${sendUrl}`);
  let target;
  try {
    target = new URL(sendUrl);
  } catch {
    return problem("send-url isn't a web address. Copy it again from Flit, under Devices › Send URL.");
  }
  if (target.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(target.hostname)) {
    return problem('send-url must start with https://.');
  }

  let alert;
  try {
    alert = alertFrom(env);
  } catch (err) {
    return problem(err instanceof Error ? err.message : String(err));
  }

  const post = () =>
    doFetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'flit-github-action/1' },
      body: JSON.stringify(alert),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

  // One retry: after a network error or the server's own error, or a short wait it asked for.
  let res;
  for (let attempt = 1; ; attempt++) {
    try {
      res = await post();
    } catch (err) {
      if (attempt === 1) {
        await wait(2000);
        continue;
      }
      const why = err instanceof Error && err.name === 'TimeoutError' ? 'it took over 15 s' : 'the connection failed';
      return problem(`the alert wasn't sent: ${why}.`);
    }
    const retryAfter = Number(res.headers.get('retry-after'));
    const again = res.status >= 500 || (res.status === 429 && retryAfter > 0 && retryAfter <= 10);
    if (!again || attempt > 1) break;
    await wait(res.status === 429 ? retryAfter * 1000 : 2000);
  }

  /** @type {{ id?: string; devices?: number; error?: string }} */
  const body = await res.json().catch(() => ({}));
  if (!res.ok) return problem(`the alert wasn't sent (${res.status}): ${body.error ?? res.statusText}`);
  output('id', body.id ?? '');
  output('devices', String(body.devices ?? ''));
  log(`Flit: sent to ${body.devices === 1 ? (alert.device ?? '1 device') : `${body.devices} devices`}.`);
  return 0;
}
