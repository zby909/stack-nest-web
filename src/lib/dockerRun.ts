/**
 * 仅供本次导入预览和确认填表使用。
 * env、cmd 和 entrypoint 可能包含敏感信息，禁止记录日志或持久化解析结果。
 * 预览时应隐藏环境变量值及启动参数，确认填表不得触发自动部署。
 */
export interface ParsedDockerRun {
  image: string
  port?: number
  dataPath?: string
  extraDataPaths?: string[]
  cmd?: string[]
  entrypoint?: string[]
  env: Record<string, string>
  memoryMiB?: number
  cpus?: number
  warnings: string[]
}

const MAX_INPUT_LENGTH = 64 * 1024
const MAX_ARGUMENTS = 2048
const MAX_DATA_PATHS = 8

const MIN_MEMORY_MIB = 64
const MAX_MEMORY_MIB = 16384
const MIN_CPUS = 0.1
const MAX_CPUS = 16

const DOCKER_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/
const ENV_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/

const SHORT_OPTIONS: Readonly<Record<string, string>> = {
  '-p': '--publish',
  '-e': '--env',
  '-v': '--volume',
  '-m': '--memory',
}

const VALUE_OPTIONS = new Set([
  '--publish',
  '--expose',
  '--env',
  '--volume',
  '--mount',
  '--memory',
  '--cpus',
  '--entrypoint',
  '--name',
  '--platform',
])

const REPEATABLE_OPTIONS = new Set(['--env', '--volume', '--mount'])

const UNSAFE_OPTIONS = new Set([
  '--privileged',
  '--cap-add',
  '--device',
  '--device-cgroup-rule',
  '--security-opt',
  '--network',
  '--net',
  '--pid',
  '--ipc',
  '--uts',
  '--userns',
  '--cgroupns',
  '--sysctl',
  '--runtime',
  '--gpus',
  '--group-add',
  '--volumes-from',
  '--volume-driver',
  '--add-host',
  '--link',
])

/**
 * 将单条命令拆成 argv，保留引号内空格、空参数和相邻引号片段。
 * 支持 Bash 反斜杠、PowerShell 反引号和 CMD 脱字符续行。
 * 不调用 shell，不展开变量、命令替换、通配符或宿主环境。
 */
function tokenize(text: string): string[] {
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('请粘贴一条完整的 docker run 命令。')
  }

  if (text.length > MAX_INPUT_LENGTH) {
    throw new Error('命令过长，最多支持 64 KiB 文本。')
  }

  const source = text.replace(/\r\n/g, '\n')

  if (source.includes('\0') || source.includes('\r')) {
    throw new Error('命令包含无效控制字符，请检查粘贴内容。')
  }

  const words: string[] = []
  const contentEnd = source.trimEnd().length

  let current = ''
  let quote: '' | "'" | '"' = ''
  let started = false
  let commandEnded = false

  /** 即使参数内容为空，也保留显式输入的空引号。 */
  function finishWord(): void {
    if (!started) return

    if (words.length >= MAX_ARGUMENTS) {
      throw new Error('命令参数过多，请精简后重试。')
    }

    words.push(current)
    current = ''
    started = false
  }

  for (let i = 0; i < source.length; i += 1) {
    const char = source.charAt(i)
    const next = source.charAt(i + 1)

    if (char.charCodeAt(0) < 32 && char !== '\n' && char !== '\t') {
      throw new Error('命令包含不支持的控制字符。')
    }

    // 单引号中的内容全部按字面量保留。
    if (quote === "'") {
      if (char === "'") {
        quote = ''
      } else {
        current += char
      }
      continue
    }

    if (!quote && (char === ' ' || char === '\t' || char === '\n')) {
      finishWord()

      if (char === '\n' && words.length > 0) {
        commandEnded = true
      }

      continue
    }

    if (commandEnded) {
      throw new Error(
        '只能导入一条命令。跨行时请在行尾使用反斜杠、PowerShell 反引号或 CMD 脱字符。',
      )
    }

    // 续行符与紧随的换行共同移除，不额外插入空格。
    const isContinuation =
      next === '\n' && (char === '\\' || char === '`' || (!quote && char === '^'))

    if (isContinuation) {
      if (i + 1 >= contentEnd) {
        throw new Error('续行符后缺少命令内容。')
      }

      i += 1
      continue
    }

    if (char === '\\') {
      if (!next) {
        throw new Error('命令末尾存在未完成的转义。')
      }

      started = true

      // 双引号内只转义 POSIX shell 规定的特殊字符。
      if (quote === '"' && !'\\$"`'.includes(next)) {
        current += '\\'
        continue
      }

      // 避免将未加引号的 Windows 路径误解析为命名卷。
      if (!quote && /[a-zA-Z0-9_]/.test(next)) {
        throw new Error('存在含义不明确的反斜杠。字面路径请使用单引号，宿主目录不能导入。')
      }

      current += next
      i += 1
      continue
    }

    if (char === '"') {
      quote = quote === '"' ? '' : '"'
      started = true
      continue
    }

    if (!quote && char === "'") {
      quote = "'"
      started = true
      continue
    }

    if (char === '$' || char === '`') {
      throw new Error('不支持变量展开或命令替换。需要保留字面内容时，请使用单引号。')
    }

    if (!quote) {
      if ('|&;<>(){}*?'.includes(char)) {
        throw new Error('不支持管道、重定向、命令组合或通配符。字面参数请使用引号。')
      }

      if (!started && (char === '#' || char === '~')) {
        throw new Error('不支持 shell 注释或用户目录展开。')
      }
    }

    started = true
    current += char
  }

  if (quote) {
    throw new Error('命令中的引号未闭合。')
  }

  finishWord()
  return words
}

