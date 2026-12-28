import { expect, test } from '@playwright/test'
import { inspectArchive } from '../src/lib/inspectArchive.ts'
import { parseDockerRun } from '../src/lib/dockerRun.ts'

// tarEntry 在内存构造最小 tar 文件，校验头和块对齐均遵循标准格式。
function tarEntry(name: string, json: unknown) {
  const header = Buffer.alloc(512)
  const content = Buffer.from(JSON.stringify(json))
  header.write(name)
  header.write(content.length.toString(8).padStart(11, '0'), 124)
  header.fill(32, 148, 156)
  header.write('0', 156)
  header.write('ustar\x00' + '00', 257)
  header.write(
    header
      .reduce((n, b) => n + b, 0)
      .toString(8)
      .padStart(6, '0') + '\0 ',
    148,
  )
  return Buffer.concat([header, content, Buffer.alloc((512 - (content.length % 512)) % 512)])
}

// 验证 Docker 与 OCI 布局共用的配置引用、重复文件和缺失元数据。
test('镜像包只读提取声明并拒绝歧义', async () => {
  const path = 'blobs/sha256/' + 'a'.repeat(64)
  const manifest = tarEntry('manifest.json', [{ Config: path, Layers: [] }])
  const config = tarEntry(path, {
    os: 'linux',
    architecture: 'amd64',
    config: { Volumes: { '/db': {} }, ExposedPorts: { '80/tcp': {}, '53/udp': {} } },
  })
  // archive 补足 tar 结束块。
  const archive = (parts: Buffer[]) =>
    new File([new Uint8Array(Buffer.concat([...parts, Buffer.alloc(1024)]))], 'test.tar')
  await expect(inspectArchive(archive([config, manifest]))).resolves.toMatchObject({
    ports: [80],
    volumes: ['/db'],
    architecture: 'amd64',
  })
  await expect(inspectArchive(archive([manifest, manifest, config]))).rejects.toThrow()
  await expect(inspectArchive(archive([manifest]))).rejects.toThrow()
  config[0] = 0
  await expect(inspectArchive(archive([manifest, config]))).rejects.toThrow()
})

// 解析器只接受明确可迁移的选项，不执行命令，不静默丢掉宿主依赖。
test('docker run 引号、命名卷与参数边界', () => {
  expect(
    parseDockerRun(
      'docker run -d -p 8000:80 --cpus 1.5 -m 1g -e "GREETING=hello world" --mount type=volume,source=files,target=/files --entrypoint /start example/app:v2 --label "two words"',
    ),
  ).toMatchObject({
    port: 80,
    cpus: 1.5,
    memoryMiB: 1024,
    env: { GREETING: 'hello world' },
    dataPath: '/files',
    entrypoint: ['/start'],
    cmd: ['--label', 'two words'],
  })
  for (const value of [
    '-v /home:/home',
    '--privileged',
    '-v db:/app -v file:/app/data',
    '-p 80:80 -p 81:81',
    '--network host',
    '-e A=$(id)',
    '--unknown',
    '--env-file .env',
  ]) {
    expect(() => parseDockerRun('docker run ' + value + ' example/app')).toThrow()
  }
})
