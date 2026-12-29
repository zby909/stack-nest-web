import { test, expect, type Page } from '@playwright/test'
import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AppView } from '../src/types/app.ts'
import type { AppHistory } from '../src/types/appMaintenance.ts'

const singleHTML =
  '<!doctype html><meta charset="utf-8"><style>h1{color:rgb(20,100,40)}</style><h1>单 HTML 页面</h1><script>document.body.dataset.version="html"</script>' +
  '<!--' +
  ' '.repeat(3_396_472) +
  '-->'
const singleFile = { name: '我的页面.HTM', mimeType: 'text/html', buffer: Buffer.from(singleHTML) }
// 上传包含真实文件传输，独立使用较长等待；普通界面断言仍保留较短超时。
const uploadTimeout = 120_000

// checkHTML 确认固定入口的原始内容、内联样式和脚本均保留。
async function checkHTML(page: Page, address: string) {
  const response = await page.goto(address)
  expect(response?.status()).toBe(200)
  expect(await response!.text()).toBe(singleHTML)
  await expect(page.getByRole('heading')).toHaveText('单 HTML 页面')
  await expect(page.getByRole('heading')).toHaveCSS('color', 'rgb(20, 100, 40)')
  await expect(page.locator('body')).toHaveAttribute('data-version', 'html')
  const entry = await page.goto(new URL('/index.html', address).href)
  expect(entry?.status()).toBe(200)
  expect(await entry!.text()).toBe(singleHTML)
}

// testFile 只使用编排器生成的测试归档，不读取用户上传或真实项目配置。
function testFile(version: 1 | 2): string {
  const path = process.env[`STACKNEST_SMOKE_ZIP_${version}`]
  if (!path) throw new Error('缺少发布回归测试归档')
  return path
}

// checkSite 通过真实浏览器验证页面、独立 CSS 和脚本属于同一发布版本。
async function checkSite(page: Page, address: string, version: 1 | 2) {
  const base = new URL(process.env.STACKNEST_SMOKE_BASE_URL!)
  const url = new URL(address)
  expect(url.protocol).toBe('http:')
  expect(url.hostname).toMatch(/^stack-nest-[a-z0-9-]+\.localhost$/)
  expect(url.port).toBe(base.port)
  const response = await page.goto(address)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading')).toHaveText(`Release version ${version}`)
  await expect(page.getByRole('heading')).toHaveCSS(
    'color',
    version === 1 ? 'rgb(200, 10, 20)' : 'rgb(10, 20, 200)',
  )
  await expect(page.locator('body')).toHaveAttribute('data-version', String(version))
}

// publish 通过界面的二次确认发布草稿，并等待数据库返回正式版本。
async function publish(page: Page) {
  await page
    .getByRole('article', { name: '待发布版', exact: true })
    .getByRole('button', { name: '发布此版本' })
    .click()
  await page.getByRole('dialog').getByRole('button', { name: '确认发布' }).click()
  await expect(page.getByRole('article', { name: '待发布版', exact: true })).toHaveCount(0)
  await expect(page.getByRole('article', { name: '当前正式版', exact: true })).toBeVisible()
}

