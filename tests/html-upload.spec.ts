import { createHash } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { test, expect } from './fixtures.ts'
import { activateControl, waitForDialog } from './helpers.ts'

const content = Buffer.from('<!doctype html><h1>你好</h1>')
const file = { name: '我的页面.HTM', mimeType: 'text/html', buffer: content }

// checkPickerTypes 检查传给系统选择器的扩展名和 MIME，避免手机将合法文件置灰。
async function checkPickerTypes(input: Locator) {
  const accept = (await input.getAttribute('accept'))?.split(',') ?? []
  expect(accept).toEqual(
    expect.arrayContaining([
      '.zip',
      '.rar',
      '.html',
      '.htm',
      'text/html',
      'application/zip',
      'application/vnd.rar',
      'application/x-rar-compressed',
    ]),
  )
}

// openUpdate 从项目列表打开更新弹窗，等待触屏操作区域稳定。
async function openUpdate(page: Page, hasTouch: boolean) {
  const update = page.locator('#projects article').getByRole('button', { name: /^更\s*新$/ })
  await activateControl(update, hasTouch)
  const dialog = page.getByRole('dialog')
  await waitForDialog(dialog)
  return dialog
}

// openPicker 验证点按上传区域确实打开系统文件选择器。
async function openPicker(page: Page, dialog: Locator, hasTouch: boolean) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    activateControl(dialog.getByText(/^选择或拖入(?:新的)? HTML/), hasTouch),
  ])
  expect(chooser.isMultiple()).toBe(false)
  return chooser
}

// 单 HTML 创建使用原文件名及真实内容哈希，拒绝不支持的扩展名。
test('单 HTML 创建项目并进入预览流程', async ({ page, api, hasTouch }) => {
  await page.goto('/projects')
  await activateControl(page.getByRole('button', { name: '＋ 部署静态项目' }), hasTouch)
  const dialog = page.getByRole('dialog')
  await waitForDialog(dialog)
  await dialog.getByRole('textbox', { name: '项目名称', exact: true }).fill('单页演示')
  await dialog.getByRole('textbox', { name: 'Slug（可选）', exact: true }).fill('single-page')
  const input = dialog.locator('input[type=file]')
  await checkPickerTypes(input)
  await input.setInputFiles({ ...file, name: 'page.html.exe' })
  await expect(dialog.getByText('请选择 ZIP、RAR 或 HTML 文件')).toBeVisible()
  const chooser = await openPicker(page, dialog, hasTouch)
  await chooser.setFiles(file)
  await activateControl(dialog.getByRole('button', { name: '创建待发布版', exact: true }), hasTouch)
  await expect(dialog).not.toBeVisible()
  await expect(page).toHaveURL(/\/projects\/single-page\/versions$/)
  await expect(page.getByRole('article', { name: '待发布版', exact: true })).toContainText(
    file.name,
  )
  expect(api.requests.find((request) => request.path === '/api/uploads')?.body).toMatchObject({
    kind: 'create',
    fileName: file.name,
    size: content.length,
    preview: true,
    sha256: createHash('sha256').update(content).digest('hex'),
  })
})

// 单 HTML 更新中断后仍能从浏览器恢复记录，重选原文件后继续同一上传。
test('单 HTML 更新可暂停并在刷新后继续', async ({ page, api, hasTouch }) => {
  api.uploads.failOffset = 0
  await page.goto('/projects')
  let dialog = await openUpdate(page, hasTouch)
  await checkPickerTypes(dialog.locator('input[type=file]'))
  await dialog.locator('input[type=file]').setInputFiles(file)
  await activateControl(dialog.getByRole('button', { name: '上传待发布版', exact: true }), hasTouch)
  await expect(dialog.getByText(/连接暂时中断/)).toBeVisible()
  await activateControl(dialog.getByRole('button', { name: '暂停上传', exact: true }), hasTouch)
  const id = [...api.uploads.records.keys()][0]
  await page.reload()
  await expect(page.getByText(file.name, { exact: false }).first()).toBeVisible()
  api.uploads.failOffset = null
  dialog = await openUpdate(page, hasTouch)
  await checkPickerTypes(dialog.locator('input[type=file]'))
  await dialog.locator('input[type=file]').setInputFiles(file)
  await activateControl(dialog.getByRole('button', { name: '上传待发布版', exact: true }), hasTouch)
  await expect(dialog).not.toBeVisible()
  expect([...api.uploads.records.keys()]).toEqual([id])
  expect(api.uploads.publishCount).toBe(1)
  expect(api.projects[0].draft?.fileName).toBe(file.name)
})