/** 拆分长选项、等号赋值及 -p8080:80 等紧凑短选项。 */
function splitOption(word: string): [string, string | undefined] {
  const boundary = word.startsWith('--') ? word.indexOf('=') : Math.min(2, word.length)

  const rawName = boundary < 0 ? word : word.slice(0, boundary)
  const name = SHORT_OPTIONS[rawName] ?? rawName

  if (boundary < 0 || boundary === word.length) {
    return [name, undefined]
  }

  const offset = word.charAt(boundary) === '=' ? 1 : 0
  return [name, word.slice(boundary + offset)]
}

/** 检查常见镜像引用格式，拒绝宿主路径、URL 和内嵌仓库凭据。 */
function parseImage(value: string | undefined): string {
  if (!value) {
    throw new Error('缺少镜像名称，请检查 Docker 选项及其参数。')
  }

  if (value.length > 512) {
    throw new Error('镜像引用过长。')
  }

  const [reference = '', digest, ...extra] = value.split('@')

  if (extra.length > 0 || (digest !== undefined && !/^sha256:[a-f0-9]{64}$/i.test(digest))) {
    throw new Error('镜像摘要格式无效。请勿在镜像地址中包含用户名或密码。')
  }

  const lastSlash = reference.lastIndexOf('/')
  const lastColon = reference.lastIndexOf(':')
  const hasTag = lastColon > lastSlash
  const path = hasTag ? reference.slice(0, lastColon) : reference

  if (hasTag && !/^\w[\w.-]{0,127}$/.test(reference.slice(lastColon + 1))) {
    throw new Error('镜像标签格式无效。')
  }

  const parts = path.split('/')
  const first = parts[0] ?? ''

  // 带端口的仓库地址需要单独校验，避免与镜像标签混淆。
  if (parts.length > 1 && first.includes(':')) {
    const registry = /^(?:[a-z0-9][a-z0-9.-]*:\d{1,5}|\[[a-f0-9:]+\](?::\d{1,5})?)$/i

    if (!registry.test(first)) {
      throw new Error('镜像仓库地址格式无效。')
    }

    const port = /:(\d+)$/.exec(first)

    if (port && (Number(port[1]) < 1 || Number(port[1]) > 65535)) {
      throw new Error('镜像仓库端口必须在 1 至 65535 之间。')
    }

    parts.shift()
  }

  const repositoryPart = /^[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*$/i

  if (parts.some((part) => !repositoryPart.test(part))) {
    throw new Error('镜像名称格式无效，请使用仓库地址、镜像名称和可选标签。')
  }

  return value
}

/** 校验端口映射中的字面 IP 地址，不发起网络请求。 */
function isValidBindAddress(address: string): boolean {
  if (address.startsWith('[')) {
    try {
      // URL 构造器仅用于浏览器本地 IPv6 语法检查。
      return new URL(`http://${address}/`).hostname.startsWith('[')
    } catch {
      return false
    }
  }

  return address.split('.').every((part) => {
    const value = Number(part)
    return value >= 0 && value <= 255
  })
}

/**
 * 仅提取容器侧 TCP 端口。
 * 支持 80、8080:80、127.0.0.1:8080:80 和 [::1]:8080:80/tcp。
 */
function parsePort(value: string, exposeOnly: boolean): number {
  const pattern =
    /^(?:(?:(\d{1,3}(?:\.\d{1,3}){3}|\[[a-f0-9:.]+\]):)?(\d{0,5}):)?(\d{1,5})(?:\/tcp)?$/i

  const match = pattern.exec(value)

  if (!match) {
    throw new Error('仅支持单个 TCP 端口映射，不支持 UDP、端口范围或其他协议。')
  }

  const [, address, hostPort, containerPort] = match

  if (exposeOnly && hostPort !== undefined) {
    throw new Error('--expose 只能指定容器端口，不能包含宿主端口。')
  }

  if (address && !isValidBindAddress(address)) {
    throw new Error('端口映射中的宿主 IP 地址无效。')
  }

  if (hostPort && (Number(hostPort) < 1 || Number(hostPort) > 65535)) {
    throw new Error('宿主端口必须在 1 至 65535 之间。')
  }

  const port = Number(containerPort)

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('容器端口必须在 1 至 65535 之间。')
  }

  return port
}

