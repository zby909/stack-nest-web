import { test, expect, type Locator, type Page } from '@playwright/test'
import { admin } from './data.ts'
import { initial, installAPI } from './appApi.ts'
import { activateControl, waitForDialog, waitForMenu } from './helpers.ts'

// appMenu 从卡片打开真实操作菜单，并定位对应项。
async function appMenu(page: Page, article: Locator, name: string, hasTouch: boolean) {
  await activateControl(article.getByRole('button', { name: /^更多操作：/ }), hasTouch)
  const item = page.getByRole('menuitem', { name, exact: true })
  await expect(item).toBeVisible()
  await waitForMenu(page)
  return item
}

// 候选容器已清理时仍能读取独立失败详情，旧版本继续运行时两种日志入口分别保留。
test('失败详情不依赖候选容器存活', async ({ page, hasTouch }) => {
  const state = await installAPI(page)
  state.apps[0].app.status = 'error'
  state.apps[0].app.error = '容器反复重启（7 次），未通过就绪检查，请查看失败详情'
  state.apps[0].runtime = undefined
  await page.goto('/apps')
  const article = page.getByRole('article', { name: 'Small HTTP' })
  await expect(await appMenu(page, article, '运行日志', hasTouch)).toBeDisabled()
  await page.getByRole('menu').press('Escape')
  await activateControl(article.getByRole('button', { name: '失败详情', exact: true }), hasTouch)
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('失败详情内容')).toContainText(
    'BOOTSTRAP_ADMIN_PASSWORD 必须是 12—128 位密码',
  )
  await expect(dialog.getByLabel('失败详情内容')).toContainText('重启次数：7')
  await expect(dialog.getByRole('checkbox', { name: '自动刷新' })).not.toBeChecked()
  await page.screenshot({
    path: `test-results/deployment-failure-${test.info().project.name}.png`,
    fullPage: true,
    animations: 'disabled',
  })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  state.apps[0].runtime = structuredClone(initial.runtime)
  await page.getByRole('button', { name: /^刷\s*新$/ }).click()
  await expect(await appMenu(page, article, '运行日志', hasTouch)).toBeEnabled()
  await expect(article.getByRole('button', { name: '失败详情', exact: true })).toBeEnabled()
})

// 取消需要确认，携带当前代次，结束后保留旧版运行状态并允许编辑镜像地址。
test('取消镜像拉取后可以重新编辑应用', async ({ page }) => {
  const state = await installAPI(page, { user: true })
  state.apps[0].app.status = 'deploying'
  state.apps[0].app.action = 'deploy'
  state.apps[0].progress = {
    generation: 1,
    stage: 'pulling',
    canCancel: true,
    downloadedBytes: 10 * 1024 * 1024,
    totalBytes: 300 * 1024 * 1024,
    updatedAt: initial.app.updatedAt,
  }
  await page.goto('/apps')
  const article = page.getByRole('article', { name: 'Small HTTP' })
  await expect(article.getByText('拉取镜像', { exact: true })).toBeVisible()
  await expect(article.getByRole('button', { name: /^更\s*新$/ })).toBeDisabled()
  await article.getByRole('button', { name: '取消部署', exact: true }).click()
  let dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '继续部署', exact: true }).click()
  expect(state.writes).toHaveLength(0)
  await article.getByRole('button', { name: '取消部署', exact: true }).click()
  dialog = page.getByRole('dialog')
  await expect(dialog.getByText(/已运行的版本会继续提供服务/)).toBeVisible()
  await page.screenshot({
    path: `test-results/cancel-deploy-${test.info().project.name}.png`,
    fullPage: true,
    animations: 'disabled',
  })
  await dialog.getByRole('button', { name: '确认取消部署', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(state.writes[0].body).toEqual({ action: 'cancel', generation: 1 })
  await expect(article.getByText('已取消本次部署', { exact: true })).toBeVisible()
  await expect(article.getByRole('link', { name: '打开应用 ↗', exact: true })).toHaveAttribute(
    'href',
    initial.app.url,
  )
  await expect(article.getByRole('button', { name: /^更\s*新$/ })).toBeEnabled()
  await article.getByRole('button', { name: /^更\s*新$/ }).click()
  await expect(page.getByRole('dialog').getByLabel('镜像地址', { exact: true })).toHaveValue(
    initial.app.image,
  )
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

// 容器切换时关闭取消入口；旧弹窗的请求被拒绝后仍显示新任务。
test('取消入口遵守切换阶段及版本冲突', async ({ page }) => {
  const state = await installAPI(page)
  state.apps[0].app.status = 'deploying'
  state.apps[0].app.action = 'deploy'
  state.apps[0].progress = {
    generation: 1,
    stage: 'creating',
    canCancel: false,
    updatedAt: initial.app.updatedAt,
  }
  await page.goto('/apps')
  const article = page.getByRole('article', { name: 'Small HTTP' })
  await expect(article.getByRole('button', { name: '取消部署', exact: true })).toBeDisabled()
  state.apps[0].progress.stage = 'pulling'
  state.apps[0].progress.canCancel = true
  await page.getByRole('button', { name: /^刷\s*新$/ }).click()
  await article.getByRole('button', { name: '取消部署', exact: true }).click()
  state.apps[0].app.generation = 2
  state.apps[0].progress.generation = 2
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '确认取消部署', exact: true }).click()
  await expect(
    page.getByText('部署已进入容器切换阶段，无法取消，请等待完成', { exact: true }),
  ).toBeVisible()
  await expect(dialog).toBeVisible()
  expect(state.apps[0].app.status).toBe('deploying')
  expect(state.writes[0].body).toEqual({ action: 'cancel', generation: 1 })
})

