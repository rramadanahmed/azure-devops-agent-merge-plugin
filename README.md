# Azure Repos Autopilot

This private VS Code Insiders extension adds an Azure Repos PR pill to a recorded PR link in the Agents window. The panel shows current PR checks and required branch policies, review threads, actions, and run activity.

## Set up

1. Sign in with `az login` using an account that can access your Azure Repos organization.
2. Install the VSIX in VS Code Insiders. Enable proposed API access for `local-dev.azure-repos-autopilot` as described in [Using Proposed API](https://code.visualstudio.com/api/advanced-topics/using-proposed-api#_sharing-extensions-using-the-proposed-api).
3. Keep `chat.artifactIntegrations.enabled` enabled in Insiders. In the Agents window, ask the agent to record an Azure Repos PR URL as a session artifact, then open the ADO PR pill.

Automation starts off for every artifact. Review, required build, and conflict actions start ordinary agent turns under the session’s permissions. Auto-complete asks Azure Repos to complete the PR without bypassing branch policies, using a merge strategy that the branch's merge strategy policy allows. It is offered for a non-draft PR with readable policies, no failed required build, no active review threads, and a successful mergeability check. Azure Repos then waits for reviewers and every other branch policy before it completes the PR. This extension does not mark drafts ready. Its rules do not run while the extension host is closed.

The extension reads Azure CLI credentials on the local machine and sends the Azure DevOps bearer token only to `https://dev.azure.com`. After switching Azure CLI accounts, reload the Agents window so it can rebind the artifact to the new account.

## Build

Put `vscode.d.ts` and `vscode.proposed.chatArtifactIntegrations.d.ts` from the target Insiders commit’s `src/vscode-dts` directory in `types`. The initial target is Insiders `1.152.0-insider` at commit `c8a9e84ff2ee7145a054e64601e1e08d43ac3951`.

Run `npm ci`, `npm test`, and `npx vsce package --no-dependencies --allow-missing-repository --skip-license`.
