// Orion Seats: one-time infrastructure (plan.md: Azure setup and deployment).
// Run by hand, not by the pipeline. See docs/deploy.md for the full procedure.
//
//   az deployment sub create --location eastus --template-file infra/main.bicep \
//     --parameters infra/main.bicepparam
//
// Secrets are @secure() parameters read from environment variables by
// main.bicepparam, so they never sit in the repo or on disk.
targetScope = 'subscription'

@description('Azure region for everything.')
param location string = 'eastus'

@description('Resource group to create or update.')
param resourceGroupName string = 'rg-orion-seats'

@description('Short lowercase prefix for resource names.')
@minLength(3)
@maxLength(11)
param namePrefix string = 'orionseats'

@description('Full image reference, e.g. ghcr.io/<owner>/<repo>:<commit-sha>.')
param image string

@description('GitHub account that owns the read-only GHCR token.')
param ghcrUsername string

@secure()
@description('GitHub token with read:packages only, used by the Container App to pull the image.')
param ghcrToken string

@secure()
@description('Auth.js AUTH_SECRET (32 random bytes, base64).')
param authSecret string

@description('Application (client) ID of the employee sign-in app registration.')
param entraClientId string

@description('Directory (tenant) ID. Defaults to the tenant of this subscription.')
param entraTenantId string = tenant().tenantId

@secure()
@description('Client secret of the employee sign-in app registration.')
param entraClientSecret string

@description('Comma-separated bootstrap super admin address(es). Deployment setting only; never commit it.')
param superAdminEmails string

@description('Optional custom URL, e.g. https://seats.example.com. Empty uses the generated Container Apps URL.')
param customUrl string = ''

param appTimezone string = 'Africa/Cairo'

@minValue(0)
param minReplicas int = 1

@minValue(1)
param maxReplicas int = 3

resource rg 'Microsoft.Resources/resourceGroups@2024-03-01' = {
  name: resourceGroupName
  location: location
}

module app 'modules/app.bicep' = {
  name: 'orion-seats-app'
  scope: rg
  params: {
    location: location
    namePrefix: namePrefix
    image: image
    ghcrUsername: ghcrUsername
    ghcrToken: ghcrToken
    authSecret: authSecret
    entraClientId: entraClientId
    entraTenantId: entraTenantId
    entraClientSecret: entraClientSecret
    superAdminEmails: superAdminEmails
    customUrl: customUrl
    appTimezone: appTimezone
    minReplicas: minReplicas
    maxReplicas: maxReplicas
  }
}

output resourceGroup string = rg.name
output containerAppName string = app.outputs.containerAppName
output storageAccountName string = app.outputs.storageAccountName
output appUrl string = app.outputs.appUrl
@description('Add this as a Web redirect URI in the employee sign-in app registration.')
output redirectUri string = '${app.outputs.appUrl}/api/auth/callback/microsoft-entra-id'