// 导入前预览且不执行命令，危险参数不可忽略。
test('导入 docker run 后明确确认才部署', async ({ page, hasTouch }) => {
  const state = await installAPI(page, { empty: true, user: true })
  await page.goto('/apps')
  await activateControl(page.getByRole('button', { name: '＋ 部署应用' }), hasTouch)
  const dialog = page.getByRole('dialog', { name: '部署 Docker 应用' })
  await waitForDialog(dialog)
  await dialog.getByLabel('应用名称', { exact: true }).fill('Import')
  await dialog.getByLabel('应用标识', { exact: true }).fill('import-demo')
  await dialog.getByRole('button', { name: '导入 docker run' }).click()
  const preview = page.getByRole('dialog', { name: '导入 docker run' })
  await waitForDialog(preview)
  // paste 模拟剪贴板事件，测试数据不进入系统剪贴板。
  const paste = async (command: string) =>
    preview.getByLabel('粘贴 docker run 命令').evaluate((element, text) => {
      const data = new DataTransfer()
      data.setData('text/plain', text)
      element.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
      )
    }, command)
  await paste('docker run --privileged example/http')
  await expect(preview.getByRole('button', { name: '确认填入' })).toBeDisabled()
  await paste(
    'docker run -p 8080:8000 -e TOKEN=example-secret -v files:/files -v cfg:/conf example/http:v1 --debug',
  )
  await expect(preview.getByText('example-secret', { exact: false })).toHaveCount(0)
  await preview.getByRole('button', { name: '确认填入' }).click()
  await expect(preview).not.toBeVisible()
  expect(state.writes).toHaveLength(0)
  await expect(dialog.getByLabel('镜像地址', { exact: true })).toHaveValue('example/http:v1')
  await activateControl(dialog.getByRole('button', { name: '开始部署', exact: true }), hasTouch)
  await expect(dialog).not.toBeVisible()
  expect(state.writes[0].body).toMatchObject({
    image: 'example/http:v1',
    env: { TOKEN: 'example-secret' },
    port: 8000,
    dataPath: '/files',
    extraDataPaths: ['/conf'],
    cmd: ['--debug'],
  })
})

// 预检仅在明确点击后请求仓库，结果不自动覆盖配置。
test('手动检查仓库镜像并选用声明', async ({ page, hasTouch }) => {
  await installAPI(page, { empty: true, user: true })
  let calls = 0
  await page.route('**/api/apps/inspect-image', async (route) => {
    calls++
    await route.fulfill({
      json: {
        os: 'linux',
        architecture: 'amd64',
        ports: [8081],
        volumes: ['/files', '/logs'],
        sizeBytes: 1024,
      },
    })
  })
  await page.goto('/apps')
  await activateControl(page.getByRole('button', { name: '＋ 部署应用' }), hasTouch)
  const dialog = page.getByRole('dialog')
  await waitForDialog(dialog)
  await dialog.getByLabel('镜像地址', { exact: true }).fill('example/http')
  expect(calls).toBe(0)
  await dialog.getByRole('button', { name: '检查镜像' }).click()
  await dialog.getByRole('button', { name: '填入 8081' }).click()
  await dialog.getByRole('button', { name: '补充目录' }).click()
  await expect(dialog.getByLabel('附加持久化目录')).toHaveValue('/logs')
  await expect(dialog.getByLabel('容器端口', { exact: true })).toHaveValue('8081')
  expect(calls).toBe(1)
})

// 普通用户也能部署；界面提交真实配置，编辑不会回显已保存的秘密。
test('部署与编辑应用保留敏感配置', async ({ page, hasTouch }) => {
  const state = await installAPI(page, { empty: true, user: true })
  await page.goto('/apps')
  await expect(page.getByRole('heading', { name: '让应用运行起来。' })).toBeVisible()
  await activateControl(page.getByRole('button', { name: '＋ 部署应用' }), hasTouch)
  let dialog = page.getByRole('dialog')
  await waitForDialog(dialog)
  await dialog.getByLabel('应用名称', { exact: true }).fill('Small HTTP')
  await dialog.getByLabel('应用标识', { exact: true }).fill('small-http')
  await dialog.getByLabel('镜像地址', { exact: true }).fill('example/http:v1')
  await dialog.getByLabel('HTTP 健康检查路径（可选）', { exact: true }).fill('/health')
  await dialog.getByLabel('环境变量', { exact: true }).fill('SECRET=a=b')
  await activateControl(dialog.getByRole('button', { name: '私有仓库（可选）' }), hasTouch)
  await dialog.getByLabel('仓库用户名', { exact: true }).fill('test-user')
  await dialog.getByLabel('仓库密码 / 访问令牌', { exact: true }).fill('fake-registry-secret')
  await activateControl(dialog.getByRole('button', { name: '开始部署', exact: true }), hasTouch)
  await expect(dialog).not.toBeVisible()
  expect(state.writes[0].body).toMatchObject({
    env: { SECRET: 'a=b' },
    registry: { username: 'test-user', password: 'fake-registry-secret' },
    replaceEnv: true,
    healthPath: '/health',
    startupTimeoutSeconds: 60,
  })
  await expect(page.getByRole('article', { name: 'Small HTTP' })).toBeVisible()
  await activateControl(page.getByRole('button', { name: /^更\s*新$/ }), hasTouch)
  dialog = page.getByRole('dialog')
  await waitForDialog(dialog)
  await expect(dialog.getByLabel('HTTP 健康检查路径（可选）', { exact: true })).toHaveValue(
    '/health',
  )
  await expect(dialog.getByLabel('变量名称 1', { exact: true })).toHaveValue('SECRET')
  await expect(dialog.getByLabel('SECRET 操作', { exact: true })).toHaveCount(1)
  await expect(dialog.locator('input[type="password"]')).toHaveCount(0)
  const registry = dialog.getByRole('button', { name: '私有仓库（已有凭据，留空保留）' })
  await activateControl(registry, hasTouch)
  await expect(registry).toHaveAttribute('aria-expanded', 'true')
  await expect(dialog.getByLabel('仓库密码 / 访问令牌', { exact: true })).toHaveValue('')
  await activateControl(dialog.getByRole('button', { name: '提交更新', exact: true }), hasTouch)
  await expect(dialog).not.toBeVisible()
  expect(state.writes[1].body).toMatchObject({
    replaceEnv: false,
    envPatch: {},
    clearRegistry: false,
    generation: 1,
    healthPath: '/health',
  })
  expect(state.writes[1].body).not.toHaveProperty('registry')
})

