import { test as base, expect as baseExpect } from '@playwright/test'
import { test, expect } from './fixtures.ts'
import { admin, date } from './data.ts'
import { activateControl, assertFits, waitForDialog } from './helpers.ts'
import type { AppView, PersonalAppLimits } from '../src/types/app.ts'

// 超管在用户管理页查看配额、拦截加载失败提交、处理冲突并覆盖或恢复默认。
test('超管在用户管理页查看、覆盖与恢复用户 Docker 配额', async ({ page, api, hasTouch }) => {
  api.role = 'superadmin'
  api.users.push(
    { id: 'member-1', email: 'member@example.com', role: 'user', createdAt: date },
    { id: 'manager-1', email: 'manager@example.com', role: 'admin', createdAt: date },
  )
  api.userAppLimits['member-1'] = { usedApps: 2, allocatedMemoryMiB: 512, revision: 0 }
  api.userAppLimits['manager-1'] = { usedApps: 1, allocatedMemoryMiB: 256, revision: 0 }

  await page.goto('/users')
  const memberRow = page.getByTitle('member@example.com', { exact: true }).locator('../..')
  const managerRow = page.getByTitle('manager@example.com', { exact: true }).locator('../..')

  await expect(memberRow.getByText('Docker 配额：默认（3 个 / 1024 MiB）')).toBeVisible()
  await expect(memberRow.getByText('已用 2 个 / 512 MiB')).toBeVisible()
  await expect(
    managerRow.getByText('Docker 配额：仅受全平台上限限制 · 已用 1 个 / 256 MiB'),
  ).toBeVisible()
  await expect(managerRow.getByRole('button', { name: '应用配额', exact: true })).toHaveCount(0)

  // 打开弹窗时最新数据加载失败，不把列表旧值当成可提交状态，并允许重试加载。
  api.userAppLimitsLoadError = true
  await activateControl(memberRow.getByRole('button', { name: '应用配额', exact: true }), hasTouch)
  const dialog = page.getByRole('dialog', { name: '用户 Docker 应用配额' })
  await waitForDialog(dialog)
  const save = dialog.getByRole('button', { name: '保存配额', exact: true })
  const reload = dialog.getByRole('button', { name: '重新加载', exact: true })
  await expect(dialog.getByText(/用户应用配额暂时不可用/)).toBeVisible()
  await expect(save).toBeDisabled()
  await expect(dialog.getByRole('button', { name: '恢复默认', exact: true })).toHaveCount(0)
  await expect(dialog.getByLabel('应用数量上限', { exact: true })).toHaveCount(0)

  api.userAppLimitsLoadError = false
  await activateControl(reload, hasTouch)
  await expect(
    dialog.getByText('当前：默认（3 个 / 1024 MiB） · 已用 2 个 / 512 MiB'),
  ).toBeVisible()
  await expect(dialog.getByRole('button', { name: '恢复默认', exact: true })).toHaveCount(0)
  await expect(save).toBeEnabled()

  // 低于当前已用应用数时前端校验拦截，不发起写入。
  const maxApps = dialog.getByLabel('应用数量上限', { exact: true })
  const memory = dialog.getByLabel('内存总预算（MiB）', { exact: true })
  await expect(maxApps).toBeEnabled()
  await maxApps.fill('1')
  await activateControl(save, hasTouch)
  await expect(dialog.getByText(/须在 2–100 之间（不低于当前已用数）/)).toBeVisible()
  expect(api.requests.filter((r) => r.method === 'PUT' && r.path.endsWith('/app-limits'))).toEqual(
    [],
  )

  // 版本冲突时保留已输入值，点击重新加载后再保存使用新版本号。
  await maxApps.fill('5')
  await memory.fill('2048')
  api.userAppLimits['member-1'].revision = 1
  await activateControl(save, hasTouch)
  await expect(dialog.getByText(/资源配置已被更新/)).toBeVisible()
  await expect(maxApps).toHaveValue('5')
  await expect(reload).toBeEnabled()
  await activateControl(reload, hasTouch)
  await expect(maxApps).toHaveValue('3')
  await expect(save).toBeEnabled()
  await maxApps.fill('5')
  await memory.fill('2048')
  await activateControl(save, hasTouch)
  await expect(dialog).toBeHidden()
  await expect(
    page.getByText('已更新 member@example.com 的 Docker 应用配额为 5 个 / 2048 MiB。'),
  ).toBeVisible()
  await expect(memberRow.getByText('Docker 配额：自定义（5 个 / 2048 MiB）')).toBeVisible()
  expect(
    api.requests.findLast((r) => r.method === 'PUT' && r.path.endsWith('/app-limits'))?.body,
  ).toEqual({ maxApps: 5, totalMemoryMiB: 2048, expectedRevision: 1 })

  // 核对明暗主题和移动端下无横向溢出。
  await assertFits(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await assertFits(page)

  // 恢复默认配额。
  await activateControl(memberRow.getByRole('button', { name: '应用配额', exact: true }), hasTouch)
  await waitForDialog(dialog)
  const reset = dialog.getByRole('button', { name: '恢复默认', exact: true })
  await expect(reset).toBeEnabled()
  await activateControl(reset, hasTouch)
  await expect(dialog).toBeHidden()
  await expect(
    page.getByText('已恢复 member@example.com 的 Docker 应用配额为默认（3 个 / 1024 MiB）。'),
  ).toBeVisible()
  await expect(memberRow.getByText('Docker 配额：默认（3 个 / 1024 MiB）')).toBeVisible()
  expect(
    api.requests.findLast((r) => r.method === 'PUT' && r.path.endsWith('/app-limits'))?.body,
  ).toEqual({ useDefault: true, expectedRevision: 2 })
})

// 普通管理员在用户页不请求超管配额接口，也不展示其他人的 Docker 配额信息。
test('普通管理员在用户页隐藏且不请求用户应用配额', async ({ page, api }) => {
  api.role = 'admin'
  api.users.push({ id: 'member-1', email: 'member@example.com', role: 'user', createdAt: date })
  await page.goto('/users')
  await expect(page.getByTitle('member@example.com', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '应用配额', exact: true })).toHaveCount(0)
  await expect(page.getByText(/Docker 配额/)).toHaveCount(0)
  expect(api.requests.some((request) => request.path.includes('/app-limits'))).toBe(false)
})

