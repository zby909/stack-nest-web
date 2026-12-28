type TarEntry = { type: 'file' | 'dir'; size: number; dataOffset: number }
const BLOCK_BYTES = 512,
  CHUNK_BYTES = 64 * 1024,
  MAX_ENTRIES = 10_000
const MAX_READ_BYTES = 16 * 1024 * 1024,
  MAX_JSON_BYTES = 4 * 1024 * 1024
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024 * 1024,
  MAX_MEMBER_BYTES = MAX_ARCHIVE_BYTES
const MAX_PATH_CHARS = 4096,
  MAX_RESULT_ITEMS = 128,
  MAX_TAIL_BYTES = 1024 * 1024
const UTF8 = new TextDecoder('utf-8', { fatal: true })

/** 返回统一的中文拒绝错误。 */
function rejectArchive(message = '无法识别的 Docker save 格式，仍可提交给服务器校验'): never {
  throw new Error(message)
}

/** 拒绝路径和元数据中的控制字符。 */
function hasControl(value: string): boolean {
  return Array.from(value).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
}

/** 判断 JSON 值是否为对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 校验受限字符串。 */
function requireString(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max || hasControl(value))
    return rejectArchive(`${label} 无效，仍可提交给服务器校验`)
  return value
}

/** 解码并校验 tar 头部字符串字段。 */
function decodeTarField(header: Uint8Array, start: number, length: number): string {
  const limit = start + length
  let end = limit
  for (let i = start; i < limit; i++) {
    const byte = header[i]
    if (byte === undefined) return rejectArchive('tar 头部越界，仍可提交给服务器校验')
    if (byte === 0) {
      end = i
      break
    }
  }
  for (let i = end; i < limit; i++)
    if (header[i] !== 0) return rejectArchive('tar 字段填充无效，仍可提交给服务器校验')
  try {
    return UTF8.decode(header.subarray(start, end))
  } catch {
    return rejectArchive('tar 文件名编码无效，仍可提交给服务器校验')
  }
}

/** 解析受限的 tar 八进制字段。 */
function parseTarOctal(header: Uint8Array, start: number, length: number): number {
  let value = 0,
    seen = false,
    ended = false
  for (let i = start; i < start + length; i++) {
    const byte = header[i]
    if (byte === undefined) return rejectArchive('tar 数值字段越界，仍可提交给服务器校验')
    if (byte === 0 || byte === 32) {
      if (seen) ended = true
      continue
    }
    if (ended || byte < 48 || byte > 55)
      return rejectArchive('tar 数值字段无效，仍可提交给服务器校验')
    seen = true
    const next = value * 8 + byte - 48
    if (!Number.isSafeInteger(next) || next > MAX_MEMBER_BYTES)
      return rejectArchive('tar 文件大小超限，仍可提交给服务器校验')
    value = next
  }
  return seen ? value : rejectArchive('tar 数值字段为空，仍可提交给服务器校验')
}

/** 计算 tar 头部校验和。 */
function tarChecksum(header: Uint8Array): number {
  if (header.length !== BLOCK_BYTES) return rejectArchive('tar 头部大小无效，仍可提交给服务器校验')
  let sum = 0
  for (let i = 0; i < BLOCK_BYTES; i++) {
    const byte = header[i]
    if (byte === undefined) return rejectArchive('tar 头部越界，仍可提交给服务器校验')
    sum += i >= 148 && i < 156 ? 32 : byte
  }
  return sum
}

/** 判断一个 tar 块是否全为零。 */
function isZeroBlock(block: Uint8Array): boolean {
  for (const byte of block) if (byte !== 0) return false
  return true
}

