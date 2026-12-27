import { readdirSync, readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { pool, withTransaction } from './connection.js'

const dir = join(dirname(fileURLToPath(import.meta.url)), 'migrations')

export async function runMigrations() {
  // Databases from before this table existed run 001 once more; it is all
  // IF NOT EXISTS, so that changes nothing.
  await pool.query(`CREATE TABLE IF NOT EXISTS _migrations (
    filename   TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`)
  const { rows } = await pool.query('SELECT filename FROM _migrations')
  const applied = new Set(rows.map((r) => r.filename))
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (applied.has(file)) continue
    await withTransaction(async (client) => {
      await client.query(readFileSync(join(dir, file), 'utf8'))
      await client.query('INSERT INTO _migrations (filename) VALUES ($1)', [file])
    })
    console.log(`[db] Applied ${file}`)
  }
}
