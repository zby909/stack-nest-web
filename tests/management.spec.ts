import { test, expect } from './fixtures.ts'
import { assertFits, navigate, selectOption } from './helpers.ts'
import { admin } from './data.ts'

// 邮箱确认每次默认不发邀请，取消不请求接口，发信失败不会丢失已创建的用户。
test('添加邮箱的邀请确认', async ({ page, api }) => {
  await page.goto('/users')
  const email = page.getByRole('textbox', { name: '新用户邮箱' })
  await email.fill('first@example.com')
  await page.getByRole('button', { name: '添加邮箱', exact: true }).click()
  let dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('checkbox', { name: '发送邀请邮件' })).not.toBeChecked()
  await dialog.getByRole('checkbox', { name: '发送邀请邮件' }).check()
  await dialog.getByRole('button', { name: /^取\s*消$/ }).click()
  await expect(dialog).not.toBeVisible()
  expect(api.requests.filter((request) => request.method === 'POST')).toHaveLength(0)
  await page.getByRole('button', { name: '添加邮箱', exact: true }).click()
  dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('checkbox', { name: '发送邀请邮件' })).not.toBeChecked()
  await dialog.getByRole('button', { name: '确认添加', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await expect(page.getByTitle('first@example.com', { exact: true })).toBeVisible()
  expect(api.requests.findLast((request) => request.method === 'POST')?.body).toEqual({
    email: 'first@example.com',
    sendInvitation: false,
  })
  await email.fill('second@example.com')
  await page.getByRole('button', { name: '添加邮箱', exact: true }).click()
  dialog = page.getByRole('dialog')
  await dialog.getByRole('checkbox', { name: '发送邀请邮件' }).check()
  api.invitation = 'failed'
  await dialog.getByRole('button', { name: '添加并发送邀请', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await expect(page.getByText(/已添加，但邀请邮件未能确认发送/)).toBeVisible()
  await expect(page.getByTitle('second@example.com', { exact: true })).toBeVisible()
  expect(api.requests.findLast((request) => request.method === 'POST')?.body).toEqual({
    email: 'second@example.com',
    sendInvitation: true,
  })
})

// 日志列表向服务端发送分页与组合条件，日期按本地时区转换。
test('日志分页、筛选和重置', async ({ page, api, hasTouch }) => {
  await page.goto('/activity')
  await expect(page.getByText('记录 1', { exact: true })).toBeVisible()
  await page.locator('.ant-pagination-item-2').click()
  await expect(page.getByText('记录 51', { exact: true })).toBeVisible()
  expect(api.logQueries.at(-1)).toMatchObject({ page: '2', pageSize: '50' })
  await page.getByRole('textbox', { name: '筛选项目', exact: true }).fill('demo')
  await page.getByRole('textbox', { name: '搜索操作日志' }).fill('request-test')
  await page.getByRole('textbox', { name: '筛选操作人' }).fill(admin.email)
  await selectOption(page, '筛选操作类型', '暂停', hasTouch)
  await selectOption(page, '筛选操作结果', '成功', hasTouch)
  await page.getByLabel('开始日期').fill('2026-10-01')
  await page.getByLabel('结束日期').fill('2026-10-02')
  await page.locator('form button[type=submit]').click()
  await expect(page.getByText('记录 1', { exact: true })).toBeVisible()
  expect(api.logQueries.at(-1)).toMatchObject({
    page: '1',
    pageSize: '50',
    slug: 'demo',
    q: 'request-test',
    actor: admin.email,
    action: 'pause',
    status: 'succeeded',
    from: '2026-09-30T16:00:00.000Z',
    to: '2026-10-02T16:00:00.000Z',
  })
  await page.getByRole('button', { name: '清除筛选', exact: true }).click()
  await expect.poll(() => api.logQueries.at(-1)).toEqual({ page: '1', pageSize: '50' })
  for (const [action, label] of [
    ['app-cancel', '取消部署'],
    ['user-delete', '删除邮箱'],
    ['login', '登录'],
    ['logout', '退出登录'],
  ]) {
    await selectOption(page, '筛选操作类型', label, hasTouch)
    await page.locator('form button[type=submit]').click()
    await expect.poll(() => api.logQueries.at(-1)?.action).toBe(action)
    await expect(
      page
        .locator('article')
        .first()
        .getByText(label + '成功'),
    ).toBeVisible()
  }
})

// 验证普通用户入口隐藏管理员资源，手输路由同样回到自己的项目页。
test('普通用户没有邮箱、系统与备份入口', async ({ page, api }) => {
  api.role = 'user'
  await page.goto('/system')
  await expect(page).toHaveURL(/\/projects$/)
  await expect(page.locator('nav:visible').getByRole('link')).toHaveCount(3)
  await expect(page.getByText('服务器存储', { exact: true })).toHaveCount(0)
  await expect(page.getByText('3.0 KiB', { exact: true })).toBeVisible()
  await page.goto('/users')
  await expect(page).toHaveURL(/\/projects$/)
  await navigate(page, '操作日志', '/activity')
  await expect(page.getByText('记录 1', { exact: true })).toBeVisible()
  expect(
    api.requests.some((request) =>
      ['/api/system', '/api/backups/status', '/api/users'].includes(request.path),
    ),
  ).toBe(false)
})

// 退出确认前不撤销会话，确认后回到登录页。
test('退出登录需要确认', async ({ page, api }) => {
  await page.goto('/projects')
  await page.getByRole('button', { name: '退出登录', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: /^取\s*消$/ }).click()
  await expect(dialog).not.toBeVisible()
  expect(api.requests.some((request) => request.path === '/api/auth/logout')).toBe(false)
  await page.getByRole('button', { name: '退出登录', exact: true }).click()
  await dialog.getByRole('button', { name: '退出登录', exact: true }).click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByRole('button', { name: '发送验证码', exact: true })).toBeVisible()
})

// 备份读取失败时保留最后成功信息并清楚标出旧状态。
test('备份过期和读取失败均可见', async ({ page, api }) => {
  api.backup.overdue = true
  await page.goto('/system')
  const card = page.getByRole('region', { name: '备份状态' })
  await expect(card.getByText(/超过 48 小时/)).toBeVisible()
  await expect(card.getByText('60.0 KiB', { exact: true })).toBeVisible()
  api.backupError = true
  await card.getByRole('button', { name: /^刷\s*新$/ }).click()
  await expect(card.getByText(/下面显示上次读取结果/)).toBeVisible()
  await expect(card.getByText('60.0 KiB', { exact: true })).toBeVisible()
})

// Docker 停止或恢复失败时显示真实阶段，保留已有成功备份。
for (const [stage, label] of [
  ['apps-freeze', '停止 Docker 应用写入'],
  ['apps-restore', '恢复 Docker 应用'],
] as const) {
  test('Docker 备份失败阶段可见：' + stage, async ({ page, api }) => {
    api.backup.state = 'failed'
    api.backup.lastAttempt.stage = stage
    await page.goto('/system')
    const card = page.getByRole('region', { name: '备份状态' })
    await expect(card.getByText('最近备份失败', { exact: true })).toBeVisible()
    await expect(card.getByText('异常阶段：' + label + '；已有的成功备份仍可保留。')).toBeVisible()
    await expect(card.getByText('60.0 KiB', { exact: true })).toBeVisible()
  })
}

// 会话存储被浏览器限制时，登录仍返回原页面，退出后不误报服务端失败。
for (const mode of ['禁止访问', '禁止写入'] as const) {
  test(`会话存储受限时仍可登录和退出：${mode}`, async ({ page, api }) => {
    api.role = 'guest'
    api.projects[0].slug = 'demo'
    api.projects[0].name = '演示项目'
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))
    await page.addInitScript((restriction) => {
      Object.defineProperty(window, 'sessionStorage', {
        get() {
          if (restriction === '禁止访问')
            throw new DOMException('Disabled by test', 'SecurityError')
          return {
            getItem: () => null,
            setItem() {
              throw new DOMException('Disabled by test', 'QuotaExceededError')
            },
            removeItem() {
              throw new DOMException('Disabled by test', 'SecurityError')
            },
          }
        },
      })
    }, mode)
    await page.route('**/api/auth/request-code', (route) => route.fulfill({ status: 202 }))
    await page.route('**/api/auth/verify', (route) => {
      api.role = 'admin'
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(admin),
      })
    })
    await page.goto('/projects/demo/versions')
    await expect(page).toHaveURL(/\/login$/)
    await page.getByPlaceholder('name@example.com').fill(admin.email)
    await page.getByRole('button', { name: '发送验证码', exact: true }).click()
    await page.getByPlaceholder('请输入邮件中的验证码').fill('12345678')
    const login = page.getByRole('button', { name: '登录', exact: true })
    await expect(login).toHaveAttribute('aria-busy', 'false')
    await login.click()
    await expect(page).toHaveURL(/\/projects\/demo\/versions$/)
    await expect(page.getByRole('heading', { name: '演示项目', exact: true })).toBeVisible()
    await page.getByRole('button', { name: '退出登录', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: '退出登录', exact: true }).click()
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByRole('button', { name: '发送验证码', exact: true })).toBeVisible()
    expect(pageErrors).toEqual([])
  })
}

