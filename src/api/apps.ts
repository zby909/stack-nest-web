import { http } from '../lib/http'
import type {
  AppDomain,
  AppDomains,
  AppAction,
  AppInput,
  AppList,
  AppView,
  AppLimitsView,
  UserAppLimitsList,
  UserAppLimitsUpdate,
  UserAppLimitsView,
} from '../types/app'

// listApps 读取有权限的应用，不把敏感配置放进浏览器存储。
export async function listApps(signal?: AbortSignal) {
  return (await http.get<AppList>('/api/apps', { signal })).data
}
// getApp 详情页仅读取指定且有权限的应用及操作所需的公开限制。
export async function getApp(id: string, signal?: AbortSignal) {
  return (
    await http.get<AppView & Pick<AppList, 'available' | 'limits' | 'userLimits'>>(
      `/api/apps/${id}`,
      { signal },
    )
  ).data
}
export type ImageMetadata = {
  os: string
  architecture: string
  ports: number[]
  volumes: string[]
  sizeBytes: number
}

// inspectImage 只在用户主动检查时提交本次输入的仓库凭据。
export async function inspectImage(
  image: string,
  registry: AppInput['registry'],
  signal: AbortSignal,
) {
  return (
    await http.post<ImageMetadata>(
      '/api/apps/inspect-image',
      { image, registry },
      { signal, timeout: 100000 },
    )
  ).data
}

// saveApp 将镜像地址与受限配置提交为持久化后台任务。
export async function saveApp(input: AppInput, id?: string) {
  return (
    id
      ? await http.put<AppView>(`/api/apps/${id}`, input)
      : await http.post<AppView>('/api/apps', input)
  ).data
}
// operateApp 传递页面代次，拒绝旧页面覆盖新的操作。
export async function operateApp(view: AppView, action: AppAction) {
  return (
    await http.post<AppView>(`/api/apps/${view.app.id}/actions`, {
      action,
      generation: view.app.generation,
    })
  ).data
}
// appLogs 获取有界的纯文本输出，程序内容不作为 HTML 执行。
export async function appLogs(id: string, signal?: AbortSignal) {
  return (await http.get<{ text: string }>(`/api/apps/${id}/logs`, { signal })).data.text
}

// appDeploymentLogs 查询确切代次的失败快照，避免旧弹窗误显示新任务输出。
export async function appDeploymentLogs(id: string, generation: number, signal?: AbortSignal) {
  return (
    await http.get<{ text: string }>(`/api/apps/${id}/deployment-logs`, {
      signal,
      params: { generation },
    })
  ).data.text
}

// appLimits 只有超管可读取全实例预留量和可配置预算上限。
export async function appLimits(signal?: AbortSignal) {
  return (await http.get<AppLimitsView>('/api/apps/limits', { signal })).data
}

// updateAppLimits 传递配置版本，防止旧弹窗覆盖其他超管修改。
export async function updateAppLimits(input: {
  maxMemoryMiB?: number
  maxCPUs?: number
  maxApps: number
  totalMemoryMiB: number
  expectedRevision: number
}) {
  return (await http.put<AppLimitsView>('/api/apps/limits', input)).data
}

// listUserAppLimits 仅超管可调用，返回全部成员的 Docker 应用预算与当前预留。
export async function listUserAppLimits(signal?: AbortSignal) {
  return (await http.get<UserAppLimitsList>('/api/users/app-limits', { signal })).data
}

// getUserAppLimits 仅超管可调用，用于打开弹窗或版本冲突后刷新单用户配额。
export async function getUserAppLimits(id: string, signal?: AbortSignal) {
  return (
    await http.get<UserAppLimitsView>(`/api/users/${encodeURIComponent(id)}/app-limits`, { signal })
  ).data
}

// updateUserAppLimits 传递乐观版本号，由超管设置自定义用户配额或恢复默认。
export async function updateUserAppLimits(id: string, input: UserAppLimitsUpdate) {
  return (
    await http.put<UserAppLimitsView>(`/api/users/${encodeURIComponent(id)}/app-limits`, input)
  ).data
}

// listDomains 读取当前实例的后缀、权限和额外域名。
export async function listDomains(id: string, signal: AbortSignal) {
  return (await http.get<AppDomains>(`/api/apps/${id}/domains`, { signal })).data
}

// bindDomain 添加固定域名或动态前缀。
export async function bindDomain(id: string, pattern: string) {
  return (await http.post<AppDomain>(`/api/apps/${id}/domains`, { pattern })).data
}

// unbindDomain 删除确切的绑定，避免重名误删。
export async function unbindDomain(id: string, bindingId: string) {
  await http.delete(`/api/apps/${id}/domains/${bindingId}`)
}
