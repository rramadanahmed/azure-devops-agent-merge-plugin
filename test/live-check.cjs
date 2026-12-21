// Read-only live check: node test/live-check.cjs <pr-url>...
const { parsePullRequest, credential, readPullRequest } = require('../out/azure.js');

async function main() {
  const auth = await credential();
  for (const url of process.argv.slice(2)) {
    const pr = parsePullRequest(url);
    if (!pr) { console.log(JSON.stringify({ url, error: 'not matched' })); continue; }
    try {
      const s = await readPullRequest(pr, auth, new AbortController().signal);
      const all = [...s.checks, ...s.policies];
      console.log(JSON.stringify({
        id: pr.id, title: s.title.slice(0, 80), status: s.status, draft: s.draft, mergeStatus: s.mergeStatus,
        head: s.head.slice(0, 10), autoComplete: s.autoComplete,
        checks: `${all.filter(c => ['succeeded', 'approved'].includes(c.state)).length}/${all.length}`,
        statuses: s.checks.length, policies: s.policies.map(p => `${p.label}:${p.state}`), policyError: s.policyError,
        buildFailed: s.buildFailed, threads: s.threads.length, activeThreads: s.threads.filter(t => t.state === 'active').length,
      }));
    } catch (e) {
      console.log(JSON.stringify({ id: pr.id, error: e.message }));
    }
  }
}
main().catch(e => { console.error(e.message); process.exit(1); });
