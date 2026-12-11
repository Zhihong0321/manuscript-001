/**
 * Migration: Add extended book metadata columns and register 《死后的科学》 (afterlife)
 *
 * Safe & additive:
 * - Adds nullable metadata columns to `books` (cover_image, subtitle_*, eyebrow_*, etc.)
 * - Backfills `fake-god` metadata where null
 * - Upserts `afterlife` book row
 * - Ensures `book_id` exists on reviews, read_progress, payments
 *
 * Usage:
 *   node api/db/migrate-afterlife.js --dry-run
 *   DATABASE_URL=postgresql://... node api/db/migrate-afterlife.js
 */

const fs = require('fs');
const path = require('path');

const isDryRun = process.argv.includes('--dry-run');
const DATABASE_URL = process.env.DATABASE_URL;
const DATA_PATH = path.join(__dirname, 'afterlife-data.json');

const FAKE_GOD_DEFAULTS = {
  id: 'fake-god',
  subtitle_zh: '一面镜子',
  subtitle_en: 'A Mirror',
  eyebrow_zh: '写给教牧|传道人|教会领袖',
  eyebrow_en: 'For pastors|preachers|church leaders',
  cover_image: '/image/golden_calf.png',
  volume_label: 'Volume One',
  edition_year_zh: '初版　·　2026',
  edition_year_en: 'First Edition · 2026',
  accent_word_zh: '侍奉',
  accent_word_en: 'Serving',
  variants_json: JSON.stringify([
    { code: 'zh', label: '中', longLabel: '中文' },
    { code: 'en', label: 'EN', longLabel: 'ENG' },
  ]),
};

