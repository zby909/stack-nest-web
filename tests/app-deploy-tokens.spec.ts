import type { Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { archivePath, expect, test } from './fixtures.ts'
import { activateControl, assertFits, waitForDialog } from './helpers.ts'
import type { DeployToken, ImageSource } from '../src/types/deployToken.ts'

const appId = '0c2d84bb-15a1-492b-938a-83282600c112'
const secret = `snd_${'r'.repeat(43)}`
const registryImage = 'example/demo:v1'
const archiveImage = `upload://${appId}/demo.tar`

// appToken 模拟不同版本返回的权限元数据，列表中不含明文。
function appToken(
  name: string,
  scope: Pick<DeployToken, 'imageSource' | 'canUploadImage' | 'canConfigure'>,
): DeployToken {
  return {
    id: name,
    name,
    canPublish: false,
    ...scope,
    createdAt: '2026-11-04T00:00:00Z',
    expiresAt: '2099-01-01T00:00:00Z',
    lastUsedAt: null,
    createdBy: 'owner@example.com',
  }
}

// mockAppTokens 保留创建时的实际请求体，刷新后再从列表读取来源。
async function mockAppTokens(page: Page, image: string, tokens: DeployToken[] = []) {
  const inputs: {
    name: string
    expiresInDays: number
    imageSource: ImageSource
    canConfigure?: boolean
  }[] = []
  await page.route('**/api/apps/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === `/api/apps/${appId}`) {
      return route.fulfill({
        json: {
          app: {
            id: appId,
            name: 'CI 示例应用',
            slug: 'demo',
            image,
            hasRegistry: image === registryImage,
            port: 3000,
            generation: 1,
            status: image ? 'ready' : 'empty',
          },
          available: true,
          limits: { maxApps: 3, totalMemoryMiB: 768 },
        },
      })
    }
    if (!path.startsWith(`/api/apps/${appId}/deploy-tokens`)) return route.fallback()
    if (route.request().method() === 'POST') {
      const input = route.request().postDataJSON() as (typeof inputs)[number]
      inputs.push(input)
      const token = appToken(input.name, {
        imageSource: input.imageSource,
        canConfigure: input.canConfigure,
      })
      tokens = [token, ...tokens]
      return route.fulfill({ status: 201, json: { token, secret } })
    }
    if (route.request().method() === 'DELETE') {
      tokens = []
      return route.fulfill({ status: 204 })
    }
    return route.fulfill({ json: { tokens } })
  })
  await page.goto(`/apps/${appId}/automation`)
  return inputs
}

test('应用自动部署明确授权，一次性展示凭据并支持撤销与刷新深链接', async ({ page }) => {
  const inputs = await mockAppTokens(page, registryImage)
  await expect(page.getByRole('heading', { name: 'CI 示例应用 · 自动部署' })).toBeVisible()
  await expect(page.getByRole('link', { name: /命令行与 GitHub Actions 教程/ })).toHaveAttribute(
    'href',
    'https://github.com/zby909/stack-nest-server/blob/main/docs/usage/DOCKER_AUTOMATION.md',
  )
  await page.route('**/api/deploy-tools/skill', async (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/zip',
      body: await readFile(archivePath),
    }),
  )
  await page.getByRole('button', { name: '交给 AI 部署' }).click()
  const ai = page.getByRole('dialog', { name: '交给 AI 部署' })
  await expect(ai.getByText(/Skill 会预填已配置的管理端地址，不含 Token/)).toBeVisible()
  const instructions = await ai.getByRole('textbox', { name: 'AI 部署说明' }).inputValue()
  expect(instructions).toContain(`应用 ID：${appId}`)
  expect(instructions).toContain('app status')
  expect(instructions).toContain('canConfigure')
  expect(instructions).toContain('--config-file')
  expect(instructions).toContain('app deploy --image')
  expect(instructions).toContain('同一仓库')
  expect(instructions).not.toContain('暂不正式发布')
  expect(instructions).not.toContain(secret)
  await expect(ai.getByText('让 AI 更新镜像，直接部署正式应用并等待健康检查结果。')).toBeVisible()
  await ai.getByText('本地镜像包', { exact: true }).click()
  await expect(ai.getByLabel('AI 部署说明')).toHaveValue(/app deploy --file/)
  await expect(ai.getByLabel('AI 部署说明')).not.toHaveValue(/--image/)
  await expect(ai).toContainText('清除已保存的拉取凭据')
  await assertFits(page)
  const downloading = page.waitForEvent('download')
  await ai.getByRole('button', { name: '下载 Skill' }).click()
  expect((await downloading).suggestedFilename()).toBe('stacknest-deploy-skill.zip')
  await ai
    .getByRole('button', { name: /^关\s*闭$/ })
    .last()
    .click()
  await expect(ai).toBeHidden()
  expect(inputs).toHaveLength(0)
  await page.getByRole('button', { name: '创建部署 Token' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('radio', { name: '仓库镜像' })).toBeChecked()
  await expect(dialog).toContainText('同一仓库')
  await expect(dialog.getByRole('checkbox', { name: '允许修改应用配置' })).not.toBeChecked()
  await expect(dialog).toContainText('读取自身运行环境')
  await expect(dialog.getByRole('checkbox', { name: '允许更新正式应用' })).not.toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: '允许正式发布', exact: true })).toHaveCount(0)
  await dialog.getByLabel('用途名称').fill('GitHub Actions')
  await dialog.getByRole('button', { name: /^创\s*建$/ }).click()
  await expect(dialog.getByText('请确认允许更新正式应用', { exact: true })).toBeVisible()
  expect(inputs).toHaveLength(0)
  await dialog.getByRole('checkbox', { name: '允许更新正式应用' }).check()
  await dialog.getByRole('button', { name: /^创\s*建$/ }).click()
  await expect(dialog.getByRole('textbox', { name: '部署 Token' })).toHaveValue(secret)
  expect(inputs).toEqual([{ name: 'GitHub Actions', expiresInDays: 30, imageSource: 'registry' }])
  expect(
    await page.evaluate(() =>
      JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }),
    ),
  ).not.toContain(secret)
  await assertFits(page)
  await dialog.getByRole('button', { name: '已保存，关闭' }).click()
  await page
    .getByRole('dialog')
    .filter({ hasText: '已保存部署 Token？' })
    .getByRole('button', { name: '已保存，关闭' })
    .click()
  await page.reload()
  await expect(page.getByText('仅仓库镜像', { exact: true })).toBeVisible()
  await expect(page.getByRole('textbox', { name: '部署 Token' })).toHaveCount(0)
  await page.getByRole('button', { name: /^撤\s*销$/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: '撤销 Token' }).click()
  await expect(page.getByText('还没有部署 Token')).toBeVisible()
  await assertFits(page)
})

