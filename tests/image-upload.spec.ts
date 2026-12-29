import { test, expect } from '@playwright/test'
import { createHash } from 'node:crypto'
import { admin } from './data.ts'
import { activateControl, waitForDialog } from './helpers.ts'
import { startUploadReceiver } from './upload-server.ts'
import type { UploadRoute } from './upload-mock.ts'
import type { AppInput } from '../src/types/app.ts'

// 模拟镜像分片中断、按原编号继续以及更新配置复用本地镜像。
test('上传镜像包支持暂停续传，更新配置无需重传', async ({ page, hasTouch, baseURL }) => {
  const bytes = Buffer.alloc(4 * 1024 * 1024 + 391, 37)
  bytes.fill(62, 4194304)
  const file = { name: '本地构建.tar', mimeType: 'application/x-tar', buffer: bytes }
  const ref = 'upload://d88cb30a-5578-43cc-b9db-7f690f0258c0/' + file.name
  const writes: AppInput[] = []
  let id = '',
    offset = 0,
    hold = true
  const offsets: number[] = []
  let resume: () => void = () => {}
  const wait = new Promise<void>((resolve) => {
    resume = resolve
  })
  // 普通请求由 Playwright 拦截，分片由本机 HTTP 服务接收并逐字节检查。
  const mock = async (route: UploadRoute) => {
    const request = route.request(),
      path = new URL(request.url()).pathname
    const method = request.method()
    // reply 返回浏览器能观察到的服务端已确认偏移。
    const reply = (json: unknown, status = 200) => route.fulfill({ status, json })
    const progress = () => ({
      id,
      offset,
      completed: false,
      size: bytes.length,
      chunkSize: 4194304,
      minChunkSize: 65536,
      expiresAt: '2030-01-01T00:00:00Z',
    })
    if (path === '/api/auth/session') return reply({ ...admin, role: 'user' })
    if (path === '/api/app-image-uploads') {
      const input = request.postDataJSON() as { id: string }
      id ||= input.id
      expect(input).toEqual({
        ...(writes.length ? { appId: 'test-app' } : {}),
        id,
        slug: 'example',
        fileName: file.name,
        size: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      })
      return reply(progress(), 201)
    }
    if (path === '/api/app-image-uploads/' + id && method === 'PATCH') {
      expect(request.headers()['upload-offset']).toBe(String(offset))
      offsets.push(offset)
      if (offset > 0 && hold) {
        hold = false
        await wait
        return route.abort()
      }
      const chunk = request.postDataBuffer()!
      expect(chunk.length).toBe(Math.min(4194304, bytes.length - offset))
      expect(chunk.equals(bytes.subarray(offset, offset + chunk.length))).toBeTruthy()
      offset += chunk.length
      return reply(progress())
    }
    if (path === '/api/apps' || path === '/api/apps/test-app') {
      if (method !== 'GET') writes.push(request.postDataJSON() as AppInput)
      const view = {
        app: {
          ...writes.at(-1),
          id: 'test-app',
          image: ref,
          imageId: 'sha256:' + 'a'.repeat(64),
          envKeys: [],
          ownerId: admin.id,
          status: 'ready',
          generation: writes.length,
          url: 'https://example.test',
          updatedAt: '2026-11-01T00:00:00Z',
        },
      }
      if (method !== 'GET') return reply(view, 202)
      return reply({
        apps: writes.length ? [view] : [],
        available: true,
        limits: { maxApps: 3, totalMemoryMiB: 1024, maxMemoryMiB: 1024 },
      })
    }
    return reply({}, 404)
  }
  const errors: string[] = []
  const receiver = await startUploadReceiver(baseURL!, errors, mock)
  try {
    await page.route('**/api/**', (route) => {
      const { pathname } = new URL(route.request().url())
      if (route.request().method() === 'PATCH' && pathname.startsWith('/api/app-image-uploads/'))
        return route.continue({ url: receiver.url + pathname })
      return mock(route)
    })
    await page.goto('/apps')
    await activateControl(page.getByRole('button', { name: '＋ 部署应用' }), hasTouch)
    const dialog = page.getByRole('dialog')
    await waitForDialog(dialog)
    await dialog.getByLabel('应用名称', { exact: true }).fill('Example')
    await dialog.getByLabel('应用标识', { exact: true }).fill('example')
    await activateControl(dialog.getByText('上传镜像包', { exact: true }), hasTouch)
    await expect(dialog.getByText('私有仓库（可选）')).toHaveCount(0)
    await dialog.locator('input[type=file]').setInputFiles(file)
    await activateControl(dialog.getByRole('button', { name: '开始部署' }), hasTouch)
    await expect.poll(() => offsets.length).toBe(2)
    await activateControl(dialog.getByRole('button', { name: '暂停上传' }), hasTouch)
    await expect(dialog.getByText('已暂停', { exact: false })).toBeVisible()
    resume()
    expect(writes).toHaveLength(0)
    await activateControl(dialog.getByRole('button', { name: '继续上传' }), hasTouch)
    await expect(dialog).toBeHidden()
    expect(offsets).toEqual([0, 4194304, 4194304])
    expect(offset).toBe(bytes.length)
    expect(writes[0]).toMatchObject({
      image: '',
      imageUploadId: id,
      slug: 'example',
      clearRegistry: true,
    })
    await expect(page.getByText('example · 镜像包 · 本地构建.tar', { exact: true })).toBeVisible()
    await activateControl(page.getByRole('button', { name: /^更\s*新$/ }), hasTouch)
    await waitForDialog(dialog)
    await expect(dialog.getByText(/不选新文件将沿用当前镜像/)).toBeVisible()
    await activateControl(dialog.getByRole('button', { name: '提交更新' }), hasTouch)
    await expect(dialog).toBeHidden()
    expect(writes[1]).toMatchObject({ image: ref, generation: 1 })
    expect(writes[1].imageUploadId).toBeUndefined()
    const first = id
    id = ''
    offset = 0
    await activateControl(page.getByRole('button', { name: /^更\s*新$/ }), hasTouch)
    await waitForDialog(dialog)
    await dialog.locator('input[type=file]').setInputFiles(file)
    await activateControl(dialog.getByRole('button', { name: '提交更新' }), hasTouch)
    await expect(dialog).toBeHidden()
    expect(id).not.toEqual(first)
    expect(writes[2]).toMatchObject({
      image: '',
      imageUploadId: id,
      generation: 2,
      slug: 'example',
    })
  } finally {
    resume()
    await receiver.close()
    expect(errors).toEqual([])
  }
})