// 高级启动等待设置可保存并回填；空值阻止提交，数值边界也由服务端测试覆盖。
test('高级启动等待配置保留与输入校验', async ({ page }) => {
  const state = await installAPI(page)
  state.apps[0].app.startupTimeoutSeconds = 180
  await page.goto('/apps')
  await page.getByRole('button', { name: /^更\s*新$/ }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('高级设置', { exact: true }).click()
  const timeout = dialog.getByLabel('启动等待时间（秒）', { exact: true })
  await expect(timeout).toHaveValue('180')
  await timeout.fill('')
  await dialog.getByRole('button', { name: '提交更新', exact: true }).click()
  await expect(dialog.getByText('请输入启动等待时间')).toBeVisible()
  expect(state.writes).toHaveLength(0)
  await timeout.fill('300')
  await dialog.getByRole('button', { name: '提交更新', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(state.writes[0].body.startupTimeoutSeconds).toBe(300)
  await page.getByRole('button', { name: /^更\s*新$/ }).click()
  await dialog.getByText('高级设置', { exact: true }).click()
  await expect(timeout).toHaveValue('300')
})

// 排障报告绑定失败代次，复制完整脱敏快照，不受日志搜索影响，也不包含环境值。
test('失败排障信息预览后复制完整快照', async ({ page, hasTouch }) => {
  const state = await installAPI(page)
  state.apps[0].app.status = 'error'
  state.apps[0].app.error = '启动失败'
  // 更新失败已恢复 v1，失败快照仍属于尝试部署的 v2。
  state.deploymentLogText = `镜像：example/http:v2\n启动等待：180 秒\n${state.deploymentLogText}`
  state.apps[0].progress = {
    generation: 1,
    stage: 'failed',
    failedStage: 'healthchecking',
    updatedAt: initial.app.updatedAt,
  }
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          Object.assign(window, { copiedReport: text })
        },
      },
    })
  })
  await page.goto('/apps')
  await activateControl(page.getByRole('button', { name: '失败详情', exact: true }), hasTouch)
  const details = page.getByRole('dialog', { name: '失败详情 · Small HTTP' })
  await waitForDialog(details)
  await details.getByLabel('搜索失败详情').fill('不存在的内容')
  await activateControl(
    details.getByRole('button', { name: '复制排障信息', exact: true }),
    hasTouch,
  )
  const preview = page.getByRole('dialog', { name: '预览排障信息' })
  await waitForDialog(preview)
  const text = preview.getByRole('textbox', { name: '排障信息预览' })
  await expect(text).toHaveValue(/任务代次：1/)
  await expect(text).toHaveValue(/healthchecking/)
  await expect(text).toHaveValue(/重启次数：7/)
  await expect(text).toHaveValue(/\[已隐藏\]/)
  await expect(text).toHaveValue(/当前配置镜像：example\/http:v1（失败后可能已恢复旧版）/)
  await expect(text).toHaveValue(/本次失败快照[^\n]+\n镜像：example\/http:v2\n启动等待：180 秒/)
  expect(await page.evaluate(() => Reflect.get(window, 'copiedReport'))).toBeUndefined()
  await activateControl(preview.getByRole('button', { name: '确认复制', exact: true }), hasTouch)
  expect(await page.evaluate(() => Reflect.get(window, 'copiedReport'))).toBe(
    await text.inputValue(),
  )
  expect(await text.inputValue()).not.toContain('envKeys')
  await page.screenshot({
    path: test.info().outputPath('app-report.png'),
    fullPage: true,
    animations: 'disabled',
  })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await activateControl(preview.getByRole('button', { name: '关闭预览', exact: true }), hasTouch)
  await expect(preview).toBeHidden()
  state.apps[0].app.generation = 2
  await activateControl(details.getByRole('button', { name: '刷新日志', exact: true }), hasTouch)
  await expect(details.getByText('部署任务已更新，请刷新后重试')).toBeVisible()
  await expect(details.getByRole('button', { name: '复制排障信息', exact: true })).toBeDisabled()
})

// 剪贴板权限不足时仍保留报告文本，可选中全文手动复制。
test('排障复制被拒绝时可手动选择文本', async ({ page, hasTouch }) => {
  const state = await installAPI(page)
  state.apps[0].app.status = 'error'
  state.apps[0].app.error = '启动失败'
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', { value: undefined }),
  )
  await page.goto('/apps')
  await activateControl(page.getByRole('button', { name: '失败详情', exact: true }), hasTouch)
  const details = page.getByRole('dialog', { name: '失败详情 · Small HTTP' })
  await waitForDialog(details)
  await activateControl(
    details.getByRole('button', { name: '复制排障信息', exact: true }),
    hasTouch,
  )
  const preview = page.getByRole('dialog', { name: '预览排障信息' })
  await waitForDialog(preview)
  await activateControl(preview.getByRole('button', { name: '确认复制', exact: true }), hasTouch)
  await expect(
    preview.getByText('浏览器未允许复制，点击上方文本选中后手动复制即可。'),
  ).toBeVisible()
  const text = preview.getByRole('textbox', { name: '排障信息预览' })
  await text.focus()
  expect(
    await text.evaluate((element: HTMLTextAreaElement) =>
      element.value.slice(element.selectionStart, element.selectionEnd),
    ),
  ).toBe(await text.inputValue())
})