// 普通用户在 Docker 应用页看清个人配额、已用量和全平台共享上限，超额时明确提示并放行原内存更新。
base('普通用户在 Docker 应用页查看个人配额、超额提示与错误反馈', async ({ page, hasTouch }) => {
  let role: 'user' | 'admin' = 'user'
  let userLimits: PersonalAppLimits | undefined = {
    maxApps: 4,
    totalMemoryMiB: 1536,
    usedApps: 1,
    reservedMemoryMiB: 256,
    customized: true,
  }
  const sample: AppView = {
    app: {
      id: '0c2d84bb-15a1-492b-938a-83282600c112',
      ownerId: 'member-1',
      ownerEmail: 'member@example.com',
      name: 'User API',
      slug: 'user-api',
      image: 'example/user-api:v1',
      port: 3000,
      memoryMiB: 256,
      cpus: 0.5,
      dataPath: '',
      envKeys: [],
      hasRegistry: false,
      generation: 1,
      status: 'ready',
      createdAt: date,
      updatedAt: date,
      url: 'http://stack-nest--app-user-api.localhost:4175/',
    },
    runtime: {
      state: 'running',
      oomKilled: false,
      exitCode: 0,
      containerId: 'bbbbbbbbbbbb',
      imageId: 'img-user',
      health: 'healthy',
      healthCheck: 'tcp',
    },
  }
  let rejectCreateMessage = ''
  const writes: { method: string; body: Record<string, unknown> }[] = []

  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const method = request.method()
    const reply = (json: unknown, status = 200) => route.fulfill({ status, json })
    if (path === '/api/auth/session')
      return reply({
        ...admin,
        id: role === 'user' ? 'member-1' : admin.id,
        email: role === 'user' ? 'member@example.com' : admin.email,
        role,
      })
    if (path === '/api/apps' && method === 'GET') {
      return reply({
        apps: [sample],
        available: true,
        limits: { maxApps: 6, totalMemoryMiB: 2048, maxMemoryMiB: 1024 },
        ...(role === 'user' && userLimits ? { userLimits } : {}),
      })
    }
    if (path === '/api/apps' && method === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>
      writes.push({ method, body })
      if (rejectCreateMessage) return reply({ error: rejectCreateMessage }, 409)
      return reply(sample, 202)
    }
    if (path === `/api/apps/${sample.app.id}` && method === 'PUT') {
      const body = request.postDataJSON() as Record<string, unknown>
      writes.push({ method, body })
      sample.app.generation += 1
      sample.app.image = String(body.image)
      return reply(sample, 202)
    }
    throw new Error(`Unexpected API in user-app-limits test: ${method} ${path}`)
  })

  await page.goto('/apps')
  const quotaCard = page.getByRole('region', { name: '我的 Docker 配额' })
  await baseExpect(quotaCard).toBeVisible()
  await baseExpect(quotaCard.getByText('自定义配额', { exact: true })).toBeVisible()
  await baseExpect(quotaCard.getByText('1 / 4 个', { exact: true })).toBeVisible()
  await baseExpect(quotaCard.getByText('256 / 1536 MiB', { exact: true })).toBeVisible()
  await baseExpect(quotaCard.getByText('最多 6 个 · 2048 MiB', { exact: true })).toBeVisible()
  await assertFits(page)

  // 深色模式布局检查。
  await page.emulateMedia({ colorScheme: 'dark' })
  await baseExpect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await assertFits(page)

  // 部署表单展示个人配额提示，服务端配额拒绝清晰提示错误。
  rejectCreateMessage = '实例应用数量或内存总预算不足，请联系超级管理员调整实例资源配置'
  await activateControl(page.getByRole('button', { name: '＋ 部署应用' }), hasTouch)
  let dialog = page.getByRole('dialog')
  await waitForDialog(dialog)
  await baseExpect(
    dialog.getByText('我的配额：应用 1/4 个，内存 256/1536 MiB；全平台共享上限 6 个 / 2048 MiB。'),
  ).toBeVisible()
  await dialog.getByLabel('应用名称', { exact: true }).fill('Blocked App')
  await dialog.getByLabel('应用标识', { exact: true }).fill('blocked-app')
  await dialog.getByLabel('镜像地址', { exact: true }).fill('example/app:v1')
  await activateControl(dialog.getByRole('button', { name: '开始部署', exact: true }), hasTouch)
  await baseExpect(dialog.getByRole('alert')).toContainText('实例应用数量或内存总预算不足')
  await activateControl(dialog.getByRole('button', { name: /^取\s*消$/ }), hasTouch)
  await baseExpect(dialog).toBeHidden()

  // 超额状态下展示清晰预警，维持原内存更新仍可提交成功。
  userLimits = {
    maxApps: 3,
    totalMemoryMiB: 1024,
    usedApps: 4,
    reservedMemoryMiB: 1280,
    customized: false,
  }
  await page.reload()
  await baseExpect(quotaCard.getByText('默认配额', { exact: true })).toBeVisible()
  await baseExpect(quotaCard.getByText('已超额', { exact: true })).toBeVisible()
  await baseExpect(
    quotaCard.getByText(/已超出你的配额：已有应用不受影响，可维持原内存更新/),
  ).toBeVisible()
  await assertFits(page)

  await activateControl(page.getByRole('button', { name: /^更\s*新$/ }), hasTouch)
  dialog = page.getByRole('dialog')
  await waitForDialog(dialog)
  await baseExpect(
    dialog.getByText('当前已超额，维持 256 MiB 或调低内存可正常更新。'),
  ).toBeVisible()
  await dialog.getByLabel('镜像地址', { exact: true }).fill('example/user-api:v2')
  await activateControl(dialog.getByRole('button', { name: '提交更新', exact: true }), hasTouch)
  await baseExpect(dialog).toBeHidden()
  baseExpect(writes.at(-1)).toMatchObject({
    method: 'PUT',
    body: { image: 'example/user-api:v2', memoryMiB: 256 },
  })

  // 管理员身份不显示个人配额卡片，仅展示全平台上限。
  role = 'admin'
  userLimits = undefined
  await page.reload()
  await baseExpect(page.getByRole('region', { name: '我的 Docker 配额' })).toHaveCount(0)
  await baseExpect(
    page.getByText('应用上限 6 个 · 内存总预算 2048 MiB', { exact: true }),
  ).toBeVisible()
})
