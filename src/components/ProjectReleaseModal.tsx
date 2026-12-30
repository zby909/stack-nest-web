import { useEffect, useState } from 'react'
import { Alert, Input, Modal, Upload } from 'antd'
import { siteUploadAccept, supportedSiteFile } from '../lib/siteUpload'
import { rollbackProject } from '../api/projects'
import { useResumableUpload } from '../lib/useResumableUpload'
import UploadProgress from './UploadProgress'
import type { RecoveredUpload } from './UploadRecoveryBanner'
import { getStorage } from '../api/operations'
import { formatBytes, getErrorMessage } from '../lib/format'
import type { Project } from '../types/project'

// ProjectReleaseModal 确认更新或回退，明确保留范围并锁定正在执行的发布操作。
export default function ProjectReleaseModal({
  project,
  userId,
  mode,
  recovery,
  maxUploadBytes,
  onClose,
  onComplete,
}: {
  project: Project
  userId: string
  mode: 'update' | 'rollback'
  recovery?: RecoveredUpload
  maxUploadBytes: number
  onClose: () => void
  onComplete: (project: Project) => void
}) {
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const upload = useResumableUpload(userId)
  const [error, setError] = useState('')
  const replaceDraftId = recovery
    ? (recovery.record.target.replaceDraftId ?? '')
    : (project.draft?.id ?? '')
  const [notes, setNotes] = useState(
    recovery?.record.target.notes ?? (replaceDraftId ? (project.draft?.notes ?? '') : ''),
  )
  const current = project.deployments?.[0]
  const previous = project.deployments?.[1]
  const revert = mode === 'rollback'
  const restore = upload.restore
  useEffect(() => {
    if (recovery) restore(recovery.record, recovery.status)
  }, [recovery, restore])

  // submit 先检查最新上传策略；回退只切换现有文件，不要求预留上传空间。
  const submit = async () => {
    if (busy || (revert && !current) || (!revert && !file && !upload.readyToComplete)) return
    if (!revert && upload.needsEntry && !upload.entry) {
      setError('请选择一个 HTML 文件作为首页')
      return
    }
    if (new TextEncoder().encode(notes).length > 4096) {
      setError('更新说明不能超过 4096 字节')
      return
    }
    setBusy(true)
    setError('')
    try {
      let result: Project
      if (revert) {
        result = await rollbackProject(project.slug, current!.id)
      } else {
        if (!upload.readyToComplete) {
          const storage = await getStorage()
          if (!storage.uploadAllowed) throw new Error(storage.reason)
        }
        const uploaded = upload.needsEntry
          ? await upload.complete(upload.entry)
          : upload.readyToComplete
            ? await upload.complete()
            : await upload.start(file!, {
                kind: 'update',
                preview: true,
                notes,
                slug: project.slug,
                projectId: recovery ? recovery.record.target.projectId : project.id,
                expectedId: recovery?.record.target.expectedId ?? current?.id ?? '',
                ...(replaceDraftId ? { replaceDraftId } : {}),
              })
        if (!uploaded) return
        result = uploaded
      }
      onComplete(result)
    } catch (failure) {
      setError(getErrorMessage(failure, revert ? '回退失败' : '更新失败'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      centered
      title={
        <span className="block pr-7 break-all">
          {revert ? '回退项目' : replaceDraftId ? '更新待发布版' : '更新项目'} “{project.name}”
        </span>
      }
      okText={
        revert
          ? '确认回退'
          : upload.needsEntry
            ? '确认首页并继续'
            : upload.readyToComplete
              ? '确认上传结果'
              : upload.hasSession
                ? '继续上传'
                : replaceDraftId
                  ? '更新待发布版'
                  : '上传待发布版'
      }
      cancelText="取消"
      onOk={() => void submit()}
      onCancel={onClose}
      confirmLoading={busy || upload.busy}
      okButtonProps={{
        disabled:
          busy ||
          upload.busy ||
          upload.discarding ||
          (!upload.readyToComplete && !!project.draft && (revert || !replaceDraftId)) ||
          (revert
            ? !previous
            : upload.needsEntry
              ? !upload.entry
              : !file && !upload.readyToComplete),
        className: 'h-11 sm:h-8',
      }}
      cancelButtonProps={{
        disabled: busy || upload.busy || upload.discarding,
        className: 'h-11 sm:h-8',
      }}
      closable={!busy && !upload.busy && !upload.discarding}
      keyboard={!busy && !upload.busy && !upload.discarding}
      mask={{ closable: !busy && !upload.busy && !upload.discarding }}
    >
      <p className="mb-4 text-sm text-muted">项目网址和归属保持不变。</p>
      {!revert && replaceDraftId && (
        <Alert
          className="mb-4"
          type="info"
          showIcon
          title="新文件校验成功后替换此待发布版"
          description="失败时保留旧草稿；成功后生成新预览地址，旧预览失效。正式站点不受影响。"
        />
      )}
      <div className="mb-4 space-y-2 rounded-lg bg-subtle p-3 text-sm">
        <p className="break-all">当前版本：{current?.fileName ?? '尚未发布'}</p>
        {!revert && replaceDraftId && project.draft && (
          <p className="break-all">待更新草稿：{project.draft.fileName}</p>
        )}
        {previous && (
          <p className="break-all text-muted">
            上一版：{previous.fileName} · {new Date(previous.createdAt).toLocaleString('zh-CN')}
          </p>
        )}
      </div>
      {revert ? (
        <Alert
          type="info"
          showIcon
          title="将恢复上面列出的上一版"
          description="当前版本会保留为新的上一版。如果回退后改变主意，可以再回退一次。"
        />
      ) : (
        <>
          <label className="mb-2 block text-sm" htmlFor="release-notes">
            更新说明（可选）
          </label>
          <Input.TextArea
            id="release-notes"
            className="mb-4"
            rows={3}
            value={notes}
            disabled={busy || upload.hasSession}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="这次更新了什么？"
            maxLength={4096}
          />
          <Upload.Dragger
            disabled={busy}
            accept={siteUploadAccept}
            maxCount={1}
            beforeUpload={(next) => {
              if (!supportedSiteFile(next.name)) {
                setError('请选择 ZIP、RAR 或 HTML 文件')
                return Upload.LIST_IGNORE
              }
              if (next.size > maxUploadBytes) {
                setError(`上传文件不能超过 ${formatBytes(maxUploadBytes)}`)
                return Upload.LIST_IGNORE
              }
              setError('')
              setFile(next)
              return false
            }}
            onRemove={() => setFile(null)}
          >
            <p className="text-base">选择或拖入新的 HTML / ZIP / RAR 文件</p>
            <p className="mt-2 text-sm text-muted">
              最大 {formatBytes(maxUploadBytes)}；压缩包须包含 index.html
            </p>
          </Upload.Dragger>
          <p className="mt-3 text-xs text-muted">
            单个 HTML 将作为 index.html 发布，配套资源请内嵌或使用外部地址。
            上传后先生成独立预览，确认发布才会替换站点。保留当前正式版、上一正式版，另保留一个待发布版。
          </p>
        </>
      )}
      {!revert && <UploadProgress upload={upload} />}
      {error && <Alert className="mt-4" type="error" showIcon title={error} />}
    </Modal>
  )
}