// 创建阶段仅保存配置，不发起镜像上传；直接带到绑定空应用的 Token 和 AI 说明。
test('空 Docker 应用无需镜像即可交给 AI 部署', async ({ page, hasTouch }) => {
  const id = '3f79dbf6-649b-4445-b0c3-a20f468720ff'
  const limits = { maxApps: 3, totalMemoryMiB: 2048, maxMemoryMiB: 1024 }
  const writes: AppInput[] = []
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/auth/session') return route.fulfill({ json: { ...admin, role: 'user' } })
    if (path === '/api/apps' && request.method() === 'GET')
      return route.fulfill({ json: { limits, available: true, apps: [] } })
    if (path === '/api/apps/' + id + '/deploy-tokens')
      return route.fulfill({ json: { tokens: [] } })
    if (request.method() !== 'GET') writes.push(request.postDataJSON() as AppInput)
    return route.fulfill({
      json: {
        limits,
        available: true,
        app: { ...writes[0], image: '', id, status: 'empty', envKeys: [], generation: 1 },
      },
    })
  })
  await page.goto('/apps')
  await activateControl(page.getByRole('button', { name: '创建空应用' }), hasTouch)
  const dialog = page.getByRole('dialog')
  await waitForDialog(dialog)
  await expect(dialog.getByLabel('镜像地址')).toHaveCount(0)
  await dialog.getByLabel('应用名称', { exact: true }).fill('One')
  await dialog.getByLabel('应用标识', { exact: true }).fill('one')
  await activateControl(dialog.getByRole('button', { name: '创建并配置自动部署' }), hasTouch)
  await expect(page).toHaveURL(new RegExp('/apps/' + id + '/automation$'))
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatchObject({ image: '', empty: true, port: 3000 })
  await expect(page.getByRole('button', { name: '创建部署 Token' })).toBeEnabled()
  await expect(page.getByText(/stacknest-deploy app deploy --image/)).toBeVisible()
  await activateControl(page.getByRole('button', { name: '交给 AI 部署' }), hasTouch)
  await waitForDialog(dialog)
  const instructions = dialog.getByLabel('AI 部署说明')
  await expect(instructions).toHaveValue(/docker save.*app deploy --file/)
  await activateControl(dialog.getByText('仓库镜像', { exact: true }), hasTouch)
  await expect(instructions).toHaveValue(/app deploy --image.*公开仓库镜像/)
  await expect(instructions).not.toHaveValue(/--file/)
  await expect(instructions).toHaveValue(new RegExp(id))
  expect(writes).toHaveLength(1)
})

// 首次失败没有可启动的镜像，空应用无须等待运行器上线才能删除。
test('首次导入失败可重新上传，空应用可在运行器离线时删除', async ({ page, hasTouch }) => {
  const sample = {
    name: 'Sample',
    slug: 'sample',
    id: 'test-app',
    image: 'upload://ea9a51a6-4abc-4fb6-800f-77972bc02926/example.tar',
    port: 3000,
    memoryMiB: 128,
    cpus: 0.5,
    generation: 2,
    envKeys: [],
    status: 'error',
    error: '镜像包格式无效',
  }
  const limits = { maxApps: 3, totalMemoryMiB: 2048, maxMemoryMiB: 1024 }
  let restored = false
  let offline = false
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/session') return route.fulfill({ json: admin })
    if (path !== '/api/apps') return route.fulfill({ status: 404 })
    const app = offline
      ? { ...sample, status: 'empty', image: '', error: '' }
      : restored
        ? { ...sample, image: '' }
        : sample
    return route.fulfill({ json: { apps: [{ app }], limits, available: !offline } })
  })
  await page.goto('/apps')
  await expect(page.getByRole('button', { name: '重新上传' })).toBeVisible()
  await activateControl(page.getByRole('button', { name: '更多操作：Sample' }), hasTouch)
  await expect(page.getByRole('menuitem', { name: '删除应用' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: /启动|重启/ })).toHaveCount(0)
  // 配置补丁首次部署失败后恢复空镜像，保留失败详情和部署记录。
  restored = true
  await page.reload()
  await expect(page.getByText('sample · 尚未部署镜像', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '失败详情' })).toBeVisible()
  await activateControl(page.getByRole('button', { name: '更多操作：Sample' }), hasTouch)
  await expect(page.getByRole('menuitem', { name: '部署记录' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: /启动|重启/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await activateControl(page.getByRole('button', { name: '部署镜像', exact: true }), hasTouch)
  await expect(page.getByRole('dialog', { name: '部署 Docker 应用' })).toBeVisible()
  await expect(page.getByRole('button', { name: '开始部署' })).toBeVisible()
  offline = true
  await page.reload()
  const remove = page.getByRole('button', { name: '删除应用' })
  await expect(remove).toBeEnabled()
  await activateControl(remove, hasTouch)
  await expect(page.getByRole('dialog')).toContainText('Token')
  await expect(page.getByRole('dialog')).not.toContainText('持久化数据')
})
