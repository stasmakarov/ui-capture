import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { isPiiTable, parseDumpFile } from './parseDump.ts'

const temps: string[] = []

afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function writeDump(contents: string, name = 'dump.sql'): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'legacy-dump-'))
  temps.push(dir)
  const file = path.join(dir, name)
  await writeFile(file, contents)
  return file
}

const MULTI_DB = `
-- multi db dump
CREATE DATABASE IF NOT EXISTS \`eis\`;
USE \`eis\`;
CREATE TABLE \`users\` (
  \`id\` int NOT NULL,
  \`email\` varchar(255) NOT NULL,
  PRIMARY KEY (\`id\`)
);
INSERT INTO \`users\` VALUES (1,'pii-secret-user@example.test');
CREATE TABLE \`oauth_access_tokens\` (
  \`id\` varchar(100) NOT NULL
);
INSERT INTO \`oauth_access_tokens\` VALUES ('oauth-secret-token');
CREATE TABLE \`password_resets\` (
  \`email\` varchar(255) NOT NULL
);
INSERT INTO \`password_resets\` VALUES ('reset-secret@example.test');
CREATE TABLE \`service_user\` (
  \`id\` int NOT NULL
);
INSERT INTO \`service_user\` VALUES (99);
CREATE TABLE \`templates\` (
  \`id\` int NOT NULL,
  \`name\` varchar(255) NOT NULL
);
INSERT INTO \`templates\` VALUES (1,'Форма ЕИС');
CREATE TABLE \`scenarios\` (
  \`id\` int NOT NULL,
  \`name\` varchar(255) NOT NULL
);
INSERT INTO \`scenarios\` VALUES (10,'Сценарий поиска');
CREATE TABLE \`quizzes\` (
  \`id\` int NOT NULL,
  \`name\` varchar(255) NOT NULL,
  \`description\` text,
  \`study_info\` text,
  \`scenario_id\` int
);
INSERT INTO \`quizzes\` VALUES (5,'Найти извещение','Описание','Учебный текст',10);
CREATE TABLE \`steps\` (
  \`id\` int NOT NULL,
  \`html\` longtext,
  \`json\` longtext,
  \`template_id\` int
);
INSERT INTO \`steps\` VALUES (100,'<html><body>строка1\\nстрока2 и кавычка \\'внутри\\' \\\\ путь</body></html>','{"valrules":{}}',1);
CREATE TABLE \`quiz_step\` (
  \`id\` int NOT NULL,
  \`quiz_id\` int NOT NULL,
  \`step_id\` int NOT NULL,
  \`order\` int NOT NULL,
  \`enabled\` tinyint NOT NULL
);
INSERT INTO \`quiz_step\` VALUES (1,5,100,1,1),(2,5,101,2,0);
CREATE TABLE \`courses\` (
  \`id\` int NOT NULL,
  \`name\` varchar(255) NOT NULL,
  \`description\` text,
  \`is_auth_needed\` tinyint
);
INSERT INTO \`courses\` VALUES (3,'Курс ЕИС','О курсе',1);
CREATE TABLE \`course_quiz\` (
  \`id\` int NOT NULL,
  \`course_id\` int NOT NULL,
  \`quiz_id\` int NOT NULL,
  \`order\` int NOT NULL,
  \`date_from\` datetime,
  \`date_to\` datetime
);
INSERT INTO \`course_quiz\` VALUES (1,3,5,1,NULL,NULL);

USE \`eruz\`;
CREATE TABLE \`quizzes\` (
  \`id\` int NOT NULL,
  \`name\` varchar(255) NOT NULL,
  \`description\` text,
  \`study_info\` text,
  \`scenario_id\` int
);
INSERT INTO \`quizzes\` (\`id\`, \`name\`, \`description\`, \`study_info\`, \`scenario_id\`) VALUES (8,'Регистрация ЕРУЗ',NULL,'',NULL);
CREATE TABLE \`steps\` (
  \`id\` int NOT NULL,
  \`html\` longtext,
  \`json\` longtext,
  \`template_id\` int
);
INSERT INTO \`steps\` VALUES (200,'<html>eruz</html>','{}',1);
CREATE TABLE \`quiz_step\` (
  \`id\` int NOT NULL,
  \`quiz_id\` int NOT NULL,
  \`step_id\` int NOT NULL,
  \`order\` int NOT NULL,
  \`enabled\` tinyint NOT NULL
);
INSERT INTO \`quiz_step\` VALUES (9,8,200,1,1);
`

describe('parseDumpFile', () => {
  it('читает несколько баз, экранирование и NULL, пропуская PII-таблицы', async () => {
    const file = await writeDump(MULTI_DB)
    const databases = await parseDumpFile(file)
    expect([...databases.keys()].sort()).toEqual(['eis', 'eruz'])

    const eis = databases.get('eis')!
    expect(eis.templates).toEqual([{ id: 1, name: 'Форма ЕИС' }])
    expect(eis.scenarios[0]?.name).toBe('Сценарий поиска')
    expect(eis.quizzes[0]).toMatchObject({ id: 5, name: 'Найти извещение', scenario_id: 10 })
    expect(eis.steps[0]?.html).toContain('строка1\nстрока2')
    expect(eis.steps[0]?.html).toContain("кавычка 'внутри' \\ путь")
    expect(eis.quizStep).toHaveLength(2)
    expect(eis.courses[0]?.name).toBe('Курс ЕИС')
    expect(eis.courseQuiz[0]?.date_from).toBeNull()
    expect(eis.courseQuiz[0]?.date_to).toBeNull()

    const serialized = JSON.stringify([...databases.values()])
    expect(serialized).not.toContain('pii-secret-user@example.test')
    expect(serialized).not.toContain('oauth-secret-token')
    expect(serialized).not.toContain('reset-secret@example.test')
    expect(serialized).not.toContain('service_user')

    const eruz = databases.get('eruz')!
    expect(eruz.quizzes[0]).toMatchObject({ id: 8, name: 'Регистрация ЕРУЗ', description: null, scenario_id: null })
  })

  it('фильтрует одну базу и читает gzip', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'legacy-dump-gz-'))
    temps.push(dir)
    const file = path.join(dir, 'dump.sql.gz')
    await writeFile(file, gzipSync(Buffer.from(MULTI_DB, 'utf8')))
    const databases = await parseDumpFile(file, { db: 'eruz' })
    expect([...databases.keys()]).toEqual(['eruz'])
    expect(databases.get('eruz')?.quizzes).toHaveLength(1)
    expect(databases.get('eis')).toBeUndefined()
  })

  it('читает CREATE TABLE в одну строку', async () => {
    const file = await writeDump(`
USE \`roseltorg\`;
CREATE TABLE \`quizzes\` (\`id\` int NOT NULL, \`name\` varchar(255) NOT NULL, \`description\` text, \`study_info\` text, \`scenario_id\` int, PRIMARY KEY (\`id\`));
INSERT INTO \`quizzes\` VALUES (1,'ЭБ','d','s',2);
`)
    const databases = await parseDumpFile(file)
    expect(databases.get('roseltorg')?.quizzes[0]).toMatchObject({ id: 1, name: 'ЭБ', scenario_id: 2 })
  })

  it('считает oauth_* персональными таблицами', () => {
    expect(isPiiTable('users')).toBe(true)
    expect(isPiiTable('oauth_clients')).toBe(true)
    expect(isPiiTable('password_resets')).toBe(true)
    expect(isPiiTable('service_user')).toBe(true)
    expect(isPiiTable('quizzes')).toBe(false)
  })
})
