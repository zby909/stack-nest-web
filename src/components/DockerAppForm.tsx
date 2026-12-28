import { useEffect, useRef, useState } from 'react'
import {
  Alert,
  Button,
  Checkbox,
  Collapse,
  Form,
  Input,
  InputNumber,
  Modal,
  Progress,
  Radio,
  Upload,
} from 'antd'
import {
  clearImageUpload,
  uploadAppImage,
  type UploadProgress,
  type UploadSession,
} from '../api/uploads'
import { environmentPatch, parseEnv, type EnvironmentRow } from '../lib/appEnvironment'
import DockerRunImport from './DockerRunImport'
import DockerImageCheck from './DockerImageCheck'
import type { ParsedDockerRun } from '../lib/dockerRun'
import DockerAppEnvironment from './DockerAppEnvironment'
import { saveApp } from '../api/apps'
import { formatBytes, getErrorMessage, imageLabel } from '../lib/format'
import type { AppInput, AppList, AppView, PersonalAppLimits } from '../types/app'

type Values = Omit<AppInput, 'env' | 'envPatch' | 'registry'> & {
  extraText?: string
  cmdText?: string
  entryText?: string
  envText?: string
  registryUsername?: string
  registryPassword?: string
}

// argv 留空沿用原设置，空数组恢复默认值，拒绝自动分词。
function argv(value?: string): string[] | undefined {
  if (!value?.trim()) return undefined
  const invalid = new Error('启动命令和参数须为 JSON 字符串数组，例如 ["--port","8080"]。')
  let args: unknown
  try {
    args = JSON.parse(value)
  } catch {
    throw invalid
  }
  if (
    !Array.isArray(args) ||
    args.length > 128 ||
    args.some((v) => typeof v !== 'string' || v.includes('\0')) ||
    (args.length && !args[0].trim())
  )
    throw invalid
  return args
}

