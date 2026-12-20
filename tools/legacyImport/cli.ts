import path from 'node:path'
import { convertLegacyDump } from './convert.ts'
import { uploadConvertedLessons } from './upload.ts'

const HELP = `legacyImport — конвертер legacy-тренажёра и загрузка черновиков на платформу

  npm run legacy:convert -- --dump <path.sql.gz> --www-root <dir> --out <outDir> [--db <dbName>] [--quiz <quizId>]
  npm run legacy:upload -- --in <outDir> --platform-url <https://...> --token <studioToken> [--dry-run]

Команды:
  convert   разобрать MariaDB-дамп и собрать пакеты уроков ui-capture
  upload    создать курсы (если их нет) и загрузить уроки черновиками
`

function flag(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(name)
  if (index === -1) return undefined
  return argv[index + 1]
}

function has(argv: string[], name: string): boolean {
  return argv.includes(name)
}

function required(argv: string[], name: string): string {
  const value = flag(argv, name)
  if (!value) throw new Error(`Нужен параметр ${name}`)
  return value
}

async function runConvert(argv: string[]): Promise<void> {
  const dump = path.resolve(required(argv, '--dump'))
  const wwwRoot = path.resolve(required(argv, '--www-root'))
  const outDir = path.resolve(required(argv, '--out'))
  const db = flag(argv, '--db')
  const quiz = flag(argv, '--quiz')
  const report = await convertLegacyDump({ dump, wwwRoot, outDir, db, quiz })
  console.log(`Сконвертировано упражнений: ${report.exercises}`)
  console.log(`Экранов: ${report.screens}`)
  console.log(`Шагов по правилам: ${report.ruleSteps}`)
  console.log(`Черновых кликов: ${report.draftClickSteps}`)
  console.log(`Предупреждений: ${report.warnings.length}`)
  console.log(`Отчёт: ${path.join(outDir, 'import-report.json')}`)
}

async function runUpload(argv: string[]): Promise<void> {
  const inDir = path.resolve(required(argv, '--in'))
  const platformUrl = required(argv, '--platform-url')
  const token = required(argv, '--token')
  const dryRun = has(argv, '--dry-run')
  const report = await uploadConvertedLessons({ inDir, platformUrl, token, dryRun })
  if (dryRun) console.log('Режим dry-run: запросы на платформу не отправлялись')
  for (const course of report.courses) {
    if (course.error) console.error(`Курс ${course.code}: ${course.error}`)
    else console.log(`Курс ${course.code}: ${course.created ? 'создан' : dryRun ? 'будет проверен' : 'уже есть'} ${course.id ?? ''}`.trim())
  }
  for (const lesson of report.lessons) {
    if (lesson.error) console.error(`Урок ${lesson.lessonId}: ${lesson.error}`)
    else console.log(`Урок ${lesson.lessonId}: ${lesson.status ?? 'DRAFT'} ${lesson.platformLessonId ?? ''}`.trim())
  }
  if (report.errors.length) {
    for (const error of report.errors) console.error(error)
    process.exitCode = 1
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  if (argv.length === 0 || has(argv, '--help') || has(argv, '-h')) {
    console.log(HELP)
    return
  }
  const command = argv[0] === 'convert' || argv[0] === 'upload' ? argv[0] : (flag(argv, '--dump') ? 'convert' : flag(argv, '--in') ? 'upload' : argv[0])
  const rest = argv[0] === command ? argv.slice(1) : argv
  if (command === 'convert') {
    await runConvert(rest)
    return
  }
  if (command === 'upload') {
    await runUpload(rest)
    return
  }
  throw new Error(`Неизвестная команда ${String(command)}\n\n${HELP}`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
