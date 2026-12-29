# 浏览器回归

在 `web/` 使用 Node.js 24 和项目指定的 pnpm。

## 运行

```bash
pnpm install --frozen-lockfile
pnpm exec playwright install chromium webkit
pnpm check
```

Linux 安装系统依赖时用 `pnpm exec playwright install --with-deps chromium webkit`。Playwright 更新后重新安装浏览器。

检查包含类型、Lint、构建和桌面 / 手机回归，失败即停止。Chrome 覆盖完整用例，iPhone 配置使用 WebKit 检查登录、HTML 上传、弱网恢复、项目详情刷新、主题和 Docker 表单与排障弹窗。测试服务监听 `127.0.0.1:4175`，无需真实后端、数据库或邮箱。

只运行一部分：

```bash
pnpm test:e2e --project=mobile
pnpm test:e2e --project=iphone
pnpm test:e2e tests/projects.spec.ts
```

## 范围

| 场景 | 重点                                                                                                                                                  |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 上传 | 单 HTML / 压缩包、暂停续传、响应丢失、分片与版本冲突                                                                                                  |
| 项目 | 外部上传后切回后台、草稿预览、发布确认、回退及编辑冲突                                                                                                |
| 应用 | 导入 docker run、检查镜像、多个数据目录、启动参数、镜像地址与镜像包、分片续传、沿用镜像、镜像回退确认及冲突、部署阶段、资源、域名绑定、日志和失败提示 |
| 部署 | 应用 Token 镜像来源授权、旧凭据兼容、AI 部署说明与静态项目预览权限                                                                                    |
| 权限 | 入口、邮箱邀请、超管授权与撤销、角色冲突、成员操作和登录记录                                                                                          |
| 布局 | 窄屏、弹窗、主题和外观持久化                                                                                                                          |
| 运维 | 日志筛选、备份、空间明细、镜像清理、网络和实例预算                                                                                                    |

常规回归的 API 由 tests/fixtures.ts 模拟，未知接口或外部请求使测试失败。不会发邮件或修改线上数据。

WebKit 与设备模拟不能替代真实 iPhone 的系统文件选择器、输入法和前后台切换；这些仍需实机抽查。

例如故意丢弃分片响应，再检查浏览器查询服务端进度后继续，避免重复上传或发布。

发布镜像时还会运行 `scripts/release-smoke.ts`，通过真实 Nginx、Go、PostgreSQL 和临时 SMTP 收件箱，验证邮件登录、空项目创建、分片上传、单 HTML、预览、发布、更新及回退。Docker 应用回归通过 CLI 检查并上传镜像包，验证持久化数据、失败恢复和按镜像 ID 回退。由后端 `deploy/check_release.py` 创建和清理隔离容器，命令见[发布指南](https://github.com/zby909/stack-nest-server/blob/main/docs/architecture/RELEASING.md)。生产邮箱、DNS 和 HTTPS 仍需部署后验收。

## 文档截图

运行 `pnpm screenshots`，从[交互视觉稿](../stacknest-html-design-neutral/README.md)生成桌面、手机和深色截图。Visual previews 工作流为拉取请求提供可下载的离线图册，合入 `main` 后自动更新 `docs/images/` 中有变化的截图。

## 报告

```bash
pnpm exec playwright show-report
```

报告在 `playwright-report/`，截图和轨迹在 `test-results/`。默认不自动重试。

GitHub Actions 执行同一套检查，失败报告保留 7 天。[后端集成测试](https://github.com/zby909/stack-nest-server/blob/main/docs/architecture/DEVELOPMENT.md#检查与测试)
