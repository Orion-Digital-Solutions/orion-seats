// Parameters for infra/main.bicep. No values live here: each one is read from
// an environment variable in the shell that runs the deployment, so nothing
// secret (or any email address) is written to the repo or to disk.
// See docs/deploy.md, "Create the infrastructure".
using './main.bicep'

param image = readEnvironmentVariable('SEATS_IMAGE')
param ghcrUsername = readEnvironmentVariable('SEATS_GHCR_USERNAME')
param ghcrToken = readEnvironmentVariable('SEATS_GHCR_TOKEN')
param authSecret = readEnvironmentVariable('SEATS_AUTH_SECRET')
param entraClientId = readEnvironmentVariable('SEATS_ENTRA_CLIENT_ID')
param entraClientSecret = readEnvironmentVariable('SEATS_ENTRA_CLIENT_SECRET')
param superAdminEmails = readEnvironmentVariable('SEATS_SUPER_ADMIN_EMAILS')
param customUrl = readEnvironmentVariable('SEATS_CUSTOM_URL', '')