/** 解析显式环境变量赋值，不读取宿主进程环境。 */
function addEnvironment(env: Record<string, string>, assignment: string): void {
  const separator = assignment.indexOf('=')

  if (separator < 1) {
    throw new Error('环境变量必须使用 KEY=VALUE 格式，不能从宿主环境自动读取。')
  }

  const key = assignment.slice(0, separator)

  if (!ENV_NAME.test(key)) {
    throw new Error('环境变量名只能包含字母、数字和下划线，且不能以数字开头。')
  }

  // 拒绝重复键和原型相关属性，避免覆盖原值或污染后续表单对象。
  if (key in env || key === 'prototype') {
    throw new Error('存在重复或保留的环境变量名，请检查后重试。')
  }

  // 仅在第一个等号处分割，保留空值及值中的其他等号。
  env[key] = assignment.slice(separator + 1)
}

/** 解析 -v 卷名:/容器路径[:rw]，拒绝宿主挂载和无法保留的模式。 */
function parseShortVolume(value: string): [string, string] {
  const [source = '', target = '', mode, ...extra] = value.split(':')

  if (!source || !target || extra.length > 0) {
    throw new Error('仅支持“命名卷:/容器绝对路径”格式，不能导入宿主目录或匿名卷。')
  }

  if (mode !== undefined && mode !== 'rw') {
    throw new Error('不支持只读卷、宿主目录、SELinux 标记或其他卷挂载模式。')
  }

  return [source, target]
}

