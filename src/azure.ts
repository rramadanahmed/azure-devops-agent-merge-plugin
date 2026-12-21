import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function object(value: unknown): Json {
  if (!isObject(value)) {
    throw new Error('Azure Repos returned an unexpected response.');
  }
  return value;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export interface PullRequest {
  readonly id: number;
  readonly key: string;
  readonly web: string;
  readonly org: string;
  readonly project: string;
  readonly api: string;
}

export function parsePullRequest(link: string): PullRequest | undefined {
  if (!URL.canParse(link)) { return undefined; }
  const url = new URL(link);
  if (url.protocol !== 'https:' || url.username || url.password || url.port) { return undefined; }
  const modern = url.hostname === 'dev.azure.com';
  const legacy = /^([a-z0-9][a-z0-9-]*)\.visualstudio\.com$/.exec(url.hostname);
  if (!modern && !legacy) { return undefined; }
  const parts = url.pathname.replace(/^\/|\/$/g, '').split('/');
  const org = (modern ? parts.shift() : legacy?.[1])?.toLowerCase();
  const [projectPart, git, repoPart, resource, idPart] = parts;
  if (!org || !/^[a-z0-9][a-z0-9-]*$/.test(org) || parts.length !== 5 ||
      git?.toLowerCase() !== '_git' || resource?.toLowerCase() !== 'pullrequest' ||
      !/^[1-9]\d*$/.test(idPart ?? '')) { return undefined; }
  let project: string;
  let repo: string;
  try {
    project = decodeURIComponent(projectPart);
    repo = decodeURIComponent(repoPart);
  } catch (error) {
    if (error instanceof URIError) { return undefined; }
    throw error;
  }
  if ([project, repo].some(part => !part || /[/\\\x00-\x1f]/.test(part) || part === '.' || part === '..')) { return undefined; }
  const id = Number(idPart);
  if (!Number.isSafeInteger(id)) { return undefined; }
  const base = `https://dev.azure.com/${org}/${encodeURIComponent(project)}`;
  const repository = encodeURIComponent(repo);
  return {
    id, org, project,
    key: `${org}/${project.toLowerCase()}/${repo.toLowerCase()}/${id}`,
    web: `${base}/_git/${repository}/pullrequest/${id}`,
    api: `${base}/_apis/git/repositories/${repository}/pullRequests/${id}`,
  };
}

export interface Credential {
  readonly token: string;
  readonly scope: string;
}

const resource = '499b84ac-1321-427f-aa17-267ca6975798';
const run = promisify(execFile);
let pending: Promise<Credential> | undefined;

export function credential(): Promise<Credential> {
  pending ??= readCredential().finally(() => { pending = undefined; });
  return pending;
}

async function readCredential(): Promise<Credential> {
  let stdout: string;
  try {
    const args = ['account', 'get-access-token', '--resource', resource, '-o', 'json', '--only-show-errors'];
    const invocation = process.platform === 'win32'
      ? run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `az ${args.join(' ')}; exit $LASTEXITCODE`], { timeout: 25_000, windowsHide: true })
      : run('az', args, { timeout: 25_000 });
    ({ stdout } = await invocation);
  } catch {
    throw new Error('Azure CLI sign-in is unavailable. Run az login, then reload the Agents window.');
  }
  const response: unknown = JSON.parse(stdout);
  const token = text(object(response).accessToken);
  const payload = token.split('.')[1];
  if (!payload) { throw new Error('Azure CLI did not return an Azure DevOps access token.'); }
  // Claims scope local consent only. Azure DevOps validates the token on each request.
  const decoded: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  const claims = object(decoded);
  const tenant = text(claims.tid);
  const account = text(claims.oid);
  if (!tenant || !account) { throw new Error('Azure CLI did not identify the signed-in account.'); }
  return { token, scope: `${tenant}/${account}` };
}

export class AzureHttpError extends Error {
  constructor(readonly status: number) {
    super(`Azure Repos returned HTTP ${status}.`);
  }
}

