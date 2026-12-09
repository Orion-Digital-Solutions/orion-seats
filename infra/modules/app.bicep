// Resource-group scope: storage, logs, Container Apps environment and app,
// and the app identity's storage role. Called from ../main.bicep.

param location string
param namePrefix string
param image string
param ghcrUsername string
@secure()
param ghcrToken string
@secure()
param authSecret string
param entraClientId string
param entraTenantId string
@secure()
param entraClientSecret string
param superAdminEmails string
param customUrl string
param appTimezone string
param minReplicas int
param maxReplicas int

var suffix = uniqueString(resourceGroup().id)
var storageName = take('${namePrefix}${suffix}', 24)
var appName = '${namePrefix}-app'
// Built-in role: Storage Blob Data Contributor.
var blobDataContributor = 'ba92f5b4-2d11-453d-a403-e96b0029c9fe'

// ---------- storage: private, managed identity only, soft delete 7 days ----------

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: storageName
  location: location
  sku: { name: 'Standard_LRS' }
  kind: 'StorageV2'
  properties: {
    accessTier: 'Hot'
    supportsHttpsTrafficOnly: true
    minimumTlsVersion: 'TLS1_2'
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false // no account keys: the app signs in with its managed identity
    defaultToOAuthAuthentication: true
  }
}

resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    deleteRetentionPolicy: { enabled: true, days: 7 }
    containerDeleteRetentionPolicy: { enabled: true, days: 7 }
  }
}

resource seats 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: 'seats'
  properties: { publicAccess: 'None' }
}

// ---------- logs and Container Apps environment ----------

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: '${namePrefix}-logs'
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
  }
}

resource env 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: '${namePrefix}-env'
  location: location
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logs.properties.customerId
        sharedKey: logs.listKeys().primarySharedKey
      }
    }
  }
}

var authUrl = empty(customUrl) ? 'https://${appName}.${env.properties.defaultDomain}' : customUrl

// ---------- the app ----------

resource app 'Microsoft.App/containerApps@2024-03-01' = {
  name: appName
  location: location
  identity: { type: 'SystemAssigned' }
  properties: {
    managedEnvironmentId: env.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: 3000
        allowInsecure: false
        transport: 'auto'
      }
      registries: [
        { server: 'ghcr.io', username: ghcrUsername, passwordSecretRef: 'ghcr-token' }
      ]
      secrets: [
        { name: 'ghcr-token', value: ghcrToken }
        { name: 'auth-secret', value: authSecret }
        { name: 'entra-client-secret', value: entraClientSecret }
      ]
    }
    template: {
      containers: [
        {
          name: 'web'
          image: image
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: [
            { name: 'AUTH_SECRET', secretRef: 'auth-secret' }
            { name: 'AUTH_MICROSOFT_ENTRA_ID_SECRET', secretRef: 'entra-client-secret' }
            { name: 'AUTH_MICROSOFT_ENTRA_ID_ID', value: entraClientId }
            { name: 'AUTH_MICROSOFT_ENTRA_ID_TENANT_ID', value: entraTenantId }
            { name: 'AUTH_URL', value: authUrl }
            { name: 'AUTH_TRUST_HOST', value: 'true' }
            { name: 'STORAGE_ACCOUNT_NAME', value: storage.name }
            { name: 'STORAGE_CONTAINER', value: seats.name }
            { name: 'APP_TIMEZONE', value: appTimezone }
            { name: 'SUPER_ADMIN_EMAILS', value: superAdminEmails }
          ]
          probes: [
            // Liveness: is the process up? Not tied to storage, so a storage
            // outage does not cause a restart loop.
            { type: 'Liveness', tcpSocket: { port: 3000 }, periodSeconds: 30, failureThreshold: 3 }
            // Readiness: only send traffic when storage answers.
            {
              type: 'Readiness'
              httpGet: { path: '/api/health', port: 3000 }
              periodSeconds: 10
              failureThreshold: 3
              timeoutSeconds: 5
            }
          ]
        }
      ]
      scale: {
        minReplicas: minReplicas
        maxReplicas: maxReplicas
        rules: [
          { name: 'http', http: { metadata: { concurrentRequests: '50' } } }
        ]
      }
    }
  }
}

// ---------- the app reads and writes blobs with its own identity ----------

resource blobRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(storage.id, app.id, blobDataContributor)
  scope: storage
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', blobDataContributor)
    principalId: app.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

output containerAppName string = app.name
output storageAccountName string = storage.name
output appUrl string = authUrl
