# Deploying Orion Seats

Every manual step to put Orion Seats into Azure, in order. You do these once by hand. After that, merging to `main` deploys automatically, after an approval.

How it fits together:
- **Pull requests** run `.github/workflows/ci.yml`: lint, typecheck, tests, build and an image build. It has no access to Azure.
- **A merge to `main`** runs `.github/workflows/deploy.yml`:
  1. It builds the image and pushes `ghcr.io/<owner>/<repo>:<commit-sha>` with the workflow's built-in token.
  2. It waits for approval on the `production` environment.
  3. It signs in to Azure with OIDC, points the Container App at the new image, and waits for `/api/health` to answer.
- **The Container App** pulls the image with a read-only GitHub token, and reads and writes blobs with its own managed identity. No storage keys exist.

Throughout this guide, replace `<owner>/<repo>` with the GitHub repository exactly as it appears in its URL, for example `Orion-Digital-Solutions/orion-seats`.

## 1. Ask IT for

- An Azure subscription, and someone with **Owner** (or Contributor plus User Access Administrator) on it for the one-time infrastructure step. The template assigns a storage role, which needs those rights.
- Permission to create two **app registrations** in Entra ID, or IT creates them using sections 2 and 3:
  - one for employee sign-in;
  - one for the deploy pipeline.
- Confirmation that **GitHub Actions and Environments** are allowed in the organization.
- A **shared GitHub service account** in the organization, for the image pull token in section 4. It should not be a personal account.

Tools on the machine that runs the one-time steps: Azure CLI 2.60 or newer (`az login`), and Bicep (`az bicep install`).

## 2. Employee sign-in app registration

Entra ID > App registrations > New registration:
- **Name:** `Orion Seats`.
- **Supported account types:** *Accounts in this organizational directory only* (single tenant).
- **Redirect URI:** leave it empty for now. Section 6 gives you the exact value.