/** 解析 --mount 的命名卷形式，逐项检查，拒绝未识别的挂载选项。 */
function parseMount(value: string): [string, string] {
  const fields = new Map<string, string>()

  for (const item of value.split(',')) {
    const separator = item.indexOf('=')

    if (separator < 1 || separator === item.length - 1) {
      throw new Error('--mount 仅支持命名卷的 type、source 和 target 参数。')
    }

    let key = item.slice(0, separator)
    const fieldValue = item.slice(separator + 1)

    if (key === 'src') key = 'source'
    if (key === 'dst' || key === 'destination') key = 'target'

    if (key === 'type' && fieldValue !== 'volume') {
      throw new Error('仅支持命名卷，禁止导入 bind 宿主挂载或其他挂载类型。')
    }

    if (!['type', 'source', 'target'].includes(key)) {
      throw new Error('包含不支持的 --mount 参数，无法保证原挂载权限和数据语义。')
    }

    if (fields.has(key)) {
      throw new Error('--mount 中存在重复参数。')
    }

    fields.set(key, fieldValue)
  }

  return [fields.get('source') ?? '', fields.get('target') ?? '']
}

/** 校验 Linux 容器绝对路径，避免路径穿越、歧义和危险系统目录。 */
function normalizeDataPath(rawPath: string): string {
  if (
    !rawPath.startsWith('/') ||
    rawPath.includes('//') ||
    rawPath.includes('\\') ||
    rawPath.includes(':') ||
    rawPath.includes('\n') ||
    rawPath.includes('\t')
  ) {
    throw new Error('持久化目录必须是规范的 Linux 容器绝对路径。')
  }

  const path = rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath

  if (
    !path ||
    path !== path.trim() ||
    path.split('/').some((part) => part === '.' || part === '..')
  ) {
    throw new Error('持久化目录不能是根目录，也不能包含相对路径片段。')
  }

  if (
    /^\/(?:proc|sys|dev)(?:\/|$)/.test(path) ||
    /^\/(?:var\/)?run\/docker\.sock(?:\/|$)/.test(path)
  ) {
    throw new Error('禁止将系统设备目录或 Docker 套接字作为持久化目录。')
  }

  return path
}

/** 按命令中的出现顺序保存目录，避免卷复用、重复及父子目录覆盖。 */
function addVolume(volumes: Map<string, string>, source: string, rawPath: string): void {
  if (!DOCKER_NAME.test(source)) {
    throw new Error('仅支持 Docker 命名卷，不能导入宿主绝对路径、相对路径或匿名卷。')
  }

  if (volumes.has(source)) {
    throw new Error('同一命名卷被挂载到多个位置，无法无损转换为独立持久化目录。')
  }

  if (volumes.size >= MAX_DATA_PATHS) {
    throw new Error('最多支持 1 个主目录和 7 个附加持久化目录。')
  }

  const path = normalizeDataPath(rawPath)

  for (const existing of volumes.values()) {
    if (path === existing) {
      throw new Error('持久化目录重复，请检查卷映射。')
    }

    if (path.startsWith(`${existing}/`) || existing.startsWith(`${path}/`)) {
      throw new Error('持久化目录不能相互嵌套。')
    }
  }

  volumes.set(source, path)
}

/** 按 Docker 的二进制内存单位换算为 MiB，拒绝静默取整或截断。 */
function parseMemoryMiB(value: string): number {
  const match = /^(\d+(?:\.\d{1,9})?|\.\d{1,9})(b|[kmg](?:i?b)?)?$/i.exec(value)

  if (!match) {
    throw new Error('内存格式无效，请使用 512m、1g 或 1.5g 等格式。')
  }

  let memoryMiB = Number(match[1])
  const unit = match[2]?.charAt(0).toLowerCase()

  if (unit === 'g') {
    memoryMiB *= 1024
  } else if (unit === 'k') {
    memoryMiB /= 1024
  } else if (unit !== 'm') {
    // Docker 未指定单位时按字节解释。
    memoryMiB /= 1024 ** 2
  }

  if (!Number.isFinite(memoryMiB) || !Number.isInteger(memoryMiB)) {
    throw new Error('内存必须能够精确换算为整数 MiB。')
  }

  if (memoryMiB < MIN_MEMORY_MIB || memoryMiB > MAX_MEMORY_MIB) {
    throw new Error('单应用内存必须在 64 至 16384 MiB 之间。')
  }

  return memoryMiB
}

