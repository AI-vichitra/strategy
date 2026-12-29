# Strategy CI

Push the workflow and test fixes to `strategy-vip-feature` and open
**Actions → Strategy CI**. No merge to `main` or GCP secrets are needed.

| Event | Checks | Production |
| --- | --- | --- |
| Push to `strategy-vip-feature` | Backend, frontend, Compose | Disabled |
| Push to `main` once it contains this workflow | Same checks | Disabled |
| Pull request targeting `main` | Same checks | Disabled |

Backend CI runs pytest against an empty SQLite database. Frontend CI reports
lint findings, runs available Node tests and builds Next.js. After both pass,
a GitHub runner builds the Docker images, starts both services, checks ports
8000 and 3000, then stops the stack. Expect the deploy job to show as skipped.
The workflow does not publish images, access GCP or change production data.

## Future GCP deployment (currently disabled)

The disabled job connects to `geo@strategy-tool` in `us-central1-c`, builds both Docker
images, starts the updated services and checks ports 8000 and 3000.
Other branches do not touch production.

### One-time setup for production only

1. In the VM's browser SSH terminal, run these checks as `geo`.

   ```bash
   cd "$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project.working_dir" }}' stratai-backend)"
   docker compose version
   docker compose ps
   GIT_TERMINAL_PROMPT=0 git ls-remote origin refs/heads/main
   cat /etc/ssh/ssh_host_ed25519_key.pub
   ```

   The Git command must print a commit without prompting. If needed, configure a
   read-only GitHub deploy key for this clone. Keep the production
   `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_GOOGLE_CLIENT_ID` in the Compose
   directory's `.env`. Values exported only in an interactive terminal won't
   reach the build. Keep backend secrets in `backend/.env`.

2. On your own computer, create a dedicated SSH key. Leave its passphrase
   empty for unattended use and store it outside the repository.

   ```powershell
   ssh-keygen -t ed25519 -f "$HOME/strategy-actions" -C strategy-actions
   Get-Content "$HOME/strategy-actions.pub"
   ```

   Authorize the **public** key for `geo` on this VM using the VM's SSH key
   settings. For metadata-managed SSH keys, replace the trailing
   `strategy-actions` comment with `geo` when adding the key. If the VM uses
   OS Login, use the OS Login account's SSH keys and check the Linux username
   in the workflow. The runner needs SSH connectivity to the VM on port 22.
   Browser SSH alone doesn't establish that connectivity. If access is IAP-only,
   use a runner with private network access before enabling deployment.

3. In GitHub, open **Settings → Environments → production**. Restrict
   deployments to `main` and add these environment secrets.

   | Secret | Value |
   | --- | --- |
   | `GCP_VM_HOST` | Reachable IP address or DNS name of `strategy-tool` |
   | `GCP_SSH_PRIVATE_KEY` | Entire local `strategy-actions` private key including header and footer |
   | `GCP_SSH_HOST_KEY` | VM public host key printed by the first step, starting with `ssh-ed25519` |

   Keep the private key out of chat, logs and Git. Protect `main` because
   commits on that branch can run commands as the VM user.

### Verify a future production release

Once production deployment is enabled, check the deployed commit in the job log. On the VM, run
`docker compose ps` in the app directory.

The [workflow](../.github/workflows/ci.yml) fetches the commit into the existing clone and builds a temporary
archive. It leaves the checked-out files untouched, including the mounted
SQLite file and knowledge base. Use Actions to rebuild the latest code.
Running a manual build from the old working tree can restore an older version.
Back up any data stored only inside containers before the first rollout.

A failed build leaves the running containers in place. A failed HTTP check
after startup marks the job failed without automatically reverting containers.
To roll back code, revert the change on `main` and push the revert.
