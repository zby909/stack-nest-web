export type ContainerApp = {
  id: string
  ownerId: string
  ownerEmail: string
  name: string
  slug: string
  image: string
  port: number
  memoryMiB: number
  cpus: number
  dataPath: string
  extraDataPaths?: string[]
  healthPath?: string
  startupTimeoutSeconds?: number
  envKeys: string[]
  hasCmd?: boolean
  hasEntrypoint?: boolean
  hasRegistry: boolean
  generation: number
  status: 'empty' | 'pending' | 'deploying' | 'ready' | 'stopped' | 'error'
  action?: string
  error?: string
  canceled?: boolean
  imageId?: string
  createdAt: string
  updatedAt: string
  url: string
}
export type AppProgress = {
  canCancel?: boolean
  generation: number
  stage: string
  failedStage?: string
  downloadedBytes?: number
  totalBytes?: number
  updatedAt: string
}
export type AppLimitsView = {
  maxMemoryMiB?: number
  maxCPUs?: number
  maxApps: number
  totalMemoryMiB: number
  revision: number
  usedApps: number
  allocatedMemoryMiB: number
  maxTotalMemoryMiB: number
}
export type PersonalAppLimits = {
  maxApps: number
  totalMemoryMiB: number
  usedApps: number
  reservedMemoryMiB: number
  customized: boolean
}
export type UserAppLimitsView = {
  userId: string
  email: string
  role: 'superadmin' | 'admin' | 'user'
  enforced: boolean
  customized: boolean
  maxApps?: number
  totalMemoryMiB?: number
  usedApps: number
  allocatedMemoryMiB: number
  revision: number
}
export type UserAppLimitsList = {
  defaults: { maxApps: number; totalMemoryMiB: number }
  users: UserAppLimitsView[]
}
export type UserAppLimitsUpdate =
  | { useDefault: true; expectedRevision: number }
  | { maxApps: number; totalMemoryMiB: number; expectedRevision: number }
export type DiskArea = {
  usedBytes?: number
  limitBytes?: number
  usedInodes?: number
  limitInodes?: number
  source: 'xfs' | 'docker-estimate' | 'quota-disabled' | 'unavailable'
}
export type AppView = {
  progress?: AppProgress
  app: ContainerApp
  runtime?: {
    state: string
    oomKilled: boolean
    exitCode: number
    containerId: string
    imageId: string
    health?: 'healthy' | 'unhealthy' | 'stopped'
    healthCheck?: 'tcp' | 'http'
    disk?: { writable: DiskArea; persistent?: DiskArea; sampledAt: string }
    usage?: {
      cpuPercent?: number
      memoryBytes: number
      memoryLimitBytes: number
      pids: number
      sampledAt: string
    }
  }
}
export type AppList = {
  apps: AppView[]
  available: boolean
  limits: { maxApps: number; totalMemoryMiB: number; maxMemoryMiB: number; maxCPUs?: number }
  userLimits?: PersonalAppLimits
}
export type AppInput = {
  empty?: boolean
  name: string
  slug?: string
  image: string
  imageUploadId?: string
  port: number
  memoryMiB: number
  cpus: number
  dataPath: string
  extraDataPaths?: string[]
  healthPath?: string
  startupTimeoutSeconds?: number
  cmd?: string[]
  entrypoint?: string[]
  env: Record<string, string>
  replaceEnv: boolean
  envPatch?: Record<string, string | null>
  clearRegistry: boolean
  registry?: { username: string; password: string }
  generation?: number
}
export type AppAction = 'start' | 'stop' | 'restart' | 'delete' | 'cancel'

export type AppDomain = { id: string; pattern: string }
export type AppDomains = { canManage: boolean; suffix: string; domains: AppDomain[] }