async function run() {
  if (!fs.existsSync(DATA_PATH)) {
    throw new Error(`Missing ${DATA_PATH}. Run scripts/build-afterlife-data.py first.`);
  }
  const data = JSON.parse(fs.readFileSync(DATA_PATH, 'utf-8'));
  const b = data.book;

  if (isDryRun) {
    console.log('[MIGRATE-AFTERLIFE] DRY RUN — no database connection made.');
    console.log('  Columns to add on books:', [
      'subtitle_zh', 'subtitle_en', 'eyebrow_zh', 'eyebrow_en',
      'cover_image', 'volume_label', 'edition_year_zh', 'edition_year_en',
      'accent_word_zh', 'accent_word_en', 'variants_json',
    ].join(', '));
    console.log('  fake-god defaults:', FAKE_GOD_DEFAULTS);
    console.log('  afterlife book upsert:', {
      id: b.id,
      slug: b.slug,
      title_zh: b.title_zh,
      title_en: b.title_en,
      cover_image: b.cover_image,
      variants_json: b.variants_json,
    });
    return;
  }

  if (!DATABASE_URL) {
    console.error('[MIGRATE-AFTERLIFE] ✗ DATABASE_URL environment variable is required (or pass --dry-run).');
    process.exit(1);
  }

  const { Pool } = require('pg');
  const pool = new Pool({
    connectionString: DATABASE_URL,
    ssl: DATABASE_URL.includes('railway') || process.env.PGSSLMODE === 'require'
      ? { rejectUnauthorized: false }
      : false,
  });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Add extended book metadata columns
    const newCols = [
      ['subtitle_zh', 'VARCHAR(300)'],
      ['subtitle_en', 'VARCHAR(300)'],
      ['eyebrow_zh', 'VARCHAR(300)'],
      ['eyebrow_en', 'VARCHAR(300)'],
      ['cover_image', 'VARCHAR(300)'],
      ['volume_label', 'VARCHAR(100)'],
      ['edition_year_zh', 'VARCHAR(100)'],
      ['edition_year_en', 'VARCHAR(100)'],
      ['accent_word_zh', 'VARCHAR(50)'],
      ['accent_word_en', 'VARCHAR(50)'],
      ['variants_json', 'TEXT'],
    ];
    for (const [col, type] of newCols) {
      await client.query(`ALTER TABLE books ADD COLUMN IF NOT EXISTS ${col} ${type}`);
    }

    // 2. Backfill fake-god metadata where null
    await client.query(
      `UPDATE books SET
         subtitle_zh     = COALESCE(subtitle_zh, $2),
         subtitle_en     = COALESCE(subtitle_en, $3),
         eyebrow_zh      = COALESCE(eyebrow_zh, $4),
         eyebrow_en      = COALESCE(eyebrow_en, $5),
         cover_image     = COALESCE(cover_image, $6),
         volume_label    = COALESCE(volume_label, $7),
         edition_year_zh = COALESCE(edition_year_zh, $8),
         edition_year_en = COALESCE(edition_year_en, $9),
         accent_word_zh  = COALESCE(accent_word_zh, $10),
         accent_word_en  = COALESCE(accent_word_en, $11),
         variants_json   = COALESCE(variants_json, $12),
         updated_at      = NOW()
       WHERE id = $1`,
      [
        FAKE_GOD_DEFAULTS.id,
        FAKE_GOD_DEFAULTS.subtitle_zh,
        FAKE_GOD_DEFAULTS.subtitle_en,
        FAKE_GOD_DEFAULTS.eyebrow_zh,
        FAKE_GOD_DEFAULTS.eyebrow_en,
        FAKE_GOD_DEFAULTS.cover_image,
        FAKE_GOD_DEFAULTS.volume_label,
        FAKE_GOD_DEFAULTS.edition_year_zh,
        FAKE_GOD_DEFAULTS.edition_year_en,
        FAKE_GOD_DEFAULTS.accent_word_zh,
        FAKE_GOD_DEFAULTS.accent_word_en,
        FAKE_GOD_DEFAULTS.variants_json,
      ]
    );

    // 3. Upsert afterlife book row
    await client.query(
      `INSERT INTO books (
         id, slug, title_zh, title_en, author_zh, author_en, is_published, sort_order,
         cover_verse_zh, cover_verse_en, cover_verse_ref,
         subtitle_zh, subtitle_en, eyebrow_zh, eyebrow_en, cover_image,
         volume_label, edition_year_zh, edition_year_en, accent_word_zh, accent_word_en, variants_json
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
       ON CONFLICT (id) DO UPDATE SET
         slug            = EXCLUDED.slug,
         title_zh        = EXCLUDED.title_zh,
         title_en        = EXCLUDED.title_en,
         author_zh       = EXCLUDED.author_zh,
         author_en       = EXCLUDED.author_en,
         is_published    = EXCLUDED.is_published,
         sort_order      = EXCLUDED.sort_order,
         cover_verse_zh  = EXCLUDED.cover_verse_zh,
         cover_verse_en  = EXCLUDED.cover_verse_en,
         cover_verse_ref = EXCLUDED.cover_verse_ref,
         subtitle_zh     = EXCLUDED.subtitle_zh,
         subtitle_en     = EXCLUDED.subtitle_en,
         eyebrow_zh      = EXCLUDED.eyebrow_zh,
         eyebrow_en      = EXCLUDED.eyebrow_en,
         cover_image     = EXCLUDED.cover_image,
         volume_label    = EXCLUDED.volume_label,
         edition_year_zh = EXCLUDED.edition_year_zh,
         edition_year_en = EXCLUDED.edition_year_en,
         accent_word_zh  = EXCLUDED.accent_word_zh,
         accent_word_en  = EXCLUDED.accent_word_en,
         variants_json   = EXCLUDED.variants_json,
         updated_at      = NOW()`,
      [
        b.id, b.slug, b.title_zh, b.title_en, b.author_zh, b.author_en, b.is_published, b.sort_order,
        b.cover_verse_zh, b.cover_verse_en, b.cover_verse_ref,
        b.subtitle_zh, b.subtitle_en, b.eyebrow_zh, b.eyebrow_en, b.cover_image,
        b.volume_label, b.edition_year_zh, b.edition_year_en, b.accent_word_zh, b.accent_word_en, b.variants_json,
      ]
    );

    // 4. Ensure book_id exists on reviews, read_progress, payments
    for (const table of ['reviews', 'read_progress', 'payments']) {
      await client.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS book_id VARCHAR(50)`);
      await client.query(`UPDATE ${table} SET book_id = 'fake-god' WHERE book_id IS NULL`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_${table}_book_id ON ${table}(book_id)`);
    }

    await client.query('COMMIT');
    console.log('[MIGRATE-AFTERLIFE] ✓ Migration complete');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[MIGRATE-AFTERLIFE] ✗ Error:', err.message);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
