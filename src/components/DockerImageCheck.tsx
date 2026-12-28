import { useEffect, useRef, useState } from 'react'
import { Button, Alert } from 'antd'
import { inspectImage, type ImageMetadata } from '../api/apps'
import { inspectArchive } from '../lib/inspectArchive'
import { formatBytes, getErrorMessage } from '../lib/format'

// DockerImageCheck 手动检查当前来源，避免在输入地址时拉取或发送凭据。
export default function DockerImageCheck({
  file,
  image,
  credentials,
  onPort,
  onVolumes,
}: {
  file?: File
  image?: string
  credentials: () => { username?: string; password?: string }
  onPort: (port: number) => void
  onVolumes: (volumes: string[]) => void
}) {
  const [metadata, setMetadata] = useState<ImageMetadata>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const task = useRef<AbortController | null>(null)
  useEffect(() => () => task.current?.abort(), [])
  // check 检查只提供建议，不自动覆盖已填写的端口或目录。
  async function check() {
    if (task.current) return
    const controller = new AbortController()
    task.current = controller
    setBusy(true)
    setError('')
    setMetadata(undefined)
    try {
      const { username, password } = credentials()
      if (!file && !!username !== !!password) throw new Error('请同时填写仓库用户名和密码。')
      const value = file
        ? await inspectArchive(file)
        : await inspectImage(
            image?.trim() ?? '',
            username && password ? { username, password } : undefined,
            controller.signal,
          )
      if (!controller.signal.aborted) setMetadata(value)
    } catch (failure) {
      if (!controller.signal.aborted)
        setError(getErrorMessage(failure, '无法读取镜像声明，请核对配置。'))
    } finally {
      task.current = null
      setBusy(false)
    }
  }
  const warning =
    metadata &&
    (metadata.os !== 'linux' ||
      metadata.architecture !== 'amd64' ||
      metadata.sizeBytes > 2 * 1024 ** 3 ||
      metadata.volumes.length > 8)
  return (
    <div className="mb-4 space-y-2 text-xs text-muted">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="small"
          loading={busy}
          disabled={!file && !image?.trim()}
          onClick={() => void check()}
        >
          检查镜像
        </Button>
        <span>
          {file ? '在本机读取声明，不上传文件。' : '会预拉镜像并占用缓存。私有仓库需重新填写凭据。'}
        </span>
      </div>
      {error && <Alert showIcon type="warning" title={error} />}
      {metadata && (
        <Alert
          type={warning ? 'warning' : 'info'}
          title={warning ? '请核对架构、镜像大小和目录数量' : '镜像声明'}
          description={
            <div className="space-y-1 break-all">
              <p>
                {metadata.os}/{metadata.architecture} · {formatBytes(metadata.sizeBytes)} · 支持
                linux/amd64、最大 2 GiB、最多 8 个目录
              </p>
              <div>
                TCP 端口{' '}
                {metadata.ports.length
                  ? metadata.ports.map((port) => (
                      <Button size="small" type="link" key={port} onClick={() => onPort(port)}>
                        填入 {port}
                      </Button>
                    ))
                  : '未声明，请手动确认'}
              </div>
              <p>
                数据卷 {metadata.volumes.join('、') || '未声明'}{' '}
                {metadata.volumes.length > 0 && metadata.volumes.length <= 8 && (
                  <Button type="link" size="small" onClick={() => onVolumes(metadata.volumes)}>
                    补充目录
                  </Button>
                )}
              </p>
              <p>平台仅提供一个 HTTP 入口。请确认应用实际监听地址、端口和写入目录。</p>
            </div>
          }
        />
      )}
    </div>
  )
}