// 压缩包没有默认入口时，单个候选也必须经过明确确认，且不重复传输文件。
test('压缩包单个 HTML 候选需要明确确认首页', async ({ page, api, hasTouch }) => {
  api.uploads.entryCandidates = ['首页.html']
  await page.goto('/projects')
  await activateControl(page.getByRole('button', { name: '＋ 部署静态项目' }), hasTouch)
  const dialog = page.getByRole('dialog')
  await waitForDialog(dialog)
  await dialog.getByRole('textbox', { name: '项目名称', exact: true }).fill('候选首页')
  await dialog.getByRole('textbox', { name: 'Slug（可选）', exact: true }).fill('entry-required')
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'site.zip',
    mimeType: 'application/zip',
    buffer: content,
  })
  await activateControl(dialog.getByRole('button', { name: '创建待发布版', exact: true }), hasTouch)
  await expect(dialog.getByText('请选择压缩包首页')).toBeVisible()
  await expect(dialog.getByText('当前只有一个 HTML 候选')).toBeVisible()
  await expect(dialog.getByRole('button', { name: '确认首页并继续', exact: true })).toBeEnabled()
  expect(api.uploads.publishCount).toBe(0)
  expect(api.requests.filter((request) => request.method === 'PATCH')).toHaveLength(1)
  await activateControl(
    dialog.getByRole('button', { name: '确认首页并继续', exact: true }),
    hasTouch,
  )
  await expect(dialog).not.toBeVisible()
  expect(api.uploads.publishCount).toBe(1)
  expect(api.uploads.completionEntries).toEqual(['', '首页.html'])
  expect(api.requests.filter((request) => request.method === 'PATCH')).toHaveLength(1)
})

// 多个候选支持搜索，完成请求丢失时仍复用同一候选和同一上传会话。
test('多个 HTML 候选可搜索选择并幂等重试', async ({ page, api, hasTouch }) => {
  api.uploads.entryCandidates = [
    ...Array.from({ length: 300 }, (_, i) => `docs/${i}.html`),
    '子目录/关于.htm',
  ]
  api.uploads.dropCompletionOnce = true
  await page.goto('/projects')
  const dialog = await openUpdate(page, hasTouch)
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'candidate.zip',
    mimeType: 'application/zip',
    buffer: content,
  })
  await activateControl(dialog.getByRole('button', { name: '上传待发布版', exact: true }), hasTouch)
  await expect(dialog.getByText('请选择压缩包首页')).toBeVisible()
  const select = dialog.getByRole('combobox', { name: '首页文件' })
  await select.click()
  await select.fill('关于')
  await page.getByText('子目录/关于.htm', { exact: true }).last().click()
  const before = api.requests.length
  await activateControl(
    dialog.getByRole('button', { name: '确认首页并继续', exact: true }),
    hasTouch,
  )
  await expect(dialog).not.toBeVisible()
  expect(api.uploads.publishCount).toBe(1)
  expect(api.uploads.completionEntries).toEqual(['', '子目录/关于.htm', '子目录/关于.htm'])
  expect(api.requests.slice(before).filter((request) => request.method === 'PATCH')).toHaveLength(0)
  expect(api.projects[0].draft?.fileName).toBe('candidate.zip')
})

test('压缩包没有 HTML 候选时返回真正失败', async ({ page, api, hasTouch }) => {
  api.uploads.noEntryCandidates = true
  await page.goto('/projects')
  const dialog = await openUpdate(page, hasTouch)
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'no-entry.zip',
    mimeType: 'application/zip',
    buffer: content,
  })
  await activateControl(dialog.getByRole('button', { name: '上传待发布版', exact: true }), hasTouch)
  await expect(dialog.getByText('压缩包中没有可用的 HTML 首页')).toBeVisible()
  await expect(dialog.getByText('请选择压缩包首页')).not.toBeVisible()
  expect(api.uploads.publishCount).toBe(0)
  await expect(dialog.getByRole('button', { name: '放弃本次上传', exact: true })).toBeVisible()
})

// 文件提供器未声明 MIME 时仍按文件名接受 HTML，避免误伤手机保存的文档。
test('手机文件缺少 MIME 时仍可通过选择按钮上传 HTML', async ({ page, api, hasTouch }) => {
  await page.goto('/projects')
  const dialog = await openUpdate(page, hasTouch)
  const chooser = await openPicker(page, dialog, hasTouch)
  await chooser.setFiles({ ...file, name: '手机保存的报告.html', mimeType: '' })
  await activateControl(dialog.getByRole('button', { name: '上传待发布版', exact: true }), hasTouch)
  await expect(dialog).not.toBeVisible()
  expect(api.projects[0].draft?.fileName).toBe('手机保存的报告.html')
})
