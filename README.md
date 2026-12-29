<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/stacknest-banner-dark.svg">
    <img src="docs/images/stacknest-banner.svg" alt="StackNest — Your projects. Your server." width="1280">
  </picture>

  <p><strong>StackNest 管理界面，支持桌面和手机。</strong></p>

  <p>
    <a href="https://github.com/zby909/stack-nest-server/blob/main/docs/deployment/INSTALL_RELEASE.md"><strong>部署完整平台 →</strong></a> ·
    <a href="docs/README.md">前端文档</a> ·
    <a href="https://github.com/zby909/stack-nest-server/blob/main/docs/usage/README.md">使用指南</a> ·
    <a href="https://github.com/zby909/stack-nest-server">Server 仓库</a>
  </p>

  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-2563eb?style=flat-square" alt="Apache-2.0 license"></a>
    <a href="package.json"><img src="https://img.shields.io/badge/UI-React-149eca?style=flat-square&amp;logo=react&amp;logoColor=white" alt="React UI"></a>
    <a href="tsconfig.app.json"><img src="https://img.shields.io/badge/code-TypeScript-3178c6?style=flat-square&amp;logo=typescript&amp;logoColor=white" alt="TypeScript"></a>
    <a href="https://github.com/zby909/stack-nest-web/actions/workflows/check.yml"><img src="https://github.com/zby909/stack-nest-web/actions/workflows/check.yml/badge.svg" alt="Web checks"></a>
  </p>
</div>

## 从上传到发布

上传单个 HTML 或静态压缩包，先看独立预览，再确认发布。断点续传、版本回退和空间统计都在项目中完成。

![静态项目管理界面](docs/images/projects-desktop.png)

## 让应用运行起来

可以先创建空应用，再为每个自动部署 Token 选择允许的来源，支持本地镜像包、仓库镜像或两者。默认只更新镜像，单独勾选「允许修改应用配置」后可随部署提交私有 JSON 补丁。应用详情可管理环境变量、启停与日志，查看健康状态和 CPU、内存、磁盘用量。

应用有上一版可用镜像时，在「更多 → 部署记录」中点「回退到此镜像」。确认前核对镜像标识和数据兼容性。切换时服务会短暂中断，沿用当前运行配置，持久化文件和数据库不会回退。

![Docker 应用与运行状态](docs/images/docker-desktop.png)

<details>
  <summary><strong>📱 手机布局 · 🌙 深色主题与平台诊断</strong></summary>
  <br>
  <p align="center"><img src="docs/images/projects-mobile.png" alt="手机上的项目列表" width="320"></p>
  <img src="docs/images/system-desktop.png" alt="深色主题下的服务器状态与平台诊断">
</details>

截图来自使用示例数据的实际管理台。查看全部页面或在本机切换主题、查看应用详情，见[界面预览](stacknest-html-design-neutral/README.md)。

## 本地开发

准备 **Node.js 24** 和 `package.json` 指定的 pnpm，先启动 [Go API 与开发数据库](https://github.com/zby909/stack-nest-server/blob/main/docs/architecture/DEVELOPMENT.md)。

```bash
pnpm install --frozen-lockfile
pnpm dev
```

访问 `http://localhost:5173`。Vite 将 API 和静态预览请求交给本地 Go。[开发说明](docs/DEVELOPMENT.md)

## 检查与构建

```bash
pnpm exec playwright install chromium webkit
pnpm check
pnpm build
```

`pnpm check` 包含类型检查、Lint，以及 Chrome 和 iPhone / WebKit 浏览器回归。构建输出为 `dist/`，生产由平台 Nginx 提供。[测试说明](docs/TESTING.md) · [构建配置](docs/DEPLOYMENT.md)

## 技术与协作

**React · TypeScript · Vite · Tailwind CSS 4 · Ant Design · Axios**

- 功能建议与整体设计在 [Server Issues](https://github.com/zby909/stack-nest-server/issues)讨论；界面改动见 [贡献指南](CONTRIBUTING.md)。
- 组件分工、前后端连接与维护方式见 [架构说明](https://github.com/zby909/stack-nest-server/blob/main/docs/architecture/README.md)。

Copyright 2026 zby909 and StackNest contributors. 使用 [Apache-2.0](LICENSE) 许可，第三方内容保留原许可，见 [NOTICE](NOTICE)。
