const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { Pool } = require('pg');
const helmet = require('helmet');
const cors = require('cors');
const Stripe = require('stripe');

const app = express();
const PORT = process.env.API_PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'changeme';

// Stripe: live and demo keys (don't crash if missing/invalid)
let stripeLive = null;
let stripeDemo = null;
try { if (process.env.STRIPE_SECRET_KEY) stripeLive = new Stripe(process.env.STRIPE_SECRET_KEY); } catch(e) { console.error('[STRIPE] Live key error:', e.message); }
try { if (process.env.STRIPE_DEMO_KEY) stripeDemo = new Stripe(process.env.STRIPE_DEMO_KEY); } catch(e) { console.error('[STRIPE] Demo key error:', e.message); }

// Default mode: use demo if live key missing (will be overridden from DB on startup)
let stripeMode = stripeLive ? 'live' : 'demo';
function getStripe() { return stripeMode === 'live' ? stripeLive : stripeDemo; }

// Load persisted stripe mode from DB
async function loadStripeMode(client) {
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS settings (
        key VARCHAR(100) PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TIMESTAMP DEFAULT NOW()
      );
    `);
    const result = await client.query("SELECT value FROM settings WHERE key = 'stripe_mode'");
    if (result.rows.length > 0) {
      const saved = result.rows[0].value;
      if (saved === 'live' && stripeLive) { stripeMode = 'live'; }
      else if (saved === 'demo' && stripeDemo) { stripeMode = 'demo'; }
      console.log('[STRIPE] Loaded persisted mode:', stripeMode);
    } else {
      // Save current default
      await client.query("INSERT INTO settings (key, value) VALUES ('stripe_mode', $1)", [stripeMode]);
      console.log('[STRIPE] Saved initial mode:', stripeMode);
    }
  } catch (err) {
    console.error('[STRIPE] Failed to load mode from DB:', err.message);
  }
}

// Auto-sync 《死后的科学》 content from bundled db/afterlife-data.json when hash changes
async function syncAfterlifeFromFile(client) {
  const dataPath = path.join(__dirname, 'db', 'afterlife-data.json');
  if (!fs.existsSync(dataPath)) {
    console.log('[AFTERLIFE-SYNC] No local afterlife-data.json, skipping');
    return;
  }
  const rawBuf = fs.readFileSync(dataPath);
  const hash = crypto.createHash('sha256').update(rawBuf).digest('hex');
  const payload = JSON.parse(rawBuf.toString('utf-8'));
  const { book, chapters, contents } = payload;
  if (!book || !book.id || !Array.isArray(chapters) || !Array.isArray(contents)) {
    throw new Error('[AFTERLIFE-SYNC] Invalid afterlife-data.json structure');
  }

  const savedRes = await client.query("SELECT value FROM settings WHERE key = 'afterlife_data_hash'");
  const savedHash = savedRes.rows[0]?.value;
  const cntRes = await client.query('SELECT COUNT(*)::int AS cnt FROM chapter_content WHERE book_id = $1', [book.id]);
  const cnt = cntRes.rows[0]?.cnt || 0;

  if (savedHash === hash && cnt === contents.length) {
    console.log(`[AFTERLIFE-SYNC] Up to date (${hash.slice(0, 12)})`);
    return;
  }

  await client.query('BEGIN');
  try {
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
        book.id, book.slug, book.title_zh, book.title_en, book.author_zh, book.author_en,
        book.is_published, book.sort_order, book.cover_verse_zh, book.cover_verse_en, book.cover_verse_ref,
        book.subtitle_zh, book.subtitle_en, book.eyebrow_zh, book.eyebrow_en, book.cover_image,
        book.volume_label, book.edition_year_zh, book.edition_year_en, book.accent_word_zh, book.accent_word_en,
        book.variants_json,
      ]
    );

    await client.query('DELETE FROM chapter_content WHERE book_id = $1', [book.id]);
    await client.query('DELETE FROM chapters WHERE book_id = $1', [book.id]);

    for (const ch of chapters) {
      await client.query(
        `INSERT INTO chapters (id, sort_order, chapter_num, part_group, page_num, book_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [ch.id, ch.sort_order, ch.chapter_num, ch.part_group, ch.page_num, book.id]
      );
    }

    for (const item of contents) {
      await client.query(
        `INSERT INTO chapter_content (chapter_id, lang, title, subtitle, part_label, body_html, book_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [item.chapter_id, item.lang, item.title, item.subtitle || '', item.part_label || '', item.body_html, book.id]
      );
    }

    await client.query(
      `INSERT INTO settings (key, value, updated_at)
       VALUES ('afterlife_data_hash', $1, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [hash]
    );

    await client.query('COMMIT');
    console.log(`[AFTERLIFE-SYNC] Synced ${chapters.length} chapters / ${contents.length} contents (${hash.slice(0, 12)})`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}

// PostgreSQL
const pool = new Pool({
  connectionString: process.env.DATABASE_URL || `postgresql://${process.env.DB_USER || 'postgres'}:${process.env.DB_PASSWORD || 'postgres'}@${process.env.DB_HOST || 'localhost'}:${process.env.DB_PORT || 5432}/${process.env.DB_NAME || 'ganzhihong'}`,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : false,
});

// Middleware
app.use(helmet());
app.use(cors());
app.use(express.json());

// ─── Initialize database ─────────────────────────────────────────────────────
async function initDB() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS reviews (
        id SERIAL PRIMARY KEY,
        name VARCHAR(100),
        role_church VARCHAR(150),
        comment TEXT NOT NULL,
        contact VARCHAR(150),
        created_at TIMESTAMP DEFAULT NOW()
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS read_progress (
        id SERIAL PRIMARY KEY,
        browser_id VARCHAR(100) NOT NULL,
        chapter VARCHAR(100) NOT NULL,
        reached_at TIMESTAMP DEFAULT NOW(),
        UNIQUE(browser_id, chapter)
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS payments (
        id SERIAL PRIMARY KEY,
        stripe_session_id VARCHAR(255) UNIQUE NOT NULL,
        amount_cents INTEGER NOT NULL,
        currency VARCHAR(10) NOT NULL,
        status VARCHAR(50) DEFAULT 'pending',
        customer_email VARCHAR(255),
        mode VARCHAR(10) DEFAULT 'live',
        created_at TIMESTAMP DEFAULT NOW(),
        completed_at TIMESTAMP
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS chapters (
        id VARCHAR(50) PRIMARY KEY,
        sort_order INTEGER NOT NULL,
        chapter_num VARCHAR(10),
        part_group VARCHAR(100),
        page_num INTEGER,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS chapter_content (
        id SERIAL PRIMARY KEY,
        chapter_id VARCHAR(50) NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
        lang VARCHAR(10) NOT NULL,
        title VARCHAR(300) NOT NULL,
        subtitle VARCHAR(500),
        part_label VARCHAR(200),
        body_html TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW(),
        UNIQUE(book_id, chapter_id, lang)
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_chapter_content_chapter_lang ON chapter_content(book_id, chapter_id, lang);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_chapters_sort ON chapters(sort_order);`);

    // ─── Multi-book support ───
    await client.query(`
      CREATE TABLE IF NOT EXISTS books (
        id VARCHAR(50) PRIMARY KEY,
        slug VARCHAR(100) UNIQUE NOT NULL,
        title_zh VARCHAR(300) NOT NULL,
        title_en VARCHAR(300) NOT NULL,
        author_zh VARCHAR(200),
        author_en VARCHAR(200),
        is_published BOOLEAN DEFAULT false,
        sort_order INTEGER DEFAULT 0,
        cover_verse_zh TEXT,
        cover_verse_en TEXT,
        cover_verse_ref VARCHAR(100),
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );
    `);
    // Ensure default book exists & extended book metadata columns exist
    const extendedCols = [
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
    for (const [col, type] of extendedCols) {
      await client.query(`ALTER TABLE books ADD COLUMN IF NOT EXISTS ${col} ${type}`);
    }
    await client.query(`
      INSERT INTO books (id, slug, title_zh, title_en, author_zh, author_en, is_published, sort_order)
      VALUES ('fake-god', 'fake-god', '原来我们都在侍奉假神', 'Are We Serving a Fake God?', '颜志鸿', 'Gan Zhi Hong', true, 0)
      ON CONFLICT (id) DO NOTHING
    `);
    await client.query(`
      UPDATE books SET
        subtitle_zh     = COALESCE(subtitle_zh, '一面镜子'),
        subtitle_en     = COALESCE(subtitle_en, 'A Mirror'),
        eyebrow_zh      = COALESCE(eyebrow_zh, '写给教牧|传道人|教会领袖'),
        eyebrow_en      = COALESCE(eyebrow_en, 'For pastors|preachers|church leaders'),
        cover_image     = COALESCE(cover_image, '/image/golden_calf.png'),
        volume_label    = COALESCE(volume_label, 'Volume One'),
        edition_year_zh = COALESCE(edition_year_zh, '初版　·　2026'),
        edition_year_en = COALESCE(edition_year_en, 'First Edition · 2026'),
        accent_word_zh  = COALESCE(accent_word_zh, '侍奉'),
        accent_word_en  = COALESCE(accent_word_en, 'Serving'),
        variants_json   = COALESCE(variants_json, '[{"code":"zh","label":"中","longLabel":"中文"},{"code":"en","label":"EN","longLabel":"ENG"}]')
      WHERE id = 'fake-god'
    `);
    // Ensure book_id column exists on chapters + chapter_content + reviews + read_progress + payments
    const chBookId = await client.query("SELECT column_name FROM information_schema.columns WHERE table_name='chapters' AND column_name='book_id'");
    if (chBookId.rows.length === 0) {
      await client.query('ALTER TABLE chapters ADD COLUMN book_id VARCHAR(50)');
      await client.query("UPDATE chapters SET book_id = 'fake-god' WHERE book_id IS NULL");
      await client.query('ALTER TABLE chapters ALTER COLUMN book_id SET NOT NULL');
    }
    const ccBookId = await client.query("SELECT column_name FROM information_schema.columns WHERE table_name='chapter_content' AND column_name='book_id'");
    if (ccBookId.rows.length === 0) {
      await client.query('ALTER TABLE chapter_content ADD COLUMN book_id VARCHAR(50)');
      await client.query("UPDATE chapter_content SET book_id = 'fake-god' WHERE book_id IS NULL");
      await client.query('ALTER TABLE chapter_content ALTER COLUMN book_id SET NOT NULL');
    }
    for (const tbl of ['reviews', 'read_progress', 'payments']) {
      await client.query(`ALTER TABLE ${tbl} ADD COLUMN IF NOT EXISTS book_id VARCHAR(50)`);
      await client.query(`UPDATE ${tbl} SET book_id = 'fake-god' WHERE book_id IS NULL`);
    }
    console.log('[DB] all tables ready');

    // Load persisted stripe mode
    await loadStripeMode(client);
    // Auto-sync bundled afterlife book data if changed
    await syncAfterlifeFromFile(client);
  } finally {
    client.release();
  }
}

// ─── Health ──────────────────────────────────────────────────────────────────
app.get('/api/health', async (req, res) => {
  const checks = {
    api: 'ok',
    db: 'unknown',
    stripe_mode: stripeMode,
    stripe_live: stripeLive ? 'key set' : 'no key',
    stripe_demo: stripeDemo ? 'key set' : 'no key',
    stripe_status: 'unknown',
    timestamp: new Date().toISOString()
  };

  try {
    await pool.query('SELECT 1');
    checks.db = 'connected';
  } catch (err) {
    checks.db = 'error: ' + err.message;
  }

  const s = getStripe();
  if (s) {
    try {
      const bal = await s.balance.retrieve();
      checks.stripe_status = 'connected (' + stripeMode + ', ' + (bal.available[0]?.currency || '?') + ')';
    } catch (err) {
      checks.stripe_status = 'error: ' + err.message;
    }
  } else {
    checks.stripe_status = 'no key for current mode';
  }

  res.json(checks);
});

// ─── Checkout test (dry run) ─────────────────────────────────────────────────
app.get('/api/checkout-test', async (req, res) => {
  const s = getStripe();
  if (!s) return res.status(503).json({ error: 'Stripe not configured', mode: stripeMode });

  try {
    const session = await s.checkout.sessions.create({
      payment_method_types: ['card'],
      mode: 'payment',
      line_items: [{
        price_data: {
          currency: 'myr',
          product_data: { name: 'Test', description: 'Checkout test' },
          unit_amount: 200,
        },
        quantity: 1,
      }],
      success_url: 'https://ganzhihong.com/?thanks=1&session_id={CHECKOUT_SESSION_ID}',
      cancel_url: 'https://ganzhihong.com/?cancelled=1',
    });
    // Immediately expire the test session so it can't be used
    try { await s.checkout.sessions.expire(session.id); } catch(e) { /* ok */ }
    res.json({ success: true, session_id: session.id, url_preview: session.url?.slice(0, 60) + '...', mode: stripeMode });
  } catch (err) {
    res.json({ success: false, error: err.message, type: err.type, code: err.code, mode: stripeMode });
  }
});

// ─── Public: List published books ────────────────────────────────────────────
app.get('/api/books', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT id, slug, title_zh, title_en, author_zh, author_en, sort_order,
             cover_verse_zh, cover_verse_en, cover_verse_ref,
             subtitle_zh, subtitle_en, eyebrow_zh, eyebrow_en, cover_image,
             volume_label, edition_year_zh, edition_year_en,
             accent_word_zh, accent_word_en, variants_json
      FROM books WHERE is_published = true ORDER BY sort_order
    `);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Public: Get single book metadata ────────────────────────────────────────
app.get('/api/books/:bookId', async (req, res) => {
  const { bookId } = req.params;
  try {
    const result = await pool.query(`
      SELECT id, slug, title_zh, title_en, author_zh, author_en, sort_order,
             cover_verse_zh, cover_verse_en, cover_verse_ref, is_published,
             subtitle_zh, subtitle_en, eyebrow_zh, eyebrow_en, cover_image,
             volume_label, edition_year_zh, edition_year_en,
             accent_word_zh, accent_word_en, variants_json
      FROM books WHERE id = $1 OR slug = $1
    `, [bookId]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Book not found' });
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Public: Get table of contents for a book ────────────────────────────────
app.get('/api/books/:bookId/chapters', async (req, res) => {
  const lang = req.query.lang || 'zh';
  const { bookId } = req.params;
  try {
    const result = await pool.query(`
      SELECT c.id, c.sort_order, c.chapter_num, c.part_group, c.page_num,
             cc.title, cc.subtitle, cc.part_label
      FROM chapters c
      LEFT JOIN chapter_content cc ON cc.chapter_id = c.id AND cc.lang = $1 AND cc.book_id = c.book_id
      WHERE c.book_id = $2
      ORDER BY c.sort_order
    `, [lang, bookId]);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Public: Get single chapter content for a book ───────────────────────────
app.get('/api/books/:bookId/chapters/:id', async (req, res) => {
  const lang = req.query.lang || 'zh';
  const { bookId, id } = req.params;
  try {
    const result = await pool.query(`
      SELECT c.id, c.sort_order, c.chapter_num, c.part_group, c.page_num,
             cc.title, cc.subtitle, cc.part_label, cc.body_html
      FROM chapters c
      LEFT JOIN chapter_content cc ON cc.chapter_id = c.id AND cc.lang = $1 AND cc.book_id = c.book_id
      WHERE c.book_id = $2 AND c.id = $3
    `, [lang, bookId, id]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Chapter not found' });
    }
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Backward-compat: old /api/chapters routes delegate to default book ──────
app.get('/api/chapters', async (req, res) => {
  req.params.bookId = 'fake-god';
  const lang = req.query.lang || 'zh';
  try {
    const result = await pool.query(`
      SELECT c.id, c.sort_order, c.chapter_num, c.part_group, c.page_num,
             cc.title, cc.subtitle, cc.part_label
      FROM chapters c
      LEFT JOIN chapter_content cc ON cc.chapter_id = c.id AND cc.lang = $1 AND cc.book_id = c.book_id
      WHERE c.book_id = 'fake-god'
      ORDER BY c.sort_order
    `, [lang]);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/chapters/:id', async (req, res) => {
  const lang = req.query.lang || 'zh';
  const { id } = req.params;
  try {
    const result = await pool.query(`
      SELECT c.id, c.sort_order, c.chapter_num, c.part_group, c.page_num,
             cc.title, cc.subtitle, cc.part_label, cc.body_html
      FROM chapters c
      LEFT JOIN chapter_content cc ON cc.chapter_id = c.id AND cc.lang = $1 AND cc.book_id = c.book_id
      WHERE c.book_id = 'fake-god' AND c.id = $2
    `, [lang, id]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Chapter not found' });
    }
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Public: Get available languages ─────────────────────────────────────────
app.get('/api/languages', async (req, res) => {
  try {
    const result = await pool.query('SELECT DISTINCT lang FROM chapter_content ORDER BY lang');
    res.json(result.rows.map(r => r.lang));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Admin: Update chapter content (book-aware) ──────────────────────────────
app.put('/api/admin/books/:bookId/chapters/:id', requireAdmin, async (req, res) => {
  const { bookId, id } = req.params;
  const { lang, title, subtitle, part_label, body_html } = req.body;
  if (!lang || !title || !body_html) {
    return res.status(400).json({ error: 'lang, title, and body_html are required' });
  }
  try {
    const result = await pool.query(`
      INSERT INTO chapter_content (chapter_id, lang, title, subtitle, part_label, body_html, book_id, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
      ON CONFLICT (book_id, chapter_id, lang) DO UPDATE SET
        title = EXCLUDED.title,
        subtitle = EXCLUDED.subtitle,
        part_label = EXCLUDED.part_label,
        body_html = EXCLUDED.body_html,
        updated_at = NOW()
      RETURNING *
    `, [id, lang, title, subtitle || '', part_label || '', body_html, bookId]);
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Admin: Backward-compat chapter update (delegates to fake-god) ───────────
app.put('/api/admin/chapters/:id', requireAdmin, async (req, res) => {
  req.params.bookId = 'fake-god';
  const { id } = req.params;
  const { lang, title, subtitle, part_label, body_html } = req.body;
  if (!lang || !title || !body_html) {
    return res.status(400).json({ error: 'lang, title, and body_html are required' });
  }
  try {
    const result = await pool.query(`
      INSERT INTO chapter_content (chapter_id, lang, title, subtitle, part_label, body_html, book_id, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, 'fake-god', NOW())
      ON CONFLICT (book_id, chapter_id, lang) DO UPDATE SET
        title = EXCLUDED.title,
        subtitle = EXCLUDED.subtitle,
        part_label = EXCLUDED.part_label,
        body_html = EXCLUDED.body_html,
        updated_at = NOW()
      RETURNING *
    `, [id, lang, title, subtitle || '', part_label || '', body_html]);
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Admin: Create/update book ───────────────────────────────────────────────
app.post('/api/admin/books', requireAdmin, async (req, res) => {
  const { id, slug, title_zh, title_en, author_zh, author_en, is_published, sort_order,
          cover_verse_zh, cover_verse_en, cover_verse_ref,
          subtitle_zh, subtitle_en, eyebrow_zh, eyebrow_en, cover_image,
          volume_label, edition_year_zh, edition_year_en,
          accent_word_zh, accent_word_en, variants_json } = req.body;
  if (!id || !slug || !title_zh || !title_en) {
    return res.status(400).json({ error: 'id, slug, title_zh, title_en are required' });
  }
  try {
    const result = await pool.query(`
      INSERT INTO books (id, slug, title_zh, title_en, author_zh, author_en, is_published, sort_order,
                         cover_verse_zh, cover_verse_en, cover_verse_ref,
                         subtitle_zh, subtitle_en, eyebrow_zh, eyebrow_en, cover_image,
                         volume_label, edition_year_zh, edition_year_en,
                         accent_word_zh, accent_word_en, variants_json)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)
      ON CONFLICT (id) DO UPDATE SET
        slug = EXCLUDED.slug,
        title_zh = EXCLUDED.title_zh,
        title_en = EXCLUDED.title_en,
        author_zh = EXCLUDED.author_zh,
        author_en = EXCLUDED.author_en,
        is_published = EXCLUDED.is_published,
        sort_order = EXCLUDED.sort_order,
        cover_verse_zh = EXCLUDED.cover_verse_zh,
        cover_verse_en = EXCLUDED.cover_verse_en,
        cover_verse_ref = EXCLUDED.cover_verse_ref,
        subtitle_zh = COALESCE(EXCLUDED.subtitle_zh, books.subtitle_zh),
        subtitle_en = COALESCE(EXCLUDED.subtitle_en, books.subtitle_en),
        eyebrow_zh = COALESCE(EXCLUDED.eyebrow_zh, books.eyebrow_zh),
        eyebrow_en = COALESCE(EXCLUDED.eyebrow_en, books.eyebrow_en),
        cover_image = COALESCE(EXCLUDED.cover_image, books.cover_image),
        volume_label = COALESCE(EXCLUDED.volume_label, books.volume_label),
        edition_year_zh = COALESCE(EXCLUDED.edition_year_zh, books.edition_year_zh),
        edition_year_en = COALESCE(EXCLUDED.edition_year_en, books.edition_year_en),
        accent_word_zh = COALESCE(EXCLUDED.accent_word_zh, books.accent_word_zh),
        accent_word_en = COALESCE(EXCLUDED.accent_word_en, books.accent_word_en),
        variants_json = COALESCE(EXCLUDED.variants_json, books.variants_json),
        updated_at = NOW()
      RETURNING *
    `, [id, slug, title_zh, title_en, author_zh || null, author_en || null,
        is_published !== undefined ? is_published : false,
        sort_order || 0,
        cover_verse_zh || null, cover_verse_en || null, cover_verse_ref || null,
        subtitle_zh || null, subtitle_en || null, eyebrow_zh || null, eyebrow_en || null, cover_image || null,
        volume_label || null, edition_year_zh || null, edition_year_en || null,
        accent_word_zh || null, accent_word_en || null,
        typeof variants_json === 'string' ? variants_json : (variants_json ? JSON.stringify(variants_json) : null)]);
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Admin: Switch Stripe mode (persisted to DB) ─────────────────────────────
app.post('/api/admin/stripe-mode', requireAdmin, async (req, res) => {
  const { mode } = req.body;
  if (mode === 'live' && stripeLive) {
    stripeMode = 'live';
    await pool.query("INSERT INTO settings (key, value, updated_at) VALUES ('stripe_mode', $1, NOW()) ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW()", [stripeMode]);
    return res.json({ mode: stripeMode, persisted: true });
  }
  if (mode === 'demo' && stripeDemo) {
    stripeMode = 'demo';
    await pool.query("INSERT INTO settings (key, value, updated_at) VALUES ('stripe_mode', $1, NOW()) ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW()", [stripeMode]);
    return res.json({ mode: stripeMode, persisted: true });
  }
  res.status(400).json({ error: 'Invalid mode or key not set', available: { live: !!stripeLive, demo: !!stripeDemo } });
});

// ─── Public: Reviews ─────────────────────────────────────────────────────────
app.get('/api/reviews', async (req, res) => {
  const bookId = req.query.book_id;
  try {
    const result = bookId
      ? await pool.query('SELECT id, name, role_church, comment, book_id, created_at FROM reviews WHERE book_id = $1 ORDER BY created_at DESC', [bookId])
      : await pool.query('SELECT id, name, role_church, comment, book_id, created_at FROM reviews ORDER BY created_at DESC');
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/reviews', async (req, res) => {
  const { name, role_church, comment, contact, book_id } = req.body;
  if (!comment || !comment.trim()) return res.status(400).json({ error: '评语不能为空' });
  const targetBook = (book_id || 'fake-god').toString().slice(0, 50);
  try {
    const result = await pool.query(
      'INSERT INTO reviews (name, role_church, comment, contact, book_id) VALUES ($1, $2, $3, $4, $5) RETURNING id, name, role_church, comment, book_id, created_at',
      [name?.trim().slice(0,100) || null, role_church?.trim().slice(0,150) || null, comment.trim(), contact?.trim().slice(0,150) || null, targetBook]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Public: Reading progress ────────────────────────────────────────────────
app.post('/api/reading-progress', async (req, res) => {
  const { browser_id, chapter, book_id } = req.body;
  if (!browser_id || !chapter) return res.status(400).json({ error: 'Missing fields' });
  const targetBook = (book_id || 'fake-god').toString().slice(0, 50);
  try {
    await pool.query('INSERT INTO read_progress (browser_id, chapter, book_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [browser_id, chapter, targetBook]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Stripe: Create checkout ─────────────────────────────────────────────────
app.post('/api/checkout', async (req, res) => {
  const s = getStripe();
  if (!s) return res.status(503).json({ error: 'Stripe not configured for mode: ' + stripeMode });

  const { amount, currency, book_id } = req.body;
  const cur = (currency || 'myr').toLowerCase();
  if (!['myr', 'usd'].includes(cur)) return res.status(400).json({ error: 'Invalid currency' });

  const amountNum = parseInt(amount, 10);
  // Stripe minimums: MYR RM2 (200 cents), USD $0.50 (50 cents)
  const minAmount = cur === 'myr' ? 200 : 50;
  const minLabel = cur === 'myr' ? 'RM2' : '$1';
  if (!amountNum || amountNum < minAmount) return res.status(400).json({ error: `Minimum ${minLabel}` });
  if (amountNum > 999900) return res.status(400).json({ error: 'Too large' });

  // Determine base URL from Origin or Referer header (nginx may not forward Origin)
  const baseUrl = req.headers.origin
    || (req.headers.referer ? new URL(req.headers.referer).origin : null)
    || `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers.host}`
    || 'https://ganzhihong.com';

  // Resolve book metadata for description & return URL
  const targetBook = (book_id || 'fake-god').toString().slice(0, 50);
  let bookId = 'fake-god';
  let bookSlug = 'fake-god';
  let bookTitle = '原来我们都在侍奉假神';
  let bookAuthor = '颜志鸿';
  try {
    const bRes = await pool.query('SELECT id, slug, title_zh, author_zh FROM books WHERE id = $1 OR slug = $1', [targetBook]);
    if (bRes.rows.length > 0) {
      bookId = bRes.rows[0].id;
      bookSlug = bRes.rows[0].slug;
      bookTitle = bRes.rows[0].title_zh || bookTitle;
      bookAuthor = bRes.rows[0].author_zh || bookAuthor;
    }
  } catch (e) { /* fallback to defaults */ }

  console.log('[CHECKOUT] Creating session:', { amountNum, cur, mode: stripeMode, baseUrl, bookId });

  try {
    const session = await s.checkout.sessions.create({
      payment_method_types: ['card'],
      mode: 'payment',
      line_items: [{
        price_data: {
          currency: cur,
          product_data: { name: '支持这本书 · Support This Book', description: `《${bookTitle}》— ${bookAuthor}` },
          unit_amount: amountNum,
        },
        quantity: 1,
      }],
      success_url: `${baseUrl}/books/${bookSlug}/?thanks=1&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/books/${bookSlug}/?cancelled=1`,
    });

    // Record payment in DB
    await pool.query(
      'INSERT INTO payments (stripe_session_id, amount_cents, currency, status, mode, book_id) VALUES ($1, $2, $3, $4, $5, $6)',
      [session.id, amountNum, cur, 'pending', stripeMode, bookId]
    );

    res.json({ url: session.url, session_id: session.id, mode: stripeMode });
  } catch (err) {
    console.error('[CHECKOUT ERROR]', { message: err.message, type: err.type, code: err.code, statusCode: err.statusCode });
    res.status(500).json({ error: err.message, type: err.type, code: err.code });
  }
});

// ─── Stripe: Webhook to update payment status ────────────────────────────────
app.post('/api/stripe-webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  // Simple webhook - just update payment status
  try {
    const event = JSON.parse(req.body);
    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;
      await pool.query(
        'UPDATE payments SET status = $1, customer_email = $2, completed_at = NOW() WHERE stripe_session_id = $3',
        ['completed', session.customer_details?.email || null, session.id]
      );
    }
    res.json({ received: true });
  } catch (err) {
    console.error('[WEBHOOK]', err.message);
    res.status(400).json({ error: err.message });
  }
});

// ─── Public: Payment status check (for receipt display) ──────────────────────
app.get('/api/payment-status/:sessionId', async (req, res) => {
  const { sessionId } = req.params;
  if (!sessionId || sessionId.length < 10) return res.status(400).json({ error: 'Invalid session' });

  try {
    // Check DB first
    const dbResult = await pool.query(
      'SELECT status, amount_cents, currency, mode, created_at, completed_at FROM payments WHERE stripe_session_id = $1',
      [sessionId]
    );

    if (dbResult.rows.length === 0) {
      return res.status(404).json({ error: 'Payment not found', status: 'not_found' });
    }

    const payment = dbResult.rows[0];

    // If still pending, try to check with Stripe directly
    if (payment.status === 'pending') {
      const s = payment.mode === 'live' ? stripeLive : stripeDemo;
      if (s) {
        try {
          const session = await s.checkout.sessions.retrieve(sessionId);
          if (session.payment_status === 'paid') {
            await pool.query(
              'UPDATE payments SET status = $1, customer_email = $2, completed_at = NOW() WHERE stripe_session_id = $3',
              ['completed', session.customer_details?.email || null, sessionId]
            );
            payment.status = 'completed';
            payment.completed_at = new Date().toISOString();
          } else if (session.status === 'expired') {
            await pool.query("UPDATE payments SET status = 'expired' WHERE stripe_session_id = $1", [sessionId]);
            payment.status = 'expired';
          }
        } catch (e) {
          // Stripe check failed, return DB status
          console.error('[PAYMENT STATUS]', e.message);
        }
      }
    }

    res.json({
      status: payment.status,
      amount_cents: payment.amount_cents,
      currency: payment.currency,
      mode: payment.mode,
      created_at: payment.created_at,
      completed_at: payment.completed_at,
    });
  } catch (err) {
    res.status(500).json({ error: err.message, status: 'error' });
  }
});

// ─── Admin middleware ────────────────────────────────────────────────────────
function requireAdmin(req, res, next) {
  const password = req.headers['x-admin-password'];
  if (password !== ADMIN_PASSWORD) return res.status(401).json({ error: 'Unauthorized' });
  next();
}

// ─── Admin: Reviews ──────────────────────────────────────────────────────────
app.get('/api/admin/reviews', requireAdmin, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM reviews ORDER BY created_at DESC');
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/admin/reviews/:id', requireAdmin, async (req, res) => {
  try {
    await pool.query('DELETE FROM reviews WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── Admin: Payments ─────────────────────────────────────────────────────────
app.get('/api/admin/payments', requireAdmin, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM payments ORDER BY created_at DESC LIMIT 100');
    const totals = await pool.query(`
      SELECT currency, mode, status, COUNT(*) as count, SUM(amount_cents) as total_cents
      FROM payments GROUP BY currency, mode, status ORDER BY currency, mode, status
    `);
    res.json({ payments: result.rows, summary: totals.rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── Admin: Sync payment statuses from Stripe ────────────────────────────────
app.post('/api/admin/payments/sync', requireAdmin, async (req, res) => {
  const s = getStripe();
  if (!s) return res.status(503).json({ error: 'No stripe key' });

  try {
    const pending = await pool.query("SELECT stripe_session_id FROM payments WHERE status = 'pending' ORDER BY created_at DESC LIMIT 20");
    let updated = 0;
    for (const row of pending.rows) {
      try {
        const session = await s.checkout.sessions.retrieve(row.stripe_session_id);
        if (session.payment_status === 'paid') {
          await pool.query(
            'UPDATE payments SET status = $1, customer_email = $2, completed_at = NOW() WHERE stripe_session_id = $3',
            ['completed', session.customer_details?.email || null, row.stripe_session_id]
          );
          updated++;
        } else if (session.status === 'expired') {
          await pool.query("UPDATE payments SET status = 'expired' WHERE stripe_session_id = $1", [row.stripe_session_id]);
          updated++;
        }
      } catch (e) { /* skip individual errors */ }
    }
    res.json({ synced: updated, checked: pending.rows.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── Admin: Reading analytics ────────────────────────────────────────────────
app.get('/api/admin/reading', requireAdmin, async (req, res) => {
  const bookId = req.query.book_id;
  try {
    const result = bookId
      ? await pool.query('SELECT book_id, chapter, COUNT(DISTINCT browser_id) as readers FROM read_progress WHERE book_id = $1 GROUP BY book_id, chapter ORDER BY chapter', [bookId])
      : await pool.query('SELECT book_id, chapter, COUNT(DISTINCT browser_id) as readers FROM read_progress GROUP BY book_id, chapter ORDER BY book_id, chapter');
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── Start ───────────────────────────────────────────────────────────────────
initDB().then(() => {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[API] Running on :${PORT} | Stripe mode: ${stripeMode}`);
  });
}).catch(err => {
  console.error('[FATAL]', err.message);
  process.exit(1);
});
