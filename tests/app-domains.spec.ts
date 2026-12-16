import { test, expect } from './fixtures.ts'
import { activateControl, waitForDialog } from './helpers.ts'
import { admin, date } from './data.ts'

for (const role of ['superadmin', 'user'] as const) {
  test('应用域名管理 ' + role, async ({ page, api, hasTouch }) => {
    api.role = role
    const id = '0c2d84bb-15a1-492b-938a-83282600c112'
    const url = 'https://stack-nest--app-ai.example.org/'
    const path = '/api/apps/' + id
    const view = {
      app: {
        id,
        url,
        slug: 'ai',
        name: '示例',
        ownerId: admin.id,
        ownerEmail: admin.email,
        port: 3000,
        envKeys: [],
        status: 'empty',
        generation: 1,
        updatedAt: date,
        createdAt: date,
        image: '',
        memoryMiB: 128,
        cpus: 0.5,
      },
      available: true,
      limits: {},
    }
    const rules = [{ id: 'one', pattern: 'ai' }]
    await page.route('**' + path, (r) => r.fulfill({ json: view }))
    await page.route('**' + path + '/domains', async (route) => {
      if (route.request().method() === 'GET')
        return route.fulfill({
          json: { domains: rules, canManage: role === 'superadmin', suffix: 'example.org' },
        })
      const { pattern } = route.request().postDataJSON()
      if (pattern === 'ai') return route.fulfill({ status: 409, json: { error: '域名已绑定' } })
      expect(pattern).toBe('ai-*')
      const domain = { pattern, id: 'two' }
      rules.push(domain)
      return route.fulfill({ json: domain })
    })
    await page.route('**' + path + '/domains/two', async (route) => {
      expect(route.request().method()).toBe('DELETE')
      return route.fulfill({ json: rules.pop() })
    })
    await page.goto('/apps/' + id)
    await activateControl(page.getByRole('button', { name: '域名管理' }), hasTouch)
    const modal = page.getByRole('dialog')
    await waitForDialog(modal)
    await expect(modal).toContainText(url)
    await expect(modal).toContainText('ai.example.org')
    const input = modal.getByLabel('添加域名')
    if (role === 'user') {
      await expect(input).toHaveCount(0)
      await expect(modal.getByRole('button', { name: '解除' })).toHaveCount(0)
      return
    }
    await input.fill('ai')
    const add = modal.getByRole('button', { name: /绑\s*定/ })
    await activateControl(add, hasTouch)
    await expect(modal.getByRole('alert')).toContainText('域名已绑定')
    await expect(input).toHaveValue('ai')
    await input.fill('AI-*')
    await activateControl(add, hasTouch)
    await expect(input).toHaveValue('')
    await expect(modal).toContainText('ai-*.example.org')
    expect(await modal.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThan(2)
    await activateControl(modal.getByRole('button', { name: /解\s*除/ }).last(), hasTouch)
    await expect(modal).toContainText('所有匹配该前缀的用户地址')
    await activateControl(modal.getByRole('button', { name: '确认解除' }), hasTouch)
    await expect(modal).not.toContainText('ai-*.example.org')
    expect(rules).toEqual([{ id: 'one', pattern: 'ai' }])
  })
}