async function request(url: string, auth: Credential, signal: AbortSignal, body?: Json): Promise<Json> {
  if (new URL(url).origin !== 'https://dev.azure.com') { throw new Error('Unexpected Azure Repos API origin.'); }
  const result = await fetch(url, {
    method: body ? 'PATCH' : 'GET',
    headers: { Authorization: `Bearer ${auth.token}`, Accept: 'application/json', 'Content-Type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    body: body && JSON.stringify(body),
  });
  if (!result.ok) { throw new AzureHttpError(result.status); }
  const data: unknown = await result.json();
  return object(data);
}

function items(response: Json): Json[] {
  if (!Array.isArray(response.value)) { throw new Error('Azure Repos did not return a list.'); }
  return response.value.map(object);
}

export interface Check {
  readonly id: string;
  readonly label: string;
  readonly state: string;
  readonly detail: string;
}

export interface Thread {
  readonly id: number;
  readonly state: string;
  readonly label: string;
  readonly path: string;
}

export type MergeStrategy = 'noFastForward' | 'squash' | 'rebase' | 'rebaseMerge';

const buildPolicy = '0609b952-1397-4640-95ec-e00a01b2c241';
const mergeStrategyPolicy = 'fa4e907d-c16b-4a4c-9dfa-4916e5d171ab';

export function allowedMergeStrategy(settings: Json): MergeStrategy | undefined {
  if (settings.useSquashMerge === true || settings.allowSquash === true) { return 'squash'; }
  if (settings.allowNoFastForward === true) { return 'noFastForward'; }
  if (settings.allowRebase === true) { return 'rebase'; }
  if (settings.allowRebaseMerge === true) { return 'rebaseMerge'; }
  return undefined;
}

export interface Snapshot {
  readonly title: string;
  readonly draft: boolean;
  readonly status: string;
  readonly mergeStatus: string;
  readonly head: string;
  readonly source: string;
  readonly autoComplete: boolean;
  readonly checks: readonly Check[];
  readonly policies: readonly Check[];
  readonly policyError?: string;
  readonly buildFailed: boolean;
  readonly mergeStrategy?: MergeStrategy;
  readonly threads: readonly Thread[];
}

export function normalizeChecks(rows: readonly Json[], iteration: number): Check[] {
  const checks = new Map<string, { rank: number; check: Check }>();
  for (const row of rows) {
    if (typeof row.id !== 'number' || !row.context ||
        (typeof row.iterationId === 'number' && row.iterationId !== 0 && row.iterationId !== iteration)) { continue; }
    const context = object(row.context);
    const name = text(context.name);
    const genre = text(context.genre);
    if (!name) { continue; }
    const id = JSON.stringify([genre, name]);
    const previous = checks.get(id);
    if (!previous || row.id > previous.rank) {
      checks.set(id, { rank: row.id, check: { id, label: genre ? `${genre} / ${name}` : name, state: text(row.state) || 'not set', detail: text(row.description) } });
    }
  }
  return [...checks.values()].map(({ check }) => check);
}

export async function readPullRequest(pr: PullRequest, auth: Credential, signal: AbortSignal): Promise<Snapshot> {
  const get = (path = '') => request(`${pr.api}${path}?api-version=7.1`, auth, signal);
  const [info, statuses, iterations, threads] = await Promise.all([
    get(), get('/statuses'), get('/iterations'), get('/threads'),
  ]);
  const repo = object(info.repository);
  const projectId = text(object(repo.project).id);
  if (!projectId || !text(info.title) || !text(info.status)) { throw new Error('Azure Repos omitted required pull request fields.'); }
  const iteration = Math.max(0, ...items(iterations).map(value => typeof value.id === 'number' ? value.id : 0));
  const checks = normalizeChecks(items(statuses), iteration);
  const reviewThreads: Thread[] = [];
  for (const thread of items(threads)) {
    if (thread.isDeleted || typeof thread.id !== 'number' || !Array.isArray(thread.comments)) { continue; }
    const comment = thread.comments.map(object).find(value => value.commentType === 'text' && !value.isDeleted);
    if (!comment) { continue; }
    const path = thread.threadContext ? text(object(thread.threadContext).filePath) : '';
    reviewThreads.push({ id: thread.id, state: text(thread.status), label: text(comment.content), path });
  }
  let policies: Check[] = [];
  let policyError: string | undefined;
  let buildFailed = false;
  let mergeStrategy: MergeStrategy | undefined;
  try {
    const url = new URL(`https://dev.azure.com/${pr.org}/${projectId}/_apis/policy/evaluations`);
    url.searchParams.set('artifactId', `vstfs:///CodeReview/CodeReviewId/${projectId}/${pr.id}`);
    url.searchParams.set('api-version', '7.1-preview.1');
    policies = items(await request(url.href, auth, signal)).flatMap(row => {
      const config = object(row.configuration);
      if (config.isBlocking !== true || row.status === 'notApplicable') { return []; }
      const type = object(config.type);
      const state = text(row.status);
      const typeId = text(type.id).toLowerCase();
      if (typeId === buildPolicy && (state === 'rejected' || state === 'broken')) { buildFailed = true; }
      if (typeId === mergeStrategyPolicy && config.settings) {
        mergeStrategy ??= allowedMergeStrategy(object(config.settings));
      }
      return [{ id: text(row.evaluationId), label: text(type.displayName) || 'Branch policy', state, detail: 'Required branch policy' }];
    });
  } catch (error) {
    if (!(error instanceof AzureHttpError)) { throw error; }
    policyError = error.message;
  }
  const commit = info.lastMergeSourceCommit ? object(info.lastMergeSourceCommit) : {};
  const autoComplete = info.autoCompleteSetBy ? object(info.autoCompleteSetBy) : {};
  return {
    title: text(info.title), draft: info.isDraft === true, status: text(info.status),
    mergeStatus: text(info.mergeStatus), source: text(info.sourceRefName), head: text(commit.commitId),
    autoComplete: Boolean(autoComplete.id && autoComplete.id !== '00000000-0000-0000-0000-000000000000'),
    checks, policies, policyError, buildFailed, mergeStrategy, threads: reviewThreads,
  };
}

export async function setAutoComplete(pr: PullRequest, auth: Credential, signal: AbortSignal, mergeStrategy?: MergeStrategy): Promise<void> {
  const connection = await request(`https://dev.azure.com/${pr.org}/_apis/connectionData?api-version=7.1-preview.1`, auth, signal);
  const id = text(object(connection.authenticatedUser).id);
  if (!/^[\da-f-]{36}$/i.test(id) || id === '00000000-0000-0000-0000-000000000000') {
    throw new Error('Azure Repos did not identify the authenticated user.');
  }
  await request(`${pr.api}?api-version=7.1`, auth, signal, {
    autoCompleteSetBy: { id },
    completionOptions: { deleteSourceBranch: false, transitionWorkItems: false, ...(mergeStrategy && { mergeStrategy }) },
  });
}
