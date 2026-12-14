import { test, expect } from './fixtures.ts'
import { assertFits } from './helpers.ts'

// 超管手动运行诊断，检查失败仍展示报告，接口错误保留上次结果。
test('超管手动诊断、重复点击和失败恢复', async ({ page, api }) => {
  api.role = 'superadmin'
  let runs = 0
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  let mode: 'report' | 'error' = 'report'
  await page.route('**/api/system/diagnostics', async (route) => {
    runs++
    if (runs === 1) await pending
    if (mode === 'error') return route.fulfill({ status: 503, json: { error: '诊断服务暂不可用' } })
    return route.fulfill({
      json: {
        checkedAt: '2026-10-12T08:00:00Z',
        durationMs: 450,
        failed: true,
        checks: [
          { name: 'database', status: 'pass', message: '数据库连接正常' },
          { name: 'quota', status: 'warn', message: '尚未启用可选磁盘配额' },
          { name: 'smtp', status: 'fail', message: 'SMTP 认证失败，请检查配置' },
        ],
      },
    })
  })
  try {
    await page.goto('/system')
    const card = page.getByRole('region', { name: '平台诊断' })
    await expect(card.getByRole('button', { name: '运行诊断' })).toBeVisible()
    expect(runs).toBe(0)
    await card.getByRole('button', { name: '运行诊断' }).click()
    await expect.poll(() => runs).toBe(1)
    await expect(card.getByRole('button', { name: '正在诊断' })).toHaveClass(/ant-btn-loading/)
    release()
    await expect(card.getByText('SMTP 认证失败，请检查配置', { exact: true })).toBeVisible()
    await expect(card.getByText('通过', { exact: true })).toBeVisible()
    await expect(card.getByText('提示', { exact: true })).toBeVisible()
    await expect(card.getByText('失败', { exact: true })).toBeVisible()
    await assertFits(page)
    mode = 'error'
    await card.getByRole('button', { name: '重新诊断' }).click()
    await expect(card.getByText('下方保留上次结果，尚未确认当前状态。')).toBeVisible()
    await expect(card.getByText('SMTP 认证失败，请检查配置', { exact: true })).toBeVisible()
  } finally {
    release()
  }
})

// 普通管理员只能读取版本，不会自动触发超管诊断接口。
test('管理员只能看版本，无法看到诊断入口', async ({ page, api }) => {
  await page.goto('/system')
  const version = page.getByRole('region', { name: '平台版本' })
  await expect(version).toBeVisible()
  await expect(version.getByRole('link', { name: /升级说明/ })).toHaveAttribute(
    'href',
    'https://github.com/zby909/stack-nest-server/blob/main/docs/deployment/OPERATIONS.md#升级',
  )
  await expect(page.getByRole('region', { name: '平台诊断' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '空间明细' })).toHaveCount(0)
  expect(api.requests.some((request) => request.path === '/api/system/diagnostics')).toBe(false)
})

// 两个入口都只在点击时统计，正确区分零用量、缺失和读取失败。
test('超管查看空间明细并重试，部分数据缺失仍可读', async ({ page, api }) => {
  api.role = 'superadmin'
  let requests = 0
  await page.route('**/api/system/storage', async (route) => {
    requests++
    if (requests === 2) return route.fulfill({ status: 409, json: { error: '已有分析正在运行' } })
    return route.fulfill({
      json: {
        checkedAt: '2026-12-14T10:00:00Z',
        images: { bytes: 3221225472, count: 8, removable: 2 },
        sites: { bytes: 52428800, count: 8, versions: 13 },
        backups: { bytes: 104857600, count: 14 },
        uploadBytes: 0,
      },
    })
  })
  await page.goto('/projects')
  const button = page.getByRole('button', { name: '空间明细' })
  await expect(button).toBeVisible()
  expect(requests).toBe(0)
  await button.click()
  const dialog = page.getByRole('dialog', { name: '空间明细' })
  await expect(dialog.getByText('3.0 GiB', { exact: true })).toBeVisible()
  await expect(dialog.getByText('0 B', { exact: true })).toBeVisible()
  await expect(dialog.getByText('暂不可用', { exact: true })).toBeVisible()
  await expect(dialog.locator('dt').first()).toHaveText('Docker 镜像')
  await expect(dialog.getByText(/8 个项目，共 13 个版本/)).toBeVisible()
  await assertFits(page)
  const reload = dialog.getByRole('button', { name: '重新分析' })
  await reload.click()
  await expect(dialog.getByText('已有分析正在运行')).toBeVisible()
  await reload.click()
  await expect(dialog.getByText('3.0 GiB', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '关闭', exact: true }).last().click()
  await expect(dialog).toHaveCount(0)
  await page.goto('/system')
  await button.click()
  await expect(dialog.getByText('50.0 MiB', { exact: true })).toBeVisible()
  expect(requests).toBe(4)
})

// 构建时前端版本固定，后端版本不一致可见，开发构建不误报警。
test('版本配套提示、开发构建和读取失败', async ({ page }) => {
  let mode: 'mismatch' | 'dev' | 'error' = 'mismatch'
  await page.route('**/api/version', (route) =>
    mode === 'error'
      ? route.fulfill({ status: 503, json: { error: '版本暂不可用' } })
      : route.fulfill({
          json: { version: mode === 'dev' ? 'dev' : 'v9.0.0', revision: 'unknown' },
        }),
  )
  await page.goto('/system')
  const card = page.getByRole('region', { name: '平台版本' })
  await expect(card.getByText('v1.2.3-test.1', { exact: true })).toBeVisible()
  await expect(card.getByText('前后端发布版本不同', { exact: true })).toBeVisible()
  mode = 'dev'
  await page.reload()
  await expect(card.getByText('开发构建', { exact: true })).toBeVisible()
  await expect(card.getByText('前后端发布版本不同', { exact: true })).toHaveCount(0)
  mode = 'error'
  await page.reload()
  await expect(card.getByText('版本暂不可用', { exact: true })).toBeVisible()
  mode = 'dev'
  await card.getByRole('button', { name: /^重\s*试$/ }).click()
  await expect(card.getByText('开发构建', { exact: true })).toBeVisible()
  await assertFits(page)
})