// 超管添加管理员需明确选择角色，每次确认仍默认普通用户且不发送邀请。
test('超管添加管理员且下次恢复默认角色', async ({ page, api, hasTouch }) => {
  api.role = 'superadmin'
  await page.goto('/users')
  const email = page.getByRole('textbox', { name: '新用户邮箱' })
  await email.fill('new-admin@example.com')
  await page.getByRole('button', { name: '添加邮箱', exact: true }).click()
  let dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('checkbox', { name: '发送邀请邮件' })).not.toBeChecked()
  await selectOption(page, '新增邮箱角色', '管理员', hasTouch)
  await expect(dialog.getByText(/可管理所有项目、普通用户邮箱并查看服务器信息/)).toBeVisible()
  await dialog.getByRole('button', { name: '确认添加', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(api.requests.findLast((request) => request.method === 'POST')?.body).toEqual({
    email: 'new-admin@example.com',
    sendInvitation: false,
    role: 'admin',
  })
  const row = page.getByTitle('new-admin@example.com', { exact: true }).locator('..')
  await expect(row.getByText(/管理员 ·/)).toBeVisible()
  await expect(row.locator('..').getByRole('button', { name: /^移\s*除$/ })).toHaveCount(0)
  await email.fill('next-user@example.com')
  await page.getByRole('button', { name: '添加邮箱', exact: true }).click()
  dialog = page.getByRole('dialog')
  await expect(dialog.getByText(/添加为普通用户/)).toBeVisible()
  await expect(dialog.getByRole('checkbox', { name: '发送邀请邮件' })).not.toBeChecked()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  )
  await page.screenshot({
    path: `test-results/admin-add-${test.info().project.name}.png`,
    fullPage: true,
    animations: 'disabled',
  })
})