for (const scenario of [
  { image: '', option: '仓库镜像', source: 'registry', tag: '仅仓库镜像' },
  { image: archiveImage, option: '两者均可', source: 'both', tag: '镜像包 + 仓库镜像' },
  { image: registryImage, option: '本地镜像包', source: 'archive', tag: '仅本地镜像包' },
]) {
  test(`应用 Token 可明确授权${scenario.option}，刷新后保留权限`, async ({ page, hasTouch }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    const inputs = await mockAppTokens(page, scenario.image)
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    const registry = scenario.image === registryImage
    await activateControl(page.getByRole('button', { name: '创建部署 Token' }), hasTouch)
    const dialog = page.getByRole('dialog')
    await waitForDialog(dialog)
    await expect(
      dialog.getByRole('radio', { name: registry ? '仓库镜像' : '本地镜像包' }),
    ).toBeChecked()
    await activateControl(dialog.getByText(scenario.option, { exact: true }), hasTouch)
    await expect(dialog.getByRole('radio', { name: scenario.option })).toBeChecked()
    await expect(dialog).toContainText(registry ? '清除已保存的拉取凭据' : '首次指定公开仓库镜像')
    if (scenario.source !== 'archive') await expect(dialog).toContainText('--image')
    if (scenario.source !== 'registry') await expect(dialog).toContainText('--file')
    await assertFits(page)
    await dialog.getByLabel('用途名称').fill('CI')
    const canConfigure = dialog.getByRole('checkbox', { name: '允许修改应用配置' })
    await expect(canConfigure).not.toBeChecked()
    await canConfigure.check()
    await dialog.getByRole('checkbox', { name: '允许更新正式应用' }).check()
    await activateControl(dialog.getByRole('button', { name: /^创\s*建$/ }), hasTouch)
    await expect(dialog.getByLabel('部署 Token', { exact: true })).toHaveValue(secret)
    expect(inputs).toEqual([
      { name: 'CI', expiresInDays: 30, imageSource: scenario.source, canConfigure: true },
    ])
    const tag = page.getByText(scenario.tag, { exact: true })
    await expect(tag).toBeVisible()
    await page.reload()
    await expect(tag).toBeVisible()
    await expect(page.getByText('可修改应用配置', { exact: true })).toBeVisible()
    await expect(page.getByText('与当前镜像来源不匹配')).toHaveCount(0)
    await activateControl(page.getByRole('button', { name: '创建部署 Token' }), hasTouch)
    await expect(dialog.getByRole('checkbox', { name: '允许修改应用配置' })).not.toBeChecked()
    await assertFits(page)
  })
}

test('仅旧版 Token 按 canUploadImage 与当前来源判断是否匹配', async ({ page }) => {
  await mockAppTokens(page, registryImage, [
    appToken('旧上传', { canUploadImage: true }),
    appToken('旧仓库', {}),
    appToken('新上传', { imageSource: 'archive', canUploadImage: true }),
    appToken('双来源', { imageSource: 'both', canUploadImage: true }),
  ])
  const rows = page.getByRole('region', { name: '应用自动部署' }).getByRole('listitem')
  await expect(rows.filter({ hasText: '仅更新镜像' })).toHaveCount(4)
  await expect(rows.filter({ hasText: '旧上传' })).toContainText('镜像包')
  await expect(rows.filter({ hasText: '旧仓库' })).toContainText('更新镜像')
  await expect(rows.filter({ hasText: '新上传' })).toContainText('仅本地镜像包')
  await expect(rows.filter({ hasText: '双来源' })).toContainText('镜像包 + 仓库镜像')
  await expect(rows.filter({ hasText: '与当前镜像来源不匹配' })).toHaveCount(1)
  await expect(rows.filter({ hasText: '旧上传' })).toContainText('与当前镜像来源不匹配')
  await assertFits(page)
})
