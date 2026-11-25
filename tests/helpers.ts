import type { Locator, Page } from '@playwright/test'
import { expect } from './fixtures.ts'

// activateControl 按设备使用真实点按或鼠标点击。
export function activateControl(control: Locator, hasTouch: boolean) {
  return hasTouch ? control.tap() : control.click()
}

// waitForDialog 等弹窗的缩放动画结束，避免触屏坐标随面板移动。
export async function waitForDialog(dialog: Locator) {
  await expect(dialog).toBeVisible()
  await expect(dialog).not.toHaveClass(/\bant-zoom-(?:appear|enter)(?:-\w+)?\b/)
}

// waitForMenu 等菜单定位完成，供鼠标与触屏共用。
export async function waitForMenu(page: Page) {
  await expect(page.locator('.ant-dropdown:visible')).not.toHaveClass(
    /\bant-slide-\w+-(?:appear|enter)(?:-\w+)?\b/,
  )
}

// openMenu 使用实际项目菜单打开弹窗，兼容触屏与桌面。
export async function openMenu(page: Page, label: string) {
  await page
    .getByRole('button', { name: /^更多操作：/ })
    .first()
    .click()
  const item = page.getByRole('menuitem', { name: label, exact: true })
  await expect(item).toBeVisible()
  await waitForMenu(page)
  await item.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  return dialog
}

// selectOption 等待浮层就位，按设备点选，并确认选项已显示在控件中。
export async function selectOption(page: Page, name: string, label: string, hasTouch: boolean) {
  const combo = page.getByRole('combobox', { name, exact: true })
  await activateControl(combo, hasTouch)
  await expect(combo).toHaveAttribute('aria-expanded', 'true')
  const listId = await combo.getAttribute('aria-controls')
  if (!listId) throw new Error(`下拉框未关联选项列表：${name}`)
  const dropdown = page.locator('.ant-select-dropdown').filter({
    has: page.locator(`[id=${JSON.stringify(listId)}]`),
  })
  await expect(dropdown).toBeVisible()
  await expect(dropdown).not.toHaveClass(/\bant-slide-\w+-(?:appear|enter)(?:-\w+)?\b/)
  await activateControl(dropdown.getByText(label, { exact: true }), hasTouch)
  await expect(combo).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('.ant-select').filter({ has: combo })).toContainText(label)
}

// openUsage 点按真实信息按钮，定位浮层内的版本统计。
export async function openUsage(page: Page, row: Locator) {
  await row.getByRole('button', { name: '查看版本空间详情' }).click()
  const details = page.locator('dl[aria-label="版本空间详情"]:visible')
  await expect(details).toBeVisible()
  return details
}

// chooseTheme 通过用户菜单选择外观，不直接改写存储或 DOM。
export async function chooseTheme(page: Page, label: string) {
  await page.getByRole('button', { name: /^切换主题/ }).click()
  const item = page.getByRole('menuitem', { name: label, exact: true })
  await expect(item).toBeVisible()
  await waitForMenu(page)
  await item.click()
  await expect(page.getByRole('button', { name: `切换主题，当前：${label}` })).toBeVisible()
}

// assertFits 检查页面和弹窗不会撑出水平滚动条。
export async function assertFits(page: Page) {
  const sizes = await page.evaluate(() => ({
    width: innerWidth,
    scroll: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }))
  expect(sizes.scroll).toBeLessThanOrEqual(sizes.width + 1)
  expect(sizes.body).toBeLessThanOrEqual(sizes.width + 1)
}

// navigate 验证可见菜单会改变路由，而非只切换页面内容。
export async function navigate(page: Page, label: string, path: string) {
  const link = page.locator('nav:visible').locator(`a[href="${path}"]`)
  await expect(link, `导航入口：${label}`).toBeVisible()
  await link.click()
  await expect(page).toHaveURL(new RegExp(`${path}$`))
}