// 普通管理员没有授予管理员的控件。
test('管理员只能添加普通用户', async ({ page, api }) => {
  api.role = 'admin'
  await page.goto('/users')
  await page.getByRole('textbox', { name: '新用户邮箱' }).fill('normal-user@example.com')
  await page.getByRole('button', { name: '添加邮箱', exact: true }).click()
  await expect(
    page.getByRole('dialog').getByRole('combobox', { name: '新增邮箱角色' }),
  ).toHaveCount(0)
})

// 超管升降现有角色必须确认，取消不写入；普通管理员没有该入口。
test('超管调整已有用户角色', async ({ page, api }) => {
  api.role = 'superadmin'
  api.users.push({
    id: 'test-member',
    email: 'member@example.com',
    role: 'user',
    createdAt: '2026-10-11T00:00:00Z',
  })
  await page.goto('/users')
  await page.getByRole('button', { name: '设为管理员', exact: true }).click()
  let dialog = page.getByRole('dialog')
  await expect(dialog.getByText(/原有登录会话和验证码会失效/)).toBeVisible()
  await dialog.getByRole('button', { name: /^取\s*消$/ }).click()
  expect(api.requests.filter((r) => r.path.endsWith('/role'))).toHaveLength(0)
  await page.getByRole('button', { name: '设为管理员', exact: true }).click()
  dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '确认调整角色' }).click()
  await expect(dialog).not.toBeVisible()
  expect(api.requests.findLast((r) => r.path.endsWith('/role'))?.body).toEqual({
    role: 'admin',
    expectedRole: 'user',
  })
  await page.getByRole('button', { name: '撤销管理员', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: '确认调整角色' }).click()
  await expect(page.getByRole('button', { name: '设为管理员', exact: true })).toBeVisible()
  api.role = 'admin'
  await page.reload()
  await expect(page.getByRole('button', { name: '设为管理员', exact: true })).toHaveCount(0)
})

