// web/src/components/DockerRunImport.tsx
import { useState, type ClipboardEvent } from 'react'
import { Alert, Button, Descriptions, Flex, Input, Modal, Typography } from 'antd'
import { parseDockerRun, type ParsedDockerRun } from '../lib/dockerRun'

interface DockerRunImportProps {
  /** 由外层替换对应表单字段、清空私有仓库凭据，不触发部署。 */
  onApply: (parsed: ParsedDockerRun) => void
}

/** 仅供新建应用使用，由外层控制是否显示。 */
export default function DockerRunImport({ onApply }: DockerRunImportProps) {
  const [open, setOpen] = useState(false)
  const [parsed, setParsed] = useState<ParsedDockerRun | null>(null)
  const [invalid, setInvalid] = useState('')

  /** 在本地解析命令，失败时清除旧结果，避免误用或回显敏感信息。 */
  function preview(text: string) {
    try {
      setParsed(parseDockerRun(text))
      setInvalid('')
    } catch (failure) {
      setParsed(null)
      setInvalid(failure instanceof Error ? failure.message : '请检查命令格式')
    }
  }

  /** 拦截粘贴，避免命令原文及敏感参数显示在输入框中。 */
  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    event.preventDefault()
    preview(event.clipboardData.getData('text/plain'))
  }

  /** 关闭弹窗并清除本次导入的全部临时状态。 */
  function close() {
    setOpen(false)
    setParsed(null)
    setInvalid('')
  }

  /** 仅在用户明确确认后交给外层填表。 */
  function apply() {
    if (!parsed) return
    close()
    onApply(parsed)
  }

  return (
    <>
      <Button htmlType="button" onClick={() => setOpen(true)}>
        导入 docker run
      </Button>

      <Modal
        title="导入 docker run"
        open={open}
        width={560}
        destroyOnHidden
        okText="确认填入"
        cancelText="取消"
        okButtonProps={{ disabled: !parsed }}
        onOk={apply}
        onCancel={close}
        styles={{ body: { maxHeight: '65vh', overflowY: 'auto' } }}
      >
        <Flex vertical gap={12} style={{ overflowWrap: 'anywhere' }}>
          <Typography.Text type="secondary">
            仅在浏览器本地解析，不会执行命令。为保护敏感信息，粘贴后不显示原文。
          </Typography.Text>

          <Input.TextArea
            aria-label="粘贴 docker run 命令"
            placeholder={parsed ? '已解析，可重新粘贴其他命令' : '在此粘贴 docker run 命令'}
            rows={2}
            value=""
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            onPaste={handlePaste}
            onChange={(event) => preview(event.target.value)}
          />

          {invalid && <Alert type="error" showIcon title="无法导入该命令" description={invalid} />}

          {parsed && (
            <>
              <Descriptions
                title="导入预览"
                size="small"
                column={1}
                items={[
                  { key: 'image', label: '镜像', children: parsed.image },
                  { key: 'port', label: '容器端口', children: parsed.port ?? '未指定' },
                  { key: 'data', label: '主目录', children: parsed.dataPath ?? '无' },
                  {
                    key: 'extra',
                    label: '附加目录',
                    children: parsed.extraDataPaths?.join('、') || '无',
                  },
                  {
                    key: 'env',
                    label: '环境变量名',
                    children: Object.keys(parsed.env).join('、') || '无',
                  },
                  {
                    key: 'entrypoint',
                    label: 'Entrypoint',
                    children: `${parsed.entrypoint?.length ?? 0} 项`,
                  },
                  { key: 'cmd', label: 'Cmd', children: `${parsed.cmd?.length ?? 0} 项` },
                  {
                    key: 'cpu',
                    label: 'CPU',
                    children: parsed.cpus != null ? `${parsed.cpus} 核` : '未指定',
                  },
                  {
                    key: 'memory',
                    label: '内存',
                    children: parsed.memoryMiB != null ? `${parsed.memoryMiB} MiB` : '未指定',
                  },
                ]}
              />

              {parsed.warnings.length > 0 && (
                <Alert
                  type="warning"
                  showIcon
                  title="请确认以下事项"
                  description={
                    <ul style={{ margin: 0, paddingInlineStart: 18 }}>
                      {parsed.warnings.map((warning) => (
                        <li key={warning}>{warning}</li>
                      ))}
                    </ul>
                  }
                />
              )}

              <Alert
                type="info"
                showIcon
                title="确认后仅填入表单，不会直接部署"
                description="将替换当前表单中的镜像、端口、环境变量、持久化目录和启动参数，并清空私有仓库凭据。命令中指定的 CPU 和内存也会填入。"
              />
            </>
          )}
        </Flex>
      </Modal>
    </>
  )
}