// 按项修改、空字符串和明确删除可以一起提交，未改动的敏感值不会被覆盖。
test('环境变量逐项修改与明确删除', async ({ page }) => {
  const state = await installAPI(page)
  state.apps[0].app.envKeys = ['KEEP', 'CHANGE', 'EMPTY', 'DELETE']
  await page.goto('/apps')
  await page.getByRole('button', { name: /^更\s*新$/ }).click()
  const dialog = page.getByRole('dialog')
  for (const key of ['CHANGE', 'EMPTY']) {
    const select = dialog.getByRole('combobox', { name: `${key} 操作` })
    await select.click()
    await select.press('ArrowDown')
    await select.press('Enter')
  }
  await dialog.getByLabel('CHANGE 新值', { exact: true }).fill('changed=a=b')
  const remove = dialog.getByRole('combobox', { name: 'DELETE 操作' })
  await remove.click()
  await remove.press('ArrowDown')
  await remove.press('ArrowDown')
  await remove.press('Enter')
  await dialog.getByRole('button', { name: '添加环境变量', exact: true }).click()
  await dialog.getByLabel('变量名称 5', { exact: true }).fill('NEW')
  await dialog.getByLabel('NEW 新值', { exact: true }).fill('new-value')
  await dialog.getByRole('button', { name: '提交更新', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(state.writes[0].body).toMatchObject({
    env: {},
    replaceEnv: false,
    generation: 1,
    envPatch: { CHANGE: 'changed=a=b', EMPTY: '', DELETE: null, NEW: 'new-value' },
  })
  expect(state.writes[0].body.envPatch).not.toHaveProperty('KEEP')
})

// 重复键不能提交；整批替换需明确勾选，并与逐项补丁互斥。
test('重复环境变量和整体替换', async ({ page, hasTouch }) => {
  const state = await installAPI(page)
  await page.goto('/apps')
  await page.getByRole('button', { name: /^更\s*新$/ }).click()
  const dialog = page.getByRole('dialog')
  await activateControl(dialog.getByRole('button', { name: '添加环境变量', exact: true }), hasTouch)
  await dialog.getByLabel('变量名称 2', { exact: true }).fill('SECRET')
  await dialog.getByRole('button', { name: '提交更新', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('SECRET 重复')
  expect(state.writes).toHaveLength(0)
  await dialog.getByRole('checkbox', { name: '整体替换环境变量（清除未填写的变量）' }).check()
  await dialog.getByLabel('环境变量', { exact: true }).fill('REPLACEMENT=')
  await dialog.getByRole('button', { name: '提交更新', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(state.writes[0].body).toMatchObject({ env: { REPLACEMENT: '' }, replaceEnv: true })
  expect(state.writes[0].body).not.toHaveProperty('envPatch')
})

// 更高的实例预算允许 1 GiB 应用，数字输入会将越界值校正到实际上限。
test('1 GiB 应用内存与越界输入', async ({ page }) => {
  const state = await installAPI(page, { empty: true, user: true })
  state.limits.totalMemoryMiB = 2048
  await page.goto('/apps')
  await page.getByRole('button', { name: '＋ 部署应用' }).click()
  const dialog = page.getByRole('dialog')
  const memory = dialog.getByLabel('内存上限 (MiB)', { exact: true })
  await expect(memory).toHaveValue('256')
  await expect(memory).toHaveAttribute('aria-valuemax', '1024')
  await dialog.getByLabel('应用名称', { exact: true }).fill('Memory limit')
  await dialog.getByLabel('应用标识', { exact: true }).fill('memory-limit')
  await dialog.getByLabel('镜像地址', { exact: true }).fill('example/http:v1')
  await memory.fill('1025')
  await memory.press('Tab')
  await expect(memory).toHaveValue('1024')
  expect(state.writes).toHaveLength(0)
  await dialog.getByRole('button', { name: '开始部署', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(state.writes[0].body).toMatchObject({ memoryMiB: 1024 })
})

// 删除必须确认；取消不发请求，日志只按文本呈现，旧页面也能看到排队状态。
test('应用日志安全与删除确认', async ({ page, hasTouch }) => {
  const state = await installAPI(page)
  await page.goto('/apps')
  const article = page.getByRole('article', { name: 'Small HTTP' })
  await expect(article.getByRole('link', { name: '打开应用 ↗' })).toHaveAttribute(
    'href',
    initial.app.url,
  )
  await activateControl(await appMenu(page, article, '运行日志', hasTouch), hasTouch)
  let dialog = page.getByRole('dialog')
  await expect(
    dialog.getByText('<script>window.logExecuted = true</script>', { exact: false }),
  ).toBeVisible()
  expect(await page.evaluate(() => 'logExecuted' in window)).toBe(false)
  await waitForDialog(dialog)
  await activateControl(dialog.getByRole('button', { name: '关闭', exact: true }), hasTouch)
  await expect(dialog).not.toBeVisible()
  await activateControl(await appMenu(page, article, '删除应用', hasTouch), hasTouch)
  dialog = page.getByRole('dialog')
  await expect(dialog.getByText(/持久化数据/)).toBeVisible()
  await waitForDialog(dialog)
  await activateControl(dialog.getByRole('button', { name: /^取\s*消$/ }), hasTouch)
  await expect(dialog).not.toBeVisible()
  expect(state.writes).toHaveLength(0)
  await activateControl(await appMenu(page, article, '停止', hasTouch), hasTouch)
  await expect(article.getByText('等待执行', { exact: true })).toBeVisible()
  await expect(article.getByRole('button', { name: /^更\s*新$/ })).toBeDisabled()
  expect(state.writes[0].body).toEqual({ action: 'stop', generation: 1 })
})

// 重复变量不会提交，布局在手机上没有横向溢出。
test('应用输入边界与手机布局', async ({ page }) => {
  const state = await installAPI(page, { empty: true })
  await page.goto('/apps')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  )
  await page.getByRole('button', { name: '＋ 部署应用' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('应用名称', { exact: true }).fill('Example')
  await dialog.getByLabel('应用标识', { exact: true }).fill('example')
  await dialog.getByLabel('镜像地址', { exact: true }).fill('example/http:v1')
  await dialog.getByLabel('环境变量', { exact: true }).fill('KEY=one\nKEY=two')
  await dialog.getByRole('button', { name: '开始部署', exact: true }).click()
  await expect(dialog.getByText('环境变量 KEY 重复。', { exact: true })).toBeVisible()
  expect(state.writes).toHaveLength(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  )
})

// HTTP 异常不会伪装成停止；采样缺失不能展示为零，恢复后显示当前用量。
test('健康状态与资源采样分别展示', async ({ page, hasTouch }) => {
  const state = await installAPI(page)
  const runtime = state.apps[0].runtime!
  runtime.health = 'unhealthy'
  runtime.usage = undefined
  await page.goto('/apps')
  const article = page.getByRole('article', { name: 'Small HTTP' })
  await expect(article.getByText('运行中', { exact: true })).toBeVisible()
  await expect(article.getByText('HTTP 检查失败', { exact: true })).toBeVisible()
  await expect(article.getByText('暂时无法获取用量，稍后自动重试。')).toBeVisible()
  await expect(article.getByRole('progressbar', { name: '内存使用率' })).toHaveCount(0)
  await expect(await appMenu(page, article, '停止', hasTouch)).toBeEnabled()
  await page.getByRole('menu').press('Escape')
  runtime.health = 'healthy'
  runtime.usage = structuredClone(initial.runtime!.usage)
  await page.getByRole('button', { name: /^刷\s*新$/ }).click()
  await expect(article.getByText('HTTP 正常', { exact: true })).toBeVisible()
  await expect(article.getByText('内存 32.0 MiB / 128 MiB', { exact: true })).toBeVisible()
  await expect(article.getByLabel('应用磁盘用量')).toHaveCount(0)
  await expect(article.getByText('CPU 12.5%', { exact: true })).toHaveCount(0)
  await activateControl(article.getByRole('link', { name: 'Small HTTP', exact: true }), hasTouch)
  await expect(page).toHaveURL(new RegExp('/apps/' + initial.app.id + '$'))
  await expect(article.getByText('CPU 12.5%', { exact: true })).toBeVisible()
  await expect(article.getByRole('link', { name: '下载 tar.gz' })).toHaveAttribute(
    'href',
    `/api/apps/${initial.app.id}/data-export?download=app-export-example1`,
  )
  await expect(article.getByRole('region', { name: '访问概况' })).toContainText('34')
  await expect(article.getByText('32.0 MiB / 128 MiB', { exact: true })).toBeVisible()
  await expect(article.getByRole('progressbar', { name: '内存使用率' })).toHaveAttribute(
    'aria-valuenow',
    '25',
  )
  await expect(article.getByText('进程 / 线程 7', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  )
  runtime.healthCheck = 'tcp'
  runtime.usage!.cpuPercent = undefined
  await expect(article.getByText('端口可连接', { exact: true })).toBeVisible()
  await expect(article.getByText('CPU —', { exact: true })).toBeVisible()
  await expect(article.getByText('端口连通不代表业务正常')).toBeVisible()
})

// 用量以运行容器为准；详情页同步更新，停止或缺少限制时不留下误导性的占比。
test('内存用量按实际限制刷新并处理零值与停止状态', async ({ page }) => {
  const state = await installAPI(page, { user: true })
  const view = state.apps[0]
  view.app.memoryMiB = 512
  const runtime = view.runtime!
  await page.goto(`/apps/${view.app.id}`)
  const article = page.getByRole('article', { name: 'Small HTTP' })
  const meter = article.getByRole('progressbar', { name: '内存使用率' })
  await expect(article.getByText('内存上限 512 MiB', { exact: true })).toBeVisible()
  await expect(article.getByText('32.0 MiB / 128 MiB', { exact: true })).toBeVisible()
  await expect(meter).toHaveAttribute('aria-valuenow', '25')
  runtime.usage!.memoryBytes = 120 * 1024 * 1024
  await expect(meter).toHaveAttribute('aria-valuenow', '93.8')
  await expect(article.getByText('120 MiB / 128 MiB', { exact: true })).toBeVisible()
  await page.screenshot({
    path: test.info().outputPath('app-memory.png'),
    fullPage: true,
    animations: 'disabled',
  })
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.screenshot({
    path: test.info().outputPath('app-memory-dark.png'),
    fullPage: true,
    animations: 'disabled',
  })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  runtime.usage!.memoryBytes = 0
  await expect(meter).toHaveAttribute('aria-valuenow', '0')
  await expect(article.getByText('0 B / 128 MiB', { exact: true })).toBeVisible()
  runtime.usage!.memoryLimitBytes = 0
  await expect(article.getByText('0 B / 上限未知', { exact: true })).toBeVisible()
  await expect(meter).toHaveCount(0)
  runtime.state = 'exited'
  await expect(article.getByText('已停止', { exact: true })).toBeVisible()
  await expect(article.getByText('内存用量 ⓘ', { exact: true })).toHaveCount(0)
  expect(state.writes).toHaveLength(0)
})

// 健康路径不能指定其他主机；留空可沿用旧应用的端口检查。
test('健康检查路径拒绝外部地址并支持留空', async ({ page }) => {
  const state = await installAPI(page, { empty: true })
  await page.goto('/apps')
  await page.getByRole('button', { name: '＋ 部署应用' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('应用名称', { exact: true }).fill('Health')
  await dialog.getByLabel('应用标识', { exact: true }).fill('health')
  await dialog.getByLabel('镜像地址', { exact: true }).fill('example/http:v1')
  const input = dialog.getByLabel('HTTP 健康检查路径（可选）', { exact: true })
  await input.fill('//127.0.0.1:8080/health')
  await dialog.getByRole('button', { name: '开始部署', exact: true }).click()
  await expect(
    dialog.getByText('填写 /health 形式的路径，不包含地址、查询参数或片段'),
  ).toBeVisible()
  expect(state.writes).toHaveLength(0)
  await input.fill('')
  await dialog.getByRole('button', { name: '开始部署', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(state.writes[0].body.healthPath).toBe('')
})

// 新版服务端提供单应用资源上限，可与实例总预算一起保存。
test('超管设置单应用内存与 CPU 上限', async ({ page, hasTouch }) => {
  const state = await installAPI(page, { superadmin: true })
  Object.assign(state.limits, { totalMemoryMiB: 3072, maxMemoryMiB: 1024, maxCPUs: 1 })
  await page.goto('/apps')
  await activateControl(page.getByRole('button', { name: '资源配置', exact: true }), hasTouch)
  const dialog = page.getByRole('dialog')
  await waitForDialog(dialog)
  await dialog.getByLabel('单应用内存上限（MiB）', { exact: true }).fill('2048')
  await dialog.getByLabel('单应用 CPU 上限（核）', { exact: true }).fill('2')
  await activateControl(dialog.getByRole('button', { name: '保存配置', exact: true }), hasTouch)
  await expect(dialog).not.toBeVisible()
  expect(state.writes[0].body).toMatchObject({
    maxMemoryMiB: 2048,
    maxCPUs: 2,
    totalMemoryMiB: 3072,
    expectedRevision: 1,
  })
})

// 只有超管能打开实例预算，冲突保留输入，重新加载后再保存使用新版本。
test('超管资源配置与版本冲突', async ({ page, hasTouch }) => {
  const state = await installAPI(page, { superadmin: true })
  state.maxMemoryMiB = 896
  await page.goto('/apps')
  await activateControl(page.getByRole('button', { name: '资源配置', exact: true }), hasTouch)
  const dialog = page.getByRole('dialog')
  await waitForDialog(dialog)
  await expect(dialog.getByText(/单个应用内存范围为 64–896 MiB/)).toBeVisible()
  await expect(dialog.getByText('已预留：1 个应用，128 MiB 内存。')).toBeVisible()
  await page.screenshot({
    path: `test-results/resources-modal-${test.info().project.name}.png`,
    fullPage: true,
    animations: 'disabled',
  })
  await dialog.getByLabel('应用总数上限', { exact: true }).fill('6')
  await dialog.getByLabel('应用内存总预算（MiB）', { exact: true }).fill('1536')
  state.limits.revision = 2
  const save = dialog.getByRole('button', { name: '保存配置', exact: true })
  await activateControl(save, hasTouch)
  await expect(dialog.getByText(/资源配置已被更新/)).toBeVisible()
  await expect(dialog.getByLabel('应用总数上限', { exact: true })).toHaveValue('6')
  expect(state.writes[0].body).toEqual({ maxApps: 6, totalMemoryMiB: 1536, expectedRevision: 1 })
  await activateControl(dialog.getByRole('button', { name: '重新加载', exact: true }), hasTouch)
  await expect(dialog.getByLabel('应用总数上限', { exact: true })).toHaveValue('3')
  await dialog.getByLabel('应用总数上限', { exact: true }).fill('6')
  await dialog.getByLabel('应用内存总预算（MiB）', { exact: true }).fill('1536')
  await activateControl(save, hasTouch)
  await expect(dialog).not.toBeVisible()
  expect(state.writes[1].body).toEqual({ maxApps: 6, totalMemoryMiB: 1536, expectedRevision: 2 })
  await expect(page.getByText('应用上限 6 个 · 内存总预算 1536 MiB', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  )
  await page.screenshot({
    path: `test-results/resources-${test.info().project.name}.png`,
    fullPage: true,
    animations: 'disabled',
  })
})

// 管理员和普通用户不会看到或请求实例维护接口。
for (const ordinary of [false, true]) {
  test(`资源配置入口隐藏：${ordinary ? '普通用户' : '管理员'}`, async ({ page }) => {
    await installAPI(page, { user: ordinary })
    await page.goto('/apps')
    await expect(page.getByRole('article', { name: 'Small HTTP' })).toBeVisible()
    await expect(page.getByRole('button', { name: '资源配置', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '镜像空间', exact: true })).toHaveCount(0)
  })
}

// 刷新仍读取当前代次的阶段，旧代次快照不能覆盖当前状态，也不伪造整体百分比。
test('部署进度、失败阶段和旧代次隔离', async ({ page }) => {
  const state = await installAPI(page)
  const app = state.apps[0]
  app.app.status = 'deploying'
  app.app.generation = 2
  app.progress = {
    generation: 2,
    stage: 'pulling',
    downloadedBytes: 1024,
    totalBytes: 4096,
    updatedAt: '2026-10-11T08:00:00Z',
  }
  await page.goto('/apps')
  const progress = page.getByRole('status', { name: '操作进度' })
  await expect(progress.getByText('拉取镜像', { exact: true })).toBeVisible()
  await expect(progress.getByText('镜像层下载：1.0 KiB / 当前已知 4.0 KiB')).toBeVisible()
  await expect(progress.getByText(/关闭页面后继续/)).toBeVisible()
  await page.reload()
  await expect(progress.getByText('拉取镜像', { exact: true })).toBeVisible()
  app.progress.stage = 'healthchecking'
  await page.getByRole('button', { name: /^刷\s*新$/ }).click()
  await expect(progress.getByText('等待健康检查', { exact: true })).toBeVisible()
  app.progress = { generation: 1, stage: 'pulling', updatedAt: '2026-10-11T07:00:00Z' }
  await page.getByRole('button', { name: /^刷\s*新$/ }).click()
  await expect(progress.getByText('正在执行，等待阶段反馈')).toBeVisible()
  await expect(progress.getByText('拉取镜像', { exact: true })).toHaveCount(0)
  app.app.status = 'error'
  app.app.error = '新版本未通过健康检查，已尝试恢复旧容器'
  app.progress = {
    generation: 2,
    stage: 'failed',
    failedStage: 'healthchecking',
    updatedAt: '2026-10-11T08:01:00Z',
  }
  await page.getByRole('button', { name: /^刷\s*新$/ }).click()
  await expect(progress.getByText('失败阶段：等待健康检查')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  )
  await page.screenshot({
    path: `test-results/progress-${test.info().project.name}.png`,
    fullPage: true,
    animations: 'disabled',
  })
})

// 详情直接访问与刷新、磁盘临界预警、日志控制在桌面和手机采用同一路由。
test('详情路由、磁盘配额与日志快照', async ({ page, hasTouch }) => {
  const state = await installAPI(page)
  state.apps[0].runtime!.disk = {
    writable: { usedBytes: 950 * 1024 * 1024, limitBytes: 1024 ** 3, source: 'xfs' },
    persistent: { source: 'unavailable' },
    sampledAt: new Date().toISOString(),
  }
  await page.goto('/apps')
  const article = page.getByRole('article', { name: 'Small HTTP' })
  await activateControl(article.getByRole('link', { name: 'Small HTTP', exact: true }), hasTouch)
  await expect(page).toHaveURL(new RegExp(`/apps/${initial.app.id}$`))
  await expect(page.getByText('接近配额上限，继续写入可能失败。')).toBeVisible()
  await expect(page.getByText('用量暂不可用')).toBeVisible()
  await page.reload()
  await expect(page.getByText('环境变量名称（不显示值）')).toBeVisible()
  await page.screenshot({
    path: `test-results/app-detail-${test.info().project.name}.png`,
    fullPage: true,
    animations: 'disabled',
  })
  await activateControl(await appMenu(page, article, '运行日志', hasTouch), hasTouch)
  const logDialog = page.getByRole('dialog', { name: '运行日志 · Small HTTP' })
  await waitForDialog(logDialog)
  await activateControl(logDialog.getByRole('link', { name: '在详情页查看日志' }), hasTouch)
  await expect(page).toHaveURL(/\/logs$/)
  await expect(logDialog).not.toBeVisible()
  await expect(page.getByRole('checkbox', { name: '自动刷新' })).toBeChecked()
  const before = state.logReads
  state.logText = 'line-one\nerror-needle\nline-three'
  await expect.poll(() => state.logReads, { timeout: 12000 }).toBeGreaterThan(before)
  await page.getByRole('checkbox', { name: '自动刷新' }).uncheck()
  await page.getByRole('checkbox', { name: '跟随最新' }).uncheck()
  await expect(page.getByText(/已暂停跟随/)).toBeVisible()
  await page.getByRole('textbox', { name: '搜索运行日志' }).fill('needle')
  await expect(page.getByLabel('运行日志内容')).toHaveText('error-needle')
  await page.getByRole('textbox', { name: '搜索运行日志' }).fill('not-found')
  await expect(page.getByLabel('运行日志内容')).toHaveText('没有匹配的日志')
  await page.goBack()
  await expect(page.getByText('环境变量名称（不显示值）')).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true)
})

// 运行日志定时更新时，不应连带采集 Docker 资源状态。
test('运行日志自动刷新不重复读取应用状态', async ({ page }) => {
  await page.clock.install()
  const state = await installAPI(page)
  await page.goto(`/apps/${initial.app.id}/logs`)
  const output = page.getByLabel('运行日志内容')
  await expect(output).toHaveText(state.logText)
  expect(state.detailReads).toBe(1)

  state.logText = 'new log entry'
  await page.clock.fastForward(6_000)
  await expect(output).toHaveText(state.logText)
  expect(state.detailReads).toBe(1)
})

// 不存在的 UUID 页面不可显示其他应用信息。
test('应用详情不存在时保持权限边界', async ({ page }) => {
  await installAPI(page)
  await page.goto('/apps/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee')
  await expect(page.getByText('应用不存在或无权查看')).toBeVisible()
  await expect(page.getByText('Small HTTP', { exact: true })).toHaveCount(0)
})

// 镜像删除按完整 ID 提交；并发引用冲突后必须刷新，不沿用旧的可清理状态。
test('镜像空间保护引用并处理清理冲突', async ({ page, hasTouch }) => {
  await installAPI(page, { superadmin: true })
  const removableID = 'sha256:' + 'a'.repeat(64)
  let deleted = false
  let conflict = true
  let writes = 0
  await page.route('**/api/apps/images**', async (route) => {
    if (route.request().method() === 'DELETE') {
      expect(decodeURIComponent(new URL(route.request().url()).pathname)).toBe(
        `/api/apps/images/${removableID}`,
      )
      writes++
      if (conflict)
        return route.fulfill({ status: 409, json: { error: '镜像已被另一个容器引用，请刷新清单' } })
      deleted = true
      return route.fulfill({ json: { deleted: true } })
    }
    return route.fulfill({
      json: {
        totalBytes: deleted ? 1024 : 2048,
        images: [
          {
            id: 'sha256:' + 'b'.repeat(64),
            tags: ['protected:latest'],
            sizeBytes: 1024,
            managed: true,
            removable: false,
            reason: '应用或容器正在引用',
          },
          ...(deleted
            ? []
            : [
                {
                  id: removableID,
                  tags: ['unused:v1'],
                  sizeBytes: 1024,
                  managed: true,
                  removable: true,
                  reason: '可清理',
                },
              ]),
        ],
      },
    })
  })
  await page.goto('/apps')
  await page.getByRole('button', { name: '镜像空间', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Docker 镜像空间', exact: true })
  await expect(
    dialog.getByRole('listitem').filter({ hasText: 'protected:latest' }).getByRole('button'),
  ).toBeDisabled()
  const unused = dialog.getByRole('listitem').filter({ hasText: 'unused:v1' })
  const cleanButton = unused.getByRole('button', { name: '清理镜像' })
  await activateControl(cleanButton, hasTouch)
  expect(writes).toBe(0)
  const confirmButton = page
    .getByRole('dialog', { name: '确认清理这个镜像？' })
    .getByRole('button', { name: '确认清理' })
  await activateControl(confirmButton, hasTouch)
  await expect(dialog.getByRole('alert')).toContainText('镜像已被另一个容器引用')
  await expect(cleanButton).toBeDisabled()
  conflict = false
  await dialog.getByRole('button', { name: '刷新清单' }).click()
  await expect(cleanButton).toBeEnabled()
  await activateControl(cleanButton, hasTouch)
  await activateControl(confirmButton, hasTouch)
  await expect(unused).toHaveCount(0)
  await expect(dialog.getByText('镜像已清理，正在重新统计空间。')).toBeVisible()
  expect(writes).toBe(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

// 历史记录与当前运行容器分离，失败信息作为文本渲染并覆盖空态与刷新失败。
test('部署记录保留失败摘要并安全展示', async ({ page, hasTouch }) => {
  await installAPI(page, { user: true })
  let mode = 'records'
  await page.route('**/api/apps/*/deployments', async (route) => {
    if (mode === 'error')
      return route.fulfill({ status: 503, json: { error: '部署记录暂时不可用' } })
    return route.fulfill({
      json: {
        deployments:
          mode === 'empty'
            ? []
            : [
                {
                  generation: 4,
                  image: 'example/http:failed',
                  actorEmail: admin.email,
                  source: 'automation',
                  status: 'failed',
                  message: '<script>window.historyExecuted = true</script>\n[已隐藏]',
                  queuedAt: '2026-11-06T01:00:00Z',
                  startedAt: '2026-11-06T01:00:01Z',
                  finishedAt: '2026-11-06T01:01:01Z',
                },
              ],
      },
    })
  })
  await page.goto('/apps')
  const article = page.getByRole('article', { name: 'Small HTTP' })
  await activateControl(await appMenu(page, article, '部署记录', hasTouch), hasTouch)
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('部署失败', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: '回退到此镜像' })).toHaveCount(0)
  await expect(dialog.getByText('example/http:failed', { exact: true })).toBeVisible()
  await expect(dialog.getByText(/自动部署.*耗时 60 秒/)).toBeVisible()
  await expect(dialog.getByText(/<script>window.historyExecuted/)).toBeVisible()
  expect(await page.evaluate(() => 'historyExecuted' in window)).toBe(false)
  await page.screenshot({
    path: `test-results/app-history-${test.info().project.name}.png`,
    fullPage: true,
    animations: 'disabled',
  })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  mode = 'error'
  await dialog.getByRole('button', { name: /刷\s*新$/ }).click()
  await expect(dialog.getByRole('alert')).toContainText('部署记录暂时不可用')
  mode = 'empty'
  await dialog.getByRole('button', { name: /刷\s*新$/ }).click()
  await expect(dialog.getByText('暂无部署记录')).toBeVisible()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
})

// 回退绑定目标与当前任务代次，取消不写入，冲突后必须刷新并重新确认。
test('部署记录回退上一镜像并显示新任务', async ({ page, hasTouch }) => {
  const state = await installAPI(page, { user: true })
  const app = state.apps[0].app
  app.status = 'error'
  app.generation = 9
  const target = {
    generation: 4,
    image: 'upload://archive-id/previous.tar',
    imageId: 'sha256:' + 'a'.repeat(64),
  }
  await page.route('**/api/apps/*/deployments', (route) =>
    route.fulfill({
      json: {
        deployments: [
          {
            ...target,
            actorEmail: admin.email,
            source: 'web',
            status: 'succeeded',
            queuedAt: app.updatedAt,
          },
        ],
        rollback: target,
      },
    }),
  )
  const writes: unknown[] = []
  await page.route(`**/api/apps/${app.id}/rollback`, async (route) => {
    expect(route.request().method()).toBe('POST')
    writes.push(route.request().postDataJSON())
    if (writes.length === 1)
      return route.fulfill({ status: 409, json: { error: '回退目标已变化，请刷新' } })
    Object.assign(app, { generation: 10, action: 'deploy', status: 'pending', image: target.image })
    return route.fulfill({ status: 202, json: { app } })
  })
  await page.goto('/apps')
  const card = page.getByRole('article', { name: app.name })
  await activateControl(await appMenu(page, card, '部署记录', hasTouch), hasTouch)
  const history = page.getByRole('dialog', { name: /部署记录/ })
  const start = history.getByRole('button', { name: '回退到此镜像' })
  const dialog = page.getByRole('dialog', { name: '确认回退到上一镜像？' })
  const confirm = dialog.getByRole('button', { name: '确认回退' })
  await waitForDialog(history)
  await activateControl(start, hasTouch)
  await waitForDialog(dialog)
  await expect(dialog).toContainText('previous.tar')
  await expect(dialog).not.toContainText('archive-id')
  await expect(dialog).toContainText('持久化文件和数据库不会回退')
  await expect(dialog).toContainText('仓库凭据会被清除')
  await activateControl(dialog.getByRole('button', { name: /^取\s*消$/ }), hasTouch)
  await expect(dialog).not.toBeVisible()
  expect(writes).toHaveLength(0)
  await activateControl(start, hasTouch)
  await waitForDialog(dialog)
  await activateControl(confirm, hasTouch)
  await expect(history.getByRole('alert')).toContainText('回退目标已变化')
  await expect(start).toBeDisabled()
  expect(writes).toEqual([{ expectedGeneration: 9, targetGeneration: 4 }])
  target.generation = 6
  await history.getByRole('button', { name: /^刷\s*新$/ }).click()
  await activateControl(start, hasTouch)
  await waitForDialog(dialog)
  await expect(dialog).toContainText('第 6 次任务')
  await activateControl(confirm, hasTouch)
  await expect(history).not.toBeVisible()
  await expect(card.getByRole('button', { name: '取消部署' })).toBeVisible()
  expect(writes[1]).toEqual({ expectedGeneration: 9, targetGeneration: 6 })
  await activateControl(await appMenu(page, card, '部署记录', hasTouch), hasTouch)
  await expect(start).toBeDisabled()
  expect(writes).toHaveLength(2)
})
