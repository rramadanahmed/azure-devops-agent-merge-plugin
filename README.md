# Azure Repos Autopilot

This private VS Code Insiders extension adds an Azure Repos pull request pill and Autopilot panel to the Agents window. The panel displays pull request checks, blocking branch policies, review threads, repair actions, and opt-in automation.

![Opening the Azure Repos pull request panel and expanding Autopilot toggles](docs/panel-opening.gif)

![Expanded Azure Repos Autopilot panel showing checks, Address Reviews, and Autopilot toggles](docs/panel-preview.png)

## Prerequisites

Install and verify these tools before you build or run the extension.

- Desktop VS Code Insiders `1.152.0-insider` or newer. A headless tunnel CLI or VS Code Server cannot render the Agents panel.
- Node.js 22 or newer for building and testing.
- Azure CLI (`az`) signed in to an account that can read your Azure Repos organization.

## Build and package

Type definitions for Insiders `1.152.0-insider` (commit `c8a9e84ff2ee7145a054e64601e1e08d43ac3951`) are checked into `types/vscode.d.ts` and `types/vscode.proposed.chatArtifactIntegrations.d.ts`. If a newer Insiders build changes the proposed API, replace both files from the matching commit in `microsoft/vscode` under `src/vscode-dts/`.

Run these commands from the repository root to install dependencies, run the unit tests, and package the VSIX.

```powershell
npm ci
npm test
npx vsce package --no-dependencies --allow-missing-repository --skip-license
```

The package command writes `azure-repos-autopilot-0.1.0.vsix` to the repository root.

## Install in VS Code Insiders

1. Install the packaged VSIX into VS Code Insiders.

```powershell
code-insiders --install-extension .\azure-repos-autopilot-0.1.0.vsix --force
```

2. Confirm the extension is installed.

```powershell
code-insiders --list-extensions --show-versions
```

Look for `local-dev.azure-repos-autopilot@0.1.0` in the output.

## Make the panel appear locally

Because this extension uses the proposed `chatArtifactIntegrations` API, VS Code Insiders blocks it until you grant proposed API access and restart Insiders. Follow these steps in order.

1. Sign in with Azure CLI and verify that it can fetch an Azure DevOps token.

```powershell
az login
az account get-access-token --resource 499b84ac-1321-427f-aa17-267ca6975798 -o none
```

2. Allow proposed API access for `local-dev.azure-repos-autopilot`. Open the Command Palette in VS Code Insiders, run **Preferences: Configure Runtime Arguments**, and add `enable-proposed-api` to `argv.json` (`%USERPROFILE%\.vscode-insiders\argv.json` on Windows, `~/.vscode-insiders/argv.json` on macOS and Linux).

```json
{
	"enable-proposed-api": [
		"local-dev.azure-repos-autopilot"
	]
}
```

3. Quit every running VS Code Insiders window, including both editor windows and Agents windows. VS Code reads `argv.json` only at process startup, so reloading a window does not apply the new setting.

4. Start the Agents window from a separate terminal with the proposed API flag.

```powershell
code-insiders --agents --enable-proposed-api local-dev.azure-repos-autopilot
```

5. Check two settings inside the Agents window.
   - Keep `chat.artifactIntegrations.enabled` turned on. It is on by default in VS Code Insiders.
   - Open **Customizations**, then **Extensions**, and turn on **Azure Repos Autopilot** under **Other Extensions**. Extensions that do not declare Agents window support stay off until you enable them there.

6. Record an Azure Repos pull request as a session artifact in a chat. Supported URL formats are `https://dev.azure.com/<org>/<project>/_git/<repo>/pullrequest/<id>` and `https://<org>.visualstudio.com/<project>/_git/<repo>/pullrequest/<id>`. Send a prompt like this one so the agent records the pull request as an artifact rather than a reference.

```text
Record https://dev.azure.com/<org>/<project>/_git/<repo>/pullrequest/<id> as a pull request artifact, not a reference. Do not enable automation or change the PR.
```

7. Click the **ADO #<id>** pill above the chat input box to open the panel. You should see the pull request title, the **Checks** and **Review threads** tabs, any applicable action buttons, and the **Autopilot** toggles.

## Panel actions and limits

- **Checks tab** lists blocking branch policy evaluations and the latest iteration's pull request statuses, up to 200 items.
- **Review threads tab** lists non-deleted text threads with active threads first, up to 200 items.
- **Prompt actions** (`Address Reviews`, `Fix CI`, and `Resolve Conflicts`) start an ordinary agent turn under the session's permissions.
- **Set auto-complete** asks Azure Repos to set auto-complete without bypassing branch policies, using a merge strategy allowed by the branch's merge strategy policy (`squash`, `noFastForward`, `rebase`, or `rebaseMerge`). The extension offers it only when the pull request is active, is not a draft, has readable policies, has no failed required build, has no active review threads, and reports a `succeeded` merge status. Azure Repos still waits for reviewers and every other branch policy before completing the pull request.
- **Autopilot toggles** (`Automatically Address Reviews`, `Automatically Fix CI`, `Automatically Resolve Conflicts`, and `Merge Automatically When Ready`) start off for every artifact. They do not run when the local extension host is closed. The extension does not mark draft pull requests ready.
- **Credentials** come from Azure CLI on your local machine. The extension sends the Azure DevOps bearer token only to `https://dev.azure.com`. If you switch accounts with `az login`, reload the Agents window so the artifact binds to the new account.
- **Remote sessions** still use your local desktop VS Code Insiders window (`extensionKind` is `ui`). Install and enable the extension locally on the machine showing the Agents window rather than on a headless remote tunnel host.

## Troubleshoot

- **No ADO pill appears even though the extension toggle is on.** Open **Output**, choose **Log (Extension Host)**, and search for `local-dev.azure-repos-autopilot`. If the log shows `Extension 'local-dev.azure-repos-autopilot' CANNOT use API proposal: chatArtifactIntegrations`, quit all Insiders processes completely and relaunch with `--enable-proposed-api local-dev.azure-repos-autopilot`.
- **The pull request appears under References instead of its own ADO pill.** Ask the agent to record or promote the pull request URL as a pull request artifact (`isArtifact: true`) instead of a reference.
- **The panel shows an authentication error.** Run `az account get-access-token --resource 499b84ac-1321-427f-aa17-267ca6975798 -o none` in a terminal to confirm Azure CLI can obtain an Azure DevOps token, then reload the Agents window.
- **Verify Azure Repos reads outside VS Code.** After `npm run build`, run `node test/live-check.cjs <pr-url>` to print the checks, policies, and thread counts fetched for a pull request without changing the pull request.