/** 规范化并限制 tar 相对路径。 */
function normalizeTarPath(raw: string): string {
  if (
    !raw ||
    raw.length > MAX_PATH_CHARS ||
    raw.startsWith('/') ||
    raw.includes('\\') ||
    hasControl(raw)
  )
    return rejectArchive('tar 路径不安全，仍可提交给服务器校验')
  const parts = raw.split('/')
  while (parts.length > 0 && parts[parts.length - 1] === '') parts.pop()
  if (parts.length === 0) return rejectArchive('tar 路径为空，仍可提交给服务器校验')
  for (const part of parts)
    if (!part || part === '.' || part === '..')
      return rejectArchive('tar 路径含非法组件，仍可提交给服务器校验')
  return parts.join('/')
}

/** 解析受限 JSON 文本。 */
function parseJson(text: string, label: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return rejectArchive(`${label} 不是有效 JSON，仍可提交给服务器校验`)
  }
}

/** 比较端口号。 */
function compareNumbers(a: number, b: number): number {
  return a - b
}

/** 只收集 TCP 暴露端口。 */
function collectTcpPorts(value: unknown): number[] {
  if (value === null || value === undefined) return []
  if (!isRecord(value)) return rejectArchive('ExposedPorts 格式无效，仍可提交给服务器校验')
  const keys = Object.keys(value)
  if (keys.length > MAX_RESULT_ITEMS) return rejectArchive('端口条目过多，仍可提交给服务器校验')
  const result: number[] = [],
    seen = new Set<number>()
  for (const key of keys) {
    if (!isRecord(value[key])) return rejectArchive('端口描述格式无效，仍可提交给服务器校验')
    const match = /^([0-9]{1,5})(?:\/([a-z]+))?$/i.exec(key)
    if (!match) return rejectArchive('端口格式无效，仍可提交给服务器校验')
    const portText = match[1]
    if (portText === undefined) return rejectArchive('端口格式无效，仍可提交给服务器校验')
    const port = Number(portText)
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      return rejectArchive('端口范围无效，仍可提交给服务器校验')
    const protocol = (match[2] ?? 'tcp').toLowerCase()
    if (protocol !== 'tcp' && protocol !== 'udp' && protocol !== 'sctp')
      return rejectArchive('端口协议未知，仍可提交给服务器校验')
    if (protocol === 'tcp' && !seen.has(port)) {
      seen.add(port)
      result.push(port)
    }
  }
  result.sort(compareNumbers)
  return result
}

/** 只收集 Linux volume 路径。 */
function collectVolumePaths(value: unknown): string[] {
  if (value === null || value === undefined) return []
  if (!isRecord(value)) return rejectArchive('Volumes 格式无效，仍可提交给服务器校验')
  const paths = Object.keys(value)
  if (paths.length > MAX_RESULT_ITEMS) return rejectArchive('volume 条目过多，仍可提交给服务器校验')
  for (const path of paths) {
    if (
      !isRecord(value[path]) ||
      !path.startsWith('/') ||
      path.length > MAX_PATH_CHARS ||
      path.includes('\\') ||
      hasControl(path)
    )
      return rejectArchive('volume 路径无效，仍可提交给服务器校验')
  }
  return paths.sort()
}

