import { test, expect } from './fixtures.ts'
import { date } from './data.ts'

// 空项目留在设置页时，CLI 创建和替换的预览都应自动出现在后台。
test('进入版本或切回窗口可看到外部上传的预览', async ({ page, api }) => {
  const project = api.projects[0]
  project.status = 'draft'
  project.deployments = []
  const path = `/api/projects/${project.slug}`
  const reads = () => api.requests.filter((request) => request.path === path).length
  await page.goto(`/projects/${project.slug}/settings`)
  await expect(page.getByText('待首次上传', { exact: true })).toBeVisible()
  project.draft = { id: 'first', status: 'draft', fileName: 'first.html', createdAt: date }
  await page
    .getByRole('navigation', { name: '项目详情' })
    .getByRole('link', { name: '版本' })
    .click()
  const draft = page.getByRole('article', { name: '待发布版' })
  await expect(draft.getByRole('heading', { name: 'first.html' })).toBeVisible()
  const before = reads()
  project.draft = { ...project.draft, id: 'replacement', fileName: 'replacement.html' }
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
  })
  await expect(draft.getByRole('heading', { name: 'replacement.html' })).toBeVisible()
  expect(reads()).toBe(before + 1)
})

// 暂时断网保留页面，重新读取发现项目已删除时移除旧内容。
test('切回后台区分网络失败和项目失效', async ({ page, api }) => {
  const project = api.projects[0]
  const path = `/api/projects/${project.slug}`
  await page.goto(`/projects/${project.slug}/versions`)
  const title = page.getByRole('heading', { name: project.name })
  await expect(title).toBeVisible()
  await page.route(
    '**' + path,
    (route) => route.fulfill({ status: 503, json: { error: '暂时离线' } }),
    { times: 1 },
  )
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('暂时离线')
  await expect(title).toBeVisible()
  api.projects = []
  await alert.getByRole('button', { name: /^重\s*试$/ }).click()
  await expect(alert).toContainText('项目不存在')
  await expect(title).not.toBeVisible()
})
