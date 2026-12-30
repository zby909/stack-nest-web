import { Alert, Button, Progress, Select } from 'antd'
import { formatBytes } from '../lib/format'
import type { useResumableUpload } from '../lib/useResumableUpload'

// UploadProgress 明确区分传输和发布，并提供保留分片的暂停与彻底放弃。
export default function UploadProgress({
  upload,
}: {
  upload: ReturnType<typeof useResumableUpload>
}) {
  const labels = {
    idle: '',
    hashing: '正在核对文件，查找可继续的上传…',
    uploading: '正在上传，已完成的分片会保留。',
    retrying: '连接暂时中断，正在查询进度并重试…',
    publishing: '文件已传完，正在校验和处理。',
    paused: upload.needsEntry
      ? '文件已传完，等待选择首页'
      : upload.readyToComplete
        ? '文件已传完，点击确认上传结果可继续处理。'
        : '已暂停。点击继续上传可从已完成分片接着传。',
    error: upload.needsEntry
      ? '已保留上传进度和所选首页，可直接重试。'
      : '本次进度已保留，可用同一文件继续或放弃上传。',
    done: '上传处理完成。',
  }
  return (
    <div className="mt-4 space-y-3" aria-live="polite">
      {upload.recovery && !upload.needsEntry && (
        <Alert
          type="info"
          showIcon
          title={upload.readyToComplete ? '文件已传完，可直接确认处理结果' : '已恢复上次上传信息'}
          description={
            <span className="break-all">
              {upload.recovery.fileName} · {formatBytes(upload.recovery.size)}
              {!upload.readyToComplete &&
                '。请重新选择原文件，校验一致后继续；表单信息已自动恢复。'}
            </span>
          }
        />
      )}
      {upload.needsEntry && (
        <div className="rounded-lg border border-line-strong p-3">
          <p className="font-medium">请选择压缩包首页</p>
          <p className="mt-1 mb-3 text-sm leading-relaxed text-muted">
            未找到默认的 index.html。确认首页后将生成预览，不会直接上线。
          </p>
          <label className="mb-1.5 block text-sm font-medium" htmlFor="upload-entry">
            首页文件
          </label>
          <Select
            id="upload-entry"
            className="w-full"
            showSearch
            optionFilterProp="label"
            aria-label="首页文件"
            placeholder="搜索并选择 HTML 文件"
            value={upload.entry || undefined}
            options={upload.entryCandidates.map((entry) => ({ value: entry, label: entry }))}
            disabled={upload.busy || upload.discarding}
            onChange={upload.chooseEntry}
          />
          <p className="mt-2 text-xs leading-relaxed text-muted">
            {upload.entryCandidates.length === 1
              ? '当前只有一个 HTML 候选，已为你选好。'
              : `共 ${upload.entryCandidates.length} 个页面，可按文件名或路径搜索。`}
          </p>
        </div>
      )}
      {upload.phase !== 'idle' && (
        <>
          <Progress
            percent={upload.percent}
            status={upload.phase === 'error' ? 'exception' : upload.busy ? 'active' : 'normal'}
          />
          <p className="text-xs text-muted">
            {upload.phase === 'error' && !upload.hasSession
              ? '尚未开始传输，请检查错误提示后重试。'
              : labels[upload.phase]}
          </p>
          {upload.phase === 'uploading' && upload.confirmedPercent !== undefined && (
            <p className="text-xs text-muted">
              服务器已确认 {upload.confirmedPercent}%；当前分片发送完毕后仍需等待服务器确认。
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {upload.busy && upload.phase !== 'publishing' && (
              <Button className="h-11 sm:h-8" disabled={false} onClick={upload.pause}>
                暂停上传
              </Button>
            )}
            {!upload.busy && upload.hasSession && (
              <Button
                className="h-11 sm:h-8"
                danger
                disabled={upload.discarding}
                loading={upload.discarding}
                onClick={() => void upload.discard()}
              >
                放弃本次上传
              </Button>
            )}
          </div>
        </>
      )}
      <p className="text-xs leading-relaxed text-muted">
        {upload.needsEntry
          ? '未完成的上传保留 24 小时，可在项目页继续选择，无需重新上传。'
          : '支持断点续传，未完成上传保留 24 小时。刷新或重新打开页面后，可在项目页恢复信息并重新选择原文件继续。'}
      </p>
      {upload.error && <Alert type="error" showIcon title={upload.error} />}
    </div>
  )
}
