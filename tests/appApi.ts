import type { Page } from '@playwright/test'
import { admin } from './data.ts'
import type { AppView, AppInput, AppLimitsView } from '../src/types/app.ts'

export const initial: AppView = {
  app: {
    id: '0c2d84bb-15a1-492b-938a-83282600c112',
    ownerId: admin.id,
    ownerEmail: admin.email,
    name: 'Small HTTP',
    slug: 'small-http',
    image: 'example/http:v1',
    port: 3000,
    memoryMiB: 128,
    cpus: 0.5,
    dataPath: '/app/data',
    healthPath: '/health',
    envKeys: ['SECRET'],
    hasRegistry: true,
    generation: 1,
    status: 'ready',
    createdAt: '2026-10-09T01:00:00Z',
    updatedAt: '2026-10-09T01:00:00Z',
    url: 'http://stack-nest--app-small-http.localhost:4175/',
  },
  runtime: {
    state: 'running',
    oomKilled: false,
    exitCode: 0,
    containerId: 'aaaaaaaaaaaa',
    imageId: 'image-test',
    health: 'healthy',
    healthCheck: 'http',
    usage: {
      cpuPercent: 12.5,
      memoryBytes: 32 * 1024 * 1024,
      memoryLimitBytes: 128 * 1024 * 1024,
      pids: 7,
      sampledAt: '2026-10-10T13:00:00Z',
    },
  },
}

// installAPI 在独立上下文模拟应用接口；未知 API 立即失败，测试不连接任何服务器。
export async function installAPI(
  page: Page,
  options: { empty?: boolean; user?: boolean; superadmin?: boolean } = {},
) {
  const state = {
    apps: options.empty ? ([] as AppView[]) : [structuredClone(initial)],
    writes: [] as { path: string; body: Record<string, unknown> }[],
    failed: false,
    logText: '<script>window.logExecuted = true</script>\n[已隐藏]',
    deploymentLogText:
      '容器状态：restarting\n重启次数：7\n启动日志：\nBOOTSTRAP_ADMIN_PASSWORD 必须是 12—128 位密码\n[已隐藏]',
    logReads: 0,
    detailReads: 0,
    maxMemoryMiB: 1024,
    limits: {
      maxApps: 3,
      totalMemoryMiB: 768,
      revision: 1,
      usedApps: options.empty ? 0 : 1,
      allocatedMemoryMiB: options.empty ? 0 : 128,
      maxTotalMemoryMiB: 3072,
    } as AppLimitsView,
  }
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const method = request.method()
    // reply 统一模拟 JSON 响应。
    const reply = (body: unknown, status = 200) => route.fulfill({ status, json: body })
    if (method === 'GET' && path === `/api/apps/${initial.app.id}/traffic`)
      return reply({
        available: true,
        since: '2026-11-16T00:00:00Z',
        updatedAt: '2026-11-16T12:00:00Z',
        days: [{ date: '2026-11-16', requests: 34, pages: 8, clientErrors: 2, serverErrors: 1 }],
      })
    if (method === 'GET' && path === `/api/apps/${initial.app.id}/data-export`)
      return reply({
        state: 'ready',
        createdAt: '2026-11-16T03:00:00Z',
        snapshot: 'app-export-example1',
        bytes: 560,
      })
    if (path === '/api/auth/session')
      return reply(
        options.superadmin
          ? { ...admin, role: 'superadmin' }
          : options.user
            ? { ...admin, role: 'user' }
            : admin,
      )
    if (path === '/api/apps' && method === 'GET') {
      if (state.failed) return reply({ error: '暂时无法获取应用' }, 503)
      return reply({
        apps: state.apps,
        available: true,
        limits: {
          maxApps: state.limits.maxApps,
          totalMemoryMiB: state.limits.totalMemoryMiB,
          maxMemoryMiB: state.maxMemoryMiB,
        },
      })
    }
    if (path === '/api/apps/limits') {
      if (!options.superadmin) return reply({ error: '仅超级管理员可配置应用资源' }, 403)
      if (method === 'GET') return reply(state.limits)
      if (method === 'PUT') {
        const body = request.postDataJSON() as Record<string, unknown>
        state.writes.push({ path, body })
        if (body.expectedRevision !== state.limits.revision)
          return reply({ error: '资源配置已被更新，请刷新后重试' }, 409)
        Object.assign(state.limits, body, { revision: state.limits.revision + 1 })
        return reply(state.limits)
      }
    }
    if (path.endsWith('/logs')) {
      state.logReads++
      return reply({ text: state.logText })
    }
    if (path.endsWith('/deployment-logs')) {
      const generation = Number(new URL(request.url()).searchParams.get('generation'))
      if (generation !== state.apps[0]?.app.generation)
        return reply({ error: '部署任务已更新，请刷新后重试' }, 409)
      return reply({ text: state.deploymentLogText })
    }
    if (method === 'GET' && path.startsWith('/api/apps/')) {
      const item = state.apps.find((view) => path === `/api/apps/${view.app.id}`)
      if (item) state.detailReads++
      return item
        ? reply({
            ...item,
            available: true,
            limits: {
              maxApps: state.limits.maxApps,
              totalMemoryMiB: state.limits.totalMemoryMiB,
              maxMemoryMiB: state.maxMemoryMiB,
            },
          })
        : reply({ error: '应用不存在或无权查看' }, 404)
    }
    if (method === 'POST' || method === 'PUT') {
      const body = request.postDataJSON() as Record<string, unknown>
      state.writes.push({ path, body })
      if (path.endsWith('/actions')) {
        const next = structuredClone(state.apps[0])
        if (body.action === 'cancel') {
          if (
            body.generation !== next.app.generation ||
            !(next.progress?.canCancel || next.app.status === 'pending')
          )
            return reply({ error: '部署已进入容器切换阶段，无法取消，请等待完成' }, 409)
          next.app.status = 'error'
          next.app.action = ''
          next.app.canceled = true
          next.app.error = '已取消本次部署'
          next.progress = {
            generation: next.app.generation,
            stage: 'cancelled',
            canCancel: false,
            updatedAt: next.app.updatedAt,
          }
          state.apps = [next]
          return reply(next, 202)
        }
        next.app.generation += 1
        next.app.status = 'pending'
        next.app.action = body.action as string
        state.apps = [next]
        return reply(next, 202)
      }
      const input = body as unknown as AppInput
      const next = structuredClone(initial)
      Object.assign(next.app, {
        name: input.name,
        slug: input.slug,
        image: input.image,
        port: input.port,
        memoryMiB: input.memoryMiB,
        cpus: input.cpus,
        dataPath: input.dataPath,
        healthPath: input.healthPath,
        startupTimeoutSeconds: input.startupTimeoutSeconds,
      })
      if (input.replaceEnv) next.app.envKeys = Object.keys(input.env)
      next.app.hasRegistry =
        !!input.registry || (!!state.apps[0]?.app.hasRegistry && !input.clearRegistry)
      if (method === 'PUT') next.app.generation += 1
      state.apps = [next]
      return reply(next, 202)
    }
    throw new Error(`Unexpected application API: ${method} ${path}`)
  })
  return state
}