/** 校验 CPU 核数硬边界，实际可用额度由表单结合服务端限制判断。 */
function parseCPUs(value: string): number {
  if (!/^(?:\d+(?:\.\d{1,9})?|\.\d{1,9})$/.test(value)) {
    throw new Error('CPU 核数格式无效，请使用 0.5、1 或 1.5 等格式。')
  }

  const cpus = Number(value)

  if (!Number.isFinite(cpus) || cpus < MIN_CPUS || cpus > MAX_CPUS) {
    throw new Error('单应用 CPU 必须在 0.1 至 16 核之间。')
  }

  return cpus
}

/** 对不支持的选项明确报错，不将用户输入或敏感参数拼接到错误消息中。 */
function rejectOption(name: string, position: number): never {
  if (UNSAFE_OPTIONS.has(name)) {
    throw new Error('禁止导入特权模式、额外系统权限、宿主设备、网络或命名空间配置。')
  }

  if (name === '--env-file') {
    throw new Error('不支持 --env-file，也不会读取本地文件。请手动填写环境变量。')
  }

  if (name === '--restart' || name === '--rm') {
    throw new Error('无法保留原命令的重启策略或自动删除行为，请移除相关选项后重试。')
  }

  if (name === '--publish-all' || name === '-P') {
    throw new Error('不支持自动发布所有端口，请明确指定一个 TCP 容器端口。')
  }

  if (name === '--interactive' || name === '--tty' || name === '-i' || name === '-t') {
    throw new Error('当前应用不支持交互式终端或 TTY，请移除相关选项。')
  }

  throw new Error(`命令第 ${position} 个参数是暂不支持的 Docker 选项，无法安全导入。`)
}

/**
 * 在浏览器内纯解析一条 docker run 命令。
 *
 * 不执行命令、不访问网络、不读取文件或宿主环境、不记录或持久化内容。
 * 仅返回显式提供的可映射字段，未提供的可选字段不会生成默认值。
 *
 * 支持常用短选项、长选项、等号赋值、命名卷、TCP 端口、
 * 环境变量、CPU、内存、Entrypoint 及镜像后的 Cmd 参数。
 *
 * 镜像后的所有参数均按 argv 原样保留，不隐式添加 shell。
 * 导入结果必须经用户预览确认后才能填表。
 */