Then:
1. **API permissions:** delegated Microsoft Graph `openid`, `profile`, `email` and `User.Read`. Grant admin consent if your tenant requires it.
2. **Certificates & secrets:** new client secret. Copy the **value** now (it's shown only once) and **write down its expiry date**.
3. Note the **Application (client) ID** and the **Directory (tenant) ID**.

## 3. Deployer identity for GitHub Actions (OIDC, no password)

Create a second app registration, `orion-seats-deployer` (single tenant, no redirect URI). Then add a federated credential so that only this repo's `production` environment can use it.

Certificates & secrets > Federated credentials > Add credential:

| Field | Value |
| --- | --- |
| Scenario | GitHub Actions deploying Azure resources |
| Organization / Repository | `<owner>` / `<repo>` |
| Entity type | Environment |
| Environment name | `production` |

This makes the subject `repo:<owner>/<repo>:environment:production`. It must match the repository's name exactly, or sign-in fails with `AADSTS70021`.

Note its **Application (client) ID**. Its role is granted in section 6, once the resource group exists.

## 4. GitHub token for image pulls

The image is a private package, so the Container App needs a token to pull it.

1. Signed in as the **shared service account**, create a classic personal access token with **only `read:packages`**.
2. Set an expiry and **record the date where the team will see it**.
3. If the organization blocks classic tokens, ask an organization owner to allow this one.

When the token expires, the running app keeps working, but new deployments can't pull until you renew it (section 9).

## 5. First image

The Container App must be created with an image that already exists:

1. Merge any change to `main`, or run **Actions > Deploy > Run workflow**.
2. The `image` job pushes `ghcr.io/<owner>/<repo>:<sha>`.
3. The `deploy` job fails at this point, because the app doesn't exist yet. That's expected.

Then:
- **Grant the service account access:** in GitHub, open the package (organization > Packages > `<repo>`) and give the shared service account **Read** access.
- **Copy the full image reference** from the `image` job log.

## 6. Create the infrastructure (once)

From the repository root, in a shell, set these environment variables. They live only in that session; nothing is written to disk.

```bash
export SEATS_IMAGE='ghcr.io/<owner>/<repo>:<sha from section 5>'
export SEATS_GHCR_USERNAME='<shared service account login>'
read -rsp 'GHCR token: ' SEATS_GHCR_TOKEN; echo; export SEATS_GHCR_TOKEN
export SEATS_AUTH_SECRET="$(openssl rand -base64 32)"
export SEATS_ENTRA_CLIENT_ID='<sign-in app client id>'
read -rsp 'Entra client secret: ' SEATS_ENTRA_CLIENT_SECRET; echo; export SEATS_ENTRA_CLIENT_SECRET
read -rp  'Bootstrap super admin email(s), comma-separated: ' SEATS_SUPER_ADMIN_EMAILS; export SEATS_SUPER_ADMIN_EMAILS
# Optional, only with a custom domain:
# export SEATS_CUSTOM_URL='https://seats.example.com'

az account set --subscription '<subscription id>'
az deployment sub create --name orion-seats --location eastus \
  --template-file infra/main.bicep --parameters infra/main.bicepparam
```

This creates `rg-orion-seats` in East US, containing:
- **Storage account:** private, HTTPS and TLS 1.2 only, account keys disabled, 7-day soft delete for blobs and containers, and the `seats` container.
- **Log Analytics workspace:** 30-day retention.
- **Container Apps environment.**
- **Container App `orionseats-app`:** external HTTPS ingress on port 3000, 1–3 replicas, and its secrets.
- **Storage Blob Data Contributor** for the app's identity, on the storage account.

The deployment prints `appUrl` and `redirectUri`. You can show them again with:

```bash
az deployment sub show --name orion-seats --query properties.outputs
```

Then finish the setup:
1. **Redirect URI:** in the sign-in app registration (section 2) > Authentication > Add a platform > Web, enter the `redirectUri` value. It ends in `/api/auth/callback/microsoft-entra-id`.
2. **Deployer role:** Contributor on the resource group only. The deployer needs no registry role.

   ```bash
   az role assignment create --assignee '<deployer client id>' --role Contributor \
     --scope "$(az group show -n rg-orion-seats --query id -o tsv)"
   ```

3. Close the shell, or `unset` the `SEATS_*` variables.

The first few minutes after creation, `/api/health` can return 503 while the storage role takes effect. The app receives traffic only once it answers.

## 7. GitHub settings

In the repository Settings:

1. **Environments > New environment > `production`:**
   - Add **required reviewers**, the people who approve deploys.
   - Restrict deployment branches to `main`.
2. **Secrets and variables > Actions > Variables** (not secrets, because none of these values are secret):

   | Variable | Value |
   | --- | --- |
   | `AZURE_TENANT_ID` | Directory (tenant) ID |
   | `AZURE_SUBSCRIPTION_ID` | Subscription ID |
   | `AZURE_CLIENT_ID` | Deployer app (section 3) client ID |
   | `AZURE_RESOURCE_GROUP` | `rg-orion-seats` |
   | `CONTAINER_APP_NAME` | `orionseats-app` |

3. **Branches:** protect `main` (require a pull request and the CI checks) so changes arrive through reviewed PRs.

Then re-run the failed **Deploy** run from section 5, or merge a change. Approve it in the run, and wait for "Healthy: https://…".

## 8. First sign-in and roles

1. Open the app URL and sign in as the bootstrap admin address you entered in section 6. That account becomes `super_admin` on its first sign-in, and you see the welcome page once.
2. Go to **Admin** > **Add account**, and add the L&D and Impact members with their roles. Each person gets their role when they first sign in.
3. Share the link with employees. On their first visit they see the welcome page.

`SUPER_ADMIN_EMAILS` only applies when a user record is first created. After that, roles are managed on the Admin page. To change it anyway, update the Container App setting:

```bash
az containerapp update -n orionseats-app -g rg-orion-seats --set-env-vars SUPER_ADMIN_EMAILS=<address>
```

## 9. Running it

- **Deploys:** merge to `main` and approve the `production` run. Each image is tagged with its commit SHA.
- **Roll back:** point the app at an earlier image:

  ```bash
  az containerapp update -n orionseats-app -g rg-orion-seats --image ghcr.io/<owner>/<repo>:<older sha>
  ```

- **Rotate the Entra client secret** (before it expires):
  1. Create a new secret in the app registration.
  2. Run:

     ```bash
     az containerapp secret set -n orionseats-app -g rg-orion-seats --secrets entra-client-secret=<new value>
     az containerapp revision restart -n orionseats-app -g rg-orion-seats --revision "$(az containerapp show -n orionseats-app -g rg-orion-seats --query properties.latestRevisionName -o tsv)"
     ```

  3. Delete the old secret.
- **Renew the GHCR token** before it expires, using the same commands with `ghcr-token=<new token>`. New deployments fail to pull until you do.
- **Rotate `AUTH_SECRET`:** use the same commands with `auth-secret=$(openssl rand -base64 32)`. Everyone has to sign in again.
- **Recover deleted data:** blob soft delete keeps deleted or overwritten blobs for 7 days. Restore them in the portal under Storage account > Containers > `seats` > Show deleted blobs > Undelete.
- **Fix reservations:** if reservations ever drift from bookings, run the repair script against production storage from a machine with `az login` and a data role on the account:

  ```bash
  STORAGE_ACCOUNT_NAME=<name> npm run repair:reservations             # dry run
  STORAGE_ACCOUNT_NAME=<name> npm run repair:reservations -- --apply
  ```

- **Logs:** Container App > Monitoring > Log stream, or query the Log Analytics workspace.
- **Cost:** one always-on small container (0.5 vCPU, 1 GiB), a storage account holding a few megabytes, and log ingestion. Check the monthly figure for East US in the Azure pricing calculator. `minReplicas: 0` saves money, but the first visit after a quiet period is slow.
- **Never enable `DEV_LOGIN` in Azure.** The app refuses it in a production build unless the emulator is in use, but don't set it at all.

## 10. Acceptance checks after the first deployment

Two checklist items can only be proven against the real deployment:

1. **Microsoft sign-in and tenant lock:**
   - Open the app in a private window. You land on `/signin`, and "Sign in with Microsoft" takes you to the Orion tenant's login.
   - Try a personal Microsoft account, or an account from another tenant. Sign-in is refused.
   - The app also checks the token's `tid`, and refusals are logged as `auth.tenant_refused`.
2. **Managed identity, no keys:**

   ```bash
   curl -s https://<app>/api/health                       # {"status":"ok"}
   az storage account show -n <storage> -g rg-orion-seats --query allowSharedKeyAccess   # false
   az containerapp show -n orionseats-app -g rg-orion-seats --query "properties.template.containers[0].env[].name"
   ```

   The env list contains `STORAGE_ACCOUNT_NAME`, and no `AccountKey`, connection string or `STORAGE_EMULATOR`. Book and cancel a seat to confirm blob writes work.

**Logs:** the app writes one JSON object per line, for example `{"level":"info","msg":"booking.reserved","oid":"…","eventId":"…"}`. In Log Analytics:

```kusto
ContainerAppConsoleLogs_CL
| extend j = parse_json(Log_s)
| where tostring(j.level) in ("warn", "error")
| project TimeGenerated, msg = tostring(j.msg), j
```
