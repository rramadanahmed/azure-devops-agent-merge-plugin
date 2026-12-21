const assert = require('node:assert/strict');
const fs = require('node:fs');
const vscode = require('vscode');

// Runs the installed VSIX inside VS Code Insiders against live PRs from AZURE_REPOS_PR_URLS. Read-only.
async function run() {
  const extension = vscode.extensions.getExtension('local-dev.azure-repos-autopilot');
  assert.ok(extension, 'The VSIX extension must be installed in the test profile.');
  const register = vscode.chat.registerArtifactIntegrationProvider;
  assert.equal(typeof register, 'function', 'Insiders must expose the chatArtifactIntegrations proposed API.');
  let provider;
  vscode.chat.registerArtifactIntegrationProvider = (id, value) => { provider = value; return register.call(vscode.chat, id, value); };
  await extension.activate();
  vscode.chat.registerArtifactIntegrationProvider = register;
  assert.ok(extension.isActive && provider, 'The extension must activate and register its artifact provider.');

  const results = [];
  const token = new vscode.CancellationTokenSource().token;
  for (const url of (process.env.AZURE_REPOS_PR_URLS ?? '').split(/\s+/).filter(Boolean)) {
    const match = await provider.match(vscode.Uri.parse(url), token);
    assert.equal(match?.kind, 'matched', `${url} must match`);
    const observation = await provider.createArtifactIntegration(vscode.Uri.parse(url), token);
    await new Promise(resolve => { const d = observation.onDidChange(() => { d.dispose(); resolve(); }); });
    const state = observation.state;
    const detail = id => { const model = observation.acquireDetails(id); const value = model.details; model.dispose(); return value; };
    const checks = detail('checks');
    const comments = detail('comments');
    const pr = detail('pr');
    results.push({
      url, availability: state.availability.kind, reason: state.availability.reason, pill: state.main.pillLabel, title: state.main.label,
      sections: state.sections.map(section => section.label), actions: state.stateActions.map(action => action.id),
      automations: state.automationAvailability.filter(option => option.available).map(option => option.id),
      facts: Object.fromEntries((pr.facts ?? []).map(fact => [fact.id, fact.value])),
      checkRows: checks.items?.length ?? 0, firstChecks: (checks.items ?? []).slice(0, 3).map(item => `${item.label} [${item.description}]`),
      threadRows: comments.items?.length ?? 0,
    });
    observation.dispose();
  }
  const output = process.env.AZURE_REPOS_RESULTS;
  if (output) { fs.writeFileSync(output, results.map(result => JSON.stringify(result)).join('\n') + '\n'); }
  process.stdout.write(`Azure Repos provider rendered ${results.length} live PRs in VS Code Insiders.\n`);
}

module.exports = { run };