// DockerAppForm 每次打开都重新创建，关闭时销毁未提交的敏感值。
export default function DockerAppForm({
  userId,
  empty = false,
  target,
  maxMemoryMiB,
  userLimits,
  instanceLimits,
  onClose,
  onSaved,
}: {
  userId: string
  empty?: boolean
  target: AppView | null
  maxMemoryMiB: number
  userLimits?: PersonalAppLimits
  instanceLimits?: AppList['limits']
  onClose: () => void
  onSaved: (id: string) => void
}) {
  const [form] = Form.useForm<Values>()
  const maxCPUs = instanceLimits?.maxCPUs ?? 1
  const image = Form.useWatch('image', form)
  // applyRun 只在创建时覆盖导入相关字段，清空旧的仓库凭据。
  const applyRun = (data: ParsedDockerRun) => {
    form.setFieldsValue({
      image: data.image,
      port: data.port ?? 3000,
      dataPath: data.dataPath ?? '',
      extraText: data.extraDataPaths?.join('\n') ?? '',
      envText: Object.entries(data.env)
        .map(([k, v]) => k + '=' + v)
        .join('\n'),
      cmdText: JSON.stringify(data.cmd) ?? '',
      entryText: JSON.stringify(data.entrypoint) ?? '',
      registryUsername: '',
      registryPassword: '',
      ...(data.cpus === undefined ? {} : { cpus: data.cpus }),
      ...(data.memoryMiB === undefined ? {} : { memoryMiB: data.memoryMiB }),
    })
  }
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const replacing = Form.useWatch('replaceEnv', form)
  const app = target?.app
  const isArchive = app?.image.startsWith('upload://')
  const reuse = isArchive && app?.imageId
  const [fromFile, setFromFile] = useState(!empty && (!!isArchive || app?.status === 'empty'))
  const [file, setFile] = useState<File>()
  const [progress, setProgress] = useState<UploadProgress>()
  const [session, setSession] = useState<UploadSession>()
  const controller = useRef<AbortController | null>(null)
  const feedback = useRef<HTMLDivElement>(null)
  const uploading = !!progress
  useEffect(() => {
    if (uploading || error) feedback.current?.scrollIntoView({ block: 'nearest' })
  }, [uploading, error])
  useEffect(() => () => controller.current?.abort(), [])
  const pausable =
    saving && progress && ['hashing', 'uploading', 'retrying'].includes(progress.phase)

  // resetFile 主动更换文件时释放未完成的分片和上传名额。
  const resetFile = async () => {
    setSaving(true)
    try {
      if (session) await clearImageUpload(session, true)
      setFile(undefined)
      setSession(undefined)
      setProgress(undefined)
      setError('')
    } catch (failure) {
      setError(getErrorMessage(failure, '放弃上传失败'))
    } finally {
      setSaving(false)
    }
  }
  const [environment, setEnvironment] = useState<EnvironmentRow[]>(() =>
    (app?.envKeys ?? []).map((key) => ({
      id: key,
      key,
      existing: true,
      action: 'keep',
      value: '',
    })),
  )

  // submit 保留未替换的配置，仓库密码不会从服务端回填。
  const submit = async () => {
    if (saving || controller.current) return
    let values: Values
    try {
      values = await form.validateFields()
    } catch {
      return
    }
    if (controller.current) return
    const task = new AbortController()
    controller.current = task
    setSaving(true)
    setError('')
    try {
      const {
        extraText,
        cmdText,
        entryText,
        envText,
        registryUsername,
        registryPassword,
        ...fields
      } = values
      if (!fromFile && fields.clearRegistry && (registryUsername || registryPassword))
        throw new Error('不能同时填写并清除仓库凭据。')
      if (!fromFile && !!registryUsername !== !!registryPassword)
        throw new Error('请同时填写仓库用户名与密码 / 令牌。')
      const extras = (extraText ?? '')
        .split(/\r?\n/)
        .map((v) => v.trim())
        .filter(Boolean)
      const dirs = [fields.dataPath?.trim() ?? '', ...extras]
      if (
        dirs.length > 8 ||
        dirs.some(
          (dir, i) =>
            (!dir && dirs.length > 1) ||
            (dir && !dir.startsWith('/')) ||
            dirs
              .slice(0, i)
              .some((v) => (v + '/').startsWith(dir + '/') || (dir + '/').startsWith(v + '/')),
        )
      )
        throw new Error('请先填写主目录，最多 8 个绝对路径，不能重复或相互嵌套。')
      const input: AppInput = {
        ...fields,
        empty: empty || undefined,
        image: empty ? '' : fromFile ? (reuse && !file ? app.image : '') : fields.image,
        slug: app?.slug ?? fields.slug,
        dataPath: dirs[0] ?? '',
        extraDataPaths: extras.length || app?.extraDataPaths?.length ? extras : undefined,
        cmd: argv(cmdText),
        entrypoint: argv(entryText),
        healthPath: fields.healthPath ?? '',
        startupTimeoutSeconds: fields.startupTimeoutSeconds ?? app?.startupTimeoutSeconds ?? 60,
        env: !app || fields.replaceEnv ? parseEnv(envText ?? '') : {},
        envPatch: app && !fields.replaceEnv ? environmentPatch(environment) : undefined,
        replaceEnv: !app || fields.replaceEnv === true,
        clearRegistry: fromFile || fields.clearRegistry === true,
        registry:
          !fromFile && registryUsername && registryPassword
            ? { username: registryUsername, password: registryPassword }
            : undefined,
        generation: app?.generation,
      }
      let uploaded: UploadSession | undefined
      if (fromFile) {
        if (!file && !reuse) throw new Error('请选择 docker save 导出的 .tar 镜像包')
        if (file) {
          uploaded = await uploadAppImage(
            userId,
            input.slug!,
            app?.id,
            app?.generation,
            file,
            task.signal,
            setProgress,
            setSession,
            session,
          )
          input.imageUploadId = uploaded.id
        }
      }
      task.signal.throwIfAborted()
      const saved = await saveApp(input, app?.id)
      if (uploaded) await clearImageUpload(uploaded)
      onSaved(saved.app.id)
      onClose()
    } catch (failure) {
      if (task.signal.aborted) {
        setProgress((last) => ({ phase: 'paused', percent: last?.confirmedPercent ?? 0 }))
        return
      }
      setProgress(undefined)
      setError(getErrorMessage(failure, '提交应用失败'))
    } finally {
      controller.current = null
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      title={
        empty
          ? app
            ? '配置空应用'
            : '创建空应用'
          : app && app.status !== 'empty'
            ? '更新 Docker 应用'
            : '部署 Docker 应用'
      }
      okText={
        empty
          ? app
            ? '保存配置'
            : '创建并配置自动部署'
          : fromFile && session && !saving
            ? '继续上传'
            : app && app.status !== 'empty'
              ? '提交更新'
              : '开始部署'
      }
      cancelText={pausable ? '暂停上传' : '取消'}
      cancelButtonProps={{ disabled: saving && !pausable }}
      okButtonProps={{ loading: saving }}
      onOk={() => void submit()}
      onCancel={() => {
        if (pausable) controller.current?.abort()
        else if (!saving) onClose()
      }}
      closable={!saving}
      mask={{ closable: !saving }}
      keyboard={!saving}
      destroyOnHidden
    >
      <p className="mb-4 text-sm text-muted">
        {empty
          ? '先预留域名、应用名额和内存额度。首次部署前不启动容器。创建 Token 后可上传本地镜像包，也可指定公开仓库镜像。'
          : '支持 Linux amd64 镜像。提交成功后，部署在后台继续。'}
      </p>
      {userLimits && (
        <div className="mb-4 rounded-xl bg-subtle p-3 text-xs leading-relaxed text-muted">
          <p>
            我的配额：应用 {userLimits.usedApps}/{userLimits.maxApps} 个，内存{' '}
            {userLimits.reservedMemoryMiB}/{userLimits.totalMemoryMiB} MiB
            {instanceLimits
              ? `；全平台共享上限 ${instanceLimits.maxApps} 个 / ${instanceLimits.totalMemoryMiB} MiB。`
              : '。'}
          </p>
          {app &&
            (userLimits.usedApps > userLimits.maxApps ||
              userLimits.reservedMemoryMiB > userLimits.totalMemoryMiB) && (
              <p className="mt-1">当前已超额，维持 {app.memoryMiB} MiB 或调低内存可正常更新。</p>
            )}
        </div>
      )}
      {error && (
        <div ref={feedback}>
          <Alert type="error" showIcon title={error} className="mb-4" />
        </div>
      )}
      <Form
        form={form}
        layout="vertical"
        disabled={saving}
        initialValues={{
          name: app?.name ?? '',
          slug: app?.slug ?? '',
          image: isArchive ? '' : (app?.image ?? ''),
          port: app?.port ?? 3000,
          memoryMiB: app?.memoryMiB ?? Math.min(256, maxMemoryMiB),
          cpus: app?.cpus ?? Math.min(0.5, maxCPUs),
          extraText: app?.extraDataPaths?.join('\n') ?? '',
          dataPath: app?.dataPath ?? '',
          healthPath: app?.healthPath ?? '',
          startupTimeoutSeconds: app?.startupTimeoutSeconds ?? 60,
          replaceEnv: false,
          clearRegistry: false,
        }}
      >
        {!empty && !app && !fromFile && (
          <div className="mb-3">
            <DockerRunImport onApply={applyRun} />
          </div>
        )}
        <Form.Item
          name="name"
          label="应用名称"
          rules={[{ required: true, whitespace: true, message: '请输入应用名称' }, { max: 100 }]}
        >
          <Input maxLength={100} autoComplete="off" />
        </Form.Item>
        <Form.Item
          name="slug"
          label="应用标识"
          extra="用于分配独立域名，创建后不变。"
          rules={[
            {
              required: true,
              pattern: /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/,
              message: '使用 1–32 位小写字母、数字或连字符',
            },
          ]}
        >
          <Input
            disabled={!!app || saving || !!session}
            maxLength={32}
            autoComplete="off"
            placeholder="my-app"
          />
        </Form.Item>
        {!empty && (
          <>
            <Form.Item label="镜像来源">
              <Radio.Group
                value={fromFile}
                disabled={saving || !!session}
                onChange={(event) => {
                  setFromFile(event.target.value === true)
                  setError('')
                  setProgress(undefined)
                }}
              >
                <Radio.Button value={false}>从仓库拉取</Radio.Button>
                <Radio.Button value={true}>上传镜像包</Radio.Button>
              </Radio.Group>
            </Form.Item>
            {fromFile ? (
              <div className="mb-5 min-w-0 text-sm">
                {!file && reuse && (
                  <p className="mb-2 break-all">
                    当前{imageLabel(app.image)}。不选新文件将沿用当前镜像。
                  </p>
                )}
                {file ? (
                  <div className="flex items-center justify-between gap-2 rounded-lg bg-subtle p-3">
                    <span className="min-w-0 break-all">
                      {file.name} · {formatBytes(file.size)}
                    </span>
                    <Button size="small" onClick={() => void resetFile()}>
                      {session ? '放弃上传' : '移除'}
                    </Button>
                  </div>
                ) : (
                  <Upload.Dragger
                    accept=".tar"
                    multiple={false}
                    showUploadList={false}
                    beforeUpload={(picked) => {
                      if (
                        !/\.tar$/i.test(picked.name) ||
                        picked.size === 0 ||
                        picked.size > 2 * 1024 ** 3
                      ) {
                        setError('请选择非空的 .tar 文件，最大 2 GiB')
                      } else {
                        setFile(picked)
                        setError('')
                      }
                      return false
                    }}
                  >
                    <p className="px-2 py-1">
                      {reuse ? '选择新镜像包（可选）' : '选择或拖入 .tar 镜像包'}
                    </p>
                  </Upload.Dragger>
                )}
                {progress && (
                  <div ref={feedback} className="mt-2" role="status">
                    {progress.phase === 'hashing'
                      ? '正在计算校验值'
                      : progress.phase === 'retrying'
                        ? '网络不稳定，正在重试'
                        : progress.phase === 'paused'
                          ? '已暂停'
                          : progress.phase === 'publishing'
                            ? '正在校验镜像包并提交部署'
                            : '正在上传镜像包'}
                    <Progress
                      size="small"
                      percent={progress.percent}
                      status={saving ? 'active' : 'normal'}
                    />
                  </div>
                )}
                <div className="mt-2 space-y-1 text-xs leading-relaxed text-muted">
                  <p>
                    用 <code className="break-all">docker save -o app.tar app:v1</code>{' '}
                    导出单个镜像。文件和解压后的镜像均不超过 2 GiB。
                  </p>
                  <p>上传期间请保持页面打开。中断后 24 小时内可用相同标识重选原文件续传。</p>
                  {app?.hasRegistry && <p>切换到镜像包将清除已保存的仓库凭据。</p>}
                </div>
              </div>
            ) : (
              <Form.Item
                name="image"
                label="镜像地址"
                rules={[
                  { required: true, whitespace: true, message: '请输入镜像地址' },
                  { max: 256 },
                ]}
              >
                <Input autoComplete="off" placeholder="docker.io/用户名/应用:版本" />
              </Form.Item>
            )}
          </>
        )}
        {!empty && (!fromFile || file) && (
          <DockerImageCheck
            key={fromFile ? 'file' : image}
            file={fromFile ? file : undefined}
            image={fromFile ? '' : image}
            credentials={() => ({
              username: form.getFieldValue('registryUsername'),
              password: form.getFieldValue('registryPassword'),
            })}
            onPort={(port) => form.setFieldValue('port', port)}
            onVolumes={(volumes) => {
              const existing = [
                form.getFieldValue('dataPath') ?? '',
                ...(form.getFieldValue('extraText') ?? '').split('\n'),
              ]
                .map((v) => v.trim())
                .filter(Boolean)
              const merged = Array.from(new Set([...existing, ...volumes]))
              form.setFieldsValue({ dataPath: merged[0], extraText: merged.slice(1).join('\n') })
            }}
          />
        )}
        <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
          <Form.Item name="port" label="容器端口" rules={[{ required: true }]}>
            <InputNumber min={1} max={65535} precision={0} className="w-full" />
          </Form.Item>
          <Form.Item
            name="memoryMiB"
            label="内存上限 (MiB)"
            rules={[
              { required: true },
              {
                type: 'number',
                min: 64,
                max: maxMemoryMiB,
                message: `内存须为 64–${maxMemoryMiB} MiB`,
              },
            ]}
          >
            <InputNumber min={64} max={maxMemoryMiB} step={64} precision={0} className="w-full" />
          </Form.Item>
          <Form.Item
            name="cpus"
            label="CPU 上限 (核)"
            rules={[
              {
                required: true,
                type: 'number',
                min: 0.1,
                max: maxCPUs,
                message: 'CPU 须为 0.1–' + maxCPUs + ' 核',
              },
            ]}
          >
            <InputNumber min={0.1} max={maxCPUs} step={0.1} className="w-full" />
          </Form.Item>
        </div>
        <Form.Item
          name="healthPath"
          label="HTTP 健康检查路径（可选）"
          extra="例如 /health，返回 2xx 才就绪；留空仅检查端口。默认等待 60 秒，可在高级设置调整。"
          rules={[
            { max: 256 },
            {
              pattern: /^(?:$|\/(?!\/)[^\\\s?#%]*)$/,
              message: '填写 /health 形式的路径，不包含地址、查询参数或片段',
            },
          ]}
        >
          <Input autoComplete="off" placeholder="/health" maxLength={256} />
        </Form.Item>
        <Form.Item
          name="dataPath"
          label="持久化目录（可选）"
          extra="主目录沿用原数据。所有目录共享磁盘配额，永久删除应用时一并删除。"
        >
          <Input autoComplete="off" placeholder="/app/data" />
        </Form.Item>
        <Form.Item
          name="extraText"
          label="附加持久化目录"
          extra="每行一个容器路径，最多 7 个。改名会使用新目录，恢复原路径可找回原数据。"
        >
          <Input.TextArea
            autoSize={{ minRows: 1, maxRows: 7 }}
            placeholder="/app/uploads"
            autoComplete="off"
          />
        </Form.Item>
        {app && (
          <Form.Item name="replaceEnv" valuePropName="checked">
            <Checkbox>整体替换环境变量（清除未填写的变量）</Checkbox>
          </Form.Item>
        )}
        {app && !replacing ? (
          <DockerAppEnvironment rows={environment} onChange={setEnvironment} />
        ) : (
          <Form.Item
            name="envText"
            label="环境变量"
            extra="每行 KEY=value，不需要引号。替换时留空会清除全部变量。"
          >
            <Input.TextArea
              rows={4}
              autoComplete="off"
              placeholder={'NODE_ENV=production\nPORT=3000'}
            />
          </Form.Item>
        )}
        <Collapse
          items={[
            {
              key: 'startup',
              label: '高级设置',
              forceRender: true,
              children: (
                <>
                  <Form.Item
                    name="startupTimeoutSeconds"
                    label="启动等待时间（秒）"
                    extra="30–300 秒，默认 60 秒。适合首次初始化较慢的应用；进程退出或内存不足仍会提前失败。"
                    rules={[
                      { required: true, message: '请输入启动等待时间' },
                      { type: 'integer', min: 30, max: 300, message: '启动等待时间须为 30–300 秒' },
                    ]}
                  >
                    <InputNumber min={30} max={300} step={30} precision={0} className="w-full" />
                  </Form.Item>
                  <Form.Item
                    name="entryText"
                    label="入口命令（Entrypoint）"
                    extra="按 JSON 数组填写。留空保留原配置，输入 [] 恢复镜像默认。"
                  >
                    <Input
                      autoComplete="off"
                      placeholder={app?.hasEntrypoint ? '已自定义，留空保留' : '["/app/server"]'}
                    />
                  </Form.Item>
                  <Form.Item
                    name="cmdText"
                    label="启动参数（Cmd）"
                    extra="逐项传递，不自动添加 shell。请勿在启动命令或参数中放密钥。"
                  >
                    <Input
                      autoComplete="off"
                      placeholder={app?.hasCmd ? '已自定义，留空保留' : '["--port","8080"]'}
                    />
                  </Form.Item>
                </>
              ),
            },
            ...(fromFile || empty
              ? []
              : [
                  {
                    key: 'registry',
                    label: app?.hasRegistry ? '私有仓库（已有凭据，留空保留）' : '私有仓库（可选）',
                    children: (
                      <>
                        <Form.Item name="registryUsername" label="仓库用户名">
                          <Input autoComplete="off" />
                        </Form.Item>
                        <Form.Item name="registryPassword" label="仓库密码 / 访问令牌">
                          <Input.Password autoComplete="new-password" />
                        </Form.Item>
                        {app?.hasRegistry && (
                          <Form.Item name="clearRegistry" valuePropName="checked">
                            <Checkbox>清除已保存的仓库凭据</Checkbox>
                          </Form.Item>
                        )}
                      </>
                    ),
                  },
                ]),
          ]}
        />
      </Form>
    </Modal>
  )
}
