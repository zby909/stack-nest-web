import { useEffect, useState } from 'react'
import { Alert, Button, Modal, Spin } from 'antd'
import { getStorageBreakdown } from '../api/operations'
import { formatBytes, getErrorMessage } from '../lib/format'
import type { StorageBreakdown } from '../types/operations'

// StorageDetails 共用项目和服务器页面的按需分析入口，关闭时取消未完成的采样。
export default function StorageDetails() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button className="h-11 sm:h-8" onClick={() => setOpen(true)}>
        空间明细
      </Button>
      {open && <StorageDialog onClose={() => setOpen(false)} />}
    </>
  )
}

// StorageDialog 单独管理刷新和失败状态，不把上一次结果当作实时数据。
function StorageDialog({ onClose }: { onClose: () => void }) {
  const [report, setReport] = useState<StorageBreakdown | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const loading = !report && !error
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void getStorageBreakdown(signal)
      .then((next) => {
        if (!signal.aborted) setReport(next)
      })
      .catch((failure: unknown) => {
        if (!signal.aborted) setError(getErrorMessage(failure, '暂时无法分析磁盘空间'))
      })
    return () => controller.abort()
  }, [attempt])

  // refresh 丢弃旧结果后发起一次新分析。
  function refresh() {
    setReport(null)
    setError('')
    setAttempt((value) => value + 1)
  }

  return (
    <Modal
      open
      title="空间明细"
      onCancel={onClose}
      footer={
        <>
          <Button disabled={loading} onClick={refresh}>
            重新分析
          </Button>
          <Button type="primary" onClick={onClose}>
            关闭
          </Button>
        </>
      }
    >
      {loading && (
        <div className="py-8 text-center text-muted">
          <Spin size="small" /> 正在统计各项用量…
        </div>
      )}
      {error && <Alert showIcon type="warning" title={error} />}
      {report && <StorageRows report={report} />}
    </Modal>
  )
}

// StorageRows 按用量排序；不同来源可能跨盘，不能按总容量推算占比或剩余项。
function StorageRows({ report }: { report: StorageBreakdown }) {
  const { images, sites, backups } = report
  const rows = [
    {
      name: 'Docker 镜像',
      bytes: images?.bytes,
      detail: images && `${images.count} 个镜像，已去重共享层，${images.removable} 个可清理`,
    },
    {
      name: '静态项目',
      bytes: sites?.bytes,
      detail: sites && `${sites.count} 个项目，共 ${sites.versions} 个版本，含历史与预览`,
    },
    {
      name: '本机备份',
      bytes: backups?.bytes,
      detail: backups && `最近一次备份统计保留 ${backups.count} 份`,
    },
    { name: '数据库', bytes: report.databaseBytes, detail: 'StackNest 数据库及索引' },
    { name: '上传临时文件', bytes: report.uploadBytes, detail: '已接收并保留的上传内容' },
  ].sort((a, b) => (b.bytes ?? -1) - (a.bytes ?? -1))
  return (
    <>
      <p className="text-xs text-muted">
        统计于 {new Date(report.checkedAt).toLocaleString('zh-CN')}
      </p>
      <dl className="my-3 divide-y divide-line border-y border-line">
        {rows.map(({ name, bytes, detail }) => (
          <div key={name} className="grid grid-cols-[1fr_auto] items-baseline gap-x-3 gap-y-1 py-3">
            <dt className="font-medium">{name}</dt>
            <dd className="font-semibold tabular-nums">
              {bytes === undefined ? '暂不可用' : formatBytes(bytes)}
            </dd>
            {bytes !== undefined && <dd className="col-span-2 text-xs text-muted">{detail}</dd>}
          </div>
        ))}
      </dl>
      <p className="text-xs leading-relaxed text-muted">
        各项可能分布在不同磁盘。这里未计入应用数据、日志和安装包等文件，不能直接相加对照磁盘总用量。
      </p>
      <p className="mt-2 text-xs text-muted">
        可在「Docker 应用」查看各应用用量，在「镜像空间」检查可清理项。
      </p>
    </>
  )
}
