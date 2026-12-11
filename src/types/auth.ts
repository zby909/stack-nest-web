export interface AuthUser {
  id: string
  email: string
  role: 'superadmin' | 'admin' | 'user'
  createdAt: string
  roleProtected?: boolean
  activeSessions?: number
  lastLoginAt?: string
}

export interface UserListResponse {
  users: AuthUser[]
  canManageSuperAdmins: boolean
  invitationLoginUrl?: string
}

export interface AddUserResponse extends AuthUser {
  invitation: 'not_requested' | 'sent' | 'failed'
}