// 部署指定的账号才有超管授权入口，撤销后角色回到管理员。
test('指定超管确认授权、撤销和角色冲突', async ({ page, api }) => {
  api.role = 'superadmin'
  api.users.push(
    { ...admin, id: 'protected', email: 'protected@example.com', roleProtected: true },
    { ...admin, id: 'manager', email: 'manager@example.com', activeSessions: 2 },
  )
  await page.goto('/users')
  const grant = page.getByRole('button', { name: '设为超管', exact: true })
  const revoke = page.getByRole('button', { name: '撤销超管', exact: true })
  const dialog = page.getByRole('dialog')
  await expect(grant).toHaveCount(1)
  await grant.click()
  await expect(dialog.getByText('manager@example.com', { exact: true })).toBeVisible()
  await expect(dialog.getByText(/不能授权或撤销其他超管/)).toBeVisible()
  await dialog.getByRole('button', { name: /^取\s*消$/ }).click()
  await expect(dialog).not.toBeVisible()
  expect(api.requests.filter((r) => r.path.endsWith('/role'))).toHaveLength(0)
  await grant.click()
  await dialog.getByRole('button', { name: '确认设为超管' }).click()
  await expect(revoke).toBeVisible()
  await expect(page.getByText(/有效会话 0/)).toBeVisible()
  expect(api.requests.findLast((r) => r.path.endsWith('/role'))?.body).toEqual({
    role: 'superadmin',
    expectedRole: 'admin',
  })
  await page.reload()
  await revoke.click()
  await dialog.getByRole('button', { name: '确认撤销超管' }).click()
  await expect(grant).toBeVisible()
  expect(api.requests.findLast((r) => r.path.endsWith('/role'))?.body).toEqual({
    role: 'admin',
    expectedRole: 'superadmin',
  })
  await grant.click()
  api.users[2].role = 'user'
  await dialog.getByRole('button', { name: '确认设为超管' }).click()
  await expect(dialog.getByText(/角色已变化/)).toBeVisible()
  await assertFits(page)
  api.users[2].role = 'admin'
  api.delegated = true
  await page.reload()
  await expect(page.getByRole('button', { name: '撤销管理员', exact: true })).toHaveCount(1)
  await expect(grant).toHaveCount(0)
  await expect(revoke).toHaveCount(0)
})

// 记录弹窗锁定账号而非邮箱，切换时重置分页；管理员不能查看别人的登录情况。
test('按成员查看操作和登录记录', async ({ page, api }) => {
  api.role = 'superadmin'
  api.users.push({
    ...admin,
    id: 'second',
    email: 'second@example.com',
    role: 'user',
    activeSessions: 2,
    lastLoginAt: '2026-12-10T14:00:00Z',
  })
  await page.goto('/users')
  const row = page.getByTitle('second@example.com', { exact: true }).locator('../..')
  const open = row.getByRole('button', { name: '活动记录' })
  const dialog = page.getByRole('dialog')
  await expect(row.getByText(/最近登录.*有效会话 2/)).toBeVisible()
  await open.click()
  await expect(dialog.getByText('记录 1', { exact: true })).toBeVisible()
  await expect(dialog.getByLabel('筛选操作人')).toHaveCount(0)
  await dialog.locator('.ant-pagination-item-2').click()
  await expect(dialog.getByText('记录 11', { exact: true })).toBeVisible()
  expect(api.logQueries.at(-1)).toMatchObject({
    actorId: 'second',
    category: 'operation',
    page: '2',
  })
  await dialog.getByText('登录记录', { exact: true }).click()
  for (const label of ['登录成功', '登录失败', '退出登录成功']) {
    await expect(dialog.getByText(label, { exact: true })).toBeVisible()
  }
  expect(api.logQueries.at(-1)).toMatchObject({ actorId: 'second', category: 'auth', page: '1' })
  await assertFits(page)
  await page.screenshot({
    path: `test-results/login-history-${test.info().project.name}.png`,
    animations: 'disabled',
  })
  api.role = 'admin'
  await page.reload()
  await expect(open).toBeVisible()
  await expect(row.getByText(/有效会话/)).toHaveCount(0)
  await open.click()
  await expect(dialog.getByText('记录 1', { exact: true })).toBeVisible()
  await expect(dialog.getByText('登录记录', { exact: true })).toHaveCount(0)
})