// issueArchiveToken 复用临时登录会话，签发响应只留在 Node 内存，避免明文进入 Playwright 轨迹。
async function issueArchiveToken(page: Page, origin: string, endpoint: string) {
  const session = (await page.context().cookies(origin)).find((c) => c.name === 'stacknest_session')
  if (!session) throw new Error('缺少隔离实例的登录会话')
  const response = await fetch(endpoint + '/deploy-tokens', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
    headers: {
      Origin: origin,
      Cookie: `${session.name}=${session.value}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: 'Release smoke',
      imageSource: 'archive',
      canConfigure: true,
      expiresInDays: 1,
    }),
  })
  expect(response.status).toBe(201)
  const { token, secret } = (await response.json()) as { token: { id: string }; secret: string }
  if (!token.id || !secret) throw new Error('应用凭据签发结果不完整')
  return { id: token.id, secret }
}

// checkCounter 通过匿名浏览器检查真实代理与持久化数据，重试只读请求，写入只执行一次。
async function checkCounter(
  site: Page,
  url: string,
  version: string,
  count: number,
  write = false,
) {
  await expect
    .poll(async () => {
      const response = await site.goto(`${url}api/counter?step=${version}-${count}`)
      return response?.ok() ? response.json() : response?.status()
    })
    .toEqual({ version, count })
  if (write) {
    const updated = await site.evaluate(async () => {
      const response = await fetch('/api/counter', { method: 'POST' })
      return response.ok ? response.json() : response.status
    })
    expect(updated).toEqual({ version, count: count + 1 })
  }
}

// removeSmokeApp 等待在途任务结束，再按该测试应用的实际代次删除并确认队列已完成。
async function removeSmokeApp(page: Page, origin: string, endpoint: string) {
  let generation = 0
  await expect
    .poll(
      async () => {
        const response = await page.request.get(endpoint)
        expect(response.status()).toBe(200)
        const { app } = (await response.json()) as AppView
        generation = app.generation
        return app.status
      },
      { timeout: 60_000 },
    )
    .toMatch(/^(empty|ready|error|stopped)$/)
  const deleted = await page.request.post(endpoint + '/actions', {
    headers: { Origin: origin },
    data: { action: 'delete', generation },
  })
  expect(deleted.status()).toBe(202)
  await expect
    .poll(async () => (await page.request.get(endpoint)).status(), { timeout: 30_000 })
    .toBe(404)
}

// checkDockerLifecycle 在同一次登录中用真实 CLI 上传，核对运行容器、失败代次和回退镜像。
async function checkDockerLifecycle(page: Page, site: Page, origin: string) {
  const dir = process.env.STACKNEST_SMOKE_APP_DIR ?? ''
  if (!dir || !/^http:\/\/localhost:\d+$/.test(origin)) throw new Error('缺少隔离 Docker 回归环境')
  const cliPath = join(dir, 'stacknest-deploy')
  const headers = { Origin: origin }
  const created = await page.request.post(origin + '/api/apps', {
    headers,
    data: {
      empty: true,
      name: 'Release HTTP',
      slug: 'release-http',
      port: 3000,
      startupTimeoutSeconds: 30,
      memoryMiB: 128,
      cpus: 0.5,
    },
  })
  expect(created.status()).toBe(202)
  const { app } = (await created.json()) as AppView
  const endpoint = `${origin}/api/apps/${app.id}`
  let tokenId = ''
  try {
    expect(app.status).toBe('empty')
    const publicURL = origin.replace('localhost', 'stack-nest--app-release-http.localhost') + '/'
    expect(app.url).toBe(publicURL)
    const token = await issueArchiveToken(page, origin, endpoint)
    tokenId = token.id

    // cli 只将临时 Token 注入子进程，失败时不打印原始回执、标准错误或进程环境。
    async function cli(args: string[], generation: number, exit = 0) {
      const stdout = await new Promise<string>((resolve, reject) => {
        execFile(
          cliPath,
          ['app', ...args],
          {
            env: { STACKNEST_URL: origin, STACKNEST_DEPLOY_TOKEN: token.secret },
            timeout: 100_000,
            encoding: 'utf8',
          },
          (error, output) => {
            const code = error ? error.code : 0
            if (code !== exit) reject(new Error(`app ${args[0]} 代次 ${generation} 退出码 ${code}`))
            else resolve(output)
          },
        )
      })
      const result = JSON.parse(stdout)
      expect(result.appId).toBe(app.id)
      expect(result.generation).toBe(generation)
      return result
    }

    // current 对照管理端当前配置和 Runner 实际运行的不可变镜像编号。
    async function current(generation: number, status: 'ready' | 'error') {
      const response = await page.request.get(endpoint)
      expect(response.status()).toBe(200)
      const view = (await response.json()) as AppView
      expect(view.app.generation).toBe(generation)
      expect(view.app.status).toBe(status)
      expect(view.app.port).toBe(8080)
      expect(view.app.healthPath).toBe('/api/counter')
      expect(view.app.dataPath).toBe('/app/cache')
      expect(view.app.extraDataPaths).toEqual(['/app/data'])
      expect(view.app.envKeys).toEqual(['DATA_DIR'])
      expect(view.app.imageId).toMatch(/^sha256:[a-f0-9]{64}$/)
      expect(view.runtime?.state).toBe('running')
      expect(view.runtime?.imageId).toBe(view.app.imageId)
      expect(view.runtime?.containerId).toBeTruthy()
      return view
    }

    // deploy 每次预检和上传都绑定同一代次，坏版本须通过静态检查并在实际启动时失败。
    async function deploy(version: 'v1' | 'v2' | 'bad', generation: number) {
      const file = join(dir, version + '.tar')
      const source = ['--file', file, '--expected-generation', String(generation)]
      // 首版补齐空应用，第二版沿用，失败版本不得留下新变量或检查路径。
      if (version !== 'v2') {
        const config = join(dir, version + '.json')
        const patch =
          version === 'v1'
            ? {
                port: 8080,
                healthPath: '/api/counter',
                dataPath: '/app/cache',
                extraDataPaths: ['/app/data'],
                envPatch: { DATA_DIR: '/app/data' },
              }
            : { healthPath: '/', envPatch: { DATA_DIR: null, FAILED_VERSION: 'true' } }
        await writeFile(config, JSON.stringify(patch), { flag: 'wx', mode: 0o600 })
        source.push('--config-file', config)
      }
      const check = await cli(['check', ...source], generation)
      expect(check.ok).toBe(true)
      expect(check.runtimeVerified).toBe(false)
      expect(check.blockers).toEqual([])
      expect(check.warnings).toEqual([])
      expect(check.image.ports).toEqual([8080])
      expect(check.image.volumes).toEqual(['/app/cache', '/app/data'])
      const failed = version === 'bad'
      const result = await cli(
        ['deploy', ...source, '--timeout', '90s'],
        generation + 1,
        failed ? 1 : 0,
      )
      const status = failed ? 'error' : 'ready'
      expect(result.status).toBe(status)
      return current(result.generation, status)
    }

    const first = await deploy('v1', app.generation)
    await checkCounter(site, app.url, 'v1', 0, true)
    const second = await deploy('v2', first.app.generation)
    expect(second.app.imageId).not.toBe(first.app.imageId)
    await checkCounter(site, app.url, 'v2', 1, true)

    const failed = await deploy('bad', second.app.generation)
    expect(failed.app.imageId).toBe(second.app.imageId)
    expect(failed.app.image).toBe(second.app.image)
    expect(failed.runtime?.containerId).toBe(second.runtime?.containerId)
    const logs = await page.request.get(
      `${endpoint}/deployment-logs?generation=${failed.app.generation}`,
    )
    expect(logs.status()).toBe(200)
    expect((await logs.json()).text.includes('intentional smoke startup failure')).toBe(true)
    await checkCounter(site, app.url, 'v2', 2)

    const history = await page.request.get(endpoint + '/deployments')
    expect(history.status()).toBe(200)
    const { rollback, deployments } = (await history.json()) as AppHistory
    expect(deployments.find((d) => d.generation === failed.app.generation)).toMatchObject({
      status: 'failed',
      source: 'automation',
      image: expect.stringMatching(/\/bad\.tar$/),
    })
    if (!rollback) throw new Error('故障版本恢复后缺少 v1 回退目标')
    expect(rollback).toEqual({
      generation: first.app.generation,
      image: first.app.image,
      imageId: first.app.imageId,
    })
    const queued = await page.request.post(endpoint + '/rollback', {
      headers,
      data: { expectedGeneration: failed.app.generation, targetGeneration: rollback.generation },
    })
    expect(queued.status()).toBe(202)
    const { app: target } = (await queued.json()) as AppView
    expect(target.id).toBe(app.id)
    expect(target.generation).toBe(failed.app.generation + 1)
    const waited = await cli(
      ['wait', '--generation', String(target.generation), '--timeout', '90s'],
      target.generation,
    )
    expect(waited.status).toBe('ready')
    const restored = await current(target.generation, 'ready')
    expect(restored.app.imageId).toBe(first.app.imageId)
    expect(restored.app.image).toBe(first.app.image)
    await checkCounter(site, app.url, 'v1', 2)
  } finally {
    try {
      if (tokenId) {
        const revoked = await page.request.delete(`${endpoint}/deploy-tokens/${tokenId}`, {
          headers,
        })
        expect(revoked.status()).toBe(204)
      }
    } finally {
      await removeSmokeApp(page, origin, endpoint)
    }
  }
  expect((await site.goto(app.url))?.status()).toBe(404)
  // 只有整条链路和清理均完成，才给本轮编排器留下无敏感内容的标记。
  await writeFile(join(dir, 'docker-lifecycle.ok'), 'ok\n', { flag: 'wx' })
}

// 覆盖真实 SMTP 登录、分片上传、独立预览、发布、更新、回退和匿名站点访问。
test('真实发布链路：登录、上传、预览、发布、更新和回退', async ({ page, browser, request }) => {
  let chunks = 0
  page.on('request', (request) => {
    if (request.method() === 'PATCH' && new URL(request.url()).pathname.startsWith('/api/uploads/'))
      chunks++
  })
  const mailbox = process.env.STACKNEST_SMOKE_MAILBOX_URL
  if (!mailbox || !/^http:\/\/127\.0\.0\.1:\d+$/.test(mailbox)) throw new Error('缺少隔离测试邮箱')
  await page.goto('/login')
  await page.getByPlaceholder('name@example.com').fill('admin@example.com')
  await page.getByRole('button', { name: '发送验证码', exact: true }).click()
  let code = ''
  await expect
    .poll(async () => {
      const response = await request.get(`${mailbox}/inbox`)
      expect(response.ok()).toBeTruthy()
      const messages = (await response.json()) as { to: string; code: string }[]
      code = messages.find((message) => message.to === 'admin@example.com')?.code ?? ''
      return code.length
    })
    .toBe(8)
  await page.getByPlaceholder('请输入邮件中的验证码').fill(code)
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page).toHaveURL(/\/projects$/)

  await page.getByRole('button', { name: '创建空项目', exact: true }).click()
  const emptyForm = page.getByRole('dialog', { name: '创建空静态项目' })
  await emptyForm.getByLabel('项目名称').fill('AI starter')
  await emptyForm.getByRole('button', { name: '创建项目', exact: true }).click()
  await expect(page).toHaveURL(/\/projects\/ai-starter\/settings$/)
  await expect(page.getByRole('button', { name: '创建部署 Token' })).toBeEnabled()
  await page.getByRole('link', { name: '← 所有项目' }).click()

  await page.getByRole('button', { name: '＋ 部署静态项目' }).click()
  let dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: '项目名称', exact: true }).fill('Release smoke')
  await dialog.getByRole('textbox', { name: 'Slug（可选）', exact: true }).fill('release-smoke')
  await dialog.locator('input[type=file]').setInputFiles(testFile(1))
  await dialog.getByRole('button', { name: '创建待发布版', exact: true }).click()
  await expect(dialog).not.toBeVisible({ timeout: uploadTimeout })
  await expect(page).toHaveURL(/\/projects\/release-smoke\/versions$/)
  expect(chunks).toBeGreaterThanOrEqual(2)

  const visitor = await browser.newContext({ serviceWorkers: 'block' })
  const site = await visitor.newPage()
  try {
    const draft = page.getByRole('article', { name: '待发布版', exact: true })
    const preview1 = await draft.getByRole('link', { name: '独立预览 ↗' }).getAttribute('href')
    expect(preview1).toBeTruthy()
    await checkSite(site, preview1!, 1)
    const formal = new URL(process.env.STACKNEST_SMOKE_BASE_URL!)
    formal.hostname = 'stack-nest-release-smoke.localhost'
    // 首次发布前，正式入口处于暂停状态；只能通过独立预览查看草稿。
    expect((await site.goto(formal.href))?.status()).toBe(503)
    await expect(site.locator('body')).toContainText('站点已暂停访问')

    await publish(page)
    await expect(page.getByRole('link', { name: '打开正式站点 ↗' })).toHaveAttribute(
      'href',
      formal.href,
    )
    await checkSite(site, formal.href, 1)
    await page.reload()
    await expect(page.getByRole('article', { name: '当前正式版', exact: true })).toContainText(
      'version-1.zip',
    )

    await page.getByRole('button', { name: '上传新版本', exact: true }).click()
    dialog = page.getByRole('dialog')
    await dialog.locator('input[type=file]').setInputFiles(testFile(2))
    await dialog.getByRole('button', { name: '上传待发布版', exact: true }).click()
    await expect(dialog).not.toBeVisible({ timeout: uploadTimeout })
    let preview2 = await page
      .getByRole('article', { name: '待发布版', exact: true })
      .getByRole('link', { name: '独立预览 ↗' })
      .getAttribute('href')
    expect(preview2).not.toBe(preview1)
    await checkSite(site, preview2!, 2)
    await checkSite(site, formal.href, 1)

    // 更新指定草稿走真实上传接口，新预览可用后旧地址失效，正式版保持原样。
    const retiredPreview = preview2!
    await page
      .getByRole('article', { name: '待发布版', exact: true })
      .getByRole('button', { name: '更新待发布版', exact: true })
      .click()
    dialog = page.getByRole('dialog')
    await dialog.locator('input[type=file]').setInputFiles(testFile(2))
    await dialog.getByRole('button', { name: '更新待发布版', exact: true }).click()
    await expect(dialog).not.toBeVisible({ timeout: uploadTimeout })
    preview2 = await page
      .getByRole('article', { name: '待发布版', exact: true })
      .getByRole('link', { name: '独立预览 ↗' })
      .getAttribute('href')
    expect(preview2).not.toBe(retiredPreview)
    expect((await site.goto(retiredPreview))?.status()).toBe(404)
    await checkSite(site, preview2!, 2)
    await checkSite(site, formal.href, 1)
    await publish(page)
    await checkSite(site, formal.href, 2)
    await checkSite(site, preview1!, 1)

    await page.getByRole('button', { name: '回退到此版本', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: '确认回退', exact: true }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('article', { name: '当前正式版', exact: true })).toContainText(
      'version-1.zip',
    )
    await checkSite(site, formal.href, 1)
    await checkSite(site, preview2!, 2)

    // 已有 ZIP 项目可更新为单 HTML，发布前仍保留旧正式版，发布后也能回退。
    await page.getByRole('button', { name: '上传新版本', exact: true }).click()
    dialog = page.getByRole('dialog')
    await dialog.locator('input[type=file]').setInputFiles(singleFile)
    await dialog.getByRole('button', { name: '上传待发布版', exact: true }).click()
    await expect(dialog).not.toBeVisible({ timeout: uploadTimeout })
    const htmlPreview = await page
      .getByRole('article', { name: '待发布版', exact: true })
      .getByRole('link', { name: '独立预览 ↗' })
      .getAttribute('href')
    await checkHTML(site, htmlPreview!)
    await checkSite(site, formal.href, 1)
    await publish(page)
    await expect(page.getByRole('article', { name: '当前正式版', exact: true })).toContainText(
      singleFile.name,
    )
    await checkHTML(site, formal.href)
    await page.getByRole('button', { name: '回退到此版本', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: '确认回退', exact: true }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await checkSite(site, formal.href, 1)

    // 新建单文件项目同样保留原名，公开站点从根路径及 index.html 访问。
    await page.goto('/projects')
    await page.getByRole('button', { name: '＋ 部署静态项目' }).click()
    dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox', { name: '项目名称', exact: true }).fill('Single HTML')
    await dialog.getByRole('textbox', { name: 'Slug（可选）', exact: true }).fill('single-html')
    await dialog.locator('input[type=file]').setInputFiles(singleFile)
    await dialog.getByRole('button', { name: '创建待发布版', exact: true }).click()
    await expect(dialog).not.toBeVisible({ timeout: uploadTimeout })
    await expect(page).toHaveURL(/\/projects\/single-html\/versions$/)
    await publish(page)
    const singleURL = await page.getByRole('link', { name: '打开正式站点 ↗' }).getAttribute('href')
    await checkHTML(site, singleURL!)

    // 通过真实 Nginx 与 Runner 验证页面请求进入对应项目的计数。
    await expect
      .poll(
        async () => {
          const resp = await page.request.get(
            `${process.env.STACKNEST_SMOKE_BASE_URL}/api/projects/release-smoke/traffic`,
          )
          expect(resp.status()).toBe(200)
          const summary = await resp.json()
          return summary.days.reduce(
            (total: number, day: { pages: number }) => total + day.pages,
            0,
          )
        },
        { timeout: 20_000 },
      )
      .toBeGreaterThan(0)

    // 在隔离实例真实绑定两类域名，空应用命中后应为 503，未知或解除的域名应为 404。
    const origin = process.env.STACKNEST_SMOKE_BASE_URL!
    const headers = { Origin: origin }
    const empty = await page.request.post(origin + '/api/apps', {
      headers,
      data: { empty: true, name: 'Tenant', slug: 'tenant', port: 3000, memoryMiB: 128, cpus: 0.5 },
    })
    expect(empty.status()).toBe(202)
    const domains = origin + '/api/apps/' + (await empty.json()).app.id + '/domains'
    const tenant = origin.replace('localhost', 'tenant-bob.localhost') + '/api/health'
    expect((await site.goto(tenant))?.status()).toBe(404)
    const fixed = await page.request.post(domains, { headers, data: { pattern: 'tenant' } })
    expect(fixed.status()).toBe(200)
    const wildcard = await page.request.post(domains, { headers, data: { pattern: 'tenant-*' } })
    expect(wildcard.status()).toBe(200)
    expect((await site.goto(tenant))?.status()).toBe(503)
    const removed = await page.request.delete(domains + '/' + (await wildcard.json()).id, {
      headers,
    })
    expect(removed.status()).toBe(200)
    expect((await site.goto(tenant))?.status()).toBe(404)
    expect((await site.goto(origin.replace('localhost', 'tenant.localhost')))?.status()).toBe(503)

    const anonymous = await visitor.request.get(
      `${process.env.STACKNEST_SMOKE_BASE_URL}/api/projects`,
    )
    expect(anonymous.status()).toBe(401)

    // 为实际导入、失败恢复和异步删除单独增加时间，保留原静态站测试的等待限制。
    test.setTimeout(480_000)
    await test.step('Docker save 预检、更新、失败恢复和手动回退', () =>
      checkDockerLifecycle(page, site, origin))
  } finally {
    await visitor.close()
  }
})