export function parseDockerRun(text: string): ParsedDockerRun {
  const words = tokenize(text)

  let cursor = words[1] === 'container' ? 2 : 1

  if (!/^docker(?:\.exe)?$/i.test(words[0] ?? '') || words[cursor] !== 'run') {
    throw new Error('请输入以 docker run 或 docker container run 开头的命令。')
  }

  cursor += 1

  const result: ParsedDockerRun = {
    image: '',
    env: {},
    warnings: [],
  }

  const seen = new Set<string>()
  const volumes = new Map<string, string>()

  while (cursor < words.length) {
    let word = words[cursor] ?? ''

    // 镜像名出现后立即停止 Docker 选项解析。
    if (!word.startsWith('-')) break

    cursor += 1

    if (word === '--') break

    // 支持常见的 -dp、-de、-dv 和 -dm 组合短选项。
    const combinedDetach = /^-d[pevm]/.test(word)

    if (
      combinedDetach ||
      word === '-d' ||
      word === '--detach' ||
      word === '-d=true' ||
      word === '--detach=true'
    ) {
      if (seen.has('--detach')) {
        throw new Error('后台运行选项重复。')
      }

      seen.add('--detach')

      if (!combinedDetach) continue

      word = `-${word.slice(2)}`
    }

    const [name, inlineValue] = splitOption(word)

    // 使用白名单，任何未知选项均终止导入。
    if (!VALUE_OPTIONS.has(name)) {
      rejectOption(name, cursor)
    }

    if (seen.has(name) && !REPEATABLE_OPTIONS.has(name)) {
      throw new Error(`${name} 重复指定，无法确定应保留的配置。`)
    }

    seen.add(name)

    let value = inlineValue

    if (value === undefined) {
      value = words[cursor]
      cursor += 1
    }

    if (name === '--entrypoint' && value === '') {
      throw new Error('Docker 的空 Entrypoint 会清除镜像入口，无法等价转换为恢复镜像默认入口。')
    }

    if (!value || value.startsWith('-')) {
      throw new Error(`${name} 缺少有效参数，请检查命令格式。`)
    }

    switch (name) {
      case '--publish':
      case '--expose': {
        if (result.port !== undefined) {
          throw new Error('当前应用仅支持一个 TCP 端口，不能导入多个端口映射。')
        }

        result.port = parsePort(value, name === '--expose')
        break
      }

      case '--env': {
        addEnvironment(result.env, value)
        break
      }

      case '--volume':
      case '--mount': {
        const [source, target] = name === '--mount' ? parseMount(value) : parseShortVolume(value)

        addVolume(volumes, source, target)
        break
      }

      case '--memory': {
        result.memoryMiB = parseMemoryMiB(value)
        break
      }

      case '--cpus': {
        result.cpus = parseCPUs(value)
        break
      }

      case '--entrypoint': {
        if (!value.trim() || value.includes('\n')) {
          throw new Error('Entrypoint 必须是有效的单个可执行文件名称或路径。')
        }

        // Docker --entrypoint 的值是一个 argv 元素，不能再次拆分。
        result.entrypoint = [value]
        break
      }

      case '--name': {
        if (!DOCKER_NAME.test(value)) {
          throw new Error('容器名称格式无效。')
        }

        break
      }

      case '--platform': {
        if (value !== 'linux/amd64') {
          throw new Error('当前仅支持 linux/amd64 镜像。')
        }

        break
      }

      default: {
        // 防止后续扩展白名单时遗漏实际处理逻辑。
        rejectOption(name, cursor)
      }
    }
  }

  result.image = parseImage(words[cursor])
  cursor += 1

  if (cursor < words.length) {
    // 镜像后的 -e、-p、-- 等均属于应用参数，不能解释为 Docker 选项。
    result.cmd = words.slice(cursor)
  }

  if (volumes.size > 0) {
    const [primary, ...additional] = Array.from(volumes.values())

    if (primary !== undefined) {
      result.dataPath = primary
    }

    if (additional.length > 0) {
      result.extraDataPaths = additional
    }

    result.warnings.push(
      '仅导入容器内的持久化目录。StackNest 使用托管存储，不会复用原命名卷或自动迁移其中的数据。已有数据请先备份并安排迁移。',
    )

    if (additional.length > 0) {
      result.warnings.push(
        '第一个挂载目录作为主目录，其余作为附加目录。附加目录按路径绑定，改名不会迁移原数据。',
      )
    }
  }

  if (seen.has('--name')) {
    result.warnings.push('已识别原容器名称。容器名称由 StackNest 管理，原名称不会填入应用配置。')
  }

  if (seen.has('--detach')) {
    result.warnings.push('已识别后台运行选项，应用运行方式由 StackNest 管理。')
  }

  if (seen.has('--publish')) {
    result.warnings.push(
      '仅导入容器 TCP 端口。原宿主 IP、宿主端口及访问范围不会保留，请在部署前确认对外访问配置。',
    )
  }

  if (seen.has('--expose')) {
    result.warnings.push('原命令仅声明容器端口，未发布宿主端口。请确认是否需要对外提供服务。')
  }

  if (seen.has('--platform')) {
    result.warnings.push('已识别 linux/amd64 平台声明，实际镜像架构仍需检查。')
  }

  if (result.memoryMiB !== undefined || result.cpus !== undefined) {
    result.warnings.push('资源配置已通过硬边界检查，仍须满足当前单应用上限和用户剩余总额度。')
  }

  if (Object.keys(result.env).length > 0) {
    result.warnings.push('环境变量可能包含敏感信息，请核对变量名称并妥善保护变量值。')
  }

  if (result.entrypoint !== undefined || result.cmd !== undefined) {
    result.warnings.push(
      '启动参数按 argv 逐项传递，不会自动添加 shell。请检查实际启动行为，勿在启动参数中存放密钥。',
    )
  }

  return result
}
