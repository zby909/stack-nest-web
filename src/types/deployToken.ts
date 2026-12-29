export type ImageSource = 'archive' | 'registry' | 'both'

export type DeployToken = {
  id: string
  name: string
  canPublish: boolean
  imageSource?: ImageSource
  canUploadImage?: boolean
  canConfigure?: boolean
  createdAt: string
  expiresAt: string
  lastUsedAt: string | null
  createdBy: string
}

export type TokenInput = {
  name: string
  expiresInDays: number
  canPublish: boolean
  canConfigure?: boolean
  imageSource?: ImageSource
}