/** 分块只读检查单个 Linux Docker save tar 镜像。 */
export async function inspectArchive(
  file: File,
): Promise<{
  os: string
  architecture: string
  ports: number[]
  volumes: string[]
  sizeBytes: number
}> {
  if (!file || typeof file.size !== 'number' || typeof file.slice !== 'function')
    return rejectArchive('文件对象无效，仍可提交给服务器校验')
  const archiveSize = file.size
  if (
    !Number.isSafeInteger(archiveSize) ||
    archiveSize < 2 * BLOCK_BYTES ||
    archiveSize > MAX_ARCHIVE_BYTES ||
    archiveSize % BLOCK_BYTES !== 0
  )
    return rejectArchive('文件大小或对齐无效，仍可提交给服务器校验')
  let bytesRead = 0

  /** 分块读取指定范围并计入读取预算。 */
  const readSlice = async (start: number, length: number): Promise<Uint8Array> => {
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(length) ||
      start < 0 ||
      length < 0 ||
      length > CHUNK_BYTES ||
      start > archiveSize - length
    )
      return rejectArchive('tar 偏移或大小越界，仍可提交给服务器校验')
    if (bytesRead > MAX_READ_BYTES - length)
      return rejectArchive('读取字节超出限制，仍可提交给服务器校验')
    bytesRead += length
    try {
      const data = new Uint8Array(await file.slice(start, start + length).arrayBuffer())
      if (data.length !== length) return rejectArchive('文件读取长度异常，仍可提交给服务器校验')
      return data
    } catch {
      return rejectArchive('文件读取失败，仍可提交给服务器校验')
    }
  }

  /** 分块读取一个受限文本成员。 */
  const readEntryText = async (entry: TarEntry, limit: number): Promise<string> => {
    if (entry.type !== 'file' || entry.size > limit)
      return rejectArchive('JSON 文件大小超限，仍可提交给服务器校验')
    const bytes = new Uint8Array(entry.size)
    for (let pos = 0; pos < entry.size;) {
      const length = Math.min(CHUNK_BYTES, entry.size - pos)
      bytes.set(await readSlice(entry.dataOffset + pos, length), pos)
      pos += length
    }
    try {
      return UTF8.decode(bytes)
    } catch {
      return rejectArchive('JSON 编码无效，仍可提交给服务器校验')
    }
  }

  const entries = new Map<string, TarEntry>()
  let offset = 0,
    entryCount = 0,
    ended = false
  while (offset < archiveSize) {
    if (offset > archiveSize - BLOCK_BYTES)
      return rejectArchive('tar 头部偏移越界，仍可提交给服务器校验')
    const header = await readSlice(offset, BLOCK_BYTES)
    if (isZeroBlock(header)) {
      if (archiveSize - offset < 2 * BLOCK_BYTES)
        return rejectArchive('tar 结束块不完整，仍可提交给服务器校验')
      const second = await readSlice(offset + BLOCK_BYTES, BLOCK_BYTES)
      if (!isZeroBlock(second)) return rejectArchive('tar 缺少第二个结束块，仍可提交给服务器校验')
      offset += 2 * BLOCK_BYTES
      if (archiveSize - offset > MAX_TAIL_BYTES)
        return rejectArchive('tar 尾部过大，仍可提交给服务器校验')
      while (offset < archiveSize) {
        const length = Math.min(CHUNK_BYTES, archiveSize - offset),
          tail = await readSlice(offset, length)
        for (const byte of tail)
          if (byte !== 0) return rejectArchive('tar 结束块后存在数据，仍可提交给服务器校验')
        offset += length
      }
      ended = true
      break
    }
    if (++entryCount > MAX_ENTRIES) return rejectArchive('tar 文件条目过多，仍可提交给服务器校验')
    if (parseTarOctal(header, 148, 8) !== tarChecksum(header))
      return rejectArchive('tar 校验和无效，仍可提交给服务器校验')
    const ustar =
      header[257] === 0x75 &&
      header[258] === 0x73 &&
      header[259] === 0x74 &&
      header[260] === 0x61 &&
      header[261] === 0x72 &&
      ((header[262] === 0 && header[263] === 0x30 && header[264] === 0x30) ||
        (header[262] === 0x20 && header[263] === 0x20 && header[264] === 0))
    if (!ustar) return rejectArchive('无法识别的 tar 格式，仍可提交给服务器校验')
    for (let i = 157; i < 257; i++)
      if (header[i] !== 0) return rejectArchive('tar 含链接字段，仍可提交给服务器校验')
    const type = header[156]
    if (type !== 0 && type !== 0x30 && type !== 0x35)
      return rejectArchive('tar 含不支持的链接或特殊条目，仍可提交给服务器校验')
    const size = parseTarOctal(header, 124, 12)
    if (type === 0x35 && size !== 0) return rejectArchive('tar 目录大小无效，仍可提交给服务器校验')
    const namePart = decodeTarField(header, 0, 100)
    if (!namePart) return rejectArchive('tar 文件名为空，仍可提交给服务器校验')
    const prefix = decodeTarField(header, 345, 155)
    const name = normalizeTarPath(prefix ? `${prefix}/${namePart}` : namePart)
    const padded = Math.ceil(size / BLOCK_BYTES) * BLOCK_BYTES
    const dataOffset = offset + BLOCK_BYTES,
      nextOffset = dataOffset + padded
    if (
      !Number.isSafeInteger(dataOffset) ||
      !Number.isSafeInteger(nextOffset) ||
      nextOffset > archiveSize
    )
      return rejectArchive('tar 文件偏移或大小越界，仍可提交给服务器校验')
    if (entries.has(name)) return rejectArchive('tar 含重复文件条目，仍可提交给服务器校验')
    entries.set(name, { type: type === 0x35 ? 'dir' : 'file', size, dataOffset })
    offset = nextOffset
  }
  if (!ended) return rejectArchive('tar 缺少结束块，仍可提交给服务器校验')

  const manifestEntry = entries.get('manifest.json')
  if (!manifestEntry || manifestEntry.type !== 'file')
    return rejectArchive('缺少根目录 manifest.json，仍可提交给服务器校验')
  const manifest = parseJson(
    await readEntryText(manifestEntry, MAX_JSON_BYTES),
    '根目录 manifest.json',
  )
  if (!Array.isArray(manifest) || manifest.length !== 1)
    return rejectArchive('只支持一个镜像的 Docker save 文件，仍可提交给服务器校验')
  const image = manifest[0]
  if (!isRecord(image)) return rejectArchive('manifest.json 镜像记录无效，仍可提交给服务器校验')
  const configPath = normalizeTarPath(
    requireString(image['Config'], 'manifest.Config', MAX_PATH_CHARS),
  )
  if (
    configPath === 'manifest.json' ||
    (!/\.json$/i.test(configPath) && !/^blobs\/sha256\/[0-9a-f]{64}$/i.test(configPath))
  )
    return rejectArchive('Config 路径格式未知，仍可提交给服务器校验')
  const configEntry = entries.get(configPath)
  if (!configEntry || configEntry.type !== 'file')
    return rejectArchive('manifest.Config 文件不存在，仍可提交给服务器校验')
  const layerValue = image['Layers']
  if (!Array.isArray(layerValue) || layerValue.length > MAX_ENTRIES)
    return rejectArchive('Layers 格式或数量无效，仍可提交给服务器校验')
  const layerNames = new Set<string>()
  for (const raw of layerValue) {
    const path = normalizeTarPath(requireString(raw, 'manifest.Layers', MAX_PATH_CHARS))
    if (layerNames.has(path)) return rejectArchive('manifest 含重复层文件，仍可提交给服务器校验')
    layerNames.add(path)
    const layer = entries.get(path)
    if (!layer || layer.type !== 'file')
      return rejectArchive('manifest 层文件不存在，仍可提交给服务器校验')
  }

  const config = parseJson(await readEntryText(configEntry, MAX_JSON_BYTES), 'Config 文件')
  if (!isRecord(config)) return rejectArchive('Config 文件格式无效，仍可提交给服务器校验')
  const os = requireString(config['os'], '镜像 os', 64)
  const architecture = requireString(config['architecture'], '镜像 architecture', 64)
  const rawSettings = config['config']
  let settings: Record<string, unknown> = {}
  if (rawSettings !== null && rawSettings !== undefined) {
    if (!isRecord(rawSettings)) return rejectArchive('Config.config 格式无效，仍可提交给服务器校验')
    settings = rawSettings
  }
  return {
    os,
    architecture,
    ports: collectTcpPorts(settings['ExposedPorts']),
    volumes: collectVolumePaths(settings['Volumes']),
    sizeBytes: archiveSize,
  }
}
