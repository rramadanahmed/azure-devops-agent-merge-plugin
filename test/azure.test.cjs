const assert = require('node:assert/strict');
const { test } = require('node:test');
const { allowedMergeStrategy, normalizeChecks, parsePullRequest, readPullRequest, setAutoComplete } = require('../out/azure.js');

const pr = parsePullRequest('https://tenant.visualstudio.com/Project/_git/Repo/pullrequest/12?_a=files');
const auth = { token: 'test-token', scope: 'test-account' };
const signal = new AbortController().signal;

test('Azure Repos host aliases identify the same PR and never include the fragment or query', () => {
  const modern = parsePullRequest('https://dev.azure.com/tenant/Project/_git/Repo/pullrequest/12#ignored');
  assert.deepEqual(pr, modern);
  assert.equal(pr.web, 'https://dev.azure.com/tenant/Project/_git/Repo/pullrequest/12');
  for (const link of [
    'https://tenant.visualstudio.com.attacker.invalid/Project/_git/Repo/pullrequest/12',
    'https://dev.azure.com/tenant/Project/_git/Repo%2Fother/pullrequest/12',
    'https://user@dev.azure.com/tenant/Project/_git/Repo/pullrequest/12',
  ]) {
    assert.equal(parsePullRequest(link), undefined);
  }
});

test('checks omit obsolete iterations and keep the latest result for a context', () => {
  const context = { genre: 'CI', name: 'Build' };
  const checks = normalizeChecks([
    { id: 21, iterationId: 2, state: 'failed', context },
    { id: 20, iterationId: 3, state: 'succeeded', context },
    { id: 19, iterationId: 3, state: 'pending', context },
  ], 3);
  assert.deepEqual(checks.map(check => check.state), ['succeeded']);
});

test('unavailable policies are reported rather than silently treated as passing', async t => {
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input);
    assert.equal(url.origin, 'https://dev.azure.com');
    assert.equal(init.redirect, 'error');
    assert.equal(init.method, 'GET');
    if (url.pathname.endsWith('/evaluations')) {
      assert.equal(url.searchParams.get('artifactId'), 'vstfs:///CodeReview/CodeReviewId/project-id/12');
      return Response.json({}, { status: 403 });
    }
    if (url.pathname.endsWith('/12')) {
      return Response.json({ title: 'PR', status: 'active', repository: { project: { id: 'project-id' } } });
    }
    return Response.json({ value: [] });
  });
  const snapshot = await readPullRequest(pr, auth, signal);
  assert.equal(snapshot.policyError, 'Azure Repos returned HTTP 403.');
  assert.equal(snapshot.buildFailed, false);
});

test('auto-complete requests Azure DevOps completion with the allowed strategy, without bypass or direct merge', async t => {
  const id = '12345678-1000-1000-1000-123456789abc';
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    requests.push({ path: new URL(input).pathname, method: init.method, body: init.body });
    return requests.length === 1 ? Response.json({ authenticatedUser: { id } }) : Response.json({});
  });
  await setAutoComplete(pr, auth, signal, 'squash');
  assert.deepEqual(requests.map(request => request.method), ['GET', 'PATCH']);
  assert.equal(requests[1].path, '/tenant/Project/_apis/git/repositories/Repo/pullRequests/12');
  assert.deepEqual(JSON.parse(requests[1].body), {
    autoCompleteSetBy: { id },
    completionOptions: { deleteSourceBranch: false, transitionWorkItems: false, mergeStrategy: 'squash' },
  });
});

test('merge strategy policy decides the auto-complete strategy', () => {
  assert.equal(allowedMergeStrategy({ allowSquash: false, allowNoFastForward: false, allowRebase: true }), 'rebase');
  assert.equal(allowedMergeStrategy({ useSquashMerge: true }), 'squash');
  assert.equal(allowedMergeStrategy({}), undefined);
});
